// A person's board: one tree of components (the Puck page format) that holds everything on the page, from
// the header buttons to the board's columns. The server checks every saved tree with sanitize(); the page
// draws it, and place() puts each card in a column.

// ---------- statuses, columns and rules ----------

export const STATUSES = ['notStarted', 'inProgress', 'created', 'review', 'approved', 'urgent'] as const;
export type Status = (typeof STATUSES)[number];
export const BUILT_IN = STATUSES.slice(0, 5) as Status[];
export const META: Record<Status | 'tray', { title: string; hint: string }> = {
  notStarted: { title: "Haven't started", hint: 'No branch and no MR yet' },
  inProgress: { title: 'In progress', hint: 'Branch exists, no MR yet' },
  created: { title: 'Created MR', hint: 'MR open, not picked up for review' },
  review: { title: 'Review', hint: 'With the reviewer, not cleared to merge' },
  approved: { title: 'Approved', hint: 'Cleared to merge, or merged' },
  urgent: { title: 'Urgent', hint: 'Severity 4–5, or cleared to merge and then called back with a problem' },
  tray: { title: 'Not in a column', hint: 'No column shows these. Edit the board to give them one.' },
};
export const DEFAULT_COLORS: Record<Status, string> = { notStarted: '#8892a6', inProgress: '#f5b454', created: '#60a5fa', review: '#b18cff', approved: '#34d399', urgent: '#f87171' };
export const DEFAULT_ACCENT = '#7c8cff';
export const CUSTOM_COLOR = '#94a3b8';
const HIGHLIGHT_COLOR = '#f5b454';

export const FIELDS = {
  label: ['is', 'contains'], project: ['is', 'contains'], title: ['contains'], severity: ['atLeast'], priority: ['is'], you: ['is'], pipeline: ['is'], status: ['is'],
  milestone: ['is', 'contains'], due: ['within'], mr: ['is'], quiet: ['atLeast'], column: ['is'],
} as const;
export type Field = keyof typeof FIELDS;
export const VALUES: Partial<Record<Field, readonly string[]>> = {
  severity: ['1', '2', '3', '4', '5'],
  you: ['assigned', 'wrote', 'reviewing', 'approved', 'notApproved'],
  pipeline: ['failed', 'running', 'success'],
  status: STATUSES,
  due: ['overdue', '1', '7', '14', '30'],
  mr: ['has', 'none'],
  quiet: ['3', '7', '14', '30'],
};
// Where a card is shown depends on the board's columns, so only sections can ask for it.
export const SECTION_ONLY: readonly Field[] = ['column'];
export const FIELD_NAMES: Partial<Record<Field, string>> = { mr: 'MR', quiet: 'Not updated for', due: 'Due date', column: 'In column' };
export const VALUE_NAMES: Record<string, Record<string, string>> = {
  you: { assigned: 'assigned to you', wrote: 'written by you', reviewing: 'you review it', approved: 'you approved it', notApproved: "you haven't approved it" },
  pipeline: { failed: 'failed', running: 'running', success: 'passed' },
  due: { overdue: 'overdue', 1: 'due by tomorrow, or overdue', 7: 'due within 7 days, or overdue', 14: 'due within 14 days, or overdue', 30: 'due within 30 days, or overdue' },
  mr: { has: 'has an MR', none: 'has no MR' },
  quiet: { 3: '3 days', 7: '7 days', 14: '14 days', 30: '30 days' },
};
export type Condition = { field: Field; op: string; value: string };
export type Rule = Condition & { action: 'highlight' | 'hide'; color?: string };
export type ColumnProps = { id: string; title: string; color: string; statuses: Status[]; when: Condition[] };

// A condition in words, e.g. "label is Type::Bug" or "you review it".
export function describe(c: Condition): string {
  if (c.field === 'you') return VALUE_NAMES.you[c.value];
  if (c.field === 'status') return `status is ${META[c.value as Status].title}`;
  if (c.field === 'pipeline') return `pipeline ${VALUE_NAMES.pipeline[c.value]}`;
  if (c.field === 'due' || c.field === 'mr') return VALUE_NAMES[c.field][c.value];
  if (c.field === 'quiet') return `not updated for ${c.value} days`;
  if (c.field === 'column') return `in column ${c.value}`;
  return `${c.field} ${c.op === 'atLeast' ? 'is at least' : c.op} ${c.value}`;
}

export const SOURCES = ['assigned', 'createdIssues', 'assignedMRs', 'wroteMRs', 'reviewing'] as const;
export type LabelSource = { label: string; scope: 'anywhere' | 'project' | 'group'; path: string; kind: 'issues' | 'mrs' | 'both' };
export type Sources = Record<(typeof SOURCES)[number], boolean> & { labels: LabelSource[] };
const SOURCE_DEFAULTS = { assigned: true, createdIssues: true, assignedMRs: true, wroteMRs: true, reviewing: false };
export const CARD_PARTS = ['project', 'priority', 'mrs', 'lastComment', 'reason', 'time'] as const;
export type CardParts = Record<(typeof CARD_PARTS)[number], boolean>;

// ---------- small checks ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const color = <F>(v: unknown, fallback: F): string | F => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback);
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const int = (v: unknown, min: number, max: number, fallback: number): number => (Number.isInteger(v) ? Math.min(max, Math.max(min, v as number)) : fallback);
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

function condition(c: unknown, sections = false): Condition | null {
  if (!isObj(c) || typeof c.field !== 'string' || !Object.hasOwn(FIELDS, c.field)) return null;
  const field = c.field as Field;
  if (!sections && SECTION_ONLY.includes(field)) return null;
  if (!(FIELDS[field] as readonly string[]).includes(c.op as string)) return null;
  const value = text(c.value, 80);
  const allowed = VALUES[field];
  if (!value || (allowed && !allowed.includes(value))) return null;
  if (field === 'column' && !/^[A-Za-z][\w-]{0,79}$/.test(value)) return null;
  return { field, op: c.op as string, value };
}
const conditions = (list: unknown): Condition[] => (Array.isArray(list) ? list.slice(0, 8).map((c) => condition(c)).filter((c): c is Condition => !!c) : []);

function rules(list: unknown): Rule[] {
  const out: Rule[] = [];
  for (const r of Array.isArray(list) ? list.slice(0, 30) : []) {
    const c = condition(r);
    if (!c || !isObj(r) || (r.action !== 'highlight' && r.action !== 'hide')) continue;
    out.push(r.action === 'highlight' ? { ...c, action: 'highlight', color: color(r.color, HIGHLIGHT_COLOR) } : { ...c, action: 'hide' });
  }
  return out;
}

function sources(input: unknown): Sources {
  const so = isObj(input) ? input : {};
  const out = { labels: [] as LabelSource[] } as Sources;
  for (const k of SOURCES) out[k] = typeof so[k] === 'boolean' ? (so[k] as boolean) : SOURCE_DEFAULTS[k];
  for (const l of Array.isArray(so.labels) ? so.labels.slice(0, 5) : []) {
    if (!isObj(l)) continue;
    const label = text(l.label, 100);
    const scope = pick(l.scope, ['anywhere', 'project', 'group'] as const, 'anywhere');
    const path = scope === 'anywhere' ? '' : text(l.path, 200);
    if (!label || /[\u0000-\u001f]/.test(label) || (scope !== 'anywhere' && !/^[\w.-]+(\/[\w.-]+)*$/.test(path)) || /(^|\/)\.\.?(\/|$)/.test(path)) continue;
    out.labels.push({ label, scope, path, kind: pick(l.kind, ['issues', 'mrs', 'both'] as const, 'both') });
  }
  return out;
}

function cardParts(input: unknown): CardParts {
  const out = {} as CardParts;
  for (const k of CARD_PARTS) out[k] = !(isObj(input) && input[k] === false);
  return out;
}

function links(input: unknown): { title: string; url: string }[] {
  const out = [];
  for (const l of Array.isArray(input) ? input.slice(0, 30) : []) {
    const url = isObj(l) && typeof l.url === 'string' ? l.url.trim() : '';
    if (url.length > 500 || !/^https?:\/\/[^\s/]+\S*$/i.test(url)) continue;
    out.push({ title: text((l as Obj).title, 60) || new URL(url).host, url });
  }
  return out;
}

