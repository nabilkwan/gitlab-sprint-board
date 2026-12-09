'use strict';

// Column names, hints and colors come from the person's layout (layout.js); applyLayout() fills this in.
let COLUMN_META = {};
const POLL_MS = 60 * 1000;
const RETRY_MS = [5000, 15000, 30000, 60000];

const $ = (sel, el = document) => el.querySelector(sel);
const els = {
  severity: document.querySelector('#severityFilter'), sort: document.querySelector('#sortBy'),
  board: $('#board'), stats: $('#stats'), search: $('#search'), showDone: $('#showDone'), showHidden: $('#showHidden'),
  refresh: $('#refreshBtn'), syncLabel: $('#syncLabel'), drawer: $('#drawer'), scrim: $('#scrim'),
  trackBtn: $('#trackBtn'), trackDialog: $('#trackDialog'), trackForm: $('#trackForm'), trackInput: $('#trackInput'),
  trackError: $('#trackError'), trackCancel: $('#trackCancel'), toast: $('#toast'),
};

// The urgent row is drawn apart from the columns, so the page can place each in its own section.
els.urgent = Object.assign(document.createElement('div'), { className: 'urgent-wrap' });
// Card clicks, drags and keys work the same in the columns and in the urgent row.
function onCards(type, fn) {
  els.board.addEventListener(type, fn);
  els.urgent.addEventListener(type, fn);
}

const ui = {
  board: null,
  loading: false,
  focus: null, // 'needs' | 'failed' | 'new'
  openCardId: null,
  openMrKey: null,
  mrTab: 'comments',
  openIssueKey: null,
  openDraft: null,
  unresolvedOnly: false,
  logCache: new Map(),
  issueTab: 'description',
  issueCache: new Map(),
  hideBots: true,
  detailCache: new Map(),
  dragId: null,
  lastSync: 0,
};

// ---------- helpers ----------

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function h(strings, ...vals) {
  return strings.reduce((out, s, i) => out + s + (i < vals.length ? (vals[i] && vals[i].__html !== undefined ? vals[i].__html : esc(vals[i])) : ''), '');
}
const raw = (html) => ({ __html: html });

