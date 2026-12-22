// The side panel for one card: its work items, MRs and MR drafts, each with comments, pipeline,
// files, activity and description.
import { useEffect, useState, type CSSProperties } from 'react';
import { S, autoColumn, cardById, closeDrawer, columnMeta, emit, findIssue, findMr, liveMRs, load, moveCard, shownColumns, statusName, toast, useStore, type Card, type Mr } from '../store.ts';
import { Boundary, FailedNote } from '../parts/Boundary.tsx';
import { ReleaseLinks, YourMRs } from '../parts/Releases.tsx';
import { api, ago, copyText, cx, dur, fullDate, Html, ICONS, shortProject, shortRef, StatusIcon, Avatar, Users } from '../lib/util.tsx';

const draftsLabel = () => S.board?.ui?.draftsDir || '~/mr-drafts';
const Skeleton = () => <><div className="skeleton" style={{ width: '60%' }} /><div className="skeleton" /><div className="skeleton" style={{ width: '80%' }} /></>;
const lastAt = (t: any) => t.notes[t.notes.length - 1]?.at || '';

// Loads a detail once per key and keeps it in the cache; refresh asks again even when cached.
function useDetail(cache: Map<any, any>, key: string | null, url: string | null, onLoad?: () => void) {
  const [, redraw] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    if (!key || !url || cache.has(key)) return;
    let live = true;
    api(url).then((d) => { cache.set(key, d); if (live) { redraw((n) => n + 1); onLoad?.(); } }).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [key, url, cache.size]);
  return { data: key ? cache.get(key) : null, error };
}

function NoMr({ card, note }: { card: Card; note?: boolean }) {
  const body = card.branches.length
    ? <><p>Branches found:</p><ul>{card.branches.map((b: any) => <li key={b.name + b.project}><span className="branch">{b.name}</span> <span className="muted">{b.where} · {shortProject(b.project)}</span></li>)}</ul></>
    : <p>No <code>&lt;iid&gt;-…</code> branch found locally or on GitLab yet. Drag the card to <b>In progress</b> when you start.</p>;
  return <div className={note ? 'no-mr-note' : 'tab-body'}>{body}</div>;
}