// Pinned work items and MRs, as group/project#12 or group/project!34.
export const MAX_PINS = 5;
const PIN = /^\w[\w.-]*(\/\w[\w.-]*)+[#!]\d{1,10}$/;
const pins = (input: unknown): string[] => [...new Set(Array.isArray(input) ? input : [])].filter((v): v is string => typeof v === 'string' && v.length <= 300 && PIN.test(v)).slice(0, MAX_PINS);

// Projects whose pipelines are shown, each with a branch, or '' for the project's own default branch.
export const MAX_PROJECTS = 8;
export type ProjectBranch = { path: string; branch: string };
const PROJECT = /^\w[\w.-]*(\/\w[\w.-]*)+$/;
const BRANCH = /^\w(?!.*\.\.)[\w./+#@-]{0,199}$/;
function projects(input: unknown): ProjectBranch[] {
  const out = new Map<string, ProjectBranch>();
  for (const p of Array.isArray(input) ? input.slice(0, 30) : []) {
    if (!isObj(p)) continue;
    const path = text(p.path, 200);
    const branch = text(p.branch, 200);
    if (PROJECT.test(path) && (!branch || BRANCH.test(branch))) out.set(`${path}@${branch}`, { path, branch });
  }
  return [...out.values()].slice(0, MAX_PROJECTS);
}

// ---------- the page design (the root of the tree) ----------

export const LOOK = {
  theme: ['dark', 'black', 'slate', 'navy', 'forest', 'plum', 'coffee', 'contrast', 'light', 'sand', 'mint', 'rose'],
  density: ['normal', 'compact', 'roomy'],
  font: ['system', 'rounded', 'serif', 'mono'],
  textSize: ['normal', 'smaller', 'small', 'large', 'larger', 'largest'],
  corners: ['normal', 'square', 'round'],
  background: ['plain', 'glow', 'dots', 'grid', 'stripes'],
  width: ['full', 'wide', 'narrow'],
  gap: ['normal', 'tight', 'loose'],
} as const;
export type Look = { [K in keyof typeof LOOK]: (typeof LOOK)[K][number] } & { accent: string; backgroundColor: string | null; timeZone: string };
// The colors of each theme are in public/styles.css. Light ones also use the light theme's darker chips and charts.
export const isLight = (theme: string): boolean => ['light', 'sand', 'mint', 'rose'].includes(theme);
export const TEXT_SIZES: { value: Look['textSize']; percent: number }[] = [
  { value: 'smaller', percent: 80 }, { value: 'small', percent: 90 }, { value: 'normal', percent: 100 },
  { value: 'large', percent: 112 }, { value: 'larger', percent: 125 }, { value: 'largest', percent: 140 },
];
function look(input: unknown): Look {
  const l = isObj(input) ? input : {};
  const out = {} as Obj;
  for (const [k, list] of Object.entries(LOOK)) out[k] = pick(l[k], list, list[0]);
  out.accent = color(l.accent, DEFAULT_ACCENT);
  out.backgroundColor = color(l.backgroundColor, null);
  out.timeZone = zone(l.timeZone);
  return out as Look;
}

// ---------- days in the board's time zone ----------

const DAY_MS = 864e5;
// An IANA name such as Asia/Kuala_Lumpur that this runtime knows, else '' (meaning UTC).
function zone(v: unknown): string {
  if (typeof v !== 'string' || v.length > 64 || !/^[A-Za-z][\w+\-/]*$/.test(v)) return '';
  try { new Intl.DateTimeFormat('en', { timeZone: v }); return v; } catch { return ''; }
}
const dayFormats = new Map<string, Intl.DateTimeFormat>();
// The date at that moment in the time zone, as YYYY-MM-DD.
export function dayIn(ms: number, timeZone: string): string {
  const tz = timeZone || 'UTC';
  let f = dayFormats.get(tz);
  if (!f) dayFormats.set(tz, f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }));
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const timeZoneOf = (layout: Layout | null | undefined): string => layout?.page.root.props.timeZone || 'UTC';
// What rules need to know besides the card: the time, today's date, and for sections the card's column.
export type MatchContext = { now: number; today: string; column?: string };
export const contextFor = (layout: Layout | null | undefined, now = Date.now()): MatchContext => ({ now, today: dayIn(now, timeZoneOf(layout)) });

// ---------- every part's own style ----------

export const STYLE = {
  border: ['none', 'strong'],
  corners: ['square', 'round'],
  padding: ['none', 'tight', 'normal', 'roomy'],
  shadow: ['none', 'soft', 'strong'],
  title: ['hidden'],
  titleSize: ['small', 'large'],
  textSize: ['smaller', 'small', 'large', 'larger', 'largest'],
  align: ['center', 'right'],
  width: ['fill', 'quarter', 'third', 'half', 'twoThirds', 'threeQuarters', 'full'],
  height: ['short', 'medium', 'tall', 'screen'],
  show: ['wide', 'phone'],
} as const;
export const STYLE_COLORS = ['background', 'text', 'accent'] as const;
// Sizes set by dragging a part's edges in the editor: twelfths of the row it sits in, and pixels.
export const STYLE_NUMBERS = { cols: [1, 12], heightPx: [40, 2000] } as const;
export type Style = Partial<{ -readonly [K in keyof typeof STYLE]: (typeof STYLE)[K][number] } & Record<(typeof STYLE_COLORS)[number], string> & Record<keyof typeof STYLE_NUMBERS, number>>;
function style(input: unknown): Style {
  const src = isObj(input) ? input : {};
  const out: Obj = {};
  for (const k of STYLE_COLORS) {
    if (k === 'background' && src[k] === 'none') out[k] = 'none';
    else if (color(src[k], null)) out[k] = color(src[k], null);
  }
  for (const [k, list] of Object.entries(STYLE)) if ((list as readonly unknown[]).includes(src[k])) out[k] = src[k];
  for (const [k, [min, max]] of Object.entries(STYLE_NUMBERS)) if (Number.isInteger(src[k])) out[k] = int(src[k], min, max, min);
  if (out.cols) delete out.width;
  if (out.heightPx) delete out.height;
  return out as Style;
}

// ---------- components ----------

// What each component's props may hold. "slot" props hold child components (allow lists what may go in).
type PropSpec =
  | { kind: 'text'; max: number; fallback?: string }
  | { kind: 'longText'; max: number }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'bool'; fallback: boolean }
  | { kind: 'int'; min: number; max: number; fallback: number }
  | { kind: 'color'; fallback: string }
  | { kind: 'columnRef' }
  | { kind: 'pageRef' }
  | { kind: 'statuses' }
  | { kind: 'conditions' }
  | { kind: 'filter' }
  | { kind: 'picks'; values: readonly string[]; fallback: readonly string[]; ifNone: string }
  | { kind: 'rules' }
  | { kind: 'sources' }
  | { kind: 'cardParts' }
  | { kind: 'links' }
  | { kind: 'pins' }
  | { kind: 'projects' }
  | { kind: 'url' }
  | { kind: 'image' }
  | { kind: 'slot'; allow?: readonly string[] };

export type Kind = 'layout' | 'basic' | 'top' | 'filter' | 'board' | 'data' | 'info';
// max counts per page; site: the limit is for the whole site instead (one board decides where every card goes).
export type ComponentSpec = { name: string; about: string; kind: Kind; props: Record<string, PropSpec>; max?: number; site?: boolean };

const label = (fallback: string): PropSpec => ({ kind: 'text', max: 30, fallback });
const button = (name: string, about: string, text: string): ComponentSpec => ({ name, about, kind: 'top', props: { label: label(text), showLabel: { kind: 'bool', fallback: true } } });
const sectionTitle: PropSpec = { kind: 'text', max: 40 };

