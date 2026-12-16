// The editor's own settings fields, for the props Puck has no field for: statuses, conditions, rules,
// what the board tracks, card details, links, colors and each part's design.
import { useState, type ReactNode } from 'react';
import * as L from '../../../shared/layout.ts';
import { findPinned, searchPins } from '../../../shared/pins.ts';
import { projectsOf } from '../../../shared/pipelines.ts';
import { S, columnMeta, layoutNow } from '../store.ts';
import { cx, shortProject, shortRef } from '../lib/util.tsx';

type FieldProps<T> = { value: T; onChange: (v: T) => void; readOnly?: boolean; field?: { label?: string } };

// "twoThirds" → "Two thirds"
export const words = (s: string) => {
  const t = s.replace(/([A-Z])/g, ' $1').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const Label = ({ children }: { children: ReactNode }) => <div className="ed-label">{children}</div>;

export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || '';

// Which day it is for due dates and the board's history. Empty until the first save, which fills in this browser's.
export function TimeZoneField({ value, onChange }: FieldProps<string>) {
  const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') || [];
  const list = value && !zones.includes(value) ? [value, ...zones] : zones;
  return (
    <div className="ed-row">
      <label className="ed-label" htmlFor="ed-time-zone">Time zone</label>
      <select id="ed-time-zone" value={value || ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">This browser's ({(browserZone() || 'UTC').replace(/_/g, ' ')})</option>
        {list.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
      </select>
      <div className="ed-sub">When a new day starts, for due dates and the board's history.</div>
    </div>
  );
}

export function ColorInput({ value, onChange, fallback }: { value: string | undefined | null; onChange: (v: string) => void; fallback: string }) {
  return <input type="color" value={value || fallback} onChange={(e) => onChange(e.target.value)} />;
}

export const ColorField = (fallback: string) => ({ value, onChange, field }: FieldProps<string>) => (
  <label className="ed-field ed-color"><ColorInput value={value} onChange={onChange} fallback={fallback} /><span className="ed-color-name">{field?.label || 'Color'}</span><code>{value || fallback}</code></label>
);

export function StatusesField({ value = [], onChange }: FieldProps<L.Status[]>) {
  const toggle = (st: L.Status, on: boolean) => onChange(L.STATUSES.filter((x) => (x === st ? on : value.includes(x))));
  return (
    <div className="ed-row">
      <div className="ed-label">Statuses it shows</div>
      <div className="ed-chips">{L.STATUSES.map((st) => (
        <label key={st} className="ed-chip"><input type="checkbox" checked={value.includes(st)} onChange={(e) => toggle(st, e.target.checked)} />{L.META[st].title}</label>
      ))}</div>
      <div className="ed-sub">{value.length ? '' : 'None ticked: every status except Urgent.'}</div>
    </div>
  );
}

// Rules for the board's own columns can't ask which column a card is in.
const BOARD_FIELDS = (Object.keys(L.FIELDS) as L.Field[]).filter((f) => !L.SECTION_ONLY.includes(f));
const PLACEHOLDERS: Partial<Record<L.Field, string>> = { label: 'e.g. Type::Bug', milestone: 'e.g. Sprint 12' };

function ConditionEditor({ c, onChange, onRemove, fields = BOARD_FIELDS }: { c: L.Condition; onChange: (c: L.Condition) => void; onRemove: () => void; fields?: L.Field[] }) {
  const ops = L.FIELDS[c.field];
  const values = L.VALUES[c.field];
  const setField = (field: L.Field) => onChange({ field, op: L.FIELDS[field][0], value: L.VALUES[field]?.[0] || (field === 'column' ? L.columnsOf(layoutNow())[0]?.id || 'urgent' : '') });
  const valueName = (v: string) => (c.field === 'status' ? L.META[v as L.Status].title : L.VALUE_NAMES[c.field]?.[v] || v);
  const cols = columnMeta();
  const columnSelect = c.field === 'column' && (
    <select value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })} aria-label="Value">
      {!cols[c.value] && <option value={c.value}>{c.value || 'Pick a column'}</option>}
      {Object.entries(cols).map(([id, m]) => <option key={id} value={id}>{m.title}</option>)}
    </select>
  );
  return (
    <div className="ed-cond">
      <select value={c.field} onChange={(e) => setField(e.target.value as L.Field)} aria-label="What to check">
        {fields.map((f) => <option key={f} value={f}>{L.FIELD_NAMES[f] || words(f)}</option>)}
      </select>
      {ops.length > 1 && <select value={c.op} onChange={(e) => onChange({ ...c, op: e.target.value })} aria-label="How">{ops.map((o) => <option key={o} value={o}>{o === 'atLeast' ? 'is at least' : o}</option>)}</select>}
      {columnSelect || (values
        ? <select value={c.value} onChange={(e) => onChange({ ...c, value: e.target.value })} aria-label="Value">{values.map((v) => <option key={v} value={v}>{valueName(v)}</option>)}</select>
        : <input type="text" value={c.value} maxLength={80} placeholder={PLACEHOLDERS[c.field] || ''} onChange={(e) => onChange({ ...c, value: e.target.value })} aria-label="Value" />)}
      <button type="button" className="btn btn-sm btn-ghost" title="Remove" onClick={onRemove}>✕</button>
    </div>
  );
}
const newCondition = (): L.Condition => ({ field: 'label', op: 'is', value: '' });
const replace = <T,>(list: T[], i: number, v: T) => list.map((x, j) => (j === i ? v : x));

