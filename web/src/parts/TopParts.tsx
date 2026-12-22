// The parts that hold other parts (top bar, filter bar, groups) and the ones that usually sit in them:
// the board's name, counters, buttons and filters.
import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { prioritiesIn, type Style } from '../../../shared/layout.ts';
import { S, liveMRs, openDialog, remember, set, syncNow, useStore, emit } from '../store.ts';
import { N, NotifPanel, setN, unreadCount, useRing } from '../notifications.tsx';
import { useHost } from '../host.ts';
import { ago, cx, fullDate, ICONS, Logo } from '../lib/util.tsx';
import { Part, type PuckBits } from './Part.tsx';

type Base = { id: string; style?: Style; puck?: PuckBits };
const GAP: Record<string, string> = { none: '0px', tight: '8px', normal: 'var(--page-gap, 14px)', loose: '24px' };
const ALIGN: Record<string, string> = { stretch: 'stretch', start: 'flex-start', center: 'center', end: 'flex-end' };
const JUSTIFY: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', between: 'space-between' };

export function GroupPart({ id, style, puck, direction, columns, gap, align, justify, wrap, items: Items }: Base & { direction: string; columns: number; gap: string; align: string; justify: string; wrap: boolean; items: any }) {
  const css = { '--grp-gap': GAP[gap] || GAP.normal, '--grp-cols': columns, '--grp-align': ALIGN[align] || 'stretch', '--grp-justify': JUSTIFY[justify] || 'flex-start' } as CSSProperties;
  return (
    <Part type="Group" id={id} style={style} puck={puck} className="grp" as="div">
      <Items className={cx('grp-items', `grp-${direction}`, wrap && 'grp-wrap')} style={css} minEmptyHeight={48} />
    </Part>
  );
}

export function HeaderPart({ id, style, puck, sticky, items: Items }: Base & { sticky: boolean; items: any }) {
  useStore();
  const bar = (
    <Part type="Header" id={id} style={style} puck={puck} as="header" className={cx('topbar hdr', sticky && 'is-sticky', S.topOpen && 'open')} label="Top bar">
      <Items className="hdr-items" minEmptyHeight={40} />
      <button className="btn hdr-more" type="button" aria-expanded={S.topOpen} title="More" onClick={(e) => { e.stopPropagation(); set({ topOpen: !S.topOpen, filtersOpen: false }); }}>
        {ICONS.menu}<span className="sr-only">More</span>
      </button>
    </Part>
  );
  // On phones the urgent row moves just under the bar (board/Board.tsx usePhoneTop). Not in the editor,
  // where a part must be one element.
  return puck?.isEditing ? bar : <>{bar}<div id="phone-top" className="phone-top" /></>;
}

export function FilterBarPart({ id, style, puck, items: Items }: Base & { items: any }) {
  useStore();
  return (
    <Part type="FilterBar" id={id} style={style} puck={puck} as="div" className={cx('filterbar', S.filtersOpen && 'open')} label="Filter bar">
      <Items className="filter-items" minEmptyHeight={40} />
      <button className="btn filters-btn" type="button" aria-expanded={S.filtersOpen} onClick={() => set({ filtersOpen: !S.filtersOpen, topOpen: false })}>Filters</button>
    </Part>
  );
}

export function BrandPart({ id, style, puck, name, logo }: Base & { name: string; logo: boolean }) {
  // The browser tab shows the board's name, with the unread count in front.
  useEffect(() => { document.title = name || 'Sprint Board'; }, [name]);
  return <Part type="Brand" id={id} style={style} puck={puck} as="div" className="brand">{logo && <Logo />}<span>{name}</span></Part>;
}

export function counts() {
  const mrs: any[] = (S.board?.cards || []).filter((c: any) => !c.hidden && !c.backlog && !c.view?.hidden).flatMap(liveMRs);
  return {
    needs: mrs.filter((m) => m.needsYou).length,
    new: mrs.reduce((n, m) => n + m.newComments, 0),
    failed: mrs.filter((m) => m.pipeline?.status === 'failed').length,
    open: mrs.filter((m) => m.state === 'opened').length,
  };
}
export const toggleFocus = (key: 'needs' | 'failed' | 'new') => set({ focus: S.focus === key ? null : key, pick: null });

