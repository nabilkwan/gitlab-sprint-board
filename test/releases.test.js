'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../shared/releases.ts');

const WEB = 'https://gitlab.example.com';
const url = (iid, project = 'group/worker') => `${WEB}/${project}/-/merge_requests/${iid}`;
const description = [
  '## What does this MR do?',
  '### Improvement',
  `+ ${url(31)}+ @alice / EM: @lead`,
  `+ ${url(34)}+ @me / EM: @lead`,
  '### Fixing',
  `+ ${url(36)}+ @bob / EM: @lead`,
  `+ ${url(38)}+ @me / EM: @lead`,
  '**Refer to MR ' + url(34) + '+**',
  'Deploy before the MR for group/web#9.',
].join('\n');
const isBot = (u) => !u || /bot$/i.test(u.username);
const note = (by, body, at) => ({ id: at.length, author: { username: by }, body, created_at: at, system: false });
const thread = (notes, { resolved = false, resolvable = true } = {}) => ({ id: notes[0].body.slice(0, 8), notes: notes.map((n) => ({ ...n, resolvable, resolved })) });
const NOW = Date.parse('2026-12-22T12:00:00Z');
const hoursAgo = (h) => new Date(NOW - h * 3600e3).toISOString();

test('a release is an MR named "Release ..." into master or main', () => {
  assert.equal(R.isRelease({ title: 'Release Worker 202612181508', target_branch: 'master' }), true);
  assert.equal(R.isRelease({ title: 'release web 1', target_branch: 'main' }), true);
  assert.equal(R.isRelease({ title: 'Release Worker 2026', target_branch: 'UAT' }), false);
  assert.equal(R.isRelease({ title: 'fix: release the lock', target_branch: 'master' }), false);
});

test('it lists every MR in the release once, with who did it', () => {
  const items = R.releaseItems(description, WEB);
  assert.deepEqual(items.map((i) => [i.ref, i.by]), [['group/worker!31', 'alice'], ['group/worker!34', 'me'], ['group/worker!36', 'bob'], ['group/worker!38', 'me']]);
  assert.equal(items[1].url, url(34));
});

test('your MRs are the ones listed under your name, or ones on your board', () => {
  const items = R.releaseItems(description, WEB);
  assert.deepEqual(R.mineIn(items, 'me', new Set()).map((i) => i.ref), ['group/worker!34', 'group/worker!38']);
  assert.deepEqual(R.mineIn(items, 'me', new Set(['group/worker!36'])).map((i) => i.ref), ['group/worker!34', 'group/worker!36', 'group/worker!38']);
  assert.deepEqual(R.mineIn(items, 'carol', new Set()), []);
});

test('links to MRs in other projects and other hosts are read right or left out', () => {
  const items = R.releaseItems(`+ ${url(5, 'group/sub/web')}+ @me\n+ https://other.example.com/a/b/-/merge_requests/7+ @me\n+ ${url(5, 'group/sub/web')}+ @me`, WEB);
  assert.deepEqual(items.map((i) => i.ref), ['group/sub/web!5']);
});

test('a mention in an open thread asks for you, with the MR it is about', () => {
  const discussions = [
    thread([note('coderabbit-bot', 'Possible null dereference in the retry loop.', '2026-12-18T09:00:00Z'), note('lead', '@me — this is your change from !34, please take a look at the comment above.', '2026-12-18T09:05:00Z')]),
    thread([note('lead', '@alice — this is your change from !31.', '2026-12-18T09:06:00Z')]),
  ];
  const open = R.openMentions(discussions, 'me', isBot);
  assert.equal(open.length, 1);
  assert.equal(open[0].by, 'lead');
  assert.equal(open[0].about, '!34');
  assert.match(open[0].text, /null dereference/);
});

test('a mention stops asking once the thread is resolved or you answered after it', () => {
  const ask = note('lead', '@me please check !38', '2026-12-18T09:05:00Z');
  assert.equal(R.openMentions([thread([ask], { resolved: true })], 'me', isBot).length, 0);
  assert.equal(R.openMentions([thread([ask, note('me', 'Fixed in !40', '2026-12-18T10:00:00Z')])], 'me', isBot).length, 0);
  assert.equal(R.openMentions([thread([ask, note('lead', 'any news?', '2026-12-18T11:00:00Z')])], 'me', isBot).length, 1);
});

