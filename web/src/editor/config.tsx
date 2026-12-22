// The Puck setup: every part in shared/layout.ts COMPONENTS, with its settings fields and how it draws.
// The same setup draws the page normally (<Render>) and in the editor (<Puck>).
import { memo, useEffect, useRef, type ComponentType, type ReactNode } from 'react';
import type { Config, Field } from '@puckeditor/core';
import * as L from '../../../shared/layout.ts';
import { BoardPart, BoardViewPart, ColumnPart, UrgentPart } from '../board/Board.tsx';
import * as Top from '../parts/TopParts.tsx';
import * as Sec from '../parts/Sections.tsx';
import * as B from '../parts/Blocks.tsx';
import { ChartPart } from '../parts/Chart.tsx';
import { DueTimelinePart } from '../parts/DueTimeline.tsx';
import { WaitingOnPart } from '../parts/WaitingOn.tsx';
import { PinnedPart } from '../parts/Pinned.tsx';
import { ReleasesPart } from '../parts/Releases.tsx';
import { ActivityPart } from '../parts/Activity.tsx';
import { ProjectPipelinesPart } from '../parts/ProjectPipelines.tsx';
import { PartBoundary } from '../parts/Boundary.tsx';
import { useFillScreen } from '../parts/FillScreen.ts';
import * as F from './fields.tsx';
import { DesignsField, TemplatesField, ColumnSetsField } from './presets.tsx';

const RENDER: Record<string, ComponentType<any>> = {
  Group: Top.GroupPart, PageMenu: B.PageMenuPart, Header: Top.HeaderPart, FilterBar: Top.FilterBarPart, Brand: Top.BrandPart, Stats: Top.StatsPart,
  NotificationsButton: Top.NotificationsButtonPart, MentionsButton: Top.MentionsButtonPart, BacklogButton: Top.BacklogButtonPart,
  ReviewListButton: Top.ReviewListButtonPart, TrackButton: Top.TrackButtonPart, MenuButton: Top.MenuButtonPart, SyncButton: Top.SyncButtonPart,
  Search: Top.SearchPart, SeverityFilter: Top.SeverityFilterPart, PriorityFilter: Top.PriorityFilterPart, SortSelect: Top.SortSelectPart, DoneToggle: Top.DoneTogglePart, HiddenToggle: Top.HiddenTogglePart,
  Board: BoardPart, BoardView: BoardViewPart, Column: ColumnPart, Urgent: UrgentPart,
  Counters: Sec.CountersPart, Notifications: Sec.NotificationsPart, Mentions: Sec.MentionsPart, ReviewList: Sec.ReviewListPart,
  Pipelines: Sec.PipelinesPart, DueSoon: Sec.DueSoonPart, CardList: Sec.CardListPart, Counter: Sec.CounterPart, Chart: ChartPart, DueTimeline: DueTimelinePart, WaitingOn: WaitingOnPart, Pinned: PinnedPart, Releases: ReleasesPart, ProjectPipelines: ProjectPipelinesPart, Activity: ActivityPart, Notes: Sec.NotesPart, Links: Sec.LinksPart,
  Heading: Sec.HeadingPart, Text: Sec.TextPart, Spacer: Sec.SpacerPart,
  Split: B.SplitPart, Box: B.BoxPart, Columns: B.ColumnsPart, Tabs: B.TabsPart, Fold: B.FoldPart, Image: B.ImagePart, Icon: B.IconPart, LinkButton: B.LinkButtonPart,
  Badge: B.BadgePart, Callout: B.CalloutPart, Quote: B.QuotePart, Code: B.CodePart, List: B.ListPart, Table: B.TablePart, Markdown: B.MarkdownPart, Progress: B.ProgressPart,
};

