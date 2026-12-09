'use strict';
// The board editor: the settings panel beside the page while you build it. With no section selected it
// lists your sections, templates and look; with one selected it shows that section's settings.
// Every change shows on the page straight away; Save keeps it, Cancel puts it back.
(() => {
  const L = BoardLayout;
  const PAGE_TABS = [['sections', 'Sections'], ['templates', 'Templates'], ['look', 'Look']];
  const BOARD_TABS = [['tracks', 'Tracks'], ['columns', 'Columns'], ['rules', 'Rules'], ['cards', 'Cards'], ['start', 'Start from']];
  const TEMPLATE_TEXT = {
    classic: ['Board', 'The board with the urgent row under it.'],
    focus: ['Focus', 'A heading and counters on top, the board, then a note and the urgent row.'],
    sidebar: ['Board with sidebar', 'Notifications and due dates beside the board.'],
    review: ['Review day', 'Counters, the review list, failing pipelines and mentions first.'],
    planner: ['Planner', 'Notes and links beside the board.'],
  };
  const PARTS = { project: 'Project and work item number', priority: 'Severity and priority', mrs: 'Merge requests', lastComment: 'Latest comment', reason: 'Why it is in its column', time: 'Last updated' };
  const FIELD_NAMES = { label: 'label', project: 'project', title: 'title', severity: 'severity', priority: 'priority', you: 'your part', pipeline: 'pipeline', status: 'status' };
  const OP_NAMES = { is: 'is', contains: 'contains', atLeast: 'is at least' };
  const PLACEHOLDERS = { label: 'e.g. Type::Bug', project: 'e.g. group/project', title: 'a word in the title', priority: 'e.g. P1' };
  const ACTION_NAMES = { highlight: 'highlight it', hide: 'hide it' };
  const SOURCE_NAMES = {
    assigned: 'Work items assigned to you',
    createdIssues: 'Work items you created',
    assignedMRs: 'MRs assigned to you',
    wroteMRs: 'MRs you wrote',
    reviewing: 'MRs you are a reviewer on',
  };
  const SCOPE_NAMES = { anywhere: 'Anywhere you can see', project: 'In one project', group: 'In one group' };
  const KIND_NAMES = { both: 'Work items and MRs', issues: 'Work items only', mrs: 'MRs only' };
  const DESIGN_TEXT = {
    midnight: ['Midnight', 'The board as it started.'],
    paper: ['Paper', 'Light, serif and square, with room to breathe.'],
    terminal: ['Terminal', 'Green on black, monospace and tight.'],
    candy: ['Candy', 'Light pink, rounded and roomy.'],
    ocean: ['Ocean', 'Deep blue with a soft glow.'],
  };
  const LOOK_NAMES = {
    font: { system: 'Standard', rounded: 'Rounded', serif: 'Serif', mono: 'Monospace' },
    textSize: { small: 'Small', normal: 'Normal', large: 'Large' },
    corners: { square: 'Square', normal: 'Normal', round: 'Round' },
    background: { plain: 'Plain', glow: 'Glow', dots: 'Dots', grid: 'Grid', stripes: 'Stripes' },
    width: { full: 'Full width', wide: 'Wide', narrow: 'Narrow' },
    gap: { tight: 'Tight', normal: 'Normal', loose: 'Loose' },
  };
  const STYLE_NAMES = {
    border: ['Border', { none: 'None', strong: 'Strong' }],
    corners: ['Corners', { square: 'Square', round: 'Round' }],
    padding: ['Padding', { tight: 'Tight', roomy: 'Roomy' }],
    shadow: ['Shadow', { none: 'None', soft: 'Soft', strong: 'Strong' }],
    title: ['Title', { hidden: 'Hidden' }],
    titleSize: ['Title size', { small: 'Small', large: 'Large' }],
    textSize: ['Text size', { small: 'Small', large: 'Large' }],
    align: ['Align', { center: 'Center', right: 'Right' }],
  };
  // The option each style uses when it isn't set: the page's own design.
  const STYLE_DEFAULT = { border: 'Normal', corners: 'As the page', padding: 'Normal', shadow: 'As the page', title: 'Shown', titleSize: 'Normal', textSize: 'Normal', align: 'Left' };
  const STYLE_COLOR_NAMES = { background: 'Background', text: 'Text', accent: 'Accent' };
  const PRESET_TEXT = {
    default: ['Sprint Board', 'The five columns the board started with.'],
    simple: ['Simple', 'Three columns. Everything between starting and done counts as Doing.'],
    kanban: ['Kanban', 'Four columns, with review on its own.'],
    reviewer: ['Reviewer', 'MRs waiting for your review, the ones you approved, and your own work. Turns on "MRs you are a reviewer on".'],
  };

  const panel = Object.assign(document.createElement('aside'), { className: 'editor', hidden: true });
  panel.setAttribute('aria-label', 'Edit board');
  document.body.append(panel);
  let saved;
  let draft;
  let pageTab = 'sections';
  let boardTab = 'columns';
  let sectionTab = 'content';
  let selected = null;

  const clone = (x) => JSON.parse(JSON.stringify(x));
  const clean = () => L.sanitize(draft);
  const preview = () => sprintBoard.preview(clean());
  const dirty = () => JSON.stringify(clean()) !== JSON.stringify(saved);
  const option = (value, label, selected) => h`<option value="${value}" ${selected ? 'selected' : ''}>${label}</option>`;
  const arrows = (i, n, kind) => h`
    <button class="btn btn-ghost" type="button" data-act="${kind}-up" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
    <button class="btn btn-ghost" type="button" data-act="${kind}-down" ${i === n - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>`;
  function swap(list, i, d) {
    if (i + d < 0 || i + d >= list.length) return;
    [list[i], list[i + d]] = [list[i + d], list[i]];
  }
  function newId(prefix, taken) {
    let id;
    do id = `${prefix}${Math.random().toString(36).slice(2, 8)}`; while (taken.includes(id));
    return id;
  }
  const blockOf = (id) => draft.page.blocks.find((b) => b.id === id);
  const sorted = () => [...draft.page.blocks].sort((a, b) => a.y - b.y || a.x - b.x);
  const tabs = (list, current, attr) => h`<div class="tabs ed-tabs" role="tablist">${raw(list.map(([k, t]) => h`<button class="tab ${k === current ? 'active' : ''}" type="button" role="tab" aria-selected="${k === current}" ${raw(`${attr}="${k}"`)}>${t}</button>`).join(''))}</div>`;
  function matchCount(rule) {
    const r = L.sanitize({ ...clean(), rules: [rule] }).rules[0];
    if (!r) return 'Fill in a value to use this rule.';
    const n = (ui.board?.cards || []).filter((c) => !c.backlog && L.matches(c, r)).length;
    return `Matches ${n} card${n === 1 ? '' : 's'} on your board now.`;
  }
  function columnCount(id) {
    const layout = clean();
    const n = (ui.board?.cards || []).filter((c) => !c.backlog && L.place(c, layout).column === id).length;
    return `Shows ${n} card${n === 1 ? '' : 's'} now.`;
  }
  // One condition: what to check, how, and the value. Fields with set values offer a list.
  function condition(c, key) {
    const values = L.VALUES[c.field];
    const names = c.field === 'status' ? Object.fromEntries(values.map((v) => [v, L.META[v].title])) : L.VALUE_NAMES[c.field] || {};
    return h`
      <select ${raw(`${key}="field"`)} aria-label="What to check">${raw(Object.keys(L.FIELDS).map((f) => option(f, FIELD_NAMES[f], f === c.field)).join(''))}</select>
      ${raw(L.FIELDS[c.field].length > 1 || c.field === 'severity' ? h`<select ${raw(`${key}="op"`)} aria-label="How to compare">${raw(L.FIELDS[c.field].map((o) => option(o, OP_NAMES[o], o === c.op)).join(''))}</select>` : c.field === 'you' ? '' : '<span>is</span>')}
      ${raw(values
        ? h`<select ${raw(`${key}="value"`)} aria-label="Value">${raw(values.map((v) => option(v, names[v] || v, v === c.value)).join(''))}</select>`
        : h`<input type="text" value="${c.value}" maxlength="80" ${raw(`${key}="value"`)} placeholder="${PLACEHOLDERS[c.field]}" aria-label="Value">`)}`;
  }
  function setCondition(c, key, value) {
    c[key] = value;
    if (key !== 'field') return;
    c.op = L.FIELDS[value][0];
    c.value = L.VALUES[value] ? L.VALUES[value][value === 'severity' ? 3 : 0] : '';
  }
  const newCondition = () => ({ field: 'label', op: 'is', value: '' });

  // ---------- tabs ----------

  function tracksTab() {
    const src = draft.sources;
    const labels = src.labels.map((l, j) => h`
      <div class="ed-row" data-lab="${j}">
        <input type="text" value="${l.label}" maxlength="100" data-lf="label" placeholder="e.g. Type::Bug" aria-label="Label">
        <span class="ed-tools"><button class="btn btn-ghost" type="button" data-act="lab-del" aria-label="Stop following ${l.label || 'this label'}">✕</button></span>
        <select data-lf="scope" aria-label="Where">${raw(Object.entries(SCOPE_NAMES).map(([k, t]) => option(k, t, k === l.scope)).join(''))}</select>
        ${raw(l.scope !== 'anywhere' ? h`<input type="text" value="${l.path}" maxlength="200" data-lf="path" placeholder="${l.scope === 'project' ? 'group/project' : 'group'}" aria-label="${l.scope === 'project' ? 'Project path' : 'Group path'}">` : '')}
        <select data-lf="kind" aria-label="What to show">${raw(Object.entries(KIND_NAMES).map(([k, t]) => option(k, t, k === l.kind)).join(''))}</select>
      </div>`).join('');
    return h`
      <p class="ed-help">What your board fetches from GitLab. Changes here load when you press Save.</p>
      ${raw(L.SOURCES.map((k) => h`<label class="ed-check"><input type="checkbox" data-src="${k}" ${src[k] ? 'checked' : ''}> ${SOURCE_NAMES[k]}</label>`).join(''))}
      <div class="ed-label">Labels you follow</div>
      <p class="ed-help">Open work items and MRs with a label, even when they aren't yours. Up to 20 of each per label.</p>
      ${raw(labels || '<p class="ed-help">No labels yet.</p>')}
      <button class="btn" type="button" data-act="lab-add" ${src.labels.length >= 5 ? 'disabled' : ''}>+ Follow a label</button>`;
  }

  function columnsTab() {
    const statusNames = Object.fromEntries(L.STATUSES.map((st) => [st, st === 'urgent' ? draft.urgent.title : L.META[st].title]));
    const rows = draft.columns.map((c, i) => h`
      <div class="ed-row ed-col" data-i="${i}">
        <input type="color" value="${c.color}" data-k="color" aria-label="Color of ${c.title}">
        <input type="text" value="${c.title}" maxlength="40" data-k="title" aria-label="Name of column ${i + 1}">
        <span class="ed-tools">${raw(arrows(i, draft.columns.length, 'col'))}<button class="btn btn-ghost" type="button" data-act="col-del" aria-label="Delete ${c.title}">✕</button></span>
        <div class="ed-sub">Shows cards that are</div>
        <div class="ed-chips">${raw(L.STATUSES.map((st) => h`<label class="ed-chip"><input type="checkbox" data-st="${st}" ${c.statuses.includes(st) ? 'checked' : ''}> ${statusNames[st]}</label>`).join(''))}</div>
        ${raw(c.when.map((w, j) => h`
          <div class="ed-cond" data-w="${j}"><span>${j ? 'and' : 'Only if'}</span>${raw(condition(w, 'data-wk'))}
            <button class="btn btn-ghost" type="button" data-act="when-del" aria-label="Remove condition">✕</button></div>`).join(''))}
        <button class="btn btn-sm btn-ghost ed-cond-add" type="button" data-act="when-add">+ Only if…</button>
        <div class="ed-sub" data-count>${columnCount(c.id)}</div>
      </div>`).join('');
    return h`
      <p class="ed-help">Each card goes in the first column that fits it. Columns with "Only if" are checked first. Tick no status to show any status. Cards no column fits go in "Not in a column".</p>
      ${raw(rows || '<p class="ed-help">No columns. Every card shows in "Not in a column".</p>')}
      <button class="btn" type="button" data-act="col-add" ${draft.columns.length >= 16 ? 'disabled' : ''}>+ Add column</button>`;
  }

  function rulesTab() {
    const rows = draft.rules.map((r, i) => h`
      <div class="ed-row" data-r="${i}">
        <span>If the</span>
        ${raw(condition(r, 'data-rk'))}
        <span>then</span>
        <select data-rk="action" aria-label="What to do">${raw(Object.keys(ACTION_NAMES).map((a) => option(a, ACTION_NAMES[a], a === r.action)).join(''))}</select>
        ${raw(r.action === 'highlight' ? h`<input type="color" value="${r.color || '#f5b454'}" data-rk="color" aria-label="Highlight color">` : '')}
        <span class="ed-tools">${raw(arrows(i, draft.rules.length, 'rule'))}<button class="btn btn-ghost" type="button" data-act="rule-del" aria-label="Delete rule">✕</button></span>
        <div class="ed-sub" data-count>${matchCount(r)}</div>
      </div>`).join('');
    return h`
      <p class="ed-help">Highlight or hide cards wherever they are. The first highlight that matches picks the color. To choose a card's column, use the column's "Only if".</p>
      ${raw(rows || '<p class="ed-help">No rules yet.</p>')}
      <button class="btn" type="button" data-act="rule-add" ${draft.rules.length >= 30 ? 'disabled' : ''}>+ Add rule</button>`;
  }

  function cardsTab() {
    return h`<p class="ed-help">Choose what each card shows. The title and flags like "You" or "new" always show.</p>
      ${raw(Object.entries(PARTS).map(([k, label]) => h`<label class="ed-check"><input type="checkbox" data-part="${k}" ${draft.card[k] ? 'checked' : ''}> ${label}</label>`).join(''))}`;
  }

  const choice = (name, value, options) => h`<div class="ed-choice" role="radiogroup">${raw(options.map(([v, label]) => h`<label><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''}> ${label}</label>`).join(''))}</div>`;
  function lookTab() {
    const lk = draft.look;
    const pickOne = (key) => choice(`look-${key}`, lk[key], Object.entries(LOOK_NAMES[key]));
    return h`
      <div class="ed-label">Start from a design</div>
      <div class="ed-designs">${raw(Object.entries(L.DESIGNS).map(([k, d]) => {
        const look = L.sanitize({ look: d.look }).look;
        return h`<button class="ed-design" type="button" data-design="${k}" data-d-theme="${look.theme}" style="--d-accent:${look.accent};--d-bg:${look.backgroundColor || (look.theme === 'light' ? '#f4f6fb' : '#0b0e14')}">
          <span class="ed-design-swatch"><i></i><i></i><i></i></span><b>${DESIGN_TEXT[k][0]}</b><span>${DESIGN_TEXT[k][1]}</span></button>`;
      }).join(''))}</div>
      <div class="ed-label">Board name</div>
      <div class="ed-field"><input type="text" value="${lk.name}" maxlength="40" data-look="name" placeholder="Sprint Board" aria-label="Board name" style="flex:1"></div>
      <div class="ed-label">Theme</div>${raw(choice('look-theme', lk.theme, [['dark', 'Dark'], ['light', 'Light']]))}
      <div class="ed-label">Accent color</div>
      <div class="ed-field"><input type="color" value="${lk.accent}" data-look="accent" aria-label="Accent color"><button class="btn btn-sm btn-ghost" type="button" data-act="accent-reset">Reset</button></div>
      <div class="ed-label">Font</div>${raw(pickOne('font'))}
      <div class="ed-label">Text size</div>${raw(pickOne('textSize'))}
      <div class="ed-label">Corners</div>${raw(pickOne('corners'))}
      <div class="ed-label">Background</div>${raw(pickOne('background'))}
      <div class="ed-field"><input type="color" value="${lk.backgroundColor || (lk.theme === 'light' ? '#f4f6fb' : '#0b0e14')}" data-look="backgroundColor" aria-label="Background color">
        <span class="muted" style="font-size:12.5px">${lk.backgroundColor ? 'Your own color' : 'The theme’s color'}</span>
        ${raw(lk.backgroundColor ? '<button class="btn btn-sm btn-ghost" type="button" data-act="bg-reset">Reset</button>' : '')}</div>
      <div class="ed-label">Page width</div>${raw(pickOne('width'))}
      <div class="ed-label">Space between sections</div>${raw(pickOne('gap'))}
      <div class="ed-label">Space inside cards</div>${raw(choice('look-density', lk.density, [['compact', 'Compact'], ['normal', 'Normal'], ['roomy', 'Roomy']]))}
      <div class="ed-label">Top of the page</div>
      <label class="ed-check"><input type="checkbox" data-look-flag="stats" ${lk.stats ? 'checked' : ''}> Counters beside the name</label>
      <label class="ed-check"><input type="checkbox" data-look-flag="filters" ${lk.filters ? 'checked' : ''}> Search and filter bar</label>`;
  }

  // One section's design. Unset options follow the page's design.
  function styleTab(b) {
    const st = b.style || {};
    const bare = ['heading', 'text', 'spacer'].includes(b.type);
    const colors = L.STYLE_COLORS.map((k) => {
      const none = k === 'background' && st.background === 'none';
      const value = !none && st[k] ? st[k] : k === 'text' ? (draft.look.theme === 'light' ? '#1f2937' : '#e6e9f2') : k === 'accent' ? draft.look.accent : draft.look.theme === 'light' ? '#ffffff' : '#111622';
      return h`<div class="ed-field ed-color" data-stc-row="${k}">
        <span class="ed-color-name">${STYLE_COLOR_NAMES[k]}</span>
        <input type="color" value="${value}" data-stc="${k}" aria-label="${STYLE_COLOR_NAMES[k]} color of this section">
        <span class="muted" style="font-size:12px">${none ? 'None' : st[k] ? 'Own color' : 'As the page'}</span>
        ${raw(k === 'background' && !none ? '<button class="btn btn-sm btn-ghost" type="button" data-act="stc-none">None</button>' : '')}
        ${raw(st[k] ? h`<button class="btn btn-sm btn-ghost" type="button" data-act="stc-reset" data-key="${k}">Reset</button>` : '')}
      </div>`;
    }).join('');
    const options = Object.entries(STYLE_NAMES)
      .filter(([k]) => !(bare && (k === 'title' || k === 'titleSize')) && !(['board', 'urgent'].includes(b.type) && ['title', 'titleSize', 'padding', 'align'].includes(k)))
      .map(([k, [label, names]]) => h`<div class="ed-label">${label}</div>${raw(choice(`st-${k}`, st[k] || '', [['', STYLE_DEFAULT[k]], ...Object.entries(names)]))}`).join('');
    return h`
      <p class="ed-help">Style this section on its own. Anything left as it is follows the page's Look.</p>
      <div class="ed-label">Colors</div>${raw(colors)}
      ${raw(options)}
      <div class="ed-style-tools">
        <button class="btn btn-sm" type="button" data-act="style-all">Use this style on every section</button>
        <button class="btn btn-sm btn-ghost" type="button" data-act="style-clear" ${Object.keys(st).length ? '' : 'disabled'}>Clear this style</button>
      </div>`;
  }

  function startTab() {
    return h`<p class="ed-help">Start from a ready-made set of columns. It replaces your columns; your rules, card details, look and page stay.</p>
      ${raw(Object.entries(L.PRESETS).map(([k, p]) => h`
        <div class="ed-preset">
          <div><b>${PRESET_TEXT[k][0]}</b><span class="muted" style="font-size:12.5px">${PRESET_TEXT[k][1]}</span>
            <div class="lanes-mini">${raw(L.lanes(p).map((c) => h`<span style="border-color:${c.color}">${c.title}</span>`).join(''))}</div></div>
          <button class="btn" type="button" data-preset="${k}">Use</button>
        </div>`).join(''))}
      <p class="ed-help">To keep or share your board, use Export board in My board.</p>`;
  }

  // ---------- page: sections, templates ----------

  function sectionsTab() {
    const list = sorted();
    const count = (type) => draft.page.blocks.filter((b) => b.type === type).length;
    return h`
      <p class="ed-help">Drag a section by its bar to move it, and by its corner to resize it. Click one to change its settings.</p>
      <div class="ed-label">On your page</div>
      ${raw(list.length ? list.map((b, i) => h`
        <div class="ed-row" data-b="${b.id}">
          <button class="ed-link" type="button" data-select="${b.id}">${b.title || L.SECTIONS[b.type].name}</button>
          <span class="ed-tools">${raw(arrows(i, list.length, 'blk'))}<button class="btn btn-ghost" type="button" data-act="blk-del" aria-label="Remove ${b.title || L.SECTIONS[b.type].name}">✕</button></span>
        </div>`).join('') : '<p class="ed-help">Nothing yet.</p>')}
      <div class="ed-label">Add a section</div>
      <div class="ed-library">${raw(Object.entries(L.SECTIONS).map(([type, S]) => h`
        <button class="ed-add" type="button" data-add="${type}" ${S.max && count(type) >= S.max ? 'disabled title="Already on your page"' : ''}><b>+ ${S.name}</b><span>${S.about}</span></button>`).join(''))}</div>`;
  }

  function miniPage(blocks) {
    const rows = Math.max(1, ...blocks.map((b) => b.y + b.h));
    return h`<div class="mini-page" style="grid-template-rows: repeat(${rows}, 4px)">${raw(blocks.map((b) => h`<span class="mini-${b.type}" style="grid-column:${b.x + 1} / span ${b.w}; grid-row:${b.y + 1} / span ${b.h}" title="${L.SECTIONS[b.type].name}"></span>`).join(''))}</div>`;
  }
  function templatesTab() {
    return h`<p class="ed-help">Start your page from a template. Your columns, rules, notes and links stay.</p>
      ${raw(Object.entries(L.PAGE_TEMPLATES).map(([k, t]) => h`
        <div class="ed-preset">
          ${raw(miniPage(t.blocks))}
          <div><b>${TEMPLATE_TEXT[k][0]}</b><span class="muted" style="font-size:12.5px">${TEMPLATE_TEXT[k][1]}</span></div>
          <button class="btn" type="button" data-template="${k}">Use</button>
        </div>`).join(''))}`;
  }

  // ---------- one section's settings ----------

  function sectionSettings(b) {
    const s = b.settings || {};
    switch (b.type) {
      case 'board': return tabs(BOARD_TABS, boardTab, 'data-btab') + { tracks: tracksTab, columns: columnsTab, rules: rulesTab, cards: cardsTab, start: startTab }[boardTab]();
      case 'urgent': return h`
        <div class="ed-row" data-urgent>
          <input type="color" value="${draft.urgent.color}" data-u="color" aria-label="Color of the urgent row">
          <input type="text" value="${draft.urgent.title}" maxlength="40" data-u="title" aria-label="Name of the urgent row">
        </div>
        <p class="ed-help">Work items with severity 4–5, and work called back after approval, always show here. Remove this section only if you don't need them on your page.</p>`;
      case 'notifications': return h`<label class="ed-check"><input type="checkbox" data-set="unreadOnly" ${s.unreadOnly ? 'checked' : ''}> Only unread</label>`;
      case 'mentions': return h`<label class="ed-check"><input type="checkbox" data-set="pendingOnly" ${s.pendingOnly !== false ? 'checked' : ''}> Only ones still waiting for you</label>`;
      case 'reviewList': return h`<div class="ed-field"><label for="edCol">Column</label><select id="edCol" data-set="column">${raw(L.lanes(clean()).map((c) => option(c.id, c.title, c.id === s.column)).join('') + option('urgent', clean().urgent.title, s.column === 'urgent'))}</select></div>`;
      case 'dueSoon': return h`<div class="ed-field"><label for="edDays">Show work due in the next</label><input id="edDays" type="number" min="1" max="90" value="${s.days ?? 14}" data-set="days" style="width:70px"> days</div><p class="ed-help">Overdue work always shows.</p>`;
      case 'heading': return h`
        <div class="ed-label">Heading</div>
        <div class="ed-field"><input type="text" value="${s.text}" maxlength="80" data-set="text" aria-label="Heading text" style="flex:1"></div>
        <div class="ed-label">Line under it</div>
        <div class="ed-field"><input type="text" value="${s.sub}" maxlength="160" data-set="sub" placeholder="Optional" aria-label="Line under the heading" style="flex:1"></div>
        <div class="ed-label">Size</div>${raw(choice('hsize', s.size, [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['xl', 'Extra large']]))}`;
      case 'text': return h`<textarea class="ed-notes" data-set="text" maxlength="2000" aria-label="Text">${s.text || ''}</textarea><p class="ed-help">Plain text; line breaks stay. Give the section a name above to show a title.</p>`;
      case 'spacer': return h`<label class="ed-check"><input type="checkbox" data-set="line" ${s.line ? 'checked' : ''}> Show a dividing line</label>`;
      case 'notes': return h`<textarea class="ed-notes" data-set="text" maxlength="5000" aria-label="Note text">${s.text || ''}</textarea><p class="ed-help">You can also type straight into the note on your page when you're not editing.</p>`;
      case 'links': {
        const items = s.items || [];
        return h`${raw(items.map((l, i) => h`
          <div class="ed-row" data-link="${i}">
            <input type="text" value="${l.title}" maxlength="60" data-lk="title" placeholder="Name" aria-label="Link name">
            <input type="text" value="${l.url}" maxlength="500" data-lk="url" placeholder="https://…" aria-label="Link address">
            <span class="ed-tools"><button class="btn btn-ghost" type="button" data-act="link-del" aria-label="Remove link">✕</button></span>
            ${raw(l.url && !/^https?:\/\/\S+$/i.test(l.url.trim()) ? '<div class="ed-sub warn">Links must start with https:// or http://</div>' : '')}
          </div>`).join(''))}
          <button class="btn" type="button" data-act="link-add" ${items.length >= 30 ? 'disabled' : ''}>+ Add link</button>`;
      }
      default: return '<p class="ed-help">Nothing to set up. It fills itself from GitLab.</p>';
    }
  }

  function sectionView() {
    const b = blockOf(selected);
    const S = L.SECTIONS[b.type];
    return h`
      <button class="btn btn-sm btn-ghost ed-back" type="button" data-ed="back">← All sections</button>
      <div class="ed-field"><input type="text" value="${b.title || ''}" maxlength="40" data-sec="title" placeholder="${S.name}" aria-label="Section name" style="flex:1"></div>
      <p class="ed-help">${S.about}</p>
      ${raw(tabs([['content', 'Content'], ['style', 'Style']], sectionTab, 'data-stab'))}
      ${raw(sectionTab === 'style' ? styleTab(b) : sectionSettings(b))}
      <button class="btn ed-remove" type="button" data-act="blk-del" data-b="${b.id}">Remove this section</button>`;
  }

  function renderBody() {
    const body = panel.querySelector('.ed-body');
    const top = body.scrollTop;
    if (selected && !blockOf(selected)) selected = null;
    panel.querySelector('.ed-tabbar').innerHTML = selected ? '' : tabs(PAGE_TABS, pageTab, 'data-ptab');
    body.innerHTML = selected ? sectionView() : { sections: sectionsTab, templates: templatesTab, look: lookTab }[pageTab]();
    body.scrollTop = top;
  }
  function select(id) {
    if (id !== selected) sectionTab = 'content';
    selected = id;
    boardTab = 'columns';
    renderBody();
    panel.querySelector('.ed-body').scrollTop = 0;
    boardPage.setEditing(handlers);
    if (id) boardPage.focus(id);
  }
  async function remove(id) {
    const b = blockOf(id);
    if (!b) return;
    if (b.type === 'board' && !(await sure('Remove the board?', "Your columns stay saved, but cards won't show on your page.", 'Remove', 'danger'))) return;
    if (b.type === 'urgent' && !(await sure('Remove the urgent row?', "Urgent work won't show anywhere on your page.", 'Remove', 'danger'))) return;
    draft.page.blocks = draft.page.blocks.filter((x) => x.id !== id);
    if (selected === id) selected = null;
    renderBody();
    preview();
  }
  const handlers = {
    get selected() { return selected; },
    onSelect: select,
    onRemove: remove,
    onMove(blocks) {
      // Keep the settings typed so far; the page only moves and resizes.
      const pos = Object.fromEntries(blocks.map((b) => [b.id, b]));
      for (const b of draft.page.blocks) if (pos[b.id]) Object.assign(b, { x: pos[b.id].x, y: pos[b.id].y, w: pos[b.id].w, h: pos[b.id].h });
      preview();
    },
  };

  function render() {
    panel.innerHTML = h`
      <div class="ed-head"><h2>Edit board</h2><button class="btn btn-ghost dr-close" type="button" data-ed="close" title="Close (Esc)">${raw(ICONS.close)}</button></div>
      <p class="ed-note">Changes show on your page as you make them. Save keeps them.</p>
      <div class="ed-tabbar"></div>
      <div class="ed-body"></div>
      <div class="ed-foot">
        <button class="btn btn-ghost" type="button" data-ed="reset">Reset to default</button><span class="spacer"></span>
        <button class="btn" type="button" data-ed="close">Cancel</button><button class="btn btn-primary" type="button" data-ed="save">Save</button>
      </div>`;
    renderBody();
  }

  // ---------- open, close, save ----------

  function open() {
    saved = sprintBoard.layout();
    draft = clone(saved);
    ui.editing = true;
    selected = null;
    pageTab = 'sections';
    panel.hidden = false;
    render();
    panel.querySelector('.ed-body').scrollTop = 0;
    boardPage.setEditing(handlers);
    panel.querySelector('.tab.active').focus();
  }
  function leave() {
    ui.editing = false;
    panel.hidden = true;
    selected = null;
    boardPage.setEditing(null);
  }
  // Closing with unsaved changes asks whether to save them, throw them away, or keep editing.
  async function close() {
    if (dirty()) {
      const choice = await ask({
        title: 'Save your changes?',
        text: "You changed your board but haven't saved it. Changes you don't save are lost.",
        actions: [{ key: 'keep', label: 'Keep editing' }, { key: 'discard', label: "Don't save", kind: 'danger' }, { key: 'save', label: 'Save', kind: 'primary' }],
      });
      if (choice === 'save') return save(panel.querySelector('[data-ed=save]'));
      if (choice !== 'discard') return;
    }
    leave();
    sprintBoard.preview(saved);
  }
  async function save(button) {
    button.disabled = true;
    try {
      await sprintBoard.save(clean());
      saved = sprintBoard.layout();
      leave();
      toast('Saved to your board');
    } catch (e) {
      toast(`Couldn't save: ${e.message}`, true);
    } finally {
      button.disabled = false;
    }
  }

  // ---------- changes ----------

  // Typing updates the preview without redrawing the panel, so the cursor stays put.
  panel.addEventListener('input', (e) => {
    const t = e.target;
    const row = t.closest('[data-i]');
    const rule = t.closest('[data-r]');
    const when = t.closest('[data-w]');
    const lab = t.closest('[data-lab]');
    if (row && (t.dataset.k === 'title' || t.dataset.k === 'color')) draft.columns[row.dataset.i][t.dataset.k] = t.value;
    else if (when && t.dataset.wk === 'value' && t.type === 'text') {
      draft.columns[row.dataset.i].when[when.dataset.w].value = t.value;
      row.querySelector('[data-count]').textContent = columnCount(draft.columns[row.dataset.i].id);
    } else if (lab && t.type === 'text') draft.sources.labels[lab.dataset.lab][t.dataset.lf] = t.value;
    else if (t.dataset.u) draft.urgent[t.dataset.u] = t.value;
    else if (rule && (t.dataset.rk === 'value' || t.dataset.rk === 'color') && t.tagName !== 'SELECT') {
      draft.rules[rule.dataset.r][t.dataset.rk] = t.value;
      rule.querySelector('[data-count]').textContent = matchCount(draft.rules[rule.dataset.r]);
    } else if (t.dataset.look) draft.look[t.dataset.look] = t.value;
    else if (t.dataset.stc) {
      const b = blockOf(selected);
      b.style = { ...b.style, [t.dataset.stc]: t.value };
      t.nextElementSibling.textContent = 'Own color';
    }
    else if (t.dataset.sec === 'title') blockOf(selected).title = t.value;
    else if (t.dataset.set === 'text' || t.dataset.set === 'sub' || t.dataset.set === 'days') blockOf(selected).settings[t.dataset.set] = t.dataset.set === 'days' ? Number(t.value) : t.value;
    else if (t.dataset.lk) {
      const row = t.closest('[data-link]');
      blockOf(selected).settings.items[row.dataset.link][t.dataset.lk] = t.value;
      if (t.dataset.lk === 'url') {
        row.querySelector('.ed-sub.warn')?.remove();
        if (t.value.trim() && !/^https?:\/\/\S+$/i.test(t.value.trim())) row.insertAdjacentHTML('beforeend', '<div class="ed-sub warn">Links must start with https:// or http://</div>');
      }
    }
    else return;
    preview();
  });

  panel.addEventListener('change', (e) => {
    const t = e.target;
    const row = t.closest('[data-i]');
    const rule = t.closest('[data-r]');
    const when = t.closest('[data-w]');
    const lab = t.closest('[data-lab]');
    if (row && t.dataset.st) {
      const c = draft.columns[row.dataset.i];
      c.statuses = L.STATUSES.filter((st) => (st === t.dataset.st ? t.checked : c.statuses.includes(st)));
    } else if (when && t.tagName === 'SELECT') setCondition(draft.columns[row.dataset.i].when[when.dataset.w], t.dataset.wk, t.value);
    else if (rule && t.tagName === 'SELECT') {
      if (t.dataset.rk === 'action') draft.rules[rule.dataset.r].action = t.value;
      else setCondition(draft.rules[rule.dataset.r], t.dataset.rk, t.value);
    } else if (t.dataset.src) draft.sources[t.dataset.src] = t.checked;
    else if (lab && t.tagName === 'SELECT') draft.sources.labels[lab.dataset.lab][t.dataset.lf] = t.value;
    else if (t.dataset.part) draft.card[t.dataset.part] = t.checked;
    else if (t.dataset.set && t.type === 'checkbox') blockOf(selected).settings[t.dataset.set] = t.checked;
    else if (t.dataset.set === 'column') blockOf(selected).settings.column = t.value;
    else if (t.name?.startsWith('look-')) draft.look[t.name.slice(5)] = t.value;
    else if (t.dataset.lookFlag) draft.look[t.dataset.lookFlag] = t.checked;
    else if (t.name === 'hsize') blockOf(selected).settings.size = t.value;
    else if (t.name?.startsWith('st-')) {
      const b = blockOf(selected);
      b.style = { ...b.style };
      if (t.value) b.style[t.name.slice(3)] = t.value; else delete b.style[t.name.slice(3)];
    } else if (t.dataset.stc || t.dataset.look === 'backgroundColor') { /* colors already applied while picking; redraw the labels */ }
    else return;
    renderBody();
    preview();
  });

  panel.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.stab) {
      sectionTab = t.dataset.stab;
      renderBody();
      panel.querySelector(`[data-stab="${sectionTab}"]`)?.focus();
      return;
    }
    if (t.dataset.design) {
      draft.look = { ...L.sanitize(null).look, name: draft.look.name, ...L.DESIGNS[t.dataset.design].look };
      toast(`${DESIGN_TEXT[t.dataset.design][0]} design applied. Press Save to keep it.`);
      renderBody();
      preview();
      return;
    }
    if (t.dataset.ptab || t.dataset.btab) {
      if (t.dataset.ptab) pageTab = t.dataset.ptab; else boardTab = t.dataset.btab;
      panel.querySelector('.ed-body').scrollTop = 0;
      renderBody();
      panel.querySelector(`[data-${t.dataset.ptab ? 'ptab' : 'btab'}="${t.dataset.ptab || t.dataset.btab}"]`)?.focus();
      return;
    }
    if (t.dataset.select) return select(t.dataset.select);
    if (t.dataset.ed === 'back') return select(null);
    if (t.dataset.add) {
      const S = L.SECTIONS[t.dataset.add];
      const id = newId('b', draft.page.blocks.map((b) => b.id));
      draft.page.blocks.push({ id, type: t.dataset.add, x: 0, y: Math.max(0, ...draft.page.blocks.map((b) => b.y + b.h)), w: S.w, h: S.h, settings: {}, style: {} });
      blockOf(id).settings = clean().page.blocks.find((b) => b.id === id).settings;
      preview();
      return select(id);
    }
    if (t.dataset.template) {
      // Notes and links keep their text when a template has the same kind of section.
      const keep = Object.fromEntries(draft.page.blocks.filter((b) => b.type === 'notes' || b.type === 'links').map((b) => [b.type, b.settings]));
      draft.page = { blocks: clone(L.PAGE_TEMPLATES[t.dataset.template].blocks).map((b) => (keep[b.type] ? { ...b, settings: keep[b.type] } : b)) };
      toast(`${TEMPLATE_TEXT[t.dataset.template][0]} template applied. Press Save to keep it.`);
      selected = null;
      renderBody();
      preview();
      return;
    }
    if (t.dataset.ed === 'close') return close();
    if (t.dataset.ed === 'save') return save(t);
    if (t.dataset.ed === 'reset') {
      sure('Go back to the default board?', 'Your columns, tracking, rules, look and page go back to how they started. Nothing is saved until you press Save.', 'Reset', 'danger').then((yes) => {
        if (!yes) return;
        draft = clone(L.sanitize(null)); selected = null; render(); preview(); boardPage.setEditing(handlers);
      });
      return;
    }
    if (t.dataset.preset) {
      const p = clone(L.PRESETS[t.dataset.preset]);
      draft.columns = p.columns;
      Object.assign(draft.sources, p.sources);
      toast(`${PRESET_TEXT[t.dataset.preset][0]} columns applied. Press Save to keep them.`);
    }
    const i = Number(t.closest('[data-i]')?.dataset.i);
    const r = Number(t.closest('[data-r]')?.dataset.r);
    switch (t.dataset.act) {
      case 'col-up': swap(draft.columns, i, -1); break;
      case 'col-down': swap(draft.columns, i, 1); break;
      case 'col-del': draft.columns.splice(i, 1); break;
      case 'col-add': draft.columns.push({ id: newId('x', draft.columns.map((c) => c.id)), title: 'New column', color: '#94a3b8', statuses: [], when: [newCondition()] }); break;
      case 'when-add': draft.columns[i].when.push(newCondition()); break;
      case 'when-del': draft.columns[i].when.splice(Number(t.closest('[data-w]').dataset.w), 1); break;
      case 'lab-add': draft.sources.labels.push({ label: '', scope: 'anywhere', path: '', kind: 'both' }); break;
      case 'lab-del': draft.sources.labels.splice(Number(t.closest('[data-lab]').dataset.lab), 1); break;
      case 'blk-up': case 'blk-down': {
        // Swap places with the section before or after it in page order.
        const list = sorted();
        const at = list.findIndex((b) => b.id === t.closest('[data-b]').dataset.b);
        const other = list[at + (t.dataset.act === 'blk-up' ? -1 : 1)];
        if (!other) return;
        const a = list[at];
        [a.x, a.y, other.x, other.y] = [other.x, other.y, a.x, a.y];
        a.x = Math.min(a.x, L.COLS - a.w);
        other.x = Math.min(other.x, L.COLS - other.w);
        if (a.y === other.y) [a.x, other.x] = t.dataset.act === 'blk-up' ? [Math.min(a.x, other.x), Math.max(a.x, other.x)] : [Math.max(a.x, other.x), Math.min(a.x, other.x)];
        draft.page.blocks = L.compact(draft.page.blocks, a.id);
        draft.page.blocks = L.compact(draft.page.blocks);
        break;
      }
      case 'blk-del': return remove(t.closest('[data-b]').dataset.b);
      case 'link-add': blockOf(selected).settings.items = [...(blockOf(selected).settings.items || []), { title: '', url: '' }]; break;
      case 'link-del': blockOf(selected).settings.items.splice(Number(t.closest('[data-link]').dataset.link), 1); break;
      case 'rule-up': swap(draft.rules, r, -1); break;
      case 'rule-down': swap(draft.rules, r, 1); break;
      case 'rule-del': draft.rules.splice(r, 1); break;
      case 'rule-add': draft.rules.push({ field: 'label', op: 'is', value: '', action: 'highlight', color: '#f5b454' }); break;
      case 'accent-reset': draft.look.accent = L.DEFAULT_ACCENT; break;
      case 'bg-reset': draft.look.backgroundColor = null; break;
      case 'stc-reset': { const b = blockOf(selected); b.style = { ...b.style }; delete b.style[t.dataset.key]; break; }
      case 'stc-none': blockOf(selected).style = { ...blockOf(selected).style, background: 'none' }; break;
      case 'style-clear': blockOf(selected).style = {}; break;
      case 'style-all': {
        const st = blockOf(selected).style || {};
        for (const b of draft.page.blocks) b.style = clone(st);
        toast('This style is on every section now. Press Save to keep it.');
        break;
      }
      default: if (!t.dataset.preset) return;
    }
    renderBody();
    preview();
    const last = (sel) => [...panel.querySelectorAll(sel)].pop()?.querySelector('input[type=text]');
    if (t.dataset.act === 'col-add') last('[data-i]')?.focus();
    if (t.dataset.act === 'when-add') [...panel.querySelectorAll(`[data-i="${i}"] [data-w]`)].pop()?.querySelector('input[type=text]')?.focus();
    if (t.dataset.act === 'lab-add') last('[data-lab]')?.focus();
    if (t.dataset.act === 'rule-add') last('[data-r]')?.focus();
    if (t.dataset.act === 'link-add') last('[data-link]')?.focus();
  });

  panel.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // Without preventDefault the same key press would close the popup close() opens.
    e.preventDefault();
    e.stopPropagation();
    close();
  });

  window.boardEditor = { open };
})();
