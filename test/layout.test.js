'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../public/layout.js');

const card = (over = {}) => ({ auto: 'notStarted', column: 'notStarted', manual: false, labels: [], issues: [], mrs: [], title: 'Fix login', severityLevel: null, priority: null, roles: {}, ...over });

test('the default layout matches the original board', () => {
  const d = L.sanitize(null);
  assert.deepEqual(d.columns.map((c) => [c.id, c.statuses]), [['notStarted', ['notStarted']], ['inProgress', ['inProgress']], ['created', ['created']], ['review', ['review']], ['approved', ['approved']]]);
  assert.equal(d.columns[0].title, "Haven't started");
  assert.equal(d.urgent.title, 'Urgent');
  assert.deepEqual(d.rules, []);
  assert.deepEqual(d.sources, { assigned: true, createdIssues: true, assignedMRs: true, wroteMRs: true, reviewing: false, labels: [] });
  assert.equal(L.place(card({ auto: 'review' }), d).column, 'review');
  assert.equal(L.place(card({ auto: 'urgent' }), d).column, 'urgent');
});

test('bad or unknown input is dropped instead of saved', () => {
  const s = L.sanitize({
    columns: [
      { id: 'review', title: '  ', color: 'red; background:url(x)', statuses: ['review', 'evil'] },
      { id: 'x1', title: 'A'.repeat(200), color: '#ABCDEF', statuses: [], when: [{ field: 'label', op: 'is', value: 'Bug' }, { field: 'eval', op: 'is', value: 'x' }, { field: 'you', op: 'is', value: 'boss' }] },
      { id: '__proto__', title: 'bad' },
      { id: 'x1', title: 'duplicate' },
    ],
    rules: [{ field: 'label', op: 'is', value: 'P1', action: 'move' }, { field: 'status', op: 'is', value: 'approved', action: 'hide' }],
    sources: { reviewing: true, assigned: 'yes', labels: [{ label: 'Type::Bug', scope: 'project', path: 'shop/api', kind: 'issues' }, { label: '', scope: 'anywhere' }, { label: 'x', scope: 'group', path: '../etc' }] },
    look: { theme: 'neon', accent: 'javascript:1', density: 'roomy' },
    evil: true,
  });
  assert.deepEqual(s.columns.map((c) => c.id), ['review', 'x1']);
  assert.equal(s.columns[0].title, 'Review');
  assert.equal(s.columns[0].color, L.DEFAULT_COLORS.review);
  assert.deepEqual(s.columns[0].statuses, ['review']);
  assert.equal(s.columns[1].title.length, 40);
  assert.deepEqual(s.columns[1].when, [{ field: 'label', op: 'is', value: 'Bug' }]);
  assert.deepEqual(s.rules, [{ field: 'status', op: 'is', value: 'approved', action: 'hide' }]);
  assert.deepEqual(s.sources, { assigned: true, createdIssues: true, assignedMRs: true, wroteMRs: true, reviewing: true, labels: [{ label: 'Type::Bug', scope: 'project', path: 'shop/api', kind: 'issues' }] });
  assert.deepEqual(s.look, { ...L.sanitize(null).look, density: 'roomy' });
  assert.equal(s.evil, undefined);
});

test('a column shows its statuses, and columns with conditions are checked first', () => {
  const s = L.sanitize({ columns: [
    { id: 'notStarted', title: 'To do', statuses: ['notStarted'] },
    { id: 'x1', title: 'Doing', statuses: ['inProgress', 'created', 'review'] },
    { id: 'x2', title: 'Bugs', statuses: [], when: [{ field: 'label', op: 'is', value: 'type::bug' }] },
  ] });
  assert.equal(L.place(card({ auto: 'review' }), s).column, 'x1');
  assert.equal(L.place(card({ auto: 'review', labels: ['Type::Bug'] }), s).column, 'x2');
  assert.equal(L.place(card({ auto: 'approved' }), s).column, 'tray');
  assert.equal(L.place(card({ auto: 'urgent', labels: ['Type::Bug'] }), s).column, 'urgent');
  assert.deepEqual(L.lanes(s).map((c) => c.title), ['To do', 'Doing', 'Bugs']);
});