export function StatsPart({ id, style, puck, needs, comments, pipelines, openMRs }: Base & { needs: boolean; comments: boolean; pipelines: boolean; openMRs: boolean }) {
  useStore();
  const n = counts();
  const stat = (key: 'needs' | 'new' | 'failed', label: string, hot: boolean) => (
    <button type="button" className={cx('stat', hot && 'hot', S.focus === key && 'active')} title="Show only these" onClick={() => toggleFocus(key)}><b>{n[key]}</b> {label}</button>
  );
  return (
    <Part type="Stats" id={id} style={style} puck={puck} as="div" className="stats">
      {needs && stat('needs', 'need you', n.needs > 0)}
      {comments && stat('new', 'new comments', false)}
      {pipelines && stat('failed', 'failing pipelines', n.failed > 0)}
      {openMRs && <span className="stat wide" title="Open merge requests"><b>{n.open}</b> open MRs</span>}
    </Part>
  );
}

type Btn = Base & { label: string; showLabel: boolean };
function TopButton({ id, style, puck, type, label, showLabel, icon, badge, muted, title, onClick, fold = true, primary, className, children }: Btn & {
  type: string; icon: ReactNode; badge?: number; muted?: boolean; title: string; onClick: () => void; fold?: boolean; primary?: boolean; className?: string; children?: ReactNode;
}) {
  return (
    <Part type={type} id={id} style={style} puck={puck} as="div" className={cx('top-btn', fold && 'fold', className)}>
      <button className={cx('btn', primary && 'btn-primary')} type="button" title={title} aria-label={showLabel ? undefined : label} onClick={(e) => { e.stopPropagation(); if (!S.editing) onClick(); }}>
        {icon}{showLabel && <span className="lbl">{label}</span>}
        {!!badge && <span className={cx('badge', muted && 'muted-badge')}>{badge > 99 ? '99+' : badge}</span>}
      </button>
      {children}
    </Part>
  );
}

export function NotificationsButtonPart(p: Btn) {
  useStore();
  const ref = useRing();
  const n = unreadCount();
  useEffect(() => {
    // The unread count shows in the browser tab too.
    const name = document.title.replace(/^\(\d+\+?\) /, '');
    document.title = n ? `(${n}) ${name}` : name;
  });
  return (
    <Part type="NotificationsButton" id={p.id} style={p.style} puck={p.puck} as="div" className="top-btn notif-wrap">
      <button ref={ref} className="btn notif-btn" type="button" title="Notifications: replies, mentions, assignments, reviews (N)" aria-haspopup="true" aria-expanded={N.open} aria-label={p.showLabel ? undefined : p.label}
        onClick={(e) => { e.stopPropagation(); if (!S.editing) setN({ open: !N.open }); }}>
        {ICONS.bell}{p.showLabel && <span className="lbl">{p.label}</span>}
        {n > 0 && <span className="badge">{n > 99 ? '99+' : n}</span>}
      </button>
      {N.open && !S.editing && <NotifPanel />}
    </Part>
  );
}

export function MentionsButtonPart(p: Btn) {
  useStore();
  return <TopButton {...p} type="MentionsButton" fold={false} icon={ICONS.at} badge={S.mentions.data?.unseenCount || 0} title="Work items and MRs where you were @mentioned (M)" onClick={() => openDialog('mentions')} />;
}
export function BacklogButtonPart(p: Btn) {
  useStore();
  const n = (S.board?.cards || []).filter((c: any) => c.backlog).length;
  return <TopButton {...p} type="BacklogButton" icon={ICONS.box} badge={n} muted title="Approved or done a while ago (B)" onClick={() => openDialog('backlog')} />;
}
export function ReviewListButtonPart(p: Btn) {
  return <TopButton {...p} type="ReviewListButton" icon={ICONS.list} title="List MRs per column with their work items and links (L)" onClick={() => openDialog('list')} />;
}
export function TrackButtonPart(p: Btn) {
  return <TopButton {...p} type="TrackButton" icon={ICONS.plus} title="Track a work item or MR that isn't assigned to you" onClick={() => openDialog('track')} />;
}
export function MenuButtonPart(p: Btn) {
  const host = useHost();
  return <TopButton {...p} type="MenuButton" icon={ICONS.user} badge={host?.badge || 0} title="Edit this page, and your board's settings" onClick={() => openDialog('myboard')} />;
}

