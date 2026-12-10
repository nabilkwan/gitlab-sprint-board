'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../shared/layout.ts');

const card = (over = {}) => ({ auto: 'notStarted', column: 'notStarted', manual: false, labels: [], issues: [], mrs: [], title: 'Fix login', severityLevel: null, priority: null, roles: {}, ...over });
const types = (layout) => { const out = []; L.walk(layout.page.content, (n) => out.push(n.type)); return out; };
// A page with just a board holding these columns.
const withColumns = (columns, board = {}) => L.sanitize({ page: { root: { props: {} }, content: [{ type: 'Board', props: { id: 'board', ...board, columns: columns.map((c) => ({ type: 'Column', props: c })) } }] } });

test('the default page is the board as it always looked: top bar, filters, five columns, urgent row', () => {
  const d = L.defaultLayout();
  assert.deepEqual(L.columnsOf(d).map((c) => [c.id, c.statuses]), [['notStarted', ['notStarted']], ['inProgress', ['inProgress']], ['created', ['created']], ['review', ['review']], ['approved', ['approved']]]);
  for (const t of ['Header', 'Brand', 'Stats', 'MenuButton', 'SyncButton', 'FilterBar', 'Search', 'Board', 'Urgent']) assert.ok(types(d).includes(t), t);
  assert.equal(L.nameOf(d), 'Sprint Board');
  assert.deepEqual(L.urgentOf(d), { title: 'Urgent', color: L.DEFAULT_COLORS.urgent });
  assert.deepEqual(L.sourcesOf(d), { assigned: true, createdIssues: true, assignedMRs: true, wroteMRs: true, reviewing: false, labels: [] });
  assert.equal(d.page.root.props.theme, 'dark');
  assert.equal(L.place(card({ auto: 'review' }), d).column, 'review');
  assert.equal(L.place(card({ auto: 'urgent' }), d).column, 'urgent');
  assert.deepEqual(L.sanitize(d), d);
  assert.deepEqual(L.sanitize(null).page.content.length, d.page.content.length);
});

test('unknown parts, props and values are dropped instead of saved', () => {
  const s = L.sanitize({ evil: 1, page: { root: { props: { theme: 'neon', accent: 'javascript:1', font: 'url(x)', evil: 1 } }, content: [
    { type: 'Script', props: { id: 'x1', src: 'evil' } },
    { type: 'Heading', props: { id: 'h1', text: '<b>Hi</b>', size: 'huge', onclick: 'alert(1)', style: { background: 'red', text: '#ABCDEF', width: 'half', evil: 'x' } } },
    { type: 'Heading', props: { id: 'h1', text: 'duplicate id' } },
    { type: 'Heading', props: { id: '../bad', text: 'bad id' } },
    { type: 'Links', props: { id: 'l1', items: [{ title: 'Docs', url: 'https://example.com/docs' }, { url: 'javascript:alert(1)' }, { url: 'data:text/html,x' }] } },
    { type: 'Board', props: { id: 'b1', sources: { reviewing: true, assigned: 'yes', labels: [{ label: 'Type::Bug', scope: 'project', path: 'shop/api', kind: 'issues' }, { label: 'x', scope: 'group', path: '../etc' }] }, rules: [{ field: 'label', op: 'is', value: 'P1', action: 'move' }, { field: 'status', op: 'is', value: 'approved', action: 'hide' }], columns: [
      { type: 'Column', props: { id: 'review', title: '  ', color: 'red; background:url(x)', statuses: ['review', 'evil'], when: [{ field: 'eval', op: 'is', value: 'x' }, { field: 'label', op: 'is', value: 'Bug' }] } },
      { type: 'Heading', props: { id: 'h9', text: 'not a column' } },
    ] } },
  ] } });
  const nodes = s.page.content;
  assert.deepEqual(s.page.root.props, L.defaultLayout().page.root.props);
  assert.deepEqual(nodes.map((n) => n.type), ['Header', 'Heading', 'Links', 'Board']);
  assert.deepEqual(nodes[1].props, { id: 'h1', style: { text: '#abcdef', width: 'half' }, text: '<b>Hi</b>', sub: '', size: 'large' });
  assert.deepEqual(nodes[2].props.items, [{ title: 'Docs', url: 'https://example.com/docs' }]);
  const col = L.columnsOf(s)[0];
  assert.deepEqual([col.title, col.color, col.statuses, col.when], ['New column', L.DEFAULT_COLORS.review, ['review'], [{ field: 'label', op: 'is', value: 'Bug' }]]);
  assert.equal(L.columnsOf(s).length, 1);
  assert.deepEqual(L.sourcesOf(s), { assigned: true, createdIssues: true, assignedMRs: true, wroteMRs: true, reviewing: true, labels: [{ label: 'Type::Bug', scope: 'project', path: 'shop/api', kind: 'issues' }] });
  assert.deepEqual(L.boardOf(s).rules, [{ field: 'status', op: 'is', value: 'approved', action: 'hide' }]);
  assert.equal(s.evil, undefined);
});

test('a page always keeps a My board button, so the editor can be reached', () => {
  const s = L.sanitize({ page: { root: { props: {} }, content: [{ type: 'Heading', props: { id: 'h1', text: 'Only a heading' } }] } });
  assert.deepEqual(types(s), ['Header', 'MenuButton', 'Heading']);
  const kept = L.sanitize({ page: { root: { props: {} }, content: [{ type: 'Header', props: { id: 'top', items: [{ type: 'Brand', props: { id: 'br' } }] } }] } });
  assert.deepEqual(types(kept), ['Header', 'Brand', 'MenuButton']);
});

