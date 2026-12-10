'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { startHub, issue, mrFor } = require('./helpers');
const Layout = require('../shared/layout.ts');

// The default page with the Board's props changed, as the editor would save it.
function pageWith(board = {}, root = {}) {
  const layout = Layout.defaultLayout();
  Layout.walk(layout.page.content, (n) => { if (n.type === 'Board') Object.assign(n.props, board); });
  Object.assign(layout.page.root.props, root);
  return layout;
}
const columnsOf = (layout) => Layout.columnsOf(layout);

const HOUR = 3600 * 1000;
const people = () => ({
  tokA: { id: 1, username: 'alice', issues: [issue(1, 'Alice work', 'alice')] },
  tokB: { id: 2, username: 'bob', issues: [issue(2, 'Bob work', 'bob')] },
});
const open = (t, opts = {}) => startHub(t, { tokens: people(), ...opts, config: { mode: 'public', ...opts.config } });
async function visitor(h, token = 'tokA') {
  const m = h.machine('v');
  assert.equal((await m.post('/api/hub/login', { token })).status, 200);
  return m;
}

test('anyone can sign in without approval and sees only their own board', async (t) => {
  const h = await open(t);
  assert.equal((await h.machine('x').state()).stage, 'login');
  const a = await visitor(h, 'tokA');
  const b = await visitor(h, 'tokB');
  assert.equal((await a.get('/api/board')).data.cards[0].title, 'Alice work');
  assert.equal((await b.get('/api/board')).data.cards[0].title, 'Bob work');
  assert.doesNotMatch(JSON.stringify(await b.state()), /alice/i);
});

test('visitors cannot use the machine controls', async (t) => {
  const h = await open(t);
  const a = await visitor(h);
  for (const p of ['join', 'approve', 'reject', 'suspend', 'restore', 'remove']) assert.equal((await a.post(`/api/hub/${p}`, { id: 'x', name: 'x' })).status, 404, p);
});

test('a refused token leaves no session behind', async (t) => {
  const h = await open(t);
  const m = h.machine('x');
  const r = await m.post('/api/hub/login', { token: 'nope' });
  assert.equal(r.status, 400);
  assert.equal(r.setCookie, null);
});

test('everything is wiped 24 hours after signing in, however active the visitor is', async (t) => {
  const h = await open(t);
  const a = await visitor(h);
  h.tick(23 * HOUR);
  assert.equal((await a.get('/api/board')).status, 200);
  const stream = await a.stream();
  assert.equal(stream.status, 200);
  h.tick(1.1 * HOUR);
  h.hub.sweep();
  const cut = (async () => { try { for await (const _ of stream.body); } catch { /* reset */ } return 'cut'; })();
  assert.equal(await Promise.race([cut, new Promise((ok) => setTimeout(ok, 2000, 'still open').unref())]), 'cut');
  assert.equal((await a.get('/api/board')).status, 401);
  assert.equal((await a.state()).stage, 'login');
  assert.equal(h.hub.openWorlds(), 0);
});

test('nothing about visitors is written to disk', async (t) => {
  const h = await open(t);
  const a = await visitor(h);
  const card = (await a.get('/api/board')).data.cards[0];
  await a.post('/api/move', { cardId: card.id, column: 'review', auto: card.auto });
  assert.deepEqual(fs.readdirSync(h.dir), []);
});

test('a world survives an idle break, and moves to a new session by export and import', async (t) => {
  const h = await open(t);
  const a = await visitor(h);
  const card = (await a.get('/api/board')).data.cards[0];
  await a.post('/api/move', { cardId: card.id, column: 'review', auto: card.auto });
  h.tick(31 * 60 * 1000);
  h.hub.sweep();
  assert.equal(h.hub.openWorlds(), 0);
  assert.equal((await a.get('/api/board')).data.cards[0].column, 'review');
  const file = (await a.get('/api/hub/world')).data;
  assert.doesNotMatch(JSON.stringify(file), /tokA/);
  await a.post('/api/hub/logout');
  const again = await visitor(h);
  assert.equal((await again.get('/api/board')).data.cards[0].column, 'notStarted');
  assert.equal((await again.post('/api/hub/world', file)).status, 200);
  assert.equal((await again.get('/api/board')).data.cards[0].column, 'review');
});

