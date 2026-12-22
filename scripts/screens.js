'use strict';
// Screenshots of the board at a normal amount of work and at a lot of it, for docs/screens.md.
// Runs the real server and page; only the board, notification and mention data are made up (no GitLab needed).
//   npm run build && node scripts/screens.js
// Needs playwright-core with a Chromium it can launch: set PLAYWRIGHT_CORE to its folder if it isn't installed here,
// and CHROMIUM to a browser's path if playwright-core's own isn't downloaded. SHOTS_ONLY=a,b takes only those shots.
const fs = require('node:fs');
const path = require('node:path');
const { startHub } = require('../test/helpers.js');
const L = require('../shared/layout.ts');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');

const OUT = path.join(__dirname, '..', 'docs', 'screens');
const DAY = 864e5;
const NOW = Date.now();
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const dateIn = (days) => new Date(NOW + days * DAY).toISOString().slice(0, 10);

// The same made-up data on every run.
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (list) => list[Math.floor(rnd() * list.length)];

const PEOPLE = ['alice', 'bob', 'carol', 'dan', 'erin', 'frank', 'grace', 'heidi'];
const PROJECTS = [['demo/api', 7], ['demo/web', 8], ['demo/worker', 9], ['demo/mobile', 10]];
const THINGS = ['login page', 'payment form', 'export to CSV', 'search results', 'settings screen', 'nightly report', 'webhook retries', 'user invites',
  'password reset', 'dark mode', 'audit log', 'rate limits', 'file uploads', 'email templates', 'session timeout', 'order history'];
const VERBS = ['Fix', 'Add', 'Speed up', 'Clean up', 'Handle errors in', 'Translate', 'Test', 'Redesign'];
const LONG = ['when the list has more than a thousand rows', 'for people on slow connections', 'after the last release', 'on small phones'];
const SAYS = ['Can you take another look at this?', 'Left a few comments on the tests.', 'This breaks on Safari for me.', 'Looks good, one small question.',
  'Could we split this into two MRs?', 'Pipeline is red again, the lint step.', 'Thanks! Merging after the release.'];

const user = (u) => ({ username: u, name: u[0].toUpperCase() + u.slice(1) });
let nextIid = 100;

// Set from the item's number, so the random data, and every other screenshot, stays the same.
const MILESTONES = ['Sprint 12', 'Sprint 12', 'Sprint 13'];
const PRIORITIES = ['P2', 'P1', 'P2', null, 'P3'];

function makeIssue(project, pid, title, extra = {}) {
  const iid = nextIid++;
  return { key: `${pid}#${iid}`, gid: 9000 + iid, projectId: pid, ref: `${project}#${iid}`, project, iid, title, url: '#', state: 'opened',
    labels: [], milestone: MILESTONES[iid % 3], othersNotes: [], othersEvents: [], dueDate: null, tracked: false, request: false, ...extra };
}

function makeMR(project, pid, title, extra = {}) {
  const iid = nextIid++;
  return { key: `${pid}!${iid}`, gid: 7000 + iid, ref: `${project}!${iid}`, homeRefs: [], project, projectId: pid, iid, title, url: '#', state: 'opened',
    draft: false, isTest: false, author: 'me', reviewers: [], assignees: ['me'], approvedByMe: false, sourceBranch: `${iid}-${title.toLowerCase().replace(/[^a-z]+/g, '-').slice(0, 30)}`,
    targetBranch: 'main', mergeStatus: 'mergeable', conflicts: false, pipeline: null, commentCount: 0, unresolved: 0, awaiting: [], threads: [], newComments: 0, lastComment: null,
    othersEvents: [], othersNotes: [], decision: null, needsYou: false, urgent: false, urgentReason: null, approvedAt: null, auto: 'created', reason: '',
    updatedAt: ago(rnd() * 5), mergedAt: null, closedAt: null, ...extra };
}

const REASONS = { notStarted: 'No branch or MR yet', inProgress: 'Branch pushed, no MR yet', created: 'MR open, waiting for a reviewer', review: 'With the reviewer', approved: 'Cleared to merge', urgent: 'Severity 5' };