test('conditions about you, pipelines and status', () => {
  const s = L.sanitize({
    columns: [
      { id: 'x1', title: 'Needs my review', statuses: ['created', 'review'], when: [{ field: 'you', op: 'is', value: 'reviewing' }, { field: 'you', op: 'is', value: 'notApproved' }] },
      { id: 'x2', title: 'I approved', statuses: [], when: [{ field: 'you', op: 'is', value: 'approved' }] },
      { id: 'x3', title: 'Broken', statuses: [], when: [{ field: 'pipeline', op: 'is', value: 'failed' }] },
    ],
    rules: [{ field: 'severity', op: 'atLeast', value: '3', action: 'highlight', color: '#00ff00' }, { field: 'title', op: 'contains', value: 'chore', action: 'hide' }],
  });
  const reviewing = { reviewing: true };
  assert.equal(L.place(card({ auto: 'review', roles: reviewing }), s).column, 'x1');
  assert.equal(L.place(card({ auto: 'review', roles: { reviewing: true, approved: true } }), s).column, 'x2');
  assert.equal(L.place(card({ auto: 'created', mrs: [{ state: 'opened', pipeline: { status: 'failed' } }] }), s).column, 'x3');
  assert.equal(L.place(card({ severityLevel: 4 }), s).highlight, '#00ff00');
  assert.equal(L.place(card({ title: 'Chore: bump deps' }), s).hidden, true);
});

test('a manual move wins, and one to a column that no longer exists is forgotten', () => {
  const s = L.sanitize(null);
  assert.equal(L.place(card({ manual: true, column: 'approved', auto: 'created' }), s).column, 'approved');
  assert.equal(L.place(card({ manual: true, column: 'x9', auto: 'created' }), s).column, 'created');
});

test('presets are valid layouts', () => {
  for (const [name, p] of Object.entries(L.PRESETS)) assert.deepEqual(L.sanitize({ columns: p.columns }).columns, p.columns, name);
  assert.deepEqual(L.PRESETS.simple.columns.map((c) => c.title), ['To do', 'Doing', 'Done']);
  assert.ok(L.PRESETS.reviewer.columns.some((c) => c.when.some((w) => w.value === 'reviewing')));
});

test('the default page is the board with the urgent row under it', () => {
  const { page } = L.sanitize(null);
  assert.deepEqual(page.blocks.map((b) => [b.type, b.x, b.y, b.w]), [['board', 0, 0, 12], ['urgent', 0, 13, 12]]);
});

test('sections are checked: known types, inside the grid, no overlaps, safe settings', () => {
  const { page } = L.sanitize({ page: { blocks: [
    { id: 'b1', type: 'board', x: 0, y: 0, w: 12, h: 10 },
    { id: 'b2', type: 'board', x: 0, y: 10, w: 12, h: 10 },
    { id: 'b3', type: 'notes', x: 10, y: 3, w: 5, h: 1, settings: { text: 'x'.repeat(9000) } },
    { id: 'b4', type: 'links', x: 0, y: 0, w: 4, h: 4, settings: { items: [{ title: 'Docs', url: 'https://example.com/docs' }, { title: 'Bad', url: 'javascript:alert(1)' }, { url: 'http://a.example' }] } },
    { id: 'b5', type: 'script', x: 0, y: 0, w: 4, h: 4 },
    { id: 'b6', type: 'reviewList', x: 0, y: 0, w: 4, h: 4, settings: { column: 'nowhere' } },
    { id: 'bad id', type: 'notes', x: 0, y: 0, w: 4, h: 4 },
  ] } });
  assert.deepEqual(page.blocks.map((b) => b.id).sort(), ['b1', 'b3', 'b4', 'b6']);
  const notes = page.blocks.find((b) => b.id === 'b3');
  assert.deepEqual([notes.x, notes.w, notes.h], [7, 5, 3]);
  assert.equal(notes.settings.text.length, 5000);
  assert.deepEqual(page.blocks.find((b) => b.id === 'b4').settings.items, [{ title: 'Docs', url: 'https://example.com/docs' }, { title: 'a.example', url: 'http://a.example' }]);
  assert.equal(page.blocks.find((b) => b.id === 'b6').settings.column, 'review');
  for (const a of page.blocks) for (const b of page.blocks) if (a !== b) assert.ok(!L.overlaps(a, b), `${a.id} overlaps ${b.id}`);
});

