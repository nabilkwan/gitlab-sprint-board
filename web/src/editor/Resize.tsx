// Resize handles on the selected part, drawn in Puck's componentOverlay (the box Puck puts over each part).
// Width snaps to twelfths of the row the part sits in, height to 10 px. Double-click a handle for automatic.
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useGetPuck } from '@puckeditor/core';
import * as L from '../../../shared/layout.ts';

type Edge = 'e' | 's' | 'se';
type OverlayProps = { children: ReactNode; hover: boolean; isSelected: boolean; componentId: string; componentType: string };

// Columns take their size from the board; the board's own columns can't be resized one by one.
const FIXED = new Set(['Column']);
const [MIN_H, MAX_H] = L.STYLE_NUMBERS.heightPx;

function partEl(id: string): HTMLElement | null {
  return document.querySelector(`.editor-shell [data-part="${CSS.escape(id)}"]`);
}

// The width a part's twelfths are measured against: its area, without the area's padding.
function areaWidth(el: HTMLElement): number {
  const area = el.parentElement;
  if (!area) return el.getBoundingClientRect().width;
  const cs = getComputedStyle(area);
  return area.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
}

export function ResizeOverlay({ children, isSelected, componentId, componentType }: OverlayProps) {
  const getPuck = useGetPuck();
  const [tip, setTip] = useState('');
  // Two presses without moving count as a double-click (pointer capture stops the browser's own one).
  const lastTap = useRef<{ edge: Edge; at: number } | null>(null);
  const drag = useRef<{ edge: Edge; x: number; y: number; w: number; h: number; area: number; cols?: number; heightPx?: number } | null>(null);

  const save = (change: (st: L.Style) => L.Style) => {
    const { getItemById, getSelectorForId, dispatch } = getPuck();
    const item = getItemById(componentId);
    const at = getSelectorForId(componentId);
    if (!item || !at) return;
    const style = change({ ...((item.props as any).style || {}) });
    dispatch({ type: 'replace', destinationIndex: at.index, destinationZone: at.zone, data: { ...item, props: { ...item.props, style } } });
  };

  const down = (edge: Edge) => (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = partEl(componentId);
    if (!el || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = el.getBoundingClientRect();
    drag.current = { edge, x: e.clientX, y: e.clientY, w: r.width, h: r.height, area: areaWidth(el) };
  };

  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = partEl(componentId);
    if (!d || !el) return;
    const parts: string[] = [];
    if (d.edge !== 's') {
      d.cols = Math.min(12, Math.max(1, Math.round(((d.w + e.clientX - d.x) / d.area) * 12)));
      el.dataset.cols = String(d.cols);
      el.style.setProperty('--span', String(d.cols));
      parts.push(`${d.cols}/12`);
    }
    if (d.edge !== 'e') {
      d.heightPx = Math.min(MAX_H, Math.max(MIN_H, Math.round((d.h + e.clientY - d.y) / 10) * 10));
      el.dataset.hpx = '';
      el.style.setProperty('--part-h', `${d.heightPx}px`);
      parts.push(`${d.heightPx} px`);
    }
    setTip(parts.join(' · '));
  };

  const reset = (edge: Edge) => () => save((st) => {
    if (edge !== 's') { delete st.cols; delete st.width; }
    if (edge !== 'e') { delete st.heightPx; delete st.height; }
    return st;
  });

  const up = () => {
    const d = drag.current;
    drag.current = null;
    setTip('');
    if (!d) return;
    if (d.cols === undefined && d.heightPx === undefined) {
      const now = Date.now();
      if (lastTap.current?.edge === d.edge && now - lastTap.current.at < 450) { lastTap.current = null; reset(d.edge)(); } else lastTap.current = { edge: d.edge, at: now };
      return;
    }
    save((st) => {
      if (d.cols !== undefined) { st.cols = d.cols; delete st.width; }
      if (d.heightPx !== undefined) { st.heightPx = d.heightPx; delete st.height; }
      return st;
    });
  };


  const handle = (edge: Edge, title: string) => (
    <div className={`rz-handle rz-${edge}`} title={title} role="separator" aria-label={title}
      onPointerDown={down(edge)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} />
  );

  return (
    <>
      {children}
      {isSelected && !FIXED.has(componentType) && <>
        {handle('e', 'Drag to change the width. Double-click for automatic.')}
        {handle('s', 'Drag to change the height. Double-click for automatic.')}
        {handle('se', 'Drag to change the size. Double-click for automatic.')}
        {tip && <div className="rz-tip">{tip}</div>}
      </>}
    </>
  );
}
