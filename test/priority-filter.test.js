const test = require('node:test');
const assert = require('node:assert/strict');
const Layout = require('../shared/layout.ts');

const card = (id, priority) => ({ id, auto: 'inProgress', labels: priority ? [priority] : [], priority: priority || null, issues: [], mrs: [] });
const cards = [card('a', 'P2'), card('b', 'P1'), card('c'), card('d', 'P2'), card('e', 'P10')];
const shown = (want) => cards.filter((c) => Layout.hasPriority(c, want)).map((c) => c.id);

test('the priority filter shows the cards with exactly that P label', () => {
  assert.deepEqual(shown('P1'), ['b']);
  assert.deepEqual(shown('P2'), ['a', 'd']);
  assert.deepEqual(shown('P3'), []);
});

test('it can show every card, or only the cards without a P label', () => {
  assert.deepEqual(shown('all'), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(shown('none'), ['c']);
});

test('it offers the P labels on the board, most urgent first, each once', () => {
  assert.deepEqual(Layout.prioritiesIn([card('x', 'P3'), card('y', 'P0'), card('z', 'P3'), card('w')], 'all'), ['P0', 'P3']);
  assert.deepEqual(Layout.prioritiesIn([], 'all'), []);
});

test('the one you picked stays in the list when its last card is gone, so you can see why the board is empty', () => {
  assert.deepEqual(Layout.prioritiesIn([card('x', 'P3')], 'P1'), ['P1', 'P3']);
  assert.deepEqual(Layout.prioritiesIn([card('x', 'P3')], 'none'), ['P3']);
});

test('cards finished a while ago are not on the board, so their labels are not offered', () => {
  assert.deepEqual(Layout.prioritiesIn([{ ...card('x', 'P4'), backlog: true }, card('y', 'P2')], 'all'), ['P2']);
});

test('new boards and every ready-made page have the priority filter next to severity', () => {
  const pages = [Layout.defaultLayout().page.content, ...Object.values(Layout.TEMPLATES).map((t) => t.content())];
  for (const content of pages) {
    let bar = null;
    Layout.walk(content, (n) => { if (n.type === 'FilterBar') bar ||= n.props.items.map((x) => x.type); });
    assert.equal(bar.indexOf('PriorityFilter'), bar.indexOf('SeverityFilter') + 1);
  }
});

test('a saved page keeps the priority filter, and one without it stays as it was', () => {
  const bar = (items) => Layout.sanitize({ page: { root: { props: {} }, content: [{ type: 'FilterBar', props: { id: 'f', items: items.map((type) => ({ type, props: { id: type } })) } }] } }).page.content;
  const types = (content) => { const out = []; Layout.walk(content, (n) => { if (/Filter$/.test(n.type)) out.push(n.type); }); return out; };
  assert.deepEqual(types(bar(['SeverityFilter', 'PriorityFilter'])), ['SeverityFilter', 'PriorityFilter']);
  assert.deepEqual(types(bar(['SeverityFilter'])), ['SeverityFilter']);
});
