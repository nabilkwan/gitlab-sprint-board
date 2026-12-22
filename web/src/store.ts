// The page's state in one place. Parts read it with useStore() and change it through the functions here;
// every change redraws the parts that use it.
import { useSyncExternalStore } from 'react';
import * as L from '../../shared/layout.ts';
import { hasPipelines, type BranchPipeline } from '../../shared/pipelines.ts';
import * as Rel from '../../shared/releases.ts';
import { api, setShortNames, shortRef, shortTime } from './lib/util.tsx';

const POLL_MS = 60 * 1000;
const RETRY_MS = [5000, 15000, 30000, 60000];

export type Card = any;
export type Mr = any;
export type DialogName = 'track' | 'list' | 'backlog' | 'mentions' | 'myboard' | 'cards' | null;
// A counter's cards: shown alone on the board, or listed in a dialog on a page without the board.
// from is the chart a picked bar belongs to, and group the cards that bar counts.
export type CardPick = { id: string; label: string; when: L.Condition[]; follow: boolean; from?: string; group?: L.CardGroup };

const saved = (key: string, fallback: string) => localStorage.getItem(key) ?? fallback;

export function slugFromHash(): string {
  const m = location.hash.match(/^#\/([a-z0-9-]*)/);
  return m ? m[1] : '';
}
export function goToPage(slug: string) {
  location.hash = slug ? `#/${slug}` : '#/';
}
export const currentPage = (): L.SitePage => L.pageAt(layoutNow(), S.slug);

export const S = {
  board: null as any,
  // The saved page, and while editing, the page as it is in the editor.
  layout: L.defaultLayout() as L.Layout,
  draft: null as L.Layout | null,
  // Which page is showing: the part of the address after #/ ('' is the home page).
  slug: slugFromHash(),
  // While editing, the id of the page in the editor.
  editPageId: 'home',
  editing: false,
  loading: false,
  failures: 0,
  lastSync: 0,
  live: false,
  loadError: '',
  // GitLab isn't answering: the board shown is the last good one. at = when this page heard, for the countdown.
  outage: null as null | { since: string; retryInSeconds: number; reason: string; at: number },
  focus: null as null | 'needs' | 'failed' | 'new',
  pick: null as CardPick | null,
  cardsDialog: null as CardPick | null,
  search: '',
  severity: saved('severity', 'all'),
  priority: saved('priority', 'all'),
  sort: saved('sort', 'activity'),
  showDone: saved('showDone', 'true') !== 'false',
  showHidden: false,
  laneFirst: null as string | null,
  laneTab: null as string | null,
  // Open unless you folded it: urgent work should be seen first, on phones too.
  urgentFolded: localStorage.getItem('urgentFolded') === 'true',
  drawer: { cardId: null as string | null, mrKey: null as string | null, issueKey: null as string | null, draft: null as string | null, mrTab: 'comments', issueTab: 'description' },
  unresolvedOnly: saved('unresolvedOnly', 'false') === 'true',
  hideBots: true,
  detailCache: new Map<string, any>(),
  issueCache: new Map<string, any>(),
  logCache: new Map<number, any>(),
  dialog: null as DialogName,
  listCol: 'review',
  mentions: { data: null as any, tab: 'pending', bots: false, error: '' },
  // The latest pipeline on each project's branch, for the sections that show them.
  pipelines: { items: null as null | BranchPipeline[], error: '' },
  // When each card entered each column, for the activity feed.
  history: null as null | { cards: Record<string, [string, string][]> },
  dragId: null as string | null,
  topOpen: false,
  filtersOpen: false,
};

// ---------- change and listen ----------

let version = 0;
const listeners = new Set<() => void>();
export function emit() {
  version++;
  for (const fn of listeners) fn();
}
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
export function useStore() {
  useSyncExternalStore(subscribe, () => version);
  return S;
}
export function set(patch: Partial<typeof S>) {
  Object.assign(S, patch);
  emit();
}

// ---------- popups and messages ----------

export type AskAction = { key: string; label: string; kind?: 'primary' | 'danger' };
export const popups = { asks: [] as { id: number; title: string; text: string; actions: AskAction[]; done: (v: string | null) => void }[], toast: null as null | { msg: string; err: boolean; id: number } };
let popupId = 0;

// The board's own popup, used instead of the browser's confirm and alert. Resolves with the chosen
// action's key, or null when closed with Escape.
export function ask({ title, text = '', actions = [{ key: 'ok', label: 'OK', kind: 'primary' }] }: { title: string; text?: string; actions?: AskAction[] }): Promise<string | null> {
  return new Promise((done) => {
    popups.asks.push({ id: ++popupId, title, text, actions, done });
    emit();
  });
}
export function closeAsk(id: number, value: string | null) {
  const a = popups.asks.find((x) => x.id === id);
  popups.asks = popups.asks.filter((x) => x.id !== id);
  emit();
  a?.done(value);
}
// A yes-or-no question; resolves true only for the yes button.
export const sure = async (title: string, text: string, yes: string, kind: 'primary' | 'danger' = 'primary') =>
  (await ask({ title, text, actions: [{ key: 'no', label: 'Cancel' }, { key: 'yes', label: yes, kind }] })) === 'yes';

let toastTimer: ReturnType<typeof setTimeout>;
export function toast(msg: string, err = false, ms = 2600) {
  popups.toast = { msg, err, id: ++popupId };
  emit();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { popups.toast = null; emit(); }, ms);
}