test('moving a section pushes the others out of the way, then everything settles up', () => {
  const blocks = [{ id: 'a', x: 0, y: 0, w: 6, h: 4 }, { id: 'b', x: 0, y: 4, w: 6, h: 4 }, { id: 'c', x: 6, y: 0, w: 6, h: 2 }];
  const dragged = L.compact(blocks.map((b) => (b.id === 'a' ? { ...b, y: 5 } : b)), 'a');
  assert.deepEqual(dragged.map((b) => [b.id, b.y]), [['b', 0], ['c', 0], ['a', 5]]);
  assert.deepEqual(L.compact(dragged).map((b) => [b.id, b.y]), [['b', 0], ['c', 0], ['a', 4]]);
});

test('page templates are valid and an empty page stays empty', () => {
  for (const [name, t] of Object.entries(L.PAGE_TEMPLATES)) assert.deepEqual(L.sanitize({ page: t }).page, t, name);
  assert.deepEqual(L.sanitize({ page: { blocks: [] } }).page.blocks, []);
});

test('a neighbour sharing an edge follows it when a section is resized', () => {
  const page = [{ id: 'a', type: 'board', x: 0, y: 0, w: 9, h: 10 }, { id: 'b', type: 'notes', x: 9, y: 0, w: 3, h: 10 }];
  const at = (list, id) => { const b = list.find((x) => x.id === id); return [b.x, b.y, b.w]; };
  const narrower = L.reflow(page, { ...page[0], w: 6 });
  assert.deepEqual(at(narrower, 'b'), [6, 0, 6]);
  const wider = L.reflow(narrower, { ...narrower.find((b) => b.id === 'a'), w: 8 });
  assert.deepEqual(at(wider, 'b'), [8, 0, 4]);
  // too narrow to stay beside it: it goes below instead
  const full = L.reflow(page, { ...page[0], w: 11 });
  assert.deepEqual(at(full, 'b'), [9, 10, 3]);
});

test('a section dropped into a row makes room beside it, and its old neighbour fills the gap', () => {
  const page = [
    { id: 'a', type: 'notes', x: 0, y: 0, w: 6, h: 4 }, { id: 'b', type: 'notes', x: 6, y: 0, w: 6, h: 4 },
    { id: 'c', type: 'links', x: 0, y: 4, w: 12, h: 4 },
  ];
  const moved = L.compact(L.reflow(page, { ...page[0], y: 4, w: 4 }));
  const at = (id) => { const b = moved.find((x) => x.id === id); return [b.x, b.y, b.w]; };
  assert.deepEqual(at('b'), [0, 0, 12]);
  assert.deepEqual(at('a'), [0, 4, 4]);
  assert.deepEqual(at('c'), [4, 4, 8]);
  for (const p of moved) for (const q of moved) if (p !== q) assert.ok(!L.overlaps(p, q));
});