const ALL_FIELDS = Object.keys(L.FIELDS) as L.Field[];

export function ConditionsField({ value = [], onChange }: FieldProps<L.Condition[]>) {
  return <Conditions value={value} onChange={onChange} fields={BOARD_FIELDS} none="No conditions: every card with these statuses." />;
}
export function SectionConditionsField({ value = [], onChange }: FieldProps<L.Condition[]>) {
  return <Conditions value={value} onChange={onChange} fields={ALL_FIELDS} none="No conditions: every card on the board." />;
}
function Conditions({ value, onChange, fields, none }: { value: L.Condition[]; onChange: (v: L.Condition[]) => void; fields: L.Field[]; none: string }) {
  return (
    <div className="ed-row">
      <div className="ed-label">Only if</div>
      {value.map((c, i) => <ConditionEditor key={i} c={c} fields={fields} onChange={(v) => onChange(replace(value, i, v))} onRemove={() => onChange(value.filter((_, j) => j !== i))} />)}
      <div className="ed-sub">{value.length ? 'A card shows here only when all of these are true.' : none}</div>
      {value.length < 8 && <button type="button" className="btn btn-sm ed-cond-add" onClick={() => onChange([...value, newCondition()])}>+ Add condition</button>}
    </div>
  );
}

const PICK_NAMES: Record<string, string> = { ref: 'Ref', mrs: 'MRs', updated: 'Last updated', moves: 'Column changes', finished: 'Finished work', changes: 'Other changes' };
// Tick the ones to show; they keep the order of the list.
export const PicksField = (values: readonly string[]) => function Picks({ value = [], onChange, field }: FieldProps<string[]>) {
  const toggle = (v: string, on: boolean) => { const next = values.filter((x) => (x === v ? on : value.includes(x))); if (next.length) onChange(next); };
  return (
    <div className="ed-row">
      <div className="ed-label">{field?.label}</div>
      <div className="ed-chips">{values.map((v) => (
        <label key={v} className="ed-chip"><input type="checkbox" checked={value.includes(v)} onChange={(e) => toggle(v, e.target.checked)} />{PICK_NAMES[v] || words(v)}</label>
      ))}</div>
    </div>
  );
};

export function RulesField({ value = [], onChange }: FieldProps<L.Rule[]>) {
  return (
    <div className="ed-row">
      <div className="ed-label">Highlight and hide</div>
      {value.map((r, i) => (
        <div key={i} className="ed-rule">
          <div className="ed-cond">
            <select value={r.action} onChange={(e) => onChange(replace(value, i, { ...r, action: e.target.value as 'highlight' | 'hide' }))} aria-label="Action">
              <option value="highlight">Highlight</option><option value="hide">Hide</option>
            </select>
            {r.action === 'highlight' && <ColorInput value={r.color} fallback="#f5b454" onChange={(color) => onChange(replace(value, i, { ...r, color }))} />}
            <span>cards where</span>
          </div>
          <ConditionEditor c={r} onChange={(c) => onChange(replace(value, i, { ...r, ...c }))} onRemove={() => onChange(value.filter((_, j) => j !== i))} />
        </div>
      ))}
      {!value.length && <div className="ed-sub">For example, highlight cards with the label Type::Bug, or hide ones from a project.</div>}
      {value.length < 30 && <button type="button" className="btn btn-sm ed-cond-add" onClick={() => onChange([...value, { ...newCondition(), action: 'highlight', color: '#f5b454' }])}>+ Add rule</button>}
    </div>
  );
}

