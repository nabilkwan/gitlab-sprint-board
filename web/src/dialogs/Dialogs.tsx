// The board's dialogs: track, review list, backlog, mentions, My board, and the yes-or-no popup.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { S, backlogItems, closeAsk, closeDialog, columnMeta, layoutNow, listRows, liveMRs, load, matchesText, openDrawer, popups, sectionCards, shownColumns, startEditing, toast, useStore, set } from '../store.ts';
import { releaseDays } from '../../../shared/layout.ts';
import { api, ago, copyText, cx, fullDate, Html, ICONS, shortRef, StatusIcon, Avatar, User } from '../lib/util.tsx';
import { useHost, hostAct } from '../host.ts';
import { Boundary, FailedNote } from '../parts/Boundary.tsx';

// A native modal dialog that React opens and closes. Escape and the close buttons call onClose.
export function Dialog({ open, onClose, className = '', label, children }: { open: boolean; onClose: () => void; className?: string; label?: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className={`dialog ${className}`} aria-label={label} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      {open && children}
    </dialog>
  );
}

function TrackDialog() {
  const [error, setError] = useState('');
  const [ref, setRef] = useState('');
  const open = S.dialog === 'track';
  useEffect(() => { if (open) { setError(''); setRef(''); } }, [open]);
  return (
    <Dialog open={open} onClose={closeDialog} label="Track a work item or MR">
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (!ref.trim()) return;
        try { await api('/api/track', { ref: ref.trim(), on: true }); closeDialog(); toast('Tracking it now'); load(true); } catch (err: any) { setError(err.message); }
      }}>
        <h3>Track a work item or MR</h3>
        <p className="muted">Paste a GitLab link, or <code>group/project#123</code> / <code>group/project!45</code>. Work items assigned to you show up on their own.</p>
        <input type="text" autoFocus value={ref} onChange={(e) => setRef(e.target.value)} placeholder="https://gitlab.example.com/group/project/-/issues/123" autoComplete="off" aria-label="Work item or MR" />
        <p className="error">{error}</p>
        <div className="dialog-actions">
          <button className="btn" type="button" onClick={closeDialog}>Cancel</button>
          <button className="btn btn-primary" type="submit">Track</button>
        </div>
      </form>
    </Dialog>
  );
}

