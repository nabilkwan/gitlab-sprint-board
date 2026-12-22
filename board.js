'use strict';
// One person's board: their GitLab reads, card rules, notifications, saved state and live updates.
// Nothing here is shared between boards, so two people on the same server never see each other's data.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { gitlabUrl, createSend, readBody, LAYOUT_MAX } = require('./http');
const Layout = require('./shared/layout.ts');
const History = require('./history');
const Backoff = require('./shared/backoff.ts');
const Pipelines = require('./shared/pipelines.ts');
const Releases = require('./shared/releases.ts');

function createBoard({ config: CONFIG, token: TOKEN, auth = () => ({ 'PRIVATE-TOKEN': TOKEN }), store, log = console.log, logError = console.error, onUnauthorized = () => {}, checkRedirect = async () => {}, now = Date.now, random = Math.random }) {
  const WEB = gitlabUrl(CONFIG);
  const API = `${WEB}/api/v4`;
  const { send, headers: SECURITY_HEADERS } = createSend(WEB);
  const MAX_REPLY = (CONFIG.maxReplyMb || 50) * 1024 * 1024;
  const MAX_UPLOAD_CACHE = (CONFIG.uploadCacheMb ?? 150) * 1024 * 1024;
  let stopped = false;
  const LANES = ['notStarted', 'inProgress', 'created', 'review', 'approved'];
  const COLUMNS = [...LANES, 'urgent'];
  const RANK = Object.fromEntries(LANES.map((c, i) => [c, i]));
  const MENTION_ACTIONS = new Set(['mentioned', 'directly_addressed']);
  const BOARD_TTL_MS = ((CONFIG.refreshSeconds || 120) + 30) * 1000;

  // ---------- persistent UI state (manual moves, splits, tracked items, last-seen comments) ----------

  const state = { columns: {}, splitMRs: [], splitIssues: [], trackedIssues: [], trackedMRs: [], hidden: [], seen: {}, ...store.load() };
  // A page saved by an older version, or edited by hand, is checked like any newly saved one.
  if (state.layout) state.layout = Layout.sanitize(state.layout);
  function saveState() {
    if (!stopped) store.save(state);
  }
  // Stores without a place for history keep it only while the board runs.
  let history = History.clean(store.loadHistory?.() ?? null);
  let historyOwed = false;
  let historyFailing = false;
  // A save that fails is still owed, so the next sync tries again even if nothing changed. Logged once, not every sync.
  async function recordHistory(cards) {
    try {
      const r = History.record(history, cards, state.layout || Layout.defaultLayout());
      if (r.changed) { history = r.history; historyOwed = true; }
      if (!historyOwed || stopped) return;
      historyOwed = false;
      await store.saveHistory?.(history);
      if (historyFailing) log(new Date().toISOString(), 'History is being saved again');
      historyFailing = false;
    } catch (e) {
      historyOwed = true;
      if (!historyFailing) logError(new Date().toISOString(), 'History not saved, trying again at each sync:', e.message);
      historyFailing = true;
    }
  }
  function toggleIn(list, value, on) {
    const set = new Set(list);
    on ? set.add(value) : set.delete(value);
    return [...set];
  }

  // ---------- GitLab client ----------

  // Background syncs ask this gate first; while GitLab is down they wait longer after each failed try.
  const gate = Backoff.createGate({
    now, random,
    onDown: (s) => logError(new Date(now()).toISOString(), `GitLab isn't answering (${s.reason}); trying again in ${Math.round((s.nextAt - now()) / 1000)}s`),
    onFail: () => broadcast('outage', outage()),
    onBack: (s) => { log(new Date(now()).toISOString(), `GitLab is back after ${Math.round(s.downFor / 1000)}s, ${s.tries} failed tries`); broadcast('outage', null); },
  });
  function waitForGitlab() {
    if (gate.ready()) return;
    const e = new Error(`GitLab isn't answering; trying again in ${Math.max(1, Math.round((gate.status().nextAt - now()) / 1000))}s`);
    e.status = 503;
    e.waiting = true;
    throw e;
  }

  async function gitlabFetch(url, options) {
    const started = now();
    try {
      const res = await gitlabFetchOnce(url, options);
      if (Backoff.isOutage(res)) gate.failed(started, Backoff.retryAfterMs(res.headers.get('retry-after'), now()), `HTTP ${res.status}`);
      else gate.succeeded();
      return res;
    } catch (e) {
      gate.failed(started, 0, e.cause?.code || e.name || 'no reply');
      throw e;
    }
  }
  // Follows one redirect (e.g. to object storage) without passing the token to another host.
  async function gitlabFetchOnce(url, options) {
    const limits = () => ({ signal: AbortSignal.timeout(60 * 1000) });
    const res = await fetch(url, { ...options, ...limits(), redirect: 'manual' });
    const to = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!to) return capped(res);
    const next = new URL(to, url);
    await checkRedirect(next);
    const sameOrigin = next.origin === new URL(url).origin;
    return capped(await fetch(next, { headers: sameOrigin ? options.headers : {}, ...limits(), redirect: 'error' }));
  }

  // Stops reading an oversized reply, so one GitLab can't use up the server's memory.
  function capped(res) {
    if (!res.body) return res;
    let size = 0;
    const body = res.body.pipeThrough(new TransformStream({
      transform(chunk, c) { size += chunk.length; if (size > MAX_REPLY) c.error(new Error('GitLab reply too large')); else c.enqueue(chunk); },
    }));
    return new Response(body, { status: res.status, headers: res.headers });
  }

  async function gl(pathname, { method = 'GET', body, raw = false } = {}) {
    const res = await gitlabFetch(API + pathname, {
      method,
      headers: { ...auth(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      if (res.status === 401) onUnauthorized();
      const err = new Error(`GitLab ${method} ${pathname.split('?')[0]} -> ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return raw ? res : res.json();
  }

  async function glAll(pathname, maxPages = 10) {
    const out = [];
    let page = 1;
    while (page && page <= maxPages) {
      const sep = pathname.includes('?') ? '&' : '?';
      const res = await gl(`${pathname}${sep}per_page=100&page=${page}`, { raw: true });
      out.push(...(await res.json()));
      page = Number(res.headers.get('x-next-page')) || 0;
    }
    return out;
  }

  // Per-item GitLab reads reused between rebuilds while the item's updated_at is unchanged. GitLab bumps updated_at
  // on every comment, system note (approval, assignee, label, close) and edit, so only changed items are re-read.
  // Pipeline status doesn't bump it, so MRs with an unfinished pipeline are never reused. Cleared every 10 minutes.
  const memoStore = new Map();
  function memo(key, stamp, fn, reusable = () => true) {
    const hit = stamp && memoStore.get(key);
    if (hit && hit.stamp === stamp) return Promise.resolve(hit.value);
    return Promise.resolve(fn()).then((value) => {
      if (stamp && value && !value.__error && reusable(value)) memoStore.set(key, { stamp, value });
      return value;
    });
  }
  const memoTimer = setInterval(() => memoStore.clear(), 10 * 60 * 1000);
  memoTimer.unref?.();
  const PIPELINE_DONE = new Set(['success', 'failed', 'canceled', 'skipped', 'manual']);

  async function pool(items, limit, fn) {
    const results = new Array(items.length);
    let next = 0;
    async function worker() {
      while (next < items.length) {
        const i = next++;
        try { results[i] = await fn(items[i], i); } catch (e) { results[i] = { __error: e.message }; }
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return results;
  }

  const enc = encodeURIComponent;
  const issueKey = (i) => `${i.project_id}#${i.iid}`;
  const mrKey = (m) => `${m.project_id}!${m.iid}`;
  const projectPathOf = (fullRef) => fullRef.replace(/[#!]\d+$/, '');

  // Parses a GitLab URL or reference like group/proj#12, group/proj!34, .../-/issues/12, .../-/work_items/12.
  function parseRef(input) {
    const s = String(input || '').trim().replace(/^https?:\/\/[^/]+\//, '').replace(/[?#].*$/, (m) => (m.startsWith('#') && /^#\d+$/.test(m) ? m : ''));
    let m = s.match(/^(.+?)\/-\/(issues|work_items|merge_requests)\/(\d+)/);
    if (m) return { project: m[1], kind: m[2] === 'merge_requests' ? 'mr' : 'issue', iid: Number(m[3]) };
    m = s.match(/^(.+?)([#!])(\d+)$/);
    if (m) return { project: m[1], kind: m[2] === '!' ? 'mr' : 'issue', iid: Number(m[3]) };
    return null;
  }

  // ---------- which work item an MR belongs to ----------

  const CLOSING_RE = /\b(?:clos(?:e|es|ed|ing)|fix(?:es|ed|ing)?|resolv(?:e|es|ed|ing)|implement(?:s|ed|ing)?)\b:?\s+(.+)/gi;

  // Work items the MR closes: "Closes #12 / group/proj#12 / issue or work_item URL", or a "<iid>-..." branch.
  // Plain mentions ("Related: ...") don't count, so two MRs that only link each other stay on separate cards.
  function homeRefs(mr) {
    const project = projectPathOf(mr.references.full);
    const out = new Set();
    for (const line of String(mr.description || '').slice(0, 20000).split('\n')) {
      for (const m of line.matchAll(CLOSING_RE)) {
        const rest = m[1];
        for (const u of rest.matchAll(/https?:\/\/[^/\s]+\/([^\s)\]]+?)\/-\/(?:issues|work_items)\/(\d+)/g)) out.add(`${u[1]}#${u[2]}`);
        for (const r of rest.replace(/https?:\/\/\S+/g, ' ').matchAll(/(?:^|[\s,(\[])([\w.-]+(?:\/[\w.-]+)+)?#(\d+)\b/g)) out.add(`${r[1] || project}#${r[2]}`);
      }
    }
    const b = String(mr.source_branch || '').match(/^(\d+)-/);
    if (b) out.add(`${project}#${b[1]}`);
    return [...out];
  }

  // ---------- classification ----------

  const lc = (s) => String(s || '').toLowerCase();
  const botRe = new RegExp(CONFIG.botPattern, 'i');
  const isBot = (u) => !u || u.bot || botRe.test(u.username);
  const reviewSet = new Set(CONFIG.reviewers.review);
  const approveSet = new Set(CONFIG.reviewers.approve);
  const hasAny = (text, words) => words.some((w) => lc(text).includes(lc(w)));

  // GitLab sends local-offset times ("...+08:00") while the board stores UTC ("...Z"); compare them as instants, never as text.
  const ms = (t) => (t ? Date.parse(t) || 0 : 0);
  const iso = (t) => (t ? new Date(t).toISOString() : t);

  function humanNotes(discussions) {
    const notes = [];
    for (const d of discussions) for (const n of d.notes) if (!n.system && !isBot(n.author)) notes.push({ ...n, discussion_id: d.id });
    return notes.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  // ---------- activity events: what GitLab's "participating" emails cover besides comments ----------
  const EVENT_RULES = [
    [/^merged\b/i, 'merged', 'merged'],
    [/^closed\b/i, 'closed', 'closed'],
    [/^reopened\b/i, 'reopened', 'reopened'],
    [/^approved this merge request/i, 'approved', 'approved'],
    [/^unapproved this merge request/i, 'unapproved', 'removed their approval from'],
    [/^(requested review from|removed review request for)/i, 'review_change', null],
    [/^(assigned to|unassigned)/i, 'assignment', null],
    [/^resolved all threads/i, 'resolved', 'resolved all threads on'],
    [/^marked this merge request as \W*ready/i, 'ready', 'marked as ready'],
    [/^(marked this merge request as \W*draft|marked as a \W*draft)/i, 'draft', 'marked as draft'],
    [/^added \d+ commits?/i, 'pushed', null],
  ];
  const meRe = new RegExp(`@${CONFIG.me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
  function noteEvents(notes) {
    const out = [];
    for (const n of [...notes].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      if (n.author.username === CONFIG.me) continue;
      const base = { id: n.id, at: n.created_at, by: n.author.username, name: n.author.name, bot: isBot(n.author) };
      // People's comments are already in othersNotes; bot comments (CodeRabbit) are emailed too, so list them as bot items.
      if (!n.system) { if (base.bot) out.push({ ...base, kind: 'comment', text: 'commented on', excerpt: excerpt(n.body) }); continue; }
      const body = String(n.body).slice(0, 4000).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const rule = EVENT_RULES.find(([re]) => re.test(body));
      if (!rule) continue;
      // "Assigned to me" and "review requested from me" already arrive as GitLab to-dos.
      const firstPart = body.split(/ and (?:unassigned|removed review request)/i)[0];
      if ((rule[1] === 'assignment' && /^assigned to/i.test(body) && meRe.test(firstPart))
        || (rule[1] === 'review_change' && /^requested review from/i.test(body) && meRe.test(firstPart))) continue;
      const text = rule[2] || `${body.replace(/^added (\d+ commits?).*/i, 'pushed $1').slice(0, 140)} on`;
      out.push({ ...base, kind: rule[1], text, excerpt: null });
    }
    return out.slice(-30);
  }

  function classifyMR(mr, discussions, approvals) {
    const reviewers = (mr.reviewers || []).map((r) => r.username);
    const assignees = (mr.assignees || []).map((a) => a.username);
    const isTest = new RegExp(CONFIG.testProjectPattern, 'i').test(mr.references.full);
    const notes = humanNotes(discussions);
    const fromOthers = notes.filter((n) => n.author.username !== CONFIG.me && n.author.username !== mr.author.username);

    // Latest decision note by someone other than me decides approve vs changes requested.
    let decision = null;
    const saidYes = new Set();
    for (const n of fromOthers) {
      if (hasAny(n.body, CONFIG.changesKeywords)) saidYes.delete(n.author.username);
      if (hasAny(n.body, CONFIG.approveKeywords)) saidYes.add(n.author.username);
      if (hasAny(n.body, CONFIG.changesKeywords)) decision = { kind: 'changes', at: n.created_at, by: n.author.username };
      if (hasAny(n.body, CONFIG.approveKeywords)) decision = { kind: 'approve', at: n.created_at, by: n.author.username };
    }
    const approvedBy = (approvals?.approved_by || []).map((a) => a.user).filter((u) => !isBot(u) && u.username !== CONFIG.me).map((u) => u.username);
    const approvedByMe = (approvals?.approved_by || []).some((a) => a.user?.username === CONFIG.me);

    let auto;
    let reason;
    if (mr.state === 'merged') { auto = 'approved'; reason = 'Merged'; }
    else if (reviewers.some((r) => approveSet.has(r))) { auto = 'approved'; reason = `Handed to ${reviewers.filter((r) => approveSet.has(r)).join(', ')} to merge`; }
    else if (decision?.kind === 'approve') { auto = 'approved'; reason = `${decision.by} said it can be merged`; }
    else if (approvedBy.length) { auto = 'approved'; reason = `Approved by ${approvedBy.join(', ')}`; }
    else if (reviewers.some((r) => r !== CONFIG.me) || fromOthers.length) {
      auto = 'review';
      const who = reviewers.filter((r) => r !== CONFIG.me);
      reason = decision?.kind === 'changes' ? `Changes requested by ${decision.by}` : who.length ? `Reviewer: ${who.join(', ')}` : 'Has review comments';
    } else { auto = 'created'; reason = 'MR open, no reviewer yet'; }

    // Urgent: it was cleared to merge (handed to the approver or a "can merge" note), and afterwards someone
    // called it back: a comment from someone else, assigned back to me, or sent back to a reviewer.
    const systemNotes = [];
    for (const d of discussions) for (const n of d.notes) if (n.system) systemNotes.push(n);
    systemNotes.sort((a, b) => a.created_at.localeCompare(b.created_at));
    // "requested review from @a and @b and removed review request for @c": only the requested part counts.
    const requestedFrom = (body) => ((String(body).match(/requested review from (.*?)(?: and removed review request|$)/i) || [])[1] || '').match(/@[\w.-]+/g)?.map((x) => x.slice(1)) || [];
    const approvalTimes = [
      ...systemNotes.filter((n) => requestedFrom(n.body).some((u) => approveSet.has(u))).map((n) => n.created_at),
      ...fromOthers.filter((n) => hasAny(n.body, CONFIG.approveKeywords)).map((n) => n.created_at),
    ].sort();
    const lastApproval = approvalTimes[approvalTimes.length - 1] || null;
    const callbacks = [];
    if (lastApproval && mr.state === 'opened') {
      for (const n of fromOthers) {
        if (ms(n.created_at) > ms(lastApproval) && !hasAny(n.body, CONFIG.approveKeywords)) callbacks.push({ at: n.created_at, text: `${n.author.username} commented after approval: ${excerpt(n.body).slice(0, 90)}` });
      }
      for (const n of systemNotes) {
        if (n.created_at <= lastApproval) continue;
        if (new RegExp(`assigned to @${CONFIG.me}\\b`).test(n.body)) callbacks.push({ at: n.created_at, text: `${n.author.username} assigned it back to you after approval` });
        else if (requestedFrom(n.body).some((u) => reviewSet.has(u))) callbacks.push({ at: n.created_at, text: `${n.author.username} sent it back to review after approval` });
      }
      callbacks.sort((a, b) => a.at.localeCompare(b.at));
    }
    const urgent = callbacks.length > 0;
    const approvedAt = auto === 'approved' ? (mr.merged_at || lastApproval || mr.updated_at) : null;

    // Reviewers who haven't approved. Without the approvals nobody can be said to be late.
    const awaiting = approvals ? (mr.reviewers || []).filter((u) => !isBot(u) && u.username !== CONFIG.me && !approvedBy.includes(u.username) && !saidYes.has(u.username)).map((u) => u.username) : [];

    let unresolved = 0;
    const threads = [];
    for (const d of discussions) {
      const first = d.notes[0];
      if (!first?.resolvable || first.resolved || isBot(first.author)) continue;
      unresolved++;
      const last = d.notes.filter((n) => !n.system && !isBot(n.author)).pop();
      threads.push({ noteId: last.id, by: first.author.username, lastBy: last.author.username, at: last.created_at, excerpt: excerpt(last.body) });
    }
    const seenAt = state.seen[mrKey(mr)] || '';
    const newComments = fromOthers.filter((n) => ms(n.created_at) > ms(seenAt)).length;
    const lastOther = fromOthers[fromOthers.length - 1];
    const needsYou = mr.state === 'opened' && assignees.includes(CONFIG.me) && (fromOthers.length > 0 || decision?.kind === 'changes');

    return {
      key: mrKey(mr),
      gid: mr.id,
      closedAt: mr.closed_at || null,
      mergedAt: mr.merged_at || null,
      ref: mr.references.full,
      homeRefs: homeRefs(mr),
      project: projectPathOf(mr.references.full),
      projectId: mr.project_id,
      iid: mr.iid,
      title: mr.title,
      url: mr.web_url,
      state: mr.state,
      draft: !!(mr.draft || mr.work_in_progress),
      isTest,
      author: mr.author?.username,
      reviewers,
      assignees,
      approvedByMe,
      sourceBranch: mr.source_branch,
      targetBranch: mr.target_branch,
      mergeStatus: mr.detailed_merge_status || mr.merge_status,
      conflicts: !!mr.has_conflicts,
      pipeline: mr.head_pipeline ? { id: mr.head_pipeline.id, status: mr.head_pipeline.status, url: mr.head_pipeline.web_url, at: mr.head_pipeline.finished_at || mr.head_pipeline.updated_at || null } : null,
      commentCount: notes.length,
      unresolved,
      awaiting,
      threads: threads.slice(-25),
      newComments,
      lastComment: lastOther ? { by: lastOther.author.username, at: lastOther.created_at, excerpt: excerpt(lastOther.body) } : null,
      othersEvents: noteEvents(discussions.flatMap((d) => d.notes)),
      othersNotes: fromOthers.slice(-25).map((n) => ({ id: n.id, at: n.created_at, by: n.author.username, name: n.author.name, excerpt: excerpt(n.body) })),
      decision,
      needsYou,
      urgent,
      urgentReason: urgent ? callbacks[callbacks.length - 1].text : null,
      approvedAt,
      auto,
      reason,
      updatedAt: mr.updated_at,
      mergedAt: mr.merged_at,
    };
  }

  function excerpt(body) {
    return String(body || '').slice(0, 4000)
      .replace(/!\[[^\]]*\]\([^)]*\)(\{[^}]*\})?/g, '[image]')
      .replace(/<[^>]+>/g, ' ')
      .replace(/^>.*$/gm, '')
      .replace(/[#*_`|>]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
  }

  // ---------- branch detection for "In progress" ----------

  function expandHome(p) { return p.replace(/^~(?=\/|$)/, os.homedir()); }

  // Each clone's branches are read once per sync. A git that is too slow keeps the branches it gave last time.
  const lastBranches = new Map();
  let branchReads = new Map();
  function readBranches(folder) {
    return new Promise((resolve) => {
      execFile('git', ['-C', expandHome(folder), 'branch', '--format=%(refname:short)'], { encoding: 'utf8', timeout: 5000, maxBuffer: 10 * 1024 * 1024 }, (e, out) => {
        if (e?.killed) return resolve(lastBranches.get(folder) || []);
        const names = e ? [] : out.split('\n').map((s) => s.trim()).filter(Boolean);
        lastBranches.set(folder, names);
        resolve(names);
      });
    });
  }
  async function localBranches(projectPath, iid) {
    const folder = CONFIG.localFolders?.[projectPath];
    if (!folder) return [];
    if (!branchReads.has(folder)) branchReads.set(folder, readBranches(folder).catch(() => []));
    return (await branchReads.get(folder)).filter((b) => b.startsWith(`${iid}-`));
  }

  async function remoteBranches(projectId, iid) {
    try {
      const list = await gl(`/projects/${projectId}/repository/branches?search=${enc('^' + iid + '-')}&per_page=20`);
      return list.map((b) => b.name);
    } catch { return []; }
  }

  // ---------- board assembly ----------

  let boardCache = null;
  let boardPromise = null;

  // Label events come one per label; group the ones a person made in the same minute into one item.
  function labelChanges(events) {
    const groups = new Map();
    for (const e of events) {
      if (!e.user || e.user.username === CONFIG.me || !e.label) continue;
      const k = `${e.user.username}|${e.created_at.slice(0, 16)}`;
      if (!groups.has(k)) groups.set(k, { id: `l${e.id}`, at: e.created_at, by: e.user.username, name: e.user.name, bot: isBot(e.user), add: [], remove: [] });
      groups.get(k)[e.action === 'add' ? 'add' : 'remove'].push(e.label.name);
    }
    return [...groups.values()].map((g) => ({
      id: g.id, at: g.at, by: g.by, name: g.name, bot: g.bot, kind: 'labels', excerpt: null,
      text: `${[g.add.length ? `added ${g.add.join(', ')}` : '', g.remove.length ? `removed ${g.remove.join(', ')}` : ''].filter(Boolean).join(' and ')} on`,
    })).slice(-20);
  }

  // Backlog: approved for longer than backlogDays, or cancelled (closed without merging) unless moved back by hand.
  function inBacklog(c) {
    if (c.cancelled && !c.manual) return true;
    return c.column === 'approved' && !!c.approvedAt && Date.now() - new Date(c.approvedAt).getTime() > CONFIG.backlogDays * 864e5;
  }

  async function buildBoard() {
    const t0 = Date.now();
    branchReads = new Map();
    const since = new Date(Date.now() - CONFIG.closedIssueDays * 864e5).toISOString();
    // What the person chose to track (the Board's sources); everything is on except MRs they review.
    const src = Layout.sourcesOf(state.layout);
    const none = Promise.resolve([]);
    const [openIssues, recentIssues, myOpenMRsAssigned, myOpenMRsAuthored, authoredOpen, authoredClosed, reviewingMRs, labelled] = await Promise.all([
      src.assigned ? glAll(`/issues?assignee_username=${enc(CONFIG.me)}&scope=all&state=opened`) : none,
      src.assigned ? glAll(`/issues?assignee_username=${enc(CONFIG.me)}&scope=all&state=closed&updated_after=${enc(since)}`, 2) : none,
      src.assignedMRs ? glAll(`/merge_requests?assignee_username=${enc(CONFIG.me)}&scope=all&state=opened`, 2) : none,
      src.wroteMRs ? glAll(`/merge_requests?author_username=${enc(CONFIG.me)}&scope=all&state=opened`, 2) : none,
      // Work items I raised myself (e.g. access requests) get reassigned to the verifier and approver, so fetch them by author too.
      src.createdIssues ? glAll(`/issues?author_username=${enc(CONFIG.me)}&scope=all&state=opened`, 2) : none,
      src.createdIssues ? glAll(`/issues?author_username=${enc(CONFIG.me)}&scope=all&state=closed&updated_after=${enc(since)}`, 2) : none,
      src.reviewing ? glAll(`/merge_requests?reviewer_username=${enc(CONFIG.me)}&scope=all&state=opened`, 2) : none,
      pool(src.labels, 3, followLabel),
    ]);

    const issues = new Map();
    const recentClosed = [...recentIssues, ...authoredClosed].filter((i) => i.closed_at && ms(i.closed_at) >= ms(since));
    for (const i of [...openIssues, ...authoredOpen, ...recentClosed]) issues.set(issueKey(i), i);
    for (const found of labelled) for (const i of found?.issues || []) if (!issues.has(issueKey(i))) issues.set(issueKey(i), i);

    const trackedIssues = await pool(state.trackedIssues, 4, async (ref) => {
      const p = parseRef(ref);
      return gl(`/projects/${enc(p.project)}/issues/${p.iid}`);
    });
    for (const i of trackedIssues) if (i && !i.__error) issues.set(issueKey(i), { ...i, __tracked: true });

    // Related MRs per issue (includes cross-project MRs that mention the issue).
    const issueList = [...issues.values()];
    const issueNotes = await pool(issueList, 6, (i) => memo(`notes:${issueKey(i)}`, i.updated_at, () => gl(`/projects/${i.project_id}/issues/${i.iid}/notes?sort=desc&order_by=created_at&per_page=40`)));
    // Label changes on work items I raised (e.g. an "approved" label on a request) are the progress signal there.
    const labelEvents = await pool(issueList, 6, (i) => (i.author?.username === CONFIG.me
      ? memo(`labels:${issueKey(i)}`, i.updated_at, () => glAll(`/projects/${i.project_id}/issues/${i.iid}/resource_label_events`, 2)) : Promise.resolve([])));
    issueList.forEach((i, idx) => {
      const list = Array.isArray(issueNotes[idx]) ? issueNotes[idx] : [];
      i.__events = [...noteEvents(list), ...labelChanges(Array.isArray(labelEvents[idx]) ? labelEvents[idx] : [])];
      i.__notes = list.filter((n) => !n.system && !isBot(n.author) && n.author.username !== CONFIG.me)
        .map((n) => ({ id: n.id, at: n.created_at, by: n.author.username, name: n.author.name, excerpt: excerpt(n.body) }));
    });
    const related = await pool(issueList, 6, (i) => glAll(`/projects/${i.project_id}/issues/${i.iid}/related_merge_requests`, 2));

    const mrStubs = new Map();
    const issueMRs = new Map();
    issueList.forEach((i, idx) => {
      const list = Array.isArray(related[idx]) ? related[idx] : [];
      issueMRs.set(issueKey(i), list.map(mrKey));
      for (const m of list) mrStubs.set(mrKey(m), m);
    });
    const looseMRKeys = new Set();
    for (const m of [...myOpenMRsAssigned, ...myOpenMRsAuthored, ...reviewingMRs, ...labelled.flatMap((found) => found?.mrs || [])]) {
      if (!mrStubs.has(mrKey(m))) { mrStubs.set(mrKey(m), m); looseMRKeys.add(mrKey(m)); }
    }
    const trackedMRs = await pool(state.trackedMRs, 4, async (ref) => {
      const p = parseRef(ref);
      return gl(`/projects/${enc(p.project)}/merge_requests/${p.iid}`);
    });
    for (const m of trackedMRs) if (m && !m.__error && !mrStubs.has(mrKey(m))) { mrStubs.set(mrKey(m), m); looseMRKeys.add(mrKey(m)); }

    // Full details for every MR that is still relevant (closed-unmerged ones are superseded; keep them light).
    const stubs = [...mrStubs.values()];
    const details = await pool(stubs, 6, async (stub) => {
      if (stub.state === 'closed') return { mr: stub, discussions: [], approvals: null };
      return memo(`mr:${mrKey(stub)}`, stub.updated_at, async () => {
        const [mr, discussions, approvals] = await Promise.all([
          gl(`/projects/${stub.project_id}/merge_requests/${stub.iid}`),
          glAll(`/projects/${stub.project_id}/merge_requests/${stub.iid}/discussions`, 5),
          gl(`/projects/${stub.project_id}/merge_requests/${stub.iid}/approvals`).catch(() => null),
        ]);
        return { mr, discussions, approvals };
      }, (v) => !v.mr.head_pipeline || PIPELINE_DONE.has(v.mr.head_pipeline.status));
    });
    const mrs = new Map();
    stubs.forEach((stub, idx) => {
      const d = details[idx];
      if (!d || d.__error) {
        mrs.set(mrKey(stub), { ...classifyMR(stub, [], null), error: d?.__error || 'failed to load' });
      } else {
        mrs.set(mrKey(stub), classifyMR(d.mr, d.discussions, d.approvals));
      }
      mrs.get(mrKey(stub)).isRelease = Releases.isRelease(stub);
    });

    // An MR is a member of a work item when it closes it. If it closes none of the work items on the board
    // (e.g. a test MR that only says "Relates to"), it joins every work item GitLab relates it to, unless it was
    // already merged or closed before the work item existed: then it's earlier work the work item refers to.
    const knownRefs = new Set(issueList.map((i) => i.references.full));
    const issueMentions = new Map();
    for (const i of issueList) {
      const ik = issueKey(i);
      const members = [];
      const mentions = [];
      for (const mk of issueMRs.get(ik) || []) {
        const m = mrs.get(mk);
        // A release names many work items ("deploy before the MR for #12"); it lives in the Releases section instead.
        if (!m || m.isRelease) continue;
        const homesOnBoard = m.homeRefs.filter((r) => knownRefs.has(r));
        const closesThis = homesOnBoard.includes(i.references.full);
        const finishedAt = m.mergedAt || m.closedAt;
        const olderThanItem = !closesThis && finishedAt && ms(finishedAt) < ms(i.created_at);
        (!olderThanItem && (homesOnBoard.length === 0 || closesThis) ? members : mentions).push(mk);
      }
      issueMRs.set(ik, members);
      issueMentions.set(ik, mentions);
    }

    // Group issues that share a live MR (union-find), unless the user split them apart.
    const parent = new Map(issueList.map((i) => [issueKey(i), issueKey(i)]));
    const find = (k) => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k))); k = parent.get(k); } return k; };
    const splitIssues = new Set(state.splitIssues);
    const splitMRs = new Set(state.splitMRs);
    const mrOwners = new Map();
    for (const [ik, keys] of issueMRs) {
      for (const mk of keys) {
        const m = mrs.get(mk);
        if (!m || m.state === 'closed' || splitMRs.has(mk)) continue;
        if (!mrOwners.has(mk)) mrOwners.set(mk, []);
        mrOwners.get(mk).push(ik);
      }
    }
    for (const owners of mrOwners.values()) {
      const joinable = owners.filter((k) => !splitIssues.has(issueRefByKey(issues, k)));
      for (let i = 1; i < joinable.length; i++) parent.set(find(joinable[i]), find(joinable[0]));
    }

    const groups = new Map();
    for (const i of issueList) {
      const root = find(issueKey(i));
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(i);
    }

    const cards = [];
    for (const groupIssues of groups.values()) {
      groupIssues.sort((a, b) => (a.state === b.state ? b.updated_at.localeCompare(a.updated_at) : a.state === 'opened' ? -1 : 1));
      const keys = new Set();
      const mentioned = new Set();
      for (const i of groupIssues) for (const mk of issueMRs.get(issueKey(i)) || []) if (!splitMRs.has(mk)) keys.add(mk);
      for (const i of groupIssues) for (const mk of issueMentions.get(issueKey(i)) || []) if (!keys.has(mk)) mentioned.add(mk);
      const card = await makeCard({ issues: groupIssues, mrList: [...keys].map((k) => mrs.get(k)).filter(Boolean) });
      card.mentionedMRs = [...mentioned].map((k) => mrs.get(k)).filter((m) => m && m.state !== 'closed')
        .map((m) => ({ key: m.key, ref: m.ref, url: m.url, title: m.title, state: m.state, auto: m.auto, pipeline: m.pipeline }));
      cards.push(card);
    }
    for (const mk of new Set([...looseMRKeys, ...splitMRs])) {
      const m = mrs.get(mk);
      if (m) cards.push(await makeCard({ issues: [], mrList: [m], standaloneMR: true, split: splitMRs.has(mk) }));
    }
    const releases = await releaseCards(mrs, since, cards);
    const inReleases = new Set(releases.map((r) => r.mrs[0].key));
    for (let i = cards.length - 1; i >= 0; i--) if (cards[i].standaloneMR && inReleases.has(cards[i].mrs[0]?.key)) cards.splice(i, 1);

    // Apply manual column moves; a move expires once the automatic status changes.
    let stateDirty = false;
    for (const c of cards) {
      const o = state.columns[c.id];
      if (o && o.auto !== c.auto) { delete state.columns[c.id]; stateDirty = true; }
      else if (o) { c.column = o.column; c.manual = true; }
      c.hidden = state.hidden.includes(c.id);
      c.backlog = inBacklog(c);
    }
    if (stateDirty) saveState();

    cards.sort((a, b) => (b.attention - a.attention) || b.updatedAt.localeCompare(a.updatedAt));
    return {
      generatedAt: new Date().toISOString(), tookMs: Date.now() - t0, me: CONFIG.me, gitlab: WEB, columns: LANES, backlogDays: CONFIG.backlogDays,
      // Page settings: short project names, the drafts folder shown in labels, and the optional "Validate" prompt.
      ui: { shortNames: CONFIG.shortNames || [], draftsDir: CONFIG.draftsDir || '~/mr-drafts', validateCommand: CONFIG.validateCommand || null },
      cards,
      releases,
    };
  }

  // Release MRs (each ships many people's MRs) in the projects of your MRs, that list at least one of yours.
  // They aren't cards in the columns: the Releases section shows them, and your cards link to them.
  async function releaseCards(mrs, since, cards) {
    const mine = [...mrs.values()].filter((m) => !m.isRelease);
    const byRef = new Map(mine.map((m) => [m.ref, m]));
    const projects = [...new Set(mine.filter((m) => !m.isTest).map((m) => m.projectId))];
    const lists = await pool(projects, 4, (pid) => glAll(`/projects/${pid}/merge_requests?state=all&updated_after=${enc(since)}&search=Release&in=title&order_by=updated_at`, 1));
    const found = [];
    for (const list of lists) {
      for (const r of Array.isArray(list) ? list : []) {
        if (!Releases.isRelease(r)) continue;
        const items = Releases.releaseItems(r.description, WEB);
        const yours = Releases.mineIn(items, CONFIG.me, new Set(byRef.keys()));
        if (yours.length) found.push({ stub: r, items, yours });
      }
    }
    const details = await pool(found, 4, ({ stub }) => (stub.state !== 'opened' ? { mr: stub, discussions: [] }
      : memo(`mr:${mrKey(stub)}`, stub.updated_at, async () => {
        const [mr, discussions] = await Promise.all([
          gl(`/projects/${stub.project_id}/merge_requests/${stub.iid}`),
          glAll(`/projects/${stub.project_id}/merge_requests/${stub.iid}/discussions`, 5),
        ]);
        return { mr, discussions, approvals: null };
      }, (v) => !v.mr.head_pipeline || PIPELINE_DONE.has(v.mr.head_pipeline.status))));
    const cardOf = new Map(cards.flatMap((c) => c.mrs.map((m) => [m.ref, c])));
    const out = [];
    for (let i = 0; i < found.length; i++) {
      const d = details[i];
      if (!d || d.__error) continue;
      const { items, yours } = found[i];
      const m = classifyMR(d.mr, d.discussions, null);
      const mentions = Releases.openMentions(d.discussions, CONFIG.me, isBot);
      const status = Releases.releaseStatus({ state: m.state, mentions, labels: d.mr.labels, mine: yours.length, total: items.length, unresolved: m.unresolved });
      // The review rules for normal MRs would read a release's many comments as review of your work.
      Object.assign(m, { isRelease: true, reason: status.reason, urgent: false, urgentReason: null, needsYou: false });
      const card = await makeCard({ issues: [], mrList: [m], standaloneMR: true });
      const link = (it) => ({ ref: it.ref, url: it.url, iid: it.iid, title: byRef.get(it.ref)?.title || null, state: byRef.get(it.ref)?.state || null, cardId: cardOf.get(it.ref)?.id || null });
      Object.assign(card, {
        reason: status.reason,
        asked: status.asked,
        finishedAt: status.finished ? m.mergedAt || m.closedAt || m.updatedAt : null,
        release: { yours: yours.map(link), total: items.length, stage: (d.mr.labels || []).find((l) => /^DO::/.test(l))?.slice(4) || null, mentions, merged: m.state === 'merged' },
      });
      out.push(card);
      for (const it of yours) {
        const c = cardOf.get(it.ref);
        if (c) (c.releases ||= []).push({ ref: m.ref, url: m.url, iid: m.iid, title: m.title, state: m.state, asked: status.asked, cardId: card.id, about: it.ref });
      }
    }
    return Releases.orderReleases(out);
  }

  // Open work items and MRs with a label, anywhere the person can see, or in one project or group. 20 of each at most, to keep syncs light.
  async function followLabel(l) {
    const base = l.scope === 'project' ? `/projects/${enc(l.path)}` : l.scope === 'group' ? `/groups/${enc(l.path)}` : '';
    const query = `labels=${enc(l.label)}&state=opened&per_page=20${l.scope === 'anywhere' ? '&scope=all' : ''}`;
    const [issues, mrs] = await Promise.all([
      l.kind !== 'mrs' ? gl(`${base}/issues?${query}`).catch(() => []) : [],
      l.kind !== 'issues' ? gl(`${base}/merge_requests?${query}`).catch(() => []) : [],
    ]);
    return { issues: Array.isArray(issues) ? issues : [], mrs: Array.isArray(mrs) ? mrs : [] };
  }

  function issueRefByKey(issues, key) { return issues.get(key)?.references.full; }

  // ---------- requests: work items I raised myself, with no MR (access requests and the like) ----------
  // They move through labels set in config.requestLabels (verification -> waitingApproval -> approved -> done).
  // Without that setting, work items you raised follow the normal branch/MR rules.
  const REQ = CONFIG.requestLabels || null;
  const reqLabels = REQ ? new Set(Object.values(REQ).flat()) : new Set();
  const hasLabel = (labels, list) => (list || []).some((l) => labels.includes(l));
  function isRequest(issues) {
    return !!REQ && issues.length > 0
      && issues.every((i) => i.author?.username === CONFIG.me)
      && issues.some((i) => (i.labels || []).some((l) => reqLabels.has(l)));
  }
  function requestStatus(issues, labels, closed) {
    if (closed) return { auto: 'approved', reason: 'Request closed' };
    if (hasLabel(labels, REQ.done)) return { auto: 'approved', reason: `Request carried out (${REQ.done.find((l) => labels.includes(l))})` };
    if (hasLabel(labels, REQ.approved)) return { auto: 'approved', reason: 'Request approved' };
    const who = issues.flatMap((i) => i.assignees || []).map((a) => a.username).filter((u) => u !== CONFIG.me);
    const by = who.length ? ` · with @${who.join(', @')}` : '';
    if (hasLabel(labels, REQ.waitingApproval)) return { auto: 'review', reason: `Verified, waiting for approval${by}` };
    return { auto: 'review', reason: `Waiting for verification${by}` };
  }
  async function requestApprovedAt(issues) {
    const finished = new Set([...(REQ.approved || []), ...(REQ.done || [])]);
    const times = await pool(issues, 3, async (i) => {
      if (i.closed_at) return i.closed_at;
      const ev = await glAll(`/projects/${i.project_id}/issues/${i.iid}/resource_label_events`, 2).catch(() => []);
      const hit = (Array.isArray(ev) ? ev : []).filter((e) => e.action === 'add' && finished.has(e.label?.name || '')).map((e) => e.created_at);
      return hit.sort()[0] || i.updated_at;
    });
    return times.filter((t) => typeof t === 'string').sort().pop() || null;
  }

  async function makeCard({ issues, mrList, standaloneMR = false, split = false }) {
    const live = mrList.filter((m) => m.state !== 'closed');
    const main = live.filter((m) => !m.isTest);
    const decisive = main.length ? main : live;
    const allIssuesClosed = issues.length > 0 && issues.every((i) => i.state === 'closed');

    let auto;
    let reason;
    let branches = [];
    const labelsAll = [...new Set(issues.flatMap((i) => i.labels || []))];
    const severityLabel = labelsAll.filter((l) => /^Severity::\d/.test(l)).sort().pop() || null;
    const severityLevel = severityLabel ? Number(severityLabel.match(/^Severity::(\d)/)[1]) : null;
    const openMRs = mrList.filter((m) => m.state === 'opened');
    const closedMRs = mrList.filter((m) => m.state === 'closed');
    // Cancelled: nothing open and nothing merged, and either the work item was closed or there is no work item.
    const cancelled = live.length === 0 && closedMRs.length > 0 && (allIssuesClosed || issues.length === 0);
    // A closed work item only counts as done once its MRs are merged or closed too.
    const isDone = cancelled || (allIssuesClosed && openMRs.length === 0) || (live.length > 0 && live.every((m) => m.state === 'merged'));
    const closedRef = closedMRs.length ? closedMRs[closedMRs.length - 1].ref.split('/').pop() : null;
    const urgentMRs = live.filter((m) => m.urgent);
    if (severityLevel >= CONFIG.urgentSeverity && !isDone) {
      auto = 'urgent';
      reason = `${severityLabel.replace('Severity::', 'Severity ')}${urgentMRs.length ? ` · ${urgentMRs[0].urgentReason}` : ''}`;
    } else if (urgentMRs.length) {
      auto = 'urgent';
      reason = `${urgentMRs[0].ref.split('/').pop()}: ${urgentMRs[0].urgentReason}`;
    } else if (cancelled) {
      auto = 'approved';
      reason = issues.length ? `Work item closed, ${closedRef} closed without merging` : `${closedRef} closed without merging`;
    } else if (decisive.length) {
      // The card is only as far along as its least advanced main MR.
      const slowest = decisive.reduce((a, b) => (RANK[b.auto] < RANK[a.auto] ? b : a));
      auto = slowest.auto;
      reason = decisive.length > 1 ? `${slowest.ref.split('/').pop()}: ${slowest.reason}` : slowest.reason;
      if (allIssuesClosed && openMRs.length) reason += ' · work item closed but MR still open';
    } else if (isRequest(issues)) {
      ({ auto, reason } = requestStatus(issues, labelsAll, allIssuesClosed));
    } else if (allIssuesClosed) {
      auto = 'approved'; reason = 'Work item closed';
    } else {
      for (const i of issues) {
        const p = i.references.full.replace(/#\d+$/, '');
        branches.push(...(await localBranches(p, i.iid)).map((b) => ({ name: b, where: 'local', project: p })));
        branches.push(...(await remoteBranches(i.project_id, i.iid)).map((b) => ({ name: b, where: 'remote', project: p })));
      }
      auto = branches.length ? 'inProgress' : 'notStarted';
      reason = branches.length ? `Branch ${branches[0].name} (${branches[0].where})` : 'No branch or MR yet';
      // The work item is still open but its MR was closed without merging: say so instead of "no MR".
      if (closedRef) reason = branches.length ? `${closedRef} closed without merging · ${reason}` : `${closedRef} closed without merging, no new MR yet`;
    }

    let approvedAt = auto !== 'approved' ? null
      : [...decisive.map((m) => m.approvedAt), ...(allIssuesClosed ? issues.map((i) => i.closed_at) : []), ...(cancelled ? closedMRs.map((m) => m.closedAt || m.updatedAt) : [])].filter(Boolean).sort().pop() || null;
    if (auto === 'approved' && !approvedAt && !decisive.length && isRequest(issues)) approvedAt = await requestApprovedAt(issues);
    const done = isDone;
    const id = standaloneMR ? `m:${mrList[0].ref}` : `i:${issues.map((i) => i.references.full).sort()[0]}`;
    const labels = [...new Set(issues.flatMap((i) => i.labels || []))];
    const updatedAt = [...issues.map((i) => i.updated_at), ...mrList.map((m) => m.updatedAt)].sort().pop() || '';
    const attention = (allIssuesClosed && openMRs.length ? 8 : 0) + live.reduce((n, m) => n + (m.needsYou ? 10 : 0) + m.newComments + (m.pipeline?.status === 'failed' ? 5 : 0), 0);

    return {
      id,
      title: issues[0]?.title || mrList[0]?.title || '(untitled)',
      issues: issues.map((i) => ({
        key: issueKey(i),
        gid: i.id,
        projectId: i.project_id,
        ref: i.references.full,
        project: i.references.full.replace(/#\d+$/, ''),
        iid: i.iid,
        title: i.title,
        url: i.web_url,
        state: i.state,
        type: i.issue_type,
        labels: i.labels || [],
        milestone: i.milestone?.title || null,
        othersNotes: i.__notes || [],
        othersEvents: i.__events || [],
        dueDate: i.due_date,
        tracked: !!i.__tracked,
        assigned: (i.assignees || []).some((a) => a.username === CONFIG.me),
        request: i.author?.username === CONFIG.me,
      })),
      mrs: mrList.sort((a, b) => Number(a.isTest) - Number(b.isTest) || (a.state === 'closed') - (b.state === 'closed')),
      branches,
      auto,
      column: auto,
      reason,
      manual: false,
      done,
      cancelled,
      standaloneMR,
      split,
      approvedAt,
      drafts: draftsFor(issues.map((i) => i.iid)),
      labels,
      // The person's part in this card, for columns and rules that ask about "you".
      roles: {
        assigned: issues.some((i) => (i.assignees || []).some((a) => a.username === CONFIG.me)) || live.some((m) => m.assignees.includes(CONFIG.me)),
        wrote: issues.some((i) => i.author?.username === CONFIG.me) || live.some((m) => m.author === CONFIG.me),
        reviewing: live.some((m) => m.state === 'opened' && m.reviewers.includes(CONFIG.me)),
        approved: live.some((m) => m.approvedByMe),
      },
      priority: labels.find((l) => /^P\d$/.test(l)) || null,
      severity: severityLabel ? severityLabel.replace(/^Severity::\d\s*-\s*/, '') : null,
      severityLevel,
      attention,
      updatedAt,
    };
  }

  async function getBoard(force) {
    if (!force && boardCache && now() - boardCache.at < BOARD_TTL_MS) return boardCache.data;
    if (!boardPromise) {
      if (!force) waitForGitlab();
      boardPromise = buildBoard()
        .then((data) => { boardCache = { at: now(), data }; recordHistory(data.cards); return data; })
        .finally(() => { boardPromise = null; });
    }
    return boardPromise;
  }
  // Kept as the last good board, shown while GitLab is down.
  function invalidate() { if (boardCache) boardCache.at = -Infinity; }
  // While GitLab is down a page gets the last good board instead of an error, and is told so.
  async function boardOrLastGood() {
    try {
      return await getBoard(false);
    } catch (e) {
      if (!boardCache || !gate.status().down) throw e;
      return boardCache.data;
    }
  }
  function outage() {
    const s = gate.status();
    if (!s.down) return null;
    return { since: new Date(s.since).toISOString(), retryInSeconds: Math.max(0, Math.ceil((s.nextAt - now()) / 1000)), reason: s.reason };
  }

  // ---------- MR detail (comments + pipeline) ----------

  const mdCache = new Map();
  let mdCacheSize = 0;
  async function renderMarkdown(text, project) {
    const key = project + '\0' + text;
    if (mdCache.has(key)) return mdCache.get(key);
    let html;
    try {
      const r = await gl('/markdown', { method: 'POST', body: { text, gfm: true, project } });
      html = absolutize(r.html);
    } catch {
      html = `<pre>${escapeHtml(text)}</pre>`;
    }
    if (mdCacheSize > 8e6) { mdCache.clear(); mdCacheSize = 0; }
    mdCacheSize += key.length + html.length;
    mdCache.set(key, html);
    return html;
  }
  function absolutize(html) {
    return proxyUploads(String(html).replace(/(href|src|data-src)="\/(?!\/)/g, `$1="${WEB}/`));
  }

  // GitLab uploads need a login, and GitLab renders images as lazy placeholders (real URL in data-src).
  // Point every upload at our own /api/upload proxy and swap data-src into src so images show.
  const WEB_RE = WEB.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const UPLOAD_URL_RE = new RegExp(`${WEB_RE}/(?:-/project/(\\d+)|([\\w.-]+(?:/[\\w.-]+)+?))/uploads/([0-9a-f]{32})/([^"?#\\s]+)`, 'g');
  function proxyUploads(html) {
    const out = html.replace(UPLOAD_URL_RE, (_, id, projPath, secret, file) => `/api/upload/${id || enc(projPath)}/${secret}/${file}`);
    return out.replace(/<(img|video|source)\b([^<>]*)>/g, (tag, name, attrs) => {
      const ds = attrs.match(/\sdata-src="([^"]*)"/);
      const src = (ds || attrs.match(/\ssrc="([^"]*)"/) || [])[1] || '';
      // Images hosted outside GitLab (e.g. CodeRabbit badges) are not fetched; show their alt text instead.
      if (/^https?:\/\//.test(src) && !src.startsWith(WEB + '/')) {
        const alt = (attrs.match(/\salt="([^"]*)"/) || [])[1] || 'image';
        return `<span class="ext-img" title="External image not loaded">${alt.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</span>`;
      }
      if (!ds) return tag;
      const fixed = attrs
        .replace(/\ssrc="[^"]*"/, '')
        .replace(/\sdata-src="/, ' src="')
        .replace(/\sclass="([^"]*)"/, (m, c) => ` class="${c.replace(/\blazy\b/, '').trim()}"`);
      return `<${name}${fixed}${name === 'img' ? ' loading="lazy"' : ''}>`;
    });
  }

  const UPLOAD_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', pdf: 'application/pdf' };
  const uploadCache = new Map();
  let uploadCacheBytes = 0;
  async function fetchUpload(proj, secret, file) {
    const key = `${proj}/${secret}/${file}`;
    if (uploadCache.has(key)) return uploadCache.get(key);
    const res = await gitlabFetch(`${API}/projects/${proj}/uploads/${secret}/${encodeURIComponent(file)}`, { headers: auth() });
    if (!res.ok) { const e = new Error(`upload ${res.status}`); e.status = res.status; throw e; }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < Math.min(15 * 1024 * 1024, MAX_UPLOAD_CACHE)) {
      uploadCache.set(key, buf);
      uploadCacheBytes += buf.length;
      for (const [k, v] of uploadCache) { if (uploadCacheBytes <= MAX_UPLOAD_CACHE) break; uploadCache.delete(k); uploadCacheBytes -= v.length; }
    }
    return buf;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  const SYSTEM_EVENT_RE = /(requested review|removed review request|assigned to|merged|closed|reopened|approved this|unapproved|marked this merge request as (ready|draft)|added \d+ commits?|mentioned in)/i;

  async function mrDetail(projectId, iid) {
    const [mr, discussions, pipelines] = await Promise.all([
      gl(`/projects/${projectId}/merge_requests/${iid}`),
      glAll(`/projects/${projectId}/merge_requests/${iid}/discussions`, 5),
      gl(`/projects/${projectId}/merge_requests/${iid}/pipelines?per_page=5`).catch(() => []),
    ]);
    const approvals = await gl(`/projects/${projectId}/merge_requests/${iid}/approvals`).catch(() => null);
    const project = projectPathOf(mr.references.full);
    const summary = classifyMR(mr, discussions, approvals);

    const [{ threads, events }, files] = await Promise.all([buildThreads(discussions, project), mrFiles(projectId, iid)]);

    const head = mr.head_pipeline || pipelines[0] || null;
    let jobs = [];
    if (head) {
      jobs = (await glAll(`/projects/${projectId}/pipelines/${head.id}/jobs`, 3).catch(() => [])).map((j) => ({
        id: j.id, name: j.name, stage: j.stage, status: j.status, url: j.web_url,
        duration: j.duration, allowFailure: j.allow_failure, startedAt: j.started_at, finishedAt: j.finished_at,
        failureReason: j.failure_reason || null,
      }));
      // Keep only the latest attempt of each job.
      const latest = new Map();
      for (const j of jobs.sort((a, b) => a.id - b.id)) latest.set(`${j.stage}\0${j.name}`, j);
      jobs = [...latest.values()];
    }

    const description = mr.description ? await renderMarkdown(mr.description, project) : '';
    return {
      summary,
      description,
      createdAt: mr.created_at,
      labels: mr.labels,
      changesCount: mr.changes_count,
      approvals: approvals ? { required: approvals.approvals_required, left: approvals.approvals_left, by: (approvals.approved_by || []).map((a) => a.user.username) } : null,
      pipeline: head ? { id: head.id, status: head.status, url: head.web_url, ref: head.ref, sha: (head.sha || '').slice(0, 8), createdAt: head.created_at, updatedAt: head.updated_at } : null,
      recentPipelines: pipelines.map((p) => ({ id: p.id, status: p.status, url: p.web_url, sha: (p.sha || '').slice(0, 8), createdAt: p.created_at })),
      jobs,
      threads,
      events,
      files,
    };
  }

  // ---------- the latest pipeline on each project's branch ----------

  const BRANCH_TTL_MS = 2 * 60 * 1000;
  const PROJECT_TTL_MS = 60 * 60 * 1000;
  // key -> { at, value, pending }. Holds only what the saved pages ask for now.
  const branchCache = new Map();
  const projectCache = new Map();
  async function projectInfo(path) {
    const hit = projectCache.get(path);
    if (hit && now() - hit.at < PROJECT_TTL_MS) return hit.value;
    const p = await gl(`/projects/${enc(path)}`);
    const value = { branch: p.default_branch || '', url: p.web_url };
    projectCache.set(path, { at: now(), value });
    return value;
  }
  async function readBranch({ path, branch }) {
    const none = { path, branch, ref: branch, url: `${WEB}/${path}`, pipeline: null, failedJobs: [] };
    try {
      const project = await projectInfo(path);
      const ref = branch || project.branch;
      const out = { ...none, ref, url: project.url || none.url };
      if (!ref) return out;
      const [p] = await gl(`/projects/${enc(path)}/pipelines?ref=${enc(ref)}&per_page=1`);
      if (!p) return out;
      out.pipeline = { id: p.id, status: p.status, url: p.web_url, at: p.updated_at || p.created_at };
      // The jobs are a detail: without them the row still shows the failure.
      if (p.status === 'failed') {
        const jobs = await gl(`/projects/${enc(path)}/pipelines/${p.id}/jobs?scope[]=failed&per_page=100`).catch(() => []);
        out.failedJobs = jobs.filter((j) => !j.allow_failure).map((j) => ({ name: j.name, stage: j.stage, url: j.web_url }));
      }
      return out;
    } catch (e) {
      if (e.status === 404) return { ...none, error: 'notFound' };
      if (e.status === 403) return { ...none, error: 'noAccess' };
      throw e;
    }
  }
  function branchPipeline(want, force) {
    const key = Pipelines.branchKey(want);
    const hit = branchCache.get(key) || { at: -Infinity, value: null, pending: null };
    branchCache.set(key, hit);
    if (hit.pending) return hit.pending;
    if (!force && now() - hit.at < BRANCH_TTL_MS) return hit.value;
    const last = () => hit.value || { ...want, ref: want.branch, url: `${WEB}/${want.path}`, pipeline: null, failedJobs: [], error: 'failed' };
    if (!force && !gate.ready()) return last();
    hit.pending = readBranch(want).then((value) => { hit.at = now(); hit.value = value; return value; }, last).finally(() => { hit.pending = null; });
    return hit.pending;
  }
  async function projectPipelines(force) {
    const layout = state.layout || Layout.defaultLayout();
    if (!Pipelines.hasPipelines(layout)) return { items: [] };
    const wanted = Pipelines.wantedBranches(layout, Pipelines.followsCards(layout) ? (await boardOrLastGood()).cards : []);
    const keys = new Set(wanted.map(Pipelines.branchKey));
    for (const key of branchCache.keys()) if (!keys.has(key)) branchCache.delete(key);
    return { items: await pool(wanted, 4, (w) => branchPipeline(w, force)) };
  }

  // Files the MR changes, with +/- counts and flags for files that need a second look.
  const SHARED_FILE_RE = /(^|\/)(includes?|inc)\//;
  const SECRET_FILE_RE = /(^|\/)(\.env(\..*)?|auth\.json|credentials\.json|secrets?\.(json|ya?ml))$|\.(pem|key|p12)$/i;
  // Extra file names (e.g. a project's local DB config) to flag, from config.secretFiles.
  const EXTRA_SECRET_FILES = new Set((CONFIG.secretFiles || []).map((n) => n.toLowerCase()));
  const isSecretFile = (p) => SECRET_FILE_RE.test(p) || EXTRA_SECRET_FILES.has(p.split('/').pop().toLowerCase());
  async function mrFiles(projectId, iid) {
    let list;
    try {
      list = await glAll(`/projects/${projectId}/merge_requests/${iid}/diffs`, 5);
    } catch {
      list = (await gl(`/projects/${projectId}/merge_requests/${iid}/changes`).catch(() => ({ changes: [] }))).changes || [];
    }
    return list.map((f) => {
      let add = 0;
      let del = 0;
      for (const line of String(f.diff || '').split('\n')) {
        if (line.startsWith('+') && !line.startsWith('+++')) add++;
        else if (line.startsWith('-') && !line.startsWith('---')) del++;
      }
      const path = f.new_path || f.old_path;
      return {
        path,
        oldPath: f.renamed_file ? f.old_path : null,
        status: f.new_file ? 'added' : f.deleted_file ? 'deleted' : f.renamed_file ? 'renamed' : 'modified',
        additions: add,
        deletions: del,
        tooLarge: !!(f.too_large || f.collapsed),
        shared: SHARED_FILE_RE.test(path),
        secret: isSecretFile(path),
      };
    });
  }

  // (1) Tail of a job log, without ANSI colours and GitLab section markers.
  async function jobLog(projectId, jobId, lines = 200) {
    const res = await gl(`/projects/${projectId}/jobs/${jobId}/trace`, { raw: true });
    const text = (await res.text())
      .replace(/section_(start|end):\d+:[\w.-]{1,200}(\[[^\]\n]{0,200}\])?\r?/g, '')
      .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
      .replace(/\r(?!\n)/g, '\n');
    // Runner log lines start with "<timestamp> <stream id><O|E>[+] "; keep only the message.
    const all = text.split('\n').map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z \d+[OE]\+?\s?/, ''));
    while (all.length && !all[all.length - 1].trim()) all.pop();
    return { totalLines: all.length, lines: all.slice(-lines).join('\n') };
  }

  // (5) MR drafts and screenshots in config.draftsDir, matched to work items by the "<iid>-" file name prefix.
  const DRAFTS_DIR = CONFIG.draftsDir === null ? null : expandHome(CONFIG.draftsDir || '~/mr-drafts');
  const DRAFT_IMG = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
  function draftsFor(iids) {
    if (!DRAFTS_DIR) return [];
    let names = [];
    try { names = fs.readdirSync(DRAFTS_DIR); } catch { return []; }
    const out = [];
    for (const name of names) {
      const m = name.match(/^(\d+)-.+\.(md|png|jpe?g|gif|webp)$/i);
      if (!m || !iids.includes(Number(m[1]))) continue;
      let st;
      try { st = fs.statSync(path.join(DRAFTS_DIR, name)); } catch { continue; }
      if (!st.isFile()) continue;
      out.push({ name, iid: Number(m[1]), kind: m[2].toLowerCase() === 'md' ? 'md' : 'image', size: st.size, modifiedAt: st.mtime.toISOString() });
    }
    return out.sort((a, b) => (a.kind === b.kind ? b.modifiedAt.localeCompare(a.modifiedAt) : a.kind === 'md' ? -1 : 1));
  }
  function draftPath(name) {
    if (!DRAFTS_DIR || !/^\d+-[\w.-]+\.(md|png|jpe?g|gif|webp)$/i.test(name)) return null;
    const full = path.join(DRAFTS_DIR, name);
    return path.dirname(full) === DRAFTS_DIR ? full : null;
  }
  async function draftDetail(name, project) {
    const full = draftPath(name);
    if (!full || !name.endsWith('.md')) { const e = new Error('not a draft'); e.status = 404; throw e; }
    const raw = fs.readFileSync(full, 'utf8');
    // A leading HTML comment holds MR settings (title, labels, target); show it as a box, not hidden.
    const m = raw.match(/^\s*<!--([\s\S]*?)-->\s*/);
    const settings = m ? m[1].trim() : null;
    const body = m ? raw.slice(m[0].length) : raw;
    return { name, settings, body, html: await renderMarkdown(body, project || '') };
  }

  async function issueDetail(projectId, iid) {
    const [issue, discussions] = await Promise.all([
      gl(`/projects/${projectId}/issues/${iid}`),
      glAll(`/projects/${projectId}/issues/${iid}/discussions`, 5),
    ]);
    const project = projectPathOf(issue.references.full);
    const { threads, events } = await buildThreads(discussions, project);
    return {
      ref: issue.references.full,
      title: issue.title,
      url: issue.web_url,
      state: issue.state,
      type: issue.issue_type,
      labels: issue.labels || [],
      author: issue.author?.username,
      assignees: (issue.assignees || []).map((a) => a.username),
      milestone: issue.milestone?.title || null,
      dueDate: issue.due_date,
      createdAt: issue.created_at,
      updatedAt: issue.updated_at,
      closedAt: issue.closed_at,
      description: issue.description ? await renderMarkdown(issue.description, project) : '',
      threads,
      events,
    };
  }

  async function buildThreads(discussions, project) {
    const threads = [];
    const events = [];
    for (const d of discussions) {
      const first = d.notes[0];
      if (!first) continue;
      if (first.system) {
        if (SYSTEM_EVENT_RE.test(first.body)) events.push({ id: first.id, by: first.author.username, at: first.created_at, text: excerpt(first.body) });
        continue;
      }
      threads.push({
        id: d.id,
        resolvable: !!first.resolvable,
        resolved: !!first.resolved,
        position: first.position ? { file: first.position.new_path || first.position.old_path, line: first.position.new_line || first.position.old_line } : null,
        notes: d.notes.filter((n) => !n.system).map((n) => ({
          id: n.id,
          author: { username: n.author.username, name: n.author.name, avatar: n.author.avatar_url },
          bot: isBot(n.author),
          at: n.created_at,
          body: n.body,
        })),
      });
    }
    const allNotes = threads.flatMap((t) => t.notes);
    await pool(allNotes, 6, async (n) => {
      // Tool reports (bot comments, or comments starting with an HTML comment, e.g. CodeRabbit walkthroughs) fold into one line.
      n.automated = n.bot || /^\s*<!--/.test(n.body);
      n.summary = excerpt(n.body).slice(0, 120);
      n.html = await renderMarkdown(n.body, project);
      delete n.body;
    });
    return { threads, events: events.sort((a, b) => a.at.localeCompare(b.at)) };
  }

  // ---------- mentions (GitLab to-dos where someone @mentioned me) ----------

  let todosCache = null;
  async function getTodos(force) {
    if (!force && todosCache && Date.now() - todosCache.at < BOARD_TTL_MS) return todosCache.data;
    const [pending, done] = await Promise.all([
      glAll('/todos?state=pending', 2),
      glAll('/todos?state=done', 1),
    ]);
    // One odd to-do must not stop the rest, or Sync, which reads them all.
    const data = [...pending, ...done].filter((t) => typeof t?.created_at === 'string').map((t) => (t.author ? t : { ...t, author: { username: 'unknown', name: 'Unknown person' } }));
    todosCache = { at: Date.now(), data };
    return todosCache.data;
  }

  // The mentions are cached, but their cards are looked up each time: the board may have loaded, or changed, since.
  async function getMentions(force) {
    const data = await readMentions(force);
    const cardOf = new Map();
    for (const c of boardCache?.data.cards || []) for (const x of [...c.issues, ...c.mrs]) cardOf.set(x.ref, c.id);
    for (const m of data.items) m.cardId = cardOf.get(m.ref) || null;
    return data;
  }

  let mentionsCache = null;
  async function readMentions(force) {
    if (!force && mentionsCache && Date.now() - mentionsCache.at < BOARD_TTL_MS) return mentionsCache.data;
    const todos = await getTodos(force);
    const items = todos
      .filter((t) => MENTION_ACTIONS.has(t.action_name) && t.author?.username !== CONFIG.me)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 80);
    const out = await pool(items, 6, async (t) => {
      const ref = t.target?.references?.full || `${t.project?.path_with_namespace || ''}${t.target_type === 'MergeRequest' ? '!' : '#'}${t.target?.iid ?? ''}`;
      return {
        id: t.id,
        action: t.action_name,
        pending: t.state === 'pending',
        kind: t.target_type === 'MergeRequest' ? 'mr' : 'issue',
        ref,
        title: t.target?.title || '',
        targetState: t.target?.state || '',
        url: t.target_url,
        author: { username: t.author.username, name: t.author.name },
        bot: isBot(t.author),
        at: t.created_at,
        excerpt: excerpt(t.body),
        html: await renderMarkdown(String(t.body || ''), t.project?.path_with_namespace || ''),
      };
    });
    // GitLab keeps a to-do pending until it is marked done there; the badge only counts ones not yet looked at here.
    const seenAt = state.mentionsSeenAt || '';
    for (const m of out) m.unseen = m.pending && ms(m.at) > ms(seenAt) && (!m.targetState || m.targetState === 'opened');
    const data = { pendingCount: out.filter((m) => m.pending && !m.bot).length, unseenCount: out.filter((m) => m.unseen && !m.bot).length, items: out };
    mentionsCache = { at: Date.now(), data };
    return data;
  }

  // ---------- notifications (to-dos + new comments on items on the board) ----------

  const TODO_TEXT = {
    assigned: 'assigned you to', mentioned: 'mentioned you in', directly_addressed: 'replied to you in',
    review_requested: 'requested your review on', review_submitted: 'reviewed', build_failed: 'pipeline failed on',
    unmergeable: 'can no longer be merged:', approval_required: 'needs your approval on', marked: 'added a to-do on',
    merge_train_removed: 'removed from merge train:', member_access_requested: 'requested access to',
  };
  const todoRef = (t) => t.target?.references?.full || `${t.project?.path_with_namespace || ''}${t.target_type === 'MergeRequest' ? '!' : '#'}${t.target?.iid ?? ''}`;

  async function getNotifications(force) {
    if (!state.notifSeenAt) { state.notifSeenAt = new Date().toISOString(); saveState(); }
    const [board, todos] = await Promise.all([getBoard(false), getTodos(force)]);
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    // Releases are beside the board, not on it, but what happens on them is news too.
    const cards = [...board.cards, ...(board.releases || [])];
    const where = new Map();
    for (const c of cards) {
      for (const i of c.issues) where.set(i.ref, { cardId: c.id, issueKey: i.key });
      for (const m of c.mrs) where.set(m.ref, { cardId: c.id, mrKey: m.key });
    }
    const items = [];
    const todoNotes = new Set();
    for (const t of todos) {
      if (ms(t.created_at) < ms(since) || t.author?.username === CONFIG.me) continue;
      const ref = todoRef(t);
      const noteId = Number((String(t.target_url || '').match(/#note_(\d+)/) || [])[1]) || null;
      if (noteId) todoNotes.add(noteId);
      const isNote = MENTION_ACTIONS.has(t.action_name);
      items.push({
        id: `t:${t.id}`, kind: t.action_name, text: TODO_TEXT[t.action_name] || t.action_name.replace(/_/g, ' '),
        at: t.created_at, actor: { username: t.author.username, name: t.author.name }, bot: isBot(t.author),
        target: { ref, kind: t.target_type === 'MergeRequest' ? 'mr' : 'issue', title: t.target?.title || '', url: t.target_url },
        excerpt: isNote ? excerpt(t.body) : null, ...where.get(ref),
      });
    }
    const pushComment = (n, target, loc) => {
      if (ms(n.at) < ms(since) || todoNotes.has(n.id)) return;
      items.push({ id: `n:${n.id}`, kind: 'comment', text: 'commented on', at: n.at, actor: { username: n.by, name: n.name }, bot: false, target, excerpt: n.excerpt, ...loc });
    };
    const seenNotes = new Set();
    for (const c of cards) {
      for (const m of c.mrs) for (const n of m.othersNotes || []) {
        if (seenNotes.has(n.id)) continue;
        seenNotes.add(n.id);
        pushComment(n, { ref: m.ref, kind: 'mr', title: m.title, url: `${m.url}#note_${n.id}` }, { cardId: c.id, mrKey: m.key });
      }
      for (const i of c.issues) for (const n of i.othersNotes || []) {
        if (seenNotes.has(n.id)) continue;
        seenNotes.add(n.id);
        pushComment(n, { ref: i.ref, kind: 'issue', title: i.title, url: `${i.url}#note_${n.id}` }, { cardId: c.id, issueKey: i.key });
      }
    }
    const pushEvent = (e, target, loc) => {
      const id = `e:${e.id}`;
      if (ms(e.at) < ms(since) || seenNotes.has(id)) return;
      seenNotes.add(id);
      items.push({ id, kind: e.kind, text: e.text, at: e.at, actor: { username: e.by, name: e.name }, bot: e.bot, target, excerpt: e.excerpt, ...loc });
    };
    for (const c of cards) {
      for (const m of c.mrs) {
        const loc = { cardId: c.id, mrKey: m.key };
        for (const e of m.othersEvents || []) pushEvent(e, { ref: m.ref, kind: 'mr', title: m.title, url: typeof e.id === 'number' ? `${m.url}#note_${e.id}` : m.url }, loc);
        // GitLab emails a failed pipeline on your MR; the head pipeline is what counts.
        if (m.state === 'opened' && m.pipeline?.status === 'failed' && m.pipeline.at && ms(m.pipeline.at) >= ms(since)) {
          items.push({ id: `p:${m.pipeline.id}`, kind: 'build_failed', text: 'pipeline failed on', at: m.pipeline.at, actor: { username: 'gitlab', name: 'Pipeline' }, bot: false, target: { ref: m.ref, kind: 'mr', title: m.title, url: m.pipeline.url }, excerpt: null, ...loc });
        }
      }
      for (const i of c.issues) for (const e of i.othersEvents || []) pushEvent(e, { ref: i.ref, kind: 'issue', title: i.title, url: i.url }, { cardId: c.id, issueKey: i.key });
    }
    const read = new Set(state.notifRead || []);
    for (const it of items) { it.at = iso(it.at); it.unread = ms(it.at) > ms(state.notifSeenAt) && !read.has(it.id); }
    items.sort((a, b) => b.at.localeCompare(a.at));
    const list = items.slice(0, 200);
    return { seenAt: state.notifSeenAt, unreadCount: list.filter((i) => i.unread && !i.bot).length, items: list };
  }

  // ---------- HTTP server ----------

  let lastSync = 0;
  let lastPipelineSync = 0;
  async function handleApi(req, res, url) {
    const p = url.pathname;
    if (req.method === 'GET' && p === '/api/board') {
      // Sync goes through the shared refresh so every open tab updates too.
      if (url.searchParams.get('refresh') === '1' && Date.now() - lastSync > 3000) {
        lastSync = Date.now();
        try { await refreshAll('sync'); } catch (e) { if (!boardCache || !gate.status().down) throw e; }
      }
      const board = await boardOrLastGood();
      return send(res, 200, { ...board, layout: state.layout || null, outage: outage() });
    }
    if (req.method === 'GET' && p === '/api/history') return send(res, 200, { timeZone: Layout.timeZoneOf(state.layout), ...history });
    if (req.method === 'GET' && p === '/api/project-pipelines') {
      const force = url.searchParams.get('refresh') === '1' && Date.now() - lastPipelineSync > 3000;
      if (force) lastPipelineSync = Date.now();
      return send(res, 200, await projectPipelines(force));
    }
    if (req.method === 'GET' && p === '/api/events') return openEvents(req, res);
    if (req.method === 'GET' && p === '/api/live') return send(res, 200, live ? live.status() : { connected: false, disabled: true });
    if (req.method === 'GET' && p === '/api/notifications') return send(res, 200, await getNotifications(url.searchParams.get('refresh') === '1'));
    if (req.method === 'GET' && p === '/api/mentions') return send(res, 200, await getMentions(url.searchParams.get('refresh') === '1'));
    if (req.method === 'GET' && p.startsWith('/api/upload/')) {
      const m = p.match(/^\/api\/upload\/(\d+|[\w.%-]+)\/([0-9a-f]{32})\/([^/]+)$/);
      const file = m && decodeURIComponent(m[3]);
      if (!m || file.includes('/') || file.includes('..') || decodeURIComponent(m[1]).split('/').some((s) => s === '.' || s === '..')) return send(res, 400, { error: 'bad upload path' });
      const buf = await fetchUpload(m[1], m[2], file);
      const ext = (file.split('.').pop() || '').toLowerCase();
      const type = UPLOAD_TYPES[ext];
      res.writeHead(200, {
        'Content-Type': type || 'application/octet-stream',
        'Content-Length': buf.length,
        'Cache-Control': CONFIG.hosted ? 'no-store' : 'private, max-age=86400',
        // Uploaded files are untrusted: never let one run script on this origin.
        'Content-Security-Policy': 'sandbox; default-src \'none\'; img-src \'self\'; media-src \'self\'; style-src \'unsafe-inline\'',
        'X-Content-Type-Options': 'nosniff',
        ...(type ? {} : { 'Content-Disposition': `attachment; filename="${file.replace(/[^\w.-]/g, '_')}"` }),
      });
      return res.end(buf);
    }
    if (req.method === 'GET' && p === '/api/joblog') {
      const projectId = Number(url.searchParams.get('project'));
      const job = Number(url.searchParams.get('job'));
      if (!projectId || !job) return send(res, 400, { error: 'project and job are required' });
      return send(res, 200, await jobLog(projectId, job));
    }
    if (req.method === 'GET' && p === '/api/draft') {
      return send(res, 200, await draftDetail(String(url.searchParams.get('name') || ''), String(url.searchParams.get('project') || '')));
    }
    if (req.method === 'GET' && p === '/api/draftfile') {
      const name = String(url.searchParams.get('name') || '');
      const full = draftPath(name);
      const type = DRAFT_IMG[(name.split('.').pop() || '').toLowerCase()];
      if (!full || !type || !fs.existsSync(full)) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" });
      return res.end(fs.readFileSync(full));
    }
    if (req.method === 'GET' && p === '/api/issue') {
      const projectId = Number(url.searchParams.get('project'));
      const iid = Number(url.searchParams.get('iid'));
      if (!projectId || !iid) return send(res, 400, { error: 'project and iid are required' });
      return send(res, 200, await issueDetail(projectId, iid));
    }
    if (req.method === 'GET' && p === '/api/mr') {
      const projectId = Number(url.searchParams.get('project'));
      const iid = Number(url.searchParams.get('iid'));
      if (!projectId || !iid) return send(res, 400, { error: 'project and iid are required' });
      return send(res, 200, await mrDetail(projectId, iid));
    }
    if (req.method !== 'POST') return send(res, 404, { error: 'not found' });

    // Only accept same-origin JSON writes.
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'json only' });
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return send(res, 403, { error: 'cross-origin' });

    const b = await readBody(req, p === '/api/layout' ? LAYOUT_MAX : undefined);
    switch (p) {
      case '/api/move':
        if (b.column === null) delete state.columns[b.cardId];
        else if (COLUMNS.includes(b.column) || (state.layout && Layout.columnsOf(state.layout).some((c) => c.id === b.column))) state.columns[b.cardId] = { column: b.column, auto: b.auto };
        else return send(res, 400, { error: 'bad column' });
        if (boardCache) {
          for (const c of boardCache.data.cards) {
            if (c.id !== b.cardId) continue;
            c.column = b.column === null ? c.auto : b.column;
            c.manual = b.column !== null;
            c.backlog = inBacklog(c);
          }
          recordHistory(boardCache.data.cards);
        }
        break;
      case '/api/split':
        if (b.type === 'mr') state.splitMRs = toggleIn(state.splitMRs, String(b.key), !!b.on);
        else if (b.type === 'issue') state.splitIssues = toggleIn(state.splitIssues, String(b.ref), !!b.on);
        else return send(res, 400, { error: 'bad type' });
        invalidate();
        break;
      case '/api/track': {
        const r = parseRef(b.ref);
        if (!r) return send(res, 400, { error: 'Paste a GitLab issue, work item or MR link (or group/project#123, group/project!45).' });
        const ref = `${r.project}${r.kind === 'mr' ? '!' : '#'}${r.iid}`;
        try {
          await gl(`/projects/${enc(r.project)}/${r.kind === 'mr' ? 'merge_requests' : 'issues'}/${r.iid}`);
        } catch (e) {
          return send(res, 404, { error: `Not found on GitLab: ${ref}` });
        }
        const listName = r.kind === 'mr' ? 'trackedMRs' : 'trackedIssues';
        state[listName] = toggleIn(state[listName], ref, b.on !== false);
        invalidate();
        break;
      }
      case '/api/layout': {
        const tracked = JSON.stringify(Layout.sourcesOf(state.layout));
        if (b.layout === null) delete state.layout;
        else if (b.layout && typeof b.layout === 'object' && !Array.isArray(b.layout)) state.layout = Layout.sanitize(b.layout);
        else return send(res, 400, { error: 'layout must be an object, or null to reset' });
        saveState();
        // What the board tracks changed: the next board read fetches from GitLab again.
        const refetch = JSON.stringify(Layout.sourcesOf(state.layout)) !== tracked;
        if (refetch) invalidate();
        return send(res, 200, { layout: state.layout || null, refetch });
      }
      case '/api/hide':
        state.hidden = toggleIn(state.hidden, String(b.cardId), !!b.on);
        if (boardCache) for (const c of boardCache.data.cards) if (c.id === b.cardId) c.hidden = !!b.on;
        break;
      case '/api/notifications/read':
        if (b.all) { state.notifSeenAt = new Date().toISOString(); state.notifRead = []; }
        else if (Array.isArray(b.ids)) state.notifRead = [...new Set([...(state.notifRead || []), ...b.ids.map(String)])].slice(-500);
        else return send(res, 400, { error: 'ids or all required' });
        break;
      case '/api/mentions/seen':
        state.mentionsSeenAt = new Date().toISOString();
        if (mentionsCache) { for (const m of mentionsCache.data.items) m.unseen = false; mentionsCache.data.unseenCount = 0; }
        break;
      case '/api/seen':
        state.seen[String(b.key)] = new Date().toISOString();
        if (boardCache) for (const c of boardCache.data.cards) for (const m of c.mrs) if (m.key === b.key) m.newComments = 0;
        break;
      default:
        return send(res, 404, { error: 'not found' });
    }
    saveState();
    return send(res, 200, { ok: true });
  }

  // ---------- live updates: Server-Sent Events to the page, plus a cheap GitLab change check ----------

  const sseClients = new Set();
  function broadcast(event, data) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) res.write(msg);
  }
  function openEvents(req, res) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', ...SECURITY_HEADERS });
    res.write(`retry: 5000\nevent: hello\ndata: ${JSON.stringify({ boardAt: boardCache?.data.generatedAt || null, live: live?.status().connected || false })}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
  }
  // Comments keep idle connections from being dropped by the browser or WSL's port forwarding.
  const pingTimer = setInterval(() => { for (const res of sseClients) res.write(': ping\n\n'); }, 25 * 1000);
  pingTimer.unref?.();

  // Refresh everything, then tell open pages. One at a time; a request that arrives mid-rebuild runs once more after it,
  // so a change that lands during a rebuild is never missed.
  let fullRefresh = null;
  let refreshAgain = null;
  function refreshAll(why) {
    if (fullRefresh) { refreshAgain = refreshAgain || why; return fullRefresh; }
    // Sync is someone waiting for an answer, so it tries GitLab even during a wait.
    if (why !== 'sync') try { waitForGitlab(); } catch (e) { return Promise.reject(e); }
    fullRefresh = (async () => {
      try {
        // Board and to-do list are independent reads: fetch them side by side.
        const [board] = await Promise.all([getBoard(true), getTodos(true)]);
        if (live) live.setTargets(liveTargets(board));
        mentionsCache = null;
        await getMentions(false);
        const notifs = await getNotifications(false);
        broadcast('update', { why, boardAt: board.generatedAt, unread: notifs.unreadCount, live: live?.status().connected || false });
      } catch (e) {
        // Outages are logged once by the gate, not once per try.
        if (!gate.status().down) logError(new Date().toISOString(), `Refresh (${why}) failed:`, e.message);
        throw e;
      } finally {
        fullRefresh = null;
        if (refreshAgain) { const again = refreshAgain; refreshAgain = null; refreshAll(again).catch(() => {}); }
      }
    })();
    return fullRefresh;
  }

  // ---------- GitLab live channel (see live.js) ----------
  let live = null;
  let myUserId = null;
  // What to listen to: every MR of mine (one feed), and per card its work items, MRs and running pipelines.
  function liveTargets(board) {
    const t = [];
    if (myUserId) t.push({ name: 'userMergeRequestUpdated', id: `gid://gitlab/User/${myUserId}`, ref: `@${CONFIG.me}` });
    for (const c of board.cards) {
      if (c.done && c.column !== 'urgent') continue;
      for (const i of c.issues) {
        if (!i.gid || i.state !== 'opened') continue;
        t.push({ name: 'workItemNoteCreated', id: `gid://gitlab/WorkItem/${i.gid}`, ref: i.ref });
        t.push({ name: 'workItemUpdated', id: `gid://gitlab/WorkItem/${i.gid}`, ref: i.ref });
      }
      for (const m of c.mrs) {
        if (!m.gid || m.state !== 'opened') continue;
        const id = `gid://gitlab/MergeRequest/${m.gid}`;
        t.push({ name: 'workItemNoteCreated', id, ref: m.ref });
        t.push({ name: 'mergeRequestApprovalStateUpdated', id, ref: m.ref });
        t.push({ name: 'mergeRequestReviewersUpdated', id, ref: m.ref });
        if (m.pipeline && ['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'manual', 'scheduled'].includes(m.pipeline.status)) {
          t.push({ name: 'ciPipelineStatusUpdated', id: `gid://gitlab/Ci::Pipeline/${m.pipeline.id}`, ref: m.ref });
        }
      }
    }
    return t;
  }

  // Every few seconds, ask GitLab only "did anything of mine change?" (4-5 small calls). A full rebuild runs only on a change.
  const quick = { since: null, seen: new Set(), todos: null };
  async function quickCheck() {
    if (fullRefresh) return;
    waitForGitlab();
    const started = new Date();
    // Overlap by a minute so clock drift can't hide a change; the seen set stops the overlap re-triggering.
    const after = enc(new Date((quick.since || started).getTime() - 60 * 1000).toISOString());
    const me = enc(CONFIG.me);
    const lists = await Promise.all([
      gl(`/merge_requests?scope=all&state=all&assignee_username=${me}&updated_after=${after}&per_page=50`),
      gl(`/merge_requests?scope=all&state=all&author_username=${me}&updated_after=${after}&per_page=50`),
      gl(`/issues?scope=all&state=all&assignee_username=${me}&updated_after=${after}&per_page=50`),
      gl(`/issues?scope=all&state=all&author_username=${me}&updated_after=${after}&per_page=50`),
      gl('/todos?state=pending&per_page=50'),
    ]);
    const todos = lists.pop();
    const todoSig = (Array.isArray(todos) ? todos : []).map((t) => t.id).sort().join(',');
    // MRs and work items already on the board but not mine (e.g. test MRs linked to my work items) are covered by the full refresh.
    const changed = [];
    for (const it of lists.flat()) {
      if (!it || !it.id) continue;
      const k = `${it.references?.full || it.id}@${it.updated_at}`;
      if (!quick.seen.has(k)) { quick.seen.add(k); changed.push(it.references?.full || String(it.id)); }
    }
    if (quick.seen.size > 2000) quick.seen = new Set([...quick.seen].slice(-1000));
    const first = quick.since === null;
    quick.since = started;
    const todosChanged = quick.todos !== null && quick.todos !== todoSig;
    quick.todos = todoSig;
    if (!first && (changed.length || todosChanged)) {
      log(new Date().toISOString(), 'Change seen:', [...changed, ...(todosChanged ? ['to-dos'] : [])].slice(0, 5).join(', '));
      await refreshAll('change').catch(() => {});
    }
  }

  // ---------- update streams (RxJS) ----------
  // Three sources decide when to rebuild: GitLab live events (bursts grouped into one rebuild), the cheap change check
  // (every 20s, or every 60s while the live channel is up), and the full 2-minute refresh.
  function startStreams() {
    const subs = [];
    const { timer, defer, EMPTY, of } = require('rxjs');
    const { buffer, debounceTime, throttleTime, filter, concatMap, exhaustMap, switchMap, map, distinctUntilChanged, catchError } = require('rxjs/operators');
    const { merge, asyncScheduler } = require('rxjs');
    const stamp = () => new Date().toISOString();

    if (CONFIG.live !== false) {
      const { createLive } = require('./live');
      live = createLive({ url: `${WEB.replace(/^http/, 'ws')}/-/cable`, origin: WEB, token: TOKEN, log: (m) => log(stamp(), m) });
      gl('/user').then((u) => { myUserId = u.id; if (boardCache) live.setTargets(liveTargets(boardCache.data)); }).catch(() => {});
      if (boardCache) live.setTargets(liveTargets(boardCache.data));
      subs.push(live.start());
      subs.push(live.connected$.pipe(distinctUntilChanged()).subscribe((up) => broadcast('live', { live: up })));

      // A review can fire a dozen events in a few seconds: close the batch after a quiet second, or after 4s at most
      // so a long burst can't hold the update back.
      const quiet = (CONFIG.liveDebounceSeconds ?? 1) * 1000;
      const maxWait = (CONFIG.liveMaxWaitSeconds ?? 4) * 1000;
      subs.push(live.events$.pipe(
        buffer(merge(
          live.events$.pipe(debounceTime(quiet)),
          live.events$.pipe(throttleTime(maxWait, asyncScheduler, { leading: false, trailing: true })),
        )),
        filter((batch) => batch.length > 0),
        concatMap((batch) => defer(() => {
          log(stamp(), `Live: ${batch.length} event(s) → rebuild (${[...new Set(batch.map((e) => e.ref))].slice(0, 4).join(', ')})`);
          return refreshAll('live');
        }).pipe(catchError(() => EMPTY))),
      ).subscribe());
    }

    const fast = (CONFIG.quickCheckSeconds || 20) * 1000;
    const slow = (CONFIG.quickCheckLiveSeconds || 60) * 1000;
    subs.push((live ? live.connected$ : of(false)).pipe(
      map((up) => (up ? slow : fast)),
      distinctUntilChanged(),
      switchMap((every) => timer(every, every)),
      exhaustMap(() => defer(quickCheck).pipe(catchError((e) => { if (!gate.status().down) logError(stamp(), 'Quick check failed:', e.message); return EMPTY; }))),
    ).subscribe());

    const full = CONFIG.refreshSeconds * 1000;
    subs.push(timer(full, full).pipe(exhaustMap(() => defer(() => refreshAll('timer')).pipe(catchError(() => EMPTY)))).subscribe());
    return subs;
  }

  let streams = [];
  function start() {
    getBoard(true).then((b) => { if (stopped) return; log(`Loaded ${b.cards.length} cards in ${b.tookMs} ms`); if (live) live.setTargets(liveTargets(b)); }).catch((e) => logError('First load failed:', e.message));
    streams = startStreams();
  }
  function stop() {
    stopped = true;
    clearInterval(memoTimer);
    clearInterval(pingTimer);
    for (const s of streams) s.unsubscribe();
    for (const res of sseClients) res.end();
    sseClients.clear();
  }

  return { handleApi, start, stop, quickCheck, refreshAll };
}

module.exports = { createBoard };