// ---------- the page and where cards go ----------

export const layoutNow = (): L.Layout => (S.editing && S.draft) || S.layout;

export type ColumnMeta = Record<string, { title: string; hint: string; color: string }>;
export function columnMeta(layout = layoutNow()): ColumnMeta {
  const meta: ColumnMeta = {};
  for (const c of L.columnsOf(layout)) {
    // A column made for one status keeps that status's own hint; others say what they show.
    const shows = c.statuses.length === 1 && !c.when.length ? L.META[c.statuses[0]].hint : c.statuses.length ? c.statuses.map((st) => L.META[st].title).join(' + ') : 'Any status';
    meta[c.id] = { title: c.title, color: c.color, hint: c.when.length ? `${shows}, only if ${c.when.map(L.describe).join(' and ')}` : shows };
  }
  const u = L.urgentOf(layout);
  meta.urgent = { title: u.title, color: u.color, hint: L.META.urgent.hint };
  meta.tray = { title: L.META.tray.title, color: '#94a3b8', hint: L.META.tray.hint };
  return meta;
}
// A board status in words, e.g. "Created MR". Columns can have other names.
export const statusName = (st: string) => (st === 'urgent' ? L.urgentOf(layoutNow()).title : L.META[st as L.Status]?.title || st);

export const liveMRs = (card: Card): Mr[] => card.mrs.filter((m: Mr) => m.state !== 'closed');
// Cards on the board, and the releases beside it (they open in the same panel).
const everything = (): Card[] => [...(S.board?.cards || []), ...(S.board?.releases || [])];
export const cardById = (id: string | null) => (id ? everything().find((c: Card) => c.id === id) : null);
export function findMr(key: string | null) { for (const c of everything()) for (const m of c.mrs) if (m.key === key) return m; return null; }
// A finished release has left the Releases section for the backlog.
export const releaseGone = (r: Card, layout = layoutNow()) => Rel.inBacklog(r, L.releaseDays(layout));
// What the backlog holds, the latest finished first: the Backlog button counts it and the dialog lists it.
const finishedAt = (c: Card): string => c.finishedAt || c.approvedAt || '';
export const backlogItems = (): Card[] => [...(S.board?.cards || []).filter((c: Card) => c.backlog), ...(S.board?.releases || []).filter((r: Card) => releaseGone(r))]
  .sort((a, b) => finishedAt(b).localeCompare(finishedAt(a)));
export function findIssue(key: string | null) { for (const c of S.board?.cards || []) for (const i of c.issues) if (i.key === key) return i; return null; }
// Where the board would put the card if it hadn't been moved by hand.
export const autoColumn = (card: Card) => L.place({ ...card, manual: false }, layoutNow()).column;

const prioNum = (c: Card) => (c.priority ? Number(c.priority.slice(1)) : 9);
const SORTS: Record<string, (a: Card, b: Card) => number> = {
  activity: (a, b) => (b.attention - a.attention) || b.updatedAt.localeCompare(a.updatedAt),
  severity: (a, b) => ((b.severityLevel || 0) - (a.severityLevel || 0)) || prioNum(a) - prioNum(b) || b.updatedAt.localeCompare(a.updatedAt),
  priority: (a, b) => prioNum(a) - prioNum(b) || ((b.severityLevel || 0) - (a.severityLevel || 0)) || b.updatedAt.localeCompare(a.updatedAt),
  updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
};

