// The Puck setup: every part in shared/layout.ts COMPONENTS, with its settings fields and how it draws.
// The same setup draws the page normally (<Render>) and in the editor (<Puck>).
import { useEffect, type ComponentType, type ReactNode } from 'react';
import type { Config, Field } from '@puckeditor/core';
import * as L from '../../../shared/layout.ts';
import { BoardPart, ColumnPart, UrgentPart } from '../board/Board.tsx';
import * as Top from '../parts/TopParts.tsx';
import * as Sec from '../parts/Sections.tsx';
import * as F from './fields.tsx';
import { DesignsField, TemplatesField, ColumnSetsField } from './presets.tsx';

const RENDER: Record<string, ComponentType<any>> = {
  Group: Top.GroupPart, Header: Top.HeaderPart, FilterBar: Top.FilterBarPart, Brand: Top.BrandPart, Stats: Top.StatsPart,
  NotificationsButton: Top.NotificationsButtonPart, MentionsButton: Top.MentionsButtonPart, BacklogButton: Top.BacklogButtonPart,
  ReviewListButton: Top.ReviewListButtonPart, TrackButton: Top.TrackButtonPart, MenuButton: Top.MenuButtonPart, SyncButton: Top.SyncButtonPart,
  Search: Top.SearchPart, SeverityFilter: Top.SeverityFilterPart, SortSelect: Top.SortSelectPart, DoneToggle: Top.DoneTogglePart, HiddenToggle: Top.HiddenTogglePart,
  Board: BoardPart, Column: ColumnPart, Urgent: UrgentPart,
  Counters: Sec.CountersPart, Notifications: Sec.NotificationsPart, Mentions: Sec.MentionsPart, ReviewList: Sec.ReviewListPart,
  Pipelines: Sec.PipelinesPart, DueSoon: Sec.DueSoonPart, Notes: Sec.NotesPart, Links: Sec.LinksPart,
  Heading: Sec.HeadingPart, Text: Sec.TextPart, Spacer: Sec.SpacerPart,
};

const LABELS: Record<string, string> = {
  direction: 'Direction', gap: 'Space between', align: 'Line up', justify: 'Spread', wrap: 'Wrap onto new lines', items: 'Parts',
  sticky: 'Stay at the top when scrolling', name: 'Name', logo: 'Logo', needs: 'Need you', comments: 'New comments', pipelines: 'Failing pipelines',
  openMRs: 'Open MRs', label: 'Label', showLabel: 'Label on the button', placeholder: 'Hint text', tabs: 'Column tabs',
  title: 'Title', color: 'Color', unreadOnly: 'Unread only', pendingOnly: 'To do only', days: 'Days ahead', text: 'Text', sub: 'Subtitle', size: 'Size', line: 'Dividing line',
};
const ENUM_NAMES: Record<string, string> = { column: 'Stacked', row: 'Side by side', grid: 'Grid', between: 'Spread out', stretch: 'Stretch', xl: 'Extra large' };
const yesNo = (label: string): Field => ({ type: 'radio', label, options: [{ label: 'On', value: true }, { label: 'Off', value: false }] });

const custom = (label: string, render: (p: any) => ReactNode): Field => ({ type: 'custom', label, render: render as any });

