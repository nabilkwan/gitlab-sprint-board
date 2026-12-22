'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const { subtle } = crypto.webcrypto;
const b64 = (x) => Buffer.from(x).toString('base64url');

const listen = (server) => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port)));

// Fake GitLab. tokens: { token: { id, username, scopes, expires_at, issues, reviewing, authored, discussions: { iid: [] },
// projects: { path: { default_branch, pipelines: { branch: [] }, failedJobs: { pipelineId: [] } } } } }. Delete one to revoke it.
// releases: release MRs, found by a project's "Release" title search.
// fault(req) may return { status, headers } to fail that request; hits counts requests.
async function fakeGitlab(tokens, { fault } = {}) {
  const counter = { hits: 0 };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const reply = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    counter.hits++;
    const f = fault?.(req);
    if (f) { res.writeHead(f.status, { 'Content-Type': 'application/json', ...f.headers }); return res.end('{}'); }
    const t = tokens[req.headers['private-token']];
    if (!t) return reply(401, {});
    const p = url.pathname.replace('/api/v4', '');
    if (t.redirectUploads && p.includes('/uploads/')) { res.writeHead(302, { Location: t.redirectUploads }); return res.end(); }
    if (p === '/personal_access_tokens/self') return reply(200, { active: true, revoked: false, scopes: t.scopes || ['read_api'], expires_at: t.expires_at === undefined ? '2099-01-01' : t.expires_at });
    if (p === '/todos') return reply(200, url.searchParams.get('state') === 'pending' ? t.todos || [] : []);
    if (p === '/user') return reply(200, { id: t.id, username: t.username, name: t.username });
    if (t.notes && /\/issues\/\d+\/notes$/.test(p)) return reply(200, t.notes);
    if (t.huge && p === '/issues') { res.writeHead(200, { 'Content-Type': 'application/json', 'x-next-page': '2' }); return res.end(`[${'{},'.repeat(2.5e6)}{}]`); }
    if (p === '/issues' && url.searchParams.get('assignee_username') === t.username && url.searchParams.get('state') === 'opened') return reply(200, t.issues || []);
    // Labels followed anywhere, or in one project: t.labelled holds work items not assigned to the person.
    const label = url.searchParams.get('labels');
    const inProject = p.match(/^\/projects\/([^/]+)\/issues$/);
    if (label && (p === '/issues' || inProject)) return reply(200, (t.labelled || []).filter((i) => i.labels.includes(label) && (!inProject || i.references.full.startsWith(`${decodeURIComponent(inProject[1])}#`))));
    if (p === '/merge_requests' && url.searchParams.get('reviewer_username') === t.username) return reply(200, t.reviewing || []);
    if (p === '/merge_requests' && url.searchParams.get('author_username') === t.username && url.searchParams.get('state') === 'opened') return reply(200, t.authored || []);
    const projectMRs = p.match(/^\/projects\/(\d+)\/merge_requests$/);
    if (projectMRs && url.searchParams.get('search') === 'Release') return reply(200, (t.releases || []).filter((r) => r.project_id === Number(projectMRs[1])));
    const talk = p.match(/\/merge_requests\/(\d+)\/discussions$/);
    if (talk) return reply(200, t.discussions?.[talk[1]] || []);
    const mr = p.match(/^\/projects\/(\d+)\/merge_requests\/(\d+)$/);
    if (mr) { const m = [...(t.reviewing || []), ...(t.authored || []), ...(t.releases || [])].find((x) => x.project_id === Number(mr[1]) && x.iid === Number(mr[2])); if (m) return reply(200, m); }
    if (/\/merge_requests\/\d+\/approvals$/.test(p)) return reply(200, { approved_by: (t.approvals || []).map((u) => ({ user: { username: u } })) });
    const project = p.match(/^\/projects\/([^/]+)(\/pipelines(?:\/(\d+)\/jobs)?)?$/);
    if (t.projects && project) {
      const found = t.projects[decodeURIComponent(project[1])];
      if (!found) return reply(404, {});
      if (project[3]) return reply(200, found.failedJobs?.[project[3]] || []);
      if (project[2]) return found.pipelines ? reply(200, found.pipelines[url.searchParams.get('ref')] || []) : reply(403, {});
      return reply(200, { default_branch: found.default_branch, web_url: `http://x/${decodeURIComponent(project[1])}` });
    }
    return reply(200, []);
  });
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}`, get hits() { return counter.hits; }, close: () => { server.closeAllConnections(); server.close(); } };
}

const issue = (iid, title, author) => ({
  id: 900 + iid, iid, project_id: 7, title, state: 'opened', labels: [], author: { username: author }, assignees: [],
  references: { full: `demo/app#${iid}` }, web_url: 'http://x', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
});