// Shorter project names on cards, from config.shortNames: [["regex", "replacement"], ...], applied in order.
let shortNameRules = [];
function applyUiSettings(settings) {
  shortNameRules = (settings?.shortNames || []).flatMap(([re, to]) => { try { return [[new RegExp(re), to]]; } catch { return []; } });
}
const draftsLabel = () => ui.board?.ui?.draftsDir || '~/mr-drafts';
function shortProject(path) {
  return shortNameRules.reduce((out, [re, to]) => out.replace(re, to), path);
}
function shortRef(ref) {
  const m = ref.match(/^(.*?)([#!]\d+)$/);
  return m ? `${shortProject(m[1])}${m[2]}` : ref;
}
function ago(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}
function fullDate(iso) { return iso ? new Date(iso).toLocaleString() : ''; }
function dur(sec) {
  if (sec == null) return '';
  sec = Math.round(sec);
  return sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
}
function hue(str) { let x = 0; for (const c of String(str)) x = (x * 31 + c.charCodeAt(0)) % 360; return x; }
function avatar(username, name, lg) {
  const initials = (name || username || '?').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
  return h`<span class="avatar ${lg ? 'lg' : ''}" style="background:hsl(${hue(username)} 65% 70%)" title="${name || username}">${initials}</span>`;
}

const ICONS = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5 10 17 19 7"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M9 6v12M15 6v12"/></svg>',
  dot: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>',
  slash: '<svg viewBox="0 0 24 24"><path d="M7 17 17 7"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><path d="M12 8v8M8 12h8"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/></svg>',
  thread: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 17v5M5 17h14l-2-6V4H7v7z"/></svg>',
  external: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  flag: '<svg viewBox="0 0 24 24"><path d="M5 21V4h11l-1.5 4L16 12H5"/></svg>',
};
function statusIcon(status, title) {
  const s = status || 'none';
  const icon = { success: ICONS.check, failed: ICONS.x, canceled: ICONS.slash, skipped: ICONS.slash, manual: ICONS.gear, running: '', none: ICONS.dot }[s] ?? ICONS.pause;
  return `<span class="st ${esc(s)}" title="${esc(title || 'Pipeline: ' + s)}">${icon}</span>`;
}

function toast(msg, isErr) {
  els.toast.textContent = msg;
  els.toast.classList.toggle('err', !!isErr);
  els.toast.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => els.toast.classList.remove('show'), 2600);
}

// The board's own popup, used instead of the browser's confirm and alert. Resolves with the chosen
// action's key, or null when closed with Escape. actions: [{ key, label, kind: 'primary' | 'danger' }].
function ask({ title, text = '', actions = [{ key: 'ok', label: 'OK', kind: 'primary' }] }) {
  return new Promise((done) => {
    const d = Object.assign(document.createElement('dialog'), { className: 'dialog ask' });
    d.setAttribute('aria-label', title);
    d.innerHTML = h`<form method="dialog">
      <h3>${title}</h3>${raw(text ? h`<p class="muted">${text}</p>` : '')}
      <div class="dialog-actions">${raw(actions.map((a) => h`<button class="btn ${a.kind ? `btn-${a.kind}` : ''}" value="${a.key}">${a.label}</button>`).join(''))}</div>
    </form>`;
    d.addEventListener('close', () => { d.remove(); done(d.returnValue || null); });
    document.body.append(d);
    d.showModal();
    (d.querySelector('.btn-primary') || d.querySelector('.btn')).focus();
  });
}
// A yes-or-no question; resolves true only for the yes button.
const sure = async (title, text, yes, kind = 'primary') => (await ask({ title, text, actions: [{ key: 'no', label: 'Cancel' }, { key: 'yes', label: yes, kind }] })) === 'yes';

// ---------- layout: columns, rules, card details and look ----------

function applyLayout(layout) {
  ui.layout = layout;
  const D = BoardLayout.META;
  const meta = {};
  for (const c of layout.columns) {
    // A column made for one status keeps that status's own hint; others say what they show.
    const shows = c.statuses.length === 1 && !c.when.length ? D[c.statuses[0]].hint : c.statuses.length ? c.statuses.map((st) => D[st].title).join(' + ') : 'Any status';
    meta[c.id] = { title: c.title, hint: c.when.length ? `${shows}, only if ${c.when.map(BoardLayout.describe).join(' and ')}` : shows };
  }
  meta.urgent = { title: layout.urgent.title, hint: D.urgent.hint };
  meta.tray = { title: D.tray.title, hint: D.tray.hint };
  COLUMN_META = meta;
  const root = document.documentElement;
  // Status chips keep their status color even when no column is named after the status.
  for (const st of BoardLayout.BUILT_IN) root.style.setProperty(`--c-${st}`, BoardLayout.DEFAULT_COLORS[st]);
  for (const c of layout.columns) root.style.setProperty(`--c-${c.id}`, c.color);
  root.style.setProperty('--c-urgent', layout.urgent.color);
  root.style.setProperty('--c-tray', '#94a3b8');
  root.style.setProperty('--accent', layout.look.accent);
  root.dataset.theme = layout.look.theme;
  root.dataset.density = layout.look.density;
  root.dataset.hide = BoardLayout.CARD_PARTS.filter((k) => !layout.card[k]).join(' ');
  for (const k of Object.keys(BoardLayout.LOOK)) root.dataset[k === 'background' ? 'pageBg' : k] = layout.look[k];
  if (layout.look.backgroundColor) root.style.setProperty('--page-bg', layout.look.backgroundColor); else root.style.removeProperty('--page-bg');
  root.dataset.stats = layout.look.stats ? 'on' : 'off';
  root.dataset.filters = layout.look.filters ? 'on' : 'off';
  const brand = document.querySelector('.brand > span');
  if (brand) brand.textContent = layout.look.name || 'Sprint Board';
  document.title = layout.look.name || 'Sprint Board';
  window.boardPage?.render();
}
// The columns a card can be in, in board order.
// A board status in words, e.g. "Created MR". Columns can have other names.
const statusName = (st) => (st === 'urgent' ? ui.layout.urgent.title : BoardLayout.META[st].title);
// "Not in a column" only counts while a card is in it.
const shownColumns = () => [...BoardLayout.lanes(ui.layout).map((c) => c.id), 'urgent', ...((ui.board?.cards || []).some((c) => c.view?.column === 'tray') ? ['tray'] : [])];
// Where the board would put the card if it hadn't been moved by hand.
const autoColumn = (card) => BoardLayout.place({ ...card, manual: false }, ui.layout).column;
function placeCards() {
  for (const c of ui.board?.cards || []) c.view = BoardLayout.place(c, ui.layout);
}
applyLayout(BoardLayout.sanitize(null));

// The board editor (editor.js) previews and saves layouts through these.
window.sprintBoard = {
  layout: () => ui.layout,
  preview(layout) {
    applyLayout(layout);
    renderBoard();
    if (ui.openCardId) renderDrawer(false);
  },
  async save(layout) {
    const saved = await api('/api/layout', { layout });
    this.preview(BoardLayout.sanitize(saved.layout));
    // What the board tracks changed, so fetch the cards again.
    if (saved.refetch) load(true, false);
  },
  // A section's own content, like a note, saves without redrawing the page.
  async saveSection(id, settings) {
    const layout = JSON.parse(JSON.stringify(ui.layout));
    const block = layout.page.blocks.find((b) => b.id === id);
    if (!block) return;
    Object.assign(block.settings, settings);
    const saved = await api('/api/layout', { layout });
    if (!ui.editing) ui.layout = BoardLayout.sanitize(saved.layout);
  },
};

async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- data ----------

// manual = the user pressed Sync. Background polls stay quiet and don't redraw an open side panel.
async function load(force, manual = force) {
  if (ui.loading) return;
  ui.loading = true;
  clearTimeout(ui.retryTimer);
  els.refresh.classList.add('spinning');
  els.refresh.disabled = true;
  try {
    const prev = ui.board?.generatedAt;
    ui.board = await api('/api/board' + (force ? '?refresh=1' : ''));
    applyUiSettings(ui.board.ui);
    // While the editor is open its unsaved preview stays on screen.
    if (!ui.editing) {
      // A layout the page can't draw must never stop the board from loading.
      try { applyLayout(BoardLayout.sanitize(ui.board.layout)); } catch (e) {
        console.error(e);
        applyLayout(BoardLayout.sanitize(null));
        toast("Your saved layout couldn't be shown, so the default board is showing. Edit board and Save to fix it.", true);
      }
    }
    ui.lastSync = Date.now();
    ui.failures = 0;
    renderBoard();
    if (ui.openCardId && (manual || prev !== ui.board.generatedAt)) {
      if (!cardById(ui.openCardId)) closeDrawer();
      else if (manual) renderDrawer(false);
    }
    if (listEls.dialog.open) renderList();
  } catch (e) {
    // Usually a moment when the service restarts or the network drops: retry on a backoff instead of waiting for the next poll.
    ui.failures = (ui.failures || 0) + 1;
    const wait = RETRY_MS[Math.min(ui.failures - 1, RETRY_MS.length - 1)];
    ui.retryTimer = setTimeout(() => load(false, false), wait);
    if (manual || ui.failures === 3) toast(`Sync failed (${e.message}). Retrying automatically.`, true);
    if (!ui.board) els.board.innerHTML = h`<div class="empty-board">Can't reach the board server yet (${e.message}). Retrying in ${Math.round(wait / 1000)}s…</div>`;
  } finally {
    ui.loading = false;
    els.refresh.classList.remove('spinning');
    els.refresh.disabled = false;
    updateSyncLabel();
  }
}
function updateSyncLabel() {
  if (ui.failures) { els.syncLabel.textContent = 'Retrying…'; els.refresh.classList.add('btn-warn'); return; }
  els.refresh.classList.remove('btn-warn');
  const at = ui.board?.generatedAt;
  els.syncLabel.textContent = at ? `Synced ${ago(at)}` : 'Sync';
  els.refresh.classList.toggle('live', !!ui.live);
  els.refresh.title = (at ? `GitLab data from ${fullDate(at)}. Click or press R to fetch now.` : 'Fetch from GitLab now (R)')
    + (ui.live ? '\nLive: changes in GitLab show up within about 20 seconds.' : '\nLive updates not connected; checking every minute.');
}

function cardById(id) { return ui.board?.cards.find((c) => c.id === id); }
function liveMRs(card) { return card.mrs.filter((m) => m.state !== 'closed'); }

const SEVERITY_NAMES = { 1: 'Minimal', 2: 'Medium', 3: 'Serious', 4: 'Critical', 5: 'Urgent' };
const SORTS = {
  activity: (a, b) => (b.attention - a.attention) || b.updatedAt.localeCompare(a.updatedAt),
  severity: (a, b) => ((b.severityLevel || 0) - (a.severityLevel || 0)) || prioNum(a) - prioNum(b) || b.updatedAt.localeCompare(a.updatedAt),
  priority: (a, b) => prioNum(a) - prioNum(b) || ((b.severityLevel || 0) - (a.severityLevel || 0)) || b.updatedAt.localeCompare(a.updatedAt),
  updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
};
function prioNum(c) { return c.priority ? Number(c.priority.slice(1)) : 9; }

function matchesFilters(card) {
  if (card.backlog) return false;
  const sev = els.severity.value;
  if (sev === 'none' && card.severityLevel) return false;
  if (sev !== 'all' && sev !== 'none' && (card.severityLevel || 0) < Number(sev)) return false;
  if (!els.showDone.checked && card.done) return false;
  if (!els.showHidden.checked && (card.hidden || card.view?.hidden)) return false;
  if (ui.focus === 'needs' && !liveMRs(card).some((m) => m.needsYou)) return false;
  if (ui.focus === 'failed' && !liveMRs(card).some((m) => m.pipeline?.status === 'failed')) return false;
  if (ui.focus === 'new' && !liveMRs(card).some((m) => m.newComments > 0)) return false;
  const q = els.search.value.trim().toLowerCase();
  if (!q) return true;
  const hay = [card.title, ...card.issues.flatMap((i) => [i.ref, shortRef(i.ref), `#${i.iid}`, i.title, ...i.labels]),
    ...card.mrs.flatMap((m) => [m.ref, shortRef(m.ref), `!${m.iid}`, m.title, m.sourceBranch, ...m.reviewers])].join(' ').toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

// ---------- board ----------

function renderStats() {
  const cards = ui.board.cards.filter((c) => !c.hidden && !c.backlog);
  const mrs = cards.flatMap(liveMRs);
  const needs = mrs.filter((m) => m.needsYou).length;
  const failed = mrs.filter((m) => m.pipeline?.status === 'failed').length;
  const fresh = mrs.reduce((n, m) => n + m.newComments, 0);
  const openMRs = mrs.filter((m) => m.state === 'opened').length;
  const items = [
    { key: 'needs', label: 'need you', n: needs, hot: needs > 0 },
    { key: 'new', label: 'new comments', n: fresh, hot: false },
    { key: 'failed', label: 'failing pipelines', n: failed, hot: failed > 0 },
  ];
  els.stats.innerHTML = items.map((s) => h`<span class="stat ${s.hot ? 'hot' : ''} ${ui.focus === s.key ? 'active' : ''}" data-focus="${s.key}" title="Show only these"><b>${s.n}</b> ${s.label}</span>`).join('')
    + h`<span class="stat wide" title="Open merge requests"><b>${openMRs}</b> open MRs</span>`;
}

function renderBoard() {
  if (!ui.board) return;
  renderStats();
  placeCards();
  const ids = BoardLayout.lanes(ui.layout).map((c) => c.id);
  const byCol = Object.fromEntries([...ids, 'urgent', 'tray'].map((c) => [c, []]));
  for (const c of [...ui.board.cards].sort(SORTS[els.sort.value] || SORTS.activity)) if (matchesFilters(c)) byCol[c.view.column]?.push(c);
  const saved = byCol.tray.length ? [...ids, 'tray'] : ids;
  // The column picked from the tabs goes first, for this visit only; the saved order stays as it is.
  const columns = saved.includes(ui.laneFirst) ? [ui.laneFirst, ...saved.filter((c) => c !== ui.laneFirst)] : saved;
  renderBadges();

  const urgent = byCol.urgent;
  const urgentHtml = h`
    <section class="urgent-lane column ${urgent.length ? '' : 'is-empty'} ${ui.urgentFolded ? 'folded' : ''}" data-col="urgent">
      <div class="column-head">
        <span class="column-dot"></span>
        <span class="column-title">${COLUMN_META.urgent.title}</span>
        <span class="column-hint" style="padding:0;margin:0">${urgent.length ? COLUMN_META.urgent.hint : 'No severity 4–5 work items, and nothing called back after approval'}</span>
        <span class="column-count">${urgent.length}</span>
        ${raw(urgent.length ? h`<button class="btn btn-sm btn-ghost urgent-fold" type="button" data-fold-urgent aria-expanded="${ui.urgentFolded ? 'false' : 'true'}">${ui.urgentFolded ? 'Show' : 'Fold'}</button>` : '')}
      </div>
      ${raw(urgent.length ? `<div class="urgent-body">${urgent.map(renderCard).join('')}</div>` : '')}
    </section>`;

  // On narrow screens the columns scroll sideways, one or a few at a time; tabs jump between them.
  const scrolled = $('.lanes', els.board)?.scrollLeft || 0;
  const tabs = h`<nav class="lane-tabs" aria-label="Columns">${raw(saved.map((col) => h`
    <button type="button" class="lane-tab" data-goto="${col}" style="--col: var(--c-${col})"><span class="column-dot"></span>${COLUMN_META[col].title}<span class="n">${byCol[col].length}</span></button>`).join(''))}</nav>`;
  els.board.style.setProperty('--lanes', columns.length);
  els.urgent.innerHTML = urgentHtml;
  els.board.innerHTML = tabs + '<div class="lanes">' + columns.map((col) => {
    const cards = byCol[col];
    return h`
      <section class="column" data-col="${col}" style="--col: var(--c-${col})">
        <div class="column-head">
          <span class="column-dot"></span>
          <span class="column-title">${COLUMN_META[col].title}</span>
          <span class="column-count">${cards.length}</span>
        </div>
        <div class="column-hint">${COLUMN_META[col].hint}</div>
        <div class="column-body">
          ${raw(cards.length ? cards.map(renderCard).join('') : '<div class="column-empty">Nothing here</div>')}
        </div>
      </section>`;
  }).join('') + '</div>';
  const lanes = $('.lanes', els.board);
  lanes.scrollLeft = scrolled;
  lanes.addEventListener('scroll', followSwipe, { passive: true });
  markLaneTab();
  window.boardPage?.refresh();
}

// The highlighted tab is the column you chose. Scrolling sideways doesn't move it, except when only
// one column fits on screen (phones), where it follows the column you swiped to.
function markLaneTab() {
  const tabs = [...els.board.querySelectorAll('.lane-tab')];
  if (!tabs.some((t) => t.dataset.goto === ui.laneTab)) ui.laneTab = tabs[0]?.dataset.goto;
  for (const t of tabs) {
    const on = t.dataset.goto === ui.laneTab;
    t.classList.toggle('active', on);
    t.setAttribute('aria-current', on ? 'true' : 'false');
  }
}
// Puts a column first and slides every column from where it was to where it is now.
function bringToFront(col) {
  const before = new Map([...els.board.querySelectorAll('.lanes > .column')].map((c) => [c.dataset.col, c.getBoundingClientRect().left]));
  ui.laneTab = col;
  ui.laneFirst = col;
  $('.lanes', els.board).scrollLeft = 0;
  renderBoard();
  const lanes = $('.lanes', els.board);
  lanes.scrollLeft = 0;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const slides = [];
  for (const c of lanes.children) {
    const from = before.get(c.dataset.col);
    if (from == null) continue;
    const dx = from - c.getBoundingClientRect().left;
    if (dx) slides.push(c.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1)' }));
  }
  // Snap scrolling would chase the sliding columns, so it waits until they are in place.
  lanes.style.scrollSnapType = 'none';
  Promise.allSettled(slides.map((a) => a.finished)).then(() => { lanes.style.scrollSnapType = ''; lanes.scrollLeft = 0; });
}
let laneScrollTimer;
function followSwipe() {
  clearTimeout(laneScrollTimer);
  laneScrollTimer = setTimeout(() => {
    const lanes = $('.lanes', els.board);
    const first = lanes?.firstElementChild;
    if (!first || first.offsetWidth < lanes.clientWidth * 0.75) return;
    // Layout positions, so a column still sliding into place doesn't count as where it is.
    let best = null;
    for (const c of lanes.children) { const d = Math.abs(c.offsetLeft - first.offsetLeft - lanes.scrollLeft); if (!best || d < best.d) best = { d, col: c.dataset.col }; }
    ui.laneTab = best.col;
    markLaneTab();
    els.board.querySelector(`.lane-tab[data-goto="${best.col}"]`)?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, 120);
}
onCards('click', (e) => {
  const tab = e.target.closest('[data-goto]');
  if (tab) {
    bringToFront(tab.dataset.goto);
    els.board.querySelector(`.lane-tab[data-goto="${tab.dataset.goto}"]`)?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    return;
  }
  if (e.target.closest('[data-fold-urgent]')) {
    ui.urgentFolded = !ui.urgentFolded;
    localStorage.setItem('urgentFolded', ui.urgentFolded);
    renderBoard();
  }
});

function renderCard(card) {
  const live = liveMRs(card);
  const needs = live.some((m) => m.needsYou);
  const fresh = live.reduce((n, m) => n + m.newComments, 0);
  const refs = card.issues.length
    ? card.issues.map((i) => h`<span class="ref ${i.state === 'closed' ? 'closed' : ''}" title="${i.ref}">${shortRef(i.ref)}</span>`).join('')
    : h`<span class="ref" title="MR not linked to a work item">no work item</span>`;
  const prio = (card.severityLevel ? h`<span class="pill sev sev${card.severityLevel}" title="Severity ${card.severityLevel} - ${card.severity}">S${card.severityLevel} ${card.severity}</span>` : '')
    + (card.priority ? h`<span class="pill ${card.priority.toLowerCase()}">${card.priority}</span>` : '');
  const flags = [
    needs ? h`<span class="pill needs" title="Assigned back to you with reviewer comments">${raw(ICONS.flag)}You</span>` : '',
    fresh ? h`<span class="pill new" title="New comments since you last opened the MR">${fresh} new</span>` : '',
    !live.length && (card.drafts || []).some((f) => f.kind === 'md') ? h`<span class="pill draftready" title="An MR draft for this work item is in ${draftsLabel()}">MR draft</span>` : '',
    card.manual ? h`<span class="pill manual" title="Moved by you. Goes back to automatic when the status changes.">${raw(ICONS.pin)}</span>` : '',
    card.done ? '<span class="pill done">Done</span>' : '',
    card.hidden ? '<span class="pill hiddenp">Hidden</span>' : '',
  ].join('');

  const mrRows = card.mrs.filter((m) => m.state !== 'closed').map((m) => {
    const proj = shortProject(m.project);
    return h`
      <div class="mr-row ${m.state}" data-mr="${m.key}" title="${m.title}">
        ${raw(statusIcon(m.pipeline?.status))}
        <span class="mr-ref">!${m.iid}</span>
        <span class="mr-proj">${proj}</span>
        <span class="mr-meta">
          ${raw(m.isTest ? '<span class="pill test">test</span>' : '')}
          ${raw(m.state === 'merged' ? '<span class="pill done">merged</span>' : '')}
          ${raw(m.draft ? '<span class="pill draft">draft</span>' : '')}
          ${raw(m.conflicts ? '<span class="pill conflict">conflict</span>' : '')}
          ${raw(m.unresolved ? `<span class="count unres" title="Unresolved threads">${ICONS.thread}${m.unresolved}</span>` : '')}
          <span class="count" title="Comments">${raw(ICONS.chat)}${m.commentCount}</span>
          <span class="col-chip" style="--col: var(--c-${m.auto})" title="${statusName(m.auto)}: ${m.reason}"><span class="status-dot"></span></span>
        </span>
      </div>`;
  }).join('');

  const last = live.map((m) => m.lastComment && { ...m.lastComment, mr: m }).filter(Boolean).sort((a, b) => b.at.localeCompare(a.at))[0];
  const urgentMr = live.find((m) => m.urgent);
  const urgentHtml = urgentMr ? h`<div class="card-urgent">${raw(ICONS.flag)} !${urgentMr.iid}: ${urgentMr.urgentReason}</div>` : '';
  const lastHtml = urgentMr ? '' : last && (needs || fresh) ? h`<div class="card-last"><span><b>${last.by}</b> on !${last.mr.iid}: ${last.excerpt}</span></div>` : '';

  return h`
    <article class="card ${card.done ? 'is-done' : ''} ${card.hidden || card.view?.hidden ? 'is-hidden' : ''} ${needs ? 'attn' : ''} ${card.view?.highlight ? 'hl' : ''}"
      draggable="true" tabindex="0" data-card="${card.id}" style="--col: var(--c-${card.view?.column || card.column})${card.view?.highlight ? `; --hl: ${card.view.highlight}` : ''}">
      <div class="card-top">${raw(refs)}${raw(prio)}<span class="card-flags">${raw(flags)}</span></div>
      <div class="card-title">${card.title}</div>
      ${raw(mrRows ? `<div class="card-mrs">${mrRows}</div>` : '')}
      ${raw(urgentHtml)}${raw(lastHtml)}
      <div class="card-foot"><span class="reason">${card.reason}</span><time title="${fullDate(card.updatedAt)}">${ago(card.updatedAt)}</time></div>
    </article>`;
}

// ---------- drag & drop ----------

onCards('dragstart', (e) => {
  const card = e.target.closest('.card');
  if (!card) return;
  ui.dragId = card.dataset.card;
  card.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', ui.dragId);
});
onCards('dragend', (e) => {
  e.target.closest('.card')?.classList.remove('dragging');
  document.querySelectorAll('.drop-target').forEach((c) => c.classList.remove('drop-target'));
  ui.dragId = null;
});
onCards('dragover', (e) => {
  const col = e.target.closest('.column');
  if (!col || !ui.dragId) return;
  e.preventDefault();
  document.querySelectorAll('.drop-target').forEach((c) => c !== col && c.classList.remove('drop-target'));
  col.classList.add('drop-target');
});
onCards('drop', (e) => {
  const col = e.target.closest('.column');
  if (!col || !ui.dragId) return;
  e.preventDefault();
  moveCard(ui.dragId, col.dataset.col);
});

async function moveCard(cardId, column) {
  const card = cardById(cardId);
  if (!card || card.view?.column === column) return;
  const prev = { column: card.column, manual: card.manual };
  const reset = column === autoColumn(card);
  if (column === 'tray' && !reset) return toast('"Not in a column" only holds cards no column shows. Edit board to give them a column.', true);
  card.column = column;
  card.manual = !reset;
  renderBoard();
  if (ui.openCardId === cardId) renderDrawer(false);
  try {
    await api('/api/move', { cardId, column: reset ? null : column, auto: card.auto });
    toast(reset ? `Back to automatic: ${COLUMN_META[column].title}` : `Moved to ${COLUMN_META[column].title}`);
  } catch (e) {
    Object.assign(card, prev);
    renderBoard();
    toast(`Move failed: ${e.message}`, true);
  }
}

// ---------- drawer ----------

onCards('click', (e) => {
  const cardEl = e.target.closest('.card');
  if (!cardEl) return;
  const mrEl = e.target.closest('.mr-row');
  openDrawer(cardEl.dataset.card, mrEl?.dataset.mr);
});
onCards('keydown', (e) => {
  if (e.key === 'Enter' && e.target.classList.contains('card')) openDrawer(e.target.dataset.card);
});

// The top bar can wrap on narrow windows, so the side panel starts at its measured height.
const topbar = $('.topbar');
new ResizeObserver(() => document.documentElement.style.setProperty('--topbar-h', `${topbar.offsetHeight}px`)).observe(topbar, { box: 'border-box' });

function openDrawer(cardId, mrKey, issueKey) {
  const card = cardById(cardId);
  if (!card) return;
  ui.openCardId = cardId;
  const live = liveMRs(card);
  ui.openMrKey = issueKey ? null : mrKey || (live.find((m) => m.needsYou) || live.find((m) => m.newComments) || live[0])?.key || null;
  // No live MR yet: show the work item itself (description, comments, screenshots).
  ui.openIssueKey = issueKey || (ui.openMrKey ? null : card.issues[0]?.key || null);
  if (!ui.openMrKey && !ui.openIssueKey) ui.openMrKey = card.mrs[0]?.key || null;
  renderDrawer(true);
  els.scrim.hidden = false;
  els.drawer.classList.add('open');
  els.drawer.setAttribute('aria-hidden', 'false');
  els.drawer.focus();
}
function closeDrawer() {
  ui.openCardId = null;
  ui.openMrKey = null;
  ui.openIssueKey = null;
  ui.openDraft = null;
  els.drawer.classList.remove('open');
  els.drawer.setAttribute('aria-hidden', 'true');
  els.scrim.hidden = true;
}
els.scrim.addEventListener('click', closeDrawer);

function renderDrawer(loadMr) {
  const card = cardById(ui.openCardId);
  if (!card) { closeDrawer(); return; }
  const multiIssue = card.issues.length > 1;

  const issues = card.issues.map((i) => h`
    <div class="issue-item">
      <a class="ref ${i.state === 'closed' ? 'closed' : ''}" href="${i.url}" target="_blank" rel="noopener">${shortRef(i.ref)} ${raw(ICONS.external)}</a>
      <span>${i.title}</span>
      ${raw(i.state === 'closed' ? '<span class="pill done">closed</span>' : '')}
      ${raw(i.tracked ? h`<button class="btn btn-sm btn-ghost" data-untrack="${i.ref}">Stop tracking</button>` : '')}
      ${raw(multiIssue ? h`<button class="btn btn-sm btn-ghost" data-split-issue="${i.ref}" title="Show this work item as its own card">Separate</button>` : '')}
      <span class="labels">${raw(i.labels.filter((l) => !l.startsWith('Team::')).map((l) => h`<span class="label">${l}</span>`).join(''))}</span>
    </div>`).join('');

  const auto = autoColumn(card);
  const options = shownColumns().filter((k) => k !== 'tray' || auto === 'tray').map((k) => h`<option value="${k}" ${k === card.view?.column ? 'selected' : ''}>${COLUMN_META[k].title}${k === auto ? ' (auto)' : ''}</option>`).join('');

  const navGroups = [
    ['Merge requests', card.mrs.filter((m) => m.state !== 'closed' && !m.isTest)],
    ['Test MRs', card.mrs.filter((m) => m.state !== 'closed' && m.isTest)],
    ['Closed (superseded)', card.mrs.filter((m) => m.state === 'closed')],
  ].filter(([, list]) => list.length);

  const issueNav = card.issues.length ? h`<h4>Work items</h4>` + card.issues.map((i) => h`
    <button class="mr-tab ${i.key === ui.openIssueKey ? 'active' : ''} ${i.state === 'closed' ? 'closed' : ''}" data-open-issue="${i.key}">
      <span class="row"><b class="mr-ref" style="font:600 12px var(--mono)">#${i.iid}</b><span class="muted" style="font-size:12px">${shortProject(i.project)}</span>${raw(i.state === 'closed' ? '<span class="pill done">closed</span>' : '')}</span>
      <span class="t">${i.title}</span>
    </button>`).join('') : '';

  const drafts = card.drafts || [];
  const draftMd = drafts.filter((f) => f.kind === 'md');
  const draftImgs = drafts.filter((f) => f.kind === 'image');
  const draftNav = drafts.length ? h`<h4 title="Files in ${draftsLabel()} named after this work item">MR drafts</h4>` + draftMd.map((f) => h`
    <button class="mr-tab ${f.name === ui.openDraft ? 'active' : ''}" data-open-draft="${f.name}">
      <span class="row"><b class="mr-ref" style="font:600 12px var(--mono)">${f.name}</b></span>
      <span class="row muted" style="font-size:11.5px">edited ${ago(f.modifiedAt)}</span>
    </button>`).join('') + (draftImgs.length ? h`
    <button class="mr-tab ${ui.openDraft === '__images' ? 'active' : ''}" data-open-draft="__images">
      <span class="row"><b style="font-size:12.5px">Screenshots</b><span class="muted" style="font-size:12px">${draftImgs.length}</span></span>
    </button>` : '') : '';

  const nav = issueNav + draftNav + navGroups.map(([title, list]) => h`<h4>${title}</h4>` + list.map((m) => h`
    <button class="mr-tab ${m.key === ui.openMrKey ? 'active' : ''} ${m.state}" data-open-mr="${m.key}">
      <span class="row">${raw(statusIcon(m.pipeline?.status))}<b class="mr-ref" style="font:600 12px var(--mono)">!${m.iid}</b><span class="muted" style="font-size:12px">${shortProject(m.project)}</span></span>
      <span class="t">${m.title}</span>
      <span class="row">
        <span class="col-chip" style="--col: ${m.state === 'closed' ? 'var(--faint)' : `var(--c-${m.auto})`}"><span class="status-dot"></span>${m.state === 'merged' ? 'Merged' : m.state === 'closed' ? 'Closed' : statusName(m.auto)}</span>
        ${raw(m.needsYou ? '<span class="pill needs">You</span>' : '')}
        ${raw(m.newComments ? `<span class="pill new">${m.newComments} new</span>` : '')}
      </span>
    </button>`).join('')).join('');

  const mentioned = (card.mentionedMRs || []).length ? h`<h4 title="These MRs mention this work item but close a different one">Mentioned in</h4><div class="mentioned">${raw(card.mentionedMRs.map((m) => h`
    <a href="${m.url}" target="_blank" rel="noopener" title="${m.title}">${raw(statusIcon(m.pipeline?.status))}<span class="mr-ref">${shortRef(m.ref)}</span><span class="tt">${m.title}</span></a>`).join(''))}</div>` : '';

  els.drawer.innerHTML = h`
    <div class="dr-head" style="--col: var(--c-${card.view?.column || card.column})">
      <div class="dr-head-row">
        <h2 class="dr-title">${card.title}</h2>
        <button class="btn btn-ghost dr-close" data-close title="Close (Esc)">${raw(ICONS.close)}</button>
      </div>
      ${raw(issues ? `<div class="issue-list">${issues}</div>` : '<div class="muted" style="font-size:13px">This MR isn\'t linked to a work item you\'re assigned to.</div>')}
      <div class="dr-controls">
        <span class="col-chip"><span class="status-dot" style="background:var(--col)"></span></span>
        <select class="col-select" data-move title="Move to column">${raw(options)}</select>
        ${raw(card.manual ? h`<button class="btn btn-sm" data-reset title="Let the board place it again">Reset to auto (${COLUMN_META[auto]?.title || 'hidden column'})</button>` : '')}
        <span class="reason">${card.reason}</span>
        <span class="spacer"></span>
        <button class="btn btn-sm btn-ghost" data-hide="${card.hidden ? '0' : '1'}">${card.hidden ? 'Unhide card' : 'Hide card'}</button>
      </div>
    </div>
    <div class="dr-body">
      <nav class="mr-nav">${raw((nav || '<div class="muted" style="padding:10px;font-size:13px">No merge requests yet.</div>') + (navGroups.length ? '' : '<div class="muted" style="padding:4px 6px;font-size:12px">No merge requests yet.</div>') + mentioned)}</nav>
      <section class="mr-pane" id="mrPane">${raw(ui.openMrKey || ui.openIssueKey || ui.openDraft ? '' : renderNoMr(card))}</section>
    </div>`;

  if (ui.openDraft) renderDraftPane();
  else if (ui.openIssueKey) renderIssuePane(loadMr);
  else if (ui.openMrKey) renderMrPane(loadMr);
}

function renderNoMr(card) {
  const br = card.branches.length
    ? '<p>Branches found:</p><ul>' + card.branches.map((b) => h`<li><span class="branch">${b.name}</span> <span class="muted">${b.where} · ${shortProject(b.project)}</span></li>`).join('') + '</ul>'
    : `<p>No <code>&lt;iid&gt;-…</code> branch found locally or on GitLab yet. Drag the card to <b>In progress</b> when you start.</p>`;
  return `<div class="tab-body">${br}</div>`;
}

async function renderDraftPane() {
  const pane = $('#mrPane');
  const card = cardById(ui.openCardId);
  if (!pane || !card) return;
  const imgs = (card.drafts || []).filter((f) => f.kind === 'image');
  const gallery = imgs.length ? h`<div class="draft-gallery">${raw(imgs.map((f) => h`
    <figure><a href="/api/draftfile?name=${encodeURIComponent(f.name)}" target="_blank" rel="noopener"><img src="/api/draftfile?name=${encodeURIComponent(f.name)}&v=${encodeURIComponent(f.modifiedAt)}" alt="${f.name}" loading="lazy"></a>
    <figcaption>${f.name}<span class="muted"> · ${ago(f.modifiedAt)}</span></figcaption></figure>`).join(''))}</div>` : h`<p class="muted">No screenshots for this work item in ${draftsLabel()}.</p>`;
  if (ui.openDraft === '__images') {
    pane.innerHTML = h`<div class="tab-body"><h3 class="draft-title">Screenshots in ${draftsLabel()}</h3><p class="muted" style="font-size:12.5px">Drag these into the MR description.</p>${raw(gallery)}</div>`;
    return;
  }
  const name = ui.openDraft;
  const file = (card.drafts || []).find((f) => f.name === name);
  const iss = card.issues.find((i) => i.iid === file?.iid) || card.issues[0];
  pane.innerHTML = '<div class="tab-body"><div class="skeleton" style="width:50%"></div><div class="skeleton"></div></div>';
  try {
    const d = await api(`/api/draft?name=${encodeURIComponent(name)}&project=${encodeURIComponent(iss?.project || '')}`);
    if (ui.openDraft !== name) return;
    ui.draftBody = d.body;
    pane.innerHTML = h`
      <div class="mr-summary">
        <h3 class="draft-title">${name}</h3>
        <div class="muted" style="font-size:12.5px">${draftsLabel()}/${name} · edited ${ago(file?.modifiedAt)}</div>
        <div class="mr-actions">
          <button class="btn btn-sm" data-copy-draft>Copy markdown for GitLab</button>
          ${raw(d.settings ? '<button class="btn btn-sm btn-ghost" data-copy-settings>Copy MR settings</button>' : '')}
        </div>
        ${raw(d.settings ? h`<pre class="draft-settings">${d.settings}</pre>` : '')}
      </div>
      <div class="tab-body">
        <div class="md">${raw(d.html)}</div>
        ${raw(imgs.length ? h`<h4 class="draft-sub">Screenshots for this work item</h4>${raw(gallery)}` : '')}
      </div>`;
    ui.draftSettings = d.settings;
  } catch (e) {
    pane.innerHTML = h`<div class="tab-body"><p class="error">Could not open the draft: ${e.message}</p></div>`;
  }
}

function findIssue(key) {
  for (const c of ui.board.cards) for (const i of c.issues) if (i.key === key) return i;
  return null;
}

async function renderIssuePane(fetchDetail) {
  const pane = $('#mrPane');
  const key = ui.openIssueKey;
  const i = findIssue(key);
  if (!pane || !i) return;
  const cached = ui.issueCache.get(key);
  pane.innerHTML = issuePaneHtml(i, cached || null);
  if (!fetchDetail && cached) return;
  try {
    const detail = await api(`/api/issue?project=${i.projectId}&iid=${i.iid}`);
    ui.issueCache.set(key, detail);
    if (ui.openIssueKey === key) $('#mrPane').innerHTML = issuePaneHtml(i, detail);
  } catch (e) {
    if (ui.openIssueKey === key) {
      const body = $('#mrPane .tab-body');
      if (body) body.innerHTML = h`<p class="error">Could not load this work item: ${e.message}</p>`;
    }
  }
}

function issuePaneHtml(i, d) {
  const card = cardById(ui.openCardId);
  const threadsAll = d?.threads || [];
  const threads = ui.hideBots ? threadsAll.filter((t) => !t.notes.every((n) => n.bot)) : threadsAll;
  const tabs = [
    ['description', 'Description', null],
    ['comments', 'Comments', threadsAll.length ? threads.length : null],
    ['activity', 'Activity', d?.events.length || null],
  ];
  let body;
  if (!d) body = '<div class="skeleton" style="width:60%"></div><div class="skeleton"></div><div class="skeleton" style="width:80%"></div>';
  else if (ui.issueTab === 'comments') body = commentsHtml(threads, threadsAll.length - threads.length);
  else if (ui.issueTab === 'activity') body = activityHtml(d.events);
  else body = d.description ? `<div class="md">${d.description}</div>` : '<p class="muted">No description.</p>';
  const noMr = card && !liveMRs(card).length ? renderNoMr(card).replace('<div class="tab-body">', '<div class="no-mr-note">') : '';
  const users = (list) => (list.length ? list.map((u) => h`<span class="user">${raw(avatar(u))}${u}</span>`).join(' ') : '<span class="muted">none</span>');
  return h`
    <div class="mr-summary">
      <h3>${d?.title || i.title}</h3>
      <dl class="kv">
        <div><dt>Work item</dt><dd><span class="ref">${shortRef(i.ref)}</span>${raw((d?.state || i.state) === 'closed' ? '<span class="pill done">closed</span>' : '<span class="pill">open</span>')}${raw(d?.type ? h`<span class="muted" style="font-size:12px">${d.type}</span>` : '')}</dd></div>
        <div><dt>Assignees</dt><dd>${raw(users(d?.assignees || []))}</dd></div>
        <div><dt>Author</dt><dd>${raw(d?.author ? users([d.author]) : '—')}</dd></div>
        <div><dt>Milestone · due</dt><dd>${d?.milestone || '—'} · ${d?.dueDate || 'no due date'}</dd></div>
        <div><dt>Updated</dt><dd title="${fullDate(d?.updatedAt)}">${raw(d ? h`${ago(d.updatedAt)} · opened ${ago(d.createdAt)}` : '…')}</dd></div>
      </dl>
      <div class="labels" style="display:flex;gap:4px;flex-wrap:wrap">${raw(i.labels.filter((l) => !l.startsWith('Team::')).map((l) => h`<span class="label">${l}</span>`).join(''))}</div>
      <div class="mr-actions"><a class="btn btn-sm" href="${i.url}" target="_blank" rel="noopener">${raw(ICONS.external)} Open in GitLab</a></div>
      ${raw(noMr)}
    </div>
    <div class="tabs">${raw(tabs.map(([k, label, n]) => h`<button class="tab ${ui.issueTab === k ? 'active' : ''}" data-itab="${k}">${label}${raw(n != null ? `<span class="n">${n}</span>` : '')}</button>`).join(''))}</div>
    <div class="tab-body">${raw(body)}</div>`;
}

function findMr(key) {
  for (const c of ui.board.cards) for (const m of c.mrs) if (m.key === key) return m;
  return null;
}

async function renderMrPane(fetchDetail) {
  const pane = $('#mrPane');
  const key = ui.openMrKey;
  const m = findMr(key);
  if (!pane || !m) return;
  const cached = ui.detailCache.get(key);
  if (cached) pane.innerHTML = mrPaneHtml(m, cached);
  else pane.innerHTML = mrPaneHtml(m, null);
  if (!fetchDetail && cached) return;
  try {
    const detail = await api(`/api/mr?project=${m.projectId}&iid=${m.iid}`);
    ui.detailCache.set(key, detail);
    if (ui.openMrKey === key) { $('#mrPane').innerHTML = mrPaneHtml(m, detail); if (ui.mrTab === 'pipeline') loadOpenJobLogs(); }
    if (m.newComments) {
      api('/api/seen', { key }).catch(() => {});
      m.newComments = 0;
      renderBoard();
    }
  } catch (e) {
    if (ui.openMrKey === key) {
      const body = $('#mrPane .tab-body');
      if (body) body.innerHTML = h`<p class="error">Could not load this MR: ${e.message}</p>`;
    }
  }
}

function mrPaneHtml(m, d) {
  const s = d?.summary || m;
  const reviewers = s.reviewers.length ? s.reviewers.map((u) => h`<span class="user">${raw(avatar(u))}${u}</span>`).join(' ') : '<span class="muted">none</span>';
  const assignees = s.assignees.length ? s.assignees.map((u) => h`<span class="user">${raw(avatar(u))}${u}</span>`).join(' ') : '<span class="muted">none</span>';
  const pipe = d?.pipeline || s.pipeline;
  const mergeLabel = {
    mergeable: 'Ready to merge', can_be_merged: 'Can be merged', conflict: 'Has conflicts', ci_must_pass: 'Pipeline must pass',
    not_approved: 'Needs approval', discussions_not_resolved: 'Unresolved threads', draft_status: 'Draft', checking: 'Checking…',
    need_rebase: 'Needs rebase', not_open: s.state === 'merged' ? 'Merged' : 'Not open', ci_still_running: 'Pipeline running',
    requested_changes: 'Changes requested', blocked_status: 'Blocked',
  }[s.mergeStatus] || s.mergeStatus || '—';
  const card = cardById(ui.openCardId);
  const split = !!card?.split;

  const threadsAll = d?.threads || [];
  const threads = ui.hideBots ? threadsAll.filter((t) => !t.notes.every((n) => n.bot)) : threadsAll;
  const pipeJobs = d?.jobs || [];

  const tabs = [
    ['comments', 'Comments', threadsAll.length ? threads.length : null],
    ['files', 'Files', d?.files ? d.files.length : null],
    ['pipeline', 'Pipeline', pipeJobs.length || null],
    ['activity', 'Activity', d?.events.length || null],
    ['description', 'Description', null],
  ];

  let body;
  if (!d) body = '<div class="skeleton" style="width:60%"></div><div class="skeleton"></div><div class="skeleton" style="width:80%"></div>';
  else if (ui.mrTab === 'comments') body = commentsHtml(threads, threadsAll.length - threads.length, m);
  else if (ui.mrTab === 'pipeline') body = pipelineHtml(d);
  else if (ui.mrTab === 'files') body = filesHtml(d.files || []);
  else if (ui.mrTab === 'activity') body = activityHtml(d.events);
  else body = d.description ? `<div class="md">${d.description}</div>` : '<p class="muted">No description.</p>';

  return h`
    <div class="mr-summary">
      <h3>${s.title}</h3>
      <dl class="kv">
        <div><dt>Board status</dt><dd><span class="col-chip" style="--col: var(--c-${s.auto})"><span class="status-dot"></span>${statusName(s.auto)}</span><span class="muted" style="font-size:12px">${s.reason}</span></dd></div>
        <div><dt>Pipeline</dt><dd>${raw(statusIcon(pipe?.status))} ${pipe ? raw(h`<a href="${pipe.url}" target="_blank" rel="noopener">${pipe.status} #${pipe.id}</a>`) : 'none'}</dd></div>
        <div><dt>Merge status</dt><dd>${mergeLabel}${raw(s.conflicts ? ' <span class="pill conflict">conflict</span>' : '')}${raw(s.draft ? ' <span class="pill draft">draft</span>' : '')}</dd></div>
        <div><dt>Branches</dt><dd><span class="branch">${s.sourceBranch}</span> → <span class="branch">${s.targetBranch}</span></dd></div>
        <div><dt>Reviewers</dt><dd>${raw(reviewers)}</dd></div>
        <div><dt>Assignees</dt><dd>${raw(assignees)}</dd></div>
        <div><dt>Threads</dt><dd>${s.unresolved ? raw(h`<span style="color:var(--warn)">${s.unresolved} unresolved</span>`) : 'All resolved'} · ${s.commentCount} comments</dd></div>
        <div><dt>Updated</dt><dd title="${fullDate(s.updatedAt)}">${ago(s.updatedAt)}${raw(d ? h` · opened ${ago(d.createdAt)}` : '')}</dd></div>
      </dl>
      <div class="mr-actions">
        <a class="btn btn-sm" href="${s.url}" target="_blank" rel="noopener">${raw(ICONS.external)} Open in GitLab</a>
        ${raw(card && (card.mrs.length > 1 || split) ? h`<button class="btn btn-sm btn-ghost" data-split-mr="${m.key}" data-on="${split ? '0' : '1'}">${split ? 'Put back with its work item' : 'Separate into its own card'}</button>` : '')}
      </div>
    </div>
    <div class="tabs">${raw(tabs.map(([k, label, n]) => h`<button class="tab ${ui.mrTab === k ? 'active' : ''}" data-tab="${k}">${label}${raw(n != null ? `<span class="n">${n}</span>` : '')}</button>`).join(''))}</div>
    <div class="tab-body">${raw(body)}</div>`;
}

function commentsHtml(threadsIn, hiddenCount, m) {
  const unresolvedCount = threadsIn.filter((t) => t.resolvable && !t.resolved).length;
  const threads = ui.unresolvedOnly ? threadsIn.filter((t) => t.resolvable && !t.resolved) : threadsIn;
  const filters = h`<div class="filters">
    <label class="chk"><input type="checkbox" data-unresolved ${ui.unresolvedOnly ? 'checked' : ''}> Unresolved only (${unresolvedCount})</label>
    <label class="chk"><input type="checkbox" data-hidebots ${ui.hideBots ? 'checked' : ''}> Hide bot threads${hiddenCount ? ` (${hiddenCount})` : ''}</label>
  </div>`;
  if (!threads.length) return filters + `<p class="muted">${ui.unresolvedOnly ? 'No unresolved threads. Everything has been answered or resolved.' : 'No comments yet.'}</p>`;
  const newestFirst = [...threads].sort((a, b) => lastAt(b).localeCompare(lastAt(a)));
  return filters + newestFirst.map((t) => {
    const head = t.position || t.resolvable
      ? h`<div class="thread-head">
          ${raw(t.position ? h`<span class="file">${t.position.file}${t.position.line ? ':' + t.position.line : ''}</span>` : '<span>Thread</span>')}
          ${raw(t.resolvable && !t.resolved && m?.url && ui.board?.ui?.validateCommand ? h`<button class="btn btn-sm btn-ghost validate-btn" data-validate="${m.url}#note_${t.notes[0].id}" title="Copy a prompt for Claude Code to check this finding against the current code">Validate with Claude</button>` : '')}
          ${raw(t.resolvable ? `<span class="rs ${t.resolved ? 'ok' : 'open'}">${t.resolved ? 'Resolved' : 'Unresolved'}</span>` : '')}
        </div>` : '';
    const notes = t.notes.map((n) => {
      const head = h`<div class="note-head"><b>${n.author.name}</b><span class="handle">@${n.author.username}</span><time title="${fullDate(n.at)}">${ago(n.at)}</time>${raw(n.bot ? '<span class="pill">bot</span>' : '')}</div>`;
      const body = n.automated
        ? h`<details class="auto-note"><summary>${raw(head)}<span class="auto-sum">${n.summary || 'Automated report'}</span></summary><div class="md">${raw(n.html)}</div></details>`
        : h`${raw(head)}<div class="md">${raw(n.html)}</div>`;
      return h`
      <div class="note">
        ${raw(avatar(n.author.username, n.author.name, true))}
        <div style="min-width:0">${raw(body)}</div>
      </div>`;
    }).join('');
    return `<div class="thread ${t.resolved ? 'resolved' : ''}">${head}${notes}</div>`;
  }).join('');
}
function lastAt(t) { return t.notes[t.notes.length - 1]?.at || ''; }

function pipelineHtml(d) {
  if (!d.pipeline) return '<p class="muted">No pipeline for this MR.</p>';
  const p = d.pipeline;
  const stages = [];
  for (const j of d.jobs.sort((a, b) => a.id - b.id)) {
    let st = stages.find((s) => s.name === j.stage);
    if (!st) stages.push(st = { name: j.stage, jobs: [] });
    st.jobs.push(j);
  }
  const stageStatus = (jobs) => (jobs.some((j) => j.status === 'failed' && !j.allowFailure) ? 'failed'
    : jobs.some((j) => j.status === 'running') ? 'running'
      : jobs.some((j) => ['pending', 'created'].includes(j.status)) ? 'pending'
        : jobs.every((j) => ['success', 'skipped', 'manual'].includes(j.status) || (j.status === 'failed' && j.allowFailure)) ? 'success' : jobs[0]?.status);
  const failed = d.jobs.filter((j) => j.status === 'failed' && !j.allowFailure);
  const head = h`
    <div class="pipe-head">
      <span class="big">${raw(statusIcon(p.status))} ${p.status}</span>
      <a href="${p.url}" target="_blank" rel="noopener">#${p.id}</a>
      <span class="muted">on <span class="branch">${p.ref}</span> · ${p.sha} · ${ago(p.updatedAt || p.createdAt)}</span>
    </div>
    ${raw(failed.length ? h`<p class="error" style="margin:0 0 12px">Failed: ${failed.map((j) => `${j.name}${j.failureReason ? ` (${j.failureReason.replace(/_/g, ' ')})` : ''}`).join(', ')}</p>` : '')}`;
  const stagesHtml = stages.length ? `<div class="stages">${stages.map((s) => h`
      <div class="stage">
        <h5>${raw(statusIcon(stageStatus(s.jobs)))}${s.name}</h5>
        ${raw(s.jobs.map((j) => h`<a class="job" href="${j.url}" target="_blank" rel="noopener" title="${j.status}${j.failureReason ? ' · ' + j.failureReason : ''}">${raw(statusIcon(j.status, j.status))}<span class="name">${j.name}</span>${raw(j.allowFailure && j.status === 'failed' ? '<span class="af">allowed</span>' : '')}<span class="dur">${dur(j.duration)}</span></a>`).join(''))}
      </div>`).join('')}</div>` : '<p class="muted">No jobs.</p>';
  const hist = d.recentPipelines.length > 1 ? `<div class="history"><h5>Recent pipelines</h5>${d.recentPipelines.map((r) => h`
      <div class="history-row">${raw(statusIcon(r.status))}<a href="${r.url}" target="_blank" rel="noopener">#${r.id}</a><span class="sha">${r.sha}</span><span class="muted">${ago(r.createdAt)}</span></div>`).join('')}</div>` : '';
  const logs = failed.length ? `<div class="joblogs"><h5>Failed job logs</h5>${failed.map((j, idx) => h`
      <details class="joblog" data-job="${j.id}" ${idx === 0 ? 'open' : ''}>
        <summary>${raw(statusIcon(j.status))}<b>${j.name}</b><span class="muted">${j.stage}${j.failureReason ? ' · ' + j.failureReason.replace(/_/g, ' ') : ''}</span><a href="${j.url}" target="_blank" rel="noopener">full log ${raw(ICONS.external)}</a></summary>
        <div class="joblog-body" data-job-body="${j.id}">${raw(ui.logCache.has(j.id) ? logHtml(ui.logCache.get(j.id)) : '<div class="skeleton"></div>')}</div>
      </details>`).join('')}</div>` : '';
  return head + stagesHtml + logs + hist;
}

function logHtml(log) {
  if (log.error) return h`<p class="error">Could not load the log: ${log.error}</p>`;
  const shown = log.lines.split('\n').length;
  return h`<div class="muted joblog-note">Last ${shown} of ${log.totalLines} lines</div><pre class="joblog-pre">${log.lines}</pre>`;
}

async function loadJobLog(projectId, jobId) {
  if (!ui.logCache.has(jobId)) {
    try { ui.logCache.set(jobId, await api(`/api/joblog?project=${projectId}&job=${jobId}`)); } catch (e) { ui.logCache.set(jobId, { error: e.message }); }
  }
  const el = els.drawer.querySelector(`[data-job-body="${jobId}"]`);
  if (el) {
    el.innerHTML = logHtml(ui.logCache.get(jobId));
    const pre = el.querySelector('pre');
    if (pre) pre.scrollTop = pre.scrollHeight;
  }
}
function loadOpenJobLogs() {
  const m = findMr(ui.openMrKey);
  if (!m) return;
  els.drawer.querySelectorAll('details.joblog[open]').forEach((d) => loadJobLog(m.projectId, Number(d.dataset.job)));
}

function filesHtml(files) {
  if (!files.length) return '<p class="muted">No file changes.</p>';
  const add = files.reduce((n, f) => n + f.additions, 0);
  const del = files.reduce((n, f) => n + f.deletions, 0);
  const shared = files.filter((f) => f.shared);
  const secret = files.filter((f) => f.secret);
  const warn = [
    secret.length ? h`<p class="file-warn bad">Possible secret or local-config file: ${secret.map((f) => f.path).join(', ')}. These must never be committed.</p>` : '',
    shared.length ? h`<p class="file-warn">Shared include file changed: ${shared.map((f) => f.path).join(', ')}. Other services include it, so declare it in the MR template.</p>` : '',
  ].join('');
  const letter = { added: 'A', deleted: 'D', renamed: 'R', modified: 'M' };
  return h`
    <div class="files-head">${files.length} file${files.length === 1 ? '' : 's'} changed <span class="add">+${add}</span> <span class="del">−${del}</span></div>
    ${raw(warn)}
    <table class="files-table"><tbody>${raw(files.map((f) => h`<tr class="${f.secret ? 'is-secret' : f.shared ? 'is-shared' : ''}">
      <td class="fs fs-${f.status}" title="${f.status}">${letter[f.status]}</td>
      <td class="fp">${raw(f.oldPath ? h`<span class="muted">${f.oldPath} → </span>` : '')}${f.path}${raw(f.shared ? ' <span class="pill">shared</span>' : '')}${raw(f.secret ? ' <span class="pill conflict">secret?</span>' : '')}</td>
      <td class="fn">${raw(f.tooLarge ? '<span class="muted">too large</span>' : h`<span class="add">+${f.additions}</span> <span class="del">−${f.deletions}</span>`)}</td>
    </tr>`).join(''))}</tbody></table>`;
}

function activityHtml(events) {
  if (!events.length) return '<p class="muted">No activity.</p>';
  return `<div class="events">${[...events].reverse().map((e) => h`<div class="event"><b>${e.by}</b> ${e.text}<time title="${fullDate(e.at)}">${ago(e.at)}</time></div>`).join('')}</div>`;
}

els.drawer.addEventListener('click', async (e) => {
  const t = e.target.closest('button, [data-open-mr]');
  if (!t) return;
  const card = cardById(ui.openCardId);
  if (t.matches('[data-close]')) return closeDrawer();
  if (t.dataset.openMr) {
    ui.openMrKey = t.dataset.openMr;
    ui.openIssueKey = null;
    ui.openDraft = null;
    els.drawer.querySelectorAll('.mr-tab').forEach((b) => b.classList.toggle('active', b.dataset.openMr === ui.openMrKey));
    return renderMrPane(true);
  }
  if (t.dataset.openDraft) {
    ui.openDraft = t.dataset.openDraft;
    ui.openMrKey = null;
    ui.openIssueKey = null;
    els.drawer.querySelectorAll('.mr-tab').forEach((b) => b.classList.toggle('active', b.dataset.openDraft === ui.openDraft));
    return renderDraftPane();
  }
  if (t.dataset.validate) {
    const prompt = (ui.board?.ui?.validateCommand || '').replace('{url}', t.dataset.validate);
    try { await copyText(prompt); toast('Copied. Paste it into Claude Code.'); } catch { toast('Copy blocked by the browser', true); }
    return;
  }
  if (t.matches('[data-copy-draft]')) {
    try { await copyText(ui.draftBody || ''); toast('Draft copied. Paste it into the MR description.'); } catch { toast('Copy blocked by the browser', true); }
    return;
  }
  if (t.matches('[data-copy-settings]')) {
    try { await copyText(ui.draftSettings || ''); toast('MR settings copied'); } catch { toast('Copy blocked by the browser', true); }
    return;
  }
  if (t.dataset.openIssue) {
    ui.openIssueKey = t.dataset.openIssue;
    ui.openMrKey = null;
    ui.openDraft = null;
    els.drawer.querySelectorAll('.mr-tab').forEach((b) => b.classList.toggle('active', b.dataset.openIssue === ui.openIssueKey));
    return renderIssuePane(true);
  }
  if (t.dataset.tab) { ui.mrTab = t.dataset.tab; await renderMrPane(false); if (ui.mrTab === 'pipeline') loadOpenJobLogs(); return; }
  if (t.dataset.itab) { ui.issueTab = t.dataset.itab; return renderIssuePane(false); }
  if (t.matches('[data-reset]') && card) return moveCard(card.id, autoColumn(card));
  if (t.dataset.hide && card) {
    const on = t.dataset.hide === '1';
    await api('/api/hide', { cardId: card.id, on });
    card.hidden = on;
    renderBoard(); renderDrawer(false);
    toast(on ? 'Card hidden. Tick "Hidden" to see it again.' : 'Card visible again');
    return;
  }
  if (t.dataset.splitMr) {
    const on = t.dataset.on === '1';
    await api('/api/split', { type: 'mr', key: t.dataset.splitMr, on });
    toast(on ? 'MR moved to its own card' : 'MR put back with its work item');
    closeDrawer();
    return load(true);
  }
  if (t.dataset.splitIssue) {
    await api('/api/split', { type: 'issue', ref: t.dataset.splitIssue, on: true });
    toast('Work item separated');
    closeDrawer();
    return load(true);
  }
  if (t.dataset.untrack) {
    await api('/api/track', { ref: t.dataset.untrack, on: false });
    toast('Stopped tracking');
    closeDrawer();
    return load(true);
  }
});
els.drawer.addEventListener('toggle', (e) => {
  const d = e.target;
  if (d.matches?.('details.joblog') && d.open) { const m = findMr(ui.openMrKey); if (m) loadJobLog(m.projectId, Number(d.dataset.job)); }
}, true);
els.drawer.addEventListener('change', (e) => {
  const card = cardById(ui.openCardId);
  if (e.target.matches('[data-move]') && card) moveCard(card.id, e.target.value);
  if (e.target.matches('[data-unresolved]')) { ui.unresolvedOnly = e.target.checked; localStorage.setItem('unresolvedOnly', ui.unresolvedOnly); ui.openIssueKey ? renderIssuePane(false) : renderMrPane(false); }
  if (e.target.matches('[data-hidebots]')) { ui.hideBots = e.target.checked; ui.openIssueKey ? renderIssuePane(false) : renderMrPane(false); }
});

// ---------- track dialog ----------

els.trackBtn.addEventListener('click', () => {
  els.trackError.textContent = '';
  els.trackInput.value = '';
  els.trackDialog.showModal();
  els.trackInput.focus();
});
els.trackCancel.addEventListener('click', () => els.trackDialog.close());
els.trackForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const ref = els.trackInput.value.trim();
  if (!ref) return;
  try {
    await api('/api/track', { ref, on: true });
    els.trackDialog.close();
    toast('Tracking it now');
    load(true);
  } catch (err) {
    els.trackError.textContent = err.message;
  }
});

// ---------- review list ----------

const listEls = { dialog: $('#listDialog'), cols: $('#listCols'), body: $('#listBody'), count: $('#listCount'), copy: $('#listCopyMd'), close: $('#listClose') };
ui.listCol = 'review';

function listRows(col) {
  const rows = [];
  for (const card of ui.board?.cards || []) {
    if (card.view?.column !== col || card.backlog || ((card.hidden || card.view?.hidden) && !els.showHidden.checked)) continue;
    const mrs = liveMRs(card);
    if (!mrs.length) rows.push({ card, mr: null });
    for (const mr of mrs) rows.push({ card, mr });
  }
  return rows;
}

function renderList() {
  placeCards();
  if (!shownColumns().includes(ui.listCol)) ui.listCol = shownColumns()[0];
  const counts = Object.fromEntries(shownColumns().map((c) => [c, listRows(c).length]));
  listEls.cols.innerHTML = shownColumns().map((k) => [k, COLUMN_META[k]]).map(([k, v]) => h`<button class="${k === ui.listCol ? 'active' : ''}" data-col="${k}" style="--col: var(--c-${k})"><span class="status-dot"></span>${v.title} <span class="muted">${counts[k]}</span></button>`).join('');
  const rows = listRows(ui.listCol);
  listEls.count.textContent = `${rows.length} row${rows.length === 1 ? '' : 's'} in ${COLUMN_META[ui.listCol].title}`;
  if (!rows.length) { listEls.body.innerHTML = '<div class="list-empty">Nothing in this column.</div>'; return; }
  listEls.body.innerHTML = h`<table class="list-table">
    <thead><tr><th>Work item</th><th>Merge request</th><th>Reviewer</th><th>Status</th></tr></thead>
    <tbody>${raw(rows.map(({ card, mr }) => h`<tr>
      <td>${raw(card.issues.length ? card.issues.map((i) => h`<a class="ref" href="${i.url}" target="_blank" rel="noopener">${shortRef(i.ref)}${raw(ICONS.external)}</a>`).join('') : '<span class="muted">no work item</span>')}
        <div class="t">${card.title}</div></td>
      <td>${raw(mr ? h`<a class="ref" href="${mr.url}" target="_blank" rel="noopener">${shortRef(mr.ref)}${raw(ICONS.external)}</a>${raw(mr.isTest ? ' <span class="pill test">test</span>' : '')}<div class="t">${mr.title}</div>` : '<span class="muted">no MR</span>')}</td>
      <td>${raw(mr && mr.reviewers.length ? mr.reviewers.map((u) => h`<span class="user">${raw(avatar(u))}${u}</span>`).join('<br>') : '<span class="muted">—</span>')}</td>
      <td>${raw(mr ? h`<span style="display:flex;gap:6px;align-items:center">${raw(statusIcon(mr.pipeline?.status))}${mr.reason}</span>${raw(mr.needsYou ? '<span class="pill needs" style="margin-top:4px">You</span>' : '')}` : h`${card.reason}`)}</td>
    </tr>`).join(''))}</tbody></table>`;
}

function listAsText() {
  const lines = [`${COLUMN_META[ui.listCol].title} (${new Date().toLocaleDateString()})`, ''];
  for (const { card, mr } of listRows(ui.listCol)) {
    const wi = card.issues.length ? card.issues.map((i) => `${shortRef(i.ref)} ${i.url}`).join(', ') : 'no work item';
    lines.push(`- ${card.title}`);
    lines.push(`  - Work item: ${wi}`);
    lines.push(`  - MR: ${mr ? `${shortRef(mr.ref)} ${mr.url}${mr.isTest ? ' (test)' : ''}` : 'none'}`);
  }
  return lines.join('\n');
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // The board is served over plain http on a LAN address, where the Clipboard API is unavailable.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    (document.querySelector('dialog[open]') || document.body).appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('copy blocked');
  }
}

function openList() { renderList(); if (!listEls.dialog.open) listEls.dialog.showModal(); }
$('#listBtn').addEventListener('click', openList);
listEls.close.addEventListener('click', () => listEls.dialog.close());
listEls.cols.addEventListener('click', (e) => {
  const b = e.target.closest('[data-col]');
  if (b) { ui.listCol = b.dataset.col; renderList(); }
});
listEls.copy.addEventListener('click', async () => {
  try { await copyText(listAsText()); toast('Copied'); } catch { toast('Your browser blocked copying', true); }
});

// ---------- backlog & mentions ----------

const bl = { dialog: $('#backlogDialog'), body: $('#backlogBody'), note: $('#backlogNote'), badge: $('#backlogBadge') };
const mn = { dialog: $('#mentionsDialog'), body: $('#mentionsBody'), tabs: $('#mentionsTabs'), badge: $('#mentionsBadge'), data: null, tab: 'pending' };

document.querySelectorAll('[data-close-dialog]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

function renderBadges() {
  const n = ui.board.cards.filter((c) => c.backlog).length;
  bl.badge.hidden = !n;
  bl.badge.textContent = n;
  const p = mn.data?.unseenCount || 0;
  mn.badge.hidden = !p;
  mn.badge.textContent = p;
}

function renderBacklog() {
  const cards = ui.board.cards.filter((c) => c.backlog).sort((a, b) => (b.approvedAt || '').localeCompare(a.approvedAt || ''));
  bl.note.textContent = `Approved or done more than ${ui.board.backlogDays} days ago, or closed without merging. Open one and pick another column to bring it back to the board.`;
  if (!cards.length) { bl.body.innerHTML = '<div class="list-empty">Nothing in the backlog.</div>'; return; }
  bl.body.innerHTML = h`<table class="list-table">
    <thead><tr><th>Work item</th><th>Merge requests</th><th>Status</th><th>Approved</th></tr></thead>
    <tbody>${raw(cards.map((c) => h`<tr class="clickable" data-card="${c.id}">
      <td>${raw(c.issues.map((i) => h`<a class="ref" href="${i.url}" target="_blank" rel="noopener">${shortRef(i.ref)}${raw(ICONS.external)}</a>`).join('') || '<span class="muted">no work item</span>')}<div class="t">${c.title}</div></td>
      <td>${raw(liveMRs(c).map((m) => h`<a class="ref" href="${m.url}" target="_blank" rel="noopener">${raw(statusIcon(m.pipeline?.status))} ${shortRef(m.ref)}</a>`).join('') || '<span class="muted">—</span>')}</td>
      <td>${c.reason}${raw(c.cancelled ? ' <span class="pill closed">Closed</span>' : c.done ? ' <span class="pill done">Done</span>' : '')}</td>
      <td title="${fullDate(c.approvedAt)}">${ago(c.approvedAt)}</td>
    </tr>`).join(''))}</tbody></table>`;
}
$('#backlogBtn').addEventListener('click', () => { renderBacklog(); bl.dialog.showModal(); });
bl.body.addEventListener('click', (e) => {
  if (e.target.closest('a')) return;
  const row = e.target.closest('[data-card]');
  if (row) { bl.dialog.close(); openDrawer(row.dataset.card); }
});

async function loadMentions(force) {
  try {
    mn.data = await api('/api/mentions' + (force ? '?refresh=1' : ''));
    if (ui.board) renderBadges();
    window.boardPage?.refresh();
    if (mn.dialog.open) renderMentions();
  } catch (e) {
    if (mn.dialog.open) mn.body.innerHTML = h`<div class="list-empty error">Could not load mentions: ${e.message}</div>`;
  }
}

function renderMentions() {
  mn.tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mtab === mn.tab));
  if (!mn.data) { mn.body.innerHTML = '<div class="list-empty">Loading…</div>'; return; }
  const showBots = $('#mentionsBots').checked;
  const items = mn.data.items.filter((m) => (mn.tab === 'all' || m.pending) && (showBots || !m.bot));
  if (!items.length) { mn.body.innerHTML = `<div class="list-empty">${mn.tab === 'pending' ? 'No pending mentions.' : 'No recent mentions.'}</div>`; return; }
  mn.body.innerHTML = h`<table class="list-table"><thead><tr><th style="width:190px">From</th><th>Where</th><th style="width:110px">When</th></tr></thead><tbody>
    ${raw(items.map((m) => h`<tr class="mention-row clickable ${m.pending ? '' : 'is-done'}" data-mention="${m.id}">
      <td><span class="user">${raw(avatar(m.author.username, m.author.name))}${m.author.name}</span>
        <div class="t">${m.action === 'directly_addressed' ? 'addressed you' : 'mentioned you'}${raw(m.pending ? '' : ' · done')}${raw(m.unseen ? ' <span class="pill new">new</span>' : '')}</div></td>
      <td><a class="ref" href="${m.url}" target="_blank" rel="noopener">${shortRef(m.ref)}${raw(ICONS.external)}</a>
        ${raw(m.cardId ? h`<button class="btn btn-sm btn-ghost" data-open-card="${m.cardId}">Open card</button>` : '')}
        ${raw(m.targetState && m.targetState !== 'opened' ? h`<span class="pill">${m.targetState}</span>` : '')}
        <div class="t">${m.title}</div>
        <div class="mention-ex">${m.excerpt}</div>
        <div class="mention-body"><div class="md">${raw(m.html)}</div></div></td>
      <td title="${fullDate(m.at)}">${ago(m.at)}</td>
    </tr>`).join(''))}</tbody></table>`;
}
$('#mentionsBtn').addEventListener('click', async () => {
  renderMentions();
  mn.dialog.showModal();
  await loadMentions(false);
  // Opening the list counts as seeing them: the badge clears, the rows keep their "new" tag until the dialog closes.
  if (mn.data?.unseenCount) api('/api/mentions/seen', {}).then(() => { mn.data.unseenCount = 0; renderBadges(); }).catch(() => {});
});
mn.dialog.addEventListener('close', () => { if (mn.data) { mn.data.items.forEach((m) => { m.unseen = false; }); } });
$('#mentionsBots').addEventListener('change', renderMentions);
mn.tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-mtab]'); if (b) { mn.tab = b.dataset.mtab; renderMentions(); } });
mn.body.addEventListener('click', (e) => {
  const open = e.target.closest('[data-open-card]');
  if (open) { mn.dialog.close(); openDrawer(open.dataset.openCard); return; }
  if (e.target.closest('a')) return;
  e.target.closest('.mention-row')?.classList.toggle('open');
});

// ---------- notifications ----------

const nt = {
  btn: $('#notifBtn'), badge: $('#notifBadge'), panel: $('#notifPanel'), list: $('#notifList'), toasts: $('#notifToasts'),
  bots: $('#notifBots'), unreadOnly: $('#notifUnreadOnly'), data: null, known: null,
  openGroups: new Set(), bucket: [], bucketTimer: null,
};
// New notifications collect in a bucket until 2s pass with nothing new (8s at most), so a burst (a review with many
// comments, several approvals) gives one chime, one pop-up and one desktop notification.
const BUCKET_QUIET_MS = 2 * 1000;
const BUCKET_MAX_MS = 8 * 1000;
// Updates on the same MR or work item within this gap of each other are shown as one group.
const GROUP_GAP_MS = 30 * 60 * 1000;
const NOTIF_KIND = {
  comment: ['k-comment', 'Comment'], mentioned: ['k-mention', 'Mention'], directly_addressed: ['k-mention', 'Reply'],
  assigned: ['k-assigned', 'Assigned'], review_requested: ['k-review', 'Review request'], review_submitted: ['k-review', 'Review'],
  approval_required: ['k-review', 'Approval'], build_failed: ['k-fail', 'Pipeline failed'], unmergeable: ['k-fail', 'Unmergeable'],
  merged: ['k-assigned', 'Merged'], closed: ['k-fail', 'Closed'], reopened: ['k-review', 'Reopened'],
  approved: ['k-assigned', 'Approved'], unapproved: ['k-fail', 'Approval removed'], review_change: ['k-review', 'Reviewers'],
  assignment: ['k-assigned', 'Assignees'], resolved: ['k-comment', 'Threads resolved'], ready: ['k-review', 'Ready'],
  draft: ['k-review', 'Draft'], pushed: ['k-comment', 'New commits'], labels: ['k-review', 'Labels'],
};

function notifHtml(n, toast) {
  const [cls, label] = NOTIF_KIND[n.kind] || ['', n.kind];
  return h`
    ${raw(avatar(n.actor.username, n.actor.name, true))}
    <div style="min-width:0">
      <div class="notif-line"><b>${n.actor.name}</b> ${n.text} <span class="ref">${shortRef(n.target.ref)}</span></div>
      <div class="notif-title">${n.target.title}</div>
      ${raw(n.excerpt ? h`<div class="notif-ex"><span>${n.excerpt}</span></div>` : '')}
      <div class="notif-meta"><span class="notif-kind ${cls}">${label}</span><time title="${fullDate(n.at)}">${ago(n.at)}</time>${raw(n.cardId ? '' : '<span>· opens GitLab</span>')}</div>
    </div>
    ${raw(toast ? '<button class="x" data-dismiss title="Dismiss">✕</button>' : '')}`;
}

// items: newest first. Returns groups, newest first; each group is one MR/work item and a run of updates on it.
function groupNotifs(items) {
  const groups = [];
  const open = new Map();
  for (const n of items) {
    const g = open.get(n.target.ref);
    if (g && Date.parse(g.items[g.items.length - 1].at) - Date.parse(n.at) <= GROUP_GAP_MS) { g.items.push(n); continue; }
    const ng = { ref: n.target.ref, items: [n] };
    open.set(n.target.ref, ng);
    groups.push(ng);
  }
  // Keyed by the oldest item, so a group stays open when newer updates join it.
  for (const g of groups) g.id = `${g.ref}|${g.items[g.items.length - 1].id}`;
  return groups;
}

function kindSummary(items) {
  const counts = new Map();
  for (const n of items) {
    const label = (NOTIF_KIND[n.kind] || ['', n.kind])[1];
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].map(([label, n]) => (n > 1 ? `${n} ${label === 'Reply' ? 'replies' : label.toLowerCase() + (/s$/.test(label) ? '' : 's')}` : label.toLowerCase()));
}

function peopleLine(items) {
  const names = [...new Map(items.map((n) => [n.actor.username, n.actor.name])).values()];
  return names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} others`;
}

function groupHtml(g) {
  if (g.items.length === 1) {
    const n = g.items[0];
    return `<div class="notif-item ${n.unread ? 'unread' : ''}" data-notif="${esc(n.id)}">${notifHtml(n)}</div>`;
  }
  const first = g.items[0];
  const unread = g.items.filter((n) => n.unread).length;
  const isOpen = nt.openGroups.has(g.id);
  const faces = [...new Map(g.items.map((n) => [n.actor.username, n.actor])).values()].slice(0, 3);
  return h`<div class="notif-group ${unread ? 'unread' : ''} ${isOpen ? 'open' : ''}" data-group="${g.id}">
    <div class="notif-item notif-group-head" data-group-toggle="${g.id}" aria-expanded="${isOpen}">
      <div class="faces">${raw(faces.map((a) => avatar(a.username, a.name, true)).join(''))}</div>
      <div style="min-width:0">
        <div class="notif-line"><b>${peopleLine(g.items)}</b> · ${g.items.length} updates on <span class="ref">${shortRef(g.ref)}</span></div>
        <div class="notif-title">${first.target.title}</div>
        <div class="notif-meta"><span class="notif-kind">${kindSummary(g.items).join(' · ')}</span><time title="${fullDate(first.at)}">${ago(first.at)}</time>${raw(unread ? h`<span class="grp-unread">${unread} unread</span>` : '')}</div>
      </div>
      <div class="grp-side">
        ${raw(unread ? h`<button class="btn btn-sm btn-ghost" data-group-read="${g.id}" title="Mark these ${g.items.length} as read">Mark read</button>` : '')}
        <span class="chev" aria-hidden="true">▾</span>
      </div>
    </div>
    <div class="notif-group-body">${raw(g.items.map((n) => `<div class="notif-item sub ${n.unread ? 'unread' : ''}" data-notif="${esc(n.id)}">${notifHtml(n)}</div>`).join(''))}</div>
  </div>`;
}

function visibleNotifs() {
  return (nt.data?.items || []).filter((n) => (nt.bots.checked || !n.bot) && (!nt.unreadOnly.checked || n.unread));
}

function renderNotifs() {
  const unread = nt.data ? nt.data.items.filter((n) => n.unread && (nt.bots.checked || !n.bot)).length : 0;
  nt.badge.hidden = !unread;
  nt.badge.textContent = unread > 99 ? '99+' : unread;
  document.title = unread ? `(${unread}) Sprint Board` : 'Sprint Board';
  window.boardPage?.refresh();
  if (nt.panel.hidden) return;
  const items = visibleNotifs();
  nt.list.innerHTML = items.length
    ? groupNotifs(items).map(groupHtml).join('')
    : `<div class="notif-empty">${nt.unreadOnly.checked ? 'All caught up.' : 'No notifications in the last 30 days.'}</div>`;
}

// One pop-up per bucket: a single item looks as before; several become one grouped pop-up.
function showBucketToast(items) {
  if (items.length === 1) return showToasts(items);
  const groups = groupNotifs(items);
  const el = document.createElement('div');
  el.className = 'notif-toast notif-toast-group';
  el.dataset.groups = JSON.stringify(groups.map((g) => g.ref));
  el.innerHTML = h`
    <div style="min-width:0;flex:1">
      <div class="notif-line"><b>${items.length} new notifications</b></div>
      ${raw(groups.slice(0, 4).map((g) => h`<div class="toast-grp"><span class="ref">${shortRef(g.ref)}</span> ${peopleLine(g.items)}: ${kindSummary(g.items).join(', ')}</div>`).join(''))}
      ${raw(groups.length > 4 ? h`<div class="toast-grp muted">and ${groups.length - 4} more</div>` : '')}
      <div class="notif-meta"><span>Click to open them in the notification list</span></div>
    </div>
    <button class="x" data-dismiss title="Dismiss">✕</button>`;
  nt.toasts.prepend(el);
  setTimeout(() => el.remove(), 15000);
  while (nt.toasts.children.length > 4) nt.toasts.lastChild.remove();
  nt.btn.classList.remove('ring'); void nt.btn.offsetWidth; nt.btn.classList.add('ring');
}

// Open the bell with the groups for these MRs/work items expanded.
function openNotifGroups(refs) {
  const groups = groupNotifs(visibleNotifs());
  for (const g of groups) if (refs.includes(g.ref) && g.items.length > 1) nt.openGroups.add(g.id);
  nt.panel.hidden = false;
  nt.btn.setAttribute('aria-expanded', 'true');
  renderNotifs();
}

function queueAlerts(items) {
  nt.bucket.push(...items);
  if (!nt.bucketStarted) nt.bucketStarted = Date.now();
  clearTimeout(nt.bucketTimer);
  const wait = Math.min(BUCKET_QUIET_MS, BUCKET_MAX_MS - (Date.now() - nt.bucketStarted));
  nt.bucketTimer = setTimeout(flushAlerts, Math.max(0, wait));
}
function flushAlerts() {
  const items = nt.bucket.splice(0).sort((a, b) => b.at.localeCompare(a.at));
  nt.bucketTimer = null;
  nt.bucketStarted = null;
  if (!items.length) return;
  showBucketToast(items);
  if (alertEls.sound.checked) chime();
  desktopAlert(items);
}

function showToasts(items) {
  for (const n of items.slice(0, 3)) {
    const el = document.createElement('div');
    el.className = 'notif-toast';
    el.dataset.notif = n.id;
    el.innerHTML = notifHtml(n, true);
    nt.toasts.prepend(el);
    setTimeout(() => el.remove(), 12000);
  }
  if (items.length > 3) toast(`${items.length - 3} more new notifications. Open the bell to see them.`);
  while (nt.toasts.children.length > 4) nt.toasts.lastChild.remove();
  nt.btn.classList.remove('ring'); void nt.btn.offsetWidth; nt.btn.classList.add('ring');
}

// ---- sound + desktop alerts ----
const alertEls = { sound: $('#notifSound'), desktop: $('#notifDesktop'), desktopState: $('#notifDesktopState') };
let audioCtx = null;

// A short two-note chime made with Web Audio, so there is no sound file to serve.
function chime() {
  try {
    audioCtx = audioCtx || new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime + 0.02;
    [[880, 0], [1318.5, 0.14]].forEach(([freq, delay]) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + delay);
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + 0.45);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0 + delay);
      osc.stop(t0 + delay + 0.5);
    });
  } catch { /* audio unavailable */ }
}
// Browsers only allow sound after the page has been clicked once; unlock audio on the first click or key.
const unlockAudio = () => {
  if (!alertEls.sound.checked) return;
  try { audioCtx = audioCtx || new AudioContext(); audioCtx.resume(); } catch {}
};
document.addEventListener('pointerdown', unlockAudio, { once: true });
document.addEventListener('keydown', unlockAudio, { once: true });