// Icons a part can show; web/src/lib/util.tsx ICONS draws them.
export const ICON_NAMES = ['star', 'check', 'flag', 'bell', 'at', 'box', 'list', 'plus', 'sync', 'search', 'user', 'chat', 'pin', 'external', 'clock', 'calendar', 'info', 'warning', 'code', 'link', 'home', 'chart', 'folder', 'bug', 'rocket', 'heart', 'bolt'] as const;
// Pictures are stored inside the page, so they stay small: the whole page must fit in one save.
export const IMAGE_LINK_MAX = 1000;
// https only, with no spaces, quotes or angle brackets.
export const isImageLink = (v: unknown): boolean => typeof v === 'string' && v.trim().length <= IMAGE_LINK_MAX && /^https:\/\/[^\s/"'<>]+[^\s"'<>]*$/i.test(v.trim());
export const IMAGE_MAX = 40_000;
export const IMAGE_BUDGET = 48_000;
// What a button can do: open a web link, or one of the board's own panels.
export const BUTTON_ACTIONS = ['link', 'page', 'notifications', 'mentions', 'backlog', 'reviewList', 'track', 'myBoard', 'sync'] as const;
const slot: PropSpec = { kind: 'slot' };
// How a card list shows its cards, the orders it can sort by, and what a table can show about each card.
export const LIST_LOOKS = ['rows', 'cards', 'table'] as const;
export const CARD_SORTS = ['board', 'due', 'updated', 'severity'] as const;
export const COUNT_KINDS = ['cards', 'mrs', 'issues'] as const;
export const CHART_LOOKS = ['bar', 'donut'] as const;
export const ACTIVITY_KINDS = ['comments', 'reviews', 'pipelines', 'changes', 'moves', 'finished'] as const;
export const CHART_GROUPS = ['column', 'project', 'severity', 'milestone', 'label'] as const;
export const WAIT_MODES = ['others', 'me'] as const;
export const TIMELINE_RANGES = ['14', '7', '30'] as const;
export const CARD_FIELDS = ['ref', 'title', 'column', 'project', 'due', 'milestone', 'severity', 'priority', 'mrs', 'reviewers', 'updated'] as const;
const tabLabel = (n: number): PropSpec => ({ kind: 'text', max: 30, fallback: `Tab ${n}` });
const block = (name: string, about: string, props: Record<string, PropSpec>): ComponentSpec => ({ name, about, kind: 'basic', props });

export const COMPONENTS: Record<string, ComponentSpec> = {
  Group: {
    name: 'Group', about: 'Holds other parts side by side, stacked, or in a grid.', kind: 'layout',
    props: {
      direction: { kind: 'enum', values: ['column', 'row', 'grid'] },
      columns: { kind: 'int', min: 1, max: 6, fallback: 2 },
      gap: { kind: 'enum', values: ['normal', 'none', 'tight', 'loose'] },
      align: { kind: 'enum', values: ['stretch', 'start', 'center', 'end'] },
      justify: { kind: 'enum', values: ['start', 'center', 'end', 'between'] },
      wrap: { kind: 'bool', fallback: false },
      items: { kind: 'slot' },
    },
  },
  Split: {
    name: 'Split', about: 'Two sides with a line between them. Drag the line in the editor to move it.', kind: 'layout',
    props: {
      at: { kind: 'int', min: 15, max: 85, fallback: 70 },
      line: { kind: 'bool', fallback: true },
      gap: { kind: 'enum', values: ['normal', 'none', 'tight', 'loose'] },
      scroll: { kind: 'enum', values: ['page', 'each'] },
      phoneFirst: { kind: 'enum', values: ['left', 'right'] },
      left: slot, right: slot,
    },
  },
  PageMenu: {
    name: 'Page menu', about: 'Links to every page of your board, with the page you are on marked. As a sidebar or as tabs.', kind: 'layout',
    props: { title: { kind: 'text', max: 40 }, look: { kind: 'enum', values: ['sidebar', 'tabs'] }, icons: { kind: 'bool', fallback: true } },
  },
  Box: block('Box', 'A card or panel that holds other parts, with an optional title.', { title: sectionTitle, items: slot }),
  Columns: block('Columns', 'Two to four columns side by side, each holding its own parts.', {
    count: { kind: 'enum', values: ['2', '3', '4'] }, widths: { kind: 'enum', values: ['equal', 'wideLeft', 'wideRight'] }, c1: slot, c2: slot, c3: slot, c4: slot,
  }),
  Tabs: block('Tabs', 'Two to four tabs; each shows its own parts.', {
    count: { kind: 'enum', values: ['2', '3', '4'] }, tab1: tabLabel(1), tab2: tabLabel(2), tab3: tabLabel(3), tab4: tabLabel(4), c1: slot, c2: slot, c3: slot, c4: slot,
  }),
  Fold: block('Fold', 'A titled area that opens and closes. Stack a few for an accordion.', { title: { kind: 'text', max: 60, fallback: 'More' }, open: { kind: 'bool', fallback: false }, items: slot }),
  Image: block('Image', 'A small picture you upload (PNG, JPEG, WebP or GIF).', {
    src: { kind: 'image' }, alt: { kind: 'text', max: 120 }, caption: { kind: 'text', max: 120 }, fit: { kind: 'enum', values: ['contain', 'cover'] },
  }),
  Icon: block('Icon', 'An icon, with an optional label.', { icon: { kind: 'enum', values: ICON_NAMES }, label: { kind: 'text', max: 40 }, size: { kind: 'enum', values: ['medium', 'small', 'large'] }, color: { kind: 'color', fallback: DEFAULT_ACCENT } }),
  LinkButton: block('Button', 'Opens a web link, another page of your board, or one of the board\'s panels.', {
    label: { kind: 'text', max: 40, fallback: 'Open' }, action: { kind: 'enum', values: BUTTON_ACTIONS }, url: { kind: 'url' }, page: { kind: 'pageRef' },
    look: { kind: 'enum', values: ['primary', 'plain', 'ghost'] }, icon: { kind: 'enum', values: ['none', ...ICON_NAMES] },
  }),
  Badge: block('Badge', 'A small coloured tag.', { text: { kind: 'text', max: 30, fallback: 'New' }, color: { kind: 'color', fallback: DEFAULT_ACCENT } }),
  Callout: block('Callout', 'A highlighted note: info, success, warning or danger.', { tone: { kind: 'enum', values: ['info', 'success', 'warning', 'danger'] }, title: { kind: 'text', max: 60 }, text: { kind: 'longText', max: 2000 } }),
  Quote: block('Quote', 'A quotation, and who said it.', { text: { kind: 'longText', max: 1000 }, by: { kind: 'text', max: 60 } }),
  Code: block('Code', 'Code or commands, with a copy button.', { label: { kind: 'text', max: 40 }, text: { kind: 'longText', max: 5000 } }),
  List: block('List', 'Bullets, numbers, or a checklist you can tick.', { title: sectionTitle, listStyle: { kind: 'enum', values: ['bullets', 'numbers', 'checklist'] }, items: { kind: 'longText', max: 3000 } }),
  Table: block('Table', 'A table: one row per line, cells split by |.', { title: sectionTitle, header: { kind: 'bool', fallback: true }, text: { kind: 'longText', max: 5000 } }),
  Markdown: block('Markdown', 'Formatted text: headings, bold, lists, links and code.', { title: sectionTitle, text: { kind: 'longText', max: 5000 } }),
  Progress: block('Progress bar', 'How far along something is.', {
    label: { kind: 'text', max: 60, fallback: 'Progress' }, value: { kind: 'int', min: 0, max: 1_000_000, fallback: 3 }, max: { kind: 'int', min: 1, max: 1_000_000, fallback: 10 }, color: { kind: 'color', fallback: DEFAULT_ACCENT },
  }),
  Header: { name: 'Top bar', about: 'The bar at the top of the page.', kind: 'layout', props: { sticky: { kind: 'bool', fallback: true }, items: { kind: 'slot' } } },
  FilterBar: { name: 'Filter bar', about: 'A bar for search and filters.', kind: 'layout', props: { items: { kind: 'slot' } } },
  Brand: { name: 'Board name', about: 'The logo and the name of your board.', kind: 'top', props: { name: { kind: 'text', max: 40, fallback: 'Sprint Board' }, logo: { kind: 'bool', fallback: true } } },
  Stats: {
    name: 'Counters bar', about: 'Small counters you can click to filter the board.', kind: 'top',
    props: { needs: { kind: 'bool', fallback: true }, comments: { kind: 'bool', fallback: true }, pipelines: { kind: 'bool', fallback: true }, openMRs: { kind: 'bool', fallback: true } },
  },
  NotificationsButton: button('Notifications button', 'Opens your GitLab notifications.', 'Notifications'),
  MentionsButton: button('Mentions button', 'Opens where people mentioned you.', 'Mentions'),
  BacklogButton: button('Backlog button', 'Opens cards that went quiet.', 'Backlog'),
  ReviewListButton: button('Review list button', 'Opens the review list.', 'Review list'),
  TrackButton: button('Track button', 'Adds a work item or MR by its link.', 'Track'),
  MenuButton: button('My board button', 'Opens My board, where you edit, export and sign out. Every page keeps one.', 'My board'),
  SyncButton: button('Sync button', 'Shows when the board last synced, and syncs now.', 'Sync'),
  Search: { name: 'Search', about: 'Filters cards by what you type.', kind: 'filter', props: { placeholder: { kind: 'text', max: 60, fallback: 'Filter by title, #iid, !iid, project…  ( / )' } } },
  SeverityFilter: { name: 'Severity filter', about: 'Shows only cards with a severity.', kind: 'filter', props: {} },
  PriorityFilter: { name: 'Priority filter', about: 'Shows only cards with the P label you pick: P1, P2 and so on.', kind: 'filter', props: {} },
  SortSelect: { name: 'Sort', about: 'Changes the order of cards.', kind: 'filter', props: {} },
  DoneToggle: { name: 'Show done', about: 'Shows or hides finished cards.', kind: 'filter', props: { label: label('Done') } },
  HiddenToggle: { name: 'Show hidden', about: 'Shows or hides cards you hid.', kind: 'filter', props: { label: label('Hidden') } },
  Board: {
    name: 'Board', about: 'Your columns of work items and MRs. One board for the whole site: it decides where every card goes.', kind: 'board', max: 1, site: true,
    props: {
      tabs: { kind: 'bool', fallback: true },
      card: { kind: 'cardParts' },
      sources: { kind: 'sources' },
      rules: { kind: 'rules' },
      columns: { kind: 'slot', allow: ['Column'] },
    },
  },
  // The same board on another page: it has no columns or rules of its own.
  BoardView: {
    name: 'Board', about: 'Your columns of work items and MRs. Any page can show it, and it is the same board everywhere.', kind: 'board', max: 1,
    props: { tabs: { kind: 'bool', fallback: true } },
  },
  Column: {
    name: 'Column', about: 'Shows the cards that fit it. Drag it to reorder.', kind: 'board',
    props: { title: { kind: 'text', max: 40, fallback: 'New column' }, color: { kind: 'color', fallback: CUSTOM_COLOR }, statuses: { kind: 'statuses' }, when: { kind: 'conditions' } },
  },
  Urgent: {
    name: 'Urgent row', about: 'Severity 4–5, and work called back after approval. On phones it moves up under the top bar while it has cards.', kind: 'board', max: 1,
    props: { title: { kind: 'text', max: 40, fallback: 'Urgent' }, color: { kind: 'color', fallback: DEFAULT_COLORS.urgent }, phoneTop: { kind: 'bool', fallback: true } },
  },
  Counters: { name: 'Counters', about: 'Need you, new comments, failing pipelines and open MRs.', kind: 'data', props: { title: sectionTitle } },
  Notifications: { name: 'Notifications', about: 'Your recent GitLab notifications.', kind: 'info', props: { title: sectionTitle, unreadOnly: { kind: 'bool', fallback: false } } },
  Mentions: { name: 'Mentions', about: 'Where people mentioned you.', kind: 'info', props: { title: sectionTitle, pendingOnly: { kind: 'bool', fallback: true } } },
  ReviewList: { name: 'Review list', about: 'The cards in one column, with their MRs.', kind: 'data', props: { title: sectionTitle, column: { kind: 'columnRef' } } },
  Pipelines: { name: 'Failing pipelines', about: 'Your MRs whose latest pipeline failed.', kind: 'data', props: { title: sectionTitle } },
  DueSoon: { name: 'Due soon', about: 'Work items due soon, and overdue ones.', kind: 'data', props: { title: sectionTitle, days: { kind: 'int', min: 1, max: 90, fallback: 14 } } },
  DueTimeline: {
    name: 'Due timeline', about: 'A strip of days with the work due on each, and what is overdue. On phones, four lists.', kind: 'data',
    props: { title: sectionTitle, range: { kind: 'enum', values: TIMELINE_RANGES }, when: { kind: 'filter' }, follow: { kind: 'bool', fallback: true } },
  },
  WaitingOn: {
    name: 'Waiting on', about: 'Who you are waiting for, or who is waiting for you, by person with the longest wait first.', kind: 'data',
    props: { title: sectionTitle, mode: { kind: 'enum', values: WAIT_MODES }, when: { kind: 'filter' }, follow: { kind: 'bool', fallback: true } },
  },
  Releases: {
    name: 'Releases', about: 'Release MRs that ship your work: the ones asking for you first, in red, then open ones, then finished ones crossed out until they go to the backlog.', kind: 'data',
    props: { title: sectionTitle, days: { kind: 'int', min: 1, max: 14, fallback: 1 } },
  },
  Pinned: {
    name: 'Pinned cards', about: 'Up to five cards you pick, always in view whatever the search and filters.', kind: 'data',
    props: { title: sectionTitle, pins: { kind: 'pins' } },
  },
  Activity: {
    name: 'Activity', about: 'What happened in the last 30 days: GitLab notifications, cards changing column and finished work.', kind: 'data',
    props: { title: sectionTitle, kinds: { kind: 'picks', values: ACTIVITY_KINDS, fallback: ACTIVITY_KINDS, ifNone: 'comments' }, bots: { kind: 'bool', fallback: false }, when: { kind: 'filter' }, follow: { kind: 'bool', fallback: true } },
  },
  ProjectPipelines: {
    name: 'Pipelines by project', about: 'The latest pipeline on each project\'s branch, and the job that failed it.', kind: 'data',
    props: { title: sectionTitle, projects: { kind: 'projects' } },
  },
  CardList: {
    name: 'Card list', about: 'The cards that match your rules, as rows, cards or a table.', kind: 'data',
    props: {
      title: sectionTitle, when: { kind: 'filter' }, look: { kind: 'enum', values: LIST_LOOKS }, sort: { kind: 'enum', values: CARD_SORTS },
      fields: { kind: 'picks', values: CARD_FIELDS, fallback: ['ref', 'title', 'column', 'due'], ifNone: 'title' },
      limit: { kind: 'int', min: 1, max: 100, fallback: 10 }, empty: { kind: 'text', max: 80, fallback: 'Nothing here.' }, follow: { kind: 'bool', fallback: true },
    },
  },
  Counter: {
    name: 'Counter', about: 'One number: the cards, MRs or work items that match your rules.', kind: 'data',
    props: {
      label: { kind: 'text', max: 40, fallback: 'cards' }, when: { kind: 'filter' }, what: { kind: 'enum', values: COUNT_KINDS },
      warnAt: { kind: 'int', min: 0, max: 999, fallback: 0 }, alertAt: { kind: 'int', min: 0, max: 999, fallback: 0 }, follow: { kind: 'bool', fallback: true },
    },
  },
  Chart: {
    name: 'Chart', about: 'Your cards right now, as bars or a donut: by column, project, severity, milestone or label.', kind: 'data',
    props: {
      title: sectionTitle, look: { kind: 'enum', values: CHART_LOOKS }, groupBy: { kind: 'enum', values: CHART_GROUPS }, prefix: { kind: 'text', max: 40, fallback: 'Type::' },
      what: { kind: 'enum', values: COUNT_KINDS }, when: { kind: 'filter' }, follow: { kind: 'bool', fallback: true },
    },
  },
  Notes: { name: 'Notes', about: 'Your own text, saved with your board.', kind: 'info', props: { title: sectionTitle, text: { kind: 'longText', max: 5000 } } },
  Links: { name: 'Links', about: 'Your bookmarks.', kind: 'info', props: { title: sectionTitle, items: { kind: 'links' } } },
  Heading: {
    name: 'Heading', about: 'A title for your page or a part of it.', kind: 'info',
    props: { text: { kind: 'text', max: 80, fallback: 'Heading' }, sub: { kind: 'text', max: 160 }, size: { kind: 'enum', values: ['large', 'small', 'medium', 'xl'] } },
  },
  Text: { name: 'Text', about: 'A paragraph that stays as you wrote it.', kind: 'info', props: { title: sectionTitle, text: { kind: 'longText', max: 2000 } } },
  Spacer: { name: 'Spacer', about: 'Empty room, or a dividing line.', kind: 'info', props: { line: { kind: 'bool', fallback: false }, size: { kind: 'enum', values: ['medium', 'small', 'large'] } } },
};
export type ComponentType = keyof typeof COMPONENTS;

export type Node = { type: string; props: Obj & { id: string; style: Style } };
export type Page = { root: { props: Look }; content: Node[] };
// The home page is layout.page, at the board's own address; other pages are in layout.pages, at #/<slug>.
export type SitePage = { id: string; name: string; slug: string; icon: string; page: Page };
export type Layout = { v: 5; home: { name: string; icon: string }; page: Page; pages: SitePage[] };
export const MAX_PAGES = 12;

const MAX_NODES = 250;
const MAX_DEPTH = 10;
const ID = /^[A-Za-z][\w-]{0,79}$/;

// Checks a saved page. Unknown parts and props are dropped, limits are applied, and a My board button is
// put back if it went missing, so the editor can always be reached.
export function sanitize(input: unknown): Layout {
  const src = isObj(input) ? input : {};
  const isPage = (p: unknown): p is Obj & { content: unknown[] } => isObj(p) && Array.isArray(p.content);
  const pageIn = isPage(src.page) ? src.page : null;
  if (!pageIn) return defaultLayout();
  const seen = new Set<string>();
  const siteCount: Record<string, number> = {};
  let count: Record<string, number> = {};
  let total = 0;
  let imageBytes = 0;
  const pending: { props: Obj; key: string; spec: Extract<PropSpec, { kind: 'columnRef' }> }[] = [];
  const pageRefs: { props: Obj; key: string }[] = [];

  function node(n: unknown, depth: number, allow?: readonly string[]): Node | null {
    if (!isObj(n) || typeof n.type !== 'string' || !Object.hasOwn(COMPONENTS, n.type) || !isObj(n.props)) return null;
    const spec = COMPONENTS[n.type];
    if (allow ? !allow.includes(n.type) : n.type === 'Column') return null;
    const counts = spec.site ? siteCount : count;
    if (spec.max && (counts[n.type] || 0) >= spec.max) return null;
    const id = n.props.id;
    if (typeof id !== 'string' || !ID.test(id) || seen.has(id) || total >= MAX_NODES || depth > MAX_DEPTH) return null;
    seen.add(id);
    total++;
    counts[n.type] = (counts[n.type] || 0) + 1;
    const props: Obj = { id, style: style(n.props.style) };
    for (const [key, p] of Object.entries(spec.props)) {
      const v = n.props[key];
      switch (p.kind) {
        case 'text': props[key] = text(v, p.max) || p.fallback || ''; break;
        case 'longText': props[key] = typeof v === 'string' ? v.slice(0, p.max) : ''; break;
        case 'enum': props[key] = pick(v, p.values, p.values[0]); break;
        case 'bool': props[key] = typeof v === 'boolean' ? v : p.fallback; break;
        case 'int': props[key] = int(v, p.min, p.max, p.fallback); break;
        case 'color': props[key] = color(v, BUILT_IN.includes(id as Status) ? DEFAULT_COLORS[id as Status] : p.fallback); break;
        case 'statuses': props[key] = Array.isArray(v) ? STATUSES.filter((st) => v.includes(st)) : BUILT_IN.includes(id as Status) ? [id] : []; break;
        case 'conditions': props[key] = conditions(v); break;
        case 'filter': props[key] = Array.isArray(v) ? v.slice(0, 8).map((c) => condition(c, true)).filter(Boolean) : []; break;
        case 'picks': {
          const chosen = Array.isArray(v) ? [...new Set(v)].filter((x) => p.values.includes(x as string)) : [...p.fallback];
          props[key] = chosen.length ? chosen : [p.ifNone];
          break;
        }
        case 'rules': props[key] = rules(v); break;
        case 'sources': props[key] = sources(v); break;
        case 'cardParts': props[key] = cardParts(v); break;
        case 'links': props[key] = links(v); break;
        case 'pins': props[key] = pins(v); break;
        case 'projects': props[key] = projects(v); break;
        case 'url': props[key] = typeof v === 'string' && v.length <= 500 && /^https?:\/\/[^\s/]+\S*$/i.test(v.trim()) ? v.trim() : ''; break;
        case 'image': {
          // A link is loaded by the viewer's browser and takes almost no room; an upload is stored in the page.
          if (isImageLink(v)) { props[key] = (v as string).trim(); break; }
          const ok = typeof v === 'string' && v.length <= IMAGE_MAX && imageBytes + v.length <= IMAGE_BUDGET && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(v);
          props[key] = ok ? v : '';
          if (ok) imageBytes += (v as string).length;
          break;
        }
        case 'columnRef': props[key] = typeof v === 'string' ? v : ''; pending.push({ props, key, spec: p }); break;
        case 'pageRef': props[key] = typeof v === 'string' ? v : 'home'; pageRefs.push({ props, key }); break;
        case 'slot': props[key] = (Array.isArray(v) ? v.slice(0, 60) : []).map((c) => node(c, depth + 1, p.allow)).filter((c): c is Node => !!c); break;
      }
    }
    return { type: n.type, props: props as Node['props'] };
  }
  // Limits on parts count per page, except site-wide ones; ids are unique across the site.
  function contentOf(p: Obj & { content: unknown[] }): Node[] {
    count = {};
    total = 0;
    const out = p.content.slice(0, 80).map((n) => node(n, 0)).filter((n): n is Node => !!n);
    return count.BoardView && has(out, 'Board') ? without(out, 'BoardView') : out;
  }

  const siteLook = look(isObj(pageIn.root) ? pageIn.root.props : null);
  const home: Page = { root: { props: siteLook }, content: contentOf(pageIn) };
  const homeIn = isObj(src.home) ? src.home : {};
  const pages: SitePage[] = [];
  const pageIds = new Set(['home']);
  const slugs = new Set(['']);
  for (const p of (Array.isArray(src.pages) ? src.pages : []).slice(0, 40)) {
    if (pages.length >= MAX_PAGES) break;
    if (!isObj(p) || typeof p.id !== 'string' || !ID.test(p.id) || pageIds.has(p.id) || !isPage(p.page)) continue;
    pageIds.add(p.id);
    const name = text(p.name, 40) || `Page ${pages.length + 1}`;
    const slug = uniqueSlug(slugify(typeof p.slug === 'string' && p.slug.trim() ? p.slug : name) || `page-${pages.length + 1}`, slugs);
    pages.push({ id: p.id, name, slug, icon: pick(p.icon, ICON_NAMES, 'folder'), page: { root: { props: { ...siteLook } }, content: contentOf(p.page) } });
  }
  const layout: Layout = { v: 5, home: { name: text(homeIn.name, 40) || 'Home', icon: pick(homeIn.icon, ICON_NAMES, 'home') }, page: home, pages };

  // A review list points at a column of the board; one that no longer exists falls back to Review or the first column.
  const ids = new Set(columnsOf(layout).map((c) => c.id));
  for (const { props, key } of pending) if (!ids.has(props[key] as string) && props[key] !== 'urgent') props[key] = ids.has('review') ? 'review' : [...ids][0] || 'urgent';
  for (const { props, key } of pageRefs) if (!pageIds.has(props[key] as string)) props[key] = 'home';
  for (const p of allPages(layout)) ensureMenu(p.page.content, seen);
  if (typeof src.v === 'number' && src.v < 5) addReleases(layout, seen);
  return layout;
}
// Pages saved before the Releases section get it once, above the board; removed after that, it stays removed.
function addReleases(layout: Layout, seen: Set<string>): void {
  if (find(layout, 'Releases')) return;
  const make = (): Node => ({ type: 'Releases', props: { id: freshId('Releases', seen), style: {}, title: '', days: 1 } } as Node);
  // Beside the board (a row or grid) would squeeze both, so it goes above that row instead.
  const above = (nodes: Node[]): boolean => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.type === 'Board') { nodes.splice(i, 0, make()); return true; }
      const sideBySide = n.type === 'Group' && n.props.direction !== 'column';
      for (const [key, p] of Object.entries(COMPONENTS[n.type]?.props || {})) {
        if (p.kind !== 'slot') continue;
        const kids = (n.props[key] as Node[]) || [];
        if (sideBySide && has(kids, 'Board')) { nodes.splice(i, 0, make()); return true; }
        if (!sideBySide && above(kids)) return true;
      }
    }
    return false;
  };
  for (const p of allPages(layout)) if (above(p.page.content)) return;
}
// Every page keeps a My board button, so the editor can always be reached.
function ensureMenu(content: Node[], seen: Set<string>): void {
  let has = false;
  walk(content, (n) => { if (n.type === 'MenuButton') has = true; });
  if (has) return;
  const menu = { type: 'MenuButton', props: { id: freshId('MenuButton', seen), style: {}, label: 'My board', showLabel: true } } as Node;
  const header = content.find((n) => n.type === 'Header');
  if (header) (header.props.items as Node[]).push(menu);
  else content.unshift({ type: 'Header', props: { id: freshId('Header', seen), style: {}, sticky: true, items: [menu] } } as Node);
}
export const slugify = (v: string): string => v.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
function uniqueSlug(base: string, taken: Set<string>): string {
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  taken.add(slug);
  return slug;
}
function freshId(type: string, taken: Set<string>): string {
  let i = 1;
  while (taken.has(`${type}-${i}`)) i++;
  taken.add(`${type}-${i}`);
  return `${type}-${i}`;
}