test('limits: one board and one urgent row, columns only inside the board, no endless nesting', () => {
  const many = L.sanitize({ page: { root: { props: {} }, content: [
    { type: 'Board', props: { id: 'b1' } }, { type: 'Board', props: { id: 'b2' } }, { type: 'Urgent', props: { id: 'u1' } }, { type: 'Urgent', props: { id: 'u2' } },
    { type: 'Column', props: { id: 'loose' } },
  ] } });
  assert.deepEqual(types(many), ['Header', 'MenuButton', 'Board', 'Urgent']);
  let deep = { type: 'Spacer', props: { id: 'leaf' } };
  for (let i = 0; i < 20; i++) deep = { type: 'Group', props: { id: `g${i}`, items: [deep] } };
  assert.ok(types(L.sanitize({ page: { root: { props: {} }, content: [deep] } })).filter((t) => t === 'Group').length <= 11);
  const lots = Array.from({ length: 400 }, (_, i) => ({ type: 'Spacer', props: { id: `s${i}` } }));
  assert.ok(types(L.sanitize({ page: { root: { props: {} }, content: [{ type: 'Group', props: { id: 'g', items: lots } }] } })).length <= 70);
});

test('a column shows its statuses, and columns with conditions are checked first', () => {
  const s = withColumns([
    { id: 'notStarted', title: 'To do', statuses: ['notStarted'] },
    { id: 'doing', title: 'Doing', statuses: ['inProgress', 'created', 'review'] },
    { id: 'bugs', title: 'Bugs', statuses: [], when: [{ field: 'label', op: 'is', value: 'type::bug' }] },
  ]);
  assert.equal(L.place(card({ auto: 'review' }), s).column, 'doing');
  assert.equal(L.place(card({ auto: 'review', labels: ['Type::Bug'] }), s).column, 'bugs');
  assert.equal(L.place(card({ auto: 'approved' }), s).column, 'tray');
  assert.equal(L.place(card({ auto: 'urgent', labels: ['Type::Bug'] }), s).column, 'urgent');
});

test('conditions about you, pipelines and status, and highlight or hide rules', () => {
  const you = (value) => ({ field: 'you', op: 'is', value });
  const s = withColumns([
    { id: 'needs', title: 'Needs my review', statuses: ['created', 'review'], when: [you('reviewing'), you('notApproved')] },
    { id: 'done', title: 'I approved', statuses: [], when: [you('approved')] },
    { id: 'broken', title: 'Broken', statuses: [], when: [{ field: 'pipeline', op: 'is', value: 'failed' }] },
  ], { rules: [{ field: 'severity', op: 'atLeast', value: '3', action: 'highlight', color: '#00ff00' }, { field: 'title', op: 'contains', value: 'chore', action: 'hide' }] });
  assert.equal(L.place(card({ auto: 'review', roles: { reviewing: true } }), s).column, 'needs');
  assert.equal(L.place(card({ auto: 'review', roles: { reviewing: true, approved: true } }), s).column, 'done');
  assert.equal(L.place(card({ auto: 'created', mrs: [{ state: 'opened', pipeline: { status: 'failed' } }] }), s).column, 'broken');
  assert.equal(L.place(card({ severityLevel: 4 }), s).highlight, '#00ff00');
  assert.equal(L.place(card({ title: 'Chore: bump deps' }), s).hidden, true);
});

test('a manual move wins, and one to a column that no longer exists is forgotten', () => {
  const s = L.defaultLayout();
  assert.equal(L.place(card({ manual: true, column: 'approved', auto: 'created' }), s).column, 'approved');
  assert.equal(L.place(card({ manual: true, column: 'gone', auto: 'created' }), s).column, 'created');
});

test('a review list follows its column, or falls back when the column is gone', () => {
  const page = (column) => L.sanitize({ page: { root: { props: {} }, content: [
    { type: 'Board', props: { id: 'b', columns: [{ type: 'Column', props: { id: 'todo', statuses: ['notStarted'] } }, { type: 'Column', props: { id: 'review', statuses: ['review'] } }] } },
    { type: 'ReviewList', props: { id: 'r', column } },
  ] } }).page.content.find((x) => x.type === 'ReviewList').props.column;
  assert.equal(page('todo'), 'todo');
  assert.equal(page('urgent'), 'urgent');
  assert.equal(page('gone'), 'review');
});

test('templates, designs and column sets are valid', () => {
  for (const t of Object.keys(L.TEMPLATES)) { const x = L.defaultLayout(t); assert.deepEqual(L.sanitize(x), x, t); assert.equal(L.columnsOf(x).length, 5, t); }
  for (const [k, d] of Object.entries(L.DESIGNS)) {
    const s = L.sanitize({ page: { root: { props: d.look }, content: [] } });
    assert.deepEqual(s.page.root.props, { ...L.defaultLayout().page.root.props, ...d.look }, k);
  }
  for (const [k, set] of Object.entries(L.COLUMN_SETS)) assert.deepEqual(L.columnsOf(withColumns(set.columns().map((c) => c.props))).map((c) => c.id), set.columns().map((c) => c.props.id), k);
  assert.ok(L.COLUMN_SETS.reviewer.columns().some((c) => c.props.when.some((w) => w.value === 'reviewing')));
});