test('a bad world file is refused, and unknown or wrong parts are dropped', async (t) => {
  const h = await open(t);
  const a = await visitor(h);
  const good = (await a.get('/api/hub/world')).data;
  for (const bad of [{}, { ...good, app: 'x' }, { ...good, gitlab: 'https://elsewhere.example' }, { ...good, state: 'x' }]) assert.equal((await a.post('/api/hub/world', bad)).status, 400);
  assert.equal((await a.post('/api/hub/world', { ...good, state: { columns: { 'i:demo/app#1': { column: 'bogus', auto: 'x' } }, hidden: 'x', trackedIssues: [5, null], evil: 1 } })).status, 200);
  assert.equal((await a.get('/api/board')).data.cards[0].column, 'notStarted');
  assert.equal((await a.get('/api/hub/world')).data.state.evil, undefined);
  assert.equal((await h.machine('x').get('/api/hub/world')).status, 401);
});

test('a custom GitLab must be a public https name, and not blocked', async (t) => {
  const asked = [];
  const addresses = { 'inside.example.com': '10.0.0.5', 'meta.example.com': '169.254.169.254', 'six.example.com': 'fd00::1', 'mapped.example.com': '::ffff:127.0.0.1' };
  const lookup = async (name) => { asked.push(name); return [{ address: '93.184.216.34' }, { address: addresses[name] || '93.184.216.34' }]; };
  const h = await open(t, { lookup, config: { customGitlab: true, blockedGitlabs: ['corp.example'] } });
  const tries = [...Object.keys(addresses), 'localhost', '127.0.0.1', '2130706433', '[::1]', 'https://user@x.example.com', 'x.example.com:8443', 'http://x.example.com', 'x.example.com/path', 'corp.example', 'git.corp.example', 'GIT.CORP.EXAMPLE.', "x.example.com; script-src *"];
  for (const gitlab of tries) {
    h.tick(11 * 60 * 1000);
    const r = await h.machine('x').post('/api/hub/login', { gitlab, token: 'tokA' });
    assert.equal(r.status, 400, gitlab);
    assert.match(r.data.error, /address|allowed/i, gitlab);
  }
  assert.deepEqual(asked, Object.keys(addresses));
});

test('GitLab cannot redirect the server to a private address', async (t) => {
  let hit = 0;
  const inside = http.createServer((q, r) => { hit++; r.end('secret'); });
  await new Promise((ok) => inside.listen(0, '127.0.0.1', ok));
  t.after(() => inside.close());
  const tokens = people();
  tokens.tokA.redirectUploads = `http://127.0.0.1:${inside.address().port}/x.png`;
  const h = await open(t, { tokens });
  const a = await visitor(h);
  assert.ok((await a.get(`/api/upload/7/${'a'.repeat(32)}/x.png`)).status >= 400);
  assert.equal(hit, 0);
});

test('sign-in tries are limited per visitor address, also behind a proxy', async (t) => {
  const h = await open(t, { config: { proxy: true } });
  const origin = h.origin.replace('http:', 'https:');
  const go = (ip) => h.machine('x').post('/api/hub/login', { token: 'nope' }, { origin, 'x-forwarded-for': `1.1.1.1, ${ip}` });
  let last;
  for (let i = 0; i < 12; i++) last = await go('9.9.9.9');
  assert.equal(last.status, 429);
  const other = await go('8.8.8.8');
  assert.equal(other.status, 400);
});

test('behind an https proxy the cookie is Secure', async (t) => {
  const h = await open(t, { config: { proxy: true } });
  const r = await h.machine('x').post('/api/hub/login', { token: 'tokA' }, { origin: h.origin.replace('http:', 'https:') });
  assert.match(r.setCookie, /^__Host-.*; Secure/);
});

