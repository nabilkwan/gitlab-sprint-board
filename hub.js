#!/usr/bin/env node
// Sprint Board hub: several people on a private network, one private board ("world") each.
// Private: a machine must first be let in by a machine already inside; then its user signs in with a GitLab token.
// Public ("mode": "public"): anyone may sign in, and everything about them is wiped after 24 hours.
'use strict';

const http = require('node:http');
const net = require('node:net');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { createMembers, same } = require('./members');
const { createKeys, SESSION_MS } = require('./keys');
const { createVisitors } = require('./visitors');
const { createSites } = require('./sites');
const { createWorlds } = require('./worlds');
const { createSend, readBody } = require('./http');
const { readPublic } = require('./static');

const LOOPBACK = new Set(['::1', '127.0.0.1', 'localhost']);
const MINUTE = 60 * 1000;

function limiter(max, per, now) {
  const hits = new Map();
  return (key) => {
    const h = hits.get(key);
    if (!h && hits.size >= 20000) hits.delete(hits.keys().next().value);
    if (!h || now() - h.at > per) { hits.set(key, { at: now(), n: 1 }); return true; }
    return ++h.n <= max;
  };
}

function createHub({ config, dataDir, log = console.log, now = Date.now, allowSetup = false, lookup }) {
  const isPublic = config.mode === 'public';
  const { send } = createSend('');
  const sites = createSites({ config, lookup });
  const members = isPublic ? createVisitors({ max: config.maxVisitors }) : createMembers({ file: path.join(dataDir, 'members.json'), now, allowSetup });
  const tls = config.tls ? { cert: fs.readFileSync(config.tls.cert), key: fs.readFileSync(config.tls.key) } : null;
  // config.proxy: a reverse proxy in front provides HTTPS and adds the visitor's address to X-Forwarded-For.
  const secure = !!(tls || config.proxy);
  const scheme = secure ? 'https' : 'http';
  // Cookies ignore ports, so the name keeps it apart from other local sites. __Host- needs HTTPS.
  const COOKIE = `${secure ? '__Host-' : ''}${isPublic ? 'board_visitor' : 'board_machine'}`;
  const SESSION_COOKIE = `${COOKIE}_session`;
  const keys = createKeys({ now });
  const worlds = createWorlds({ config, dir: path.join(dataDir, 'worlds'), now, members, sites, keys });
  const loginLimit = limiter(10, 10 * MINUTE, now);
  const joinLimit = limiter(10, 10 * MINUTE, now);
  const callLimit = limiter(600, MINUTE, now);

  // Someone with IPv6 can pick any address in their /64, so limits count the whole /64 as one.
  function networkOf(ip) {
    if (!net.isIPv6(ip) || ip.includes('.')) return ip;
    const [left, right] = ip.split('::');
    const a = left ? left.split(':') : [];
    const b = right ? right.split(':') : [];
    return [...a, ...(right === undefined ? [] : Array(Math.max(0, 8 - a.length - b.length)).fill('0')), ...b].slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
  }
  const addressOf = (req) => networkOf((config.proxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || '');

  function hostAllowed(req) {
    const port = req.socket.localPort;
    const host = req.headers.host;
    return ['localhost', '127.0.0.1', '[::1]'].some((h) => host === `${h}:${port}`) || (config.allowedHosts || []).includes(host);
  }
  function setCookie(res, name, value, seconds) {
    res.appendHeader('Set-Cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value ? seconds : 0}${secure ? '; Secure' : ''}`);
  }
  const rememberMachine = (res, device, secret) => setCookie(res, COOKIE, `${device.id}.${secret}`, (isPublic ? 1 : 180) * 86400);
  const startSession = (res, device) => setCookie(res, SESSION_COOKIE, keys.startSession(device), SESSION_MS / 1000);
  function forgetMachine(res) {
    setCookie(res, COOKIE, '');
    setCookie(res, SESSION_COOKIE, '');
  }
  // The machine a request comes from. sessionEnds is set only while it has recently proved it holds its private key.
  function whoIs(req) {
    const cookies = new Map(String(req.headers.cookie || '').split(';').map((c) => { const i = c.indexOf('='); return [c.slice(0, i).trim(), c.slice(i + 1).trim()]; }));
    const m = (cookies.get(COOKIE) || '').match(/^([0-9a-f]{16})\.([\w-]{43})$/);
    const device = m && members.authenticate(m[1], m[2]);
    return device ? { device, secret: m[2], sessionEnds: keys.sessionEnds(cookies.get(SESSION_COOKIE), device) } : null;
  }

  function stageOf(who) {
    if (!who) return isPublic ? 'login' : 'join';
    if (who.device.status !== 'active') return who.device.status;
    if (!who.sessionEnds) return 'prove';
    return worlds.signedIn(who.device) ? 'ready' : 'login';
  }
  function stateFor(who) {
    const stage = stageOf(who);
    const base = { stage, mode: isPublic ? 'public' : 'private', gitlabs: sites.listed, customGitlab: !!config.customGitlab, invite: isPublic && !!config.inviteCode, serverKey: keys.serverKey, nonce: keys.nonce() };
    if (stage === 'prove') return base;
    if (who?.sessionEnds) base.sessionSeconds = Math.round((who.sessionEnds - now()) / 1000);
    if (who?.device.ends) base.ends = new Date(who.device.ends).toISOString();
    if (!who) return base;
    base.device = { id: who.device.id, name: who.device.name };
    if (stage === 'pending') base.code = members.codeFor(who.device.id);
    if (isPublic || who.device.status !== 'active') return base;
    return {
      ...base,
      members: members.devices().map((d) => ({ id: d.id, name: d.name, status: d.status, user: d.user?.username || null, suspendedBy: d.suspendedBy || null })),
      pending: members.pending().map((p) => ({ id: p.device.id, name: p.device.name, at: new Date(p.at).toISOString(), approvals: p.approvals.size, approvedByYou: p.approvals.has(who.device.id) })),
      needed: members.needed(),
      log: members.log().slice(-200),
    };
  }

  async function hubApi(req, res, p, who) {
    if (req.method === 'GET' && p === '/api/hub/state') return send(res, 200, stateFor(who));
    if (p === '/api/hub/world') {
      if (stageOf(who) !== 'ready') return send(res, 401, { error: 'Sign in first' });
      if (req.method === 'GET') {
        res.setHeader('Content-Disposition', 'attachment; filename="sprint-board-world.json"');
        return send(res, 200, worlds.exportWorld(who.device));
      }
      if (req.method === 'POST') {
        worlds.importWorld(who.device, await readBody(req, 1024 * 1024));
        return send(res, 200, { ok: true });
      }
    }
    if (req.method !== 'POST') return send(res, 404, { error: 'not found' });
    const b = await readBody(req);
    const prove = () => keys.checkProof(b, `${scheme}://${req.headers.host}`);

    if (p === '/api/hub/prove') {
      if (!who || prove() !== who.device.publicKey) return send(res, 401, { error: 'This browser does not have the right key' });
      startSession(res, who.device);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/hub/forget') {
      forgetMachine(res);
      return send(res, 200, { ok: true });
    }

    if (isPublic) {
      if (p === '/api/hub/login') {
        if (who) return send(res, 409, { error: 'You are already signed in' });
        if (!loginLimit(addressOf(req))) return send(res, 429, { error: 'Too many tries. Wait 10 minutes.' });
        if (config.inviteCode && !same(b.invite, config.inviteCode)) return send(res, 403, { error: 'Wrong invite code' });
        const visit = members.add(prove());
        try { await worlds.signIn(visit, b); } catch (e) { members.forget(visit.device); throw e; }
        rememberMachine(res, visit.device, visit.secret);
        startSession(res, visit.device);
        return send(res, 200, { ok: true });
      }
      if (p !== '/api/hub/logout' || !who) return send(res, 404, { error: 'not found' });
      worlds.signOut(who.device);
      forgetMachine(res);
      return send(res, 200, { ok: true });
    }

    if (p === '/api/hub/join') {
      if (who) return send(res, 409, { error: 'This machine has already asked to join' });
      if (!joinLimit(addressOf(req))) return send(res, 429, { error: 'Too many requests. Try again in 10 minutes.' });
      const { device, secret } = members.join(b.name, b.setupCode, prove());
      rememberMachine(res, device, secret);
      startSession(res, device);
      return send(res, 200, { ok: true });
    }

    if (who?.device.status !== 'active' || !who.sessionEnds) return send(res, 401, { error: 'This machine has not been let in' });
    if (p === '/api/hub/login') {
      if (!loginLimit(who.device.id)) return send(res, 429, { error: 'Too many tries. Wait 10 minutes.' });
      await worlds.signIn(who, b);
      return send(res, 200, { ok: true });
    }
    const id = String(b.id || '');
    const target = members.devices().find((d) => d.id === id);
    switch (p) {
      case '/api/hub/approve': members.approve(who.device, id, String(b.code || '').replace(/\s/g, '')); break;
      case '/api/hub/reject': members.reject(who.device, id); break;
      case '/api/hub/suspend': members.suspend(who.device, id); worlds.signOut(target); break;
      case '/api/hub/restore': members.restore(who.device, id); break;
      case '/api/hub/remove': members.remove(who.device, id); break;
      case '/api/hub/logout': worlds.signOut(who.device); break;
      case '/api/hub/leave':
        worlds.signOut(who.device);
        members.leave(who.device);
        forgetMachine(res);
        break;
      default: return send(res, 404, { error: 'not found' });
    }
    return send(res, 200, { ok: true });
  }

  async function handle(req, res) {
    if (!hostAllowed(req)) return send(res, 421, { error: 'unknown host' });
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { error: 'bad address' }); }
    const p = url.pathname;
    try {
      const who = whoIs(req);
      if (!callLimit(who ? who.device.id : addressOf(req))) return send(res, 429, { error: 'Too many requests' });
      if (req.method === 'POST') {
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) return send(res, 415, { error: 'json only' });
        if (req.headers.origin !== `${scheme}://${req.headers.host}`) return send(res, 403, { error: 'cross-origin' });
      }
      if (p.startsWith('/api/hub/')) return await hubApi(req, res, p, who);
      const ready = stageOf(who) === 'ready';
      if (p.startsWith('/api/')) {
        if (!ready) return send(res, 401, { error: 'Sign in first' });
        return await worlds.handle(who, req, res, url);
      }
      if (p === '/' || p === '/index.html') {
        const page = ready ? String(readPublic('/').data).replace('</head>', '  <link rel="stylesheet" href="/hub.css">\n</head>').replace('</body>', '  <script src="/hub.js"></script>\n</body>') : readPublic('/gate.html').data;
        return (ready ? worlds.sendFor(who.device) : send)(res, 200, page, 'text/html; charset=utf-8');
      }
      const file = readPublic(p);
      return file ? send(res, 200, file.data, file.type) : send(res, 404, 'Not found', 'text/plain');
    } catch (e) {
      if (!e.status) log(new Date().toISOString(), req.method, p.split('/').slice(0, 3).join('/'), e.message);
      if (res.headersSent) return res.destroy();
      return send(res, e.status >= 400 && e.status < 500 ? e.status : 502, { error: e.status ? e.message : 'Something went wrong' });
    }
  }

  const server = tls ? https.createServer(tls, handle) : http.createServer(handle);
  const sweep = () => { keys.sweep(); worlds.sweep(); };
  server.maxConnections = 2000;
  const sweeper = setInterval(sweep, MINUTE).unref();
  return {
    server,
    setupCode: () => (isPublic ? null : members.setupCode()),
    sweep,
    openWorlds: worlds.count,
    close() { clearInterval(sweeper); worlds.closeAll(); server.closeAllConnections(); server.close(); },
  };
}