// ---------- reading a page ----------

// Every node in page order, children after their parent.
export function walk(nodes: Node[], fn: (n: Node) => void): void {
  for (const n of nodes) {
    fn(n);
    for (const [key, p] of Object.entries(COMPONENTS[n.type]?.props || {})) if (p.kind === 'slot') walk((n.props[key] as Node[]) || [], fn);
  }
}
// Every page in order, the home page first.
export function allPages(layout: Layout): SitePage[] {
  return [{ id: 'home', name: layout.home?.name || 'Home', slug: '', icon: layout.home?.icon || 'home', page: layout.page }, ...(layout.pages || [])];
}
// Every part on every page.
export function walkSite(layout: Layout, fn: (n: Node, page: SitePage) => void): void {
  for (const p of allPages(layout)) walk(p.page.content, (n) => fn(n, p));
}
// How many days a finished release stays in the Releases section before the backlog: the first section's setting.
export const releaseDays = (layout: Layout): number => (find(layout, 'Releases')?.props.days as number) || 1;
export const pageAt = (layout: Layout, slug: string): SitePage => allPages(layout).find((p) => p.slug === slug) || allPages(layout)[0];
const find = (layout: Layout, type: string): Node | null => {
  let hit: Node | null = null;
  walkSite(layout, (n) => { if (!hit && n.type === type) hit = n; });
  return hit;
};