test('a plain comment mentioning you counts until you comment on the release after it', () => {
  const ask = thread([note('lead', 'Hi @me, can you look at the env keys?', '2026-12-18T09:05:00Z')], { resolvable: false });
  assert.equal(R.openMentions([ask], 'me', isBot).length, 1);
  const reply = thread([note('me', 'Added them.', '2026-12-18T09:30:00Z')], { resolvable: false });
  assert.equal(R.openMentions([ask, reply], 'me', isBot).length, 0);
});

test('only you count: other names that start the same, bots and your own notes do not', () => {
  const discussions = [
    thread([note('lead', '@meadow please check', '2026-12-18T09:00:00Z')]),
    thread([note('deploy-bot', '@me pipeline failed', '2026-12-18T09:01:00Z')]),
    thread([note('me', 'cc @me', '2026-12-18T09:02:00Z')]),
    thread([note('lead', 'thanks @me.', '2026-12-18T09:03:00Z')]),
  ];
  assert.deepEqual(R.openMentions(discussions, 'me', isBot).map((m) => m.text), ['thanks @me.']);
});

test('what a release card says about itself', () => {
  const ask = [{ by: 'lead', about: '!34', text: 'please check', at: '2026-12-18T09:05:00Z' }];
  assert.deepEqual(R.releaseStatus({ state: 'opened', mentions: [], labels: ['DO::Ready for Merge'], mine: 2, total: 4, unresolved: 3 }),
    { asked: false, finished: false, reason: 'Release: Ready for Merge · 2 of 4 MRs are yours · 3 open threads' });
  assert.deepEqual(R.releaseStatus({ state: 'opened', mentions: ask, labels: [], mine: 1, total: 4, unresolved: 0 }),
    { asked: true, finished: false, reason: 'lead mentioned you about !34: please check' });
  assert.equal(R.releaseStatus({ state: 'opened', mentions: [], labels: [], mine: 1, total: 1, unresolved: 0 }).reason, 'Release: 1 of 1 MRs are yours');
  assert.deepEqual(R.releaseStatus({ state: 'merged', mentions: ask, labels: [], mine: 1, total: 1, unresolved: 0 }), { asked: false, finished: true, reason: 'Released' });
  assert.deepEqual(R.releaseStatus({ state: 'closed', mentions: [], labels: [], mine: 1, total: 1, unresolved: 0 }), { asked: false, finished: true, reason: 'Closed without releasing' });
});

test('in the section: asked first, then the other open releases, then finished ones', () => {
  const rel = (id, extra) => ({ id, asked: false, finishedAt: null, updatedAt: hoursAgo(5), ...extra });
  const list = [
    rel('done-old', { finishedAt: hoursAgo(20) }),
    rel('open-old', { updatedAt: hoursAgo(30) }),
    rel('asked', { asked: true, updatedAt: hoursAgo(40) }),
    rel('done-new', { finishedAt: hoursAgo(2) }),
    rel('open-new', { updatedAt: hoursAgo(1) }),
  ];
  assert.deepEqual(R.orderReleases(list).map((r) => r.id), ['asked', 'open-new', 'open-old', 'done-new', 'done-old']);
});

test('a finished release stays a day from when GitLab merged or closed it, even if the board was off then', () => {
  assert.equal(R.inBacklog({ finishedAt: hoursAgo(23) }, 1, NOW), false);
  assert.equal(R.inBacklog({ finishedAt: hoursAgo(25) }, 1, NOW), true);
  // Merged 30 hours ago while the board was off: straight to the backlog on the first sync.
  assert.equal(R.inBacklog({ finishedAt: hoursAgo(30) }, 1, NOW), true);
  // Merged 6 hours ago while off: 18 hours left, not a full day.
  assert.equal(R.inBacklog({ finishedAt: hoursAgo(6) }, 1, NOW), false);
  assert.equal(R.inBacklog({ finishedAt: hoursAgo(6) }, 1, NOW + 18.1 * 3600e3), true);
  assert.equal(R.inBacklog({ finishedAt: null }, 1, NOW), false);
  assert.equal(R.inBacklog({ finishedAt: hoursAgo(30) }, 2, NOW), false);
});

