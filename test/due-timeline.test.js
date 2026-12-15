'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Layout = require('../shared/layout.ts');

const today = '2026-12-16'; // a Wednesday
const due = (dueDate, over) => ({ state: 'opened', dueDate, ...over });
const card = (id, ...issues) => ({ id, auto: 'notStarted', labels: [], mrs: [], issues });
const line = (cards, range = 7) => Layout.dueTimeline(cards, { range, today });
const ids = (list) => list.map((x) => x.card.id);
const partIn = (props) => { let n = null; Layout.walkSite(Layout.sanitize({ page: { root: { props: {} }, content: [{ type: 'DueTimeline', props: { id: 'DueTimeline-1', ...props } }] } }), (x) => { if (x.type === 'DueTimeline') n ||= x; }); return n.props; };

test('one entry per day starting today, empty days too, across a month and year end', () => {
  const t = line([], 30);
  assert.equal(t.days.length, 30);
  assert.deepEqual([t.days[0].day, t.days[15].day, t.days[16].day, t.days[29].day], ['2026-12-16', '2026-12-31', '2027-01-01', '2027-01-14']);
  assert.equal(line([]).days.length, 7);
});

test('work items go on their due day; late ones in the overdue lane, most days late first', () => {
  const t = line([card('a', due('2026-12-15')), card('b', due('2026-12-01')), card('c', due(today)), card('d', due('2026-12-22'))]);
  assert.deepEqual(ids(t.overdue), ['b', 'a']);
  assert.deepEqual(ids(t.days[0].items), ['c']);
  assert.deepEqual(ids(t.days[6].items), ['d'], 'the last day of the strip');
  assert.equal(t.after, 0);
});

test('items due after the strip are counted, not dropped silently', () => {
  assert.equal(line([card('a', due('2026-12-23')), card('b', due('2027-03-01'))]).after, 2);
});

test('a card with two due work items shows on both days', () => {
  const t = line([card('a', due('2026-12-17'), due('2026-12-19'))]);
  assert.deepEqual([ids(t.days[1].items), ids(t.days[3].items)], [['a'], ['a']]);
});

test('closed work items, ones without a date and finished cards are left out', () => {
  const t = line([card('a', due('2026-12-10', { state: 'closed' })), card('b', due(null)), { ...card('c', due(today)), done: true }]);
  assert.equal(t.overdue.length + t.after + t.days.reduce((n, d) => n + d.items.length, 0), 0);
});

test('the phone groups hold the same items: overdue, today, the rest of this week to Sunday, later', () => {
  const cards = ['2026-12-10', today, '2026-12-17', '2026-12-20', '2026-12-21', '2026-12-22'].map((d, i) => card(String(i), due(d)));
  const groups = Layout.dueGroups(line(cards), today);
  assert.deepEqual(groups.map((g) => [g.key, ids(g.items)]), [['overdue', ['0']], ['today', ['1']], ['week', ['2', '3']], ['later', ['4', '5']]]);
});

test('on a Sunday nothing is left of this week', () => {
  const groups = Layout.dueGroups(Layout.dueTimeline([card('a', due('2026-12-21'))], { range: 7, today: '2026-12-20' }), '2026-12-20');
  assert.deepEqual(groups.map((g) => g.items.length), [0, 0, 0, 1]);
});

test('a saved timeline keeps its settings, with defaults for the rest', () => {
  const d = partIn({});
  assert.deepEqual([d.title, d.range, d.when, d.follow], ['', '14', [], true]);
  const p = partIn({ title: 'Sprint', range: '30', follow: false, when: [{ field: 'column', op: 'is', value: 'review' }] });
  assert.deepEqual([p.title, p.range, p.follow, p.when.length], ['Sprint', '30', false, 1]);
  assert.equal(partIn({ range: '365' }).range, '14');
  assert.equal(Layout.COMPONENTS.DueTimeline.kind, 'data');
});