const has = (nodes: Node[], type: string): boolean => { let yes = false; walk(nodes, (n) => { if (n.type === type) yes = true; }); return yes; };
// The parts with every one of a type, at any depth, replaced (or left out, for null).
function swap(nodes: Node[], type: string, by: (n: Node) => Node | null): Node[] {
  return nodes.map((n) => (n.type === type ? by(n) : n)).filter((n): n is Node => !!n).map((n) => {
    const slots = Object.entries(COMPONENTS[n.type]?.props || {}).filter(([, p]) => p.kind === 'slot').map(([key]) => [key, swap((n.props[key] as Node[]) || [], type, by)]);
    return slots.length ? { ...n, props: { ...n.props, ...Object.fromEntries(slots) } } : n;
  });
}
const without = (nodes: Node[], type: string) => swap(nodes, type, () => null);
export const showsBoard = (page: Page): boolean => has(page.content, 'Board') || has(page.content, 'BoardView');
export const boardNode = (layout: Layout): Node | null => find(layout, 'Board');

// The board was taken off its page, or there was none: the first page that shows it gets it, with the columns and
// rules it last had. A site where no page shows it stays without one.
export function settleBoard(layout: Layout, last: Node | null): Layout {
  if (find(layout, 'Board') || !find(layout, 'BoardView')) return layout;
  let done = false;
  const settle = (nodes: Node[]) => swap(nodes, 'BoardView', (n) => {
    if (done) return n;
    done = true;
    const { props } = clone(last || board());
    return { type: 'Board', props: { ...props, id: n.props.id, style: n.props.style } };
  });
  const content = settle(layout.page.content);
  return { ...layout, page: { ...layout.page, content }, pages: layout.pages.map((p) => ({ ...p, page: { ...p.page, content: settle(p.page.content) } })) };
}

