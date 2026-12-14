const test = require('node:test');
const assert = require('node:assert/strict');
const Layout = require('../shared/layout.ts');

// 10 am on 14 December in Kuala Lumpur.
const ctx = { now: Date.parse('2026-12-14T02:00:00Z'), today: '2026-12-14' };
const card = (over = {}) => ({
  auto: 'inProgress', labels: [], updatedAt: '2026-12-12T00:00:00Z',
  issues: [{ project: 'demo/app', state: 'opened', milestone: 'Sprint 12', dueDate: null }], mrs: [], ...over,
});
const due = (dueDate, state = 'opened') => card({ issues: [{ project: 'demo/app', state, milestone: null, dueDate }] });
const is = (field, value, op = Layout.FIELDS[field][0]) => ({ field, op, value });
const boardIn = (site) => { let b = null; Layout.walkSite(site, (n) => { if (n.type === 'Board') b ||= n; }); return b; };

test('milestone is or contains the name of a work item milestone', () => {
  assert.equal(Layout.matches(card(), is('milestone', 'sprint 12'), ctx), true);
  assert.equal(Layout.matches(card(), is('milestone', '12', 'contains'), ctx), true);
  assert.equal(Layout.matches(card(), is('milestone', 'Sprint 13'), ctx), false);
  assert.equal(Layout.matches(card({ issues: [] }), is('milestone', 'Sprint 12'), ctx), false);
});

test('overdue means an open work item due before today', () => {
  assert.equal(Layout.matches(due('2026-12-13'), is('due', 'overdue'), ctx), true);
  assert.equal(Layout.matches(due('2026-12-14'), is('due', 'overdue'), ctx), false);
  assert.equal(Layout.matches(due('2026-12-01', 'closed'), is('due', 'overdue'), ctx), false);
  assert.equal(Layout.matches(due(null), is('due', 'overdue'), ctx), false);
});

test('due within N days counts from today and includes overdue work', () => {
  assert.equal(Layout.matches(due('2026-12-21'), is('due', '7'), ctx), true);
  assert.equal(Layout.matches(due('2026-12-22'), is('due', '7'), ctx), false);
  assert.equal(Layout.matches(due('2026-12-10'), is('due', '7'), ctx), true);
  assert.equal(Layout.matches(due('2026-12-15'), is('due', '1'), ctx), true);
  assert.equal(Layout.matches(due('2026-12-31'), is('due', '30'), ctx), true);
  // Across a month end.
  assert.equal(Layout.matches(due('2027-01-13'), is('due', '30'), { now: ctx.now, today: '2026-12-14' }), true);
  assert.equal(Layout.matches(due('2027-01-14'), is('due', '30'), { now: ctx.now, today: '2026-12-14' }), false);
});

test('"today" comes from the time zone the board is set to', () => {
  // 17:00 UTC on 13 December is already 14 December in Kuala Lumpur.
  const at = Date.parse('2026-12-13T17:00:00Z');
  assert.equal(Layout.dayIn(at, 'Asia/Kuala_Lumpur'), '2026-12-14');
  assert.equal(Layout.dayIn(at, 'UTC'), '2026-12-13');
  assert.equal(Layout.dayIn(at, ''), '2026-12-13');
  const kl = Layout.sanitize({ page: { root: { props: { timeZone: 'Asia/Kuala_Lumpur' } }, content: [] } });
  assert.equal(Layout.contextFor(kl, at).today, '2026-12-14');
  assert.equal(Layout.contextFor(Layout.defaultLayout(), at).today, '2026-12-13');
});

test('has an MR counts MRs that are not closed', () => {
  const open = card({ mrs: [{ project: 'demo/app', state: 'opened' }] });
  const closed = card({ mrs: [{ project: 'demo/app', state: 'closed' }] });
  assert.equal(Layout.matches(open, is('mr', 'has'), ctx), true);
  assert.equal(Layout.matches(open, is('mr', 'none'), ctx), false);
  assert.equal(Layout.matches(closed, is('mr', 'has'), ctx), false);
  assert.equal(Layout.matches(closed, is('mr', 'none'), ctx), true);
});

