'use strict';
// Which machines may use the hub. Every join, approval and removal goes into a log where each entry includes the
// hash of the one before it, so a changed or missing entry in the middle shows up.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PENDING_MS = 10 * 60 * 1000;
const MAX_PENDING = 10;
const MAX_WRONG_CODES = 5;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha256(String(a))), Buffer.from(sha256(String(b))));
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
// The cookie secret has two jobs; separate derivations mean the stored proof reveals nothing about the token key.
const derive = (secret, use) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'base64url'), '', `sprint-board:${use}`, 32));
const entryHash = ({ hash, ...e }) => sha256(JSON.stringify(e));

function verifyLog(log) {
  let prev = '';
  log.forEach((e, i) => {
    if (e.seq !== i + 1 || e.prev !== prev || e.hash !== entryHash(e)) throw new Error(`The machine log was changed at entry ${i + 1}. Not starting.`);
    prev = e.hash;
  });
}

function createMembers({ file, now = Date.now, allowSetup = false }) {
  let data = { devices: [], log: [] };
  if (fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8'));
  verifyLog(data.log);
  // Machines from before key pairs existed have to join again.
  data.devices = data.devices.filter((d) => d.publicKey);

  // In memory only: a restart cancels waiting requests.
  const pending = new Map();
  let setup = null;

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }
  function record(action, device, by) {
    const e = { seq: data.log.length + 1, at: new Date(now()).toISOString(), action, device: device.id, name: device.name, by: by.id, byName: by.name, prev: data.log.at(-1)?.hash || '' };
    data.log.push({ ...e, hash: entryHash(e) });
    save();
  }
  const active = () => data.devices.filter((d) => d.status === 'active');
  const needed = () => (active().length >= 3 ? 2 : 1);
  const find = (id) => data.devices.find((d) => d.id === id) || fail(404, 'No such machine');
  function waiting(id) {
    for (const [k, p] of pending) if (now() - p.at > PENDING_MS) pending.delete(k);
    return pending.get(id) || null;
  }
  const request = (id) => waiting(id) || fail(404, 'That request is gone');

  if (allowSetup || !active().length) setup = crypto.randomBytes(9).toString('base64url');

  return {
    setupCode: () => setup,
    active, needed, save,
    log: () => data.log,
    devices: () => data.devices,
    pending: () => { waiting(); return [...pending.values()]; },

    join(name, code, publicKey) {
      const clean = String(name || '').replace(/[^\p{L}\p{N} ._'-]/gu, '').trim().slice(0, 40) || fail(400, 'Give this machine a name');
      if (code && !(setup && same(code, setup))) fail(403, 'Wrong setup code');
      waiting();
      if (!code && pending.size >= MAX_PENDING) fail(429, 'Too many machines are waiting. Try again later.');
      const secret = crypto.randomBytes(32).toString('base64url');
      const device = { id: crypto.randomBytes(8).toString('hex'), name: clean, proof: derive(secret, 'proof').toString('hex'), publicKey, status: 'pending' };
      if (code) {
        setup = null;
        device.status = 'active';
        data.devices.push(device);
        record('setup', device, { id: 'server', name: 'setup code' });
      } else {
        pending.set(device.id, { device, at: now(), code: String(crypto.randomInt(1e6)).padStart(6, '0'), approvals: new Set(), wrong: 0 });
      }
      return { device, secret };
    },

    // The machine a cookie belongs to, or null.
    authenticate(id, secret) {
      const device = data.devices.find((d) => d.id === id) || waiting(id)?.device;
      return device && same(derive(secret, 'proof').toString('hex'), device.proof) ? device : null;
    },
    codeFor: (id) => waiting(id)?.code,

    approve(by, id, code) {
      const p = request(id);
      if (!same(code, p.code)) {
        if (++p.wrong >= MAX_WRONG_CODES) pending.delete(id);
        fail(403, 'That code does not match the one on the new machine');
      }
      if (p.approvals.has(by.id)) return;
      p.approvals.add(by.id);
      record('approved', p.device, by);
      // Approvals from machines suspended since then don't count.
      const valid = [...p.approvals].filter((a) => active().some((d) => d.id === a)).length;
      if (valid < needed()) return;
      pending.delete(id);
      p.device.status = 'active';
      data.devices.push(p.device);
      record('joined', p.device, by);
    },
    reject(by, id) {
      const p = request(id);
      pending.delete(id);
      record('rejected', p.device, by);
    },
    suspend(by, id) {
      const d = find(id);
      if (d.id === by.id) fail(400, 'Use Leave for your own machine');
      if (d.status !== 'active') fail(409, 'That machine is already suspended');
      d.status = 'suspended';
      d.suspendedBy = by.id;
      record('suspended', d, by);
    },
    restore(by, id) {
      const d = find(id);
      if (d.status !== 'suspended') fail(409, 'That machine is not suspended');
      d.status = 'active';
      delete d.suspendedBy;
      record('restored', d, by);
    },
    remove(by, id) {
      const d = find(id);
      if (d.status !== 'suspended') fail(409, 'Suspend the machine first');
      if (d.suspendedBy === by.id && active().length > 1) fail(403, 'A different member must confirm the removal');
      data.devices = data.devices.filter((x) => x !== d);
      record('removed', d, by);
    },
    leave(d) {
      data.devices = data.devices.filter((x) => x !== d);
      record('left', d, d);
    },
  };
}

module.exports = { createMembers, derive, same };