function desktopSupported() { return 'Notification' in window && window.isSecureContext; }
function renderDesktopState() {
  const s = alertEls.desktopState;
  if (!desktopSupported()) { s.textContent = 'not available in this browser'; alertEls.desktop.disabled = true; return; }
  const p = Notification.permission;
  if (p === 'denied') { s.textContent = 'blocked: allow it in Edge site settings'; alertEls.desktop.checked = false; }
  else if (alertEls.desktop.checked && p === 'default') s.textContent = 'click to allow';
  else s.textContent = '';
}

function desktopAlert(items) {
  if (!alertEls.desktop.checked || !desktopSupported() || Notification.permission !== 'granted') return;
  // Only when the board isn't what you're looking at; otherwise the in-page pop-up is enough.
  if (!document.hidden && document.hasFocus()) return;
  if (items.length === 1) {
    const n = items[0];
    const note = new Notification(`${n.actor.name} ${n.text} ${shortRef(n.target.ref)}`, { body: n.excerpt || n.target.title, tag: n.id, icon: '/favicon.svg' });
    note.onclick = () => { window.focus(); openNotif(n.id); note.close(); };
    return;
  }
  // Windows notifications can't expand, so one notification lists the groups; clicking opens them in the board.
  const groups = groupNotifs(items);
  const lines = groups.slice(0, 4).map((g) => `${shortRef(g.ref)} · ${peopleLine(g.items)}: ${kindSummary(g.items).join(', ')}`);
  if (groups.length > 4) lines.push(`and ${groups.length - 4} more`);
  const note = new Notification(`Sprint Board: ${items.length} new notifications`, { body: lines.join('\n'), tag: 'board-batch', renotify: true, icon: '/favicon.svg' });
  note.onclick = () => { window.focus(); openNotifGroups(groups.map((g) => g.ref)); note.close(); };
}

