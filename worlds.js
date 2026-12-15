'use strict';
// Signing in with a GitLab token, and one private board ("world") per GitLab user.
// On disk a token is encrypted with a key only that machine's cookie holds; the plain token exists in memory
// only while the person's world is open.
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const crypto = require('node:crypto');
const { derive } = require('./members');
const { createSend, readBody, LAYOUT_MAX } = require('./http');
const { fileStore, cleanState } = require('./store');
const History = require('./history');

const VISIT_MS = 24 * 3600 * 1000;
const IDLE_MS = 30 * 60 * 1000;
const MAX_STREAMS = 10;
const MAX_CALLS = 100;
const MAX_CRASHES = 3;
const CRASH_WINDOW_MS = 10 * 60 * 1000;
const ALLOWED_SCOPES = new Set(['read_api', 'read_user']);
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

function seal(text, key, deviceId) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(deviceId));
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}
function unseal(sealed, key, deviceId) {
  const [iv, tag, data] = sealed.split('.').map((s) => Buffer.from(s, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 }).setAAD(Buffer.from(deviceId)).setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

async function readSmall(res) {
  const chunks = [];
  let size = 0;
  for await (const c of res.body) { size += c.length; if (size > 1024 * 1024) throw new Error('too large'); chunks.push(c); }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!data || typeof data !== 'object') throw new Error('not an object');
  return data;
}