module.exports = { createHub };

if (require.main === module) {
  const file = path.resolve(process.env.HUB_CONFIG || path.join(__dirname, 'hub.config.json'));
  if (!fs.existsSync(file)) { console.error(`${file} not found. Copy hub.config.example.json or public.config.example.json first.`); process.exit(1); }
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  const host = process.env.HOST || config.listen.host;
  const port = Number(process.env.PORT || config.listen.port);
  if (!LOOPBACK.has(host) && !config.tls && !config.proxy) { console.error(`Refusing to listen on ${host} without HTTPS: tokens would cross the network unprotected. Set "tls" in hub.config.json.`); process.exit(1); }
  const hub = createHub({ config, dataDir: path.join(__dirname, 'data', 'hub'), allowSetup: process.env.HUB_SETUP === '1' });
  // One person's board must not take everyone else's down.
  process.on('unhandledRejection', (e) => console.error(new Date().toISOString(), 'Unhandled:', e?.name || 'error'));
  hub.server.listen(port, host, () => {
    console.log(`Sprint Board hub: ${config.tls ? 'https' : 'http'}://${host.includes(':') ? `[${host}]` : host}:${port}`);
    if (hub.setupCode()) console.log(`Setup code for the next machine (works once): ${hub.setupCode()}`);
  });
}