const LABELS: Record<string, string> = {
  direction: 'Direction', gap: 'Space between', align: 'Line up', justify: 'Spread', wrap: 'Wrap onto new lines', items: 'Parts',
  sticky: 'Stay at the top when scrolling', name: 'Name', logo: 'Logo', needs: 'Need you', comments: 'New comments', pipelines: 'Failing pipelines',
  openMRs: 'Open MRs', label: 'Label', showLabel: 'Label on the button', placeholder: 'Hint text', tabs: 'Column tabs',
  title: 'Title', color: 'Color', unreadOnly: 'Unread only', pendingOnly: 'To do only', days: 'Days ahead', text: 'Text', sub: 'Subtitle', size: 'Size', line: 'Dividing line',
  count: 'How many', widths: 'Widths', c1: 'Area 1', c2: 'Area 2', c3: 'Area 3', c4: 'Area 4', tab1: 'Tab 1 name', tab2: 'Tab 2 name', tab3: 'Tab 3 name', tab4: 'Tab 4 name',
  open: 'Open at first', alt: 'Description (for screen readers)', caption: 'Caption', fit: 'Fit', icon: 'Icon', action: 'When clicked', url: 'Web link (https://…)',
  icons: 'Show icons', sort: 'Order', fields: 'What the table shows', kinds: 'What to show', bots: 'Include bots', limit: 'How many before "Show all"', empty: 'When nothing matches', follow: 'Follow the search and filters', what: 'What to count', groupBy: 'One bar or slice for each', prefix: 'Label starts with', range: 'How far ahead', mode: 'Who is waiting', warnAt: 'Amber at (0 = never)', alertAt: 'Red at (0 = never)', phoneTop: 'On phones, show at the top while it has cards', at: 'Left side width (%)', scroll: 'Scrolling', phoneFirst: 'On phones and small tablets, first', left: 'Left side', right: 'Right side', look: 'Look', tone: 'Tone', by: 'Who said it', listStyle: 'Kind', header: 'First row is the header', value: 'Done so far', max: 'Goal',
};
const PAGE_MENU_LOOKS: Record<string, string> = { sidebar: 'Sidebar (stacked)', tabs: 'Tabs (side by side)' };
const GROUP_NAMES: Record<string, string> = { column: 'Column', project: 'Project', severity: 'Severity', milestone: 'Milestone', label: 'Label starting with…' };
const WAIT_NAMES: Record<string, string> = { others: "I'm waiting on others", me: 'Others are waiting on me' };
const COUNT_NAMES: Record<string, string> = { cards: 'Cards', mrs: 'Open MRs on them', issues: 'Open work items on them' };
const ENUM_NAMES: Record<string, string> = {
  column: 'Stacked', row: 'Side by side', grid: 'Grid', between: 'Spread out', stretch: 'Stretch', xl: 'Extra large',
  equal: 'Equal', wideLeft: 'First one wider', wideRight: 'Last one wider', contain: 'Whole picture', cover: 'Fill the space',
  link: 'Open a web link', notifications: 'Open notifications', mentions: 'Open mentions', backlog: 'Open backlog', reviewList: 'Open review list',
  track: 'Track an item', myBoard: 'Open My board', sync: 'Sync now', checklist: 'Checklist',
  page: 'With the page', each: 'Each side on its own', left: 'Left side', right: 'Right side',
  rows: 'Compact rows', cards: 'Full cards', table: 'Table', board: 'Same as the board', due: 'Due date, soonest first', updated: 'Last updated first', severity: 'Highest severity first',
};
const yesNo = (label: string): Field => ({ type: 'radio', label, options: [{ label: 'On', value: true }, { label: 'Off', value: false }] });

const custom = (label: string, render: (p: any) => ReactNode): Field => ({ type: 'custom', label, render: render as any });

function fieldFor(type: string, key: string, p: any): Field | null {
  const label = (type === 'Releases' && key === 'days' ? 'Days a finished release stays' : LABELS[key]) || F.words(key);
  switch (p.kind) {
    case 'text': return { type: 'text', label };
    case 'longText': return { type: 'textarea', label };
    case 'enum': return { type: 'select', label, options: p.values.map((v: string) => ({ label: key === 'icon' && v === 'none' ? 'No icon' : key === 'action' && v === 'page' ? 'Open a page of this board' : (type === 'PageMenu' && PAGE_MENU_LOOKS[v]) || (key === 'what' && COUNT_NAMES[v]) || (key === 'groupBy' && GROUP_NAMES[v]) || (key === 'range' && `${v} days`) || (key === 'mode' && WAIT_NAMES[v]) || ENUM_NAMES[v] || F.words(v), value: v })) };
    case 'bool': return yesNo(label);
    case 'int': return { type: 'number', label: type === 'Group' ? 'Grid columns' : label, min: p.min, max: p.max };
    case 'color': return custom(label, F.ColorField(p.fallback));
    case 'statuses': return custom(label, F.StatusesField);
    case 'conditions': return custom('Only if', F.ConditionsField);
    case 'filter': return custom('Only if', F.SectionConditionsField);
    case 'picks': return custom(label, F.PicksField(p.values));
    case 'rules': return custom('Highlight and hide', F.RulesField);
    case 'sources': return custom('What the board tracks', F.SourcesField);
    case 'cardParts': return custom('Card details', F.CardPartsField);
    case 'links': return custom('Links', F.LinksField);
    case 'pins': return custom('Cards', F.PinsField);
    case 'projects': return custom('Projects', F.ProjectsField);
    case 'columnRef': return custom('Column', F.ColumnRefField);
    case 'pageRef': return custom('Page', F.PageRefField);
    case 'url': return { type: 'text', label };
    case 'image': return custom('Picture', F.ImageField);
    // Columns go only in the board, and only columns go there.
    case 'slot': return { type: 'slot', label: type === 'Board' ? 'Columns' : 'Parts', ...(p.allow ? { allow: [...p.allow] } : { disallow: ['Column'] }) } as Field;
    default: return null;
  }
}