// ---------- the Releases section on a page ----------
const L = require('../shared/layout.ts');
const types = (nodes) => { const out = []; L.walk(nodes, (n) => out.push(n.type)); return out; };
const before = (nodes, a, b) => { const t = types(nodes); const i = t.indexOf(a), j = t.indexOf(b); return i >= 0 && i < j && t.slice(i + 1, j).every((x) => x === 'Group'); };

test('every ready-made page has the Releases section right above the board', () => {
  for (const name of Object.keys(L.TEMPLATES)) {
    const layout = L.defaultLayout(name);
    assert.equal(layout.v, 5);
    assert.ok(before(layout.page.content, 'Releases', 'Board'), name);
  }
});

test('the section keeps its own title and how long finished releases stay', () => {
  const page = L.sanitize({ v: 5, page: { root: { props: {} }, content: [{ type: 'Releases', props: { id: 'r', style: {}, title: 'Ship it', days: 3 } }, { type: 'Releases', props: { id: 's', style: {}, days: 99 } }] } });
  const [a, b] = page.page.content.filter((x) => x.type === 'Releases');
  assert.equal(a.props.title, 'Ship it');
  assert.equal(a.props.days, 3);
  assert.equal(b.props.days, 14);
  assert.equal(L.COMPONENTS.Releases.kind, 'data');
});

test('a page saved before releases gets the section once, above its board, wherever the board sits', () => {
  const old = {
    v: 4,
    page: { root: { props: {} }, content: [
      { type: 'Heading', props: { id: 'h', style: {}, text: 'Mine' } },
      { type: 'Split', props: { id: 'sp', style: {}, at: 70, left: [{ type: 'Urgent', props: { id: 'u', style: {} } }, { type: 'Board', props: { id: 'b', style: {}, columns: L.defaultColumns() } }], right: [{ type: 'Notes', props: { id: 'n', style: {} } }] } },
    ] },
  };
  const up = L.sanitize(old);
  assert.equal(up.v, 5);
  assert.deepEqual(up.page.content.find((x) => x.type === 'Split').props.left.map((x) => x.type), ['Urgent', 'Releases', 'Board']);
  // Read again (as after a save), it isn't added a second time.
  assert.equal(types(L.sanitize(up).page.content).filter((t) => t === 'Releases').length, 1);
});

test('once you remove the section it stays removed, and a page without a board is left alone', () => {
  const page = (v, content) => ({ v, page: { root: { props: {} }, content } });
  const boardOnly = [{ type: 'Board', props: { id: 'b', style: {}, columns: L.defaultColumns() } }];
  assert.ok(!types(L.sanitize(page(5, boardOnly)).page.content).includes('Releases'));
  assert.ok(!types(L.sanitize(page(4, [{ type: 'Notes', props: { id: 'n', style: {} } }])).page.content).includes('Releases'));
  const already = [{ type: 'Releases', props: { id: 'r', style: {} } }, ...boardOnly];
  assert.equal(types(L.sanitize(page(4, already)).page.content).filter((t) => t === 'Releases').length, 1);
});

test('on a site with the board on another page, the section goes on that page', () => {
  const up = L.sanitize({
    v: 4,
    page: { root: { props: {} }, content: [{ type: 'Notes', props: { id: 'n', style: {} } }] },
    pages: [{ id: 'work', name: 'Work', slug: 'work', icon: 'folder', page: { root: { props: {} }, content: [{ type: 'Board', props: { id: 'b', style: {}, columns: L.defaultColumns() } }] } }],
  });
  assert.ok(!types(up.page.content).includes('Releases'));
  assert.deepEqual(up.pages[0].page.content.map((x) => x.type).filter((t) => t !== 'Header'), ['Releases', 'Board']);
});

// ---------- the server finds them ----------
const { createBoard } = require('../board.js');
const { fakeGitlab, mrFor } = require('./helpers');