// Fires the same pop-up, chime and desktop path as a real notification, after a countdown so you can switch away.
let testTimer = null;
$('#notifTestAll').addEventListener('click', (e) => {
  e.stopPropagation();
  const btn = e.currentTarget;
  if (testTimer) return;
  let left = 10;
  btn.disabled = true;
  toast(alertEls.desktop.checked
    ? 'Test in 10s: switch to another window or tab now to see the desktop notification.'
    : 'Test in 10s. Tick "Desktop notifications" too if you want to test that.');
  testTimer = setInterval(() => {
    left -= 1;
    btn.textContent = left > 0 ? `Sending in ${left}s…` : 'Send test in 10s';
    if (left > 0) return;
    clearInterval(testTimer);
    testTimer = null;
    btn.disabled = false;
    // A burst like a real review: three updates on one MR and one on a work item, sent as one bucket.
    const now = Date.now();
    const fake = (i, kind, text, ref, title, actor) => ({
      id: `test:${now}:${i}`, kind, text, at: new Date(now - i * 1000).toISOString(), bot: false, unread: true,
      actor: { username: actor.toLowerCase().replace(/\s+/g, ''), name: actor }, target: { ref, kind: ref.includes('!') ? 'mr' : 'issue', title, url: location.href },
      excerpt: kind === 'comment' ? 'This is a test comment.' : null,
    });
    const burst = [
      fake(0, 'comment', 'commented on', 'group/test-repo!1', 'Test MR', 'Test Reviewer'),
      fake(1, 'comment', 'commented on', 'group/test-repo!1', 'Test MR', 'Test Reviewer'),
      fake(2, 'approved', 'approved', 'group/test-repo!1', 'Test MR', 'Test Approver'),
      fake(3, 'labels', 'added the Approved label on', 'group/test#1', 'Test request', 'Test Approver'),
    ];
    showBucketToast(burst);
    nt.toasts.firstChild.dataset.test = '1';
    if (alertEls.sound.checked) chime();
    desktopAlert(burst);
    const where = document.hidden || !document.hasFocus() ? 'board was in the background' : 'board was in front, so no desktop notification';
    console.info(`Sprint Board test notification sent (${where}).`);
  }, 1000);
});

