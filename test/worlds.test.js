'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startHub, fakeGitlab, issue } = require('./helpers');

const people = () => ({
  'fake-alice-token': { id: 1, username: 'alice', issues: [issue(1, 'Alice secret work', 'alice')] },
  'fake-alice-token-2': { id: 1, username: 'alice', issues: [issue(1, 'Alice secret work', 'alice')] },
  'fake-bob-token': { id: 2, username: 'bob', issues: [issue(2, 'Bob secret work', 'bob')] },
});
const login = (m, token) => m.post('/api/hub/login', { token });
const readAll = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n');

test('only an active, expiring, read-only token is accepted', async (t) => {
  const h = await startHub(t, { tokens: {
    write: { id: 1, username: 'a', scopes: ['api'] },
    mixed: { id: 1, username: 'a', scopes: ['read_api', 'write_repository'] },
    forever: { id: 1, username: 'a', expires_at: null },
    good: { id: 1, username: 'a' },
  } });
  const a = await h.founder();
  for (const bad of ['write', 'mixed', 'forever', 'unknown', '', 'x\ny']) assert.equal((await login(a, bad)).status, 400, bad);
  assert.equal((await login(a, 'good')).status, 200);
  assert.equal((await a.state()).stage, 'ready');
  assert.match((await a.get('/')).data, /id="app"/);
});

test('each person sees only their own board and changes', async (t) => {
  const h = await startHub(t, { tokens: people() });
  const a = await h.founder();
  const b = await h.admit('b', a);
  await login(a, 'fake-alice-token');
  await login(b, 'fake-bob-token');
  const boardA = (await a.get('/api/board')).data;
  const boardB = (await b.get('/api/board')).data;
  assert.deepEqual(boardA.cards.map((c) => c.title), ['Alice secret work']);
  assert.deepEqual(boardB.cards.map((c) => c.title), ['Bob secret work']);
  const move = { cardId: boardA.cards[0].id, column: 'review', auto: boardA.cards[0].auto };
  assert.equal((await a.post('/api/move', move)).status, 200);
  assert.equal((await a.get('/api/board')).data.cards[0].column, 'review');
  assert.equal((await b.get('/api/board')).data.cards[0].column, 'notStarted');
  assert.doesNotMatch(JSON.stringify(await b.state()), /Alice secret/);
});

test('one person on two machines shares one world', async (t) => {
  const h = await startHub(t, { tokens: people() });
  const a = await h.founder();
  const b = await h.admit('b', a);
  await login(a, 'fake-alice-token');
  await login(b, 'fake-alice-token-2');
  const card = (await a.get('/api/board')).data.cards[0];
  await a.post('/api/move', { cardId: card.id, column: 'review', auto: card.auto });
  assert.equal((await b.get('/api/board')).data.cards[0].column, 'review');
  // It keeps working for the second machine when the first is thrown out.
  await b.post('/api/hub/suspend', { id: await a.id() });
  assert.equal((await b.get('/api/board')).data.cards[0].column, 'review');
});

test('neither the token nor the cookie secret is on the server disk', async (t) => {
  const h = await startHub(t, { tokens: people() });
  const a = await h.founder();
  const res = await login(a, 'fake-alice-token');
  await a.get('/api/board');
  const disk = readAll(h.dir);
  assert.match(disk, /alice/);
  assert.ok(!disk.includes('fake-alice-token'));
  assert.ok(!disk.includes(Buffer.from('fake-alice-token').toString('base64url')));
  for (const v of a.cookies().values()) assert.ok(!disk.includes(v.split('.').pop()));
  assert.doesNotMatch(JSON.stringify([res.data, await a.state()]), /fake-alice-token/);
});

test('the cookie is hidden from page scripts and other sites', async (t) => {
  const h = await startHub(t);
  const r = await h.machine('a').post('/api/hub/join', { name: 'a', setupCode: h.hub.setupCode() });
  assert.match(r.setCookie, /HttpOnly; SameSite=Strict/);
});

test('after a restart the same browser carries on without a new token', async (t) => {
  const gitlab = await fakeGitlab(people());
  t.after(gitlab.close);
  const config = { gitlabs: [gitlab.url] };
  const h = await startHub(t, { config });
  const a = await h.founder();
  await login(a, 'fake-alice-token');
  h.close();
  const again = await startHub(t, { config, dataDir: h.dir });
  const a2 = again.machine('a');
  a2.become(a);
  assert.equal((await a2.get('/api/board')).data.cards[0].title, 'Alice secret work');
});

