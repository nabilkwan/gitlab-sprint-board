'use strict';
// Where a world's saved state lives, and checks for imported ones.
const fs = require('node:fs');
const path = require('node:path');
const Layout = require('./shared/layout.ts');

const COLUMNS = new Set(['notStarted', 'inProgress', 'created', 'review', 'approved', 'urgent']);
const MAX_ITEMS = 1000;
const MAX_TRACKED = 100;

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
function writeJson(file, data, space) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, space), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

// The state, and the board's history next to it in history.json.
function fileStore(file) {
  const historyFile = path.join(path.dirname(file), 'history.json');
  return {
    load: () => readJson(file),
    save: (state) => writeJson(file, state, 2),
    loadHistory: () => readJson(historyFile),
    saveHistory: (history) => writeJson(historyFile, history),
  };
}

// An imported file, or what a visitor sends, is untrusted: keep only known parts of the right type, and the newest when there are too many.
function cleanState(input) {
  const text = (v) => typeof v === 'string' && v.length <= 500;
  const list = (v, max) => (Array.isArray(v) ? v.filter(text).slice(-max) : []);
  const map = (v, ok) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([k, x]) => text(k) && k !== '__proto__' && ok(x)).slice(-MAX_ITEMS));
  const out = {
    columns: Object.fromEntries(Object.entries(map(input.columns, (x) => x && (COLUMNS.has(x.column) || /^[A-Za-z][\w-]{0,79}$/.test(x.column)) && text(x.auto))).map(([k, x]) => [k, { column: x.column, auto: x.auto }])),
    seen: map(input.seen, text),
  };
  for (const k of ['splitMRs', 'splitIssues', 'trackedIssues', 'trackedMRs', 'hidden', 'notifRead']) out[k] = list(input[k], k.startsWith('tracked') ? MAX_TRACKED : MAX_ITEMS);
  if (input.layout && typeof input.layout === 'object' && !Array.isArray(input.layout)) out.layout = Layout.sanitize(input.layout);
  for (const k of ['notifSeenAt', 'mentionsSeenAt']) if (text(input[k]) && Date.parse(input[k])) out[k] = input[k];
  return out;
}

module.exports = { fileStore, cleanState };
