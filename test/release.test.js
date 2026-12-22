const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../release');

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
const note = (by, body, at, extra = {}) => ({ id: at.length, author: { username: by }, body, created_at: at, system: false, ...extra });
const thread = (notes, { resolved = false, resolvable = true } = {}) => ({ id: notes[0].body.slice(0, 8), notes: notes.map((n) => ({ ...n, resolvable, resolved })) });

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

test('where the release card goes', () => {
  const ask = [{ by: 'lead', about: '!34', text: 'please check', at: '2026-12-18T09:05:00Z' }];
  assert.deepEqual(R.releaseStatus({ state: 'opened', mentions: [], labels: ['DO::Ready for Merge'], mine: 2, total: 4, unresolved: 3 }),
    { auto: 'review', urgent: false, reason: 'Release: Ready for Merge · 2 of 4 MRs are yours · 3 open threads' });
  assert.deepEqual(R.releaseStatus({ state: 'opened', mentions: ask, labels: [], mine: 1, total: 4, unresolved: 0 }),
    { auto: 'review', urgent: true, reason: 'lead mentioned you about !34: please check' });
  assert.equal(R.releaseStatus({ state: 'opened', mentions: [], labels: [], mine: 1, total: 1, unresolved: 0 }).reason, 'Release: 1 of 1 MRs are yours');
  assert.deepEqual(R.releaseStatus({ state: 'merged', mentions: ask, labels: [], mine: 1, total: 1, unresolved: 0 }), { auto: 'approved', urgent: false, reason: 'Released' });
});

test('a finished release leaves Approved for the backlog after a day; other cards wait backlogDays', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const hoursAgo = (h) => new Date(now - h * 3600e3).toISOString();
  const cfg = { backlogDays: 7, releaseBacklogDays: 1 };
  const release = (h, extra = {}) => ({ column: 'approved', approvedAt: hoursAgo(h), release: {}, ...extra });
  assert.equal(R.inBacklog(release(23), cfg, now), false);
  assert.equal(R.inBacklog(release(25), cfg, now), true);
  assert.equal(R.inBacklog({ column: 'approved', approvedAt: hoursAgo(25) }, cfg, now), false);
  assert.equal(R.inBacklog({ column: 'approved', approvedAt: hoursAgo(7 * 24 + 1) }, cfg, now), true);
});

test('the release delay can be changed, and defaults to one day', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const card = { column: 'approved', approvedAt: new Date(now - 30 * 3600e3).toISOString(), release: {} };
  assert.equal(R.inBacklog(card, { backlogDays: 7 }, now), true);
  assert.equal(R.inBacklog(card, { backlogDays: 7, releaseBacklogDays: 2 }, now), false);
});

test('cards outside Approved, or without a time, stay where they are; cancelled ones go straight to the backlog', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const cfg = { backlogDays: 7, releaseBacklogDays: 1 };
  assert.equal(R.inBacklog({ column: 'review', approvedAt: '2026-01-01T00:00:00Z', release: {} }, cfg, now), false);
  assert.equal(R.inBacklog({ column: 'approved', approvedAt: null, release: {} }, cfg, now), false);
  assert.equal(R.inBacklog({ column: 'approved', cancelled: true, release: {} }, cfg, now), true);
  assert.equal(R.inBacklog({ column: 'review', cancelled: true, manual: true }, cfg, now), false);
});
