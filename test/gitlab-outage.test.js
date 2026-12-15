'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createBoard } = require('../board.js');
const { fakeGitlab, issue } = require('./helpers');

const S = 1000;

// Calls one board endpoint the way the servers do, without a network.
function call(board, method, path, body) {
  return new Promise((resolve, reject) => {
    let status = 0;
    let out = '';
    const res = { headersSent: false, writeHead: (s) => { status = s; res.headersSent = true; }, write: (x) => { out += x; }, end: (x) => { if (x) out += x; resolve({ status, data: JSON.parse(out || 'null') }); }, setHeader() {} };
    const req = { method, headers: { host: 'board.test', origin: 'http://board.test', 'content-type': 'application/json' }, on() {}, async* [Symbol.asyncIterator]() { if (body) yield JSON.stringify(body); } };
    board.handleApi(req, res, new URL(path, 'http://board.test')).catch((e) => resolve({ status: e.status || 500, error: e }));
  });
}

// A board on a fake GitLab whose health the test switches, with a clock the test moves.
async function setup(t, { gitlabUrl } = {}) {
  const health = { fault: null };
  const gitlab = await fakeGitlab({ tokA: { id: 1, username: 'alice', issues: [issue(1, 'One', 'bob')] } }, { fault: () => health.fault });
  t.after(gitlab.close);
  const clock = { t: Date.parse('2026-12-14T10:00:00Z') };
  const logs = [];
  const board = createBoard({
    config: { ...require('../hub.config.example.json'), gitlabUrl: gitlabUrl || gitlab.url, me: 'alice', live: false, localFolders: {}, draftsDir: null },
    token: 'tokA',
    store: { load: () => null, save() {} },
    log: (...a) => logs.push(a.join(' ')),
    logError: (...a) => logs.push(a.join(' ')),
    now: () => clock.t,
    random: () => 1,
  });
  t.after(() => board.stop());
  return { gitlab, health, clock, logs, board };
}

const tryRefresh = (board) => board.refreshAll('timer').then(() => 'ok', (e) => e);

test('while GitLab is down, background syncs wait instead of calling it at a fixed pace', async (t) => {
  const { gitlab, health, clock, board } = await setup(t);
  health.fault = { status: 503 };
  assert.ok(await tryRefresh(board) instanceof Error);
  const after1 = gitlab.hits;
  // The timer, the quick check and a live rebuild all hold back during the 10-second wait.
  const waiting = await tryRefresh(board);
  assert.equal(waiting.waiting, true);
  await assert.rejects(board.quickCheck(), (e) => e.waiting === true);
  await assert.rejects(board.refreshAll('live'), (e) => e.waiting === true);
  assert.equal(gitlab.hits, after1, 'no calls while waiting');
  clock.t += 10 * S;
  assert.ok(await tryRefresh(board) instanceof Error);
  const after2 = gitlab.hits;
  assert.ok(after2 > after1, 'one try after the wait');
  // The next wait is 20 seconds, not 10.
  clock.t += 10 * S;
  assert.equal((await tryRefresh(board)).waiting, true);
  assert.equal(gitlab.hits, after2);
  clock.t += 10 * S;
  await tryRefresh(board);
  assert.ok(gitlab.hits > after2);
});

test('pressing Sync tries GitLab at once, even during a wait', async (t) => {
  const { gitlab, health, board } = await setup(t);
  health.fault = { status: 502 };
  await tryRefresh(board);
  const before = gitlab.hits;
  await call(board, 'GET', '/api/board?refresh=1');
  assert.ok(gitlab.hits > before);
});