function createWorlds({ config, dir, now, members, sites, keys }) {
  const isPublic = config.mode === 'public';
  const open = new Map(); // world key -> { worker, owner (machine whose token it uses), calls, usedAt }
  const crashes = new Map(); // world key -> times
  const streams = new Map(); // machine id -> its open event streams

  // Private: one world per GitLab user. Public: one per visit.
  const keyOf = (d) => (isPublic ? d.id : `${new URL(d.gitlab).host.replace(/[^\w.-]/g, '_')}/${d.user.id}`);
  const storeOf = (d) => (isPublic
    ? { load: () => d.world || null, save: (s) => { d.world = s; }, loadHistory: () => d.history || null, saveHistory: (h) => { d.history = h; } }
    : fileStore(path.join(dir, keyOf(d), 'state.json')));

  // Stops a world. Requests still waiting on it get the error.
  function close(key, error = Object.assign(new Error('Sign in again'), { status: 401 })) {
    const w = open.get(key);
    if (!w) return;
    open.delete(key);
    w.worker.terminate();
    for (const c of w.calls.values()) {
      if (c.res.headersSent) c.res.destroy();
      c.done(error);
    }
    w.calls.clear();
  }

  function signOut(device) {
    const key = device.user && keyOf(device);
    for (const k of ['sealed', 'user', 'gitlab', 'tokenExpires', 'ends', 'world']) delete device[k];
    if (isPublic) members.forget(device);
    members.save();
    if (open.get(key)?.owner === device.id) close(key);
    for (const res of streams.get(device.id) || []) res.destroy();
    streams.delete(device.id);
  }

  function signedIn(device) {
    if (!device.sealed) return false;
    const live = now() < Date.parse(device.tokenExpires) && !(device.ends && now() >= device.ends);
    if (live && sites.allowed(device.gitlab)) return true;
    signOut(device);
    return false;
  }

  async function ask(web, pathname, token) {
    let res;
    try {
      res = await fetch(`${web}/api/v4${pathname}`, { headers: { 'PRIVATE-TOKEN': token }, redirect: 'error', signal: AbortSignal.timeout(10000) });
    } catch { fail(400, "Can't reach GitLab right now. Try again."); }
    if (res.status >= 500) fail(400, 'GitLab has a problem right now. Try again.');
    if (!res.ok) fail(400, "GitLab didn't accept that token.");
    try { return await readSmall(res); } catch { fail(400, "That doesn't look like a GitLab server."); }
  }

  async function signIn({ device, secret }, body) {
    const token = keys.unseal(body.sealed, device.publicKey).trim();
    if (!/^[\w.-]{1,255}$/.test(token)) fail(400, "That doesn't look like a GitLab token.");
    const web = await sites.pick(body.gitlab);
    const info = await ask(web, '/personal_access_tokens/self', token);
    if (info.active === false || info.revoked) fail(400, 'That token is no longer active.');
    const scopes = info.scopes || [];
    if (!scopes.includes('read_api') || scopes.some((s) => !ALLOWED_SCOPES.has(s))) fail(400, 'Use a token with only the read_api scope.');
    if (!info.expires_at) fail(400, 'Use a token with an expiry date.');
    const user = await ask(web, '/user', token);
    const id = Number(user.id);
    if (!Number.isSafeInteger(id) || !/^[\w.-]{1,255}$/.test(user.username)) fail(400, "GitLab didn't accept that token.");
    // The machine may have been suspended or have left while GitLab was answering.
    if (device.status !== 'active' || !members.devices().includes(device)) fail(401, 'This machine has not been let in');
    if (device.sealed) signOut(device);
    device.sealed = seal(token, derive(secret, 'token'), device.id);
    device.user = { id, username: user.username };
    device.gitlab = web;
    if (isPublic) device.ends = now() + VISIT_MS;
    device.tokenExpires = info.expires_at;
    members.save();
  }

  function crashed(key, why) {
    if (!open.has(key)) return;
    console.error(new Date().toISOString(), `A board was stopped: ${why}`);
    crashes.set(key, [...recentCrashes(key), now()]);
    close(key, new Error('board stopped'));
  }
  const recentCrashes = (key) => (crashes.get(key) || []).filter((t) => now() - t < CRASH_WINDOW_MS);

  function worldFor({ device, secret }) {
    const key = keyOf(device);
    let w = open.get(key);
    if (!w) {
      if (recentCrashes(key).length >= MAX_CRASHES) fail(429, 'This board keeps failing, so it is paused for 10 minutes.');
      if (open.size >= (config.maxWorlds || 50)) fail(429, 'The board is busy right now. Try again later.');
      let token;
      try { token = unseal(device.sealed, derive(secret, 'token'), device.id); } catch { signOut(device); fail(401, 'Sign in again'); }
      const store = storeOf(device);
      const { inviteCode, tls, ...shared } = config;
      const worker = new Worker(path.join(__dirname, 'world-worker.js'), {
        workerData: {
          // Hosted boards never read the server's own folders.
          config: { uploadCacheMb: 5, maxReplyMb: 10, hosted: true, ...shared, gitlabUrl: device.gitlab, me: device.user.username, localFolders: {}, draftsDir: null },
          token,
          state: store.load(),
          history: store.loadHistory(),
        },
        resourceLimits: { maxOldGenerationSizeMb: config.worldMemoryMb || 128, maxYoungGenerationSizeMb: 16 },
        env: {},
      });
      w = { worker, owner: device.id, usedAt: now(), calls: new Map(), lastId: 0, heard: Date.now() };
      const mine = () => open.get(key) === w;
      const failing = new Set();
      // Returns what went wrong, or null. Logged once until a save works again.
      const keep = (what, save) => {
        try { save(); failing.delete(what); return null; } catch (e) {
          if (!failing.has(what)) console.error(new Date().toISOString(), `A board's ${what} can't be saved: ${e.code || e.name}`);
          failing.add(what);
          return e.code || e.name;
        }
      };
      worker.on('error', (e) => { if (mine()) crashed(key, e.code || e.name); });
      worker.on('exit', () => { if (mine()) crashed(key, 'exit'); });
      worker.on('message', (m) => {
        if (!mine()) return;
        w.heard = Date.now();
        // A disk that can't be written to must not stop the hub: this thread serves everyone's board.
        if (m.type === 'save') keep('changes', () => store.save(m.state));
        if (m.type === 'history') worker.postMessage({ type: 'historySaved', error: keep('history', () => store.saveHistory(History.clean(m.history))) });
        if (m.type === 'unauthorized') signOut(device);
        const c = w.calls.get(m.id);
        if (!c) return;
        if (m.type === 'head') c.res.writeHead(m.status, m.headers);
        if (m.type === 'data') c.res.write(m.chunk);
        if (m.type === 'end') { w.calls.delete(m.id); c.res.end(m.chunk); c.done(); }
        if (m.type === 'fail') { w.calls.delete(m.id); c.done(Object.assign(new Error(m.message), { status: m.status })); }
      });
      open.set(key, w);
    }
    w.usedAt = now();
    return w;
  }

  // A hung thread can't answer pings; stop it.
  const hangMs = (config.hangSeconds || 20) * 1000;
  const watchdog = setInterval(() => {
    for (const [key, w] of open) {
      if (Date.now() - w.heard > hangMs) crashed(key, 'not responding');
      else w.worker.postMessage({ type: 'ping' });
    }
  }, hangMs / 4).unref();

  async function handle(who, req, res, url) {
    const body = req.method === 'POST' ? JSON.stringify(await readBody(req, url.pathname === '/api/layout' ? LAYOUT_MAX : undefined)) : null;
    // The machine may have signed out while the body was arriving.
    if (!signedIn(who.device)) fail(401, 'Sign in first');
    const w = worldFor(who);
    const stream = url.pathname === '/api/events';
    if (stream) {
      const id = who.device.id;
      const mine = streams.get(id) || new Set();
      if (mine.size >= MAX_STREAMS) fail(429, 'Too many open tabs');
      streams.set(id, mine.add(res));
      res.on('close', () => { mine.delete(res); });
    }
    if (w.calls.size >= MAX_CALLS) fail(429, 'Too many requests');
    return new Promise((ok, no) => {
      const id = ++w.lastId;
      w.calls.set(id, { res, stream, done: (e) => (e ? no(e) : ok()) });
      res.on('close', () => { if (w.calls.delete(id)) { w.worker.postMessage({ type: 'close', id }); ok(); } });
      const { host, origin, 'content-type': type } = req.headers;
      w.worker.postMessage({ type: 'request', id, method: req.method, url: url.pathname + url.search, headers: { host, origin, 'content-type': type }, body });
    });
  }

  return {
    signIn, signOut, signedIn, handle,
    sendFor: (device) => createSend(device.gitlab).send,
    exportWorld: (device) => ({ app: 'sprint-board', version: 1, gitlab: device.gitlab, state: cleanState(storeOf(device).load() || {}) }),
    importWorld(device, file) {
      if (file.app !== 'sprint-board' || file.version !== 1 || !file.state || typeof file.state !== 'object') fail(400, "That isn't a Sprint Board world file.");
      if (file.gitlab !== device.gitlab) fail(400, 'That world belongs to a different GitLab.');
      close(keyOf(device));
      storeOf(device).save(cleanState(file.state));
    },
    count: () => open.size,
    sweep() {
      for (const d of members.devices()) signedIn(d);
      // A stream may not outlive its machine's session.
      for (const d of members.devices()) if (!keys.hasSession(d)) for (const res of streams.get(d.id) || []) res.destroy();
      for (const k of crashes.keys()) if (!recentCrashes(k).length) crashes.delete(k);
      for (const [id, w] of open) if (![...w.calls.values()].some((c) => c.stream) && now() - w.usedAt > IDLE_MS) close(id);
    },
    closeAll() { clearInterval(watchdog); for (const id of [...open.keys()]) close(id); },
  };
}

module.exports = { createWorlds };
