'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHub, issue } = require('./helpers');

const MIN = 60 * 1000;
const tokens = () => ({ tokA: { id: 1, username: 'alice', issues: [issue(1, 'Alice work', 'alice')] }, tokB: { id: 2, username: 'bob' } });
async function alice(t) {
  const h = await startHub(t, { tokens: tokens(), config: { mode: 'public' } });
  const a = h.machine('a');
  assert.equal((await a.post('/api/hub/login', { token: 'tokA' })).status, 200);
  return { h, a };
}

test('stolen cookies stop working within 10 minutes', async (t) => {
  const { h, a } = await alice(t);
  const thief = h.machine('thief');
  thief.setCookies(a.cookies());
  h.tick(11 * MIN);
  assert.equal((await thief.raw('GET', '/api/board')).status, 401);
  assert.equal((await thief.prove()).status, 401);
  assert.doesNotMatch((await thief.raw('GET', '/')).data, /id="board"/);
  assert.equal((await thief.raw('GET', '/api/hub/state')).data.ends, undefined);
  // The real browser still holds the private key.
  assert.equal((await a.get('/api/board')).status, 200);
});

test('in a private hub, stolen cookies cannot manage machines either', async (t) => {
  const h = await startHub(t, { tokens: tokens() });
  const a = await h.founder();
  const b = await h.admit('b', a);
  const id = await b.id();
  const thief = h.machine('thief');
  thief.setCookies(a.cookies());
  h.tick(11 * MIN);
  assert.equal((await thief.raw('POST', '/api/hub/suspend', { id })).status, 401);
  assert.equal((await thief.raw('GET', '/api/hub/state')).data.members, undefined);
  assert.equal((await a.post('/api/hub/suspend', { id })).status, 200);
});

test('an open update stream is cut when the session is not renewed', async (t) => {
  const { h, a } = await alice(t);
  const stream = await a.stream();
  h.tick(11 * MIN);
  h.hub.sweep();
  const cut = (async () => { try { for await (const _ of stream.body); } catch { /* reset */ } return 'cut'; })();
  assert.equal(await Promise.race([cut, new Promise((ok) => setTimeout(ok, 2000, 'still open').unref())]), 'cut');
});

test('a proof works once, only for this site, and only for a short time', async (t) => {
  const { h, a } = await alice(t);
  const once = await a.proof();
  assert.equal((await a.raw('POST', '/api/hub/prove', once)).status, 200);
  assert.equal((await a.raw('POST', '/api/hub/prove', once)).status, 401);
  assert.equal((await a.raw('POST', '/api/hub/prove', await a.proof('https://evil.example'))).status, 401);
  const old = await a.proof();
  h.tick(3 * MIN);
  assert.equal((await a.raw('POST', '/api/hub/prove', old)).status, 401);
  assert.equal((await a.raw('POST', '/api/hub/prove', await a.proof(undefined, 'made.up.nonce'))).status, 401);
});

test('a token sent unsealed is refused', async (t) => {
  const h = await startHub(t, { tokens: tokens(), config: { mode: 'public' } });
  const m = h.machine('m');
  assert.equal((await m.raw('POST', '/api/hub/login', { token: 'tokA', ...(await m.proof()) })).status, 400);
});

test('a sealed token copied off the network is useless to another machine', async (t) => {
  const { h, a } = await alice(t);
  const copied = await a.sealToken('tokA');
  assert.doesNotMatch(JSON.stringify(copied), /tokA/);
  const thief = h.machine('thief');
  assert.equal((await thief.raw('POST', '/api/hub/login', { sealed: copied, ...(await thief.proof()) })).status, 400);
  // Nor can the thief claim the victim's public key without its private key.
  const { publicKey } = await a.proof();
  assert.equal((await thief.raw('POST', '/api/hub/login', { sealed: copied, ...(await thief.proof()), publicKey })).status, 401);
});

test('broken keys and seals get a plain refusal', async (t) => {
  const h = await startHub(t, { tokens: tokens(), config: { mode: 'public' } });
  const m = h.machine('m');
  for (const sealed of [null, 'x', {}, { key: 'AAAA', iv: 'AAAA', data: 'AAAA' }]) assert.equal((await m.raw('POST', '/api/hub/login', { sealed, ...(await m.proof()) })).status, 400);
  for (const publicKey of [null, 'x', { a: 1 }]) assert.equal((await m.raw('POST', '/api/hub/login', { sealed: {}, ...(await m.proof()), publicKey })).status, 401);
});