function Comments({ threadsAll, mr }: { threadsAll: any[]; mr?: Mr }) {
  const threadsIn = S.hideBots ? threadsAll.filter((t) => !t.notes.every((n: any) => n.bot)) : threadsAll;
  const hidden = threadsAll.length - threadsIn.length;
  const unresolved = threadsIn.filter((t) => t.resolvable && !t.resolved).length;
  const threads = S.unresolvedOnly ? threadsIn.filter((t) => t.resolvable && !t.resolved) : threadsIn;
  const validate = S.board?.ui?.validateCommand;
  const filters = (
    <div className="filters">
      <label className="chk"><input type="checkbox" checked={S.unresolvedOnly} onChange={(e) => { localStorage.setItem('unresolvedOnly', String(e.target.checked)); S.unresolvedOnly = e.target.checked; emit(); }} /> Unresolved only ({unresolved})</label>
      <label className="chk"><input type="checkbox" checked={S.hideBots} onChange={(e) => { S.hideBots = e.target.checked; emit(); }} /> Hide bot threads{hidden ? ` (${hidden})` : ''}</label>
    </div>
  );
  if (!threads.length) return <>{filters}<p className="muted">{S.unresolvedOnly ? 'No unresolved threads. Everything has been answered or resolved.' : 'No comments yet.'}</p></>;
  return (
    <>
      {filters}
      {[...threads].sort((a, b) => lastAt(b).localeCompare(lastAt(a))).map((t) => (
        <div key={t.id || t.notes[0].id} className={cx('thread', t.resolved && 'resolved')}>
          {(t.position || t.resolvable) && (
            <div className="thread-head">
              {t.position ? <span className="file">{t.position.file}{t.position.line ? `:${t.position.line}` : ''}</span> : <span>Thread</span>}
              {t.resolvable && !t.resolved && mr?.url && validate && (
                <button className="btn btn-sm btn-ghost validate-btn" title="Copy a prompt for Claude Code to check this finding against the current code"
                  onClick={async () => { try { await copyText(validate.replace('{url}', `${mr.url}#note_${t.notes[0].id}`)); toast('Copied. Paste it into Claude Code.'); } catch { toast('Copy blocked by the browser', true); } }}>Validate with Claude</button>
              )}
              {t.resolvable && <span className={`rs ${t.resolved ? 'ok' : 'open'}`}>{t.resolved ? 'Resolved' : 'Unresolved'}</span>}
            </div>
          )}
          {t.notes.map((n: any) => {
            const head = <div className="note-head"><b>{n.author.name}</b><span className="handle">@{n.author.username}</span><time title={fullDate(n.at)}>{ago(n.at)}</time>{n.bot && <span className="pill">bot</span>}</div>;
            return (
              <div key={n.id} className="note">
                <Avatar user={n.author.username} name={n.author.name} lg />
                <div style={{ minWidth: 0 }}>
                  {n.automated
                    ? <details className="auto-note"><summary>{head}<span className="auto-sum">{n.summary || 'Automated report'}</span></summary><Html html={n.html} /></details>
                    : <>{head}<Html html={n.html} /></>}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

const Activity = ({ events }: { events: any[] }) => (events.length
  ? <div className="events">{[...events].reverse().map((e, i) => <div key={i} className="event"><b>{e.by}</b> {e.text}<time title={fullDate(e.at)}>{ago(e.at)}</time></div>)}</div>
  : <p className="muted">No activity.</p>);

function JobLog({ projectId, job, open }: { projectId: number; job: any; open: boolean }) {
  const [shown, setShown] = useState(open);
  const { data: log } = useDetail(S.logCache, shown ? job.id : null, shown ? `/api/joblog?project=${projectId}&job=${job.id}` : null);
  const fail = (job.failureReason || '').replace(/_/g, ' ');
  return (
    <details className="joblog" open={open} onToggle={(e) => setShown((e.target as HTMLDetailsElement).open)}>
      <summary><StatusIcon status={job.status} /><b>{job.name}</b><span className="muted">{job.stage}{fail ? ` · ${fail}` : ''}</span><a href={job.url} target="_blank" rel="noopener">full log {ICONS.external}</a></summary>
      <div className="joblog-body">
        {!log ? <div className="skeleton" />
          : log.error ? <p className="error">Could not load the log: {log.error}</p>
            : <><div className="muted joblog-note">Last {log.lines.split('\n').length} of {log.totalLines} lines</div><pre className="joblog-pre" ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }}>{log.lines}</pre></>}
      </div>
    </details>
  );
}

function Pipeline({ d, projectId }: { d: any; projectId: number }) {
  if (!d.pipeline) return <p className="muted">No pipeline for this MR.</p>;
  const p = d.pipeline;
  const stages: { name: string; jobs: any[] }[] = [];
  for (const j of [...d.jobs].sort((a, b) => a.id - b.id)) {
    let st = stages.find((s) => s.name === j.stage);
    if (!st) stages.push(st = { name: j.stage, jobs: [] });
    st.jobs.push(j);
  }
  const stageStatus = (jobs: any[]) => (jobs.some((j) => j.status === 'failed' && !j.allowFailure) ? 'failed'
    : jobs.some((j) => j.status === 'running') ? 'running'
      : jobs.some((j) => ['pending', 'created'].includes(j.status)) ? 'pending'
        : jobs.every((j) => ['success', 'skipped', 'manual'].includes(j.status) || (j.status === 'failed' && j.allowFailure)) ? 'success' : jobs[0]?.status);
  const failed = d.jobs.filter((j: any) => j.status === 'failed' && !j.allowFailure);
  return (
    <>
      <div className="pipe-head">
        <span className="big"><StatusIcon status={p.status} /> {p.status}</span>
        <a href={p.url} target="_blank" rel="noopener">#{p.id}</a>
        <span className="muted">on <span className="branch">{p.ref}</span> · {p.sha} · {ago(p.updatedAt || p.createdAt)}</span>
      </div>
      {failed.length > 0 && <p className="error" style={{ margin: '0 0 12px' }}>Failed: {failed.map((j: any) => `${j.name}${j.failureReason ? ` (${j.failureReason.replace(/_/g, ' ')})` : ''}`).join(', ')}</p>}
      {stages.length ? (
        <div className="stages">{stages.map((s) => (
          <div key={s.name} className="stage">
            <h5><StatusIcon status={stageStatus(s.jobs)} />{s.name}</h5>
            {s.jobs.map((j) => (
              <a key={j.id} className="job" href={j.url} target="_blank" rel="noopener" title={`${j.status}${j.failureReason ? ' · ' + j.failureReason : ''}`}>
                <StatusIcon status={j.status} title={j.status} /><span className="name">{j.name}</span>{j.allowFailure && j.status === 'failed' && <span className="af">allowed</span>}<span className="dur">{dur(j.duration)}</span>
              </a>
            ))}
          </div>
        ))}</div>
      ) : <p className="muted">No jobs.</p>}
      {failed.length > 0 && <div className="joblogs"><h5>Failed job logs</h5>{failed.map((j: any, i: number) => <JobLog key={j.id} projectId={projectId} job={j} open={i === 0} />)}</div>}
      {d.recentPipelines.length > 1 && (
        <div className="history"><h5>Recent pipelines</h5>{d.recentPipelines.map((r: any) => (
          <div key={r.id} className="history-row"><StatusIcon status={r.status} /><a href={r.url} target="_blank" rel="noopener">#{r.id}</a><span className="sha">{r.sha}</span><span className="muted">{ago(r.createdAt)}</span></div>
        ))}</div>
      )}
    </>
  );
}

function Files({ files }: { files: any[] }) {
  if (!files.length) return <p className="muted">No file changes.</p>;
  const add = files.reduce((n, f) => n + f.additions, 0);
  const del = files.reduce((n, f) => n + f.deletions, 0);
  const shared = files.filter((f) => f.shared);
  const secret = files.filter((f) => f.secret);
  const letter: Record<string, string> = { added: 'A', deleted: 'D', renamed: 'R', modified: 'M' };
  return (
    <>
      <div className="files-head">{files.length} file{files.length === 1 ? '' : 's'} changed <span className="add">+{add}</span> <span className="del">−{del}</span></div>
      {secret.length > 0 && <p className="file-warn bad">Possible secret or local-config file: {secret.map((f) => f.path).join(', ')}. These must never be committed.</p>}
      {shared.length > 0 && <p className="file-warn">Shared include file changed: {shared.map((f) => f.path).join(', ')}. Other services include it, so declare it in the MR template.</p>}
      <table className="files-table"><tbody>{files.map((f) => (
        <tr key={f.path} className={f.secret ? 'is-secret' : f.shared ? 'is-shared' : ''}>
          <td className={`fs fs-${f.status}`} title={f.status}>{letter[f.status]}</td>
          <td className="fp">{f.oldPath && <span className="muted">{f.oldPath} → </span>}{f.path}{f.shared && <> <span className="pill">shared</span></>}{f.secret && <> <span className="pill conflict">secret?</span></>}</td>
          <td className="fn">{f.tooLarge ? <span className="muted">too large</span> : <><span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span></>}</td>
        </tr>
      ))}</tbody></table>
    </>
  );
}

function Tabs({ tabs, active, onPick }: { tabs: [string, string, number | null][]; active: string; onPick: (k: string) => void }) {
  return <div className="tabs">{tabs.map(([k, label, n]) => <button key={k} className={cx('tab', active === k && 'active')} onClick={() => onPick(k)}>{label}{n != null && <span className="n">{n}</span>}</button>)}</div>;
}

const MERGE_LABEL: Record<string, string> = {
  mergeable: 'Ready to merge', can_be_merged: 'Can be merged', conflict: 'Has conflicts', ci_must_pass: 'Pipeline must pass',
  not_approved: 'Needs approval', discussions_not_resolved: 'Unresolved threads', draft_status: 'Draft', checking: 'Checking…',
  need_rebase: 'Needs rebase', ci_still_running: 'Pipeline running', requested_changes: 'Changes requested', blocked_status: 'Blocked',
};

function MrPane({ card, m }: { card: Card; m: Mr }) {
  const { data: d, error } = useDetail(S.detailCache, m.key, `/api/mr?project=${m.projectId}&iid=${m.iid}`, () => {
    if (m.newComments) { api('/api/seen', { key: m.key }).catch(() => {}); m.newComments = 0; emit(); }
  });
  const s = d?.summary || m;
  const pipe = d?.pipeline || s.pipeline;
  const mergeLabel = s.mergeStatus === 'not_open' ? (s.state === 'merged' ? 'Merged' : 'Not open') : MERGE_LABEL[s.mergeStatus] || s.mergeStatus || '—';
  const split = !!card.split;
  const threadsAll = d?.threads || [];
  const shown = S.hideBots ? threadsAll.filter((t: any) => !t.notes.every((n: any) => n.bot)) : threadsAll;
  const tab = S.drawer.mrTab;
  const tabs: [string, string, number | null][] = [
    ['comments', 'Comments', threadsAll.length ? shown.length : null],
    ['files', 'Files', d?.files ? d.files.length : null],
    ['pipeline', 'Pipeline', d?.jobs?.length || null],
    ['activity', 'Activity', d?.events.length || null],
    ['description', 'Description', null],
  ];
  const doSplit = async () => {
    await api('/api/split', { type: 'mr', key: m.key, on: !split });
    toast(!split ? 'MR moved to its own card' : 'MR put back with its work item');
    closeDrawer();
    load(true);
  };
  return (
    <>
      <div className="mr-summary">
        <h3>{s.title}</h3>
        <dl className="kv">
          <div><dt>Board status</dt><dd><span className="col-chip" style={{ '--col': `var(--c-${s.auto})` } as CSSProperties}><span className="status-dot" />{statusName(s.auto)}</span><span className="muted" style={{ fontSize: 12 }}>{s.reason}</span></dd></div>
          <div><dt>Pipeline</dt><dd><StatusIcon status={pipe?.status} /> {pipe ? <a href={pipe.url} target="_blank" rel="noopener">{pipe.status} #{pipe.id}</a> : 'none'}</dd></div>
          <div><dt>Merge status</dt><dd>{mergeLabel}{s.conflicts && <> <span className="pill conflict">conflict</span></>}{s.draft && <> <span className="pill draft">draft</span></>}</dd></div>
          <div><dt>Branches</dt><dd><span className="branch">{s.sourceBranch}</span> → <span className="branch">{s.targetBranch}</span></dd></div>
          <div><dt>Reviewers</dt><dd><Users list={s.reviewers} /></dd></div>
          <div><dt>Assignees</dt><dd><Users list={s.assignees} /></dd></div>
          <div><dt>Threads</dt><dd>{s.unresolved ? <span style={{ color: 'var(--warn)' }}>{s.unresolved} unresolved</span> : 'All resolved'} · {s.commentCount} comments</dd></div>
          <div><dt>Updated</dt><dd title={fullDate(s.updatedAt)}>{ago(s.updatedAt)}{d && ` · opened ${ago(d.createdAt)}`}</dd></div>
        </dl>
        <div className="mr-actions">
          <a className="btn btn-sm" href={s.url} target="_blank" rel="noopener">{ICONS.external} Open in GitLab</a>
          {(card.mrs.length > 1 || split) && <button className="btn btn-sm btn-ghost" onClick={doSplit}>{split ? 'Put back with its work item' : 'Separate into its own card'}</button>}
        </div>
      </div>
      <Tabs tabs={tabs} active={tab} onPick={(k) => { S.drawer.mrTab = k; emit(); }} />
      <div className="tab-body">
        {error ? <p className="error">Could not load this MR: {error}</p>
          : !d ? <Skeleton />
            : tab === 'comments' ? <Comments threadsAll={threadsAll} mr={m} />
              : tab === 'pipeline' ? <Pipeline d={d} projectId={m.projectId} />
                : tab === 'files' ? <Files files={d.files || []} />
                  : tab === 'activity' ? <Activity events={d.events} />
                    : d.description ? <Html html={d.description} /> : <p className="muted">No description.</p>}
      </div>
    </>
  );
}

function IssuePane({ card, i }: { card: Card; i: any }) {
  const { data: d, error } = useDetail(S.issueCache, i.key, `/api/issue?project=${i.projectId}&iid=${i.iid}`);
  const threadsAll = d?.threads || [];
  const shown = S.hideBots ? threadsAll.filter((t: any) => !t.notes.every((n: any) => n.bot)) : threadsAll;
  const tab = S.drawer.issueTab;
  const tabs: [string, string, number | null][] = [
    ['description', 'Description', null],
    ['comments', 'Comments', threadsAll.length ? shown.length : null],
    ['activity', 'Activity', d?.events.length || null],
  ];
  return (
    <>
      <div className="mr-summary">
        <h3>{d?.title || i.title}</h3>
        <dl className="kv">
          <div><dt>Work item</dt><dd><span className="ref">{shortRef(i.ref)}</span>{(d?.state || i.state) === 'closed' ? <span className="pill done">closed</span> : <span className="pill">open</span>}{d?.type && <span className="muted" style={{ fontSize: 12 }}>{d.type}</span>}</dd></div>
          <div><dt>Assignees</dt><dd><Users list={d?.assignees || []} /></dd></div>
          <div><dt>Author</dt><dd>{d?.author ? <Users list={[d.author]} /> : '—'}</dd></div>
          <div><dt>Milestone · due</dt><dd>{d?.milestone || '—'} · {d?.dueDate || 'no due date'}</dd></div>
          <div><dt>Updated</dt><dd title={fullDate(d?.updatedAt)}>{d ? `${ago(d.updatedAt)} · opened ${ago(d.createdAt)}` : '…'}</dd></div>
        </dl>
        <div className="labels" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{i.labels.filter((l: string) => !l.startsWith('Team::')).map((l: string) => <span key={l} className="label">{l}</span>)}</div>
        <div className="mr-actions"><a className="btn btn-sm" href={i.url} target="_blank" rel="noopener">{ICONS.external} Open in GitLab</a></div>
        {!liveMRs(card).length && <NoMr card={card} note />}
      </div>
      <Tabs tabs={tabs} active={tab} onPick={(k) => { S.drawer.issueTab = k; emit(); }} />
      <div className="tab-body">
        {error ? <p className="error">Could not load this work item: {error}</p>
          : !d ? <Skeleton />
            : tab === 'comments' ? <Comments threadsAll={threadsAll} />
              : tab === 'activity' ? <Activity events={d.events} />
                : d.description ? <Html html={d.description} /> : <p className="muted">No description.</p>}
      </div>
    </>
  );
}

function DraftPane({ card, name }: { card: Card; name: string }) {
  const imgs = (card.drafts || []).filter((f: any) => f.kind === 'image');
  const file = (card.drafts || []).find((f: any) => f.name === name);
  const iss = card.issues.find((x: any) => x.iid === file?.iid) || card.issues[0];
  const [d, setD] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setD(null); setError('');
    if (name === '__images') return;
    let live = true;
    api(`/api/draft?name=${encodeURIComponent(name)}&project=${encodeURIComponent(iss?.project || '')}`).then((x) => live && setD(x)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [name]);
  const gallery = imgs.length ? (
    <div className="draft-gallery">{imgs.map((f: any) => {
      const url = `/api/draftfile?name=${encodeURIComponent(f.name)}`;
      return <figure key={f.name}><a href={url} target="_blank" rel="noopener"><img src={`${url}&v=${encodeURIComponent(f.modifiedAt)}`} alt={f.name} loading="lazy" /></a><figcaption>{f.name}<span className="muted"> · {ago(f.modifiedAt)}</span></figcaption></figure>;
    })}</div>
  ) : <p className="muted">No screenshots for this work item in {draftsLabel()}.</p>;
  if (name === '__images') return <div className="tab-body"><h3 className="draft-title">Screenshots in {draftsLabel()}</h3><p className="muted" style={{ fontSize: 12.5 }}>Drag these into the MR description.</p>{gallery}</div>;
  if (error) return <div className="tab-body"><p className="error">Could not open the draft: {error}</p></div>;
  if (!d) return <div className="tab-body"><div className="skeleton" style={{ width: '50%' }} /><div className="skeleton" /></div>;
  const copy = async (text: string, done: string) => { try { await copyText(text || ''); toast(done); } catch { toast('Copy blocked by the browser', true); } };
  return (
    <>
      <div className="mr-summary">
        <h3 className="draft-title">{name}</h3>
        <div className="muted" style={{ fontSize: 12.5 }}>{draftsLabel()}/{name} · edited {ago(file?.modifiedAt)}</div>
        <div className="mr-actions">
          <button className="btn btn-sm" onClick={() => copy(d.body, 'Draft copied. Paste it into the MR description.')}>Copy markdown for GitLab</button>
          {d.settings && <button className="btn btn-sm btn-ghost" onClick={() => copy(d.settings, 'MR settings copied')}>Copy MR settings</button>}
        </div>
        {d.settings && <pre className="draft-settings">{d.settings}</pre>}
      </div>
      <div className="tab-body">
        <Html html={d.html} />
        {imgs.length > 0 && <><h4 className="draft-sub">Screenshots for this work item</h4>{gallery}</>}
      </div>
    </>
  );
}

function NavButton({ active, closed, onClick, children }: { active: boolean; closed?: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button className={cx('mr-tab', active && 'active', closed && 'closed')} onClick={onClick}>{children}</button>;
}

function DrawerBody({ card }: { card: Card }) {
  const dr = S.drawer;
  const pick = (patch: Partial<typeof S.drawer>) => { S.drawer = { ...dr, mrKey: null, issueKey: null, draft: null, ...patch }; emit(); };
  const multi = card.issues.length > 1;
  const auto = autoColumn(card);
  const meta = columnMeta();
  const navGroups = ([
    ['Merge requests', card.mrs.filter((m: Mr) => m.state !== 'closed' && !m.isTest)],
    ['Test MRs', card.mrs.filter((m: Mr) => m.state !== 'closed' && m.isTest)],
    ['Closed (superseded)', card.mrs.filter((m: Mr) => m.state === 'closed')],
  ] as [string, Mr[]][]).filter(([, list]) => list.length);
  const drafts = card.drafts || [];
  const draftMd = drafts.filter((f: any) => f.kind === 'md');
  const draftImgs = drafts.filter((f: any) => f.kind === 'image');
  const act = async (fn: () => Promise<unknown>, msg: string, reload = true) => {
    try { await fn(); toast(msg); if (reload) { closeDrawer(); load(true); } } catch (e: any) { toast(e.message, true); }
  };
  const hide = async () => {
    const on = !card.hidden;
    try {
      await api('/api/hide', { cardId: card.id, on });
      card.hidden = on;
      emit();
      toast(on ? 'Card hidden. Tick "Hidden" to see it again.' : 'Card visible again');
    } catch (e: any) { toast(e.message, true); }
  };
  const mr = findMr(dr.mrKey);
  const issue = findIssue(dr.issueKey);
  return (
    <>
      <div className="dr-head" style={{ '--col': `var(--c-${card.view?.column || card.column})` } as CSSProperties}>
        <div className="dr-head-row">
          <h2 className="dr-title">{card.title}</h2>
          <button className="btn btn-ghost dr-close" title="Close (Esc)" onClick={closeDrawer}>{ICONS.close}</button>
        </div>
        {card.release ? (
          <div className="release-head">
            <div className="row">
              <span className="pill release">Release</span>
              {card.release.stage && !card.finishedAt && <span className="pill">{card.release.stage}</span>}
              {card.asked && <span className="pill needs">{ICONS.flag}Asks you</span>}
              {card.finishedAt && <span className={cx('pill', card.release.merged ? 'done' : 'closed')} title={fullDate(card.finishedAt)}>{card.release.merged ? 'Released' : 'Closed'} {ago(card.finishedAt)}</span>}
              <span className="reason">{card.reason}</span>
            </div>
            <h4>Your MRs in it: {card.release.yours.length} of {card.release.total}</h4>
            <YourMRs r={card} />
          </div>
        ) : card.issues.length ? (
          <div className="issue-list">{card.issues.map((i: any) => (
            <div key={i.key} className="issue-item">
              <a className={cx('ref', i.state === 'closed' && 'closed')} href={i.url} target="_blank" rel="noopener">{shortRef(i.ref)} {ICONS.external}</a>
              <span>{i.title}</span>
              {i.state === 'closed' && <span className="pill done">closed</span>}
              {i.tracked && <button className="btn btn-sm btn-ghost" onClick={() => act(() => api('/api/track', { ref: i.ref, on: false }), 'Stopped tracking')}>Stop tracking</button>}
              {multi && <button className="btn btn-sm btn-ghost" title="Show this work item as its own card" onClick={() => act(() => api('/api/split', { type: 'issue', ref: i.ref, on: true }), 'Work item separated')}>Separate</button>}
              <span className="labels">{i.labels.filter((l: string) => !l.startsWith('Team::')).map((l: string) => <span key={l} className="label">{l}</span>)}</span>
            </div>
          ))}</div>
        ) : <div className="muted" style={{ fontSize: 13 }}>This MR isn't linked to a work item you're assigned to.</div>}
        <ReleaseLinks card={card} />
        {!card.release && <div className="dr-controls">
          <span className="col-chip"><span className="status-dot" style={{ background: 'var(--col)' }} /></span>
          <select className="col-select" title="Move to column" value={card.view?.column} onChange={(e) => moveCard(card.id, e.target.value)}>
            {shownColumns().filter((k) => k !== 'tray' || auto === 'tray').map((k) => <option key={k} value={k}>{meta[k]?.title}{k === auto ? ' (auto)' : ''}</option>)}
          </select>
          {card.manual && <button className="btn btn-sm" title="Let the board place it again" onClick={() => moveCard(card.id, auto)}>Reset to auto ({meta[auto]?.title || 'hidden column'})</button>}
          <span className="reason">{card.reason}</span>
          <span className="spacer" />
          <button className="btn btn-sm btn-ghost" onClick={hide}>{card.hidden ? 'Unhide card' : 'Hide card'}</button>
        </div>}
      </div>
      <div className="dr-body">
        <nav className="mr-nav">
          {card.issues.length > 0 && <h4>Work items</h4>}
          {card.issues.map((i: any) => (
            <NavButton key={i.key} active={i.key === dr.issueKey} closed={i.state === 'closed'} onClick={() => pick({ issueKey: i.key })}>
              <span className="row"><b className="mr-ref mono-ref">#{i.iid}</b><span className="muted" style={{ fontSize: 12 }}>{shortProject(i.project)}</span>{i.state === 'closed' && <span className="pill done">closed</span>}</span>
              <span className="t">{i.title}</span>
            </NavButton>
          ))}
          {drafts.length > 0 && <h4 title={`Files in ${draftsLabel()} named after this work item`}>MR drafts</h4>}
          {draftMd.map((f: any) => (
            <NavButton key={f.name} active={f.name === dr.draft} onClick={() => pick({ draft: f.name })}>
              <span className="row"><b className="mr-ref mono-ref">{f.name}</b></span>
              <span className="row muted" style={{ fontSize: 11.5 }}>edited {ago(f.modifiedAt)}</span>
            </NavButton>
          ))}
          {draftImgs.length > 0 && <NavButton active={dr.draft === '__images'} onClick={() => pick({ draft: '__images' })}><span className="row"><b style={{ fontSize: 12.5 }}>Screenshots</b><span className="muted" style={{ fontSize: 12 }}>{draftImgs.length}</span></span></NavButton>}
          {navGroups.map(([title, list]) => (
            <div key={title} className="nav-group">
              <h4>{title}</h4>
              {list.map((m) => (
                <NavButton key={m.key} active={m.key === dr.mrKey} onClick={() => pick({ mrKey: m.key })}>
                  <span className="row"><StatusIcon status={m.pipeline?.status} /><b className="mr-ref mono-ref">!{m.iid}</b><span className="muted" style={{ fontSize: 12 }}>{shortProject(m.project)}</span></span>
                  <span className="t">{m.title}</span>
                  <span className="row">
                    <span className="col-chip" style={{ '--col': m.state === 'closed' ? 'var(--faint)' : `var(--c-${m.auto})` } as CSSProperties}><span className="status-dot" />{m.state === 'merged' ? 'Merged' : m.state === 'closed' ? 'Closed' : statusName(m.auto)}</span>
                    {m.needsYou && <span className="pill needs">You</span>}
                    {m.newComments > 0 && <span className="pill new">{m.newComments} new</span>}
                  </span>
                </NavButton>
              ))}
            </div>
          ))}
          {!navGroups.length && <div className="muted" style={{ padding: '4px 6px', fontSize: 12 }}>No merge requests yet.</div>}
          {(card.mentionedMRs || []).length > 0 && (
            <>
              <h4 title="These MRs mention this work item but close a different one">Mentioned in</h4>
              <div className="mentioned">{card.mentionedMRs.map((m: any) => <a key={m.ref} href={m.url} target="_blank" rel="noopener" title={m.title}><StatusIcon status={m.pipeline?.status} /><span className="mr-ref">{shortRef(m.ref)}</span><span className="tt">{m.title}</span></a>)}</div>
            </>
          )}
        </nav>
        <section className="mr-pane">
          {dr.draft ? <DraftPane key={dr.draft} card={card} name={dr.draft} />
            : issue ? <IssuePane key={issue.key} card={card} i={issue} />
              : mr ? <MrPane key={mr.key} card={card} m={mr} />
                : <NoMr card={card} />}
        </section>
      </div>
    </>
  );
}

export function Drawer() {
  useStore();
  const card = cardById(S.drawer.cardId);
  const open = !!card;
  return (
    <>
      {open && <div className="scrim" onClick={closeDrawer} />}
      <aside className={cx('drawer', open && 'open')} aria-hidden={!open} tabIndex={-1} ref={(el) => { if (el && open && !el.contains(document.activeElement)) el.focus(); }}>
        {card && (
          <Boundary watch={[S.drawer]} failed={(retry) => <FailedNote what="This card" retry={retry} onClose={closeDrawer} />}>
            <DrawerBody card={card} />
          </Boundary>
        )}
      </aside>
    </>
  );
}
