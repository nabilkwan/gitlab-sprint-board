'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeGitlab, issue } = require('./helpers.js');
const { createBoard } = require('../board.js');
const Layout = require('../shared/layout.ts');
const { projectsOf, wantedBranches, pipelineRows, MAX_BRANCHES } = require('../shared/pipelines.ts');

const page = (...sections) => Layout.sanitize({ page: { root: { props: {} }, content: sections.map((projects, i) => ({ type: 'ProjectPipelines', props: { id: `P-${i}`, projects } })) } });
const projectsIn = (projects) => { let n = null; Layout.walkSite(page(projects), (x) => { if (x.type === 'ProjectPipelines') n ||= x; }); return n.props.projects; };
const at = (path, branch = '') => ({ path, branch });
const card = (over) => ({ issues: [], mrs: [], ...over });
const cards = [
  card({ issues: [{ project: 'demo/web' }], mrs: [{ project: 'demo/api', state: 'opened' }, { project: 'demo/api', state: 'opened' }] }),
  card({ issues: [{ project: 'demo/api' }], mrs: [{ project: 'demo/old', state: 'closed' }] }),
  card({ issues: [{ project: 'demo/done' }], backlog: true }),
  card({ issues: [{ project: 'demo/secret' }], hidden: true }),
];

test('a saved section keeps up to eight project branches, each once', () => {
  assert.deepEqual(projectsIn([at('demo/api'), at('demo/api', 'release/1.x'), at('demo/api'), at(' demo/web ', ' main ')]), [at('demo/api'), at('demo/api', 'release/1.x'), at('demo/web', 'main')]);
  assert.deepEqual(projectsIn([at('demo'), at('demo/../etc'), at('https://x/y'), at('demo/api', 'a..b'), at('demo/api', 'a b'), at('demo/api', '-x'), 'demo/api', null]), []);
  assert.equal(projectsIn(Array.from({ length: 12 }, (_, i) => at(`demo/p${i}`))).length, 8);
  assert.deepEqual(projectsIn('demo/api'), []);
});

test('with none picked, the projects your cards come from, the one with most cards first', () => {
  assert.deepEqual(projectsOf(cards), ['demo/api', 'demo/web']);
});

test('what to ask GitLab for: every section on every page, each branch once, up to a limit', () => {
  assert.deepEqual(wantedBranches(Layout.defaultLayout(), cards), []);
  assert.deepEqual(wantedBranches(page([]), cards), [at('demo/api'), at('demo/web')]);
  assert.deepEqual(wantedBranches(page([at('demo/api', 'main')], [at('demo/api', 'main'), at('demo/x')]), cards), [at('demo/api', 'main'), at('demo/x')]);
  const many = [0, 1, 2, 3, 4].map((s) => Array.from({ length: 8 }, (_, i) => at(`demo/p${s}-${i}`)));
  assert.equal(wantedBranches(page(...many), cards).length, MAX_BRANCHES);
});

test('rows: the failing ones first, then the order picked; one that was not asked for has no result', () => {
  const item = (path, status) => ({ ...at(path), ref: 'main', url: '', pipeline: { status } });
  const items = [item('demo/a', 'success'), item('demo/b', 'failed'), item('demo/c', 'running')];
  const rows = pipelineRows([at('demo/new'), at('demo/c'), at('demo/b'), at('demo/a')], cards, items);
  assert.deepEqual(rows.map((r) => [r.path, r.result?.pipeline.status]), [['demo/b', 'failed'], ['demo/new', undefined], ['demo/c', 'running'], ['demo/a', 'success']]);
  assert.deepEqual(pipelineRows([], cards, items).map((r) => r.path), ['demo/api', 'demo/web']);
});

