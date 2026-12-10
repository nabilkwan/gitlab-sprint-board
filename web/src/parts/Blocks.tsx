// Building blocks: boxes, columns, tabs and folds that hold other parts, and pictures, buttons and text.
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useGetPuck } from '@puckeditor/core';
import * as L from '../../../shared/layout.ts';
import type { Style } from '../../../shared/layout.ts';
import { S, layoutNow, openDialog, saveNodeProps, syncNow, toast, useStore } from '../store.ts';
import { N, NotifPanel, setN } from '../notifications.tsx';
import { copyText, cx, ICONS } from '../lib/util.tsx';
import { Part, type PuckBits } from './Part.tsx';

type Base = { id: string; style?: Style; puck?: PuckBits };
type SlotComp = (p: { className?: string; style?: CSSProperties; minEmptyHeight?: number }) => ReactNode;
const icon = (name: string) => (ICONS as Record<string, ReactNode>)[name] || null;
const Empty = ({ children }: { children: ReactNode }) => <div className="blk-empty">{children}</div>;

export function BoxPart({ id, style, puck, title, items: Items }: Base & { title: string; items: SlotComp }) {
  return (
    <Part type="Box" id={id} style={style} puck={puck} className="blk blk-framed" title={title} label={title || 'Box'}>
      <Items className="box-items" minEmptyHeight={60} />
    </Part>
  );
}

const WIDTHS: Record<string, Record<number, string>> = {
  equal: { 2: '1fr 1fr', 3: '1fr 1fr 1fr', 4: '1fr 1fr 1fr 1fr' },
  wideLeft: { 2: '2fr 1fr', 3: '2fr 1fr 1fr', 4: '2fr 1fr 1fr 1fr' },
  wideRight: { 2: '1fr 2fr', 3: '1fr 1fr 2fr', 4: '1fr 1fr 1fr 2fr' },
};
export function ColumnsPart({ id, style, puck, count, widths, ...p }: Base & { count: string; widths: string } & Record<string, any>) {
  const n = Number(count) || 2;
  const slots = [p.c1, p.c2, p.c3, p.c4].slice(0, n) as SlotComp[];
  return (
    <Part type="Columns" id={id} style={style} puck={puck} as="div" className="cols" css={{ '--cols': (WIDTHS[widths] || WIDTHS.equal)[n] } as CSSProperties}>
      {slots.map((Slot, i) => <Slot key={i} className="cols-cell" minEmptyHeight={60} />)}
    </Part>
  );
}

export function TabsPart({ id, style, puck, count, ...p }: Base & { count: string } & Record<string, any>) {
  const [active, setActive] = useState(0);
  const n = Number(count) || 2;
  const tabs = [p.tab1, p.tab2, p.tab3, p.tab4].slice(0, n) as string[];
  const slots = [p.c1, p.c2, p.c3, p.c4].slice(0, n) as SlotComp[];
  const at = Math.min(active, n - 1);
  const Slot = slots[at];
  return (
    <Part type="Tabs" id={id} style={style} puck={puck} className="blk blk-framed tabsbox" title="" label="Tabs">
      <div className="tabsbox-bar" role="tablist">
        {tabs.map((t, i) => <button key={i} type="button" role="tab" aria-selected={i === at} className={cx('tabsbox-tab', i === at && 'on')} onClick={() => setActive(i)}>{t}</button>)}
      </div>
      <div role="tabpanel"><Slot key={at} className="tabsbox-body" minEmptyHeight={60} /></div>
    </Part>
  );
}

export function FoldPart({ id, style, puck, title, open, items: Items }: Base & { title: string; open: boolean; items: SlotComp }) {
  // In the editor a fold stays open, so its parts can be reached.
  return (
    <Part type="Fold" id={id} style={style} puck={puck} className="blk blk-framed fold-box" title="" label={title}>
      <details open={open || S.editing}>
        <summary>{title}</summary>
        <Items className="fold-items" minEmptyHeight={48} />
      </details>
    </Part>
  );
}

export function ImagePart({ id, style, puck, src, alt, caption, fit }: Base & { src: string; alt: string; caption: string; fit: string }) {
  const [broken, setBroken] = useState('');
  const failed = !!src && broken === src;
  return (
    <Part type="Image" id={id} style={style} puck={puck} as="div" className={cx('img-part', `fit-${fit}`)}>
      {!src ? <Empty>No picture yet. Edit board to upload one or paste a link.</Empty>
        : failed ? <Empty>The picture at this link didn't load.</Empty>
        : <figure><img src={src} alt={alt} referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(src)} />{caption && <figcaption>{caption}</figcaption>}</figure>}
    </Part>
  );
}

