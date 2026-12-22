// The whole page: the person's own page (or the editor while editing), and the side panel, dialogs and
// pop-ups that open over it.
import { memo, useEffect, useState } from 'react';
import { Render } from '@puckeditor/core';
import * as L from '../../shared/layout.ts';
import { S, closeDrawer, columnMeta, layoutNow, load, openDialog, set, slugFromHash, syncNow, useStore } from './store.ts';
import { ICONS, shortTime } from './lib/util.tsx';
import { N, NotifPopups, setN } from './notifications.tsx';
import { config } from './editor/config.tsx';
import { Editor } from './editor/Editor.tsx';
import { Drawer } from './board/Drawer.tsx';
import { Dialogs } from './dialogs/Dialogs.tsx';
import { Boundary } from './parts/Boundary.tsx';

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
      if (e.key === 'b') { e.preventDefault(); openDialog('backlog'); }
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
    const follow = () => { set({ slug: slugFromHash(), pick: null }); document.querySelector('.page-root')?.scrollTo(0, 0); };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
}

// Shown while GitLab isn't answering: the board on screen is the last good one, and the server tries again on its own.
function OutageBar() {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!S.outage) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [S.outage]);
  if (!S.outage) return null;
  const left = Math.ceil(S.outage.retryInSeconds - (Date.now() - S.outage.at) / 1000);
  const next = left > 0 ? `Next try in ${left < 60 ? `${left}s` : `${Math.ceil(left / 60)} min`}.` : 'Trying again now…';
  return (
    <div className="outage-bar" role="status">
      {ICONS.warning}
      <span>GitLab isn't answering{S.board ? `. Showing the board from ${shortTime(S.board.generatedAt)}` : ''}. {next}</span>
      <button type="button" className="btn" disabled={S.loading} onClick={() => syncNow()}>Try now</button>
    </div>
  );
}

// Puck makes new components for every slot each time it draws, which would empty open tabs and drop the keyboard
// focus. So the page is drawn only when it changes; on board changes each part draws itself (PartBoundary).
const PageView = memo(function PageView({ page }: { page: L.Page }) {
  return <Render config={config} data={page as any} />;
});

export function App() {
  useStore();
  useColors();
  useKeys();
  usePageAddress();
  return (
    <>
      <OutageBar />
      {S.editing ? <Editor /> : <PageView key={S.slug} page={L.pageAt(S.layout, S.slug).page} />}
      <Drawer />
      <Dialogs />
      {/* A pop-up that can't be drawn is skipped; the bell still lists it. */}
      <Boundary watch={[N.popups]} failed={() => null}><NotifPopups /></Boundary>
    </>
  );
}
