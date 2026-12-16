'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Layout = require('../shared/layout.ts');
const { activityOf, activityRows } = require('../shared/activity.ts');

const NOW = Date.parse('2026-12-16T04:00:00Z');
const at = (day, time = '03:00') => `2026-12-${day}T${time}:00.000Z`;
const notif = (id, kind, when, over) => ({ id, kind, text: `did ${kind}`, at: when, actor: { username: 'bob', name: 'Bob' }, bot: false, target: { ref: 'demo/app!1', title: 'MR 1', url: 'http://x/1' }, excerpt: `words ${id}`, cardId: 'i:demo/app#1', unread: false, ...over });
const card = (id, over) => ({ id, title: `Card ${id}`, done: false, approvedAt: null, mrs: [], ...over });
const feed = (over) => activityOf({ notifs: [], history: { cards: {} }, cards: [], gitlab: 'https://gitlab.example.com', bots: false, now: NOW, ...over });
const short = (events) => events.map((e) => `${e.kind} ${e.ref}${e.to ? ` ${e.from || '-'}>${e.to}` : ''}`);

test('each GitLab notification goes under one kind, an unknown one under changes', () => {
  const kinds = { comment: 'comments', mentioned: 'comments', directly_addressed: 'comments', review_requested: 'reviews', approved: 'reviews', review_change: 'reviews', build_failed: 'pipelines', pushed: 'changes', merged: 'changes', labels: 'changes', something_new: 'changes' };
  for (const [from, to] of Object.entries(kinds)) assert.equal(feed({ notifs: [notif('n:1', from, at(15))] })[0].kind, to, from);
});

test('notifications, moves and finished cards in one list, newest first', () => {
  const history = { cards: { 'i:demo/app#1': [['notStarted', at('01')], ['review', at(12)], ['approved', at(14)]] } };
  const cards = [card('i:demo/app#1', { done: true, approvedAt: at(13), mrs: [{ mergedAt: at(15), closedAt: null }] })];
  const events = feed({ notifs: [notif('n:1', 'comment', at(13))], history, cards });
  assert.deepEqual(short(events), ['finished demo/app#1', 'moves demo/app#1 review>approved', 'comments demo/app!1', 'moves demo/app#1 notStarted>review']);
  assert.deepEqual([events[0].at, events[0].title, events[0].cardId], [at(15), 'Card i:demo/app#1', 'i:demo/app#1'], 'finished when the last MR was merged');
});

test('the cards that were there when recording began did not just arrive; later ones did', () => {
  const history = { cards: { 'i:demo/app#1': [['review', at(10)]], 'i:demo/app#2': [['review', at(10)], ['approved', at(11)]], 'i:demo/app#3': [['notStarted', at(12)]] } };
  assert.deepEqual(short(feed({ history })), ['moves demo/app#3 ->notStarted', 'moves demo/app#2 review>approved']);
});

test('a card that left the board keeps its moves, with a link to GitLab', () => {
  const history = { cards: { 'i:demo/app#0': [['review', at('01')]], 'i:demo/app#7': [['review', at(12)]], 'm:demo/api!8': [['review', at(11)]] } };
  const [issue, mr] = feed({ history });
  assert.deepEqual([issue.cardId, issue.title, issue.url], [null, '', 'https://gitlab.example.com/demo/app/-/issues/7']);
  assert.equal(mr.url, 'https://gitlab.example.com/demo/api/-/merge_requests/8');
});

test('nothing older than 30 days, and bots only when asked for', () => {
  const old = '2026-11-01T00:00:00.000Z';
  const notifs = [notif('n:1', 'comment', old), notif('n:2', 'comment', at(15), { bot: true }), notif('n:3', 'comment', at(14))];
  const history = { cards: { 'i:demo/app#1': [['notStarted', '2026-10-01T00:00:00.000Z'], ['review', old]] } };
  const cards = [card('i:demo/app#1', { done: true, approvedAt: old }), card('i:demo/app#2', { done: true }), card('i:demo/app#3', { approvedAt: at(15) })];
  assert.equal(feed({ notifs, history, cards }).length, 1);
  assert.equal(feed({ notifs, history, cards, bots: true }).length, 2);
});

test('the same person doing the same thing on one item in a row is one line, within a day of the board', () => {
  const zone = 'Asia/Kuala_Lumpur';
  const notifs = [
    notif('n:5', 'comment', at(15, '18:00'), { unread: true }), notif('n:4', 'comment', at(15, '17:00')), notif('n:3', 'comment', at(15, '15:00')),
    notif('n:2', 'pushed', at(15, '14:00')), notif('n:1', 'comment', at(15, '13:00')), notif('n:0', 'comment', at(15, '12:00'), { actor: { username: 'eve', name: 'Eve' } }),
  ];
  const rows = activityRows(feed({ notifs }), zone);
  assert.deepEqual(rows.map((r) => [r.day, r.ids]), [['2026-12-16', ['n:5', 'n:4']], ['2026-12-15', ['n:3']], ['2026-12-15', ['n:2']], ['2026-12-15', ['n:1']], ['2026-12-15', ['n:0']]]);
  assert.deepEqual([rows[0].excerpt, rows[0].unread], ['words n:5', true], 'the newest one speaks for the line');
});

test('moves are never folded together', () => {
  const history = { cards: { 'i:demo/app#0': [['review', at('01')]], 'i:demo/app#1': [['review', at('01')], ['approved', at(15, '01:00')], ['review', at(15, '02:00')]] } };
  assert.equal(activityRows(feed({ history }), 'UTC').length, 2);
});

test('a saved section keeps its settings, with every kind shown at first', () => {
  const partIn = (props) => { let n = null; Layout.walkSite(Layout.sanitize({ page: { root: { props: {} }, content: [{ type: 'Activity', props: { id: 'Activity-1', ...props } }] } }), (x) => { if (x.type === 'Activity') n ||= x; }); return n.props; };
  const d = partIn({});
  assert.deepEqual([d.title, d.kinds, d.bots, d.when, d.follow], ['', ['comments', 'reviews', 'pipelines', 'changes', 'moves', 'finished'], false, [], true]);
  assert.deepEqual(partIn({ kinds: ['moves', 'x', 'moves'] }).kinds, ['moves']);
  assert.deepEqual(partIn({ kinds: [] }).kinds, ['comments']);
});