alertEls.sound.checked = localStorage.getItem('notif-sound') !== 'false';
alertEls.desktop.checked = localStorage.getItem('notif-desktop') === 'true';
alertEls.sound.addEventListener('change', () => { localStorage.setItem('notif-sound', alertEls.sound.checked); if (alertEls.sound.checked) chime(); });
$('#notifSoundTest').addEventListener('click', (e) => { e.stopPropagation(); chime(); });
alertEls.desktop.addEventListener('change', async () => {
  if (alertEls.desktop.checked && desktopSupported() && Notification.permission === 'default') {
    const p = await Notification.requestPermission();
    if (p !== 'granted') alertEls.desktop.checked = false;
  }
  localStorage.setItem('notif-desktop', alertEls.desktop.checked);
  renderDesktopState();
  if (alertEls.desktop.checked && Notification.permission === 'granted') {
    new Notification('Sprint Board desktop notifications are on', { body: 'You will get these when the board is in the background.', tag: 'board-test', icon: '/favicon.svg' });
  }
});
renderDesktopState();

async function loadNotifs(force) {
  try {
    nt.data = await api('/api/notifications' + (force ? '?refresh=1' : ''));
  } catch { return; }
  const fresh = nt.data.items.filter((n) => n.unread && !n.bot && nt.known && !nt.known.has(n.id));
  nt.known = new Set(nt.data.items.map((n) => n.id));
  renderNotifs();
  if (fresh.length) queueAlerts(fresh);
}