// Release descriptions hold full MR links, so the fake GitLab starts first and its address goes into them.
const tokens = {};
async function urlOf(t) {
  const gitlab = await fakeGitlab(tokens);
  t.after(gitlab.close);
  return gitlab.url;
}
async function boardWith(t, { releases, discussions = {} }) {
  const mine = { ...mrFor(5, 'Retry the settlement upload', 'bob', 'alice'), assignees: [{ username: 'alice' }] };
  const url = releases[0].web_url.replace(/\/demo\/.*$/, '');
  tokens.tokA = { id: 1, username: 'alice', authored: [mine], releases, discussions };
  const gitlab = { url };
  const board = createBoard({
    config: { ...require('../hub.config.example.json'), gitlabUrl: gitlab.url, me: 'alice', live: false, localFolders: {}, draftsDir: null },
    token: 'tokA', store: { load: () => null, save() {} }, log() {}, logError() {},
  });
  t.after(() => board.stop());
  const res = await new Promise((resolve, reject) => {
    let status = 0;
    let out = '';
    const r = { headersSent: false, writeHead: (st) => { status = st; r.headersSent = true; }, write: (x) => { out += x; }, end: (x) => { if (x) out += x; resolve({ status, data: JSON.parse(out || 'null') }); }, setHeader() {} };
    board.handleApi({ method: 'GET', headers: { host: 'board.test' }, on() {} }, r, new URL('/api/board', 'http://board.test')).catch(reject);
  });
  assert.equal(res.status, 200);
  return { ...res.data, call: (path) => get(board, path) };
}
function get(board, path) {
  return new Promise((resolve, reject) => {
    let status = 0;
    let out = '';
    const r = { headersSent: false, writeHead: (st) => { status = st; r.headersSent = true; }, write: (x) => { out += x; }, end: (x) => { if (x) out += x; resolve({ status, data: JSON.parse(out || 'null') }); }, setHeader() {} };
    board.handleApi({ method: 'GET', headers: { host: 'board.test' }, on() {} }, r, new URL(path, 'http://board.test')).catch(reject);
  });
}
const release = (iid, gitlabUrl, extra = {}) => ({
  id: 7000 + iid, iid, project_id: 8, title: `Release Api 2026121${iid}`, state: 'opened', author: { username: 'deploy-bot' }, assignees: [], reviewers: [],
  references: { full: `demo/api!${iid}` }, web_url: `${gitlabUrl}/demo/api/-/merge_requests/${iid}`, source_branch: 'UAT', target_branch: 'master', labels: ['DO::Release Queue'],
  description: `+ ${gitlabUrl}/demo/api/-/merge_requests/5+ @alice / EM: @lead\n+ ${gitlabUrl}/demo/api/-/merge_requests/6+ @bob / EM: @lead`,
  created_at: '2026-12-20T00:00:00Z', updated_at: new Date().toISOString(), ...extra,
});

test('a release listing your MR is in the releases, not on the board, and both link to each other', async (t) => {
  const url = await urlOf(t);
  const data = await boardWith(t, { releases: [release(40, url)] });
  assert.deepEqual(data.releases.map((r) => r.id), ['m:demo/api!40']);
  assert.ok(!data.cards.some((c) => c.id === 'm:demo/api!40'));
  const r = data.releases[0];
  assert.equal(r.asked, false);
  assert.equal(r.finishedAt, null);
  assert.equal(r.release.stage, 'Release Queue');
  assert.equal(r.release.total, 2);
  assert.deepEqual(r.release.yours.map((y) => [y.ref, y.cardId]), [['demo/api!5', 'm:demo/api!5']]);
  const mine = data.cards.find((c) => c.id === 'm:demo/api!5');
  assert.deepEqual(mine.releases.map((x) => [x.ref, x.cardId, x.asked]), [['demo/api!40', 'm:demo/api!40', false]]);
});