test('suspending a machine cuts its open connection and deletes its token', async (t) => {
  const h = await startHub(t, { tokens: people() });
  const a = await h.founder();
  const b = await h.admit('b', a);
  await login(b, 'fake-bob-token');
  const stream = await b.stream();
  assert.equal(stream.status, 200);
  const id = await b.id();
  await a.post('/api/hub/suspend', { id });
  const cut = (async () => { try { for await (const _ of stream.body); } catch { /* reset */ } return 'cut'; })();
  assert.equal(await Promise.race([cut, new Promise((ok) => setTimeout(ok, 2000, 'still open').unref())]), 'cut');
  assert.equal((await b.get('/api/board')).status, 401);
  assert.ok(!JSON.parse(fs.readFileSync(path.join(h.dir, 'members.json'), 'utf8')).devices.find((d) => d.id === id).sealed);
});

test('a token revoked in GitLab, or past its expiry date, means signing in again', async (t) => {
  const tokens = people();
  tokens['fake-bob-token'].expires_at = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  const h = await startHub(t, { tokens });
  const a = await h.founder();
  const b = await h.admit('b', a);
  await login(a, 'fake-alice-token');
  await login(b, 'fake-bob-token');
  assert.equal((await a.get('/api/board')).status, 200);
  assert.equal((await b.state()).stage, 'ready');
  delete tokens['fake-alice-token'];
  await a.get('/api/board?refresh=1');
  assert.equal((await a.state()).stage, 'login');
  h.tick(4 * 864e5);
  assert.equal((await b.state()).stage, 'login');
  assert.equal((await b.get('/api/board')).status, 401);
});

test('signing out deletes the token; leaving forgets the machine', async (t) => {
  const h = await startHub(t, { tokens: people() });
  const a = await h.founder();
  await login(a, 'fake-alice-token');
  await a.post('/api/hub/logout');
  assert.equal((await a.state()).stage, 'login');
  assert.ok(!/sealed/.test(readAll(h.dir)));
  await a.post('/api/hub/leave');
  assert.equal((await a.state()).stage, 'join');
});

test('token guesses are limited', async (t) => {
  const h = await startHub(t);
  const a = await h.founder();
  let last;
  for (let i = 0; i < 12; i++) last = await login(a, `guess${i}`);
  assert.equal(last.status, 429);
});

test('a world nobody is using is closed, and opens again on the next visit', async (t) => {
  const h = await startHub(t, { tokens: people() });
  const a = await h.founder();
  await login(a, 'fake-alice-token');
  await a.get('/api/board');
  assert.equal(h.hub.openWorlds(), 1);
  h.tick(31 * 60 * 1000);
  h.hub.sweep();
  assert.equal(h.hub.openWorlds(), 0);
  assert.equal((await a.get('/api/board')).status, 200);
});

test('the upload proxy refuses ".." as a project', async (t) => {
  const h = await startHub(t, { tokens: people() });
  const a = await h.founder();
  await login(a, 'fake-alice-token');
  assert.equal((await a.get(`/api/upload/x%2F..%2Fy/${'a'.repeat(32)}/x.png`)).status, 400);
});

test('each person keeps their own history across a restart, and it is not exported', async (t) => {
  const gitlab = await fakeGitlab(people());
  t.after(gitlab.close);
  const config = { gitlabs: [gitlab.url] };
  const h = await startHub(t, { config });
  const a = await h.founder();
  await login(a, 'fake-alice-token');
  const b = await h.admit('b', a);
  await login(b, 'fake-bob-token');
  await a.get('/api/board');
  await b.get('/api/board');
  // Saving goes through the world's thread; wait for it to reach the disk.
  const files = () => fs.readdirSync(h.dir, { recursive: true }).filter((f) => f.endsWith('history.json'));
  for (let i = 0; i < 50 && files().length < 2; i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(files().length, 2);
  const mine = (await a.get('/api/history')).data;
  assert.deepEqual(mine.days[0].counts, { notStarted: 1 });
  assert.deepEqual(Object.keys(mine.cards), ['i:demo/app#1']);
  const exported = (await a.get('/api/hub/world')).data;
  assert.equal(JSON.stringify(exported).includes('history'), false);
  h.close();
  const again = await startHub(t, { config, dataDir: h.dir });
  const a2 = again.machine('a');
  a2.become(a);
  assert.deepEqual((await a2.get('/api/history')).data.cards, mine.cards);
});
