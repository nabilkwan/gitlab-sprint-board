'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Layout = require('../shared/layout.ts');

const layout = Layout.defaultLayout();
const card = (over) => ({ auto: 'notStarted', labels: [], issues: [{ state: 'opened' }], mrs: [], ...over });
const inMilestone = (milestone) => card({ issues: [{ state: 'opened', milestone }] });
const times = (n, make) => Array.from({ length: n }, make);
const chart = (cards, opts, all) => Layout.groupCards(cards, layout, { by: 'milestone', prefix: 'Type::', what: 'cards', max: 8, sort: 'size', ...opts }, all);
const short = (groups) => groups.map((g) => `${g.other ? 'Other' : g.key || '-'} ${g.count}`);
const chartIn = (props) => { let n = null; Layout.walkSite(Layout.sanitize({ page: { root: { props: {} }, content: [{ type: 'Chart', props: { id: 'Chart-1', ...props } }] } }), (x) => { if (x.type === 'Chart') n ||= x; }); return n.props; };

test('by column: every column in board order, empty ones too; urgent and "not in a column" only when used', () => {
  const cards = [card({ auto: 'review' }), card({ auto: 'review' }), card({})];
  assert.deepEqual(short(chart(cards, { by: 'column' })), ['notStarted 1', 'inProgress 0', 'created 0', 'review 2', 'approved 0']);
  assert.equal(chart([...cards, card({ auto: 'urgent' })], { by: 'column' }).at(-1).key, 'urgent');
});

test('by severity: highest first, cards without one last', () => {
  assert.deepEqual(short(chart([card({}), card({ severityLevel: 2 }), card({ severityLevel: 5 }), card({ severityLevel: 2 })], { by: 'severity' })), ['5 1', '2 2', '- 1']);
});

test('by project or milestone: biggest first, then by name, cards without one last', () => {
  const p = (project) => card({ issues: [{ state: 'opened', project }] });
  assert.deepEqual(short(chart([p('demo/web'), p('demo/api'), p('demo/app'), p('demo/app')], { by: 'project' })), ['demo/app 2', 'demo/api 1', 'demo/web 1']);
  assert.deepEqual(short(chart([card({}), card({}), inMilestone('Sprint 9')])), ['Sprint 9 1', '- 2']);
  // An MR on its own counts under the MR's project.
  assert.deepEqual(short(chart([card({ issues: [], mrs: [{ state: 'opened', project: 'demo/api' }] })], { by: 'project' })), ['demo/api 1']);
});

test('by label: the labels that start with the prefix, whatever the case', () => {
  const l = (...labels) => card({ labels });
  assert.deepEqual(short(chart([l('Severity::2', 'Type::Bug'), l('Type::Bug'), l('Type::Feature'), l('Other')], { by: 'label', prefix: 'type::' })), ['Type::Bug 2', 'Type::Feature 1', '- 1']);
});

test('a card counts once, so the groups add up to the total', () => {
  const both = card({ labels: ['Type::Bug', 'Type::Feature'], issues: [{ state: 'opened', milestone: 'A' }, { state: 'opened', milestone: 'B' }] });
  for (const by of ['label', 'milestone']) assert.equal(chart([both], { by }).reduce((n, g) => n + g.count, 0), 1, by);
});

test('it can count open MRs or open work items instead of cards', () => {
  const cards = [card({ issues: [{ state: 'opened', milestone: 'A' }, { state: 'closed', milestone: 'A' }], mrs: [{ state: 'opened' }, { state: 'opened' }, { state: 'merged' }] })];
  assert.deepEqual(short(chart(cards, { what: 'mrs' })), ['A 2']);
  assert.deepEqual(short(chart(cards, { what: 'issues' })), ['A 1']);
});

test('past the limit the smallest groups become "Other", which knows what it holds', () => {
  const cards = [...times(4, () => inMilestone('A')), ...times(3, () => inMilestone('B')), ...times(2, () => inMilestone('C')), inMilestone('D'), card({})];
  const out = chart(cards, { max: 4 });
  assert.deepEqual(short(out), ['A 4', 'B 3', 'Other 3', '- 1']);
  assert.deepEqual(out[2].keys, ['C', 'D']);
  assert.deepEqual(short(chart(cards, { max: 5 })), ['A 4', 'B 3', 'C 2', 'D 1', '- 1'], 'exactly at the limit: nothing to fold');
});

test('searching changes the counts, not which groups there are or their order', () => {
  const all = [...times(3, () => inMilestone('A')), ...times(2, () => inMilestone('B')), inMilestone('C')];
  assert.deepEqual(short(chart(all.slice(3), { max: 8 }, all)), ['A 0', 'B 2', 'C 1']);
});

test('by name: in reading order, with numbers as numbers', () => {
  const cards = [...times(2, () => inMilestone('Sprint 10')), inMilestone('Sprint 9')];
  assert.deepEqual(short(chart(cards, { sort: 'name' })), ['Sprint 9 1', 'Sprint 10 2']);
});

test('no cards, or nothing to count, gives counts of zero', () => {
  assert.deepEqual(chart([]), []);
  assert.equal(chart([], { by: 'column' }).reduce((n, g) => n + g.count, 0), 0);
});

test('groupOf finds the same cards a bar counted', () => {
  const cards = [inMilestone('A'), inMilestone('B'), card({})];
  const g = { by: 'milestone', prefix: 'Type::', keys: ['A', ''] };
  assert.deepEqual(cards.map((c) => Layout.inGroup(c, layout, g)), [true, false, true]);
});

test('a saved chart keeps its settings, with defaults for the rest', () => {
  const d = chartIn({});
  assert.deepEqual([d.look, d.groupBy, d.prefix, d.what, d.follow, d.when], ['bar', 'column', 'Type::', 'cards', true, []]);
  const p = chartIn({ title: 'By type', look: 'donut', groupBy: 'label', prefix: 'Pillar::', what: 'mrs', follow: false, when: [{ field: 'column', op: 'is', value: 'review' }] });
  assert.deepEqual([p.title, p.look, p.groupBy, p.prefix, p.what, p.follow, p.when.length], ['By type', 'donut', 'label', 'Pillar::', 'mrs', false, 1]);
  assert.equal(chartIn({ look: 'pie', groupBy: 'mood' }).groupBy, 'column');
  assert.equal(Layout.COMPONENTS.Chart.kind, 'data');
});
