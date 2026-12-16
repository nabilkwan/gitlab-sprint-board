'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHub, mrFor, issue } = require('./helpers.js');
const Layout = require('../shared/layout.ts');
const { waitingOn } = require('../shared/waiting.ts');

const day = (n) => `2026-12-${String(n).padStart(2, '0')}T08:00:00.000Z`;
const mr = (iid, over) => ({ key: `8!${iid}`, ref: `demo/api!${iid}`, title: `MR ${iid}`, url: `http://x/${iid}`, state: 'opened', draft: false, author: 'me', assignees: [], reviewers: [], approvedByMe: false, awaiting: [], threads: [], updatedAt: day(10), ...over });
const card = (id, ...mrs) => ({ id, issues: [], mrs });
const thread = (by, lastBy, at, over) => ({ noteId: 1, by, lastBy, at, excerpt: `${lastBy} said`, ...over });
const theirs = (iid, over) => mr(iid, { author: 'carol', reviewers: ['me'], ...over });
const mention = (who, over) => ({ id: 1, pending: true, bot: false, targetState: 'opened', kind: 'issue', ref: 'demo/app#5', title: 'Issue 5', url: 'http://x/5#note_77', author: { username: who }, at: day(9), excerpt: 'can you look?', cardId: null, ...over });
const run = (mode, cards, mentions = []) => waitingOn({ cards, mentions, me: 'me', mode });
const short = (people) => people.map((p) => `${p.who}: ${p.items.map((i) => `${i.ref}${i.review ? ' review' : ''}${i.threads ? ` ${i.threads}t` : ''}${i.mention ? ' mention' : ''}`).join(', ')}`);

test('others: your open MRs, under each reviewer who has not approved', () => {
  const cards = [card('a', mr(1, { awaiting: ['bob', 'dan'] }), mr(2, { awaiting: ['bob'] }), mr(3))];
  assert.deepEqual(short(run('others', cards)).sort(), ['bob: demo/api!1 review, demo/api!2 review', 'dan: demo/api!1 review']);
});

test('others: an MR assigned to you counts as yours; drafts, finished MRs and other people\'s do not', () => {
  const cards = [card('a', mr(1, { author: 'carol', assignees: ['me'], awaiting: ['bob'] }), mr(2, { draft: true, awaiting: ['bob'] }), mr(3, { state: 'merged', awaiting: ['bob'] }), theirs(4, { awaiting: ['bob'] }))];
  assert.deepEqual(short(run('others', cards)), ['bob: demo/api!1 review']);
});

test('others: an MR for a work item assigned to you is yours, whoever opened it', () => {
  const item = { ref: 'demo/api#12', assigned: true };
  const bots = (iid, over) => mr(iid, { author: 'robot', assignees: ['carol'], awaiting: ['bob'], homeRefs: ['demo/api#12'], ...over });
  const on = (issues, ...mrs) => [{ id: 'a', issues, mrs }];
  assert.deepEqual(short(run('others', on([item], bots(1)))), ['bob: demo/api!1 review']);
  assert.deepEqual(short(run('others', on([item], bots(2, { ref: 'demo/tests!2', homeRefs: ['demo/tests#12'] })))), ['bob: demo/tests!2 review'], 'tests in another project use the same number');
  assert.deepEqual(run('others', on([item], bots(3, { homeRefs: [] }))), [], 'a release MR that only mentions it');
  assert.deepEqual(run('others', on([item], bots(4, { homeRefs: ['demo/api#99'] }))), [], 'an MR for other work');
  assert.deepEqual(run('others', on([{ ...item, assigned: false }], bots(5))), [], "someone else's work item");
  assert.deepEqual(short(run('me', on([item], bots(6, { threads: [thread('bob', 'bob', day(8))] })))), ['bob: demo/api!6 1t']);
});

test('others: an MR on two cards is yours when either work item is', () => {
  const one = mr(1, { author: 'robot', awaiting: ['bob'], homeRefs: ['demo/api#12', 'demo/api#13'] });
  const cards = [{ id: 'a', issues: [{ ref: 'demo/api#12', assigned: false }], mrs: [one] }, { id: 'b', issues: [{ ref: 'demo/api#13', assigned: true }], mrs: [one] }];
  assert.deepEqual(short(run('others', cards)), ['bob: demo/api!1 review']);
});

test('a thread waits on whoever did not speak last', () => {
  const cards = [card('a', mr(1, { awaiting: ['bob'], threads: [thread('bob', 'me', day(8))] }), mr(2, { awaiting: ['bob'], threads: [thread('bob', 'bob', day(7))] }))];
  assert.deepEqual(short(run('others', cards)), ['bob: demo/api!1 review 1t']);
  assert.deepEqual(short(run('me', cards)), ['bob: demo/api!2 1t'], 'his comment has no answer yet, so it is your turn');
});

test('a thread you started on someone else\'s MR waits on the author, until they answer', () => {
  const asked = [card('a', theirs(1, { threads: [thread('me', 'me', day(8))] }))];
  assert.deepEqual(short(run('others', asked)), ['carol: demo/api!1 1t']);
  assert.deepEqual(short(run('me', asked)), [], 'you reviewed it; it is their turn');
  const answered = [card('a', theirs(1, { threads: [thread('me', 'carol', day(9))] }))];
  assert.deepEqual(short(run('me', answered)), ['carol: demo/api!1 review 1t']);
  assert.deepEqual(short(run('others', answered)), []);
});

