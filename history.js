'use strict';
// What the board looked like over time, for charts: how many cards each column had each day, and when each card
// entered each column. Kept apart from the saved state, because the page alone may take most of a stored value.
const Layout = require('./shared/layout.ts');

const KEEP_DAYS = 90;
const HISTORY_MAX = 100_000;
const DAY_MS = 864e5;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z][\w-]{0,79}$/;

const empty = () => ({ v: 1, days: [], cards: {} });

// Saved history is checked like anything else read back: unknown or broken parts are dropped.
function clean(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return empty();
  const days = (Array.isArray(input.days) ? input.days : []).filter((d) => d && DAY_RE.test(d.day) && d.counts && typeof d.counts === 'object').map((d) => ({
    day: d.day,
    counts: Object.fromEntries(Object.entries(d.counts).filter(([k, n]) => ID_RE.test(k) && Number.isInteger(n) && n >= 0)),
  }));
  const cards = {};
  const list = input.cards && typeof input.cards === 'object' && !Array.isArray(input.cards) ? input.cards : {};
  for (const [id, moves] of Object.entries(list)) {
    if (typeof id !== 'string' || id.length > 300 || !Array.isArray(moves)) continue;
    const ok = moves.filter((m) => Array.isArray(m) && ID_RE.test(m[0]) && typeof m[1] === 'string' && !Number.isNaN(Date.parse(m[1])));
    if (ok.length) cards[id] = ok.map(([col, at]) => [col, at]);
  }
  return { v: 1, days, cards };
}

// Adds what the board shows now. `changed` is false when there is nothing new to save.
function record(history, boardCards, layout, now = Date.now()) {
  const day = Layout.dayIn(now, Layout.timeZoneOf(layout));
  const at = new Date(now).toISOString();
  const counts = {};
  const cards = { ...history.cards };
  const onBoard = new Set();
  for (const c of boardCards) {
    if (c.backlog) continue;
    const column = Layout.place(c, layout, now).column;
    counts[column] = (counts[column] || 0) + 1;
    onBoard.add(c.id);
    const moves = cards[c.id] || [];
    if (moves.at(-1)?.[0] !== column) cards[c.id] = [...moves, [column, at]];
  }
  const days = [...history.days.filter((d) => d.day !== day), { day, counts }].sort((a, b) => a.day.localeCompare(b.day));
  const out = trim({ v: 1, days, cards }, day, now, onBoard);
  return { history: out, changed: JSON.stringify(out) !== JSON.stringify(history) };
}

// Drops what is older than 90 days, except the column each card on the board is in now, then the oldest moves
// until the whole history fits in its size limit.
function trim(h, day, now, onBoard) {
  const firstDay = Layout.addDays(day, -KEEP_DAYS);
  const cutoff = new Date(now - KEEP_DAYS * DAY_MS).toISOString();
  h.days = h.days.filter((d) => d.day > firstDay);
  for (const [id, moves] of Object.entries(h.cards)) {
    const kept = moves.filter((m, i) => m[1] >= cutoff || (i === moves.length - 1 && onBoard.has(id)));
    if (kept.length) h.cards[id] = kept; else delete h.cards[id];
  }
  let size = JSON.stringify(h).length;
  while (size > HISTORY_MAX) {
    // Oldest first, never the last move of a card that is on the board now.
    const droppable = [];
    for (const [id, moves] of Object.entries(h.cards)) moves.forEach((m, i) => { if (!(i === moves.length - 1 && onBoard.has(id))) droppable.push([m[1], id, m]); });
    if (!droppable.length) { h.days.shift(); if (!h.days.length) break; size = JSON.stringify(h).length; continue; }
    droppable.sort((a, b) => a[0].localeCompare(b[0]));
    const gone = new Set(droppable.slice(0, Math.max(1, Math.ceil(droppable.length / 10))).map((d) => d[2]));
    for (const [id, moves] of Object.entries(h.cards)) {
      const kept = moves.filter((m) => !gone.has(m));
      if (kept.length) h.cards[id] = kept; else delete h.cards[id];
    }
    size = JSON.stringify(h).length;
  }
  return h;
}

module.exports = { record, clean, HISTORY_MAX, KEEP_DAYS };