test('the number of visitors is capped', async (t) => {
  const h = await open(t, { config: { maxVisitors: 1 } });
  await visitor(h);
  assert.equal((await h.machine('x').post('/api/hub/login', { token: 'tokB' })).status, 429);
});

test('the board fetches what the layout tracks: MRs you review and labels you follow', async (t) => {
  const label = (i, labels, project = 'demo/app') => ({ ...issue(i, `Labelled ${i}`, 'carol'), labels, references: { full: `${project}#${i}` } });
  const tokens = people();
  tokens.tokA.reviewing = [mrFor(31, 'Carol MR to review', 'alice')];
  tokens.tokA.approvals = ['alice'];
  tokens.tokA.labelled = [label(41, ['Team::Pay']), label(42, ['Team::Pay'], 'other/app'), label(43, ['Other'])];
  const h = await open(t, { tokens });
  const a = await visitor(h);
  const titles = async () => (await a.get('/api/board')).data.cards.map((c) => c.title).sort();
  assert.deepEqual(await titles(), ['Alice work']);

  const res = await a.post('/api/layout', { layout: pageWith({ sources: { reviewing: true, labels: [{ label: 'Team::Pay', scope: 'anywhere' }] } }) });
  assert.equal(res.data.refetch, true);
  const cards = (await a.get('/api/board')).data.cards;
  assert.deepEqual(cards.map((c) => c.title).sort(), ['Alice work', 'Carol MR to review', 'Labelled 41', 'Labelled 42']);
  assert.deepEqual(cards.find((c) => c.title === 'Carol MR to review').roles, { assigned: false, wrote: false, reviewing: true, approved: true });
  assert.equal(cards.find((c) => c.title === 'Alice work').roles.reviewing, false);

  await a.post('/api/layout', { layout: pageWith({ sources: { assigned: false, labels: [{ label: 'Team::Pay', scope: 'project', path: 'other/app', kind: 'issues' }] } }) });
  assert.deepEqual(await titles(), ['Labelled 42']);
  assert.equal((await a.post('/api/layout', { layout: pageWith({ sources: { assigned: false, labels: [{ label: 'Team::Pay', scope: 'project', path: 'other/app', kind: 'issues' }] } }, { theme: 'light' }) })).data.refetch, false);
});

test('a saved layout is cleaned, kept with the world, and lets cards move into your own columns', async (t) => {
  const h = await open(t);
  const a = await visitor(h);
  const cols = [{ type: 'Column', props: { id: 'payments', title: 'Payments', color: '#ff0000', statuses: [] } }, { type: 'Column', props: { id: 'review', title: 'With reviewer', color: 'url(evil)' } }];
  const res = await a.post('/api/layout', { layout: { ...pageWith({ columns: cols }, { theme: 'light' }), evil: 1 } });
  assert.equal(res.status, 200);
  const board = (await a.get('/api/board')).data;
  assert.equal(columnsOf(board.layout)[0].title, 'Payments');
  assert.equal(columnsOf(board.layout)[1].color, '#b18cff');
  assert.equal(board.layout.page.root.props.theme, 'light');
  assert.equal(board.layout.evil, undefined);
  const card = board.cards[0];
  assert.equal((await a.post('/api/move', { cardId: card.id, column: 'payments', auto: card.auto })).status, 200);
  assert.equal((await a.post('/api/move', { cardId: card.id, column: 'gone', auto: card.auto })).status, 400);
  assert.equal((await a.post('/api/layout', { layout: 'x' })).status, 400);

  const file = (await a.get('/api/hub/world')).data;
  await a.post('/api/hub/logout');
  const again = await visitor(h);
  assert.equal((await again.get('/api/board')).data.layout, null);
  assert.equal((await again.post('/api/hub/world', file)).status, 200);
  const back = (await again.get('/api/board')).data;
  assert.equal(columnsOf(back.layout)[0].title, 'Payments');
  assert.equal(back.cards[0].column, 'payments');
});