function makeCard(column, { long = false, due = null, severity = null, backlog = false, busy = false } = {}) {
  const [project, pid] = pick(PROJECTS);
  const title = `${pick(VERBS)} ${pick(THINGS)}${long ? ` ${pick(LONG)}` : ''}`;
  const labels = severity ? [`Severity::${severity}`] : [];
  const issue = makeIssue(project, pid, title, { labels, dueDate: due });
  const mrs = [];
  if (['created', 'review', 'approved', 'urgent'].includes(column) && (column !== 'urgent' || rnd() < 0.5)) {
    const reviewers = column === 'created' ? [] : [pick(PEOPLE)];
    const failed = busy ? rnd() < 0.35 : rnd() < 0.12;
    const comments = busy ? Math.floor(rnd() * 9) : Math.floor(rnd() * 3);
    const by = pick(PEOPLE);
    mrs.push(makeMR(project, pid, title, {
      reviewers, auto: column === 'urgent' ? 'review' : column, reason: REASONS[column],
      pipeline: { id: nextIid * 10, status: failed ? 'failed' : column === 'created' && rnd() < 0.3 ? 'running' : 'success', url: '#', at: ago(rnd()) },
      commentCount: comments + 2, newComments: comments, unresolved: Math.min(comments, 3), needsYou: comments > 0 && column === 'review',
      lastComment: comments ? { by, at: ago(rnd()), excerpt: pick(SAYS) } : null,
      othersNotes: Array.from({ length: comments }, (_, k) => ({ id: nextIid * 100 + k, at: ago(rnd() * 3), by: pick(PEOPLE), name: by, excerpt: pick(SAYS) })),
      awaiting: column === 'review' ? reviewers : [],
      approvedAt: column === 'approved' ? ago(backlog ? 9 + rnd() * 20 : rnd() * 3) : null,
      draft: column === 'created' && rnd() < 0.2,
    }));
  }
  // One open thread per MR with comments: on every other MR you answered last, so it waits on the other person.
  for (const m of mrs) if (m.unresolved) { const n = m.othersNotes[0]; m.threads = [{ noteId: n.id, by: n.by, lastBy: m.iid % 4 < 2 ? 'me' : n.by, at: n.at, excerpt: n.excerpt }]; }
  const updatedAt = ago(rnd() * (backlog ? 30 : 9));
  return {
    id: `i:${issue.ref}`, title, issues: [issue], mrs, branches: column === 'notStarted' ? [] : [{ name: `${issue.iid}-work` }],
    auto: column, column, reason: column === 'urgent' ? `Severity ${severity}` : REASONS[column], manual: false, done: backlog, cancelled: false,
    standaloneMR: false, split: false, approvedAt: mrs[0]?.approvedAt || null, drafts: [], labels,
    roles: { assigned: true, wrote: false, reviewing: false, approved: false }, priority: PRIORITIES[issue.iid % 5],
    severity: severity ? `Severity::${severity}` : null, severityLevel: severity || 0, attention: 0, updatedAt, mentionedMRs: [], hidden: false, backlog,
  };
}

// MRs by others where you are the reviewer (the review list and "need you").
function reviewCard(busy) {
  const [project, pid] = pick(PROJECTS);
  const title = `${pick(VERBS)} ${pick(THINGS)}`;
  const author = pick(PEOPLE);
  const comments = busy ? Math.floor(rnd() * 6) : Math.floor(rnd() * 2);
  const mr = makeMR(project, pid, title, { author, assignees: [author], reviewers: ['me'], auto: 'review', reason: `Waiting for your review`,
    pipeline: { id: nextIid * 10, status: rnd() < 0.15 ? 'failed' : 'success', url: '#', at: ago(rnd()) }, newComments: comments, commentCount: comments + 1,
    lastComment: comments ? { by: author, at: ago(rnd()), excerpt: pick(SAYS) } : null, needsYou: true });
  return { id: `m:${mr.ref}`, title, issues: [], mrs: [mr], branches: [], auto: 'review', column: 'review', reason: 'Waiting for your review', manual: false,
    done: false, cancelled: false, standaloneMR: true, split: false, approvedAt: null, drafts: [], labels: [],
    roles: { assigned: false, wrote: false, reviewing: true, approved: false }, priority: null, severity: null, severityLevel: 0, attention: 1,
    updatedAt: mr.updatedAt, mentionedMRs: [], hidden: false, backlog: false };
}