// A new page: a copy of the home page's top bar (so the menu and My board stay in reach) and a heading.
export function newPage(layout: Layout, name: string): SitePage {
  const taken = new Set<string>();
  walkSite(layout, (n) => taken.add(n.props.id));
  const pageIds = new Set(allPages(layout).map((p) => p.id));
  let id = '';
  for (let i = 1; !id || pageIds.has(id); i++) id = `page-${i}`;
  const slugs = new Set(allPages(layout).map((p) => p.slug));
  const content: Node[] = [];
  for (const type of ['Header', 'PageMenu']) {
    const top = layout.page.content.find((n) => n.type === type);
    if (top) content.push(reId(clone(top), taken));
  }
  const heading = { type: 'Heading', props: { id: freshId('Heading', taken), style: {}, text: name || 'New page', sub: '', size: 'large' } } as Node;
  content.push({ type: 'Group', props: { id: freshId('Group', taken), style: { padding: 'normal' }, direction: 'column', gap: 'normal', items: [heading] } } as Node);
  ensureMenu(content, taken);
  const fresh: SitePage = { id, name: name || 'New page', slug: uniqueSlug(slugify(name) || id, slugs), icon: 'folder', page: { root: { props: { ...layout.page.root.props } }, content } };
  // Through the checks once, so every part has all its settings.
  return sanitize({ ...layout, pages: [...(layout.pages || []), fresh] }).pages.at(-1) as SitePage;
}

// Renaming a page renames the heading it started with, unless that says something else by now.
export function renameHeading(p: SitePage, from: string, to: string): SitePage {
  let done = false;
  const content = swap(p.page.content, 'Heading', (n) => { if (done || n.props.text !== from) return n; done = true; return { ...n, props: { ...n.props, text: to } }; });
  return { ...p, page: { ...p.page, content } };
}

// Adds a page. The first time, a page menu goes under the home page's top bar too, so the new page can be reached.
export function addPage(layout: Layout, name: string): { layout: Layout; page: SitePage } {
  const next = clone(layout);
  if (!find(next, 'PageMenu')) {
    const taken = new Set<string>();
    walkSite(next, (n) => taken.add(n.props.id));
    const menu = { type: 'PageMenu', props: { id: freshId('PageMenu', taken), style: {}, title: '', look: 'tabs', icons: true } } as Node;
    const at = next.page.content.findIndex((n) => n.type === 'Header');
    next.page.content.splice(at + 1, 0, menu);
  }
  next.pages.push(newPage(next, name));
  const out = sanitize(next);
  return { layout: out, page: out.pages.at(-1) as SitePage };
}
// A template's parts made ready for one page: the site's one board keeps its settings and its page, so a template for
// another page shows that same board; and no id clashes with another page. Column ids are kept: built-in ones decide where cards go.
export function fitTemplate(layout: Layout, pageId: string, content: Node[]): Node[] {
  const out = clone(content);
  let board: Node | null = null;
  let boardHere = false;
  for (const p of allPages(layout)) walk(p.page.content, (n) => { if (!board && n.type === 'Board') { board = n; boardHere = p.id === pageId; } });
  const fitted = board && !boardHere ? swap(out, 'Board', (n) => ({ type: 'BoardView', props: { id: n.props.id, style: n.props.style, tabs: n.props.tabs } })) : out;
  if (board && boardHere) walk(fitted, (n) => { if (n.type === 'Board') Object.assign(n.props, { ...clone((board as Node).props), style: n.props.style }); });
  const taken = new Set<string>();
  for (const p of allPages(layout)) if (p.id !== pageId) walk(p.page.content, (n) => taken.add(n.props.id));
  const columnIds = new Set<string>();
  walk(fitted, (n) => { if (n.type === 'Column') columnIds.add(n.props.id); });
  walk(fitted, (n) => {
    if (n.type === 'Column') return;
    if (taken.has(n.props.id) || columnIds.has(n.props.id)) n.props.id = freshId(n.type, taken);
    else taken.add(n.props.id);
  });
  return fitted;
}
// The same parts with ids not used anywhere on the site.
export function reId(n: Node, taken: Set<string>): Node {
  walk([n], (c) => { c.props.id = freshId(c.type, taken); });
  return n;
}
// The board's columns in order. No board means no columns: every card is "Not in a column".
export function columnsOf(layout: Layout): ColumnProps[] {
  const board = find(layout, 'Board');
  return ((board?.props.columns as Node[]) || []).map((c) => c.props as unknown as ColumnProps);
}
export const boardOf = (layout: Layout) => {
  const b = find(layout, 'Board');
  return { sources: (b?.props.sources as Sources) || sources(null), rules: (b?.props.rules as Rule[]) || [], card: (b?.props.card as CardParts) || cardParts(null), tabs: b ? (b.props.tabs as boolean) : true };
};
export const sourcesOf = (layout: Layout | null | undefined): Sources => (layout ? boardOf(layout).sources : sources(null));
export const urgentOf = (layout: Layout) => {
  const u = find(layout, 'Urgent');
  return { title: (u?.props.title as string) || META.urgent.title, color: (u?.props.color as string) || DEFAULT_COLORS.urgent };
};
export const nameOf = (layout: Layout): string => (find(layout, 'Brand')?.props.name as string) || 'Sprint Board';

// ---------- placing cards ----------

export type CardLike = {
  auto: string; column?: string; manual?: boolean; labels?: string[]; title?: string; severityLevel?: number | null; priority?: string | null;
  roles?: Partial<Record<string, boolean>>; updatedAt?: string;
  issues?: { project?: string; state?: string; milestone?: string | null; dueDate?: string | null }[];
  mrs?: { project?: string; state?: string; pipeline?: { status?: string } | null }[];
};
// want: 'all', 'none' (no P label) or a label such as P2.
export const hasPriority = (card: Pick<CardLike, 'priority'>, want: string): boolean => want === 'all' || (want === 'none' ? !card.priority : card.priority === want);
// The P labels to choose from, most urgent first. The picked one stays, even when no card has it any more.
export const prioritiesIn = (cards: (Pick<CardLike, 'priority'> & { backlog?: boolean })[], picked: string): string[] =>
  [...new Set([...cards.filter((c) => !c.backlog).map((c) => c.priority), picked])].filter((p): p is string => !!p && p !== 'all' && p !== 'none').sort();

