const test = require('node:test');
const assert = require('node:assert/strict');
const Layout = require('../shared/layout.ts');

const card = (issues, mrs) => ({ auto: 'inProgress', issues, mrs });
const cards = [
  card([{ state: 'opened' }, { state: 'closed' }], [{ state: 'opened' }, { state: 'merged' }, { state: 'closed' }]),
  card([], [{ state: 'opened' }]),
  card([{ state: 'opened' }], []),
];
const counterIn = (props) => { let n = null; Layout.walkSite(Layout.sanitize({ page: { root: { props: {} }, content: [{ type: 'Counter', props: { id: 'Counter-1', ...props } }] } }), (x) => { if (x.type === 'Counter') n ||= x; }); return n.props; };

test('a counter counts cards, open MRs or open work items', () => {
  assert.equal(Layout.countOf(cards, 'cards'), 3);
  assert.equal(Layout.countOf(cards, 'mrs'), 2);
  assert.equal(Layout.countOf(cards, 'issues'), 2);
  assert.equal(Layout.countOf([], 'mrs'), 0);
});

test('a counter turns amber, then red, at the numbers you set', () => {
  assert.equal(Layout.counterLevel(0, 0, 0), '');
  assert.equal(Layout.counterLevel(50, 0, 0), '');
  assert.equal(Layout.counterLevel(2, 3, 5), '');
  assert.equal(Layout.counterLevel(3, 3, 5), 'warn');
  assert.equal(Layout.counterLevel(5, 3, 5), 'alert');
  // Red alone, or red set lower than amber: red wins.
  assert.equal(Layout.counterLevel(1, 0, 1), 'alert');
  assert.equal(Layout.counterLevel(4, 5, 3), 'alert');
});

test('a saved counter keeps its settings, with defaults and limits', () => {
  const d = counterIn({});
  assert.equal(d.label, 'cards');
  assert.equal(d.what, 'cards');
  assert.equal(d.warnAt, 0);
  assert.equal(d.alertAt, 0);
  assert.equal(d.follow, true);
  assert.deepEqual(d.when, []);
  const p = counterIn({ label: 'severity 4+ open', what: 'issues', warnAt: 2, alertAt: 5000, follow: false, when: [{ field: 'severity', op: 'atLeast', value: '4' }, { field: 'column', op: 'is', value: 'review' }] });
  assert.equal(p.what, 'issues');
  assert.equal(p.warnAt, 2);
  assert.equal(p.alertAt, 999);
  assert.equal(p.follow, false);
  assert.equal(p.when.length, 2);
  assert.equal(counterIn({ what: 'everything' }).what, 'cards');
});

test('the counter is a data part', () => {
  assert.equal(Layout.COMPONENTS.Counter.kind, 'data');
});