function defaultFor(p: any): unknown {
  switch (p.kind) {
    case 'text': return p.fallback || '';
    case 'longText': return '';
    case 'enum': return p.values[0];
    case 'bool': return p.fallback;
    case 'int': return p.fallback;
    case 'color': return p.fallback;
    case 'statuses': case 'conditions': case 'filter': case 'rules': case 'links': case 'pins': case 'projects': case 'slot': return [];
    case 'picks': return [...p.fallback];
    case 'sources': return L.sourcesOf(null);
    case 'cardParts': return Object.fromEntries(L.CARD_PARTS.map((k) => [k, true]));
    case 'columnRef': return 'review';
    case 'pageRef': return 'home';
    case 'url': case 'image': return '';
    default: return null;
  }
}

const strip = (nodes: L.Node[]): any[] => nodes.map(({ type, props: { id: _id, ...rest } }) => ({ type, props: rest }));
// A new part starts with sensible content: a new board gets the usual five columns, a new top bar the board's name.
const STARTERS: Record<string, Record<string, unknown>> = {
  Board: { columns: strip(L.defaultColumns()) },
  Urgent: { title: 'Urgent', color: L.DEFAULT_COLORS.urgent },
  Header: { items: [{ type: 'Brand', props: { name: 'Sprint Board', logo: true, style: {} } }] },
  Group: { direction: 'row' },
  BoardView: { style: { height: 'screen' } },
  Heading: { size: 'large' },
  Box: { title: 'Box', items: [{ type: 'Text', props: { text: 'Put anything in here.', title: '', style: {} } }] },
  Callout: { title: 'Heads up', text: 'Something worth knowing.' },
  Quote: { text: 'Make it work, make it right, make it fast.', by: 'Kent Beck' },
  Code: { label: 'Terminal', text: 'npm run build' },
  List: { title: 'To do', listStyle: 'checklist', items: '[ ] First thing\n[ ] Second thing' },
  Table: { title: 'Table', text: 'Name | Owner | Due\nRelease | Me | Friday' },
  Markdown: { text: '### Hello\nWrite **bold**, *italic*, `code` and [links](https://example.com).\n\n- one\n- two' },
  LinkButton: { label: 'Open', look: 'primary' },
  Counter: { label: 'severity 4+ open', when: [{ field: 'severity', op: 'atLeast', value: '4' }], warnAt: 1, alertAt: 3 },
};

const CATEGORIES: Record<L.Kind, string> = { layout: 'Layout', basic: 'Building blocks', top: 'Top bar', filter: 'Filters', board: 'Board', data: 'Data', info: 'Sections' };

// Puck makes new components for the slots inside a slot each time that slot draws, so on the page (not in the
// editor) a slot draws again only when what it is given changes.
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && Object.getPrototypeOf(v) === Object.prototype;
function sameProps(a: Record<string, unknown>, b: Record<string, unknown>, nested = true): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k], b[k]) || (nested && k === 'style' && isPlain(a[k]) && isPlain(b[k]) && sameProps(a[k], b[k], false)));
}
const steady = new WeakMap<object, ComponentType<any>>();
function steadySlots(props: Record<string, unknown>, slots: string[]) {
  const out = { ...props };
  for (const key of slots) {
    const slot = props[key];
    if (typeof slot !== 'function') continue;
    if (!steady.has(slot)) steady.set(slot, memo(slot as ComponentType<any>, (a, b) => sameProps(a, b)));
    out[key] = steady.get(slot);
  }
  return out;
}

