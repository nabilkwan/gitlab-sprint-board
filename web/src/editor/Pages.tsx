// The editor's Pages panel: add, copy, rename, move and delete pages, and change their address and icon.
// It edits the site's page list; each page's parts are edited in Puck.
import * as L from '../../../shared/layout.ts';
import { sure } from '../store.ts';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const hasBoard = (p: L.SitePage) => { let yes = false; L.walk(p.page.content, (n) => { if (n.type === 'Board') yes = true; }); return yes; };

type Props = {
  site: L.Layout;
  current: string;
  onChange: (site: L.Layout) => void;
  onOpen: (id: string) => void;
  onClose: () => void;
};

export function PagesPanel({ site, current, onChange, onOpen, onClose }: Props) {
  const pages = site.pages;
  const change = (fn: (s: L.Layout) => void) => { const next = clone(site); fn(next); onChange(next); };
  const setPage = (i: number, patch: Partial<L.SitePage>) => change((s) => {
    const p = s.pages[i];
    // The address follows the name until it is changed by hand.
    if (patch.name !== undefined && (p.slug === L.slugify(p.name) || p.slug.startsWith(`${L.slugify(p.name)}-`))) patch.slug = L.slugify(patch.name) || p.slug;
    Object.assign(p, patch);
  });
  const move = (i: number, by: number) => change((s) => { const [p] = s.pages.splice(i, 1); s.pages.splice(i + by, 0, p); });
  async function remove(i: number) {
    const p = pages[i];
    const text = hasBoard(p)
      ? 'This page has the board. Without it, cards have no columns until you add a board to another page. Nothing is saved until you press Save.'
      : 'Its parts are removed too. Nothing is saved until you press Save.';
    if (!(await sure(`Delete "${p.name}"?`, text, 'Delete page'))) return;
    change((s) => { s.pages.splice(i, 1); });
    if (p.id === current) onOpen('home');
  }
  function add() {
    const { layout, page } = L.addPage(site, 'New page');
    onChange(layout);
    onOpen(page.id);
  }
  function copy() {
    const from = L.allPages(site).find((p) => p.id === current)!;
    const fresh = L.newPage(site, `${from.name} copy`);
    fresh.page.content = L.fitTemplate(site, fresh.id, from.page.content);
    change((s) => { s.pages.push(fresh); });
    onOpen(fresh.id);
  }
  const full = pages.length >= L.MAX_PAGES;
  const icons = (value: string, set: (v: string) => void) => (
    <select className="pg-icon" value={value} aria-label="Icon" onChange={(e) => set(e.target.value)}>{L.ICON_NAMES.map((k) => <option key={k} value={k}>{k}</option>)}</select>
  );

  return (
    <div className="pg-panel" role="dialog" aria-label="Pages">
      <div className="pg-head">
        <b>Pages</b>
        <span className="pg-note">Every page has its own parts and address, with the same design. Add a Page menu part to move between them.</span>
        <button type="button" className="btn btn-sm" onClick={onClose}>Done</button>
      </div>
      <ul className="pg-list">
        <li className={current === 'home' ? 'here' : ''}>
          <input className="ed-input" value={site.home.name} maxLength={40} aria-label="Home page name" onChange={(e) => change((s) => { s.home.name = e.target.value; })} />
          <span className="pg-addr">/ <small>home page</small></span>
          {icons(site.home.icon, (v) => change((s) => { s.home.icon = v; }))}
          <span className="pg-moves" />
          <button type="button" className="btn btn-sm" disabled={current === 'home'} onClick={() => onOpen('home')}>Open</button>
          <span className="pg-del" />
        </li>
        {pages.map((p, i) => (
          <li key={p.id} className={current === p.id ? 'here' : ''}>
            <input className="ed-input" value={p.name} maxLength={40} aria-label="Page name" onChange={(e) => setPage(i, { name: e.target.value })} />
            <span className="pg-addr">#/<input className="ed-input" value={p.slug} maxLength={40} aria-label="Page address"
              onChange={(e) => setPage(i, { slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })}
              onBlur={(e) => setPage(i, { slug: L.slugify(e.target.value) || p.id })} /></span>
            {icons(p.icon, (v) => setPage(i, { icon: v }))}
            <span className="pg-moves">
              <button type="button" className="btn btn-sm btn-ghost" disabled={i === 0} title="Move up" aria-label="Move up" onClick={() => move(i, -1)}>↑</button>
              <button type="button" className="btn btn-sm btn-ghost" disabled={i === pages.length - 1} title="Move down" aria-label="Move down" onClick={() => move(i, 1)}>↓</button>
            </span>
            <button type="button" className="btn btn-sm" disabled={current === p.id} onClick={() => onOpen(p.id)}>Open</button>
            <button type="button" className="btn btn-sm btn-ghost pg-del" title="Delete page" aria-label={`Delete ${p.name}`} onClick={() => remove(i)}>✕</button>
          </li>
        ))}
      </ul>
      <div className="pg-foot">
        <button type="button" className="btn btn-sm btn-primary" disabled={full} onClick={add}>+ Add a page</button>
        <button type="button" className="btn btn-sm" disabled={full} onClick={copy}>Copy this page</button>
        {full && <span className="pg-note">A board has at most {L.MAX_PAGES + 1} pages.</span>}
      </div>
    </div>
  );
}