async function markRead(ids) {
  for (const n of nt.data?.items || []) if (ids.includes(n.id)) n.unread = false;
  renderNotifs();
  api('/api/notifications/read', { ids }).catch(() => {});
}

function openNotif(id) {
  if (String(id).startsWith('test:')) { window.focus(); toast('That was the test notification. Alerts are working.'); return; }
  const n = nt.data?.items.find((x) => x.id === id);
  if (!n) return;
  markRead([id]);
  nt.panel.hidden = true;
  nt.btn.setAttribute('aria-expanded', 'false');
  if (n.cardId && cardById(n.cardId)) {
    if (n.kind === 'comment' || n.kind === 'mentioned' || n.kind === 'directly_addressed' || n.kind === 'review_submitted') {
      if (n.issueKey) ui.issueTab = 'comments'; else ui.mrTab = 'comments';
    }
    openDrawer(n.cardId, n.mrKey, n.issueKey);
  } else {
    window.open(n.target.url, '_blank', 'noopener');
  }
}

nt.btn.addEventListener('click', (e) => {
  e.stopPropagation();
  nt.panel.hidden = !nt.panel.hidden;
  nt.btn.setAttribute('aria-expanded', String(!nt.panel.hidden));
  renderNotifs();
});
nt.panel.addEventListener('click', (e) => {
  e.stopPropagation();
  const readBtn = e.target.closest('[data-group-read]');
  if (readBtn) {
    const g = groupNotifs(visibleNotifs()).find((x) => x.id === readBtn.dataset.groupRead);
    if (g) markRead(g.items.map((n) => n.id));
    return;
  }
  const head = e.target.closest('[data-group-toggle]');
  if (head) {
    const id = head.dataset.groupToggle;
    if (nt.openGroups.has(id)) nt.openGroups.delete(id); else nt.openGroups.add(id);
    renderNotifs();
    return;
  }
  const item = e.target.closest('[data-notif]');
  if (item) openNotif(item.dataset.notif);
});
$('#notifReadAll').addEventListener('click', async (e) => {
  e.stopPropagation();
  for (const n of nt.data?.items || []) n.unread = false;
  renderNotifs();
  await api('/api/notifications/read', { all: true }).catch(() => {});
});
for (const el of [nt.bots, nt.unreadOnly]) {
  el.checked = localStorage.getItem('notif-' + el.id) === 'true';
  el.addEventListener('change', () => { localStorage.setItem('notif-' + el.id, el.checked); renderNotifs(); });
}
nt.toasts.addEventListener('click', (e) => {
  const t = e.target.closest('.notif-toast');
  if (!t) return;
  if (t.dataset.groups) {
    t.remove();
    if (e.target.closest('[data-dismiss]')) return;
    if (t.dataset.test) { window.focus(); toast('That was the test. Grouped alerts are working.'); return; }
    e.stopPropagation();
    openNotifGroups(JSON.parse(t.dataset.groups));
    return;
  }
  if (e.target.closest('[data-dismiss]')) { markRead([t.dataset.notif]); t.remove(); return; }
  t.remove();
  openNotif(t.dataset.notif);
});
document.addEventListener('click', (e) => {
  if (!nt.panel.hidden && !e.target.closest('.notif-wrap')) { nt.panel.hidden = true; nt.btn.setAttribute('aria-expanded', 'false'); }
});

