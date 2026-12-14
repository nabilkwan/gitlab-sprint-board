import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fakeGitlab, startSite, issue, sleep } from './helpers.js';
import * as Layout from '../../shared/layout.ts';

const people = () => ({ alice: { id: 1, issues: [issue(1, 'Alice secret work', 'alice')] }, bob: { id: 2, issues: [issue(2, 'Bob secret work', 'bob')] } });
async function setup(t, vars) {
  const gitlab = await fakeGitlab(people());
  t.after(gitlab.close);
  const site = await startSite(t, gitlab, vars);
  return { gitlab, site };
}
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(300); }
}

test('sign-in', async (t) => {
  const { gitlab, site } = await setup(t);

  await t.test('a stranger sees the sign-in page and no data', async () => {
    const b = site.browser();
    const page = await b.get('/');
    assert.match(page.data, /id="gate"/);
    assert.doesNotMatch((await b.get('/index.html')).data, /id="app"/);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal((await b.get('/api/board')).status, 401);
    assert.equal((await b.get('/api/board', { cookie: `board_session=${'a'.repeat(43)}.${'b'.repeat(43)}`, 'x-secret': 'a' })).status, 401);
    assert.deepEqual((await b.get('/api/hub/state')).data, { stage: 'login', gitlabs: [gitlab.url] });
  });

  await t.test('it asks GitLab for read_api only, with PKCE', async () => {
    const u = new URL((await site.browser().start()).location);
    assert.equal(u.origin + u.pathname, `${gitlab.url}/oauth/authorize`);
    assert.equal(u.searchParams.get('scope'), 'read_api');
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(u.searchParams.get('redirect_uri'), `${site.origin}/oauth/callback`);
    assert.doesNotMatch(u.href, /fake-app-secret/);
  });

  await t.test('only registered GitLabs', async () => {
    assert.equal((await site.browser().get('/oauth/start?gitlab=https://evil.example')).status, 400);
  });

  await t.test('after Authorize, the board opens', async () => {
    const b = site.browser();
    const r = await b.signIn('alice');
    assert.equal(r.location, '/');
    assert.match(r.cookies.join(), /HttpOnly; SameSite=Lax/);
    assert.match((await b.get('/')).data, /id="app"/);
    assert.equal(await b.title(), 'Alice secret work');
  });

  await t.test('an answer meant for another browser, changed, or reused is refused', async () => {
    const a = site.browser();
    const { location } = await a.start();
    const back = gitlab.authorize(location, 'alice');
    const other = site.browser();
    assert.match((await other.get(back)).location, /error=/);
    await other.start();
    assert.match((await other.get(back)).location, /error=/);
    const wrong = new URL(back);
    wrong.searchParams.set('state', 'x');
    assert.match((await a.get(wrong.href)).location, /error=/);
    const ok = site.browser();
    const again = gitlab.authorize((await ok.start()).location, 'alice');
    const jar = new Map(ok.jar);
    assert.equal((await ok.get(again)).location, '/');
    const replay = site.browser();
    for (const [k, v] of jar) replay.jar.set(k, v);
    assert.match((await replay.get(again)).location, /error=/);
  });

  await t.test('clicking Deny returns to the sign-in page', async () => {
    const b = site.browser();
    await b.start();
    assert.equal((await b.get('/oauth/callback?error=access_denied&state=x')).location, '/?error=denied');
  });

  await t.test('more access than read_api is refused', async () => {
    gitlab.scope = 'api';
    const b = site.browser();
    assert.match((await b.signIn('alice')).location, /error=/);
    assert.equal((await b.get('/api/board')).status, 401);
    gitlab.scope = 'read_api';
  });

  await t.test('two people never see each other', async () => {
    const a = site.browser(); const b = site.browser();
    await a.signIn('alice'); await b.signIn('bob');
    const card = (await a.get('/api/board')).data.cards[0];
    assert.equal((await a.post('/api/move', { cardId: card.id, column: 'review', auto: card.auto })).status, 200);
    assert.equal((await a.get('/api/board')).data.cards[0].column, 'review');
    const theirs = (await b.get('/api/board')).data;
    assert.deepEqual(theirs.cards.map((c) => [c.title, c.column]), [['Bob secret work', 'notStarted']]);
  });

  await t.test('other websites cannot post', async () => {
    const a = site.browser();
    await a.signIn('alice');
    for (const origin of ['http://evil.example', '']) assert.equal((await a.post('/api/hub/logout', {}, { origin })).status, 403);
    assert.equal(await a.title(), 'Alice secret work');
  });

  await t.test('signing out cancels the access in GitLab', async () => {
    const a = site.browser();
    await a.signIn('alice');
    await a.title();
    const old = a.cookie();
    const before = gitlab.revoked.length;
    await a.post('/api/hub/logout');
    const gone = gitlab.revoked.slice(before);
    assert.ok(gone.some((x) => x.startsWith('access-alice')) && gone.some((x) => x.startsWith('refresh-alice')));
    assert.equal((await site.browser().get('/api/board', { cookie: old })).status, 401);
  });

  await t.test('a world can be exported and imported', async () => {
    const a = site.browser();
    await a.signIn('alice');
    const card = (await a.get('/api/board')).data.cards[0];
    await a.post('/api/move', { cardId: card.id, column: 'review', auto: card.auto });
    const file = (await a.get('/api/hub/world')).data;
    assert.doesNotMatch(JSON.stringify(file), /access-|refresh-/);
    const b = site.browser();
    await b.signIn('alice');
    assert.equal((await b.post('/api/hub/world', { app: 'x' })).status, 400);
    assert.equal((await b.post('/api/hub/world', file)).status, 200);
    assert.equal((await b.get('/api/board')).data.cards[0].column, 'review');
  });

  await t.test('access cancelled inside GitLab ends the session', async () => {
    const a = site.browser();
    await a.signIn('alice');
    await a.title();
    for (const [k, v] of gitlab.access) if (v === 'alice') gitlab.access.delete(k);
    await a.get('/api/board?refresh=1');
    assert.equal((await a.get('/api/hub/state')).data.stage, 'login');
  });
});