function ReviewListDialog() {
  const open = S.dialog === 'list';
  if (!open) return <Dialog open={false} onClose={closeDialog}>{null}</Dialog>;
  const cols = shownColumns();
  const meta = columnMeta();
  const col = cols.includes(S.listCol) ? S.listCol : cols[0];
  const rows = listRows(col);
  const asText = () => {
    const lines = [`${meta[col].title} (${new Date().toLocaleDateString()})`, ''];
    for (const { card, mr } of rows) {
      lines.push(`- ${card.title}`);
      lines.push(`  - Work item: ${card.issues.length ? card.issues.map((i: any) => `${shortRef(i.ref)} ${i.url}`).join(', ') : 'no work item'}`);
      lines.push(`  - MR: ${mr ? `${shortRef(mr.ref)} ${mr.url}${mr.isTest ? ' (test)' : ''}` : 'none'}`);
    }
    return lines.join('\n');
  };
  return (
    <Dialog open onClose={closeDialog} className="dialog-wide" label="Merge requests by column">
      <div className="list-head">
        <h3>Merge requests by column</h3>
        <div className="seg">{cols.map((k) => (
          <button key={k} className={cx(k === col && 'active')} style={{ '--col': `var(--c-${k})` } as CSSProperties} onClick={() => set({ listCol: k })}>
            <span className="status-dot" />{meta[k]?.title} <span className="muted">{listRows(k).length}</span>
          </button>
        ))}</div>
      </div>
      <div className="list-body">
        {!rows.length ? <div className="list-empty">Nothing in this column.</div> : (
          <table className="list-table">
            <thead><tr><th>Work item</th><th>Merge request</th><th>Reviewer</th><th>Status</th></tr></thead>
            <tbody>{rows.map(({ card, mr }) => (
              <tr key={card.id + (mr?.key || '')}>
                <td>{card.issues.length ? card.issues.map((i: any) => <a key={i.key} className="ref" href={i.url} target="_blank" rel="noopener">{shortRef(i.ref)}{ICONS.external}</a>) : <span className="muted">no work item</span>}<div className="t">{card.title}</div></td>
                <td>{mr ? <><a className="ref" href={mr.url} target="_blank" rel="noopener">{shortRef(mr.ref)}{ICONS.external}</a>{mr.isTest && <> <span className="pill test">test</span></>}<div className="t">{mr.title}</div></> : <span className="muted">no MR</span>}</td>
                <td>{mr && mr.reviewers.length ? mr.reviewers.map((u: string) => <div key={u}><User u={u} /></div>) : <span className="muted">—</span>}</td>
                <td>{mr ? <><span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><StatusIcon status={mr.pipeline?.status} />{mr.reason}</span>{mr.needsYou && <span className="pill needs" style={{ marginTop: 4 }}>You</span>}</> : card.reason}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      <div className="dialog-actions">
        <span className="muted" style={{ marginRight: 'auto', fontSize: 12.5 }}>{rows.length} row{rows.length === 1 ? '' : 's'} in {meta[col]?.title}</span>
        <button className="btn" type="button" title="Markdown list for GitLab, chat or notes" onClick={async () => { try { await copyText(asText()); toast('Copied'); } catch { toast('Your browser blocked copying', true); } }}>Copy as list</button>
        <button className="btn" type="button" onClick={closeDialog}>Close</button>
      </div>
    </Dialog>
  );
}

const finishedAt = (c: any) => c.finishedAt || c.approvedAt || '';

function BacklogDialog() {
  const open = S.dialog === 'backlog';
  // Kept while the dialog is closed, so opening a card and coming back keeps the search.
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) input.current?.select(); }, [open]);
  const all = open ? backlogItems() : [];
  const cards = all.filter((c: any) => matchesText(c, query, [c.reason, c.release ? 'release' : '']));
  const days = releaseDays(layoutNow());
  return (
    <Dialog open={open} onClose={closeDialog} className="dialog-wide" label="Backlog">
      <div className="list-head">
        <h3>Backlog</h3>
        <span className="muted" style={{ fontSize: 12.5 }}>Approved or done more than {S.board?.backlogDays} days ago (releases: {days} day{days === 1 ? '' : 's'} after they finish), or closed without merging. Open one and pick another column to bring it back to the board.</span>
      </div>
      <div className="list-search">
        <label className="search">{ICONS.search}<input type="search" placeholder="Search the backlog: title, #iid, !iid, project, label, status…" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the backlog" ref={input} /></label>
        {query.trim() && <span className="muted">{cards.length} of {all.length}</span>}
      </div>
      <div className="list-body">
        {!all.length ? <div className="list-empty">Nothing in the backlog.</div> : !cards.length ? <div className="list-empty">Nothing in the backlog matches “{query.trim()}”.</div> : (
          <table className="list-table">
            <thead><tr><th>Work item</th><th>Merge requests</th><th>Status</th><th>Approved</th></tr></thead>
            <tbody>{cards.map((c: any) => (
              <tr key={c.id} className="clickable" onClick={(e) => { if (!(e.target as HTMLElement).closest('a')) openDrawer(c.id); }}>
                <td>{c.issues.length ? c.issues.map((i: any) => <a key={i.key} className="ref" href={i.url} target="_blank" rel="noopener">{shortRef(i.ref)}{ICONS.external}</a>) : c.release ? <span className="pill release">Release</span> : <span className="muted">no work item</span>}<div className="t">{c.title}</div></td>
                <td>{liveMRs(c).length ? liveMRs(c).map((m) => <a key={m.key} className="ref" href={m.url} target="_blank" rel="noopener"><StatusIcon status={m.pipeline?.status} /> {shortRef(m.ref)}</a>) : <span className="muted">—</span>}</td>
                <td>{c.reason}{c.cancelled ? <> <span className="pill closed">Closed</span></> : c.done ? <> <span className="pill done">Done</span></> : null}</td>
                <td title={fullDate(finishedAt(c))}>{ago(finishedAt(c))}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      <div className="dialog-actions"><button className="btn" type="button" onClick={closeDialog}>Close</button></div>
    </Dialog>
  );
}

// A counter's cards, on a page without the board.
function CardsDialog() {
  const pick = S.cardsDialog;
  const open = S.dialog === 'cards' && !!pick;
  const cards = open ? sectionCards({ when: pick.when, sort: 'board', follow: pick.follow, group: pick.group }) : [];
  const cols = columnMeta();
  return (
    <Dialog open={open} onClose={closeDialog} className="dialog-wide" label={pick?.label || 'Cards'}>
      <div className="list-head"><h3>{cards.length} {pick?.label}</h3></div>
      <div className="list-body">
        {!cards.length ? <div className="list-empty">Nothing here.</div> : (
          <table className="list-table">
            <thead><tr><th>Work item</th><th>Column</th><th>Merge requests</th><th>Updated</th></tr></thead>
            <tbody>{cards.map((c: any) => (
              <tr key={c.id} className="clickable" tabIndex={0} onClick={() => openDrawer(c.id)} onKeyDown={(e) => { if (e.key === 'Enter') openDrawer(c.id); }}>
                <td>{c.issues.length ? c.issues.map((i: any) => <span key={i.key} className="ref">{shortRef(i.ref)}</span>) : <span className="muted">no work item</span>}<div className="t">{c.title}</div></td>
                <td>{cols[c.view?.column]?.title || 'Not in a column'}</td>
                <td>{liveMRs(c).length ? liveMRs(c).map((m) => <span key={m.key} className="ref"><StatusIcon status={m.pipeline?.status} /> {shortRef(m.ref)}</span>) : <span className="muted">—</span>}</td>
                <td title={fullDate(c.updatedAt)}>{ago(c.updatedAt)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      <div className="dialog-actions"><button className="btn" type="button" onClick={closeDialog}>Close</button></div>
    </Dialog>
  );
}

function MentionsDialog() {
  const open = S.dialog === 'mentions';
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const m = S.mentions;
  const items = (m.data?.items || []).filter((x: any) => (m.tab === 'all' || x.pending) && (m.bots || !x.bot));
  return (
    <Dialog open={open} onClose={closeDialog} className="dialog-wide" label="Mentions">
      <div className="list-head">
        <h3>Mentions</h3>
        <div className="seg">
          <button className={cx(m.tab === 'pending' && 'active')} onClick={() => { m.tab = 'pending'; set({}); }}>To do</button>
          <button className={cx(m.tab === 'all' && 'active')} onClick={() => { m.tab = 'all'; set({}); }}>All recent</button>
        </div>
        <label className="chk" style={{ fontSize: 12.5, color: 'var(--text-2)' }}><input type="checkbox" checked={m.bots} onChange={(e) => { m.bots = e.target.checked; set({}); }} /> Show bots</label>
      </div>
      <div className="list-body">
        {m.error && !m.data ? <div className="list-empty error">Could not load mentions: {m.error}</div>
          : !m.data ? <div className="list-empty">Loading…</div>
            : !items.length ? <div className="list-empty">{m.tab === 'pending' ? 'No pending mentions.' : 'No recent mentions.'}</div> : (
              <table className="list-table">
                <thead><tr><th style={{ width: 190 }}>From</th><th>Where</th><th style={{ width: 110 }}>When</th></tr></thead>
                <tbody>{items.map((x: any) => (
                  <tr key={x.id} className={cx('mention-row clickable', !x.pending && 'is-done', opened.has(x.id) && 'open')}
                    onClick={(e) => { if ((e.target as HTMLElement).closest('a, button')) return; const s = new Set(opened); if (s.has(x.id)) s.delete(x.id); else s.add(x.id); setOpened(s); }}>
                    <td><span className="user"><Avatar user={x.author.username} name={x.author.name} />{x.author.name}</span>
                      <div className="t">{x.action === 'directly_addressed' ? 'addressed you' : 'mentioned you'}{!x.pending && ' · done'}{x.unseen && <> <span className="pill new">new</span></>}</div></td>
                    <td><a className="ref" href={x.url} target="_blank" rel="noopener">{shortRef(x.ref)}{ICONS.external}</a>
                      {x.cardId && <button className="btn btn-sm btn-ghost" onClick={() => openDrawer(x.cardId)}>Open card</button>}
                      {x.targetState && x.targetState !== 'opened' && <span className="pill">{x.targetState}</span>}
                      <div className="t">{x.title}</div>
                      <div className="mention-ex">{x.excerpt}</div>
                      <div className="mention-body"><Html html={x.html} /></div></td>
                    <td title={fullDate(x.at)}>{ago(x.at)}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
      </div>
      <div className="dialog-actions">
        <span className="muted" style={{ marginRight: 'auto', fontSize: 12.5 }}>From your GitLab to-do list (@mentions and direct replies). Mark them done in GitLab.</span>
        <button className="btn" type="button" onClick={closeDialog}>Close</button>
      </div>
    </Dialog>
  );
}

// My board: edit the page, carry it to another visit (export and import), sign out, and on a hub, its machines.
function MyBoardDialog() {
  const host = useHost();
  const open = S.dialog === 'myboard';
  const panelBox = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open && host?.panel && panelBox.current && host.panel.parentNode !== panelBox.current) panelBox.current.append(host.panel);
  });
  const isPublic = host?.mode === 'public' || host?.kind === 'cloud';
  const importBoard = async () => {
    const file = fileRef.current?.files?.[0];
    if (fileRef.current) fileRef.current.value = '';
    if (!file || !(await sureImport())) return;
    try { await api('/api/hub/world', JSON.parse(await file.text())); location.reload(); } catch (e: any) { window.ask?.({ title: "Couldn't import", text: e instanceof SyntaxError ? "That isn't a Sprint Board file." : e.message }); }
  };
  const sureImport = () => window.sure!('Replace your board?', 'Your current board is replaced with the one in this file.', 'Replace', 'danger');
  const signOut = async () => {
    if (isPublic && !(await window.sure!('Sign out?', 'Your board here is deleted. Export it first if you want to keep it.', 'Sign out', 'danger'))) return;
    await hostAct('logout');
  };
  const leave = async () => { if (await window.sure!('Leave?', 'This machine will need to be let in again.', 'Leave', 'danger')) await hostAct('leave'); };
  return (
    <Dialog open={open} onClose={closeDialog} className={host?.panel ? 'dialog-wide' : ''} label="My board">
      <div className="list-head"><h3>{host?.kind === 'hub' && !isPublic ? 'Machines' : 'My board'}</h3></div>
      {host?.note && <p>{host.note}</p>}
      {host?.panel && <div ref={panelBox} />}
      {!host && <p className="muted">Edit what this page shows: every part of it, from these buttons to the board's columns.</p>}
      <div className="dialog-actions hub-actions">
        <button className="btn btn-primary" type="button" onClick={() => { closeDialog(); startEditing(); }}>Edit board</button>
        {host && <>
          <input ref={fileRef} type="file" accept=".json" hidden onChange={importBoard} />
          <button className="btn" type="button" onClick={() => { location.href = '/api/hub/world'; }}>Export board</button>
          <button className="btn" type="button" onClick={() => fileRef.current?.click()}>Import board</button>
          <button className="btn" type="button" onClick={signOut}>Sign out</button>
          {host.kind === 'hub' && !isPublic && <button className="btn" type="button" onClick={leave}>Leave</button>}
        </>}
        <button className="btn" type="button" onClick={closeDialog}>Close</button>
      </div>
    </Dialog>
  );
}

function AskPopups() {
  return (
    <>
      {popups.asks.map((a) => (
        <Dialog key={a.id} open onClose={() => closeAsk(a.id, null)} className="ask" label={a.title}>
          <form onSubmit={(e) => { e.preventDefault(); closeAsk(a.id, ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value || null); }}>
            <h3>{a.title}</h3>
            {a.text && <p className="muted">{a.text}</p>}
            <div className="dialog-actions">
              {a.actions.map((x) => <button key={x.key} className={cx('btn', x.kind && `btn-${x.kind}`)} value={x.key} autoFocus={x.kind === 'primary'}>{x.label}</button>)}
            </div>
          </form>
        </Dialog>
      ))}
    </>
  );
}

// A dialog that fails shows its failure only while it is open; closed, it stays out of the way.
function Safe({ name, what, children }: { name: typeof S.dialog; what: string; children: ReactNode }) {
  return (
    <Boundary watch={[S.dialog]} failed={(retry) => (
      <Dialog open={S.dialog === name} onClose={closeDialog} label={what}><FailedNote what={what} retry={retry} onClose={closeDialog} /></Dialog>
    )}>{children}</Boundary>
  );
}

export function Dialogs() {
  useStore();
  return (
    <>
      <TrackDialog />
      <Safe name="list" what="The review list"><ReviewListDialog /></Safe>
      <Safe name="backlog" what="The backlog"><BacklogDialog /></Safe>
      <Safe name="cards" what="The cards"><CardsDialog /></Safe>
      <Safe name="mentions" what="Mentions"><MentionsDialog /></Safe>
      <Safe name="myboard" what="My board"><MyBoardDialog /></Safe>
      <AskPopups />
      <div className={cx('toast', popups.toast && 'show', popups.toast?.err && 'err')} role="status">{popups.toast?.msg}</div>
    </>
  );
}