// Something on the page narrows the board down to some of its cards.
export const isNarrowed = () => !!(S.search.trim() || S.severity !== 'all' || S.priority !== 'all' || S.focus || S.pick);

function matchesFilters(card: Card, exceptPick?: string) {
  if (card.backlog) return false;
  const sev = S.severity;
  if (sev === 'none' && card.severityLevel) return false;
  if (sev !== 'all' && sev !== 'none' && (card.severityLevel || 0) < Number(sev)) return false;
  if (!L.hasPriority(card, S.priority)) return false;
  if (!S.showDone && card.done) return false;
  if (!S.showHidden && (card.hidden || card.view?.hidden)) return false;
  if (S.focus === 'needs' && !liveMRs(card).some((m) => m.needsYou)) return false;
  if (S.focus === 'failed' && !liveMRs(card).some((m) => m.pipeline?.status === 'failed')) return false;
  if (S.focus === 'new' && !liveMRs(card).some((m) => m.newComments > 0)) return false;
  if (S.pick && !(exceptPick && S.pick.from === exceptPick)) {
    if (!L.pickCards([card], layoutNow(), { when: S.pick.when, sort: 'board' }).length) return false;
    if (S.pick.group && !L.inGroup(card, layoutNow(), S.pick.group)) return false;
  }
  return matchesText(card, S.search);
}
// Every word of the search is in the card's title, refs, labels, MR titles, branches or reviewers (or extra).
export function matchesText(card: Card, query: string, extra: string[] = []) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [card.title, ...extra, ...card.issues.flatMap((i: any) => [i.ref, shortRef(i.ref), `#${i.iid}`, i.title, ...i.labels]),
    ...card.mrs.flatMap((m: Mr) => [m.ref, shortRef(m.ref), `!${m.iid}`, m.title, m.sourceBranch, ...m.reviewers])].join(' ').toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

// The cards of each column after filters and sorting, worked out once per change.
let viewKey = -1;
let viewCache: { byCol: Record<string, Card[]>; ids: string[] } = { byCol: {}, ids: [] };
export function boardView() {
  if (viewKey === version) return viewCache;
  const layout = layoutNow();
  const ids = L.columnsOf(layout).map((c) => c.id);
  const byCol: Record<string, Card[]> = Object.fromEntries([...ids, 'urgent', 'tray'].map((c) => [c, []]));
  for (const c of S.board?.cards || []) c.view = L.place(c, layout);
  for (const c of [...(S.board?.cards || [])].sort(SORTS[S.sort] || SORTS.activity)) if (matchesFilters(c)) byCol[c.view.column]?.push(c);
  viewKey = version;
  viewCache = { byCol, ids };
  return viewCache;
}
// The cards a data section shows. Following the search and filters, they also come in the board's order;
// otherwise every card that isn't finished long ago or hidden, needing attention first. exceptPick: a chart still
// counts every bar while one of its own is picked.
export function sectionCards({ when, sort, follow, group, exceptPick }: { when: L.Condition[]; sort: string; follow: boolean; group?: L.CardGroup; exceptPick?: string }): Card[] {
  boardView();
  const cards = S.board?.cards || [];
  const base = follow ? [...cards].sort(SORTS[S.sort] || SORTS.activity).filter((c) => matchesFilters(c, exceptPick)) : [...cards].sort(SORTS.activity).filter((c) => !c.backlog && !c.hidden && !c.view?.hidden);
  return L.pickCards(group ? base.filter((c) => L.inGroup(c, layoutNow(), group)) : base, layoutNow(), { when, sort });
}
// Clicking a counter or a chart's bar: on a page with the board, show only its cards there (click again for all); elsewhere, list them.
export function pickCards(pick: CardPick) {
  if (!L.showsBoard(currentPage().page)) return set({ cardsDialog: pick, dialog: 'cards', topOpen: false });
  set({ pick: S.pick?.id === pick.id ? null : pick, focus: null });
}
// The columns a card can be in, in board order. "Not in a column" only counts while a card is in it.
export const shownColumns = () => [...L.columnsOf(layoutNow()).map((c) => c.id), 'urgent', ...((S.board?.cards || []).some((c: Card) => c.view?.column === 'tray') ? ['tray'] : [])];

