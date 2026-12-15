'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Layout = require('../shared/layout.ts');
const { findPinned, searchPins, refUrl } = require('../shared/pins.ts');

const it = (ref, title) => ({ ref, title });
const card = (id, title, issues = [], mrs = []) => ({ id, title, issues, mrs });
const cards = [
  card('a', 'Login page', [it('demo/app#12', 'Login page')], [it('demo/api!34', 'Login API')]),
  card('b', 'Export to CSV', [it('demo/app#120', 'Export to CSV')]),
  card('c', 'Login again', [], [it('demo/web!12', 'Login again')]),
  { ...card('d', 'Old login', [it('demo/web#12', 'Old login')]), done: true, backlog: true },
];
const refs = (q, taken) => searchPins(cards, q, taken).map((r) => r.ref);
const pinsIn = (pins) => { let n = null; Layout.walkSite(Layout.sanitize({ page: { root: { props: {} }, content: [{ type: 'Pinned', props: { id: 'Pinned-1', pins } }] } }), (x) => { if (x.type === 'Pinned') n ||= x; }); return n.props.pins; };

test('pins are found by work item or MR, in the order they were picked', () => {
  assert.deepEqual(findPinned(cards, ['demo/web!12', 'demo/api!34']).map((p) => [p.ref, p.card?.id]), [['demo/web!12', 'c'], ['demo/api!34', 'a']]);
});

test('a finished card is still found, and one no longer on the board keeps its place without a card', () => {
  assert.deepEqual(findPinned(cards, ['demo/gone#1', 'demo/web#12']).map((p) => [p.ref, p.card?.id]), [['demo/gone#1', undefined], ['demo/web#12', 'd']]);
});

test('a card pinned by both its work item and its MR shows once', () => {
  assert.deepEqual(findPinned(cards, ['demo/app#12', 'demo/api!34']).map((p) => p.ref), ['demo/app#12']);
});

test('search by number: # means work items, ! means MRs, the exact number first', () => {
  assert.deepEqual(refs('#12'), ['demo/app#12', 'demo/web#12', 'demo/app#120']);
  assert.deepEqual(refs('!12'), ['demo/web!12']);
  assert.deepEqual(refs('!34'), ['demo/api!34']);
  assert.deepEqual(refs('12'), ['demo/app#12', 'demo/web!12', 'demo/web#12', 'demo/app#120']);
});

test('search by words, by project and number, or by a pasted link', () => {
  assert.deepEqual(refs('LOGIN page'), ['demo/app#12']);
  assert.deepEqual(refs('demo/web#12'), ['demo/web#12']);
  assert.deepEqual(refs('https://gitlab.example.com/demo/app/-/issues/12'), ['demo/app#12']);
  assert.deepEqual(refs('https://gitlab.example.com/demo/app/-/work_items/120?x=1'), ['demo/app#120']);
  assert.deepEqual(refs('https://gitlab.example.com/demo/api/-/merge_requests/34#note_5'), ['demo/api!34']);
  assert.deepEqual([refs(''), refs('  '), refs('nothing like it')], [[], [], []]);
});

test('cards already pinned are not offered again, and a long list is cut', () => {
  assert.deepEqual(refs('#12', ['demo/api!34']), ['demo/web#12', 'demo/app#120']);
  const many = Array.from({ length: 30 }, (_, i) => card(String(i), 'Same', [it(`demo/app#${i + 1}`, 'Same')]));
  assert.equal(searchPins(many, 'same', []).length, 8);
});

test('the link of a card that is gone', () => {
  assert.equal(refUrl('https://gitlab.example.com', 'demo/sub/app#12'), 'https://gitlab.example.com/demo/sub/app/-/issues/12');
  assert.equal(refUrl('https://gitlab.example.com/', 'demo/api!34'), 'https://gitlab.example.com/demo/api/-/merge_requests/34');
});

test('a saved page keeps up to five real references, each once', () => {
  assert.deepEqual(pinsIn(['demo/app#1', 'demo/app#1', 'app#2', 'demo/app', 7, null, 'demo/app#x', 'javascript:alert(1)#1', 'demo/../etc#1', 'demo/sub.x/a-b_c!2']), ['demo/app#1', 'demo/sub.x/a-b_c!2']);
  assert.equal(pinsIn(Array.from({ length: 9 }, (_, i) => `demo/app#${i}`)).length, 5);
  assert.deepEqual(pinsIn('demo/app#1'), []);
  assert.equal(Layout.COMPONENTS.Pinned.kind, 'data');
});
