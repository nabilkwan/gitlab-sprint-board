// One person's private board. Cloudflare runs each one separately, with its own memory, storage and timer.
// Storage only ever holds encrypted data and the time to wipe it.
import { DurableObject } from 'cloudflare:workers';
import { createBoard } from '../../board.js';
import { cleanState } from '../../store.js';
import History from '../../history.js';
import { LAYOUT_MAX } from '../../http.js';
import defaults from '../../hub.config.example.json';
import { deriveKey, open, seal } from './crypto.js';
import { appFor, renew, revoke } from './oauth.js';

const FULL_REFRESH_MS = 2 * 60 * 1000;
const MAX_BODY = 64 * 1024;
const MAX_IMPORT = 1024 * 1024;

const error = (status, message) => Object.assign(new Error(message), { status });
const json = (status, data, headers) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });

export class World extends DurableObject {
  // While in use: { key, session, saved, board, usedAt, fullAt, syncOk }. The session holds the plain GitLab tokens.
  mem = null;
  opening = null;
  saving = Promise.resolve();

  async create(secret, session, ends) {
    const key = await deriveKey(this.env, secret, 'data');
    await this.ctx.storage.put({ sealed: await seal(key, session), ends });
    await this.ctx.storage.setAlarm(ends);
  }

  async gitlab(secret) { return (await this.unlock(secret))?.session.gitlab || null; }

  // Opens the saved data with the browser's secret, or returns null if this visit doesn't exist or has ended.
  async unlock(secret) {
    if (this.mem && Date.now() < this.mem.ends) return this.mem;
    this.opening ||= this.load(secret).finally(() => { this.opening = null; });
    return this.opening;
  }
  async load(secret) {
    const stored = await this.ctx.storage.get(['sealed', 'ends', 'world', 'history']);
    const ends = stored.get('ends');
    if (!ends) return null;
    if (Date.now() >= ends) { await this.wipe(); return null; }
    const key = await deriveKey(this.env, secret, 'data');
    const m = { key, ends, session: await open(key, stored.get('sealed')), saved: stored.has('world') ? await open(key, stored.get('world')) : null, history: stored.has('history') ? await open(key, stored.get('history')) : null, usedAt: Date.now(), fullAt: 0, syncOk: true };
    this.openBoard(m);
    this.mem = m;
    await this.ctx.storage.setAlarm(Math.min(ends, Date.now() + 1000));
    return m;
  }

  openBoard(m) {
    m.board?.stop();
    m.board = createBoard({
      config: { ...defaults, gitlabUrl: m.session.gitlab, me: m.session.username, live: false, hosted: true, localFolders: {}, draftsDir: null, uploadCacheMb: 5, maxReplyMb: 10 },
      auth: () => ({ Authorization: `Bearer ${m.session.tokens.access}` }),
      // History has its own stored value: with the page, one value could pass Cloudflare's 128 KB limit.
      store: { load: () => m.saved, save: (s) => this.saveWorld(m, s), loadHistory: () => m.history, saveHistory: (h) => { m.history = History.clean(h); this.put(m, 'history', m.history); } },
      log: () => {},
      logError: () => {},
      onUnauthorized: () => { if (this.mem === m) this.ctx.waitUntil(this.wipe()); },
    });
  }

  saveWorld(m, state) {
    m.saved = cleanState(state);
    this.put(m, 'world', m.saved);
  }
  // Saves in order, and never after a wipe.
  put(m, name, value) {
    this.saving = this.saving.then(async () => {
      const sealed = await seal(m.key, value);
      if (this.mem === m) await this.ctx.storage.put(name, sealed);
    }).catch((e) => console.error('Save failed:', e.message));
    this.ctx.waitUntil(this.saving);
    return this.saving;
  }

  async freshToken(m) {
    if (Date.now() < m.session.tokens.renewAt) return;
    m.renewing ||= (async () => {
      const app = appFor(this.env, m.session.gitlab);
      if (!app) { await this.wipe(); throw error(401, 'Sign in again'); }
      try {
        m.session.tokens = await renew(app, m.session.tokens.refresh, m.session.callback);
      } catch (e) {
        if (e.refused) { await this.wipe(); throw error(401, 'Sign in again'); }
        // GitLab may just be down for a moment: carry on while the current token lasts.
        if (Date.now() >= m.session.tokens.endsAt) throw error(502, "Can't reach GitLab");
        return;
      }
      // Wiped meanwhile: the new tokens must not outlive the visit.
      if (this.mem !== m) { await revoke(app, m.session.tokens); throw error(401, 'Sign in again'); }
      await this.put(m, 'sealed', m.session);
    })().finally(() => { m.renewing = null; });
    return m.renewing;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const m = await this.unlock(request.headers.get('X-Secret'));
    if (!m) return json(401, { error: 'Sign in first' });
    m.usedAt = Date.now();
    try {
      const body = request.method === 'POST' ? await this.readBody(request, url.pathname === '/api/hub/world' ? MAX_IMPORT : url.pathname === '/api/layout' ? LAYOUT_MAX : MAX_BODY) : '';
      if (url.pathname.startsWith('/api/hub/')) return await this.hub(m, request.method, url.pathname, body);
      await this.freshToken(m);
      return await this.boardRequest(m, request, url, body);
    } catch (e) {
      const status = e.status >= 400 && e.status < 500 ? e.status : 502;
      return json(status, { error: e.status ? e.message : 'Something went wrong' });
    }
  }