const SOURCE_NAMES: Record<string, string> = {
  assigned: 'Work items assigned to you', createdIssues: 'Work items you created', assignedMRs: 'MRs assigned to you',
  wroteMRs: 'MRs you wrote', reviewing: 'MRs you review',
};
export function SourcesField({ value, onChange }: FieldProps<L.Sources>) {
  const v = value || ({ labels: [] } as unknown as L.Sources);
  const labels = v.labels || [];
  const setLabel = (i: number, patch: Partial<L.LabelSource>) => onChange({ ...v, labels: replace(labels, i, { ...labels[i], ...patch }) });
  return (
    <div className="ed-row">
      <div className="ed-label">What the board tracks</div>
      {L.SOURCES.map((k) => <label key={k} className="ed-check"><input type="checkbox" checked={!!v[k]} onChange={(e) => onChange({ ...v, [k]: e.target.checked })} />{SOURCE_NAMES[k]}</label>)}
      <div className="ed-label">Labels you follow</div>
      {labels.map((l, i) => (
        <div key={i} className="ed-cond">
          <input type="text" value={l.label} placeholder="Label, e.g. Team::Payments" maxLength={100} onChange={(e) => setLabel(i, { label: e.target.value })} aria-label="Label" />
          <select value={l.kind} onChange={(e) => setLabel(i, { kind: e.target.value as L.LabelSource['kind'] })} aria-label="On">
            <option value="both">Work items and MRs</option><option value="issues">Work items</option><option value="mrs">MRs</option>
          </select>
          <select value={l.scope} onChange={(e) => setLabel(i, { scope: e.target.value as L.LabelSource['scope'] })} aria-label="Where">
            <option value="anywhere">Anywhere</option><option value="project">In a project</option><option value="group">In a group</option>
          </select>
          {l.scope !== 'anywhere' && <input type="text" value={l.path} placeholder="group/project" maxLength={200} onChange={(e) => setLabel(i, { path: e.target.value })} aria-label="Path" />}
          <button type="button" className="btn btn-sm btn-ghost" title="Remove" onClick={() => onChange({ ...v, labels: labels.filter((_, j) => j !== i) })}>✕</button>
        </div>
      ))}
      {labels.length < 5 && <button type="button" className="btn btn-sm ed-cond-add" onClick={() => onChange({ ...v, labels: [...labels, { label: '', scope: 'anywhere', path: '', kind: 'both' }] })}>+ Follow a label</button>}
    </div>
  );
}

const PART_NAMES: Record<string, string> = { project: 'Work item and project', priority: 'Severity and priority', mrs: 'Merge requests', lastComment: 'Latest comment', reason: 'Why it is in its column', time: 'Last updated' };
export function CardPartsField({ value, onChange }: FieldProps<L.CardParts>) {
  const v = value || ({} as L.CardParts);
  return (
    <div className="ed-row">
      <div className="ed-label">Card details</div>
      {L.CARD_PARTS.map((k) => <label key={k} className="ed-check"><input type="checkbox" checked={v[k] !== false} onChange={(e) => onChange({ ...v, [k]: e.target.checked })} />{PART_NAMES[k]}</label>)}
    </div>
  );
}

export function LinksField({ value = [], onChange }: FieldProps<{ title: string; url: string }[]>) {
  return (
    <div className="ed-row">
      <div className="ed-label">Links</div>
      {value.map((l, i) => (
        <div key={i} className="ed-cond">
          <input type="text" value={l.title} placeholder="Name" maxLength={60} onChange={(e) => onChange(replace(value, i, { ...l, title: e.target.value }))} aria-label="Name" />
          <input type="text" value={l.url} placeholder="https://…" maxLength={500} onChange={(e) => onChange(replace(value, i, { ...l, url: e.target.value }))} aria-label="Address" />
          <button type="button" className="btn btn-sm btn-ghost" title="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}>✕</button>
        </div>
      ))}
      <div className="ed-sub">Only http and https addresses are kept.</div>
      {value.length < 30 && <button type="button" className="btn btn-sm ed-cond-add" onClick={() => onChange([...value, { title: '', url: '' }])}>+ Add link</button>}
    </div>
  );
}