export function matches(card: CardLike, c: Condition, ctx: MatchContext = contextFor(null)): boolean {
  const want = c.value.toLowerCase();
  const has = (list: unknown[]) => list.some((x) => (c.op === 'is' ? String(x).toLowerCase() === want : String(x).toLowerCase().includes(want)));
  const live = (card.mrs || []).filter((m) => m.state !== 'closed');
  switch (c.field) {
    case 'label': return has(card.labels || []);
    case 'project': return has([...(card.issues || []).map((i) => i.project), ...(card.mrs || []).map((m) => m.project)].filter(Boolean));
    case 'title': return has([card.title || '']);
    case 'severity': return (card.severityLevel || 0) >= Number(c.value);
    case 'priority': return has(card.priority ? [card.priority] : []);
    case 'you': return c.value === 'notApproved' ? !card.roles?.approved : !!card.roles?.[c.value];
    case 'pipeline': return live.some((m) => m.pipeline?.status === c.value);
    case 'status': return card.auto === c.value;
    case 'milestone': return has((card.issues || []).map((i) => i.milestone).filter(Boolean));
    case 'due': {
      const days = (card.issues || []).filter((i) => i.state !== 'closed' && i.dueDate).map((i) => i.dueDate as string);
      return c.value === 'overdue' ? days.some((d) => d < ctx.today) : days.some((d) => d <= addDays(ctx.today, Number(c.value)));
    }
    case 'mr': return (live.length > 0) === (c.value === 'has');
    case 'quiet': return !!card.updatedAt && ctx.now - Date.parse(card.updatedAt) >= Number(c.value) * DAY_MS;
    case 'column': return ctx.column === c.value;
    default: return false;
  }
}
// The cards a data section shows: the ones matching all its rules, in the chosen order. "board" keeps the order given.
export function pickCards<T extends CardLike>(cards: T[], layout: Layout, { when, sort, now = Date.now() }: { when: Condition[]; sort: string; now?: number }): T[] {
  const ctx = contextFor(layout, now);
  const out = when.length ? cards.filter((c) => { const column = place(c, layout, now).column; return when.every((w) => matches(c, w, { ...ctx, column })); }) : [...cards];
  const updated = (a: T, b: T) => (b.updatedAt || '').localeCompare(a.updatedAt || '');
  const firstDue = (c: T) => (c.issues || []).filter((i) => i.state !== 'closed' && i.dueDate).map((i) => i.dueDate as string).sort()[0] || '9999';
  if (sort === 'due') out.sort((a, b) => firstDue(a).localeCompare(firstDue(b)) || updated(a, b));
  if (sort === 'updated') out.sort(updated);
  if (sort === 'severity') out.sort((a, b) => ((b.severityLevel || 0) - (a.severityLevel || 0)) || updated(a, b));
  return out;
}
// What a counter shows: the cards themselves, their open MRs, or their open work items.
export function countOf(cards: CardLike[], what: string): number {
  if (what === 'mrs') return cards.reduce((n, c) => n + (c.mrs || []).filter((m) => m.state === 'opened').length, 0);
  if (what === 'issues') return cards.reduce((n, c) => n + (c.issues || []).filter((i) => i.state !== 'closed').length, 0);
  return cards.length;
}
// 0 means never. Red wins when both apply.
export const counterLevel = (n: number, warnAt: number, alertAt: number): '' | 'warn' | 'alert' => (alertAt > 0 && n >= alertAt ? 'alert' : warnAt > 0 && n >= warnAt ? 'warn' : '');

// ---------- the due timeline ----------

type CardIssue = { key?: string; ref?: string; title?: string; state?: string; dueDate?: string | null };
export type DueItem<T> = { card: T; issue: CardIssue };
export type Timeline<T> = { overdue: DueItem<T>[]; days: { day: string; items: DueItem<T>[] }[]; after: number };
// Open work items by due day, from today on. after counts the ones due later than the last day.
export function dueTimeline<T extends CardLike & { done?: boolean }>(cards: T[], { range, today }: { range: number; today: string }): Timeline<T> {
  const days = Array.from({ length: range }, (_, i) => ({ day: addDays(today, i), items: [] as DueItem<T>[] }));
  const byDay = new Map(days.map((d) => [d.day, d.items]));
  const overdue: DueItem<T>[] = [];
  let after = 0;
  for (const card of cards) {
    if (card.done) continue;
    for (const issue of (card.issues || []) as CardIssue[]) {
      if (issue.state === 'closed' || !issue.dueDate) continue;
      const list = issue.dueDate < today ? overdue : byDay.get(issue.dueDate);
      if (list) list.push({ card, issue });
      else after++;
    }
  }
  overdue.sort((a, b) => a.issue.dueDate!.localeCompare(b.issue.dueDate!));
  return { overdue, days, after };
}
// The same items in four lists, for small screens. A week ends on Sunday.
export function dueGroups<T>(line: Timeline<T>, today: string): { key: 'overdue' | 'today' | 'week' | 'later'; items: DueItem<T>[] }[] {
  const sunday = addDays(today, (7 - new Date(`${today}T00:00:00Z`).getUTCDay()) % 7);
  const from = (keep: (day: string) => boolean) => line.days.filter((d) => keep(d.day)).flatMap((d) => d.items);
  return [
    { key: 'overdue', items: line.overdue },
    { key: 'today', items: from((d) => d === today) },
    { key: 'week', items: from((d) => d > today && d <= sunday) },
    { key: 'later', items: from((d) => d > today && d > sunday) },
  ];
}

// ---------- chart groups ----------

// What a chart groups by, and for a picked bar the groups it stands for ("Other" stands for several).
export type GroupBy = { by: string; prefix: string };
export type CardGroup = GroupBy & { keys: string[] };
export type Group = { key: string; keys: string[]; count: number; other?: boolean };
// The one group a card counts in, so the groups add up to the total: its first milestone, project or matching label. '' means it has none.
export function groupOf(card: CardLike, layout: Layout, { by, prefix }: GroupBy, now = Date.now()): string {
  const first = (list: (string | null | undefined)[]) => list.find(Boolean) || '';
  switch (by) {
    case 'column': return place(card, layout, now).column;
    case 'severity': return card.severityLevel ? String(card.severityLevel) : '';
    case 'project': return first([...(card.issues || []), ...(card.mrs || [])].map((x) => x.project));
    case 'milestone': return first((card.issues || []).map((i) => i.milestone));
    case 'label': return first((card.labels || []).filter((l) => l.toLowerCase().startsWith(prefix.toLowerCase())));
    default: return '';
  }
}
// Severity and P labels share one danger scale, 1 (calm) to 5 (most urgent), as their pills do; 0 is any other group.
export function dangerLevel({ by, prefix }: GroupBy, key: string): number {
  if (by === 'severity') return /^[1-5]$/.test(key) ? Number(key) : 0;
  const p = by === 'label' && /^p$/i.test(prefix) ? key.match(/^P([0-4])$/) : null;
  return p ? 5 - Number(p[1]) : 0;
}
export const inGroup = (card: CardLike, layout: Layout, g: CardGroup): boolean => g.keys.includes(groupOf(card, layout, g));
// Counts cards per group. all decides which groups there are and their order, so filtering cards down only changes the counts.
export function groupCards<T extends CardLike>(cards: T[], layout: Layout, { max, sort, what, ...g }: GroupBy & { what: string; max: number; sort: 'size' | 'name' }, all: T[] = cards): Group[] {
  const now = Date.now();
  const tally = (list: T[]) => {
    const n = new Map<string, number>();
    for (const c of list) { const k = groupOf(c, layout, g, now); n.set(k, (n.get(k) || 0) + countOf([c], what)); }
    return n;
  };
  const size = tally(all);
  const counts = tally(cards);
  const group = (key: string): Group => ({ key, keys: [key], count: counts.get(key) || 0 });
  const used = (key: string) => (size.get(key) || 0) > 0;
  if (g.by === 'column') return [...columnsOf(layout).map((c) => c.id), ...['urgent', 'tray'].filter(used)].map(group);
  const none = used('') ? [group('')] : [];
  const byName = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
  const named = [...size.keys()].filter((k) => k && used(k));
  if (g.by === 'severity') return [...named.sort((a, b) => Number(b) - Number(a)).map(group), ...none];
  named.sort((a, b) => size.get(b)! - size.get(a)! || byName(a, b));
  const room = max - none.length;
  const rest = named.length > room ? named.splice(room - 1).sort(byName) : [];
  if (sort === 'name') named.sort(byName);
  const other: Group[] = rest.length ? [{ key: '', keys: rest, count: rest.reduce((n, k) => n + (counts.get(k) || 0), 0), other: true }] : [];
  return [...named.map(group), ...other, ...none];
}
const fits = (card: CardLike, col: ColumnProps, ctx: MatchContext) => (col.statuses.length ? col.statuses.includes(card.auto as Status) : card.auto !== 'urgent') && col.when.every((c) => matches(card, c, ctx));

export type Placement = { column: string; highlight: string | null; hidden: boolean };
// Where a card shows: where you moved it by hand, else the first column that fits it (columns with
// conditions are checked before plain ones), else the urgent row for urgent cards, else "Not in a column".
export function place(card: CardLike, layout: Layout, now = Date.now()): Placement {
  const ctx = contextFor(layout, now);
  const cols = columnsOf(layout);
  const ids = new Set(cols.map((c) => c.id));
  let column: string;
  if (card.manual && card.column && (ids.has(card.column) || card.column === 'urgent')) column = card.column;
  else {
    const ordered = [...cols.filter((c) => c.when.length), ...cols.filter((c) => !c.when.length)];
    column = ordered.find((c) => fits(card, c, ctx))?.id || (card.auto === 'urgent' ? 'urgent' : 'tray');
  }
  const { rules: list } = boardOf(layout);
  const hl = list.find((r) => r.action === 'highlight' && matches(card, r, ctx));
  return { column, highlight: hl?.color || null, hidden: list.some((r) => r.action === 'hide' && matches(card, r, ctx)) };
}