// ---------- global controls ----------

els.refresh.addEventListener('click', () => { ui.failures = 0; ui.detailCache.clear(); ui.issueCache.clear(); ui.logCache.clear(); load(true, true); loadMentions(true); setTimeout(() => loadNotifs(false), 2500); });
els.search.addEventListener('input', renderBoard);
for (const [el, key] of [[els.severity, 'severity'], [els.sort, 'sort']]) {
  const saved = localStorage.getItem(key);
  if (saved && [...el.options].some((o) => o.value === saved)) el.value = saved;
  el.addEventListener('change', () => { localStorage.setItem(key, el.value); renderBoard(); });
}
els.showDone.addEventListener('change', () => { localStorage.setItem('showDone', els.showDone.checked); renderBoard(); });
els.showHidden.addEventListener('change', renderBoard);
els.stats.addEventListener('click', (e) => {
  const s = e.target.closest('[data-focus]');
  if (!s) return;
  ui.focus = ui.focus === s.dataset.focus ? null : s.dataset.focus;
  renderBoard();
});
document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if (e.key === 'Escape') {
    if (document.querySelector('dialog[open]')) return;
    if (!nt.panel.hidden) { nt.panel.hidden = true; nt.btn.setAttribute('aria-expanded', 'false'); return; }
    if (closeMenus()) return;
    if (ui.openCardId) closeDrawer();
    else if (typing) document.activeElement.blur();
  }
  if (typing) return;
  if (e.key === '/') { e.preventDefault(); els.search.focus(); }
  if (document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'l') openList();
  if (e.key === 'b') $('#backlogBtn').click();
  if (e.key === 'm') $('#mentionsBtn').click();
  if (e.key === 'n') nt.btn.click();
  if (e.key === 'r' && !e.ctrlKey && !e.metaKey) { ui.detailCache.clear(); load(true); }
});

