// The board, its columns and the urgent row. The columns are the Board's own child parts, so in the
// editor they are dragged, added and removed like any other part of the page.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import * as L from '../../../shared/layout.ts';
import { S, boardView, columnMeta, emit, layoutNow, moveCard, set, useStore } from '../store.ts';
import { Part, type PuckBits } from '../parts/Part.tsx';
import { Card } from './Card.tsx';
import { cx } from '../lib/util.tsx';

// Dropping a card on a column moves it there.
function dropProps(col: string) {
  return {
    onDragOver: (e: DragEvent) => {
      if (!S.dragId) return;
      e.preventDefault();
      document.querySelectorAll('.drop-target').forEach((c) => c !== e.currentTarget && c.classList.remove('drop-target'));
      (e.currentTarget as HTMLElement).classList.add('drop-target');
    },
    onDrop: (e: DragEvent) => {
      if (!S.dragId) return;
      e.preventDefault();
      moveCard(S.dragId, col);
    },
  };
}

function Lane({ id, title, hint, color, cards, puck, css }: { id: string; title: string; hint: string; color: string; cards: any[]; puck?: PuckBits; css?: CSSProperties }) {
  return (
    <section ref={puck?.dragRef || undefined} className="column part-Column" data-col={id} style={{ '--col': color, ...css } as CSSProperties} {...(S.editing ? {} : dropProps(id))}>
      <div className="column-head">
        <span className="column-dot" />
        <span className="column-title">{title}</span>
        <span className="column-count">{cards.length}</span>
      </div>
      <div className="column-hint">{hint}</div>
      <div className="column-body">
        {cards.length ? cards.map((c) => <Card key={c.id} card={c} />) : <div className="column-empty">{S.board ? 'Nothing here' : 'Loading…'}</div>}
      </div>
    </section>
  );
}

export function ColumnPart(p: { id: string; title: string; color: string; puck?: PuckBits }) {
  useStore();
  const { byCol } = boardView();
  const hint = columnMeta()[p.id]?.hint || '';
  // The column picked from the tabs goes first, for this visit only; the saved order stays as it is.
  const first = !S.editing && S.laneFirst === p.id;
  return <Lane id={p.id} title={p.title} color={p.color} hint={hint} cards={byCol[p.id] || []} puck={p.puck} css={first ? { order: -1 } : undefined} />;
}

// The slot's own element: the columns, then "Not in a column" when cards have nowhere else to go.
function LanesBox({ children, ref, ...rest }: { children?: ReactNode; ref?: Ref<HTMLDivElement> }) {
  useStore();
  const { byCol } = boardView();
  const tray = !S.editing && byCol.tray?.length > 0;
  return (
    <div ref={ref} {...rest}>
      {children}
      {tray && <Lane id="tray" title={L.META.tray.title} hint={L.META.tray.hint} color="var(--c-tray)" cards={byCol.tray} />}
    </div>
  );
}

type BoardProps = { id: string; tabs: boolean; style?: L.Style; columns: any; puck?: PuckBits };

export function BoardPart({ id, tabs, style, columns: Columns, puck, type = 'Board' }: BoardProps & { type?: string }) {
  useStore();
  const { byCol, ids } = boardView();
  const meta = columnMeta();
  const lanesRef = useRef<HTMLDivElement>(null);
  const flip = useRef<Map<string, number> | null>(null);
  const swipe = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saved = byCol.tray?.length && !S.editing ? [...ids, 'tray'] : ids;
  if (!saved.includes(S.laneTab || '')) S.laneTab = saved[0] || null;

  // Puts a column first and slides every column from where it was to where it is now.
  function bringToFront(col: string) {
    const lanes = lanesRef.current;
    flip.current = new Map([...(lanes?.querySelectorAll<HTMLElement>(':scope > .column') || [])].map((c) => [c.dataset.col!, c.getBoundingClientRect().left]));
    if (lanes) lanes.scrollLeft = 0;
    set({ laneTab: col, laneFirst: col });
  }
  useLayoutEffect(() => {
    const lanes = lanesRef.current;
    const before = flip.current;
    flip.current = null;
    if (!lanes || !before) return;
    lanes.scrollLeft = 0;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const slides: Animation[] = [];
    for (const c of lanes.querySelectorAll<HTMLElement>(':scope > .column')) {
      const from = before.get(c.dataset.col!);
      if (from == null) continue;
      const dx = from - c.getBoundingClientRect().left;
      if (dx) slides.push(c.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1)' }));
    }
    // Snap scrolling would chase the sliding columns, so it waits until they are in place.
    lanes.style.scrollSnapType = 'none';
    Promise.allSettled(slides.map((a) => a.finished)).then(() => { lanes.style.scrollSnapType = ''; lanes.scrollLeft = 0; });
  });

  // The highlighted tab is the column you chose. Scrolling sideways doesn't move it, except when only
  // one column fits on screen (phones), where it follows the column you swiped to.
  function followSwipe() {
    clearTimeout(swipe.current);
    swipe.current = setTimeout(() => {
      const lanes = lanesRef.current;
      const cols = [...(lanes?.querySelectorAll<HTMLElement>(':scope > .column') || [])].sort((a, b) => a.offsetLeft - b.offsetLeft);
      const first = cols[0];
      if (!lanes || !first || first.offsetWidth < lanes.clientWidth * 0.6) return;
      let best: { d: number; col: string } | null = null;
      for (const c of cols) { const d = Math.abs(c.offsetLeft - first.offsetLeft - lanes.scrollLeft); if (!best || d < best.d) best = { d, col: c.dataset.col! }; }
      if (best && best.col !== S.laneTab) set({ laneTab: best.col });
    }, 120);
  }
  // It reads only refs and S, so the first one serves every draw, and the columns aren't rebuilt for a new one.
  const onScroll = useRef(followSwipe).current;

  return (
    <Part type={type} id={id} style={style} puck={puck} className="blk blk-board" label="Board">
      <div className="blk-body">
        <div className="board" aria-live="polite">
          {S.loadError && !S.board && <div className="empty-board">{S.loadError}</div>}
          {tabs && (
            <nav className="lane-tabs" aria-label="Columns">
              {saved.map((col) => (
                <button key={col} type="button" className={cx('lane-tab', col === S.laneTab && 'active')} aria-current={col === S.laneTab} style={{ '--col': `var(--c-${col})` } as CSSProperties}
                  onClick={(e) => { bringToFront(col); e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }}>
                  <span className="column-dot" />{meta[col]?.title}<span className="n">{byCol[col]?.length || 0}</span>
                </button>
              ))}
            </nav>
          )}
          <Columns as={LanesBox} ref={lanesRef} className={cx('lanes', S.editing && 'lanes-edit')} style={{ '--lanes': saved.length || 1 } as CSSProperties} onScroll={onScroll} minEmptyHeight={120} />
        </div>
      </div>
    </Part>
  );
}