const line = (id, ref, status) => ({ id, ref, status, web_url: `http://x/p/${id}`, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T01:00:00Z' });
const job = (name, over) => ({ name, stage: 'test', web_url: `http://x/j/${name}`, allow_failure: false, ...over });
const projects = () => ({
  'demo/app': {
    default_branch: 'main',
    pipelines: { main: [line(2, 'main', 'failed'), line(1, 'main', 'success')], 'release/1': [line(3, 'release/1', 'running')] },
    failedJobs: { 2: [job('lint', { allow_failure: true }), job('unit'), job('e2e')] },
  },
  'demo/quiet': { default_branch: 'main', pipelines: {} },
  'demo/locked': { default_branch: 'main' },
});

async function boardWith(t, layout, { faulty = () => null } = {}) {
  const tokens = { tok: { id: 1, username: 'me', issues: [issue(1, 'Work', 'me')], projects: projects() } };
  const asked = [];
  const gitlab = await fakeGitlab(tokens, { fault: (req) => { if (/^\/api\/v4\/projects\/[^/]+(\/pipelines.*)?(\?.*)?$/.test(req.url)) asked.push(decodeURIComponent(req.url.replace('/api/v4/projects/', ''))); return faulty(req); } });
  let clock = Date.now();
  const board = createBoard({ config: { ...require('../hub.config.example.json'), gitlabUrl: gitlab.url, me: 'me', live: false, localFolders: {}, draftsDir: null }, token: 'tok', store: { load: () => ({ layout }), save() {} }, log() {}, logError() {}, now: () => clock });
  t.after(() => { board.stop?.(); gitlab.close(); });
  const get = async (query = '') => {
    let body = '';
    const res = { writeHead(status) { this.status = status; }, end(x) { body = x; } };
    await board.handleApi({ method: 'GET', headers: {} }, res, new URL(`http://x/api/project-pipelines${query}`));
    return JSON.parse(body);
  };
  return { get, asked, tokens, pass: (ms) => { clock += ms; } };
}

test('GitLab is asked for nothing while no page has the section', async (t) => {
  const b = await boardWith(t, Layout.defaultLayout());
  assert.deepEqual(await b.get(), { items: [] });
  assert.deepEqual(b.asked, []);
});

test("the latest pipeline on the project's own branch, with the jobs that failed it", async (t) => {
  const b = await boardWith(t, page([]));
  const { items } = await b.get();
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], {
    path: 'demo/app', branch: '', ref: 'main', url: 'http://x/demo/app',
    pipeline: { id: 2, status: 'failed', url: 'http://x/p/2', at: '2026-12-01T01:00:00Z' },
    failedJobs: [{ name: 'unit', stage: 'test', url: 'http://x/j/unit' }, { name: 'e2e', stage: 'test', url: 'http://x/j/e2e' }],
  });
});

test('a picked branch, a branch without pipelines, and projects that are missing or closed to you', async (t) => {
  const b = await boardWith(t, page([at('demo/app', 'release/1'), at('demo/quiet'), at('demo/locked'), at('demo/gone')]));
  const by = Object.fromEntries((await b.get()).items.map((i) => [i.path, i]));
  assert.equal(by['demo/app'].pipeline.status, 'running');
  assert.deepEqual([by['demo/app'].ref, by['demo/app'].failedJobs], ['release/1', []]);
  assert.deepEqual([by['demo/quiet'].pipeline, by['demo/quiet'].error], [null, undefined]);
  assert.equal(by['demo/locked'].error, 'noAccess');
  assert.equal(by['demo/gone'].error, 'notFound');
});

test('answers are kept for two minutes, and Sync asks again sooner', async (t) => {
  const b = await boardWith(t, page([at('demo/app')]));
  await Promise.all([b.get(), b.get()]);
  const first = b.asked.length;
  assert.equal(first, 3, 'the project, its pipelines and the failed jobs, once for both');
  b.pass(60 * 1000);
  await b.get();
  assert.equal(b.asked.length, first);
  await b.get('?refresh=1');
  assert.equal(b.asked.filter((x) => x.includes('/pipelines?')).length, 2);
  b.pass(121 * 1000);
  await b.get();
  assert.equal(b.asked.filter((x) => x.includes('/pipelines?')).length, 3);
  assert.equal(b.asked.filter((x) => x === 'demo/app').length, 1, 'the default branch is remembered for longer');
});

test('when GitLab fails, the last answer stays; with none yet, the row says so', async (t) => {
  let down = false;
  const b = await boardWith(t, page([at('demo/app')]), { faulty: () => (down ? { status: 503 } : null) });
  await b.get();
  down = true;
  b.pass(121 * 1000);
  assert.equal((await b.get()).items[0].pipeline.status, 'failed');
  const c = await boardWith(t, page([at('demo/app')]), { faulty: () => ({ status: 503 }) });
  assert.equal((await c.get()).items[0].error, 'failed');
});
