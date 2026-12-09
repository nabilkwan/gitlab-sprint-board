'use strict';
// The board page: the person's sections on a 12-column grid. In edit mode sections can be selected,
// dragged and resized here; editor.js holds the unsaved layout and the settings panel.
(() => {
  const L = BoardLayout;
  const ROW = 40;
  const main = document.querySelector('#page');
  const grid = Object.assign(document.createElement('div'), { className: 'grid' });
  main.replaceChildren(grid);
  let editing = null; // { selected, onSelect(id), onMove(blocks), onRemove(id) } while the editor is open
  let renderedKey = '';

  const name = (b) => b.title || L.SECTIONS[b.type].name;
  const blocks = () => ui.layout.page.blocks;
  const place = (el, b) => { el.style.gridColumn = `${b.x + 1} / span ${b.w}`; el.style.gridRow = `${b.y + 1} / span ${b.h}`; };
  // The board and the urgent row draw themselves (app.js); the page only gives them a place.
  const OWN = { board: () => els.board, urgent: () => els.urgent };

  // ---------- section contents ----------

  const empty = (text) => h`<div class="blk-empty">${text}</div>`;
  const cardsNow = () => (ui.board?.cards || []).filter((c) => !c.backlog && !c.hidden && !c.view?.hidden);

  function counters() {
    const mrs = cardsNow().flatMap(liveMRs);
    const items = [
      ['needs', 'need you', mrs.filter((m) => m.needsYou).length],
      ['new', 'new comments', mrs.reduce((n, m) => n + m.newComments, 0)],
      ['failed', 'failing pipelines', mrs.filter((m) => m.pipeline?.status === 'failed').length],
      [null, 'open MRs', mrs.filter((m) => m.state === 'opened').length],
    ];
    return `<div class="tiles">${items.map(([key, label, n]) => h`
      <button type="button" class="tile ${key && n && key !== 'new' ? 'hot' : ''} ${key && ui.focus === key ? 'active' : ''}" ${raw(key ? h`data-focus="${key}" title="Show only these on the board"` : 'disabled')}><b>${n}</b><span>${label}</span></button>`).join('')}</div>`;
  }

  function notifications(s) {
    if (!nt.data) return empty('Loading…');
    const items = (nt.data.items || []).filter((n) => !n.bot && (!s.unreadOnly || n.unread));
    return items.length ? `<div class="notif-list-blk">${groupNotifs(items).slice(0, 40).map(groupHtml).join('')}</div>` : empty(s.unreadOnly ? 'All caught up.' : 'No notifications in the last 30 days.');
  }

  function mentions(s) {
    if (!mn.data) return empty('Loading…');
    const items = mn.data.items.filter((m) => !m.bot && (!s.pendingOnly || m.pending)).slice(0, 40);
    if (!items.length) return empty(s.pendingOnly ? 'No pending mentions.' : 'No recent mentions.');
    return `<ul class="blk-list">${items.map((m) => h`
      <li><button type="button" class="blk-item" ${raw(m.cardId ? h`data-open-card="${m.cardId}"` : h`data-href="${m.url}"`)}>
        <span class="row">${raw(avatar(m.author.username, m.author.name))}<b>${m.author.name}</b><span class="ref">${shortRef(m.ref)}</span><time title="${fullDate(m.at)}">${ago(m.at)}</time></span>
        <span class="t">${m.excerpt || m.title}</span>
      </button></li>`).join('')}</ul>`;
  }

  function reviewList(s) {
    placeCards();
    const rows = listRows(s.column);
    if (!rows.length) return empty(`Nothing in ${COLUMN_META[s.column]?.title || 'this column'}.`);
    return `<ul class="blk-list">${rows.map(({ card, mr }) => h`
      <li><button type="button" class="blk-item" data-open-card="${card.id}" ${raw(mr ? h`data-mr="${mr.key}"` : '')}>
        <span class="row">${raw(mr ? statusIcon(mr.pipeline?.status) : '')}<span class="ref">${mr ? shortRef(mr.ref) : card.issues[0] ? shortRef(card.issues[0].ref) : ''}</span>${raw(mr?.needsYou ? '<span class="pill needs">You</span>' : '')}<span class="muted grow">${mr ? mr.reviewers.join(', ') || 'no reviewer' : ''}</span></span>
        <span class="t">${card.title}</span>
      </button></li>`).join('')}</ul>`;
  }

  function pipelines() {
    const rows = cardsNow().flatMap((c) => liveMRs(c).filter((m) => m.pipeline?.status === 'failed').map((m) => ({ c, m })));
    if (!rows.length) return empty('No failing pipelines.');
    return `<ul class="blk-list">${rows.map(({ c, m }) => h`
      <li><button type="button" class="blk-item" data-open-card="${c.id}" data-mr="${m.key}">
        <span class="row">${raw(statusIcon('failed'))}<span class="ref">${shortRef(m.ref)}</span><span class="muted grow">${shortProject(m.project)}</span></span>
        <span class="t">${m.title}</span>
      </button></li>`).join('')}</ul>`;
  }

  function dueSoon(s) {
    const today = new Date(new Date().toDateString());
    const rows = cardsNow().filter((c) => !c.done).flatMap((c) => c.issues.filter((i) => i.dueDate && i.state !== 'closed').map((i) => ({ c, i, days: Math.round((new Date(`${i.dueDate}T00:00:00`) - today) / 86400000) })))
      .filter((r) => r.days <= s.days).sort((a, b) => a.days - b.days);
    if (!rows.length) return empty(`Nothing due in the next ${s.days} days.`);
    const when = (d) => (d < 0 ? `${-d} day${d === -1 ? '' : 's'} late` : d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);
    return `<ul class="blk-list">${rows.map(({ c, i, days }) => h`
      <li><button type="button" class="blk-item" data-open-card="${c.id}">
        <span class="row"><span class="ref">${shortRef(i.ref)}</span><span class="due ${days < 0 ? 'late' : days <= 2 ? 'soon' : ''}">${when(days)}</span></span>
        <span class="t">${i.title}</span>
      </button></li>`).join('')}</ul>`;
  }

  function notes(s, b) {
    return h`<textarea class="note-text" data-notes="${b.id}" maxlength="5000" placeholder="Write anything. It saves on its own." aria-label="${name(b)}">${s.text}</textarea>`;
  }

  function links(s) {
    if (!s.items.length) return empty('No links yet. Edit board to add some.');
    return `<ul class="link-list">${s.items.map((l) => h`<li><a href="${l.url}" target="_blank" rel="noopener noreferrer">${l.title}${raw(ICONS.external)}</a></li>`).join('')}</ul>`;
  }

  function heading(s) {
    return h`<div class="hd hd-${s.size}"><h2>${s.text}</h2>${raw(s.sub ? h`<p>${s.sub}</p>` : '')}</div>`;
  }
  function text(s) {
    return s.text ? h`<div class="txt">${s.text}</div>` : empty('Nothing written yet. Edit board to write here.');
  }
  const spacer = (s) => `<div class="spacer ${s.line ? 'line' : ''}"></div>`;

  const CONTENT = { counters, notifications, mentions, reviewList, pipelines, dueSoon, notes, links, heading, text, spacer };
  // Sections without a title bar unless the person gives them one.
  const BARE = new Set(['heading', 'text', 'spacer']);
  // A section's own design (layout.js STYLE): options become data attributes, colors become CSS variables.
  function dress(el, b) {
    const st = b.style || {};
    for (const k of Object.keys(L.STYLE)) if (st[k]) el.dataset[k] = st[k];
    if (st.background === 'none') el.dataset.bg = 'none';
    else if (st.background) el.style.setProperty('--sec-bg', st.background);
    if (st.text) el.style.setProperty('--sec-text', st.text);
    if (st.accent) el.style.setProperty('--accent', st.accent);
    if (OWN[b.type] && (st.background || st.border || st.shadow)) el.dataset.framed = '';
  }
  const LIVE = new Set(['counters', 'notifications', 'mentions', 'reviewList', 'pipelines', 'dueSoon']);

  // ---------- drawing ----------

  // Outside edit mode a note's text doesn't redraw the page, so typing into it isn't interrupted.
  const keyOf = () => JSON.stringify([editing && editing.selected, blocks().map((b) => (b.type === 'notes' && !editing ? { ...b, settings: {} } : b)), document.documentElement.dataset.theme]);

  function render(force) {
    if (!ui.layout) return;
    const key = keyOf();
    if (!force && key === renderedKey) return;
    renderedKey = key;
    const list = blocks();
    const parts = list.map((b) => {
      const el = document.createElement('section');
      el.className = `blk blk-${b.type} ${OWN[b.type] ? '' : 'blk-framed'} ${editing?.selected === b.id ? 'selected' : ''}`;
      el.dataset.id = b.id;
      el.setAttribute('aria-label', name(b));
      place(el, b);
      dress(el, b);
      if (editing) {
        el.tabIndex = 0;
        el.insertAdjacentHTML('beforeend', h`<div class="blk-bar"><span class="blk-handle" aria-hidden="true">⠿</span><span class="blk-name">${name(b)}</span>
          <button type="button" class="blk-btn" data-blk-remove title="Remove ${name(b)}" aria-label="Remove ${name(b)}">✕</button></div>
          <span class="blk-resize" data-resize aria-hidden="true"></span>`);
      }
      if (OWN[b.type]) {
        const body = Object.assign(document.createElement('div'), { className: 'blk-body' });
        body.append(OWN[b.type]());
        el.append(body);
      } else {
        const title = BARE.has(b.type) && !(b.type === 'text' && b.title) ? '' : h`<h3 class="blk-title">${name(b)}</h3>`;
        el.insertAdjacentHTML('beforeend', h`<div class="blk-card">${raw(title)}<div class="blk-body" data-body="${b.id}">${raw(CONTENT[b.type](b.settings, b))}</div></div>`);
      }
      return el;
    });
    if (!list.length) parts.push(Object.assign(document.createElement('div'), { className: 'page-empty', textContent: editing ? 'Your page is empty. Add a section from the panel.' : 'Your page is empty. Open My board → Edit board to add sections.' }));
    if (editing) {
      const rows = Math.max(0, ...list.map((b) => b.y + b.h)) + 8;
      for (let i = 0; i < L.COLS; i++) {
        const g = Object.assign(document.createElement('div'), { className: 'grid-guide' });
        g.style.gridColumn = String(i + 1);
        g.style.gridRow = `1 / span ${rows}`;
        parts.unshift(g);
      }
    }
    grid.replaceChildren(...parts);
    document.body.classList.toggle('page-editing', !!editing);
  }

  // New data from GitLab: refresh the lists in place.
  function refresh() {
    if (!ui.layout) return;
    for (const b of blocks()) {
      if (!LIVE.has(b.type)) continue;
      const body = grid.querySelector(`[data-body="${b.id}"]`);
      if (body) { const top = body.scrollTop; body.innerHTML = CONTENT[b.type](b.settings, b); body.scrollTop = top; }
    }
  }

  // ---------- using the sections ----------

  grid.addEventListener('click', (e) => {
    if (editing) return;
    const focus = e.target.closest('[data-focus]');
    if (focus) { ui.focus = ui.focus === focus.dataset.focus ? null : focus.dataset.focus; renderBoard(); return; }
    const open = e.target.closest('[data-open-card]');
    if (open && cardById(open.dataset.openCard)) { openDrawer(open.dataset.openCard, open.dataset.mr); return; }
    const href = e.target.closest('[data-href]');
    if (href) { window.open(href.dataset.href, '_blank', 'noopener'); return; }
    const readBtn = e.target.closest('[data-group-read]');
    if (readBtn) { const g = groupNotifs(nt.data.items).find((x) => x.id === readBtn.dataset.groupRead); if (g) markRead(g.items.map((n) => n.id)); return; }
    const head = e.target.closest('[data-group-toggle]');
    if (head) { const id = head.dataset.groupToggle; if (nt.openGroups.has(id)) nt.openGroups.delete(id); else nt.openGroups.add(id); refresh(); return; }
    const item = e.target.closest('[data-notif]');
    if (item) openNotif(item.dataset.notif);
  });

  const noteTimers = {};
  grid.addEventListener('input', (e) => {
    const id = e.target.dataset.notes;
    if (!id || editing) return;
    clearTimeout(noteTimers[id]);
    noteTimers[id] = setTimeout(() => sprintBoard.saveSection(id, { text: e.target.value }).catch((err) => toast(`Note not saved: ${err.message}`, true)), 700);
  });

  // ---------- edit mode: select, drag, resize ----------

  let drag = null;
  // The gap comes from the page design (look.gap), so it's read from the grid itself.
  const step = () => { const gap = parseFloat(getComputedStyle(grid).columnGap) || 0; return { col: (grid.clientWidth - (L.COLS - 1) * gap) / L.COLS + gap, row: ROW + gap }; };

  function moved(b, mode, dx, dy) {
    const S = L.SECTIONS[b.type];
    if (mode === 'resize') return { ...b, w: Math.min(L.COLS - b.x, Math.max(S.minW, b.w + dx)), h: Math.min(40, Math.max(S.minH, b.h + dy)) };
    return { ...b, x: Math.min(L.COLS - b.w, Math.max(0, b.x + dx)), y: Math.max(0, b.y + dy) };
  }
  function showPositions(list) {
    for (const b of list) { const el = grid.querySelector(`.blk[data-id="${b.id}"]`); if (el) place(el, b); }
  }

  grid.addEventListener('pointerdown', (e) => {
    if (!editing || e.button !== 0 || e.target.closest('[data-blk-remove]')) return;
    const el = e.target.closest('.blk');
    if (!el) return;
    const b = blocks().find((x) => x.id === el.dataset.id);
    if (editing.selected !== b.id) editing.onSelect(b.id);
    drag = { id: b.id, mode: e.target.closest('[data-resize]') ? 'resize' : 'move', x: e.clientX, y: e.clientY, from: b, start: blocks(), list: blocks(), started: false };
    grid.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  grid.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.started && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
    drag.started = true;
    grid.classList.add('dragging');
    const { col, row } = step();
    const nb = moved(drag.from, drag.mode, Math.round((e.clientX - drag.x) / col), Math.round((e.clientY - drag.y) / row));
    drag.list = L.reflow(drag.start, nb);
    showPositions(drag.list);
    // Scroll when dragging near the top or bottom of the page.
    const r = main.getBoundingClientRect();
    if (e.clientY > r.bottom - 40) main.scrollBy(0, 12); else if (e.clientY < r.top + 40) main.scrollBy(0, -12);
  });
  function endDrag() {
    if (!drag) return;
    const d = drag;
    drag = null;
    grid.classList.remove('dragging');
    // The dropped section stays where it was put; the others have already settled around it.
    if (d.started) editing.onMove(d.list);
  }
  grid.addEventListener('pointerup', endDrag);
  grid.addEventListener('pointercancel', endDrag);

  grid.addEventListener('click', (e) => {
    if (!editing) return;
    const el = e.target.closest('.blk');
    if (e.target.closest('[data-blk-remove]')) editing.onRemove(el.dataset.id);
    else if (el && editing.selected !== el.dataset.id) editing.onSelect(el.dataset.id);
  });

  // Arrow keys move the selected section, Shift+arrows resize it, Delete removes it.
  grid.addEventListener('keydown', (e) => {
    if (!editing) return;
    const el = e.target.closest('.blk');
    if (!el) return;
    const b = blocks().find((x) => x.id === el.dataset.id);
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); editing.onSelect(b.id); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); editing.onRemove(b.id); return; }
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d) return;
    e.preventDefault();
    const nb = moved(b, e.shiftKey ? 'resize' : 'move', d[0], d[1]);
    // Moving down jumps just past the next section below, so the two swap instead of settling back.
    if (!e.shiftKey && d[1] > 0) {
      const below = blocks().filter((x) => x.id !== b.id && x.x < b.x + b.w && b.x < x.x + x.w && x.y >= b.y + b.h).sort((p, q) => p.y - q.y)[0];
      if (below) nb.y = below.y + 1;
    }
    editing.onMove(L.compact(L.reflow(blocks(), nb)));
    grid.querySelector(`.blk[data-id="${b.id}"]`)?.focus();
  });

  window.boardPage = {
    render,
    refresh,
    // handlers: { selected, onSelect, onMove, onRemove }; null leaves edit mode.
    setEditing(handlers) { editing = handlers; render(true); },
    focus(id) { grid.querySelector(`.blk[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); },
  };
  render(true);
})();