// The board's columns, drawn on a page that isn't the board's own. They are changed where the board is.
function SameColumns({ as: _as, minEmptyHeight: _min, ...rest }: { as?: unknown; minEmptyHeight?: number; ref?: Ref<HTMLDivElement>; className?: string; style?: CSSProperties; onScroll?: () => void }) {
  return <LanesBox {...rest}>{L.columnsOf(layoutNow()).map((c) => <ColumnPart key={c.id} id={c.id} title={c.title} color={c.color} />)}</LanesBox>;
}
export function BoardViewPart(p: Omit<BoardProps, 'columns'>) {
  useStore();
  const layout = layoutNow();
  const here = L.allPages(layout).find((x) => x.id === S.editPageId);
  let mine = '';
  if (S.editing && here) L.walk(here.page.content, (n) => { if (n.type === 'Board' || n.type === 'BoardView') mine ||= n.props.id; });
  if (mine && mine !== p.id) return <Part type="BoardView" id={p.id} style={p.style} puck={p.puck} className="blk"><div className="blk-empty">This page already shows the board. Remove this one.</div></Part>;
  return <BoardPart {...p} type="BoardView" columns={SameColumns} />;
}

const PHONE = '(max-width: 760px), (max-height: 500px) and (pointer: coarse)';
// Phones only (upright or on their side): the urgent row is drawn under the top bar while it has cards, or at the top of the page without one.
function usePhoneTop(on: boolean): HTMLElement | null {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!on) { setTarget(null); return; }
    const mq = window.matchMedia(PHONE);
    const pick = () => setTarget(mq.matches ? document.getElementById('phone-top') || document.getElementById('phone-top-page') : null);
    pick();
    mq.addEventListener('change', pick);
    return () => mq.removeEventListener('change', pick);
  }, [on]);
  return target;
}

export function UrgentPart({ id, title, color, phoneTop, style, puck }: { id: string; title: string; color: string; phoneTop: boolean; style?: L.Style; puck?: PuckBits }) {
  useStore();
  const urgent = boardView().byCol.urgent || [];
  const top = usePhoneTop(phoneTop && !S.editing && urgent.length > 0);
  const fold = () => { localStorage.setItem('urgentFolded', String(!S.urgentFolded)); S.urgentFolded = !S.urgentFolded; emit(); };
  const part = (
    <Part type="Urgent" id={id} style={style} puck={puck} className={cx('blk blk-urgent', urgent.length > 0 && 'has-cards')} label={title}>
      <div className="blk-body">
        <section className={cx('urgent-lane column', !urgent.length && 'is-empty', S.urgentFolded && 'folded')} data-col="urgent" style={{ '--col': color } as CSSProperties} {...(S.editing ? {} : dropProps('urgent'))}>
          <div className="column-head">
            <span className="column-dot" />
            <span className="column-title">{title}</span>
            <span className="column-hint" style={{ padding: 0, margin: 0 }}>{urgent.length ? L.META.urgent.hint : 'No severity 4–5 work items, and nothing called back after approval'}</span>
            <span className="column-count">{urgent.length}</span>
            {urgent.length > 0 && <button className="btn btn-sm btn-ghost urgent-fold" type="button" aria-expanded={!S.urgentFolded} onClick={fold}>{S.urgentFolded ? 'Show' : 'Fold'}</button>}
          </div>
          {urgent.length > 0 && <div className="urgent-body">{urgent.map((c) => <Card key={c.id} card={c} />)}</div>}
        </section>
      </div>
    </Part>
  );
  return top ? createPortal(part, top) : part;
}