// Rows for the review list: one per live MR, or one for a card with none.
export function listRows(col: string) {
  boardView();
  const rows: { card: Card; mr: Mr | null }[] = [];
  for (const card of S.board?.cards || []) {
    if (card.view?.column !== col || card.backlog || ((card.hidden || card.view?.hidden) && !S.showHidden)) continue;
    const mrs = liveMRs(card);
    if (!mrs.length) rows.push({ card, mr: null });
    for (const mr of mrs) rows.push({ card, mr });
  }
  return rows;
}

// ---------- loading ----------

// An unchanged page stays the same object, so a sync doesn't rebuild the parts on it.
const keepLayout = (next: L.Layout) => { if (JSON.stringify(next) !== JSON.stringify(S.layout)) S.layout = next; };

let retryTimer: ReturnType<typeof setTimeout>;
// manual = the person pressed Sync. Background polls stay quiet.
export async function load(force = false, manual = force) {
  if (S.loading) return;
  set({ loading: true });
  clearTimeout(retryTimer);
  try {
    const board = await api('/api/board' + (force ? '?refresh=1' : ''));
    setShortNames(board.ui?.shortNames);
    S.board = board;
    // While the editor is open its unsaved page stays on screen.
    if (!S.editing) {
      // A page that can't be drawn must never stop the board from loading.
      try { keepLayout(L.sanitize(board.layout)); } catch (e) {
        console.error(e);
        S.layout = L.defaultLayout();
        toast("Your saved board couldn't be shown, so the default board is showing. Edit board and Save to fix it.", true);
      }
    }
    // Not from the sections that show them: the editor remakes those on every change, which would ask again each time.
    loadPipelines(manual);
    loadHistory();
    S.lastSync = Date.now();
    S.failures = 0;
    S.loadError = '';
    S.outage = board.outage ? { ...board.outage, at: Date.now() } : null;
    if (manual && board.outage) toast(`GitLab isn't answering, so this is the board from ${shortTime(board.generatedAt)}.`, true);
    if (S.drawer.cardId && !cardById(S.drawer.cardId)) closeDrawer();
  } catch (e: any) {
    // Usually a moment when the service restarts or the network drops: retry on a backoff instead of waiting for the next poll.
    S.failures++;
    const wait = RETRY_MS[Math.min(S.failures - 1, RETRY_MS.length - 1)];
    retryTimer = setTimeout(() => load(false, false), wait);
    if (manual || S.failures === 3) toast(`Sync failed (${e.message}). Retrying automatically.`, true);
    S.loadError = `Can't reach the board server yet (${e.message}). Retrying in ${Math.round(wait / 1000)}s…`;
  } finally {
    S.loading = false;
    emit();
  }
}

export function syncNow() {
  S.failures = 0;
  S.detailCache.clear();
  S.issueCache.clear();
  S.logCache.clear();
  load(true, true);
  loadMentions(true);
  setTimeout(() => window.dispatchEvent(new Event('board:notifications')), 2500);
}

export async function loadMentions(force = false) {
  try {
    S.mentions.data = await api('/api/mentions' + (force ? '?refresh=1' : ''));
    S.mentions.error = '';
  } catch (e: any) {
    S.mentions.error = e.message;
  }
  emit();
}

// Asked for only when the saved page has a section that shows them; the server keeps its answers for two minutes.
export async function loadPipelines(force = false) {
  if (!hasPipelines(S.layout)) return;
  try {
    S.pipelines = { items: (await api('/api/project-pipelines' + (force ? '?refresh=1' : ''))).items, error: '' };
  } catch (e: any) {
    S.pipelines = { ...S.pipelines, error: e.message };
  }
  emit();
}

// Read when the page, or the page being edited, has an activity feed.
export async function loadHistory() {
  let shown = S.editing;
  L.walkSite(S.layout, (n) => { if (n.type === 'Activity') shown = true; });
  if (!shown) return;
  try { S.history = await api('/api/history'); } catch { return; }
  emit();
}