export function IconPart({ id, style, puck, icon: name, label, size, color }: Base & { icon: string; label: string; size: string; color: string }) {
  return (
    <Part type="Icon" id={id} style={style} puck={puck} as="div" className={cx('icon-part', `icon-${size}`)} css={{ '--icon-color': color } as CSSProperties}>
      {icon(name)}{label && <span>{label}</span>}
    </Part>
  );
}

const ACTIONS: Record<string, () => void> = {
  mentions: () => openDialog('mentions'), backlog: () => openDialog('backlog'), reviewList: () => openDialog('list'),
  track: () => openDialog('track'), myBoard: () => openDialog('myboard'), sync: () => syncNow(),
};
// Links to every page; the one showing is marked. In the editor the links don't move away from the page being edited.
export function PageMenuPart({ id, style, puck, title, look, icons }: Base & { title: string; look: string; icons: boolean }) {
  useStore();
  const pages = L.allPages(layoutNow());
  const here = L.pageAt(layoutNow(), S.slug).id;
  return (
    <Part type="PageMenu" id={id} style={style} puck={puck} as="nav" className={cx('page-menu', `look-${look}`)} label={title || 'Pages'}>
      {title && <div className="page-menu-title">{title}</div>}
      <ul>{pages.map((p) => (
        <li key={p.id}>
          <a href={p.slug ? `#/${p.slug}` : '#/'} aria-current={p.id === here ? 'page' : undefined} className={cx(p.id === here && 'here')}
            onClick={(e) => { if (S.editing) e.preventDefault(); }}>
            {icons && icon(p.icon)}<span>{p.name}</span>
          </a>
        </li>
      ))}</ul>
    </Part>
  );
}

export function LinkButtonPart({ id, style, puck, label, action, url, page, look, icon: name }: Base & { label: string; action: string; url: string; page: string; look: string; icon: string }) {
  useStore();
  const [panel, setPanel] = useState(false);
  const cls = cx('btn', look === 'primary' && 'btn-primary', look === 'ghost' && 'btn-ghost');
  const inner = <>{name !== 'none' && icon(name)}<span className="lbl">{label}</span></>;
  return (
    <Part type="LinkButton" id={id} style={style} puck={puck} as="div" className="link-btn">
      {action === 'page'
        ? <a className={cls} href={(() => { const to = L.allPages(layoutNow()).find((p) => p.id === page); return to?.slug ? `#/${to.slug}` : '#/'; })()} onClick={(e) => { if (S.editing) e.preventDefault(); }}>{inner}</a>
        : action === 'link'
        ? (url && !S.editing ? <a className={cls} href={url} target="_blank" rel="noopener noreferrer">{inner}</a> : <span className={cls} title={url ? undefined : 'Add a link in Edit board'}>{inner}</span>)
        : <button type="button" className={cls} onClick={(e) => {
          e.stopPropagation();
          if (S.editing) return;
          if (action === 'notifications') { setPanel(!N.open || !panel); setN({ open: !N.open || !panel }); } else ACTIONS[action]?.();
        }}>{inner}</button>}
      {panel && N.open && !S.editing && <NotifPanel />}
    </Part>
  );
}

export function BadgePart({ id, style, puck, text, color }: Base & { text: string; color: string }) {
  return <Part type="Badge" id={id} style={style} puck={puck} as="div" className="tag-part"><span className="tag" style={{ '--tag': color } as CSSProperties}>{text}</span></Part>;
}

const TONE_ICON: Record<string, string> = { info: 'info', success: 'check', warning: 'warning', danger: 'warning' };
export function CalloutPart({ id, style, puck, tone, title, text }: Base & { tone: string; title: string; text: string }) {
  return (
    <Part type="Callout" id={id} style={style} puck={puck} as="div" className={cx('callout', `tone-${tone}`)}>
      {icon(TONE_ICON[tone])}<div>{title && <b>{title}</b>}{text ? <p>{text}</p> : !title && <p className="muted">Write something in Edit board.</p>}</div>
    </Part>
  );
}

export function QuotePart({ id, style, puck, text, by }: Base & { text: string; by: string }) {
  return <Part type="Quote" id={id} style={style} puck={puck} as="div" className="quote"><blockquote>{text || 'A quotation.'}</blockquote>{by && <cite>— {by}</cite>}</Part>;
}