test('saved data is encrypted', async (t) => {
  const { gitlab, site } = await setup(t);
  const a = site.browser();
  await a.signIn('alice');
  const card = (await a.get('/api/board')).data.cards[0];
  await a.post('/api/move', { cardId: card.id, column: 'review', auto: card.auto });
  const layout = Layout.defaultLayout();
  Layout.walk(layout.page.content, (n) => { if (n.type === 'Column' && n.props.id === 'notStarted') n.props.title = 'Payments-column'; });
  assert.equal((await a.post('/api/layout', { layout })).status, 200);
  assert.equal(Layout.columnsOf((await a.get('/api/board')).data.layout)[0].title, 'Payments-column');
  // The built page and its bundle are served after sign-in.
  const script = (await a.get('/')).data.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(script, 'built page links its script');
  assert.equal((await a.get(script)).status, 200);
  // History names cards by project, so the check of the disk below covers it too; it is never exported.
  assert.deepEqual(Object.values((await a.get('/api/history')).data.cards).map((m) => m.at(-1)[0]), ['review']);
  assert.doesNotMatch(JSON.stringify((await a.get('/api/hub/world')).data), /history/);
  await sleep(1000);
  site.stop();
  await sleep(500);
  const files = fs.readdirSync(path.join(site.dir, 'state'), { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  const disk = Buffer.concat(files.map((f) => fs.readFileSync(path.join(f.parentPath, f.name)))).toString('latin1');
  assert.match(disk, /sealed/);
  for (const secret of ['access-alice', 'refresh-alice', 'alice', 'Payments-column', 'demo/app', 'secret work', gitlab.url, ...[...a.jar.values()].map((v) => v.split('.')[0])]) assert.ok(!disk.includes(secret), secret);
});

test('each board syncs on its own timer, only while it is open', async (t) => {
  const { gitlab, site } = await setup(t, { SYNC_SECONDS: 1, IDLE_SECONDS: 4 });
  const a = site.browser();
  await a.signIn('alice');
  await a.title();
  const s = await a.stream();
  await sleep(2500);
  gitlab.people.alice.issues = [{ ...issue(1, 'Renamed in GitLab', 'alice'), updated_at: new Date().toISOString() }];
  assert.equal(await until(async () => (await a.title()) === 'Renamed in GitLab'), true);
  gitlab.down = true;
  assert.equal(await until(async () => (await a.get('/api/hub/state')).data.syncOk === false), true);
  gitlab.down = false;
  assert.equal(await until(async () => (await a.get('/api/hub/state')).data.syncOk === true), true);
  s.close();
  await sleep(7000);
  const calls = gitlab.calls;
  await sleep(4000);
  assert.equal(gitlab.calls, calls);
  assert.equal(await a.title(), 'Renamed in GitLab');
});

test('the access token is renewed before it ends', async (t) => {
  const gitlab = await fakeGitlab(people());
  t.after(gitlab.close);
  gitlab.expiresIn = 3;
  const site = await startSite(t, gitlab);
  const a = site.browser();
  await a.signIn('alice');
  for (let i = 0; i < 3; i++) {
    await sleep(2700);
    const [x, y] = await Promise.all([a.get('/api/board?refresh=1'), a.get('/api/notifications')]);
    assert.deepEqual([x.status, y.status], [200, 200]);
  }
  assert.equal(gitlab.refreshes, 3);
});

test('everything is wiped when the visit ends', async (t) => {
  const { gitlab, site } = await setup(t, { VISIT_SECONDS: 6 });
  const a = site.browser();
  await a.signIn('alice');
  assert.equal(await a.title(), 'Alice secret work');
  const s = await a.stream();
  const cut = (async () => { try { for await (const _ of s.res.body); } catch { /* reset */ } return 'cut'; })();
  assert.equal(await Promise.race([cut, sleep(12000)]), 'cut');
  assert.equal((await a.get('/api/board')).status, 401);
  assert.ok(gitlab.revoked.length >= 2);
});