// Picks cards from the board by number, words or a pasted link.
export function PinsField({ value = [], onChange }: FieldProps<string[]>) {
  const [query, setQuery] = useState('');
  const cards = S.board?.cards || [];
  const found = searchPins<any>(cards, query, value);
  const card = new Map(findPinned<any>(cards, value).map((p) => [p.ref, p.card]));
  const add = (ref: string) => { onChange([...value, ref]); setQuery(''); };
  return (
    <div className="ed-row">
      <Label>Cards</Label>
      {value.map((ref, i) => (
        <div key={ref} className="ed-cond ed-pin">
          <span className="ed-pin-name" title={ref}><b>{shortRef(ref)}</b> {card.get(ref)?.title || 'Not on your board any more'}</span>
          <button type="button" className="btn btn-sm btn-ghost" title="Move up" aria-label={`Move ${ref} up`} disabled={!i} onClick={() => onChange([...value.slice(0, i - 1), ref, value[i - 1], ...value.slice(i + 1)])}>↑</button>
          <button type="button" className="btn btn-sm btn-ghost" title="Remove" aria-label={`Remove ${ref}`} onClick={() => onChange(value.filter((r) => r !== ref))}>✕</button>
        </div>
      ))}
      {value.length >= L.MAX_PINS ? <div className="ed-sub">That's all {L.MAX_PINS}. Remove one to pin another.</div> : (
        <>
          <div className="ed-cond"><input type="text" value={query} placeholder="#12, !34, a title or a link" aria-label="Find a card to pin" onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) { e.preventDefault(); add(found[0].ref); } }} /></div>
          {query.trim() && (found.length
            ? <ul className="ed-found">{found.map((f) => <li key={f.ref}><button type="button" onClick={() => add(f.ref)}><b>{shortRef(f.ref)}</b> {f.title}</button></li>)}</ul>
            : <div className="ed-sub">No other card on your board matches.</div>)}
        </>
      )}
    </div>
  );
}

// Projects from the board or typed by path, each with its branch. The same project can be there twice, for two branches.
export function ProjectsField({ value = [], onChange }: FieldProps<L.ProjectBranch[]>) {
  const [query, setQuery] = useState('');
  const open = new Set(value.filter((p) => !p.branch).map((p) => p.path));
  const typed = query.trim().replace(/^https?:\/\/[^/]+\//, '').replace(/\/-\/.*$/, '').replace(/\/$/, '');
  const known = projectsOf(S.board?.cards || []).filter((p) => !open.has(p) && p.toLowerCase().includes(typed.toLowerCase())).slice(0, 8);
  const isPath = /^\w[\w.-]*(\/\w[\w.-]*)+$/.test(typed) && !open.has(typed);
  const found = isPath && !known.includes(typed) ? [...known, typed] : known;
  const add = (path: string) => { onChange([...value, { path, branch: '' }]); setQuery(''); };
  return (
    <div className="ed-row">
      <Label>Projects</Label>
      {!value.length && <div className="ed-sub">The projects your cards come from, on their default branch. Add some to choose your own.</div>}
      {value.map((p, i) => (
        <div key={i} className="ed-cond ed-project">
          <span className="ed-pin-name" title={p.path}><b>{shortProject(p.path)}</b></span>
          <button type="button" className="btn btn-sm btn-ghost" title="Move up" aria-label={`Move ${p.path} up`} disabled={!i} onClick={() => onChange([...value.slice(0, i - 1), p, value[i - 1], ...value.slice(i + 1)])}>↑</button>
          <button type="button" className="btn btn-sm btn-ghost" title="Remove" aria-label={`Remove ${p.path}`} onClick={() => onChange(value.filter((_, n) => n !== i))}>✕</button>
          <input type="text" value={p.branch} placeholder="Default branch" aria-label={`Branch of ${p.path}`} onChange={(e) => onChange(value.map((x, n) => (n === i ? { ...x, branch: e.target.value } : x)))} />
        </div>
      ))}
      {value.length >= L.MAX_PROJECTS ? <div className="ed-sub">That's all {L.MAX_PROJECTS}. Remove one to add another.</div> : (
        <>
          <div className="ed-cond"><input type="text" value={query} placeholder="group/project or a link" aria-label="Find a project to add" onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && found.length) { e.preventDefault(); add(isPath ? typed : found[0]); } }} /></div>
          {found.length > 0 ? <ul className="ed-found">{found.map((path) => <li key={path}><button type="button" title={path} onClick={() => add(path)}><b>{shortProject(path)}</b></button></li>)}</ul>
            : typed && <div className="ed-sub">{open.has(typed) ? 'Already here. Give it a branch first to add it again.' : 'Type the whole path, such as group/project.'}</div>}
        </>
      )}
    </div>
  );
}

