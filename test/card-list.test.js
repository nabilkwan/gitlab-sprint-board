const test = require('node:test');
const assert = require('node:assert/strict');
const Layout = require('../shared/layout.ts');

const at = Date.parse('2026-12-14T02:00:00Z');
const site = () => Layout.sanitize({ page: { root: { props: { timeZone: 'Asia/Kuala_Lumpur' } }, content: Layout.defaultLayout().page.content } });
const card = (id, over = {}) => ({
  id, auto: 'inProgress', labels: [], severityLevel: null, updatedAt: '2026-12-10T00:00:00Z',
  issues: [{ project: 'demo/app', state: 'opened', milestone: null, dueDate: null }], mrs: [], ...over,
});
const dueOn = (id, dueDate, over = {}) => card(id, { issues: [{ project: 'demo/app', state: 'opened', milestone: null, dueDate }], ...over });
const ids = (list) => list.map((c) => c.id);
const is = (field, value, op = Layout.FIELDS[field][0]) => ({ field, op, value });
const listIn = (layout) => { let n = null; Layout.walkSite(layout, (x) => { if (x.type === 'CardList') n ||= x; }); return n; };

test('a card list keeps the cards that match every rule, including the column they are shown in', () => {
  const cards = [card('a', { auto: 'review' }), card('b', { auto: 'review', issues: [{ project: 'demo/api', state: 'opened' }] }), card('c')];
  assert.deepEqual(ids(Layout.pickCards(cards, site(), { when: [is('column', 'review')], sort: 'board', now: at })), ['a', 'b']);
  assert.deepEqual(ids(Layout.pickCards(cards, site(), { when: [is('column', 'review'), is('project', 'demo/api')], sort: 'board', now: at })), ['b']);
  assert.deepEqual(ids(Layout.pickCards(cards, site(), { when: [], sort: 'board', now: at })), ['a', 'b', 'c']);
});

test('a card moved by hand counts as being in the column it was moved to', () => {
  const moved = card('a', { auto: 'inProgress', column: 'approved', manual: true });
  assert.deepEqual(ids(Layout.pickCards([moved], site(), { when: [is('column', 'approved')], sort: 'board', now: at })), ['a']);
});

test('due dates use the board time zone', () => {
  // 13 December is overdue in Kuala Lumpur at 02:00 UTC on the 14th.
  const cards = [dueOn('late', '2026-12-13'), dueOn('today', '2026-12-14')];
  assert.deepEqual(ids(Layout.pickCards(cards, site(), { when: [is('due', 'overdue')], sort: 'board', now: at })), ['late']);
});

test('the list sorts by the board order, due date, last update or severity', () => {
  const cards = [
    dueOn('d20', '2026-12-20', { updatedAt: '2026-12-01T00:00:00Z', severityLevel: 2 }),
    card('none', { updatedAt: '2026-12-12T00:00:00Z', severityLevel: 4 }),
    dueOn('d15', '2026-12-15', { updatedAt: '2026-12-05T00:00:00Z' }),
    dueOn('closed', '2026-12-01', { issues: [{ project: 'demo/app', state: 'closed', dueDate: '2026-12-01' }], updatedAt: '2026-12-03T00:00:00Z' }),
  ];
  const sorted = (sort) => ids(Layout.pickCards(cards, site(), { when: [], sort, now: at }));
  assert.deepEqual(sorted('board'), ['d20', 'none', 'd15', 'closed']);
  // A closed work item's due date no longer matters, so it sorts with the ones without a date.
  assert.deepEqual(sorted('due'), ['d15', 'd20', 'none', 'closed']);
  assert.deepEqual(sorted('updated'), ['none', 'd15', 'closed', 'd20']);
  assert.deepEqual(sorted('severity'), ['none', 'd20', 'd15', 'closed']);
});

test('a saved card list keeps its settings, with sensible defaults and limits', () => {
  const page = (props) => listIn(Layout.sanitize({ page: { root: { props: {} }, content: [{ type: 'CardList', props: { id: 'CardList-1', ...props } }] } })).props;
  const d = page({});
  assert.equal(d.look, 'rows');
  assert.equal(d.sort, 'board');
  assert.equal(d.limit, 10);
  assert.equal(d.empty, 'Nothing here.');
  assert.equal(d.follow, true);
  assert.deepEqual(d.when, []);
  assert.deepEqual(d.fields, ['ref', 'title', 'column', 'due']);
  const p = page({ look: 'table', sort: 'due', limit: 500, empty: 'All clear', follow: false, when: [is('column', 'review'), is('due', '7')], fields: ['title', 'severity', 'nope', 'title'] });
  assert.equal(p.look, 'table');
  assert.equal(p.sort, 'due');
  assert.equal(p.limit, 100);
  assert.equal(p.empty, 'All clear');
  assert.equal(p.follow, false);
  assert.deepEqual(p.when, [is('column', 'review'), is('due', '7')]);
  assert.deepEqual(p.fields, ['title', 'severity']);
  assert.deepEqual(page({ fields: [] }).fields, ['title']);
});

test('data parts sit together in the editor', () => {
  const data = Object.keys(Layout.COMPONENTS).filter((t) => Layout.COMPONENTS[t].kind === 'data');
  assert.deepEqual(data.sort(), ['Activity', 'CardList', 'Chart', 'Counter', 'Counters', 'DueSoon', 'DueTimeline', 'Pinned', 'Pipelines', 'ProjectPipelines', 'Releases', 'ReviewList', 'WaitingOn']);
});