test('GitLab coming back opens the gate and resets the waits', async (t) => {
  const { gitlab, health, clock, logs, board } = await setup(t);
  health.fault = { status: 500 };
  await tryRefresh(board);
  clock.t += 10 * S;
  await tryRefresh(board);
  health.fault = null;
  clock.t += 20 * S;
  assert.equal(await tryRefresh(board), 'ok');
  const before = gitlab.hits;
  assert.equal(await tryRefresh(board), 'ok', 'no wait after a success');
  assert.ok(gitlab.hits > before);
  assert.equal(logs.filter((l) => /GitLab isn't answering/.test(l)).length, 1, 'down logged once');
  assert.equal(logs.filter((l) => /GitLab is back after 30s, 2 failed tries/.test(l)).length, 1, 'back logged once');
  assert.equal(logs.filter((l) => /Refresh \(timer\) failed/.test(l)).length, 0, 'no line per failed try');
});

test("GitLab's Retry-After sets a longer wait", async (t) => {
  const { gitlab, health, clock, board } = await setup(t);
  health.fault = { status: 429, headers: { 'Retry-After': '120' } };
  await tryRefresh(board);
  const before = gitlab.hits;
  clock.t += 100 * S;
  assert.equal((await tryRefresh(board)).waiting, true);
  assert.equal(gitlab.hits, before);
  clock.t += 20 * S;
  await tryRefresh(board);
  assert.ok(gitlab.hits > before);
});

test('a GitLab that refuses connections counts as down too', async (t) => {
  const closed = http.createServer();
  await new Promise((ok) => closed.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${closed.address().port}`;
  closed.close();
  const { board } = await setup(t, { gitlabUrl: url });
  assert.ok(await tryRefresh(board) instanceof Error);
  assert.equal((await tryRefresh(board)).waiting, true);
});

test('a missing item is not an outage', async (t) => {
  const { health, board } = await setup(t);
  health.fault = { status: 404 };
  await tryRefresh(board);
  assert.notEqual((await tryRefresh(board)).waiting, true);
});

test('a page load during a wait answers at once without calling GitLab', async (t) => {
  const { gitlab, health, board } = await setup(t);
  health.fault = { status: 503 };
  await tryRefresh(board);
  const before = gitlab.hits;
  const r = await call(board, 'GET', '/api/board');
  assert.equal(r.status, 503);
  assert.equal(gitlab.hits, before);
});

// A board that loaded once, then lost GitLab, with its cached board past its time limit.
async function loadedThenDown(t) {
  const s = await setup(t);
  const first = await call(s.board, 'GET', '/api/board');
  assert.equal(first.status, 200);
  assert.equal(first.data.outage, null);
  s.health.fault = { status: 503 };
  await tryRefresh(s.board);
  s.clock.t += 5 * 60 * S;
  return { ...s, first };
}

test('during an outage a page load gets the last good board, its age and the next try', async (t) => {
  const { gitlab, board, first } = await loadedThenDown(t);
  const r = await call(board, 'GET', '/api/board');
  assert.equal(r.status, 200);
  assert.equal(r.data.cards[0].title, 'One');
  assert.equal(r.data.generatedAt, first.data.generatedAt, 'the old board, with its own time');
  assert.ok(r.data.outage.since, 'when GitLab stopped answering');
  assert.equal(typeof r.data.outage.retryInSeconds, 'number');
  assert.ok(r.data.outage.retryInSeconds >= 0);
  // That load was the one try after the wait; the next one waits again.
  const hits = gitlab.hits;
  const again = await call(board, 'GET', '/api/board');
  assert.equal(again.status, 200);
  assert.equal(gitlab.hits, hits);
  assert.ok(again.data.outage.retryInSeconds > 0);
});

test('Sync during an outage still answers with the last good board', async (t) => {
  const { board } = await loadedThenDown(t);
  const r = await call(board, 'GET', '/api/board?refresh=1');
  assert.equal(r.status, 200);
  assert.equal(r.data.cards[0].title, 'One');
  assert.ok(r.data.outage);
});

test('a change that needs a rebuild keeps the last good board during an outage', async (t) => {
  const { board } = await loadedThenDown(t);
  const c = (await call(board, 'GET', '/api/board')).data.cards[0];
  // Splitting asks for a rebuild, which can't happen now.
  assert.equal((await call(board, 'POST', '/api/split', { type: 'issue', ref: c.issues[0].ref, on: true })).status, 200);
  const r = await call(board, 'GET', '/api/board');
  assert.equal(r.status, 200);
  assert.equal(r.data.cards.length, 1);
});

test('once GitLab is back the outage note goes away', async (t) => {
  const { health, clock, board } = await loadedThenDown(t);
  health.fault = null;
  clock.t += 10 * 60 * S;
  const r = await call(board, 'GET', '/api/board?refresh=1');
  assert.equal(r.status, 200);
  assert.equal(r.data.outage, null);
});
