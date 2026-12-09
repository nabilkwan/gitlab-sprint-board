import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const HERE = path.dirname(import.meta.dirname);
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export const issue = (iid, title, author) => ({
  id: 900 + iid, iid, project_id: 7, title, state: 'opened', labels: [], author: { username: author }, assignees: [],
  references: { full: `demo/app#${iid}` }, web_url: 'http://x', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
});

// A GitLab with OAuth. people: { name: { id, issues } }.
export async function fakeGitlab(people) {
  const app = { clientId: 'fake-app-id', clientSecret: 'fake-app-secret' };
  const g = { app, people, scope: 'read_api', expiresIn: 7200, calls: 0, refreshes: 0, revoked: [], codes: new Map(), access: new Map(), refresh: new Map(), down: false };
  const grant = (name) => {
    const t = { access_token: `access-${name}-${crypto.randomUUID()}`, refresh_token: `refresh-${name}-${crypto.randomUUID()}`, token_type: 'Bearer', expires_in: g.expiresIn, scope: g.scope, created_at: Math.floor(Date.now() / 1000) };
    g.access.set(t.access_token, name);
    g.refresh.set(t.refresh_token, { name, access: t.access_token });
    return t;
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const reply = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    let raw = ''; for await (const c of req) raw += c;
    if (g.down) return reply(503, {});
    if (url.pathname.startsWith('/oauth/')) {
      const f = new URLSearchParams(raw);
      if (f.get('client_id') !== app.clientId || f.get('client_secret') !== app.clientSecret) return reply(401, { error: 'invalid_client' });
      if (url.pathname === '/oauth/revoke') { g.revoked.push(f.get('token')); g.access.delete(f.get('token')); g.refresh.delete(f.get('token')); return reply(200, {}); }
      if (f.get('grant_type') === 'refresh_token') {
        const r = g.refresh.get(f.get('refresh_token'));
        if (!r) return reply(400, { error: 'invalid_grant' });
        g.refresh.delete(f.get('refresh_token'));
        g.access.delete(r.access);
        g.refreshes++;
        return reply(200, grant(r.name));
      }
      const c = g.codes.get(f.get('code'));
      g.codes.delete(f.get('code'));
      const challenge = crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url');
      if (!c || c.challenge !== challenge || c.redirect !== f.get('redirect_uri')) return reply(400, { error: 'invalid_grant' });
      return reply(200, grant(c.name));
    }
    g.calls++;
    const name = g.access.get(String(req.headers.authorization || '').replace('Bearer ', ''));
    if (!name) return reply(401, {});
    const me = people[name];
    const p = url.pathname.replace('/api/v4', '');
    if (p === '/user') return reply(200, { id: me.id, username: name, name });
    if (p === '/issues' && url.searchParams.get('assignee_username') === name) return reply(200, url.searchParams.get('state') === 'closed' ? [] : me.issues || []);
    return reply(200, []);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  g.url = `http://127.0.0.1:${server.address().port}`;
  g.close = () => { server.closeAllConnections(); server.close(); };
  // The person clicks Authorize: GitLab sends the browser back with a code.
  g.authorize = (location, name) => {
    const u = new URL(location);
    const code = crypto.randomUUID();
    g.codes.set(code, { name, challenge: u.searchParams.get('code_challenge'), redirect: u.searchParams.get('redirect_uri') });
    const back = new URL(u.searchParams.get('redirect_uri'));
    back.searchParams.set('code', code);
    back.searchParams.set('state', u.searchParams.get('state'));
    return back.href;
  };
  return g;
}

// The site in Cloudflare's own runtime (workerd), on this machine.
export async function startSite(t, gitlab, vars = {}) {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-'));
  const all = { MASTER_KEY: 'test-master-key-test-master-key-1234', OAUTH_APPS: JSON.stringify([{ url: gitlab.url, ...gitlab.app }]), ...vars };
  const envFile = path.join(dir, 'vars');
  fs.writeFileSync(envFile, Object.entries(all).map(([k, v]) => `${k}='${v}'`).join('\n'));
  const env = { ...process.env, XDG_CONFIG_HOME: dir, WRANGLER_SEND_METRICS: 'false', X_LOCAL_OBSERVABILITY: 'false', CI: '1' };
  for (const k of Object.keys(env)) if (/_proxy$/i.test(k)) delete env[k];
  const child = spawn(process.execPath, [path.join(HERE, 'node_modules/wrangler/bin/wrangler.js'), 'dev', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(await freePort()), '--env-file', envFile, '--persist-to', path.join(dir, 'state'), '--show-interactive-dev-session=false'], { cwd: HERE, env, detached: true });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  let stopped = false;
  const stop = () => { if (!stopped) { stopped = true; try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } } };
  t.after(() => { stop(); if (process.env.SHOW) console.log(out); });
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try { await fetch(origin); break; } catch { if (i > 120) throw new Error(`did not start:\n${out}`); await sleep(250); }
  }

  function browser() {
    const jar = new Map();
    const b = {
      jar,
      async call(method, p, body, headers = {}) {
        const res = await fetch(new URL(p, origin), {
          method, redirect: 'manual', body: body ? JSON.stringify(body) : undefined,
          headers: { ...(jar.size ? { cookie: b.cookie() } : {}), ...(method === 'POST' ? { 'Content-Type': 'application/json', origin } : {}), ...headers },
        });
        for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) jar.set(k, v); else jar.delete(k); }
        const text = await res.text();
        let data; try { data = JSON.parse(text); } catch { data = text; }
        return { status: res.status, data, location: res.headers.get('location'), cookies: res.headers.getSetCookie(), headers: res.headers };
      },
      cookie: () => [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
      get: (p, h) => b.call('GET', p, null, h),
      post: (p, body = {}, h) => b.call('POST', p, body, h),
      start: () => b.get(`/oauth/start?gitlab=${encodeURIComponent(gitlab.url)}`),
      async signIn(name) { const { location } = await b.start(); return b.get(gitlab.authorize(location, name)); },
      async stream() { const ac = new AbortController(); const res = await fetch(`${origin}/api/events`, { headers: { cookie: b.cookie() }, signal: ac.signal }); return { res, close: () => ac.abort() }; },
      title: async () => (await b.get('/api/board')).data.cards?.[0]?.title,
    };
    return b;
  }
  return { origin, dir, browser, stop };
}