export function CodePart({ id, style, puck, label, text }: Base & { label: string; text: string }) {
  return (
    <Part type="Code" id={id} style={style} puck={puck} as="div" className="code-part">
      <div className="code-bar"><span>{label || 'Code'}</span><button type="button" className="btn btn-sm btn-ghost" onClick={() => { copyText(text); toast('Copied'); }}>Copy</button></div>
      <pre><code>{text}</code></pre>
    </Part>
  );
}

// A checklist line is "[x] text" or "[ ] text"; ticking one saves the list like a note.
const CHECK = /^\[( |x|X)\]\s?/;
export function ListPart({ id, style, puck, title, items, listStyle: kind }: Base & { title: string; items: string; listStyle: string }) {
  const lines = items.split('\n').filter((l) => l.trim());
  const toggle = (i: number) => {
    if (S.editing) return;
    const next = lines.map((l, j) => (j !== i ? l : CHECK.test(l) && /x/i.test(l[1]) ? l.replace(CHECK, '[ ] ') : `[x] ${l.replace(CHECK, '')}`)).join('\n');
    saveNodeProps(id, { items: next }).catch((e) => toast(`Not saved: ${e.message}`, true));
  };
  const Tag = kind === 'numbers' ? 'ol' : 'ul';
  return (
    <Part type="List" id={id} style={style} puck={puck} className="blk blk-framed" title={title} label={title || 'List'}>
      {!lines.length ? <Empty>No items yet. Write one per line in Edit board.</Empty> : (
        <Tag className={cx('list-part', `list-${kind}`)}>
          {lines.map((l, i) => kind === 'checklist'
            ? <li key={i}><label><input type="checkbox" checked={CHECK.test(l) && /x/i.test(l[1])} onChange={() => toggle(i)} disabled={S.editing} /> <span>{l.replace(CHECK, '')}</span></label></li>
            : <li key={i}>{l.replace(CHECK, '')}</li>)}
        </Tag>
      )}
    </Part>
  );
}