test('checking a layout keeps the gaps the person left, but never overlaps', () => {
  const { page } = L.sanitize({ page: { blocks: [{ id: 'b1', type: 'notes', x: 0, y: 6, w: 4, h: 4 }, { id: 'b2', type: 'links', x: 0, y: 8, w: 4, h: 4 }] } });
  assert.deepEqual(page.blocks.map((b) => [b.id, b.y]), [['b1', 6], ['b2', 10]]);
});

test('the whole page design is checked, and the default looks as it always did', () => {
  assert.deepEqual(L.sanitize(null).look, { theme: 'dark', accent: L.DEFAULT_ACCENT, density: 'normal', font: 'system', textSize: 'normal', corners: 'normal', background: 'plain', backgroundColor: null, width: 'full', gap: 'normal', name: '', stats: true, filters: true });
  const look = L.sanitize({ look: { theme: 'light', font: 'serif', textSize: 'large', corners: 'square', background: 'dots', backgroundColor: '#112233', width: 'narrow', gap: 'loose', name: '  My   review desk  ', stats: false, filters: false, evil: 1 } }).look;
  assert.deepEqual(look, { theme: 'light', accent: L.DEFAULT_ACCENT, density: 'normal', font: 'serif', textSize: 'large', corners: 'square', background: 'dots', backgroundColor: '#112233', width: 'narrow', gap: 'loose', name: 'My review desk', stats: false, filters: false });
  assert.equal(L.sanitize({ look: { font: 'url(x)', background: 'url(evil)', backgroundColor: 'red', name: 'A'.repeat(99) } }).look.name.length, 40);
  assert.equal(L.sanitize({ look: { font: 'url(x)' } }).look.font, 'system');
  for (const [name, p] of Object.entries(L.DESIGNS)) assert.deepEqual(L.sanitize({ look: p.look }).look, { ...L.sanitize(null).look, ...p.look }, name);
});

test('every section can be styled, and only known styles are kept', () => {
  const page = (style) => L.sanitize({ page: { blocks: [{ id: 'b1', type: 'notes', x: 0, y: 0, w: 4, h: 4, style }] } }).page.blocks[0].style;
  assert.deepEqual(page(undefined), {});
  assert.deepEqual(page({ background: '#ABCDEF', text: '#000000', accent: '#ff00ff', border: 'strong', corners: 'round', padding: 'roomy', shadow: 'soft', title: 'hidden', titleSize: 'large', textSize: 'small', align: 'center' }),
    { background: '#abcdef', text: '#000000', accent: '#ff00ff', border: 'strong', corners: 'round', padding: 'roomy', shadow: 'soft', title: 'hidden', titleSize: 'large', textSize: 'small', align: 'center' });
  assert.deepEqual(page({ background: 'none', border: 'none', text: 'expression(1)', corners: 99, shadow: 'glow', evil: 'x' }), { background: 'none', border: 'none' });
});

test('heading, text and spacer sections hold only plain text and known options', () => {
  const blocks = L.sanitize({ page: { blocks: [
    { id: 'b1', type: 'heading', x: 0, y: 0, w: 12, h: 2, settings: { text: '<b>Sprint 42</b>', size: 'xl', sub: 'Goals for the week' } },
    { id: 'b2', type: 'text', x: 0, y: 2, w: 6, h: 3, settings: { text: 'Line one\nLine two'.padEnd(3000, '.') } },
    { id: 'b3', type: 'spacer', x: 6, y: 2, w: 6, h: 1, settings: { line: true } },
    { id: 'b4', type: 'heading', x: 0, y: 6, w: 12, h: 2, settings: { size: 'huge' } },
  ] } }).page.blocks;
  assert.deepEqual(blocks[0].settings, { text: '<b>Sprint 42</b>', size: 'xl', sub: 'Goals for the week' });
  assert.equal(blocks[1].settings.text.length, 2000);
  assert.deepEqual(blocks[2].settings, { line: true });
  assert.deepEqual(blocks[3].settings, { text: 'Heading', size: 'large', sub: '' });
  assert.equal(blocks[2].h, 1);
});