// counts: cards per column, then the rest.
function makeData(level) {
  seed = level === 'normal' ? 7 : 11;
  nextIid = 100;
  const busy = level !== 'normal';
  const per = busy ? { notStarted: 14, inProgress: 9, created: 8, review: 10, approved: 7 } : { notStarted: 3, inProgress: 2, created: 2, review: 2, approved: 2 };
  const cards = [];
  for (const [col, n] of Object.entries(per)) {
    for (let k = 0; k < n; k++) {
      const due = rnd() < (busy ? 0.35 : 0.25) ? dateIn(Math.floor(rnd() * 16) - (busy ? 3 : 0)) : null;
      cards.push(makeCard(col, { long: rnd() < 0.3, due, severity: rnd() < 0.2 ? pick([2, 3]) : null, busy }));
    }
  }
  for (let k = 0; k < (busy ? 6 : 1); k++) cards.push(makeCard('urgent', { severity: pick([4, 5]), long: rnd() < 0.4, due: rnd() < 0.5 ? dateIn(Math.floor(rnd() * 4)) : null, busy }));
  for (let k = 0; k < (busy ? 12 : 2); k++) cards.push(reviewCard(busy));
  for (let k = 0; k < (busy ? 24 : 3); k++) cards.push(makeCard('approved', { backlog: true, busy }));

  const live = cards.filter((c) => !c.backlog);
  const KINDS = [['comment', 'commented on'], ['mentioned', 'mentioned you on'], ['review_requested', 'asked you to review'], ['approval_required', 'approved'], ['assigned', 'assigned you to']];
  const notifications = [];
  for (let k = 0; k < (busy ? 70 : 6); k++) {
    const c = pick(live);
    const target = c.mrs[0] ? { ref: c.mrs[0].ref, kind: 'mr', title: c.mrs[0].title, url: '#' } : { ref: c.issues[0].ref, kind: 'issue', title: c.issues[0].title, url: '#' };
    const [kind, text] = pick(KINDS);
    const at = ago(k * (busy ? 0.25 : 1.2) + rnd() * 0.2);
    notifications.push({ id: `n:${k}`, kind, text, at, actor: user(pick(PEOPLE)), bot: false, target, excerpt: kind === 'comment' || kind === 'mentioned' ? pick(SAYS) : null,
      cardId: c.id, ...(c.mrs[0] ? { mrKey: c.mrs[0].key } : { issueKey: c.issues[0].key }), unread: k < (busy ? 30 : 2) });
  }
  for (const c of live) for (const m of c.mrs) if (m.pipeline?.status === 'failed') {
    notifications.push({ id: `p:${m.pipeline.id}`, kind: 'build_failed', text: 'pipeline failed on', at: m.pipeline.at, actor: { username: 'gitlab', name: 'Pipeline' }, bot: false,
      target: { ref: m.ref, kind: 'mr', title: m.title, url: '#' }, excerpt: null, cardId: c.id, mrKey: m.key, unread: true });
  }
  notifications.sort((a, b) => b.at.localeCompare(a.at));

  const mentions = Array.from({ length: busy ? 28 : 3 }, (_, k) => {
    const c = pick(live);
    const t = c.mrs[0] || c.issues[0];
    const said = `@me ${pick(SAYS)}`;
    return { id: 500 + k, action: k % 3 ? 'mentioned' : 'directly_addressed', pending: k < (busy ? 20 : 2), kind: c.mrs[0] ? 'mr' : 'issue', ref: t.ref, title: t.title,
      targetState: 'opened', url: '#', author: user(pick(PEOPLE)), bot: false, at: ago(k * (busy ? 0.4 : 1.5)), excerpt: said, html: `<p>${said}</p>`, cardId: c.id, unseen: k < (busy ? 12 : 1) };
  });

  return {
    board: { generatedAt: new Date().toISOString(), tookMs: 120, me: 'me', gitlab: 'https://gitlab.example.com', columns: ['notStarted', 'inProgress', 'created', 'review', 'approved'],
      backlogDays: 7, ui: { shortNames: [], draftsDir: '~/mr-drafts', validateCommand: null }, cards },
    notifications: { seenAt: ago(2), unreadCount: notifications.filter((n) => n.unread).length, items: notifications },
    mentions: { pendingCount: mentions.filter((m) => m.pending).length, unseenCount: mentions.filter((m) => m.unseen).length, items: mentions },
  };
}

