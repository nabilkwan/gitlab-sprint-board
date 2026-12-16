// Editing the board in place: the page itself sits in the middle, the parts you can add on the left and the
// selected part's settings on the right. A board can have several pages; one is edited at a time, and switching
// keeps every page's changes. Nothing is saved until Save.
import { useEffect, useRef, useState } from 'react';
import { Puck, useGetPuck, type Data } from '@puckeditor/core';
import '@puckeditor/core/no-external.css';
import * as L from '../../../shared/layout.ts';
import { S, ask, emit, goToPage, saveLayout, stopEditing, toast } from '../store.ts';
import { config } from './config.tsx';
import { ResizeOverlay } from './Resize.tsx';
import { useGroupPick } from './GroupPick.tsx';
import { PagesPanel } from './Pages.tsx';
import { browserZone } from './fields.tsx';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// The site with one page's editor data in it. A design change on any page is the site's design.
function withPage(site: L.Layout, pageId: string, data: Data): L.Layout {
  const out = clone(site);
  const page = clone(data) as unknown as L.Page;
  if (pageId === 'home') out.page = page;
  else { const p = out.pages.find((x) => x.id === pageId); if (p) p.page = page; }
  out.page.root.props = clone(page.root.props);
  return out;
}
const hasOwnBoard = (d: Data) => { let yes = false; L.walk(d.content as unknown as L.Node[], (n) => { if (n.type === 'Board') yes = true; }); return yes; };

// Puts the board itself into the page in the editor, once it has moved here. Not an undo step of its own: undo
// goes back to before the part was added.
function BoardMover({ data }: { data: Data | null }) {
  const getPuck = useGetPuck();
  useEffect(() => { if (data) getPuck().dispatch({ type: 'setData', data, recordHistory: false }); }, [data]);
  return null;
}
const pageData = (site: L.Layout, id: string): Data => clone((L.allPages(site).find((p) => p.id === id) || L.allPages(site)[0]).page) as unknown as Data;

export function Editor() {
  const [first] = useState(() => ({ site: clone(S.layout), id: L.pageAt(S.layout, S.slug).id }));
  const site = useRef<L.Layout>(first.site);
  const [pageId, setPageId] = useState(first.id);
  const [data, setDataState] = useState<Data>(() => pageData(first.site, first.id));
  // The latest parts of the page in the editor, for changes that happen before React draws again.
  const latest = useRef<Data>(data);
  const setData = (d: Data) => { latest.current = d; setDataState(d); };
  // Bumped when the Pages panel changes the page being edited, so Puck loads it again.
  const [version, setVersion] = useState(0);
  const [pagesOpen, setPagesOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  // The board as it last was, so it can move to another page with its columns and rules.
  const lastBoard = useRef<L.Node | null>(L.boardNode(first.site));
  const tidy = (next: L.Layout) => {
    const out = L.sanitize(L.settleBoard(next, lastBoard.current));
    lastBoard.current = L.boardNode(out) || lastBoard.current;
    return out;
  };
  // What would be saved: every page after the server's own checks.
  const checked = (d: Data = latest.current, id = pageId) => tidy(withPage(site.current, id, d));
  const [moved, setMoved] = useState<Data | null>(null);
  const dirty = () => !same(checked(), S.layout);
  useGroupPick();

  // The board, lists and page menus follow the editor, before anything is saved.
  function publish(next: L.Layout, id: string) {
    S.draft = next;
    S.editPageId = id;
    emit();
  }
  useEffect(() => { publish(checked(), pageId); }, []);

  function openPage(id: string) {
    const next = checked();
    site.current = next;
    const target = L.allPages(next).find((p) => p.id === id) || L.allPages(next)[0];
    setData(pageData(next, target.id));
    setPageId(target.id);
    publish(next, target.id);
    goToPage(target.slug);
  }
  // The Pages panel changed the page list; the page being edited keeps its unsaved parts.
  // The panel worked on the site with this page's latest parts, so its result replaces them.
  function changePages(next: L.Layout) {
    const before = JSON.stringify(latest.current.content);
    site.current = tidy(next);
    const here = L.allPages(site.current).find((p) => p.id === pageId);
    if (here) {
      setData(pageData(site.current, pageId));
      if (JSON.stringify(here.page.content) !== before) setVersion((v) => v + 1);
      if (S.slug !== here.slug) goToPage(here.slug);
    }
    publish(site.current, pageId);
  }

  async function save(d: Data = latest.current) {
    setSaving(true);
    try {
      let layout = checked(d);
      // A board saved without a time zone takes this browser's, so "today" is the person's own day.
      if (!layout.page.root.props.timeZone) layout = L.sanitize({ ...layout, page: { ...layout.page, root: { props: { ...layout.page.root.props, timeZone: browserZone() } } } });
      await saveLayout(layout);
      stopEditing();
      goToPage(L.allPages(layout).find((p) => p.id === pageId)?.slug || '');
      toast('Board saved');
    } catch (e: any) {
      toast(`Couldn't save: ${e.message}`, true);
    } finally {
      setSaving(false);
    }
  }
  async function close() {
    if (!dirty()) return stopEditing();
    const choice = await ask({
      title: 'Save your changes?', text: "You changed this board. If you don't save, the changes are lost.",
      actions: [{ key: 'keep', label: 'Keep editing' }, { key: 'discard', label: "Don't save", kind: 'danger' }, { key: 'save', label: 'Save', kind: 'primary' }],
    });
    if (choice === 'save') save();
    else if (choice === 'discard') stopEditing();
  }

  // Leaving the page with unsaved changes asks first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty()) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  const pages = L.allPages(site.current);
  return (
    <div className="editor-shell">
      <Puck
        key={`${pageId}-${version}`}
        config={config}
        data={data}
        iframe={{ enabled: false }}
        overrides={{ componentOverlay: ResizeOverlay }}
        headerTitle="Edit board"
        onChange={(d) => {
          setData(d);
          const next = checked(d);
          publish(next, pageId);
          const here = pageData(next, pageId);
          setMoved(hasOwnBoard(here) && !hasOwnBoard(d) ? here : null);
        }}
        onPublish={(d) => save(d)}
        renderHeaderActions={() => (
          <>
            <BoardMover data={moved} />
            <span className="ed-hint">Ctrl+click picks a whole group</span>
            <label className="ed-page-pick">
              <span className="sr-only">Page</span>
              <select value={pageId} aria-label="Page being edited" onChange={(e) => openPage(e.target.value)}>
                {pages.map((p) => <option key={p.id} value={p.id}>{p.name}{p.slug ? '' : ' (home)'}</option>)}
              </select>
            </label>
            <button type="button" className="btn" aria-expanded={pagesOpen} onClick={() => setPagesOpen(!pagesOpen)}>Pages</button>
            <button type="button" className="btn" onClick={close}>Close</button>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={() => save()}>{saving ? 'Saving…' : 'Save'}</button>
          </>
        )}
      />
      {pagesOpen && <PagesPanel site={checked()} current={pageId} onChange={changePages} onOpen={openPage} onClose={() => setPagesOpen(false)} />}
    </div>
  );
}