export function TablePart({ id, style, puck, title, header, text }: Base & { title: string; header: boolean; text: string }) {
  const rows = text.split('\n').filter((l) => l.trim()).map((l) => l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
  const head = header ? rows[0] : null;
  const body = header ? rows.slice(1) : rows;
  return (
    <Part type="Table" id={id} style={style} puck={puck} className="blk blk-framed" title={title} label={title || 'Table'}>
      {!rows.length ? <Empty>No rows yet. Write one row per line, cells split by |.</Empty> : (
        <div className="table-wrap"><table className="table-part">
          {head && <thead><tr>{head.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>}
          <tbody>{body.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
        </table></div>
      )}
    </Part>
  );
}

// Markdown drawn as React elements, so nothing written here can run as HTML.
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*|_[^_]+_)|(\[[^\]]+\]\((https?:\/\/[^\s)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = out.length;
    if (m[1]) out.push(<code key={k}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<b key={k}>{m[2].slice(2, -2)}</b>);
    else if (m[3]) out.push(<i key={k}>{m[3].slice(1, -1)}</i>);
    else out.push(<a key={k} href={m[5]} target="_blank" rel="noopener noreferrer">{m[4].slice(1, m[4].indexOf(']'))}</a>);
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
export function markdown(src: string): ReactNode[] {
  const out: ReactNode[] = [];
  const lines = src.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (l.startsWith('```')) {
      const body: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) body.push(lines[i]);
      out.push(<pre key={out.length}><code>{body.join('\n')}</code></pre>);
      i++;
    } else if (/^#{1,4}\s/.test(l)) {
      const level = l.match(/^#+/)![0].length;
      const H = `h${level + 2}` as 'h3';
      out.push(<H key={out.length}>{inline(l.replace(/^#+\s/, ''))}</H>);
      i++;
    } else if (/^\s*([-*]|\d+\.)\s/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: string[] = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.)\s/.test(lines[i]); i++) items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s/, ''));
      const Tag = ordered ? 'ol' : 'ul';
      out.push(<Tag key={out.length}>{items.map((t, j) => <li key={j}>{inline(t)}</li>)}</Tag>);
    } else if (l.startsWith('> ')) {
      out.push(<blockquote key={out.length}>{inline(l.slice(2))}</blockquote>);
      i++;
    } else if (/^(---|\*\*\*)\s*$/.test(l)) {
      out.push(<hr key={out.length} />);
      i++;
    } else if (!l.trim()) {
      i++;
    } else {
      const para: string[] = [];
      for (; i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|>\s|\s*([-*]|\d+\.)\s)/.test(lines[i]); i++) para.push(lines[i]);
      out.push(<p key={out.length}>{para.map((t, j) => <Fragment key={j}>{j > 0 && <br />}{inline(t)}</Fragment>)}</p>);
    }
  }
  return out;
}
export function MarkdownPart({ id, style, puck, title, text }: Base & { title: string; text: string }) {
  return (
    <Part type="Markdown" id={id} style={style} puck={puck} className="blk blk-framed" title={title} label={title || 'Markdown'}>
      {text ? <div className="md">{markdown(text)}</div> : <Empty>Nothing written yet. Edit board to write here.</Empty>}
    </Part>
  );
}

export function ProgressPart({ id, style, puck, label, value, max, color }: Base & { label: string; value: number; max: number; color: string }) {
  const pct = Math.min(100, Math.round((value / max) * 100));
  return (
    <Part type="Progress" id={id} style={style} puck={puck} as="div" className="progress-part" css={{ '--bar': color } as CSSProperties}>
      <div className="progress-head"><span>{label}</span><span>{value} / {max} · {pct}%</span></div>
      <div className="progress-track" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label={label}><div style={{ width: `${pct}%` }} /></div>
    </Part>
  );
}


// ---------- split: two sides with a line you can move ----------

const SPLIT_GAP: Record<string, string> = { none: '0px', tight: '8px', normal: 'var(--page-gap, 14px)', loose: '28px' };

// The line between the sides. In the editor it can be dragged: data-puck-overlay-portal makes it clickable
// inside the part, and its press is caught first so it never starts a drag of the whole split.
function SplitLine({ id, editing }: { id: string; editing: boolean }) {
  return editing ? <SplitDragLine id={id} /> : <div className="split-line" aria-hidden="true" />;
}
function SplitDragLine({ id }: { id: string }) {
  const getPuck = useGetPuck();
  const [tip, setTip] = useState('');
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const line = ref.current;
    if (!line) return;
    let at: number | null = null;
    const box = () => line.parentElement!.getBoundingClientRect();
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      line.setPointerCapture(e.pointerId);
      at = null;
      line.dataset.active = '';
    };
    const move = (e: PointerEvent) => {
      if (!line.hasPointerCapture(e.pointerId)) return;
      const r = box();
      at = Math.min(85, Math.max(15, Math.round(((e.clientX - r.left) / r.width) * 100)));
      line.parentElement!.style.setProperty('--split', String(at));
      setTip(`${at}% · ${100 - at}%`);
    };
    const up = (e: PointerEvent) => {
      if (line.hasPointerCapture(e.pointerId)) line.releasePointerCapture(e.pointerId);
      delete line.dataset.active;
      setTip('');
      if (at === null) return;
      const { getItemById, getSelectorForId, dispatch } = getPuck();
      const item = getItemById(id);
      const sel = getSelectorForId(id);
      if (item && sel) dispatch({ type: 'replace', destinationIndex: sel.index, destinationZone: sel.zone, data: { ...item, props: { ...item.props, at } } });
    };
    const stop = (e: Event) => e.stopPropagation();
    line.addEventListener('pointerdown', down, true);
    line.addEventListener('pointermove', move);
    line.addEventListener('pointerup', up);
    line.addEventListener('pointercancel', up);
    line.addEventListener('mousedown', stop);
    line.addEventListener('click', stop);
    return () => {
      line.removeEventListener('pointerdown', down, true);
      line.removeEventListener('pointermove', move);
      line.removeEventListener('pointerup', up);
      line.removeEventListener('pointercancel', up);
      line.removeEventListener('mousedown', stop);
      line.removeEventListener('click', stop);
    };
  }, [id, getPuck]);
  return <div ref={ref} data-puck-overlay-portal="" className="split-line split-drag" role="separator" aria-orientation="vertical" title="Drag to move the line">{tip && <span className="rz-tip split-tip">{tip}</span>}</div>;
}

export function SplitPart({ id, style, puck, at, line, gap, scroll, phoneFirst, left: Left, right: Right }: Base & { at: number; line: boolean; gap: string; scroll: string; phoneFirst: string; left: SlotComp; right: SlotComp }) {
  const editing = !!puck?.isEditing;
  return (
    <Part type="Split" id={id} style={style} puck={puck} as="div" className={cx('split', line && 'has-line', `split-${phoneFirst}-first`)}
      css={{ '--split': at, '--split-gap': SPLIT_GAP[gap] || SPLIT_GAP.normal } as CSSProperties}>
      <Left className={cx('split-side split-left', scroll === 'each' && 'scrolls')} minEmptyHeight={80} />
      <SplitLine id={id} editing={editing} />
      <Right className={cx('split-side split-right', scroll === 'each' && 'scrolls')} minEmptyHeight={80} />
    </Part>
  );
}
