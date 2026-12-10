const test = require('node:test');
const assert = require('node:assert/strict');
const { createBoard } = require('../board.js');
const Layout = require('../shared/layout.ts');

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

test('a page saved in an older format is replaced by the default page, and saving works', async () => {
  const old = { columns: {}, layout: { v: 2, sections: [{ type: 'board', x: 0, y: 0, w: 12, h: 8 }], columns: [{ id: 'mine', title: 'Mine' }] } };
  const saved = [];
  const board = createBoard({ config: { ...require('../hub.config.example.json'), gitlabUrl: 'http://gitlab.test', me: 'alice', live: false, localFolders: {}, draftsDir: null }, token: 'x', store: { load: () => old, save: (s) => saved.push(s) }, log() {}, logError() {} });
  const layout = Layout.defaultLayout('planner');
  const r = await call(board, 'POST', '/api/layout', { layout });
  board.stop();
  assert.equal(r.status, 200);
  assert.equal(r.data.layout.v, 3);
  assert.equal(saved.at(-1).layout.v, 3);
});