test('me: MRs waiting for your review, not ones you approved, drafts, or threads between other people', () => {
  const cards = [card('a', theirs(1), theirs(2, { approvedByMe: true }), theirs(3, { draft: true }), theirs(4, { approvedByMe: true, threads: [thread('bob', 'bob', day(8))] }))];
  assert.deepEqual(short(run('me', cards)), ['carol: demo/api!1 review']);
});

test('me: pending mentions by people on open items, once even when the thread is already listed', () => {
  const seen = { id: 2, kind: 'mr', ref: 'demo/api!1', url: 'http://x/1#note_42', at: day(8) };
  const cards = [card('a', mr(1, { threads: [thread('bob', 'bob', day(8), { noteId: 42 })] }))];
  assert.deepEqual(short(run('me', cards, [mention('bob', seen), mention('bob')])).sort(), ['bob: demo/api!1 1t, demo/app#5 mention']);
  for (const over of [{ pending: false }, { bot: true }, { targetState: 'closed' }]) assert.deepEqual(run('me', [], [mention('bob', over)]), [], JSON.stringify(over));
  assert.deepEqual(run('others', [], [mention('bob')]), []);
});

test('longest wait first, for people and inside each person', () => {
  const cards = [card('a', mr(1, { awaiting: ['bob'], updatedAt: day(9) }), mr(2, { awaiting: ['dan', 'bob'], updatedAt: day(3) }), mr(3, { awaiting: ['eve'], updatedAt: day(1) }))];
  const out = run('others', cards);
  assert.deepEqual(out.map((p) => p.who), ['eve', 'bob', 'dan']);
  assert.deepEqual(out[1].items.map((i) => i.ref), ['demo/api!2', 'demo/api!1']);
  assert.deepEqual([out[1].since, out[1].items[1].since], [day(3), day(9)]);
});

test('an MR on two cards is listed once, and one that could not be loaded is not guessed at', () => {
  const one = mr(1, { awaiting: ['bob'] });
  assert.deepEqual(short(run('others', [card('a', one), card('b', one)])), ['bob: demo/api!1 review']);
  assert.deepEqual(run('me', [card('a', theirs(2, { error: 'failed to load' }))]), []);
  const old = mr(3); delete old.awaiting; delete old.threads;
  assert.deepEqual(run('others', [card('a', old)]), [], 'data saved before this version');
});

test('the server says who has not approved, and who spoke last in each open thread', async (t) => {
  const n = (id, username, over) => ({ id, body: `words ${id}`, system: false, resolvable: true, resolved: false, created_at: day(id), author: { username, name: username }, ...over });
  const mine = { ...mrFor(1, 'Mine', 'bob', 'ann'), assignees: [], reviewers: ['bob', 'dan', 'eve', 'ann', 'project_1_bot'].map((username) => ({ username })) };
  const discussions = { 1: [
    { id: 'd1', notes: [n(2, 'bob'), n(3, 'ann'), n(4, 'bot', { system: true })] },
    { id: 'd2', notes: [n(5, 'bob', { resolved: true })] },
    { id: 'd3', notes: [n(6, 'eve', { resolvable: false, body: 'can merge' })] },
    { id: 'd4', notes: [n(7, 'project_1_bot')] },
  ] };
  const h = await startHub(t, { tokens: { tok: { id: 1, username: 'ann', authored: [mine], discussions, approvals: ['dan'] } }, config: { mode: 'public' } });
  const m = h.machine('a');
  await m.post('/api/hub/login', { token: 'tok' });
  const board = (await m.get('/api/board')).data;
  const got = board.cards.flatMap((c) => c.mrs).find((x) => x.iid === 1);
  assert.deepEqual(got.awaiting, ['bob'], 'dan approved, eve said it can merge, and you and bots are not waited on');
  assert.deepEqual(got.threads, [{ noteId: 3, by: 'bob', lastBy: 'ann', at: day(3), excerpt: 'words 3' }]);
});

test('the server says which work items are assigned to you', async (t) => {
  const yours = { ...issue(1, 'Yours', 'zed'), assignees: [{ username: 'bob' }, { username: 'ann' }] };
  const h = await startHub(t, { tokens: { tok: { id: 1, username: 'ann', issues: [yours, issue(2, 'Not yours', 'ann')] } }, config: { mode: 'public' } });
  const m = h.machine('a');
  await m.post('/api/hub/login', { token: 'tok' });
  const issues = (await m.get('/api/board')).data.cards.flatMap((c) => c.issues);
  assert.deepEqual(Object.fromEntries(issues.map((i) => [i.iid, i.assigned])), { 1: true, 2: false });
});

test('a saved section keeps its settings, with defaults for the rest', () => {
  const partIn = (props) => { let n = null; Layout.walkSite(Layout.sanitize({ page: { root: { props: {} }, content: [{ type: 'WaitingOn', props: { id: 'WaitingOn-1', ...props } }] } }), (x) => { if (x.type === 'WaitingOn') n ||= x; }); return n.props; };
  const d = partIn({});
  assert.deepEqual([d.title, d.mode, d.when, d.follow], ['', 'others', [], true]);
  assert.deepEqual([partIn({ mode: 'me' }).mode, partIn({ mode: 'x' }).mode], ['me', 'others']);
});