if (localStorage.getItem('showDone') === 'false') els.showDone.checked = false;
// Urgent starts folded on phones, until the person chooses.
ui.urgentFolded = localStorage.getItem('urgentFolded') === null ? matchMedia('(max-width: 760px)').matches : localStorage.getItem('urgentFolded') === 'true';

// ---------- phone menus: the top bar's buttons and the filters fold away ----------
const menus = [[$('#menuBtn'), $('#topActions')], [$('#filtersBtn'), $('.filterbar')]];
function closeMenus(except) {
  let closed = false;
  for (const [btn, box] of menus) {
    if (box === except || !box.classList.contains('open')) continue;
    box.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    closed = true;
  }
  return closed;
}
for (const [btn, box] of menus) {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeMenus(box);
    const open = box.classList.toggle('open');
    btn.setAttribute('aria-expanded', String(open));
  });
}
// Choosing a menu item, or tapping anywhere else, closes the top menu.
document.addEventListener('click', (e) => {
  const top = $('#topActions');
  if (top.classList.contains('open') && (!top.contains(e.target) || e.target.closest('button'))) closeMenus($('.filterbar'));
});
ui.unresolvedOnly = localStorage.getItem('unresolvedOnly') === 'true';
setInterval(() => { if (!ui.failures) { if (!document.hidden) { load(false, false); loadMentions(false); } loadNotifs(false); } }, POLL_MS);
loadNotifs(false);
loadMentions(false);
setInterval(updateSyncLabel, 30 * 1000);

// Live updates: the server pushes "update" as soon as its GitLab check sees a change. EventSource reconnects by itself.
function connectLive() {
  const es = new EventSource('/api/events');
  es.addEventListener('hello', () => { ui.live = true; updateSyncLabel(); });
  es.addEventListener('update', () => {
    ui.live = true;
    ui.failures = 0;
    // Open MR and work item panes fetch fresh details next time they render.
    ui.detailCache.clear();
    ui.issueCache.clear();
    ui.logCache.clear();
    load(false, false);
    loadNotifs(false);
    loadMentions(false);
  });
  es.onerror = () => { ui.live = false; updateSyncLabel(); };
}
connectLive();
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - ui.lastSync > 60 * 1000) load(false, false); });
load(false);