// An MR by someone else, with the person as a reviewer.
const mrFor = (iid, title, reviewer, author = 'carol') => ({
  id: 5000 + iid, iid, project_id: 8, title, state: 'opened', author: { username: author }, assignees: [{ username: author }], reviewers: [{ username: reviewer }],
  references: { full: `demo/api!${iid}` }, web_url: 'http://x', source_branch: `${iid}-work`, target_branch: 'main', labels: [], created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
});

const note = (body, username = 'someone') => ({ id: 1, body, system: false, created_at: '2026-12-01T00:00:00Z', author: { username, name: username } });

async function startHub(t, { tokens = {}, dataDir, config: extra = {}, lookup, fault } = {}) {
  const { createHub } = require('../hub');
  const gitlab = await fakeGitlab(tokens, { fault });
  const dir = dataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
  let clock = 0;
  const config = { ...require('../hub.config.example.json'), gitlabs: [gitlab.url], live: false, ...extra };
  const hub = createHub({ config, dataDir: dir, log: () => {}, now: () => Date.now() + clock, lookup });
  const port = await listen(hub.server);
  const origin = `http://127.0.0.1:${port}`;
  let closed = false;
  const close = () => { if (closed) return; closed = true; hub.close(); gitlab.close(); };
  t.after(close);

  // A browser on one machine: keeps its own cookies and key pair, and proves itself again when its session has ended.
  function machine(name) {
    let cookies = new Map();
    let pair = null;
    const keys = async () => (pair ||= await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']));
    const publicKey = async () => b64(await subtle.exportKey('spki', (await keys()).publicKey));
    const jar = () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const raw = async (method, p, body, headers = {}) => {
      const res = await fetch(origin + p, {
        method, redirect: 'manual',
        headers: { ...(cookies.size ? { cookie: jar() } : {}), ...(body ? { 'Content-Type': 'application/json', origin } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
      const set = res.headers.getSetCookie();
      for (const c of set) { const [k, v] = c.split(';')[0].split('='); if (v) cookies.set(k, v); else cookies.delete(k); }
      const text = await res.text();
      let data; try { data = JSON.parse(text); } catch { data = text; }
      return { status: res.status, data, setCookie: set[0] || null };
    };
    const proof = async (at = origin, nonce) => {
      const n = nonce || (await raw('GET', '/api/hub/state')).data.nonce;
      const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, (await keys()).privateKey, Buffer.from(`sprint-board:prove:${at}:${n}`));
      return { publicKey: await publicKey(), nonce: n, signature: b64(sig) };
    };
    const sealToken = async (token) => {
      const server = Buffer.from((await raw('GET', '/api/hub/state')).data.serverKey, 'base64url');
      const mine = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
      const pub = Buffer.from(await subtle.exportKey('raw', mine.publicKey));
      const shared = await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('raw', server, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, mine.privateKey, 256);
      const aes = await subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: Buffer.concat([pub, server]), info: Buffer.from('sprint-board:sealed-token') }, await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
      const iv = crypto.randomBytes(12);
      const data = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: Buffer.from(await publicKey()) }, aes, Buffer.from(token));
      return { key: b64(pub), iv: b64(iv), data: b64(data) };
    };
    const prove = async () => raw('POST', '/api/hub/prove', await proof());
    const call = async (method, p, body, headers = {}) => {
      let b = body;
      const at = headers.origin || origin;
      if (p === '/api/hub/join') b = { ...b, ...(await proof(at)) };
      if (p === '/api/hub/login') { const { token, ...rest } = b; b = { ...rest, sealed: await sealToken(token), ...(await proof(at)) }; }
      const r = await raw(method, p, b, headers);
      const stale = r.status === 401 || r.data?.stage === 'prove';
      return stale && cookies.size && (await prove()).status === 200 ? raw(method, p, b, headers) : r;
    };
    return {
      name, call, raw, proof, sealToken, prove,
      get: (p, headers) => call('GET', p, null, headers),
      post: (p, body = {}, headers) => call('POST', p, body, headers),
      state: async () => (await call('GET', '/api/hub/state')).data,
      stream: () => fetch(`${origin}/api/events`, { headers: { cookie: jar() } }),
      cookie: jar, cookies: () => new Map(cookies), setCookies: (c) => { cookies = new Map(c); },
      become(other) { cookies = other.cookies(); pair = other.pair(); },
      pair: () => pair,
      id: async () => (await call('GET', '/api/hub/state')).data.device.id,
    };
  }
  async function founder(name = 'first') {
    const m = machine(name);
    await m.post('/api/hub/join', { name, setupCode: hub.setupCode() });
    return m;
  }
  async function pending(name) { const m = machine(name); await m.post('/api/hub/join', { name }); return m; }
  async function admit(name, ...approvers) {
    const m = await pending(name);
    const { code, device } = await m.state();
    for (const a of approvers) await a.post('/api/hub/approve', { id: device.id, code });
    return m;
  }
  return { hub, port, origin, dir, gitlab: gitlab.url, close, machine, founder, pending, admit, tick: (ms) => { clock += ms; } };
}

module.exports = { mrFor, startHub, fakeGitlab, issue, note };
