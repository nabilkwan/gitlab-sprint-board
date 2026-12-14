const test = require('node:test');
const assert = require('node:assert/strict');
const { record, clean, HISTORY_MAX } = require('../history.js');
const Layout = require('../shared/layout.ts');
const { createBoard } = require('../board.js');
const { fakeGitlab, issue } = require('./helpers');

const DAY = 864e5;
const at = Date.parse('2026-12-13T17:00:00Z');
const kl = () => Layout.sanitize({ page: { root: { props: { timeZone: 'Asia/Kuala_Lumpur' } }, content: Layout.defaultLayout().page.content } });
const card = (id, auto, extra = {}) => ({ id, auto, column: auto, manual: false, backlog: false, ...extra });

test('a sync records how many cards each column has today, in the board time zone', () => {
  const { history, changed } = record(clean(null), [card('a', 'notStarted'), card('b', 'notStarted'), card('c', 'review')], kl(), at);
  assert.equal(changed, true);
  assert.deepEqual(history.days, [{ day: '2026-12-14', counts: { notStarted: 2, review: 1 } }]);
  const utc = record(clean(null), [card('a', 'notStarted')], Layout.defaultLayout(), at).history;
  assert.equal(utc.days[0].day, '2026-12-13');
});

test('each card keeps when it entered each column', () => {
  let h = record(clean(null), [card('a', 'notStarted')], kl(), at).history;
  h = record(h, [card('a', 'notStarted')], kl(), at + 60e3).history;
  h = record(h, [card('a', 'review')], kl(), at + 120e3).history;
  assert.deepEqual(h.cards.a, [['notStarted', new Date(at).toISOString()], ['review', new Date(at + 120e3).toISOString()]]);
  // A move by hand counts as where the card is.
  h = record(h, [card('a', 'review', { column: 'approved', manual: true })], kl(), at + 180e3).history;
  assert.deepEqual(h.cards.a.at(-1), ['approved', new Date(at + 180e3).toISOString()]);
  // Later the same day the counts are replaced, not added.
  assert.deepEqual(h.days, [{ day: '2026-12-14', counts: { approved: 1 } }]);
});

test('a sync that changes nothing says so, so nothing is saved', () => {
  const first = record(clean(null), [card('a', 'review')], kl(), at).history;
  const again = record(first, [card('a', 'review')], kl(), at + 60e3);
  assert.equal(again.changed, false);
  const nextDay = record(first, [card('a', 'review')], kl(), at + DAY);
  assert.equal(nextDay.changed, true);
  assert.deepEqual(nextDay.history.days.map((d) => d.day), ['2026-12-14', '2026-12-15']);
});

test('finished cards in the backlog are not counted or followed', () => {
  const { history } = record(clean(null), [card('a', 'approved', { backlog: true }), card('b', 'approved')], kl(), at);
  assert.deepEqual(history.days[0].counts, { approved: 1 });
  assert.deepEqual(Object.keys(history.cards), ['b']);
});

test('history keeps 90 days, and the column a card is in now however long it has been there', () => {
  const old = new Date(at - 95 * DAY).toISOString();
  const recent = new Date(at - 10 * DAY).toISOString();
  const start = clean({
    v: 1,
    days: [{ day: '2026-09-01', counts: { review: 3 } }, { day: '2026-12-01', counts: { review: 1 } }],
    cards: { still: [['notStarted', old]], moved: [['notStarted', old], ['review', recent]], gone: [['review', old]] },
  });
  const { history } = record(start, [card('still', 'notStarted'), card('moved', 'review')], kl(), at);
  assert.deepEqual(history.days.map((d) => d.day), ['2026-12-01', '2026-12-14']);
  assert.deepEqual(history.cards.still, [['notStarted', old]]);
  assert.deepEqual(history.cards.moved, [['review', recent]]);
  assert.equal(history.cards.gone, undefined);
});

test('history never grows past its size limit, and keeps where today\'s cards are', () => {
  const cards = {};
  for (let i = 0; i < 3000; i++) cards[`i:demo/app#${i}`] = Array.from({ length: 6 }, (_, j) => [j % 2 ? 'review' : 'inProgress', new Date(at - (80 - j) * DAY).toISOString()]);
  const now = Array.from({ length: 50 }, (_, i) => card(`i:demo/app#${i}`, 'approved'));
  const { history } = record(clean({ v: 1, days: [], cards }), now, kl(), at);
  assert.ok(JSON.stringify(history).length <= HISTORY_MAX, `${JSON.stringify(history).length} bytes`);
  for (const c of now) assert.deepEqual(history.cards[c.id].at(-1), ['approved', new Date(at).toISOString()]);
});

