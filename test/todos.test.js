'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHub, issue } = require('./helpers');

const todo = (id, over = {}) => ({
  id, action_name: 'mentioned', state: 'pending', target_type: 'Issue', target: { iid: 1, title: 'One', state: 'opened', references: { full: 'demo/app#1' } },
  target_url: 'http://x', body: `Look at ${id}`, created_at: new Date(Date.now() - id * 1000).toISOString(), author: { username: 'bob', name: 'Bob' }, ...over,
});

async function boardWith(t, todos) {
  const h = await startHub(t, { tokens: { tok: { id: 1, username: 'alice', issues: [issue(1, 'One', 'alice')], todos } }, config: { mode: 'public' } });
  const m = h.machine('alice');
  assert.equal((await m.post('/api/hub/login', { token: 'tok' })).status, 200);
  return m;
}

test('a mention with no author is shown as from an unknown person, and the rest still show', async (t) => {
  const m = await boardWith(t, [todo(1), todo(2, { author: null }), todo(3)]);
  const { items } = (await m.get('/api/mentions')).data;
  assert.deepEqual(items.map((i) => i.author?.name), ['Bob', 'Unknown person', 'Bob']);
  assert.equal(items[1].excerpt, 'Look at 2');
});

test('a to-do with no author breaks neither notifications nor Sync', async (t) => {
  const m = await boardWith(t, [todo(1), todo(2, { author: null })]);
  assert.equal((await m.get('/api/board?refresh=1')).status, 200);
  const r = await m.get('/api/notifications');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.items.map((i) => i.actor.name), ['Bob', 'Unknown person']);
});

test('a to-do that makes no sense is left out', async (t) => {
  const m = await boardWith(t, [null, todo(1), todo(2, { created_at: null })]);
  assert.deepEqual((await m.get('/api/mentions')).data.items.map((i) => i.id), [1]);
  assert.equal((await m.get('/api/notifications')).status, 200);
});

test('a mention read before the board has loaded is linked to its card once the board is there', async (t) => {
  const m = await boardWith(t, [todo(1)]);
  await m.get('/api/mentions');
  const { cards } = (await m.get('/api/board')).data;
  assert.equal((await m.get('/api/mentions')).data.items[0].cardId, cards[0].id);
});
