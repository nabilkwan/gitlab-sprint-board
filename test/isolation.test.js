'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startHub, issue, note } = require('./helpers');

const alice = () => ({ id: 1, username: 'alice', issues: [issue(1, 'Alice work', 'alice')] });
const bob = (extra) => ({ id: 2, username: 'bob', issues: [issue(2, 'Bob work', 'bob')], ...extra });
async function visitor(h, token) {
  const m = h.machine(token);
  assert.equal((await m.post('/api/hub/login', { token })).status, 200);
  return m;
}
// Processor time, all threads included: unlike the clock, it stays about the same when the machine is busy.
const cpuOf = async (fn) => { const t = process.cpuUsage(); const r = await fn(); const { user, system } = process.cpuUsage(t); return { r, ms: Math.round((user + system) / 1000) }; };

for (const [name, body] of [['<', '<'.repeat(200e3)], ['![', '!['.repeat(100e3)]]) {
  test(`a comment of 200 KB of "${name}" does not slow the board down`, async (t) => {
    const h = await startHub(t, { tokens: { tokB: bob({ notes: [note(body)] }) }, config: { mode: 'public' } });
    const b = await visitor(h, 'tokB');
    const { r, ms } = await cpuOf(() => b.get('/api/board'));
    assert.equal(r.status, 200);
    assert.ok(ms < 5000, `${ms} ms of processor time`);
  });
}

test('a frozen board is stopped, and other people never notice', async (t) => {
  // A slow pattern stands in for any bug that makes one board hang.
  const h = await startHub(t, {
    tokens: { tokA: alice(), tokB: bob({ notes: [note('x', `${'a'.repeat(45)}!`)] }) },
    config: { mode: 'public', botPattern: '^(a+)+$', hangSeconds: 8 },
  });
  const a = await visitor(h, 'tokA');
  const b = await visitor(h, 'tokB');
  assert.equal((await a.get('/api/board')).status, 200);
  let stopped = false;
  const stuck = b.get('/api/board').then((r) => { stopped = true; return r; });
  // Alice keeps getting answers from GitLab for as long as Bob's board is stuck.
  let answers = 0;
  while (!stopped) {
    const r = await a.get('/api/board?refresh=1');
    assert.equal(r.data.cards?.[0].title, 'Alice work', JSON.stringify(r).slice(0, 200));
    if (!stopped) answers++;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  assert.ok(answers >= 3, `${answers} answers while the other board was stuck`);
  assert.equal((await stuck).status, 502);
  assert.equal(h.hub.openWorlds(), 1);
});

test('a board that runs out of memory is stopped alone, and not restarted forever', async (t) => {
  const h = await startHub(t, { tokens: { tokA: alice(), tokB: bob({ huge: true }) }, config: { mode: 'public', worldMemoryMb: 32 } });
  const a = await visitor(h, 'tokA');
  const b = await visitor(h, 'tokB');
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push((await b.get('/api/board')).status);
  assert.deepEqual(seen, [502, 502, 502, 429]);
  assert.equal((await a.get('/api/board')).data.cards[0].title, 'Alice work');
});

test("a visitor cannot fill the server's memory with made-up card moves", async (t) => {
  const h = await startHub(t, { tokens: { tokA: alice() }, config: { mode: 'public' } });
  const a = await visitor(h, 'tokA');
  for (let i = 0; i < 40; i++) await a.post('/api/hide', { cardId: `${i}${'x'.repeat(50e3)}`, on: true });
  assert.ok(JSON.stringify((await a.get('/api/hub/world')).data).length < 50e3);
});

test('uploaded files are not left in the browser cache', async (t) => {
  const h = await startHub(t, { tokens: { tokA: alice() }, config: { mode: 'public' } });
  await visitor(h, 'tokA').then(async (a) => {
    const res = await fetch(`${h.origin}/api/upload/7/${'a'.repeat(32)}/x.png`, { headers: { cookie: a.cookie() } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /no-store/);
  });
});

test('an invite code, when set, is needed to sign in', async (t) => {
  const h = await startHub(t, { tokens: { tokA: alice() }, config: { mode: 'public', inviteCode: 'let-me-in' } });
  const m = h.machine('x');
  assert.equal((await m.state()).invite, true);
  assert.doesNotMatch(JSON.stringify(await m.state()), /let-me-in/);
  assert.equal((await m.post('/api/hub/login', { token: 'tokA' })).status, 403);
  assert.equal((await m.post('/api/hub/login', { token: 'tokA', invite: 'nope' })).status, 403);
  assert.equal((await m.post('/api/hub/login', { token: 'tokA', invite: 'let-me-in' })).status, 200);
});

test('changing IPv6 address within one network does not reset the limits', async (t) => {
  const h = await startHub(t, { config: { mode: 'public', proxy: true } });
  const origin = h.origin.replace('http:', 'https:');
  let last;
  for (let i = 1; i < 13; i++) last = await h.machine('x').post('/api/hub/login', { token: 'nope' }, { origin, 'x-forwarded-for': `2600:1:2:3::${i}` });
  assert.equal(last.status, 429);
});

test('a malformed address gets an answer, not a hang', async (t) => {
  const h = await startHub(t);
  const status = await new Promise((ok, no) => {
    const req = http.get({ port: h.port, host: '127.0.0.1', path: '//', timeout: 2000 }, (r) => { r.resume(); ok(r.statusCode); });
    req.on('timeout', () => { req.destroy(); no(new Error('hang')); });
  });
  assert.equal(status, 400);
});
