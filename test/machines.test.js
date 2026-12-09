'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { startHub } = require('./helpers');

test('a stranger sees the join page, no members and no board', async (t) => {
  const h = await startHub(t);
  await h.founder();
  const s = h.machine('stranger');
  assert.equal((await s.state()).stage, 'join');
  assert.equal((await s.state()).members, undefined);
  assert.equal((await s.get('/api/board')).status, 401);
  assert.match((await s.get('/')).data, /Join/);
  assert.doesNotMatch((await s.get('/index.html')).data, /id="board"/);
});

test('the first machine joins with the setup code, which works only once', async (t) => {
  const h = await startHub(t);
  const code = h.hub.setupCode();
  const wrong = h.machine('x');
  assert.equal((await wrong.post('/api/hub/join', { name: 'x', setupCode: 'nope' })).status, 403);
  const first = h.machine('a');
  await first.post('/api/hub/join', { name: 'a', setupCode: code });
  assert.equal((await first.state()).stage, 'login');
  assert.equal((await h.machine('b').post('/api/hub/join', { name: 'b', setupCode: code })).status, 403);
});

test('a new machine waits until a member types its code', async (t) => {
  const h = await startHub(t);
  const a = await h.founder();
  const b = await h.pending('b');
  const { stage, code, device } = await b.state();
  assert.equal(stage, 'pending');
  const seen = (await a.state()).pending;
  assert.equal(seen[0].name, 'b');
  assert.doesNotMatch(JSON.stringify(seen), new RegExp(code));
  const bad = code === '000000' ? '111111' : '000000';
  assert.equal((await a.post('/api/hub/approve', { id: device.id, code: bad })).status, 403);
  assert.equal((await b.post('/api/hub/login', { token: 't' })).status, 401);
  assert.equal((await b.post('/api/hub/approve', { id: device.id, code })).status, 401);
  assert.equal((await a.post('/api/hub/approve', { id: device.id, code })).status, 200);
  assert.equal((await b.state()).stage, 'login');
});

test('five wrong codes cancel the request', async (t) => {
  const h = await startHub(t);
  const a = await h.founder();
  const b = await h.pending('b');
  const { code, device } = await b.state();
  const bad = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await a.post('/api/hub/approve', { id: device.id, code: bad });
  assert.equal((await a.post('/api/hub/approve', { id: device.id, code })).status, 404);
  assert.equal((await b.state()).stage, 'join');
});

test('a request expires after ten minutes', async (t) => {
  const h = await startHub(t);
  const a = await h.founder();
  await h.pending('b');
  h.tick(11 * 60 * 1000);
  assert.equal((await a.state()).pending.length, 0);
});

test('with three machines inside, two different members must approve', async (t) => {
  const h = await startHub(t);
  const a = await h.founder();
  const b = await h.admit('b', a);
  await h.admit('c', a);
  const d = await h.pending('d');
  const { code, device } = await d.state();
  await a.post('/api/hub/approve', { id: device.id, code });
  await a.post('/api/hub/approve', { id: device.id, code });
  assert.equal((await d.state()).stage, 'pending');
  await b.post('/api/hub/approve', { id: device.id, code });
  assert.equal((await d.state()).stage, 'login');
});

test('one member suspends; another can restore it, or make it permanent', async (t) => {
  const h = await startHub(t);
  const a = await h.founder();
  const b = await h.admit('b', a);
  const c = await h.admit('c', a);
  const id = await c.id();
  await a.post('/api/hub/suspend', { id });
  assert.equal((await c.state()).stage, 'suspended');
  assert.equal((await c.state()).members, undefined);
  assert.equal((await c.post('/api/hub/suspend', { id: await a.id() })).status, 401);
  assert.equal((await a.post('/api/hub/remove', { id })).status, 403);
  assert.equal((await b.post('/api/hub/restore', { id })).status, 200);
  assert.equal((await c.state()).stage, 'login');
  await a.post('/api/hub/suspend', { id });
  assert.equal((await b.post('/api/hub/remove', { id })).status, 200);
  assert.equal((await c.state()).stage, 'join');
});

test('members survive a restart; an edited log stops the server', async (t) => {
  const h = await startHub(t);
  const a = await h.founder();
  await h.admit('b', a);
  h.close();
  const again = await startHub(t, { dataDir: h.dir });
  const a2 = again.machine('a');
  a2.become(a);
  assert.equal((await a2.state()).members.length, 2);
  again.close();
  const file = path.join(h.dir, 'members.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.log[1].name = 'someone-else';
  fs.writeFileSync(file, JSON.stringify(data));
  const { createHub } = require('../hub');
  assert.throws(() => createHub({ config: require('../hub.config.example.json'), dataDir: h.dir, log: () => {} }), /log/i);
});

test('an unknown Host header and cross-site posts are refused', async (t) => {
  const h = await startHub(t);
  const status = await new Promise((ok) => http.get({ port: h.port, host: '127.0.0.1', path: '/', headers: { Host: 'evil.example' } }, (r) => { r.resume(); ok(r.statusCode); }));
  assert.equal(status, 421);
  const m = h.machine('m');
  assert.equal((await m.post('/api/hub/join', { name: 'm' }, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await m.post('/api/hub/join', { name: 'm' }, { origin: '' })).status, 403);
});

test('join requests are limited', async (t) => {
  const h = await startHub(t);
  const codes = [];
  for (let i = 0; i < 12; i++) codes.push((await h.machine('x').post('/api/hub/join', { name: 'x' })).status);
  assert.equal(codes[0], 200);
  assert.equal(codes[11], 429);
});
