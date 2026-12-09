'use strict';
// A person's board layout: what it tracks, its columns, rules, card details, look and page sections.
// The server checks what is saved with sanitize(), and the page uses place() to put each card in a column.
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.BoardLayout = make();
}(typeof self !== 'undefined' ? self : this, () => {
  // The board's own statuses for a card. Columns choose which of these they show.
  const STATUSES = ['notStarted', 'inProgress', 'created', 'review', 'approved', 'urgent'];
  const BUILT_IN = STATUSES.slice(0, 5);
  const META = {
    notStarted: { title: "Haven't started", hint: 'No branch and no MR yet' },
    inProgress: { title: 'In progress', hint: 'Branch exists, no MR yet' },
    created: { title: 'Created MR', hint: 'MR open, not picked up for review' },
    review: { title: 'Review', hint: 'With the reviewer, not cleared to merge' },
    approved: { title: 'Approved', hint: 'Cleared to merge, or merged' },
    urgent: { title: 'Urgent', hint: 'Severity 4–5, or cleared to merge and then called back with a problem' },
    tray: { title: 'Not in a column', hint: "No column shows these. Edit board to give them one." },
  };
  const DEFAULT_COLORS = { notStarted: '#8892a6', inProgress: '#f5b454', created: '#60a5fa', review: '#b18cff', approved: '#34d399', urgent: '#f87171' };
  const DEFAULT_ACCENT = '#7c8cff';
  const CUSTOM_COLOR = '#94a3b8';
  const HIGHLIGHT_COLOR = '#f5b454';
  const MAX_COLUMNS = 16;
  const MAX_CONDITIONS = 8;
  const MAX_RULES = 30;
  const MAX_LABELS = 5;
  const CARD_PARTS = ['project', 'priority', 'mrs', 'lastComment', 'reason', 'time'];
  // What a condition can check. Fields with a list of values offer only those.
  const FIELDS = { label: ['is', 'contains'], project: ['is', 'contains'], title: ['contains'], severity: ['atLeast'], priority: ['is'], you: ['is'], pipeline: ['is'], status: ['is'] };
  const VALUES = {
    severity: ['1', '2', '3', '4', '5'],
    you: ['assigned', 'wrote', 'reviewing', 'approved', 'notApproved'],
    pipeline: ['failed', 'running', 'success'],
    status: STATUSES,
  };
  const VALUE_NAMES = {
    you: { assigned: 'assigned to you', wrote: 'written by you', reviewing: 'you review it', approved: 'you approved it', notApproved: "you haven't approved it" },
    pipeline: { failed: 'failed', running: 'running', success: 'passed' },
  };
  // A condition in words, e.g. "label is Type::Bug" or "you review it".
  function describe(c) {
    if (c.field === 'you') return VALUE_NAMES.you[c.value];
    if (c.field === 'status') return `status is ${META[c.value].title}`;
    if (c.field === 'pipeline') return `pipeline ${VALUE_NAMES.pipeline[c.value]}`;
    return `${c.field} ${c.op === 'atLeast' ? 'is at least' : c.op} ${c.value}`;
  }
  const ACTIONS = ['highlight', 'hide'];
  const SOURCES = ['assigned', 'createdIssues', 'assignedMRs', 'wroteMRs', 'reviewing'];
  const SOURCE_DEFAULTS = { assigned: true, createdIssues: true, assignedMRs: true, wroteMRs: true, reviewing: false };
  const THEMES = ['dark', 'light'];
  const DENSITIES = ['compact', 'normal', 'roomy'];
  // The whole page's design. The first value of each list is the default.
  const LOOK = {
    font: ['system', 'rounded', 'serif', 'mono'],
    textSize: ['normal', 'small', 'large'],
    corners: ['normal', 'square', 'round'],
    background: ['plain', 'glow', 'dots', 'grid', 'stripes'],
    width: ['full', 'wide', 'narrow'],
    gap: ['normal', 'tight', 'loose'],
  };
  // One section's design. Colors are separate; every key is optional and means "as the page".
  const STYLE = {
    border: ['none', 'strong'],
    corners: ['square', 'round'],
    padding: ['tight', 'roomy'],
    shadow: ['none', 'soft', 'strong'],
    title: ['hidden'],
    titleSize: ['small', 'large'],
    textSize: ['small', 'large'],
    align: ['center', 'right'],
  };
  const STYLE_COLORS = ['background', 'text', 'accent'];

  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const color = (v, fallback) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : fallback);
  const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

  function condition(c) {
    if (!isObj(c) || !Object.hasOwn(FIELDS, c.field) || !FIELDS[c.field].includes(c.op)) return null;
    const value = text(c.value, 80);
    if (!value || (VALUES[c.field] && !VALUES[c.field].includes(value))) return null;
    return { field: c.field, op: c.op, value };
  }
  const conditions = (list) => (Array.isArray(list) ? list.slice(0, MAX_CONDITIONS).map(condition).filter(Boolean) : []);

  const defaultColumns = () => BUILT_IN.map((id) => ({ id, title: META[id].title, color: DEFAULT_COLORS[id], statuses: [id], when: [] }));

  function sanitize(input) {
    const src = isObj(input) ? input : {};
    let columns = [];
    if (!Array.isArray(src.columns)) columns = defaultColumns();
    const seen = new Set();
    for (const c of Array.isArray(src.columns) ? src.columns.slice(0, MAX_COLUMNS) : []) {
      if (!isObj(c) || typeof c.id !== 'string' || seen.has(c.id) || !(BUILT_IN.includes(c.id) || /^x[0-9a-z]{1,8}$/.test(c.id))) continue;
      seen.add(c.id);
      const builtIn = BUILT_IN.includes(c.id);
      columns.push({
        id: c.id,
        title: text(c.title, 40) || (builtIn ? META[c.id].title : 'New column'),
        color: color(c.color, builtIn ? DEFAULT_COLORS[c.id] : CUSTOM_COLOR),
        statuses: Array.isArray(c.statuses) ? STATUSES.filter((st) => c.statuses.includes(st)) : builtIn ? [c.id] : [],
        when: conditions(c.when),
      });
    }

    const u = isObj(src.urgent) ? src.urgent : {};
    const urgent = { title: text(u.title, 40) || META.urgent.title, color: color(u.color, DEFAULT_COLORS.urgent) };

    const rules = [];
    for (const r of Array.isArray(src.rules) ? src.rules.slice(0, MAX_RULES) : []) {
      const c = condition(r);
      if (!c || !isObj(r) || !ACTIONS.includes(r.action)) continue;
      const rule = { ...c, action: r.action };
      if (r.action === 'highlight') rule.color = color(r.color, HIGHLIGHT_COLOR);
      rules.push(rule);
    }

    const so = isObj(src.sources) ? src.sources : {};
    const sources = {};
    for (const k of SOURCES) sources[k] = typeof so[k] === 'boolean' ? so[k] : SOURCE_DEFAULTS[k];
    sources.labels = [];
    for (const l of Array.isArray(so.labels) ? so.labels.slice(0, MAX_LABELS) : []) {
      const label = text(l?.label, 100);
      const scope = pick(l?.scope, ['anywhere', 'project', 'group'], 'anywhere');
      const path = scope === 'anywhere' ? '' : text(l?.path, 200);
      if (!label || /[\u0000-\u001f]/.test(label) || (scope !== 'anywhere' && !/^[\w.-]+(\/[\w.-]+)*$/.test(path)) || /(^|\/)\.\.?(\/|$)/.test(path)) continue;
      sources.labels.push({ label, scope, path, kind: pick(l?.kind, ['issues', 'mrs', 'both'], 'both') });
    }

    const card = {};
    for (const k of CARD_PARTS) card[k] = !(isObj(src.card) && src.card[k] === false);
    const l = isObj(src.look) ? src.look : {};
    const look = { theme: pick(l.theme, THEMES, 'dark'), accent: color(l.accent, DEFAULT_ACCENT), density: pick(l.density, DENSITIES, 'normal') };
    for (const [k, list] of Object.entries(LOOK)) look[k] = pick(l[k], list, list[0]);
    look.backgroundColor = color(l.backgroundColor, null);
    look.name = text(typeof l.name === 'string' ? l.name.replace(/\s+/g, ' ') : '', 40);
    look.stats = l.stats !== false;
    look.filters = l.filters !== false;
    const page = sanitizePage(src.page, new Set(columns.map((c) => c.id)));
    return { v: 2, sources, columns, urgent, rules, card, look, page };
  }

  // ---------- the page: sections on a 12-column grid ----------

  const COLS = 12;
  const SECTIONS = {
    board: { name: 'Board', about: 'Your columns of work items and MRs.', w: 12, h: 13, minW: 4, minH: 6, max: 1 },
    urgent: { name: 'Urgent', about: 'Severity 4–5, and work called back after approval.', w: 12, h: 5, minW: 3, minH: 3, max: 1 },
    counters: { name: 'Counters', about: 'Need you, new comments, failing pipelines and open MRs.', w: 12, h: 2, minW: 3, minH: 2 },
    notifications: { name: 'Notifications', about: 'Your recent GitLab notifications.', w: 4, h: 8, minW: 3, minH: 4 },
    mentions: { name: 'Mentions', about: 'Where people mentioned you.', w: 4, h: 8, minW: 3, minH: 4 },
    reviewList: { name: 'Review list', about: 'The cards in one column, with their MRs and reviewers.', w: 6, h: 8, minW: 3, minH: 4 },
    pipelines: { name: 'Failing pipelines', about: 'Your MRs whose latest pipeline failed.', w: 4, h: 6, minW: 3, minH: 3 },
    dueSoon: { name: 'Due soon', about: 'Work items due soon, and overdue ones.', w: 4, h: 6, minW: 3, minH: 3 },
    notes: { name: 'Notes', about: 'Your own text, saved with your board.', w: 4, h: 6, minW: 2, minH: 3 },
    links: { name: 'Links', about: 'Your bookmarks.', w: 4, h: 5, minW: 2, minH: 3 },
    heading: { name: 'Heading', about: 'A title for your page or a part of it.', w: 12, h: 2, minW: 2, minH: 1 },
    text: { name: 'Text', about: 'A paragraph that stays as you wrote it.', w: 6, h: 3, minW: 2, minH: 1 },
    spacer: { name: 'Spacer', about: 'Empty room, or a dividing line.', w: 12, h: 1, minW: 1, minH: 1 },
  };
  const HEADING_SIZES = ['large', 'small', 'medium', 'xl'];
  function sectionStyle(input) {
    const src = isObj(input) ? input : {};
    const style = {};
    for (const k of STYLE_COLORS) {
      if (k === 'background' && src[k] === 'none') style[k] = 'none';
      else if (color(src[k], null)) style[k] = color(src[k], null);
    }
    for (const [k, list] of Object.entries(STYLE)) if (list.includes(src[k])) style[k] = src[k];
    return style;
  }
  const MAX_BLOCKS = 24;
  const int = (v, min, max, fallback) => (Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : fallback);

  function sectionSettings(type, s, laneIds) {
    const src = isObj(s) ? s : {};
    switch (type) {
      case 'notifications': return { unreadOnly: src.unreadOnly === true };
      case 'mentions': return { pendingOnly: src.pendingOnly !== false };
      case 'reviewList': return { column: laneIds.has(src.column) || src.column === 'urgent' ? src.column : laneIds.has('review') ? 'review' : [...laneIds][0] || 'urgent' };
      case 'dueSoon': return { days: int(src.days, 1, 90, 14) };
      case 'notes': return { text: typeof src.text === 'string' ? src.text.slice(0, 5000) : '' };
      case 'heading': return { text: text(src.text, 80) || 'Heading', size: pick(src.size, HEADING_SIZES, 'large'), sub: text(src.sub, 160) };
      case 'text': return { text: typeof src.text === 'string' ? src.text.slice(0, 2000) : '' };
      case 'spacer': return { line: src.line === true };
      case 'links': {
        const items = [];
        for (const l of Array.isArray(src.items) ? src.items.slice(0, 30) : []) {
          const url = isObj(l) && typeof l.url === 'string' ? l.url.trim() : '';
          if (url.length > 500 || !/^https?:\/\/[^\s/]+\S*$/i.test(url)) continue;
          items.push({ title: text(l.title, 60) || new URL(url).host, url });
        }
        return { items };
      }
      default: return {};
    }
  }

  function sanitizePage(input, laneIds) {
    if (!isObj(input) || !Array.isArray(input.blocks)) return clone(PAGE_TEMPLATES.classic);
    const blocks = [];
    const seen = new Set();
    const count = {};
    for (const b of input.blocks.slice(0, 40)) {
      if (blocks.length >= MAX_BLOCKS) break;
      if (!isObj(b) || typeof b.id !== 'string' || !/^b[0-9a-z]{1,8}$/.test(b.id) || seen.has(b.id) || !Object.hasOwn(SECTIONS, b.type)) continue;
      const S = SECTIONS[b.type];
      if (S.max && (count[b.type] || 0) >= S.max) continue;
      count[b.type] = (count[b.type] || 0) + 1;
      seen.add(b.id);
      const w = int(b.w, S.minW, COLS, S.w);
      const block = { id: b.id, type: b.type, x: int(b.x, 0, COLS - w, 0), y: int(b.y, 0, 500, 0), w, h: int(b.h, S.minH, 40, S.h) };
      const title = text(b.title, 40);
      if (title) block.title = title;
      block.settings = sectionSettings(b.type, b.settings, laneIds);
      block.style = sectionStyle(b.style);
      blocks.push(block);
    }
    return { blocks: settle(blocks) };
  }

  // Overlapping sections are pushed down until they fit; gaps the person left stay.
  function settle(blocks) {
    const placed = [];
    for (const b of [...blocks].sort((a, c) => a.y - c.y || a.x - c.x)) {
      const c = { ...b };
      while (placed.some((p) => overlaps(p, c))) c.y++;
      placed.push(c);
    }
    return placed;
  }

  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  // Sections fall up as far as they can without overlapping. The one being dragged (fixedId) stays where it is.
  function compact(blocks, fixedId) {
    const placed = blocks.filter((b) => b.id === fixedId).map((b) => ({ ...b }));
    for (const b of blocks.filter((x) => x.id !== fixedId).sort((a, c) => a.y - c.y || a.x - c.x)) {
      const c = { ...b, y: 0 };
      while (placed.some((p) => overlaps(p, c))) c.y++;
      placed.push(c);
    }
    return placed.sort((a, c) => a.y - c.y || a.x - c.x);
  }

  // A section changed place or size (nb). Neighbours try to fit around it before anything is pushed down:
  // one that shared its edge follows that edge, one it left takes the space back, and one it now covers
  // shrinks to the side it has more room on. Sections that would get narrower than they can be are pushed down instead.
  function reflow(blocks, nb) {
    const before = blocks.find((b) => b.id === nb.id);
    const sameRows = (p, q) => p.y < q.y + q.h && q.y < p.y + p.h;
    const minW = (b) => SECTIONS[b.type]?.minW || 1;
    const out = blocks.map((b) => ({ ...(b.id === nb.id ? nb : b) }));
    const free = (c) => !out.some((o) => o.id !== c.id && overlaps(o, c));
    for (const c of out) {
      if (c.id === nb.id) continue;
      const right = c.x === before.x + before.w && sameRows(before, c);
      const left = c.x + c.w === before.x && sameRows(before, c);
      if ((right || left) && sameRows(nb, c)) {
        const end = c.x + c.w;
        if (right && end - (nb.x + nb.w) >= minW(c)) { c.x = nb.x + nb.w; c.w = end - c.x; continue; }
        if (left && nb.x - c.x >= minW(c)) { c.w = nb.x - c.x; continue; }
      } else if (right || left) {
        const grown = right ? { ...c, x: before.x, w: c.x + c.w - before.x } : { ...c, w: before.x + before.w - c.x };
        if (free(grown)) { Object.assign(c, grown); continue; }
      }
      if (overlaps(nb, c)) {
        const onRight = c.x + c.w - (nb.x + nb.w);
        const onLeft = nb.x - c.x;
        if (onRight >= onLeft && onRight >= minW(c)) { c.x = nb.x + nb.w; c.w = onRight; } else if (onLeft >= minW(c)) c.w = onLeft;
      }
    }
    return compact(out, nb.id);
  }

  function matches(card, c) {
    const want = c.value.toLowerCase();
    const has = (list) => list.some((x) => (c.op === 'is' ? String(x).toLowerCase() === want : String(x).toLowerCase().includes(want)));
    const live = (card.mrs || []).filter((m) => m.state !== 'closed');
    switch (c.field) {
      case 'label': return has(card.labels || []);
      case 'project': return has([...(card.issues || []).map((i) => i.project), ...(card.mrs || []).map((m) => m.project)].filter(Boolean));
      case 'title': return has([card.title || '']);
      case 'severity': return (card.severityLevel || 0) >= Number(c.value);
      case 'priority': return has(card.priority ? [card.priority] : []);
      case 'you': return c.value === 'notApproved' ? !card.roles?.approved : !!card.roles?.[c.value];
      case 'pipeline': return live.some((m) => m.pipeline?.status === c.value);
      case 'status': return card.auto === c.value;
      default: return false;
    }
  }
  const fits = (card, col) => (col.statuses.length ? col.statuses.includes(card.auto) : card.auto !== 'urgent') && col.when.every((c) => matches(card, c));

  // Where a card shows: where you moved it by hand, else the first column that fits it (columns with
  // conditions are checked before plain ones), else the urgent row for urgent cards, else "Not in a column".
  function place(card, layout) {
    const ids = new Set(layout.columns.map((c) => c.id));
    let column;
    if (card.manual && (ids.has(card.column) || card.column === 'urgent')) column = card.column;
    else {
      const ordered = [...layout.columns.filter((c) => c.when.length), ...layout.columns.filter((c) => !c.when.length)];
      column = ordered.find((c) => fits(card, c))?.id || (card.auto === 'urgent' ? 'urgent' : 'tray');
    }
    const hl = layout.rules.find((r) => r.action === 'highlight' && matches(card, r));
    return { column, highlight: hl ? hl.color : null, hidden: layout.rules.some((r) => r.action === 'hide' && matches(card, r)) };
  }

  // The columns shown on the board, in order.
  const lanes = (layout) => layout.columns;

  const clone = (x) => JSON.parse(JSON.stringify(x));
  const block = (id, type, x, y, w, h, settings = {}) => ({ id, type, x, y, w, h, settings, style: {} });
  const PAGE_TEMPLATES = {
    classic: { blocks: [block('b1', 'board', 0, 0, 12, 13), block('b2', 'urgent', 0, 13, 12, 5)] },
    focus: { blocks: [block('b7', 'heading', 0, 0, 8, 2, { text: 'This sprint', size: 'large', sub: '' }), block('b5', 'counters', 8, 0, 4, 2), block('b1', 'board', 0, 2, 12, 13), block('b8', 'text', 0, 15, 6, 3, { text: '' }), block('b2', 'urgent', 6, 15, 6, 5)] },
    sidebar: { blocks: [block('b1', 'board', 0, 0, 9, 13), block('b3', 'notifications', 9, 0, 3, 7, { unreadOnly: false }), block('b4', 'dueSoon', 9, 7, 3, 6, { days: 14 }), block('b2', 'urgent', 0, 13, 12, 5)] },
    review: { blocks: [block('b5', 'counters', 0, 0, 12, 2), block('b3', 'reviewList', 0, 2, 8, 10, { column: 'review' }), block('b4', 'pipelines', 8, 2, 4, 5), block('b6', 'mentions', 8, 7, 4, 5, { pendingOnly: true }), block('b1', 'board', 0, 12, 12, 12), block('b2', 'urgent', 0, 24, 12, 5)] },
    planner: { blocks: [block('b1', 'board', 0, 0, 8, 13), block('b3', 'notes', 8, 0, 4, 7, { text: '' }), block('b4', 'links', 8, 7, 4, 6, { items: [] }), block('b2', 'urgent', 0, 13, 12, 5)] },
  };

  // Ready-made page designs. They change only the look, never columns or sections.
  const DESIGNS = {
    midnight: { look: { theme: 'dark' } },
    paper: { look: { theme: 'light', accent: '#b45309', font: 'serif', corners: 'square', background: 'plain', width: 'wide', gap: 'loose' } },
    terminal: { look: { theme: 'dark', accent: '#22c55e', font: 'mono', corners: 'square', background: 'grid', backgroundColor: '#050a06', density: 'compact', gap: 'tight' } },
    candy: { look: { theme: 'light', accent: '#db2777', font: 'rounded', corners: 'round', background: 'dots', backgroundColor: '#fdf2f8', density: 'roomy' } },
    ocean: { look: { theme: 'dark', accent: '#38bdf8', font: 'rounded', corners: 'round', background: 'glow', backgroundColor: '#04121f' } },
  };

  const col = (id, title, statuses, when = [], c) => ({ id, title, color: c || DEFAULT_COLORS[id] || CUSTOM_COLOR, statuses, when });
  const you = (value) => ({ field: 'you', op: 'is', value });
  // Ready-made column sets. A preset can also turn on what the board tracks (reviewer: MRs you review).
  const PRESETS = {
    default: { columns: defaultColumns() },
    simple: { columns: [col('notStarted', 'To do', ['notStarted']), col('x1', 'Doing', ['inProgress', 'created', 'review'], [], '#60a5fa'), col('approved', 'Done', ['approved'])] },
    kanban: { columns: [col('notStarted', 'To do', ['notStarted']), col('inProgress', 'Doing', ['inProgress']), col('review', 'Review', ['created', 'review']), col('approved', 'Done', ['approved'])] },
    reviewer: {
      sources: { reviewing: true },
      columns: [
        col('x1', 'Needs my review', ['created', 'review'], [you('reviewing'), you('notApproved')], '#b18cff'),
        col('x2', 'I approved', ['created', 'review', 'approved'], [you('reviewing'), you('approved')], '#34d399'),
        col('x3', 'My own work', [], [], '#8892a6'),
      ],
    },
  };

  return { sanitize, place, lanes, matches, compact, reflow, overlaps, SECTIONS, PAGE_TEMPLATES, COLS, PRESETS, META, STATUSES, BUILT_IN, DEFAULT_COLORS, DEFAULT_ACCENT, CARD_PARTS, FIELDS, VALUES, VALUE_NAMES, SOURCES, describe, LOOK, STYLE, STYLE_COLORS, HEADING_SIZES, DESIGNS };
}));
