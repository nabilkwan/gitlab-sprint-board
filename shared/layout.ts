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

export const FIELDS = { label: ['is', 'contains'], project: ['is', 'contains'], title: ['contains'], severity: ['atLeast'], priority: ['is'], you: ['is'], pipeline: ['is'], status: ['is'] } as const;
export type Field = keyof typeof FIELDS;
export const VALUES: Partial<Record<Field, readonly string[]>> = {
  severity: ['1', '2', '3', '4', '5'],
  you: ['assigned', 'wrote', 'reviewing', 'approved', 'notApproved'],
  pipeline: ['failed', 'running', 'success'],
  status: STATUSES,
};
export const VALUE_NAMES: Record<string, Record<string, string>> = {
  you: { assigned: 'assigned to you', wrote: 'written by you', reviewing: 'you review it', approved: 'you approved it', notApproved: "you haven't approved it" },
  pipeline: { failed: 'failed', running: 'running', success: 'passed' },
};
export type Condition = { field: Field; op: string; value: string };
export type Rule = Condition & { action: 'highlight' | 'hide'; color?: string };
export type ColumnProps = { id: string; title: string; color: string; statuses: Status[]; when: Condition[] };

// A condition in words, e.g. "label is Type::Bug" or "you review it".
export function describe(c: Condition): string {
  if (c.field === 'you') return VALUE_NAMES.you[c.value];
  if (c.field === 'status') return `status is ${META[c.value as Status].title}`;
  if (c.field === 'pipeline') return `pipeline ${VALUE_NAMES.pipeline[c.value]}`;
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

function condition(c: unknown): Condition | null {
  if (!isObj(c) || typeof c.field !== 'string' || !Object.hasOwn(FIELDS, c.field)) return null;
  const field = c.field as Field;
  if (!(FIELDS[field] as readonly string[]).includes(c.op as string)) return null;
  const value = text(c.value, 80);
  const allowed = VALUES[field];
  if (!value || (allowed && !allowed.includes(value))) return null;
  return { field, op: c.op as string, value };
}
const conditions = (list: unknown): Condition[] => (Array.isArray(list) ? list.slice(0, 8).map(condition).filter((c): c is Condition => !!c) : []);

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

// ---------- the page design (the root of the tree) ----------

export const LOOK = {
  theme: ['dark', 'light'],
  density: ['normal', 'compact', 'roomy'],
  font: ['system', 'rounded', 'serif', 'mono'],
  textSize: ['normal', 'small', 'large'],
  corners: ['normal', 'square', 'round'],
  background: ['plain', 'glow', 'dots', 'grid', 'stripes'],
  width: ['full', 'wide', 'narrow'],
  gap: ['normal', 'tight', 'loose'],
} as const;
export type Look = { [K in keyof typeof LOOK]: (typeof LOOK)[K][number] } & { accent: string; backgroundColor: string | null };
function look(input: unknown): Look {
  const l = isObj(input) ? input : {};
  const out = {} as Obj;
  for (const [k, list] of Object.entries(LOOK)) out[k] = pick(l[k], list, list[0]);
  out.accent = color(l.accent, DEFAULT_ACCENT);
  out.backgroundColor = color(l.backgroundColor, null);
  return out as Look;
}

// ---------- every part's own style ----------

export const STYLE = {
  border: ['none', 'strong'],
  corners: ['square', 'round'],
  padding: ['none', 'tight', 'normal', 'roomy'],
  shadow: ['none', 'soft', 'strong'],
  title: ['hidden'],
  titleSize: ['small', 'large'],
  textSize: ['small', 'large'],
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
  | { kind: 'statuses' }
  | { kind: 'conditions' }
  | { kind: 'rules' }
  | { kind: 'sources' }
  | { kind: 'cardParts' }
  | { kind: 'links' }
  | { kind: 'url' }
  | { kind: 'image' }
  | { kind: 'slot'; allow?: readonly string[] };

export type Kind = 'layout' | 'basic' | 'top' | 'filter' | 'board' | 'info';
export type ComponentSpec = { name: string; about: string; kind: Kind; props: Record<string, PropSpec>; max?: number };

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
export const BUTTON_ACTIONS = ['link', 'notifications', 'mentions', 'backlog', 'reviewList', 'track', 'myBoard', 'sync'] as const;
const slot: PropSpec = { kind: 'slot' };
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
  LinkButton: block('Button', 'Opens a web link, or one of the board\'s panels.', {
    label: { kind: 'text', max: 40, fallback: 'Open' }, action: { kind: 'enum', values: BUTTON_ACTIONS }, url: { kind: 'url' },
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
  SortSelect: { name: 'Sort', about: 'Changes the order of cards.', kind: 'filter', props: {} },
  DoneToggle: { name: 'Show done', about: 'Shows or hides finished cards.', kind: 'filter', props: { label: label('Done') } },
  HiddenToggle: { name: 'Show hidden', about: 'Shows or hides cards you hid.', kind: 'filter', props: { label: label('Hidden') } },
  Board: {
    name: 'Board', about: 'Your columns of work items and MRs.', kind: 'board', max: 1,
    props: {
      tabs: { kind: 'bool', fallback: true },
      card: { kind: 'cardParts' },
      sources: { kind: 'sources' },
      rules: { kind: 'rules' },
      columns: { kind: 'slot', allow: ['Column'] },
    },
  },
  Column: {
    name: 'Column', about: 'Shows the cards that fit it. Drag it to reorder.', kind: 'board',
    props: { title: { kind: 'text', max: 40, fallback: 'New column' }, color: { kind: 'color', fallback: CUSTOM_COLOR }, statuses: { kind: 'statuses' }, when: { kind: 'conditions' } },
  },
  Urgent: {
    name: 'Urgent row', about: 'Severity 4–5, and work called back after approval. On phones it moves up under the top bar while it has cards.', kind: 'board', max: 1,
    props: { title: { kind: 'text', max: 40, fallback: 'Urgent' }, color: { kind: 'color', fallback: DEFAULT_COLORS.urgent }, phoneTop: { kind: 'bool', fallback: true } },
  },
  Counters: { name: 'Counters', about: 'Need you, new comments, failing pipelines and open MRs.', kind: 'info', props: { title: sectionTitle } },
  Notifications: { name: 'Notifications', about: 'Your recent GitLab notifications.', kind: 'info', props: { title: sectionTitle, unreadOnly: { kind: 'bool', fallback: false } } },
  Mentions: { name: 'Mentions', about: 'Where people mentioned you.', kind: 'info', props: { title: sectionTitle, pendingOnly: { kind: 'bool', fallback: true } } },
  ReviewList: { name: 'Review list', about: 'The cards in one column, with their MRs.', kind: 'info', props: { title: sectionTitle, column: { kind: 'columnRef' } } },
  Pipelines: { name: 'Failing pipelines', about: 'Your MRs whose latest pipeline failed.', kind: 'info', props: { title: sectionTitle } },
  DueSoon: { name: 'Due soon', about: 'Work items due soon, and overdue ones.', kind: 'info', props: { title: sectionTitle, days: { kind: 'int', min: 1, max: 90, fallback: 14 } } },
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
export type Layout = { v: 3; page: Page };

const MAX_NODES = 250;
const MAX_DEPTH = 10;
const ID = /^[A-Za-z][\w-]{0,79}$/;

// Checks a saved page. Unknown parts and props are dropped, limits are applied, and a My board button is
// put back if it went missing, so the editor can always be reached.
export function sanitize(input: unknown): Layout {
  const src = isObj(input) ? input : {};
  const pageIn = isObj(src.page) && Array.isArray(src.page.content) ? (src.page as Obj & { content: unknown[] }) : null;
  if (!pageIn) return defaultLayout();
  const seen = new Set<string>();
  const count: Record<string, number> = {};
  let total = 0;
  let imageBytes = 0;
  const pending: { props: Obj; key: string; spec: Extract<PropSpec, { kind: 'columnRef' }> }[] = [];

  function node(n: unknown, depth: number, allow?: readonly string[]): Node | null {
    if (!isObj(n) || typeof n.type !== 'string' || !Object.hasOwn(COMPONENTS, n.type) || !isObj(n.props)) return null;
    const spec = COMPONENTS[n.type];
    if (allow ? !allow.includes(n.type) : n.type === 'Column') return null;
    if (spec.max && (count[n.type] || 0) >= spec.max) return null;
    const id = n.props.id;
    if (typeof id !== 'string' || !ID.test(id) || seen.has(id) || total >= MAX_NODES || depth > MAX_DEPTH) return null;
    seen.add(id);
    total++;
    count[n.type] = (count[n.type] || 0) + 1;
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
        case 'rules': props[key] = rules(v); break;
        case 'sources': props[key] = sources(v); break;
        case 'cardParts': props[key] = cardParts(v); break;
        case 'links': props[key] = links(v); break;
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
        case 'slot': props[key] = (Array.isArray(v) ? v.slice(0, 60) : []).map((c) => node(c, depth + 1, p.allow)).filter((c): c is Node => !!c); break;
      }
    }
    return { type: n.type, props: props as Node['props'] };
  }

  const content = pageIn.content.slice(0, 80).map((n) => node(n, 0)).filter((n): n is Node => !!n);
  const layout: Layout = { v: 3, page: { root: { props: look(isObj(pageIn.root) ? pageIn.root.props : null) }, content } };
  // A review list points at a column of the board; one that no longer exists falls back to Review or the first column.
  const ids = new Set(columnsOf(layout).map((c) => c.id));
  for (const { props, key } of pending) if (!ids.has(props[key] as string) && props[key] !== 'urgent') props[key] = ids.has('review') ? 'review' : [...ids][0] || 'urgent';
  if (!count.MenuButton) {
    const header = content.find((n) => n.type === 'Header');
    const menu = { type: 'MenuButton', props: { id: freshId('MenuButton', seen), style: {}, label: 'My board', showLabel: true } };
    if (header) (header.props.items as Node[]).push(menu as Node);
    else content.unshift({ type: 'Header', props: { id: freshId('Header', seen), style: {}, sticky: true, items: [menu] } });
  }
  return layout;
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
const find = (layout: Layout, type: string): Node | null => {
  let hit: Node | null = null;
  walk(layout.page.content, (n) => { if (!hit && n.type === type) hit = n; });
  return hit;
};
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
  roles?: Partial<Record<string, boolean>>; issues?: { project?: string }[]; mrs?: { project?: string; state?: string; pipeline?: { status?: string } | null }[];
};
export function matches(card: CardLike, c: Condition): boolean {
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
    default: return false;
  }
}
const fits = (card: CardLike, col: ColumnProps) => (col.statuses.length ? col.statuses.includes(card.auto as Status) : card.auto !== 'urgent') && col.when.every((c) => matches(card, c));

export type Placement = { column: string; highlight: string | null; hidden: boolean };
// Where a card shows: where you moved it by hand, else the first column that fits it (columns with
// conditions are checked before plain ones), else the urgent row for urgent cards, else "Not in a column".
export function place(card: CardLike, layout: Layout): Placement {
  const cols = columnsOf(layout);
  const ids = new Set(cols.map((c) => c.id));
  let column: string;
  if (card.manual && card.column && (ids.has(card.column) || card.column === 'urgent')) column = card.column;
  else {
    const ordered = [...cols.filter((c) => c.when.length), ...cols.filter((c) => !c.when.length)];
    column = ordered.find((c) => fits(card, c))?.id || (card.auto === 'urgent' ? 'urgent' : 'tray');
  }
  const { rules: list } = boardOf(layout);
  const hl = list.find((r) => r.action === 'highlight' && matches(card, r));
  return { column, highlight: hl?.color || null, hidden: list.some((r) => r.action === 'hide' && matches(card, r)) };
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
const filterBar = (): Node => n('FilterBar', { items: [n('Search'), n('SeverityFilter'), n('SortSelect'), n('DoneToggle', { label: 'Done' }), n('HiddenToggle', { label: 'Hidden' })] });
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
};

// The board as it started, with fresh ids each time.
export function defaultLayout(template = 'classic'): Layout {
  return sanitize({ page: { root: { props: look(null) }, content: clone(TEMPLATES[template].content()) } });
}
