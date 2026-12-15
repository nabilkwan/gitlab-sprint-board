'use strict';
// Runs one person's board in its own thread (see worlds.js), with its own memory limit, so a board that hangs or
// runs out of memory can be stopped without touching anyone else's. Requests and replies arrive as messages.
const { parentPort, workerData } = require('node:worker_threads');
const { Readable } = require('node:stream');
const { createBoard } = require('./board');
const { createSites } = require('./sites');
const { cleanState } = require('./store');

const { config, token, state, history } = workerData;
const saves = []; // history saves the main thread hasn't answered yet, oldest first
const board = createBoard({
  config,
  token,
  store: {
    load: () => state,
    save: (s) => parentPort.postMessage({ type: 'save', state: cleanState(s) }),
    loadHistory: () => history,
    saveHistory: (h) => new Promise((ok, no) => { saves.push({ ok, no }); parentPort.postMessage({ type: 'history', history: h }); }),
  },
  // The server owner's log shouldn't show what other people work on.
  log: () => {},
  logError: () => {},
  onUnauthorized: () => parentPort.postMessage({ type: 'unauthorized' }),
  checkRedirect: createSites({ config }).checkRedirect,
});

const requests = new Map();

async function handle({ id, method, url, headers, body }) {
  const post = (type, extra) => parentPort.postMessage({ type, id, ...extra });
  const req = Object.assign(Readable.from(body ? [body] : []), { method, headers });
  req.on('error', () => {});
  const res = {
    headersSent: false,
    writeHead(status, h) { this.headersSent = true; post('head', { status, headers: h }); },
    write(chunk) { post('data', { chunk }); },
    end(chunk) { requests.delete(id); post('end', { chunk }); },
  };
  requests.set(id, req);
  try {
    await board.handleApi(req, res, new URL(url, 'http://x'));
  } catch (e) {
    requests.delete(id);
    post('fail', { status: e.status, message: e.message });
  }
}

parentPort.on('message', (m) => {
  if (m.type === 'ping') parentPort.postMessage({ type: 'pong' });
  else if (m.type === 'request') handle(m);
  else if (m.type === 'historySaved') { const s = saves.shift(); if (m.error) s.no(new Error(m.error)); else s.ok(); }
  else if (m.type === 'close') { requests.get(m.id)?.emit('close'); requests.delete(m.id); }
});
board.start();