function fieldFor(type: string, key: string, p: any): Field | null {
  const label = LABELS[key] || F.words(key);
  switch (p.kind) {
    case 'text': return { type: 'text', label };
    case 'longText': return { type: 'textarea', label };
    case 'enum': return { type: 'select', label, options: p.values.map((v: string) => ({ label: ENUM_NAMES[v] || F.words(v), value: v })) };
    case 'bool': return yesNo(label);
    case 'int': return { type: 'number', label: type === 'Group' ? 'Grid columns' : label, min: p.min, max: p.max };
    case 'color': return custom(label, F.ColorField(p.fallback));
    case 'statuses': return custom(label, F.StatusesField);
    case 'conditions': return custom('Only if', F.ConditionsField);
    case 'rules': return custom('Highlight and hide', F.RulesField);
    case 'sources': return custom('What the board tracks', F.SourcesField);
    case 'cardParts': return custom('Card details', F.CardPartsField);
    case 'links': return custom('Links', F.LinksField);
    case 'columnRef': return custom('Column', F.ColumnRefField);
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
    case 'statuses': case 'conditions': case 'rules': case 'links': case 'slot': return [];
    case 'sources': return L.sourcesOf(null);
    case 'cardParts': return Object.fromEntries(L.CARD_PARTS.map((k) => [k, true]));
    case 'columnRef': return 'review';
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
  Heading: { size: 'large' },
};

const CATEGORIES: Record<L.Kind, string> = { layout: 'Layout', top: 'Top bar', filter: 'Filters', board: 'Board', info: 'Sections' };

// The page as a whole: its design (theme, font, background, …) and the presets.
function PageRoot({ children, look }: { children: ReactNode; look: L.Look }) {
  useEffect(() => {
    const root = document.documentElement;
    for (const k of Object.keys(L.LOOK)) root.dataset[k === 'background' ? 'pageBg' : k] = (look as any)[k];
    root.style.setProperty('--accent', look.accent || L.DEFAULT_ACCENT);
    if (look.backgroundColor) root.style.setProperty('--page-bg', look.backgroundColor); else root.style.removeProperty('--page-bg');
  });
  return <div className="page-root">{children}</div>;
}

const lookFields: Record<string, Field> = Object.fromEntries([
  ...Object.entries(L.LOOK).map(([k, values]) => [k, { type: 'select', label: { textSize: 'Text size', background: 'Background pattern', gap: 'Space between parts' }[k] || F.words(k), options: values.map((v) => ({ label: F.words(v), value: v })) }]),
  ['accent', custom('Accent color', F.ColorField(L.DEFAULT_ACCENT))],
  ['backgroundColor', custom('Background color', ({ value, onChange }: any) => (
    <div className="ed-field ed-color"><F.ColorInput value={value} fallback="#0b0e14" onChange={onChange} /><span className="ed-color-name">Background color</span>{value && <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(null)}>Theme default</button>}</div>
  ))],
]);

export const config: Config = {
  categories: Object.fromEntries((Object.keys(CATEGORIES) as L.Kind[]).map((k) => [k, { title: CATEGORIES[k], components: Object.keys(L.COMPONENTS).filter((t) => L.COMPONENTS[t].kind === k) }])),
  root: {
    fields: { template: custom('Start from', TemplatesField), design: custom('Design', DesignsField), ...lookFields } as any,
    defaultProps: L.defaultLayout().page.root.props as any,
    render: ({ children, puck: _p, editMode: _e, ...look }: any) => <PageRoot look={look}>{children}</PageRoot>,
  },
  components: Object.fromEntries(Object.entries(L.COMPONENTS).map(([type, spec]) => {
    const fields: Record<string, Field> = {};
    for (const [key, p] of Object.entries(spec.props)) { const f = fieldFor(type, key, p); if (f) fields[key] = f; }
    if (type === 'Board') fields.columnSet = custom('Column sets', ColumnSetsField);
    // A column takes its look from the board; the rest each have their own design.
    if (type !== 'Column') fields.style = custom('Design', F.StyleField);
    const defaultProps: Record<string, unknown> = { style: {} };
    for (const [key, p] of Object.entries(spec.props)) defaultProps[key] = defaultFor(p);
    Object.assign(defaultProps, STARTERS[type]);
    const Comp = RENDER[type];
    return [type, {
      label: spec.name,
      // Parts draw their own box and take Puck's drag handle on it, so the editor shows the page as it is.
      inline: true,
      fields,
      defaultProps,
      // Every page keeps a way back into the editor.
      ...(type === 'MenuButton' ? { permissions: { delete: false, duplicate: false } } : {}),
      render: ({ puck, editMode: _e, columnSet: _c, ...props }: any) => <Comp {...props} puck={puck} />,
    }];
  })),
};