// The page as a whole: its design (theme, font, background, …) and the presets.
function PageRoot({ children, look, editing }: { children: ReactNode; look: L.Look; editing: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useFillScreen(ref, editing);
  useEffect(() => {
    const root = document.documentElement;
    for (const k of Object.keys(L.LOOK)) root.dataset[k === 'background' ? 'pageBg' : k] = (look as any)[k];
    root.dataset.theme = L.isLight(look.theme) ? 'light' : 'dark';
    if (look.theme === 'dark' || look.theme === 'light') delete root.dataset.palette; else root.dataset.palette = look.theme;
    root.style.setProperty('--accent', look.accent || L.DEFAULT_ACCENT);
    if (look.backgroundColor) root.style.setProperty('--page-bg', look.backgroundColor); else root.style.removeProperty('--page-bg');
  });
  // On phones the urgent row moves up while it has cards: under the top bar (TopParts HeaderPart), or here if there is none.
  return <div ref={ref} className="page-root"><div id="phone-top-page" className="phone-top" />{children}</div>;
}

const lookFields: Record<string, Field> = Object.fromEntries([
  ...Object.entries(L.LOOK).map(([k, values]) => [k, { type: 'select', label: { textSize: 'Font size', background: 'Background pattern', gap: 'Space between parts' }[k] || F.words(k), options: k === 'textSize' ? L.TEXT_SIZES.map((s) => ({ label: `${F.words(s.value)} (${s.percent}%)`, value: s.value })) : values.map((v) => ({ label: v === 'contrast' ? 'High contrast' : F.words(v), value: v })) }]),
  ['accent', custom('Accent color', F.ColorField(L.DEFAULT_ACCENT))],
  ['backgroundColor', custom('Background color', ({ value, onChange }: any) => (
    <div className="ed-field ed-color"><F.ColorInput value={value} fallback="#0b0e14" onChange={onChange} /><span className="ed-color-name">Background color</span>{value && <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(null)}>Theme default</button>}</div>
  ))],
  ['timeZone', custom('Time zone', F.TimeZoneField)],
]);

export const config: Config = {
  // "Board" in the list is the BoardView part, which becomes the board itself on a site without one (Editor.tsx).
  categories: {
    ...Object.fromEntries((Object.keys(CATEGORIES) as L.Kind[]).map((k) => [k, { title: CATEGORIES[k], components: Object.keys(L.COMPONENTS).filter((t) => L.COMPONENTS[t].kind === k && t !== 'Board') }])),
    other: { visible: false },
  },
  root: {
    fields: { template: custom('Start from', TemplatesField), design: custom('Design', DesignsField), ...lookFields } as any,
    defaultProps: L.defaultLayout().page.root.props as any,
    render: ({ children, puck, editMode: _e, ...look }: any) => <PageRoot look={look} editing={!!puck?.isEditing}>{children}</PageRoot>,
  },
  components: Object.fromEntries(Object.entries(L.COMPONENTS).map(([type, spec]) => {
    const fields: Record<string, Field> = {};
    for (const [key, p] of Object.entries(spec.props)) { const f = fieldFor(type, key, p); if (f) fields[key] = f; }
    if (type === 'BoardView') fields.about = custom('About', F.BoardPlaceField);
    if (type === 'Board') fields.columnSet = custom('Column sets', ColumnSetsField);
    // A column takes its look from the board; the rest each have their own design.
    if (type !== 'Column') fields.style = custom('Design', F.StyleField);
    const defaultProps: Record<string, unknown> = { style: {} };
    for (const [key, p] of Object.entries(spec.props)) defaultProps[key] = defaultFor(p);
    Object.assign(defaultProps, STARTERS[type]);
    const Comp = RENDER[type];
    const slots = Object.keys(spec.props).filter((key) => spec.props[key].kind === 'slot');
    return [type, {
      label: spec.name,
      // Parts draw their own box and take Puck's drag handle on it, so the editor shows the page as it is.
      inline: true,
      fields,
      defaultProps,
      // The label prefix only matters when a chart groups by label.
      ...(type === 'Chart' ? { resolveFields: (data: any) => { const { prefix, ...rest } = fields; return data.props.groupBy === 'label' ? fields : rest; } } : {}),
      ...(type === 'Board' || type === 'BoardView' ? { permissions: { duplicate: false } } : {}),
      // Every page keeps a way back into the editor.
      ...(type === 'MenuButton' ? { permissions: { delete: false, duplicate: false } } : {}),
      render: ({ puck, editMode: _e, columnSet: _c, ...props }: any) => <PartBoundary type={type} p={{ ...props, puck }} draw={() => <Comp {...(puck?.isEditing ? props : steadySlots(props, slots))} puck={puck} />} />,
    }];
  })),
};