// Polls stop while the server is unreachable (the retry above takes over) and while the tab is hidden.
export function startPolling() {
  setInterval(() => { if (!S.failures && !document.hidden) { load(false, false); loadMentions(false); } }, POLL_MS);
  setInterval(emit, 30 * 1000); // "Synced 2m ago" and other times move on
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.lastSync > 60 * 1000) load(false, false); });
  // Live updates: the server pushes "update" as soon as its GitLab check sees a change. EventSource reconnects by itself.
  const es = new EventSource('/api/events');
  es.addEventListener('hello', () => set({ live: true }));
  es.addEventListener('update', () => {
    S.live = true;
    S.failures = 0;
    // Open MR and work item panes fetch fresh details next time they draw.
    S.detailCache.clear();
    S.issueCache.clear();
    S.logCache.clear();
    load(false, false);
    loadMentions(false);
    window.dispatchEvent(new Event('board:notifications'));
  });
  es.addEventListener('outage', (e) => {
    const o = JSON.parse((e as MessageEvent).data);
    set({ outage: o ? { ...o, at: Date.now() } : null });
    // GitLab is back: fetch the fresh board.
    if (!o) load(false, false);
  });
  es.onerror = () => set({ live: false });
  window.addEventListener('board:sync', () => syncNow());
  load(false);
  loadMentions(false);
}

// ---------- cards ----------

export async function moveCard(cardId: string, column: string) {
  const card = cardById(cardId);
  if (!card || card.view?.column === column) return;
  const prev = { column: card.column, manual: card.manual };
  const reset = column === autoColumn(card);
  const meta = columnMeta();
  if (column === 'tray' && !reset) return toast('"Not in a column" only holds cards no column shows. Edit board to give them a column.', true);
  card.column = column;
  card.manual = !reset;
  emit();
  try {
    await api('/api/move', { cardId, column: reset ? null : column, auto: card.auto });
    loadHistory();
    toast(reset ? `Back to automatic: ${meta[column]?.title}` : `Moved to ${meta[column]?.title}`);
  } catch (e: any) {
    Object.assign(card, prev);
    emit();
    toast(`Move failed: ${e.message}`, true);
  }
}

export function openDrawer(cardId: string, mrKey?: string | null, issueKey?: string | null) {
  const card = cardById(cardId);
  if (!card) return;
  const live = liveMRs(card);
  let mr = issueKey ? null : mrKey || (live.find((m) => m.needsYou) || live.find((m) => m.newComments) || live[0])?.key || null;
  // No live MR yet: show the work item itself (description, comments, screenshots).
  const issue = issueKey || (mr ? null : card.issues[0]?.key || null);
  if (!mr && !issue) mr = card.mrs[0]?.key || null;
  S.drawer = { ...S.drawer, cardId, mrKey: mr, issueKey: issue, draft: null };
  S.dialog = null;
  emit();
}
export function closeDrawer() {
  S.drawer = { ...S.drawer, cardId: null, mrKey: null, issueKey: null, draft: null };
  emit();
}

// ---------- saving the page ----------

export async function saveLayout(layout: L.Layout) {
  const saved = await api('/api/layout', { layout });
  S.layout = L.sanitize(saved.layout);
  emit();
  loadPipelines();
  loadHistory();
  // What the board tracks changed, so fetch the cards again.
  if (saved.refetch) load(true, false);
}

// A section's own text, like a note, saves without leaving the page.
export async function saveNodeProps(id: string, props: Record<string, unknown>) {
  const layout: L.Layout = JSON.parse(JSON.stringify(S.layout));
  let found = false;
  L.walkSite(layout, (n) => { if (n.props.id === id) { Object.assign(n.props, props); found = true; } });
  if (!found) return;
  const saved = await api('/api/layout', { layout });
  if (!S.editing) S.layout = L.sanitize(saved.layout);
}

// The editor (editor/Editor.tsx) works on a copy of the page; Save or Don't save ends it.
export function startEditing() {
  S.draft = JSON.parse(JSON.stringify(S.layout));
  set({ editing: true, dialog: null, topOpen: false });
  loadHistory();
  closeDrawer();
}
export function stopEditing() {
  set({ editing: false, draft: null });
}

export function openDialog(name: DialogName) {
  set({ dialog: name, topOpen: false });
  if (name === 'mentions') loadMentions(false).then(() => {
    // Opening the list counts as seeing them: the badge clears, the rows keep their "new" tag until the dialog closes.
    if (S.mentions.data?.unseenCount) api('/api/mentions/seen', {}).then(() => { S.mentions.data.unseenCount = 0; emit(); }).catch(() => {});
  });
}
export function closeDialog() {
  if (S.dialog === 'mentions' && S.mentions.data) S.mentions.data.items.forEach((m: any) => { m.unseen = false; });
  set({ dialog: null });
}

export function remember(key: 'severity' | 'priority' | 'sort', value: string) {
  localStorage.setItem(key, value);
  set({ [key]: value } as Partial<typeof S>);
}
