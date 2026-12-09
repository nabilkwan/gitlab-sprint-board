'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHub, fakeGitlab, issue } = require('./helpers');

test('people on different GitLabs get separate worlds, even with the same user id', async (t) => {
  const one = await fakeGitlab({ tokA: { id: 1, username: 'alice', issues: [issue(1, 'On GitLab one', 'alice')] } });
  const two = await fakeGitlab({ tokB: { id: 1, username: 'bob', issues: [issue(1, 'On GitLab two', 'bob')] } });
  t.after(() => { one.close(); two.close(); });
  const h = await startHub(t, { config: { gitlabs: [one.url, two.url] } });
  const a = await h.founder();
  const b = await h.admit('b', a);
  assert.deepEqual((await a.state()).gitlabs, [one.url, two.url]);
  assert.equal((await a.post('/api/hub/login', { gitlab: one.url, token: 'tokA' })).status, 200);
  assert.equal((await b.post('/api/hub/login', { gitlab: two.url, token: 'tokB' })).status, 200);
  const cardA = (await a.get('/api/board')).data.cards[0];
  assert.equal(cardA.title, 'On GitLab one');
  assert.equal((await b.get('/api/board')).data.cards[0].title, 'On GitLab two');
  await a.post('/api/move', { cardId: cardA.id, column: 'review', auto: cardA.auto });
  await b.get('/api/board?refresh=1');
  assert.equal((await b.get('/api/board')).data.cards[0].column, 'notStarted');
});

test('a private hub accepts only the GitLabs on its list, and never sends the token elsewhere', async (t) => {
  let asked = 0;
  const other = require('node:http').createServer((q, r) => { asked++; r.end('{}'); });
  await new Promise((ok) => other.listen(0, '127.0.0.1', ok));
  t.after(() => other.close());
  const h = await startHub(t, { tokens: { tok: { id: 1, username: 'a' } } });
  const a = await h.founder();
  for (const gitlab of [`http://127.0.0.1:${other.address().port}`, 'gitlab.example.org', '']) {
    assert.equal((await a.post('/api/hub/login', { gitlab, token: 'tok' })).status, 400, gitlab);
  }
  assert.equal(asked, 0);
});
