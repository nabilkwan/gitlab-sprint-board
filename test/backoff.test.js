'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { waitFor, isOutage, retryAfterMs, createGate } = require('../shared/backoff.ts');

const S = 1000;
const MIN = 60 * S;

test('waits double from 10s and stop growing at 5 minutes', () => {
  const top = (n) => waitFor(n, { random: () => 1 });
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 20].map(top), [10 * S, 20 * S, 40 * S, 80 * S, 160 * S, 5 * MIN, 5 * MIN, 5 * MIN]);
});

test('each wait is spread between half and all of its step', () => {
  assert.equal(waitFor(3, { random: () => 0 }), 20 * S);
  assert.equal(waitFor(3, { random: () => 0.5 }), 30 * S);
  for (let i = 0; i < 200; i++) {
    const w = waitFor(9);
    assert.ok(w >= 2.5 * MIN && w <= 5 * MIN, String(w));
  }
});

test('only GitLab being unreachable or overloaded counts as an outage', () => {
  for (const status of [undefined, 0, 500, 502, 503, 504, 429]) assert.equal(isOutage({ status }), true, String(status));
  for (const status of [400, 401, 403, 404, 409, 422]) assert.equal(isOutage({ status }), false, String(status));
});

test('Retry-After is read as seconds or a date, and ignored when missing or odd', () => {
  const now = Date.parse('2026-12-14T10:00:00Z');
  assert.equal(retryAfterMs('120', now), 120 * S);
  assert.equal(retryAfterMs('Mon, 14 Dec 2026 10:03:00 GMT', now), 3 * MIN);
  for (const odd of [null, '', 'soon', '-5', 'Mon, 14 Dec 2026 09:00:00 GMT']) assert.equal(retryAfterMs(odd, now), 0, String(odd));
});

function gateAt(start = 0, extra = {}) {
  const clock = { t: start };
  const events = [];
  const gate = createGate({ now: () => clock.t, random: () => 1, onDown: (s) => events.push(['down', s.tries]), onBack: (s) => events.push(['back', s.tries, s.downFor]), ...extra });
  return { clock, gate, events };
}

test('an open gate lets every call through', () => {
  const { gate } = gateAt();
  assert.equal(gate.ready(), true);
  assert.equal(gate.ready(), true);
  assert.equal(gate.status().down, false);
});

test('after a failure the gate stays shut for the wait, then lets one try through', () => {
  const { clock, gate, events } = gateAt();
  gate.failed(0);
  assert.deepEqual(events, [['down', 1]]);
  assert.equal(gate.status().nextAt, 10 * S);
  clock.t = 9 * S;
  assert.equal(gate.ready(), false);
  clock.t = 10 * S;
  assert.equal(gate.ready(), true, 'the wait is over: one try');
  assert.equal(gate.ready(), false, 'a second caller waits for that try');
  gate.failed(10 * S);
  assert.equal(gate.status().nextAt, 30 * S, 'next wait is 20s');
  assert.equal(gate.status().tries, 2);
  assert.equal(events.length, 1, 'down is reported once');
});

test('failures from one attempt count once', () => {
  const { gate } = gateAt();
  // Five calls start together and all fail.
  for (let i = 0; i < 5; i++) gate.failed(0);
  assert.equal(gate.status().tries, 1);
  assert.equal(gate.status().nextAt, 10 * S);
});

test('a success opens the gate and starts the waits again from 10s', () => {
  const { clock, gate, events } = gateAt();
  gate.failed(0);
  clock.t = 10 * S; gate.ready(); gate.failed(clock.t);
  clock.t = 30 * S; gate.ready(); gate.succeeded();
  assert.equal(gate.status().down, false);
  assert.equal(gate.ready(), true);
  assert.deepEqual(events.at(-1), ['back', 2, 30 * S]);
  gate.failed(clock.t);
  assert.equal(gate.status().nextAt, 40 * S);
});

test('the wait is at least what GitLab asks for, up to 15 minutes', () => {
  const { gate } = gateAt();
  gate.failed(0, 2 * MIN);
  assert.equal(gate.status().nextAt, 2 * MIN);
  const b = gateAt();
  b.gate.failed(0, 60 * MIN);
  assert.equal(b.gate.status().nextAt, 15 * MIN);
  const c = gateAt();
  c.gate.failed(0, 1 * S);
  assert.equal(c.gate.status().nextAt, 10 * S, 'a shorter ask never shortens the wait');
});

test('a try that never reports back frees the gate after 90 seconds', () => {
  const { clock, gate } = gateAt();
  gate.failed(0);
  clock.t = 10 * S;
  assert.equal(gate.ready(), true);
  clock.t = 99 * S;
  assert.equal(gate.ready(), false);
  clock.t = 101 * S;
  assert.equal(gate.ready(), true);
});

test('each counted failure is reported, so pages can show the next try', () => {
  const fails = [];
  const { clock, gate } = gateAt(0, { onFail: (s) => fails.push(s.tries) });
  gate.failed(0);
  gate.failed(0);
  clock.t = 10 * S; gate.ready(); gate.failed(clock.t);
  assert.deepEqual(fails, [1, 2]);
});