export function SyncButtonPart(p: Btn) {
  useStore();
  const host = useHost();
  const at = S.board?.generatedAt;
  const text = S.failures ? 'Retrying…' : at ? `Synced ${ago(at)}` : p.label;
  // On Cloudflare the site syncs by itself, so this shows the status instead of a button.
  if (host?.kind === 'cloud') {
    return (
      <Part type="SyncButton" id={p.id} style={p.style} puck={p.puck} as="div" className="top-btn fold">
        <span className="sync-status" role="status">{text}{host.syncOk === false && <span className="sync-warning">Can't reach GitLab, retrying</span>}</span>
      </Part>
    );
  }
  const title = (at ? `GitLab data from ${fullDate(at)}. Click or press R to fetch now.` : 'Fetch from GitLab now (R)')
    + (S.live ? '\nLive: changes in GitLab show up within about 20 seconds.' : '\nLive updates not connected; checking every minute.');
  return (
    <Part type="SyncButton" id={p.id} style={p.style} puck={p.puck} as="div" className="top-btn fold">
      <button className={cx('btn btn-primary sync-btn', S.loading && 'spinning', (S.failures > 0 || S.outage) && 'btn-warn', S.live && 'live')} disabled={S.loading} type="button" title={title} aria-label={p.showLabel ? undefined : text}
        onClick={(e) => { e.stopPropagation(); if (!S.editing) syncNow(); }}>
        {ICONS.sync}{p.showLabel && <span>{text}</span>}
      </button>
    </Part>
  );
}

// ---------- filters ----------

export function SearchPart({ id, style, puck, placeholder }: Base & { placeholder: string }) {
  useStore();
  return (
    <Part type="Search" id={id} style={style} puck={puck} as="div" className="search-part">
      <label className="search">{ICONS.search}<input className="board-search" type="search" placeholder={placeholder} autoComplete="off" value={S.search} onChange={(e) => set({ search: e.target.value })} aria-label="Filter cards" /></label>
    </Part>
  );
}
export function SeverityFilterPart({ id, style, puck }: Base) {
  useStore();
  return (
    <Part type="SeverityFilter" id={id} style={style} puck={puck} as="div" className="fold">
      <select className="tb-select" title="Filter by work item severity" value={S.severity} onChange={(e) => remember('severity', e.target.value)}>
        <option value="all">All severities</option>
        <option value="5">Severity 5 · Urgent</option>
        <option value="4">Severity 4+ · Critical</option>
        <option value="3">Severity 3+ · Serious</option>
        <option value="2">Severity 2+ · Medium</option>
        <option value="none">No severity label</option>
      </select>
    </Part>
  );
}
export function PriorityFilterPart({ id, style, puck }: Base) {
  useStore();
  return (
    <Part type="PriorityFilter" id={id} style={style} puck={puck} as="div" className="fold">
      <select className="tb-select" title="Filter by priority label" value={S.priority} onChange={(e) => remember('priority', e.target.value)}>
        <option value="all">All priorities</option>
        {prioritiesIn(S.board?.cards || [], S.priority).map((p) => <option key={p} value={p}>Priority {p}</option>)}
        <option value="none">No priority label</option>
      </select>
    </Part>
  );
}
export function SortSelectPart({ id, style, puck }: Base) {
  useStore();
  return (
    <Part type="SortSelect" id={id} style={style} puck={puck} as="div" className="fold">
      <select className="tb-select" title="Sort cards inside each column" value={S.sort} onChange={(e) => remember('sort', e.target.value)}>
        <option value="activity">Sort: needs attention</option>
        <option value="severity">Sort: severity (high first)</option>
        <option value="priority">Sort: priority (P0 first)</option>
        <option value="updated">Sort: last updated</option>
      </select>
    </Part>
  );
}
export function DoneTogglePart({ id, style, puck, label }: Base & { label: string }) {
  useStore();
  return (
    <Part type="DoneToggle" id={id} style={style} puck={puck} as="div" className="fold toggles">
      <label className="chk"><input type="checkbox" checked={S.showDone} onChange={(e) => { localStorage.setItem('showDone', String(e.target.checked)); S.showDone = e.target.checked; emit(); }} /> {label}</label>
    </Part>
  );
}
export function HiddenTogglePart({ id, style, puck, label }: Base & { label: string }) {
  useStore();
  return (
    <Part type="HiddenToggle" id={id} style={style} puck={puck} as="div" className="fold toggles">
      <label className="chk"><input type="checkbox" checked={S.showHidden} onChange={(e) => set({ showHidden: e.target.checked })} /> {label}</label>
    </Part>
  );
}