test('a mention waiting for you marks the release as asking, first in the list', async (t) => {
  const url = await urlOf(t);
  const ask = { id: 'd1', notes: [{ id: 11, body: '@alice please check !5, the upload fails on UAT', system: false, resolvable: true, resolved: false, created_at: '2026-12-21T09:00:00Z', author: { username: 'lead' } }] };
  const data = await boardWith(t, { releases: [release(41, url), release(42, url, { updated_at: '2026-12-01T00:00:00Z' })], discussions: { 42: [ask] } });
  assert.deepEqual(data.releases.map((r) => [r.id, r.asked]), [['m:demo/api!42', true], ['m:demo/api!41', false]]);
  assert.match(data.releases[0].reason, /^lead mentioned you about !5: /);
  assert.equal(data.cards.find((c) => c.id === 'm:demo/api!5').releases.find((x) => x.ref === 'demo/api!42').asked, true);
});

test('a merged release keeps GitLab\'s merge time, and releases not listing you are left out', async (t) => {
  const url = await urlOf(t);
  const merged = release(43, url, { state: 'merged', merged_at: '2026-12-21T10:00:00Z' });
  const others = release(44, url, { description: `+ ${url}/demo/api/-/merge_requests/6+ @bob / EM: @lead` });
  const notRelease = release(45, url, { title: 'Release notes for the API', target_branch: 'UAT' });
  const data = await boardWith(t, { releases: [merged, others, notRelease] });
  assert.deepEqual(data.releases.map((r) => [r.id, r.finishedAt, r.done]), [['m:demo/api!43', '2026-12-21T10:00:00Z', true]]);
  assert.equal(data.releases[0].reason, 'Released');
});

test('the backlog takes finished releases after the days set on the first Releases section, 1 without one', () => {
  const site = (content, pages = []) => L.sanitize({ v: 5, page: { root: { props: {} }, content }, pages });
  assert.equal(L.releaseDays(site([{ type: 'Notes', props: { id: 'n', style: {} } }])), 1);
  assert.equal(L.releaseDays(site([{ type: 'Releases', props: { id: 'r', style: {}, days: 3 } }])), 3);
  const other = [{ id: 'p', name: 'Ship', slug: 'ship', icon: 'folder', page: { root: { props: {} }, content: [{ type: 'Releases', props: { id: 'r2', style: {}, days: 2 } }] } }];
  assert.equal(L.releaseDays(site([], other)), 2);
});

test('comments on a release are in your notifications, opening the release', async (t) => {
  const url = await urlOf(t);
  const at = new Date(Date.now() - 3600e3).toISOString();
  const ask = { id: 'd1', notes: [{ id: 21, body: '@alice the upload in !5 fails on UAT', system: false, resolvable: true, resolved: false, created_at: at, author: { username: 'lead', name: 'Lead' } }] };
  const data = await boardWith(t, { releases: [release(46, url)], discussions: { 46: [ask] } });
  const res = await data.call('/api/notifications');
  assert.equal(res.status, 200);
  const hit = res.data.items.find((i) => i.target.ref === 'demo/api!46');
  assert.ok(hit, 'the comment on the release is listed');
  assert.equal(hit.actor.username, 'lead');
  assert.equal(hit.cardId, 'm:demo/api!46');
});

// ---------- one danger scale for severity and priority ----------
test('charts colour severity and P labels on the danger scale the pills use: 1 calm to 5 most urgent', () => {
  assert.deepEqual(['1', '2', '3', '4', '5'].map((k) => L.dangerLevel({ by: 'severity', prefix: '' }, k)), [1, 2, 3, 4, 5]);
  assert.deepEqual(['P4', 'P3', 'P2', 'P1', 'P0'].map((k) => L.dangerLevel({ by: 'label', prefix: 'P' }, k)), [1, 2, 3, 4, 5]);
  assert.equal(L.dangerLevel({ by: 'label', prefix: 'p' }, 'P1'), 4);
  // Other labels, projects and "no label" keep the chart's own colours.
  assert.equal(L.dangerLevel({ by: 'label', prefix: 'Type::' }, 'Type::bug'), 0);
  assert.equal(L.dangerLevel({ by: 'label', prefix: 'P' }, 'Platform'), 0);
  assert.equal(L.dangerLevel({ by: 'project', prefix: '' }, 'demo/P1'), 0);
  assert.equal(L.dangerLevel({ by: 'severity', prefix: '' }, ''), 0);
});