// What each screenshot shows. open() leaves the page showing it.
const DESKTOP = { width: 1600, height: 900 };
const PHONE = { width: 390, height: 844 };
// Three card lists above the board: due this week as rows, a table, and what is in review as full cards.
function listsLayout() {
  const layout = L.defaultLayout('classic');
  const rule = (field, value) => ({ field, op: L.FIELDS[field][0], value });
  const list = (id, props) => ({ type: 'CardList', props: { id, style: {}, ...props } });
  // Inside the main area, so the lists get the same space around them as the board.
  layout.page.content[2].props.items.unshift({ type: 'Group', props: { id: 'Group-lists', direction: 'row', gap: 'normal', align: 'start', style: {}, items: [
    list('CardList-due', { title: 'Due this week', when: [rule('due', '7')], sort: 'due', limit: 5, style: { width: 'quarter' } }),
    list('CardList-table', { title: 'Sprint 12', look: 'table', when: [rule('milestone', 'Sprint 12')], fields: ['ref', 'title', 'column', 'due', 'severity'], limit: 5, style: { width: 'half' } }),
    list('CardList-review', { title: 'In review', look: 'cards', when: [rule('column', 'review')], limit: 2, style: { width: 'fill' } }),
  ] } });
  return L.sanitize(layout);
}

// A row of counters above the board, two of them with amber and red levels.
function countersLayout() {
  const layout = L.defaultLayout('classic');
  const rule = (field, value) => ({ field, op: L.FIELDS[field][0], value });
  const counter = (id, props) => ({ type: 'Counter', props: { id, style: {}, ...props } });
  layout.page.content[2].props.items.unshift({ type: 'Group', props: { id: 'Group-counters', direction: 'row', gap: 'normal', style: {}, items: [
    counter('Counter-sev', { label: 'severity 4+ open', when: [rule('severity', '4')], what: 'issues', warnAt: 1, alertAt: 4 }),
    counter('Counter-late', { label: 'overdue', when: [rule('due', 'overdue')], warnAt: 1, alertAt: 3 }),
    counter('Counter-review', { label: 'in review', when: [rule('column', 'review')] }),
    counter('Counter-mrs', { label: 'open MRs', what: 'mrs' }),
  ] } });
  return L.sanitize(layout);
}

// Four charts above the board: bars by column and project, donuts by severity and milestone.
function chartsLayout(theme = 'dark') {
  const layout = L.defaultLayout('classic');
  layout.page.root.props.theme = theme;
  const chart = (id, props) => ({ type: 'Chart', props: { id, style: { width: 'quarter' }, ...props } });
  layout.page.content[2].props.items.unshift({ type: 'Group', props: { id: 'Group-charts', direction: 'row', gap: 'normal', style: {}, items: [
    chart('Chart-column', {}),
    chart('Chart-severity', { look: 'donut', groupBy: 'severity' }),
    chart('Chart-milestone', { look: 'donut', groupBy: 'milestone' }),
    chart('Chart-project', { groupBy: 'project', what: 'mrs' }),
  ] } });
  return L.sanitize(layout);
}

// The due timeline above the board.
function timelineLayout() {
  const layout = L.defaultLayout('classic');
  layout.page.content[2].props.items.unshift({ type: 'DueTimeline', props: { id: 'DueTimeline-1', style: {} } });
  return L.sanitize(layout);
}

// Both sides of "Waiting on" above the board.
function waitingLayout() {
  const layout = L.defaultLayout('classic');
  L.walk(layout.page.content, (n) => { if (n.type === 'Board') n.props.sources = { ...n.props.sources, reviewing: true }; });
  const part = (id, mode) => ({ type: 'WaitingOn', props: { id, mode, style: { width: 'half', height: 'medium' } } });
  layout.page.content[2].props.items.unshift({ type: 'Group', props: { id: 'Group-waiting', direction: 'row', gap: 'normal', style: {}, items: [part('WaitingOn-others', 'others'), part('WaitingOn-me', 'me')] } });
  return L.sanitize(layout);
}

// Pinned cards above the board: three on it, one finished, one that is gone.
function pinnedLayout(data) {
  const layout = L.defaultLayout('classic');
  const { cards } = data.board;
  const refs = [...cards.filter((c) => !c.backlog && c.issues.length && c.mrs.length).slice(0, 3), cards.find((c) => c.backlog)].map((c) => c.issues[0].ref);
  layout.page.content[2].props.items.unshift({ type: 'Pinned', props: { id: 'Pinned-1', style: {}, pins: [...refs, 'demo/old-project#7'] } });
  return L.sanitize(layout);
}

