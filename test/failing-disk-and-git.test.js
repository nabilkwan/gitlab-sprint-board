'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createBoard } = require('../board.js');
const { fakeGitlab, issue, startHub } = require('./helpers');

// Calls one board endpoint the way the servers do, without a network.
function call(board, method, url, body) {
  return new Promise((resolve) => {
    let status = 0;
    let out = '';
    const res = { headersSent: false, writeHead: (s) => { status = s; res.headersSent = true; }, write: (x) => { out += x; }, end: (x) => { if (x) out += x; resolve({ status, data: JSON.parse(out || 'null') }); }, setHeader() {} };
    const req = { method, headers: { host: 'board.test', origin: 'http://board.test', 'content-type': 'application/json' }, on() {}, async* [Symbol.asyncIterator]() { if (body) yield JSON.stringify(body); } };
    board.handleApi(req, res, new URL(url, 'http://board.test')).catch((e) => resolve({ status: e.status || 500, error: e }));
  });
}

async function setup(t, { store = {}, localFolders = {}, issues = [issue(1, 'One', 'bob')] } = {}) {
  const person = { id: 1, username: 'alice', issues };
  const gitlab = await fakeGitlab({ tokA: person });
  t.after(gitlab.close);
  const logs = [];
  const board = createBoard({
    config: { ...require('../hub.config.example.json'), gitlabUrl: gitlab.url, me: 'alice', live: false, localFolders, draftsDir: null },
    token: 'tokA', store: { load: () => null, save() {}, ...store },
    log: (...a) => logs.push(a.join(' ')), logError: (...a) => logs.push(a.join(' ')),
  });
  t.after(() => board.stop());
  return { board, logs, person };
}

// Puts a stand-in `git` first on the PATH; script is the body of a shell script run in dir.
function fakeGit(t, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-'));
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\ncd '${dir}'\n${script}\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${dir}:${before}`;
  t.after(() => { process.env.PATH = before; fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}
const until = async (ok, what) => {
  for (const end = Date.now() + 20e3; Date.now() < end;) { if (ok()) return; await new Promise((r) => setTimeout(r, 20)); }
  assert.fail(`gave up waiting: ${what}`);
};

test('the board answers other requests while git is still looking for a branch', async (t) => {
  // This git finds the branch only once the board has answered something else.
  const dir = fakeGit(t, 'touch started; while [ ! -f go ]; do sleep 0.05; done; echo 1-login');
  const { board } = await setup(t, { localFolders: { 'demo/app': dir } });
  const loading = call(board, 'GET', '/api/board');
  await until(() => fs.existsSync(path.join(dir, 'started')), 'git to start');
  assert.equal((await call(board, 'GET', '/api/history')).status, 200);
  fs.writeFileSync(path.join(dir, 'go'), '');
  const card = (await loading).data.cards[0];
  assert.equal(card.auto, 'inProgress');
  assert.match(card.reason, /1-login \(local\)/);
});

test('a git that is too slow keeps the branch it found last time', async (t) => {
  const dir = fakeGit(t, 'if [ -f slow ]; then exec sleep 30; fi; echo 1-login');
  const { board } = await setup(t, { localFolders: { 'demo/app': dir } });
  assert.equal((await call(board, 'GET', '/api/board')).data.cards[0].auto, 'inProgress');
  fs.writeFileSync(path.join(dir, 'slow'), '');
  assert.equal((await call(board, 'GET', '/api/board?refresh=1')).data.cards[0].auto, 'inProgress');
});

test('a failing git only means no local branch', async (t) => {
  const dir = fakeGit(t, 'exit 128');
  const { board } = await setup(t, { localFolders: { 'demo/app': dir } });
  const r = await call(board, 'GET', '/api/board');
  assert.equal(r.status, 200);
  assert.equal(r.data.cards[0].auto, 'notStarted');
});

test('git is asked once per folder in a sync, however many cards need it', async (t) => {
  const dir = fakeGit(t, 'echo x >> calls; echo 1-login; echo 12-other; echo 3-search');
  const { board } = await setup(t, { localFolders: { 'demo/app': dir }, issues: [issue(1, 'One', 'bob'), issue(2, 'Two', 'bob'), issue(3, 'Three', 'bob')] });
  const cards = (await call(board, 'GET', '/api/board')).data.cards;
  const auto = Object.fromEntries(cards.map((c) => [c.title, c.auto]));
  assert.deepEqual(auto, { One: 'inProgress', Two: 'notStarted', Three: 'inProgress' });
  assert.equal(fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n').length, 1);
});

for (const [how, fail] of [['throws', () => { throw new Error('disk full'); }], ['rejects', () => Promise.reject(new Error('disk full'))]]) {
  test(`a history save that ${how} is logged once and tried again at the next sync`, async (t) => {
    let full = true;
    const saved = [];
    const { board, logs } = await setup(t, { store: { loadHistory: () => null, saveHistory: (h) => { if (full) return fail(); saved.push(h); } } });
    const sync = () => board.refreshAll('timer');
    assert.equal((await call(board, 'GET', '/api/board')).status, 200);
    await sync();
    await sync();
    const about = () => logs.filter((l) => /[Hh]istory/.test(l));
    assert.equal(about().length, 1, about().join('\n'));
    assert.match(about()[0], /disk full/);
    full = false;
    // Nothing on the board changed, but the earlier save is still owed.
    await sync();
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].days[0].counts, { notStarted: 1 });
    await sync();
    assert.equal(saved.length, 1, 'saved once, then left alone');
    assert.equal(about().length, 2, 'says once that saving works again');
  });
}

test("a hub that can't write one board's history keeps every board running, and saves it later", async (t) => {
  const tokens = { tokA: { id: 1, username: 'alice', issues: [issue(1, 'Alice work', 'alice')] }, tokB: { id: 2, username: 'bob', issues: [issue(2, 'Bob work', 'bob')] } };
  const h = await startHub(t, { tokens });
  const errors = t.mock.method(console, 'error', () => {});
  const a = await h.founder();
  assert.equal((await a.post('/api/hub/login', { token: 'tokA' })).status, 200);
  const b = await h.admit('second', a);
  assert.equal((await b.post('/api/hub/login', { token: 'tokB' })).status, 200);
  // A folder where Alice's file should go makes every write fail.
  const folder = path.join(h.dir, 'worlds', new URL(h.gitlab).host.replace(':', '_'), '1');
  fs.mkdirSync(path.join(folder, 'history.json', 'x'), { recursive: true });
  assert.equal((await a.get('/api/board')).data.cards[0].title, 'Alice work');
  await until(() => errors.mock.callCount() > 0, 'the failed write to be logged');
  assert.equal((await b.get('/api/board')).data.cards[0].title, 'Bob work');
  fs.rmSync(path.join(folder, 'history.json'), { recursive: true });
  assert.equal((await a.get('/api/board?refresh=1')).status, 200);
  await until(() => fs.existsSync(path.join(folder, 'history.json')), 'the history to be saved');
});