  async readBody(request, max) {
    const chunks = [];
    let size = 0;
    for await (const c of request.body || []) { size += c.length; if (size > max) throw error(413, 'Too large'); chunks.push(c); }
    return Buffer.concat(chunks).toString('utf8');
  }

  async hub(m, method, path, body) {
    if (method === 'GET' && path === '/api/hub/state') return json(200, { stage: 'ready', username: m.session.username, gitlab: m.session.gitlab, ends: new Date(m.ends).toISOString(), syncOk: m.syncOk });
    if (method === 'GET' && path === '/api/hub/world') return json(200, { app: 'sprint-board', version: 1, gitlab: m.session.gitlab, state: cleanState(m.saved || {}) }, { 'Content-Disposition': 'attachment; filename="sprint-board.json"' });
    if (method === 'POST' && path === '/api/hub/logout') { await this.wipe(); return json(200, { ok: true }); }
    if (method === 'POST' && path === '/api/hub/world') {
      let file = null;
      try { file = JSON.parse(body); } catch { /* refused below */ }
      if (file?.app !== 'sprint-board' || file.version !== 1 || !file.state || typeof file.state !== 'object') throw error(400, "That isn't a Sprint Board world file.");
      if (file.gitlab !== m.session.gitlab) throw error(400, 'That world belongs to a different GitLab.');
      m.saved = cleanState(file.state);
      await this.put(m, 'world', m.saved);
      this.openBoard(m);
      return json(200, { ok: true });
    }
    return json(404, { error: 'not found' });
  }

  // board.js speaks Node's request/response style; this translates.
  boardRequest(m, request, url, body) {
    return new Promise((resolve, reject) => {
      let out;
      let over = false;
      const onClose = [];
      const finish = () => {
        if (over) return;
        over = true;
        for (const f of onClose) f();
      };
      const stream = new ReadableStream({ start(c) { out = c; }, cancel: finish });
      const bytes = (x) => (typeof x === 'string' ? new TextEncoder().encode(x) : new Uint8Array(x));
      const res = {
        writeHead: (status, headers) => resolve(new Response(stream, { status, headers: Object.fromEntries(Object.entries(headers).filter(([k]) => !['Connection', 'Content-Length'].includes(k)).map(([k, v]) => [k, String(v)])) })),
        write: (x) => { if (!over) try { out.enqueue(bytes(x)); } catch { finish(); } },
        end: (x) => { if (x !== undefined) res.write(x); if (!over) { finish(); try { out.close(); } catch { /* already closed */ } } },
      };
      const req = {
        method: request.method,
        headers: { host: url.host, origin: request.headers.get('Origin') || undefined, 'content-type': request.headers.get('Content-Type') || '' },
        on: (event, f) => { if (event === 'close') onClose.push(f); },
        async* [Symbol.asyncIterator]() { if (body) yield body; },
      };
      m.board.handleApi(req, res, url).catch((e) => { finish(); reject(e); });
    });
  }

  // This board's own timer: check GitLab while someone is looking, and wipe everything when the visit ends.
  async alarm() {
    const ends = await this.ctx.storage.get('ends');
    if (!ends) return;
    if (Date.now() >= ends) { await this.wipe(); return; }
    const m = this.mem;
    // An open page asks for something at least once a minute. Once it stops, lock everything again: the tokens leave memory.
    if (m && Date.now() - m.usedAt > Number(this.env.IDLE_SECONDS) * 1000) {
      await this.saving;
      this.mem = null;
      m.board.stop();
    } else if (m) {
      try {
        await this.freshToken(m);
        if (Date.now() - m.fullAt > FULL_REFRESH_MS) { m.fullAt = Date.now(); await m.board.refreshAll('timer'); } else await m.board.quickCheck();
        m.syncOk = true;
      } catch { m.syncOk = false; }
    }
    // Wiped or reopened meanwhile: that set its own alarm, or needs none.
    if (m && this.mem && this.mem !== m) return;
    if (!await this.ctx.storage.get('ends')) return;
    await this.ctx.storage.setAlarm(this.mem ? Math.min(ends, Date.now() + Number(this.env.SYNC_SECONDS) * 1000) : ends);
  }

  async wipe() {
    const m = this.mem;
    this.mem = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    if (!m) return;
    m.board.stop();
    const app = appFor(this.env, m.session.gitlab);
    if (app) await revoke(app, m.session.tokens);
  }
}