test('not updated for N days looks at the last update to the card', () => {
  assert.equal(Layout.matches(card({ updatedAt: '2026-12-07T01:00:00Z' }), is('quiet', '7'), ctx), true);
  assert.equal(Layout.matches(card({ updatedAt: '2026-12-11T00:00:00Z' }), is('quiet', '7'), ctx), false);
  assert.equal(Layout.matches(card({ updatedAt: '' }), is('quiet', '7'), ctx), false);
});

test('in column needs to know where the card is shown', () => {
  assert.equal(Layout.matches(card(), is('column', 'review'), { ...ctx, column: 'review' }), true);
  assert.equal(Layout.matches(card(), is('column', 'review'), { ...ctx, column: 'approved' }), false);
  assert.equal(Layout.matches(card(), is('column', 'review'), ctx), false);
});

test('saved rules keep the new fields, but board columns and rules cannot ask which column a card is in', () => {
  const site = Layout.defaultLayout();
  const board = boardIn(site);
  const first = board.props.columns[0];
  first.props.when = [is('due', '7'), is('milestone', 'Sprint 12'), is('column', 'review'), is('quiet', '5'), is('due', 'soon'), is('mr', 'none')];
  board.props.rules = [{ ...is('column', 'review'), action: 'hide' }, { ...is('due', 'overdue'), action: 'highlight', color: '#ff0000' }];
  const out = boardIn(Layout.sanitize(site));
  assert.deepEqual(out.props.columns[0].props.when, [is('due', '7'), is('milestone', 'Sprint 12'), is('mr', 'none')]);
  assert.deepEqual(out.props.rules, [{ ...is('due', 'overdue'), action: 'highlight', color: '#ff0000' }]);
});

test('each new rule reads as words', () => {
  assert.equal(Layout.describe(is('milestone', 'Sprint 12')), 'milestone is Sprint 12');
  assert.equal(Layout.describe(is('due', 'overdue')), 'overdue');
  assert.equal(Layout.describe(is('due', '7')), 'due within 7 days, or overdue');
  assert.equal(Layout.describe(is('mr', 'has')), 'has an MR');
  assert.equal(Layout.describe(is('mr', 'none')), 'has no MR');
  assert.equal(Layout.describe(is('quiet', '14')), 'not updated for 14 days');
});

test('a board column can use a due date rule, and the board places cards by its time zone', () => {
  const site = Layout.sanitize({ page: { root: { props: { timeZone: 'Asia/Kuala_Lumpur' } }, content: Layout.defaultLayout().page.content } });
  const board = boardIn(site);
  board.props.columns.unshift({ type: 'Column', props: { id: 'late', title: 'Late', color: '#ff0000', statuses: [], when: [is('due', 'overdue')], style: {} } });
  // Due on the 13th: overdue in Kuala Lumpur at 17:00 UTC on the 13th (already the 14th there).
  const at = Date.parse('2026-12-13T17:00:00Z');
  assert.equal(Layout.place(due('2026-12-13'), site, at).column, 'late');
  const utc = Layout.sanitize({ ...site, page: { ...site.page, root: { props: { ...site.page.root.props, timeZone: 'UTC' } } } });
  assert.equal(Layout.place(due('2026-12-13'), utc, at).column, 'inProgress');
});

test('the time zone is kept when it is a real one, and every page has the same', () => {
  const site = Layout.sanitize({ page: { root: { props: { timeZone: 'Asia/Kuala_Lumpur' } }, content: [] }, pages: [{ id: 'p2', name: 'Two', page: { root: { props: { timeZone: 'Europe/Paris' } }, content: [] } }] });
  assert.equal(site.page.root.props.timeZone, 'Asia/Kuala_Lumpur');
  assert.equal(site.pages[0].page.root.props.timeZone, 'Asia/Kuala_Lumpur');
  for (const bad of ['Mars/Base', 'x'.repeat(200), 42, '../etc']) {
    assert.equal(Layout.sanitize({ page: { root: { props: { timeZone: bad } }, content: [] } }).page.root.props.timeZone, '', String(bad));
  }
  assert.equal(Layout.defaultLayout().page.root.props.timeZone, '');
});