// ---------- ready-made pages, designs and column sets ----------

let made = 0;
const n = (type: string, props: Obj = {}, id?: string): Node => ({ type, props: { id: id || `${type}-t${++made}`, style: {}, ...props } as Node['props'] });
const col = (id: string, title: string, statuses: Status[], when: Condition[] = [], c?: string) => n('Column', { title, color: c || DEFAULT_COLORS[id as Status] || CUSTOM_COLOR, statuses, when }, id);
export const defaultColumns = (): Node[] => BUILT_IN.map((id) => col(id, META[id].title, [id]));
const you = (value: string): Condition => ({ field: 'you', op: 'is', value });

export const COLUMN_SETS: Record<string, { name: string; about: string; columns: () => Node[]; sources?: Partial<Sources> }> = {
  default: { name: 'Sprint Board', about: 'The five columns the board started with.', columns: defaultColumns },
  simple: { name: 'Simple', about: 'To do, Doing and Done.', columns: () => [col('notStarted', 'To do', ['notStarted']), col('doing', 'Doing', ['inProgress', 'created', 'review'], [], '#60a5fa'), col('approved', 'Done', ['approved'])] },
  kanban: { name: 'Kanban', about: 'Four columns, with review on its own.', columns: () => [col('notStarted', 'To do', ['notStarted']), col('inProgress', 'Doing', ['inProgress']), col('review', 'Review', ['created', 'review']), col('approved', 'Done', ['approved'])] },
  reviewer: {
    name: 'Reviewer', about: 'MRs waiting for your review, the ones you approved, and your own work.', sources: { reviewing: true },
    columns: () => [
      col('needsReview', 'Needs my review', ['created', 'review'], [you('reviewing'), you('notApproved')], '#b18cff'),
      col('iApproved', 'I approved', ['created', 'review', 'approved'], [you('reviewing'), you('approved')], '#34d399'),
      col('myWork', 'My own work', [], [], '#8892a6'),
    ],
  },
};

const topBar = (): Node => n('Header', {
  sticky: true, items: [
    n('Group', { direction: 'row', gap: 'tight', align: 'center', items: [n('Brand', { name: 'Sprint Board', logo: true }), n('Stats', { needs: true, comments: true, pipelines: true, openMRs: true })] }),
    n('Group', { direction: 'row', gap: 'tight', align: 'center', justify: 'end', items: ['NotificationsButton', 'MentionsButton', 'BacklogButton', 'ReviewListButton', 'TrackButton', 'MenuButton', 'SyncButton'].map((t) => n(t, { showLabel: true })) }),
  ],
});
const filterBar = (): Node => n('FilterBar', { items: [n('Search'), n('SeverityFilter'), n('PriorityFilter'), n('SortSelect'), n('DoneToggle', { label: 'Done' }), n('HiddenToggle', { label: 'Hidden' })] });
const board = (st: Style = {}): Node => n('Board', { tabs: true, card: cardParts(null), sources: sources(null), rules: [], columns: defaultColumns(), style: { height: 'screen', ...st } });
const urgent = (): Node => n('Urgent', { title: 'Urgent', color: DEFAULT_COLORS.urgent, phoneTop: true });
const main = (items: Node[]): Node => n('Group', { direction: 'column', gap: 'normal', items, style: { padding: 'normal' } });

export const TEMPLATES: Record<string, { name: string; about: string; content: () => Node[] }> = {
  classic: { name: 'Board', about: 'The urgent row across the top, and the board under it.', content: () => [topBar(), filterBar(), main([urgent(), board()])] },
  focus: {
    name: 'Focus', about: 'A heading and counters on top, then the urgent row and the board.',
    content: () => [topBar(), filterBar(), main([
      n('Group', { direction: 'row', gap: 'normal', align: 'center', justify: 'between', items: [n('Heading', { text: 'This sprint', size: 'large' }), n('Counters')] }),
      urgent(),
      board(),
    ])],
  },
  app: {
    name: 'App with page sidebar', about: 'A page menu down the left side, and the urgent row and board beside it. Add pages in Pages.',
    content: () => [topBar(), filterBar(), main([
      n('Split', { at: 16, line: true, gap: 'normal', scroll: 'each', phoneFirst: 'left', left: [n('PageMenu', { title: 'Pages', look: 'sidebar', icons: true })], right: [urgent(), board()] }),
    ])],
  },
  sidebar: {
    name: 'Board with sidebar', about: 'The urgent row across the top; under it the board on the left and notifications and due dates on the right, split by a line you can move.',
    content: () => [topBar(), filterBar(), main([
      urgent(),
      n('Split', { at: 72, line: true, gap: 'normal', scroll: 'page', phoneFirst: 'left', left: [board()], right: [n('Notifications'), n('DueSoon', { days: 14 })] }),
    ])],
  },
  review: {
    name: 'Review day', about: 'Counters, the review list, failing pipelines and mentions first.',
    content: () => [topBar(), filterBar(), main([
      n('Counters'),
      n('Group', { direction: 'row', gap: 'normal', align: 'stretch', items: [n('ReviewList', { column: 'review', style: { width: 'twoThirds' } }), n('Group', { direction: 'column', gap: 'normal', items: [n('Pipelines'), n('Mentions', { pendingOnly: true })], style: { width: 'fill' } })] }),
      urgent(), board(),
    ])],
  },
  planner: {
    name: 'Planner', about: 'Notes and links beside the board.',
    content: () => [topBar(), filterBar(), main([
      urgent(),
      n('Group', { direction: 'row', gap: 'normal', align: 'stretch', items: [board({ width: 'fill' }), n('Group', { direction: 'column', gap: 'normal', items: [n('Notes'), n('Links')], style: { width: 'third' } })] }),
    ])],
  },
};

export const DESIGNS: Record<string, { name: string; about: string; look: Partial<Look> }> = {
  midnight: { name: 'Midnight', about: 'The board as it started.', look: {} },
  paper: { name: 'Paper', about: 'Light, serif and square, with room to breathe.', look: { theme: 'light', accent: '#b45309', font: 'serif', corners: 'square', width: 'wide', gap: 'loose' } },
  terminal: { name: 'Terminal', about: 'Green on black, monospace and tight.', look: { accent: '#22c55e', font: 'mono', corners: 'square', background: 'grid', backgroundColor: '#050a06', density: 'compact', gap: 'tight' } },
  candy: { name: 'Candy', about: 'Light pink, rounded and roomy.', look: { theme: 'light', accent: '#db2777', font: 'rounded', corners: 'round', background: 'dots', backgroundColor: '#fdf2f8', density: 'roomy' } },
  ocean: { name: 'Ocean', about: 'Deep blue with a soft glow.', look: { accent: '#38bdf8', font: 'rounded', corners: 'round', background: 'glow', backgroundColor: '#04121f' } },
  carbon: { name: 'Carbon', about: 'True black with an amber accent.', look: { theme: 'black', accent: '#f59e0b' } },
  slate: { name: 'Slate', about: 'Soft grey, easy on the eyes.', look: { theme: 'slate', accent: '#88c0d0' } },
  harbor: { name: 'Harbor', about: 'Navy with clear blue.', look: { theme: 'navy', accent: '#5eb1ff' } },
  forest: { name: 'Forest', about: 'Dark green and rounded.', look: { theme: 'forest', accent: '#4ade80', font: 'rounded', corners: 'round' } },
  plum: { name: 'Plum', about: 'Deep purple with a soft glow.', look: { theme: 'plum', accent: '#c084fc', background: 'glow' } },
  coffee: { name: 'Coffee', about: 'Warm brown and serif.', look: { theme: 'coffee', accent: '#f0a35e', font: 'serif' } },
  sand: { name: 'Sand', about: 'Light and warm, like paper.', look: { theme: 'sand', accent: '#b45309' } },
  mint: { name: 'Mint', about: 'Light and fresh green.', look: { theme: 'mint', accent: '#0f766e', corners: 'round' } },
  rose: { name: 'Rose', about: 'Light pink, calm and rounded.', look: { theme: 'rose', accent: '#be185d', font: 'rounded', corners: 'round' } },
  contrast: { name: 'High contrast', about: 'White on black, strong lines, larger text.', look: { theme: 'contrast', accent: '#ffd60a', textSize: 'large' } },
};

// The board as it started, with fresh ids each time. Read as a v4 page, so Releases goes above the board as on any upgrade.
export function defaultLayout(template = 'classic'): Layout {
  return sanitize({ v: 4, page: { root: { props: look(null) }, content: clone(TEMPLATES[template].content()) } });
}