// On a page that shows the board without being its own page: where to change it.
export function BoardPlaceField() {
  const layout = layoutNow();
  const home = L.allPages(layout).find((p) => { let yes = false; L.walk(p.page.content, (n) => { if (n.type === 'Board') yes = true; }); return yes; });
  return <div className="ed-row"><Label>Same board</Label><div className="ed-sub">This is the board from the page "{home?.name || 'Home'}". Change its columns, rules and what it tracks there, and it changes here too. If you remove it there, it moves to this page with everything it has.</div></div>;
}

// One of the board's pages, by id (the address can change when a page is renamed).
export function PageRefField({ value, onChange }: FieldProps<string>) {
  const pages = L.allPages(layoutNow());
  return (
    <label className="ed-field"><span className="ed-color-name">Page</span>
      <select value={pages.some((p) => p.id === value) ? value : 'home'} onChange={(e) => onChange(e.target.value)}>{pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
    </label>
  );
}

export function ColumnRefField({ value, onChange }: FieldProps<string>) {
  const meta = columnMeta();
  const ids = Object.keys(meta).filter((k) => k !== 'tray');
  return (
    <label className="ed-field"><span className="ed-color-name">Column</span>
      <select value={ids.includes(value) ? value : ids[0]} onChange={(e) => onChange(e.target.value)}>{ids.map((k) => <option key={k} value={k}>{meta[k].title}</option>)}</select>
    </label>
  );
}

// ---------- a part's own design ----------

const STYLE_GROUPS: [string, (keyof typeof L.STYLE)[]][] = [
  ['Size', ['width', 'height']],
  ['Frame', ['border', 'corners', 'shadow', 'padding']],
  ['Text', ['title', 'titleSize', 'textSize', 'align']],
  ['Show on', ['show']],
];
const STYLE_NAMES: Record<string, string> = { title: 'Title', titleSize: 'Title size', textSize: 'Text size', show: 'Screens', padding: 'Space inside' };
const DEFAULT_NAMES: Record<string, string> = { title: 'Shown', show: 'Every screen', width: 'Automatic', height: 'Automatic', border: 'Normal', corners: 'Page default', shadow: 'Normal', padding: 'Normal', titleSize: 'Normal', textSize: 'Normal', align: 'Left' };
const VALUE_NAMES: Record<string, string> = { wide: 'Wide screens only', phone: 'Phones only', screen: 'Fill the screen', fill: 'Fill the space', hidden: 'Hidden' };

// A named size and a dragged one replace each other: picking one clears the other.
const SIZE_PAIR: Record<string, string> = { width: 'cols', height: 'heightPx', cols: 'width', heightPx: 'height' };

export function StyleField({ value, onChange }: FieldProps<L.Style>) {
  const v = value || {};
  const put = (k: string, x: string | number) => {
    const next: Record<string, unknown> = { ...v };
    if (x !== '' && x !== 0) { next[k] = x; if (SIZE_PAIR[k]) delete next[SIZE_PAIR[k]]; } else delete next[k];
    onChange(next as L.Style);
  };
  const num = (k: 'cols' | 'heightPx', label: string, hint: string) => {
    const [min, max] = L.STYLE_NUMBERS[k];
    return (
      <label className="ed-field"><span className="ed-color-name">{label}</span>
        <input type="number" min={min} max={max} step={k === 'cols' ? 1 : 10} placeholder={hint} value={v[k] ?? ''}
          onChange={(e) => { const n = Math.round(Number(e.target.value)); put(k, e.target.value === '' ? '' : Math.min(max, Math.max(min, n))); }} />
      </label>
    );
  };
  return (
    <div className="ed-row ed-style">
      {STYLE_GROUPS.map(([group, keys]) => (
        <div key={group} className="ed-style-group">
          <Label>{group}</Label>
          {keys.map((k) => (
            <label key={k} className="ed-field"><span className="ed-color-name">{STYLE_NAMES[k] || words(k)}</span>
              <select value={(v[k] as string) || ''} onChange={(e) => put(k, e.target.value)}>
                <option value="">{(k === 'width' && v.cols) ? `${v.cols}/12 of the row` : (k === 'height' && v.heightPx) ? `${v.heightPx} px` : DEFAULT_NAMES[k] || 'Default'}</option>
                {(L.STYLE[k] as readonly string[]).map((x) => <option key={x} value={x}>{VALUE_NAMES[x] || words(x)}</option>)}
              </select>
            </label>
          ))}
          {group === 'Size' && <>{num('cols', 'Width in twelfths', '1–12')}{num('heightPx', 'Height in pixels', '40–2000')}<div className="ed-sub">Or drag the edges of the selected part. Double-click an edge to go back to automatic.</div></>}
        </div>
      ))}
      <Label>Colors</Label>
      {L.STYLE_COLORS.map((k) => (
        <div key={k} className={cx('ed-field ed-color')}>
          <ColorInput value={v[k] === 'none' ? null : v[k]} fallback={k === 'accent' ? L.DEFAULT_ACCENT : k === 'text' ? '#e6e9f0' : '#0f131b'} onChange={(x) => put(k, x)} />
          <span className="ed-color-name">{words(k)}</span>
          {k === 'background' && <button type="button" className={cx('btn btn-sm btn-ghost', v.background === 'none' && 'active')} onClick={() => put('background', 'none')}>None</button>}
          {v[k] && <button type="button" className="btn btn-sm btn-ghost" onClick={() => put(k, '')}>Reset</button>}
        </div>
      ))}
    </div>
  );
}

// A picture is shrunk and re-encoded in the browser until it fits the page's size limit.
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  for (const side of [800, 600, 420, 300, 200]) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const q of [0.85, 0.7, 0.55, 0.4]) {
      const url = canvas.toDataURL('image/webp', q);
      if (url.startsWith('data:image/webp') && url.length <= L.IMAGE_MAX) return url;
      const jpeg = canvas.toDataURL('image/jpeg', q);
      if (jpeg.length <= L.IMAGE_MAX) return jpeg;
    }
  }
  throw new Error('That picture is too detailed to store. Try a smaller one.');
}
export function ImageField({ value, onChange }: FieldProps<string>) {
  const [error, setError] = useState('');
  const linked = L.isImageLink(value);
  const [link, setLink] = useState(linked ? value : '');
  const [broken, setBroken] = useState(false);
  const useLink = () => {
    const v = link.trim();
    if (!v) return;
    if (!L.isImageLink(v)) return setError('Use a link that starts with https:// and has no spaces.');
    setError('');
    setBroken(false);
    onChange(v);
  };
  return (
    <div className="ed-row">
      <div className="ed-label">Picture</div>
      {value && <img className="ed-image" src={value} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} onLoad={() => setBroken(false)} />}
      <div className="ed-field">
        <label className="btn btn-sm">{value && !linked ? 'Replace' : 'Upload'}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          try { setError(''); setLink(''); onChange(await shrink(file)); } catch (err: any) { setError(err.message || 'Could not read that picture.'); }
        }} /></label>
        {value && <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setLink(''); onChange(''); }}>Remove</button>}
      </div>
      <div className="ed-field ed-link">
        <input className="ed-input" type="url" inputMode="url" placeholder="Or paste a link: https://…" value={link} aria-label="Picture link"
          onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); useLink(); } }} />
        <button type="button" className="btn btn-sm" disabled={!link.trim() || link.trim() === value} onClick={useLink}>Use link</button>
      </div>
      <div className="ed-sub">{error || (broken && linked ? "That link didn't load a picture. Check it opens in a new tab." : linked
        ? 'Loaded from the link each time the board opens, so it shows whatever that address holds.'
        : `Uploads are stored with your board, so they're kept small (about ${Math.round(L.IMAGE_MAX / 1366)} KB; all uploads on a page share about ${Math.round(L.IMAGE_BUDGET / 1366)} KB). Links have no size limit.`)}</div>
    </div>
  );
}