test('broken saved history is replaced with an empty one', () => {
  for (const bad of [null, 'x', [], { v: 1, days: 'x', cards: [] }, { v: 1, days: [{ day: 'nope', counts: {} }], cards: { a: [['review', 'not a date']] } }]) {
    const h = clean(bad);
    assert.deepEqual(h.days, []);
    assert.deepEqual(Object.keys(h.cards), []);
  }
  const ok = clean({ v: 1, days: [{ day: '2026-12-01', counts: { review: 2, bad: -1, '__proto__': 1 } }], cards: { a: [['review', '2026-12-01T00:00:00.000Z']] } });
  assert.deepEqual(ok.days, [{ day: '2026-12-01', counts: { review: 2 } }]);
});

// Calls one board endpoint the way the servers do, without a network.
function call(board, method, path, body) {
  return new Promise((resolve, reject) => {
    let status = 0;
    let out = '';
    const res = { headersSent: false, writeHead: (s) => { status = s; res.headersSent = true; }, write: (x) => { out += x; }, end: (x) => { if (x) out += x; resolve({ status, data: JSON.parse(out || 'null') }); }, setHeader() {} };
    const req = { method, headers: { host: 'board.test', origin: 'http://board.test', 'content-type': 'application/json' }, on() {}, async* [Symbol.asyncIterator]() { if (body) yield JSON.stringify(body); } };
    board.handleApi(req, res, new URL(path, 'http://board.test')).catch(reject);
  });
}

test('the board saves history apart from its state, and shows it at /api/history', async (t) => {
  const gitlab = await fakeGitlab({ tokA: { id: 1, username: 'alice', issues: [issue(1, 'One', 'bob'), issue(2, 'Two', 'bob')] } });
  t.after(gitlab.close);
  const saved = [];
  const histories = [];
  const board = createBoard({
    config: { ...require('../hub.config.example.json'), gitlabUrl: gitlab.url, me: 'alice', live: false, localFolders: {}, draftsDir: null },
    token: 'tokA',
    store: { load: () => null, save: (s) => saved.push(s), loadHistory: () => null, saveHistory: (h) => histories.push(h) },
    log() {}, logError() {},
  });
  t.after(() => board.stop());
  assert.equal((await call(board, 'GET', '/api/board')).status, 200);
  assert.equal(histories.length, 1);
  assert.deepEqual(histories[0].days[0].counts, { notStarted: 2 });
  assert.match(histories[0].days[0].day, /^\d{4}-\d{2}-\d{2}$/);
  for (const s of saved) assert.equal(s.history, undefined);
  const r = await call(board, 'GET', '/api/history');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.days, histories[0].days);
  assert.equal(r.data.timeZone, 'UTC');
  // A second sync with nothing new saves nothing.
  await call(board, 'GET', '/api/board?refresh=1');
  assert.equal(histories.length, 1);
});

test('a store without a history place still runs the board', async (t) => {
  const gitlab = await fakeGitlab({ tokA: { id: 1, username: 'alice', issues: [issue(1, 'One', 'bob')] } });
  t.after(gitlab.close);
  const board = createBoard({
    config: { ...require('../hub.config.example.json'), gitlabUrl: gitlab.url, me: 'alice', live: false, localFolders: {}, draftsDir: null },
    token: 'tokA', store: { load: () => null, save() {} }, log() {}, logError() {},
  });
  t.after(() => board.stop());
  assert.equal((await call(board, 'GET', '/api/board')).status, 200);
  assert.deepEqual((await call(board, 'GET', '/api/history')).data.days.length, 1);
});

test('moving a card by hand is recorded at once, not at the next sync', async (t) => {
  const gitlab = await fakeGitlab({ tokA: { id: 1, username: 'alice', issues: [issue(1, 'One', 'bob')] } });
  t.after(gitlab.close);
  const histories = [];
  const board = createBoard({
    config: { ...require('../hub.config.example.json'), gitlabUrl: gitlab.url, me: 'alice', live: false, localFolders: {}, draftsDir: null },
    token: 'tokA', store: { load: () => null, save() {}, loadHistory: () => null, saveHistory: (h) => histories.push(h) }, log() {}, logError() {},
  });
  t.after(() => board.stop());
  const c = (await call(board, 'GET', '/api/board')).data.cards[0];
  assert.equal((await call(board, 'POST', '/api/move', { cardId: c.id, column: 'review', auto: c.auto })).status, 200);
  assert.deepEqual(histories.at(-1).cards[c.id].map((m) => m[0]), ['notStarted', 'review']);
});
