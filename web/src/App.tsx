// The whole page: the person's own page (or the editor while editing), and the side panel, dialogs and
// pop-ups that open over it.
import { useEffect } from 'react';
import { Render } from '@puckeditor/core';
import * as L from '../../shared/layout.ts';
import { S, closeDrawer, columnMeta, layoutNow, load, openDialog, set, slugFromHash, useStore } from './store.ts';
import { N, NotifPopups, setN } from './notifications.tsx';
import { config } from './editor/config.tsx';
import { Editor } from './editor/Editor.tsx';
import { Drawer } from './board/Drawer.tsx';
import { Dialogs } from './dialogs/Dialogs.tsx';

// Column colors are CSS variables, so status chips, tabs and cards anywhere on the page use them.
function useColors() {
  const layout = layoutNow();
  useEffect(() => {
    const root = document.documentElement;
    // Status chips keep their status color even when no column is named after the status.
    for (const st of L.BUILT_IN) root.style.setProperty(`--c-${st}`, L.DEFAULT_COLORS[st]);
    for (const [id, m] of Object.entries(columnMeta(layout))) root.style.setProperty(`--c-${id}`, m.color);
    root.dataset.hide = L.CARD_PARTS.filter((k) => !L.boardOf(layout).card[k]).join(' ');
    root.classList.toggle('editing', S.editing);
  });
}

function useKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (S.editing) return;
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
      if (e.key === 'Escape') {
        if (document.querySelector('dialog[open]')) return;
        if (N.open) { setN({ open: false }); return; }
        if (S.topOpen || S.filtersOpen) { set({ topOpen: false, filtersOpen: false }); return; }
        if (S.drawer.cardId) closeDrawer();
        else if (typing) (document.activeElement as HTMLElement).blur();
      }
      if (typing) return;
      if (e.key === '/') { const s = document.querySelector<HTMLInputElement>('.board-search'); if (s) { e.preventDefault(); s.focus(); } }
      if (document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'l') openDialog('list');
      if (e.key === 'b') openDialog('backlog');
      if (e.key === 'm') openDialog('mentions');
      if (e.key === 'n') setN({ open: !N.open });
      if (e.key === 'r') { S.detailCache.clear(); load(true); }
    };
    // A click anywhere else closes the bell's panel and the phone menus; choosing a menu item closes the menu too.
    const onClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (N.open && !t.closest('.notif-wrap')) setN({ open: false });
      if (S.topOpen && (!t.closest('.hdr') || t.closest('.hdr-items button'))) set({ topOpen: false });
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('click', onClick); };
  }, []);
}

// The address picks the page: #/reviews shows the page with that address, anything else the home page.
function usePageAddress() {
  useEffect(() => {
    const follow = () => { set({ slug: slugFromHash() }); document.querySelector('.page-root')?.scrollTo(0, 0); };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
}

export function App() {
  useStore();
  useColors();
  useKeys();
  usePageAddress();
  return (
    <>
      {S.editing ? <Editor /> : <Render key={S.slug} config={config} data={L.pageAt(S.layout, S.slug).page as any} />}
      <Drawer />
      <Dialogs />
      <NotifPopups />
    </>
  );
}