// The latest pipeline of every project above the board: one failed, one running, one on a second branch, one out of reach.
function projectPipelinesLayout() {
  const layout = L.defaultLayout('classic');
  const projects = [...PROJECTS.map(([path]) => ({ path, branch: '' })), { path: 'demo/api', branch: 'release/2.4' }, { path: 'demo/design-system', branch: '' }];
  layout.page.content[2].props.items.unshift({ type: 'ProjectPipelines', props: { id: 'ProjectPipelines-1', style: {}, projects } });
  return L.sanitize(layout);
}
// With a lot, every project is failing on several jobs.
function projectPipelines(level) {
  const statuses = ['success', 'failed', 'running', 'success', 'success'];
  const jobs = ['unit tests', 'lint and type checks', 'build image', 'browser tests'].map((name) => ({ name, stage: 'test', url: '#' }));
  return { items: projectPipelinesLayout().page.content[2].props.items[0].props.projects.map((p, i) => {
    const status = level === 'lots' ? 'failed' : statuses[i];
    const ok = i < statuses.length;
    return { ...p, ref: p.branch || 'main', url: '#', error: ok ? undefined : 'noAccess', pipeline: ok ? { id: i, status, url: '#', at: ago((2 + i * 9) / 24) } : null, failedJobs: ok && status === 'failed' ? jobs.slice(0, level === 'lots' ? 4 : 1) : [] };
  }) };
}

// The activity feed beside the board.
function activityLayout() {
  const layout = L.defaultLayout('classic');
  const { items } = layout.page.content[2].props;
  items.unshift({ type: 'Activity', props: { id: 'Activity-1', style: { height: 'large' } } });
  return L.sanitize(layout);
}
// Every card came in two weeks ago or later, and moved along to the column it is in now.
function historyOf(cards) {
  const order = ['notStarted', 'inProgress', 'created', 'review', 'approved'];
  const out = {};
  cards.filter((c) => !c.backlog).forEach((c, i) => {
    const path = order.slice(0, order.indexOf(c.auto) + 1);
    out[c.id] = (path.length ? path : ['notStarted']).map((column, k, all) => [column, ago(k ? (all.length - k) * 1.3 + (i % 5) * 0.4 : 14 - (i % 4))]);
  });
  return { v: 1, timeZone: 'UTC', days: [], cards: out };
}

// A ready-made design on the board with a sidebar, at any font size.
const designLayout = (design, textSize = 'normal') => () => {
  const layout = L.defaultLayout('sidebar');
  Object.assign(layout.page.root.props, L.DESIGNS[design].look, { textSize });
  return layout;
};
const SHOTS = [
  { name: 'board', title: 'Board with sidebar', template: 'sidebar', size: DESKTOP },
  { name: 'dashboard', title: 'Review dashboard', template: 'review', size: DESKTOP },
  { name: 'notifications', title: 'Notifications', template: 'classic', size: DESKTOP, open: (p) => p.click('.topbar button:has-text("Notifications")') },
  { name: 'mentions', title: 'Mentions', template: 'classic', size: DESKTOP, open: (p) => p.click('.topbar button:has-text("Mentions")') },
  { name: 'review-list', title: 'Review list', template: 'classic', size: DESKTOP, open: (p) => p.click('.topbar button:has-text("Review list")') },
  { name: 'backlog', title: 'Backlog', template: 'classic', size: DESKTOP, open: (p) => p.click('.topbar button:has-text("Backlog")') },
  { name: 'phone', title: 'Phone', template: 'classic', size: PHONE, phone: true },
  { name: 'lists', title: 'Card lists', layout: listsLayout, size: DESKTOP },
  { name: 'lists-phone', title: 'Card lists on a phone', layout: listsLayout, size: PHONE, phone: true },
  { name: 'counters', title: 'Counters', layout: countersLayout, size: DESKTOP },
  { name: 'counters-phone', title: 'Counters on a phone', layout: countersLayout, size: PHONE, phone: true },
  { name: 'charts', title: 'Charts', layout: () => chartsLayout(), size: DESKTOP },
  { name: 'charts-light', title: 'Charts on a light page', layout: () => chartsLayout('light'), size: DESKTOP },
  { name: 'charts-phone', title: 'Charts on a phone', layout: () => chartsLayout(), size: PHONE, phone: true },
  { name: 'timeline', title: 'Due timeline', layout: timelineLayout, size: DESKTOP },
  { name: 'timeline-phone', title: 'Due timeline on a phone', layout: timelineLayout, size: PHONE, phone: true },
  { name: 'waiting', title: 'Waiting on', layout: waitingLayout, size: DESKTOP },
  { name: 'waiting-phone', title: 'Waiting on, on a phone', layout: waitingLayout, size: PHONE, phone: true },
  { name: 'pinned', title: 'Pinned cards', layout: pinnedLayout, size: DESKTOP },
  { name: 'pinned-phone', title: 'Pinned cards on a phone', layout: pinnedLayout, size: PHONE, phone: true },
  { name: 'pipelines', title: 'Pipelines by project', layout: projectPipelinesLayout, size: DESKTOP },
  { name: 'pipelines-phone', title: 'Pipelines by project, on a phone', layout: projectPipelinesLayout, size: PHONE, phone: true },
  { name: 'activity', title: 'Activity', layout: activityLayout, size: DESKTOP },
  { name: 'activity-phone', title: 'Activity on a phone', layout: activityLayout, size: PHONE, phone: true },
  { name: 'design-harbor', title: 'Harbor design', layout: designLayout('harbor'), size: DESKTOP },
  { name: 'design-sand', title: 'Sand design', layout: designLayout('sand'), size: DESKTOP },
  { name: 'font-size', title: 'Largest font size', layout: designLayout('midnight', 'largest'), size: DESKTOP },
  { name: 'font-size-phone', title: 'Largest font size on a phone', layout: designLayout('midnight', 'largest'), size: PHONE, phone: true },
  { name: 'priority', title: 'Only P1 cards', template: 'classic', size: DESKTOP, open: (p) => p.selectOption('.part-PriorityFilter select', 'P1') },
  { name: 'priority-phone', title: 'Only P1 cards, on a phone', template: 'classic', size: PHONE, phone: true, open: async (p) => { await p.click('.filters-btn'); await p.selectOption('.part-PriorityFilter select', 'P1'); } },
  { name: 'outage', title: "GitLab isn't answering", template: 'classic', size: DESKTOP, outage: true },
  { name: 'outage-phone', title: "GitLab isn't answering, on a phone", template: 'classic', size: PHONE, phone: true, outage: true },
];
// SHOTS_ONLY=lists,lists-phone takes just those.
const ONLY = process.env.SHOTS_ONLY ? new Set(process.env.SHOTS_ONLY.split(',')) : null;

