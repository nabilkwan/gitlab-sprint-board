// The box every part of the page is drawn in. It turns the part's own design (shared/layout.ts STYLE)
// into data attributes and CSS variables, and in the editor it is what you drag.
import type { CSSProperties, ReactNode, Ref } from 'react';
import { STYLE, type Style } from '../../../shared/layout.ts';
import { cx } from '../lib/util.tsx';

export type PuckBits = { isEditing?: boolean; dragRef?: Ref<any> | null };

export function styleAttrs(st: Style = {}) {
  const data: Record<string, string> = {};
  const css: Record<string, string> = {};
  for (const k of Object.keys(STYLE) as (keyof typeof STYLE)[]) if (st[k]) data[`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`] = st[k] as string;
  if (st.background === 'none') data['data-bg'] = 'none';
  else if (st.background) css['--sec-bg'] = st.background;
  if (st.text) css['--sec-text'] = st.text;
  if (st.accent) css['--accent'] = st.accent;
  if (st.cols) { data['data-cols'] = String(st.cols); css['--span'] = String(st.cols); }
  if (st.heightPx) { data['data-hpx'] = ''; css['--part-h'] = `${st.heightPx}px`; }
  return { data, css };
}

type Props = {
  type: string; id: string; style?: Style; puck?: PuckBits; className?: string; as?: 'section' | 'header' | 'div' | 'nav';
  title?: string; label?: string; children: ReactNode; css?: CSSProperties;
};

// Info sections get a framed card with a title; layout parts and the board only get the box.
export function Part({ type, id, style, puck, className, as: Tag = 'section', title, label, children, css }: Props) {
  const { data, css: vars } = styleAttrs(style);
  const framedOwn = !title && (style?.background || style?.border || style?.shadow) ? { 'data-framed': '' } : {};
  return (
    <Tag ref={puck?.dragRef || undefined} className={cx('part', `part-${type}`, className)} data-part={id} aria-label={label || title} style={{ ...vars, ...css } as CSSProperties} {...data} {...framedOwn}>
      {title !== undefined
        ? <div className="blk-card">{title && <h3 className="blk-title">{title}</h3>}<div className="blk-body">{children}</div></div>
        : children}
    </Tag>
  );
}