// The board from 12 minutes ago, with GitLab down for 9 of them.
function outageBoard() {
  const at = (min) => new Date(Date.now() - min * 60 * 1000).toISOString();
  return { generatedAt: at(12), outage: { since: at(9), retryInSeconds: 40, reason: 'HTTP 503' } };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const afters = [];
  const h = await startHub({ after: (f) => afters.push(f) }, { tokens: { tok: { id: 1, username: 'me', issues: [] } }, config: { mode: 'public' } });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  try {
    const first = await browser.newContext();
    const login = await first.newPage();
    await login.goto(h.origin);
    await login.fill('input[name=token]', 'tok');
    await login.click('button[type=submit]');
    await login.waitForSelector('.part-Board');
    const storageState = await first.storageState();
    await first.close();

    const report = [];
    for (const level of ['normal', 'lots']) {
      const data = makeData(level);
      for (const shot of SHOTS.filter((x) => !ONLY || ONLY.has(x.name))) {
        const ctx = await browser.newContext({ storageState, viewport: shot.size, isMobile: !!shot.phone, hasTouch: !!shot.phone, deviceScaleFactor: 1 });
        const page = await ctx.newPage();
        const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        await page.route(/\/api\/board(\?.*)?$/, (r) => r.fulfill(json({ ...data.board, layout: shot.layout ? shot.layout(data) : L.defaultLayout(shot.template), ...(shot.outage && outageBoard()) })));
        await page.route(/\/api\/notifications(\?.*)?$/, (r) => r.fulfill(json(data.notifications)));
        await page.route(/\/api\/mentions(\?.*)?$/, (r) => r.fulfill(json(data.mentions)));
        await page.route(/\/api\/project-pipelines(\?.*)?$/, (r) => r.fulfill(json(projectPipelines(level))));
        await page.route(/\/api\/history$/, (r) => r.fulfill(json(historyOf(data.board.cards))));
        await page.goto(h.origin);
        await page.waitForSelector('.part-Board .column');
        await page.waitForTimeout(500);
        if (shot.open) { await shot.open(page); await page.waitForTimeout(500); }
        const file = `${shot.name}-${level}.png`;
        await page.screenshot({ path: path.join(OUT, file) });
        report.push(file);
        await ctx.close();
      }
    }
    console.log(report.join('\n'));
  } finally {
    await browser.close();
    for (const f of afters) await f();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
