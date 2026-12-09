'use strict';
// Public/private keys.
// - The server's pair (new on every start, in memory only): browsers seal their GitLab token with its public half.
// - Each browser's pair: its private half never leaves the browser. The browser signs a one-time number to show it
//   holds it, and gets a 10-minute session, so cookies copied off a machine soon stop working.
const crypto = require('node:crypto');

const SESSION_MS = 10 * 60 * 1000;
const NONCE_MS = 2 * 60 * 1000;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const bytes = (s) => Buffer.from(String(s), 'base64url');

function createKeys({ now }) {
  const server = crypto.createECDH('prime256v1');
  const serverKey = server.generateKeys();
  const nonceSecret = crypto.randomBytes(32);
  const used = new Map(); // nonce -> when it expires
  const sessions = new Map(); // session id -> { device, ends }

  const sign = (text) => crypto.createHmac('sha256', nonceSecret).update(text).digest('base64url');
  function nonce() {
    const text = `${now()}.${crypto.randomBytes(12).toString('base64url')}`;
    return `${text}.${sign(text)}`;
  }
  function nonceIsFresh(n) {
    const [at, random, mac] = n.split('.');
    const want = sign(`${at}.${random}`);
    return mac?.length === want.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want)) && now() - Number(at) < NONCE_MS && !used.has(n);
  }

  // Checks that the sender holds the private half of publicKey. Returns publicKey.
  function checkProof({ publicKey, nonce: n, signature }, origin) {
    let ok = false;
    try {
      const key = crypto.createPublicKey({ key: bytes(publicKey), format: 'der', type: 'spki' });
      ok = key.asymmetricKeyDetails?.namedCurve === 'prime256v1' && nonceIsFresh(String(n))
        && crypto.verify('sha256', Buffer.from(`sprint-board:prove:${origin}:${n}`), { key, dsaEncoding: 'ieee-p1363' }, bytes(signature));
    } catch { /* malformed key */ }
    if (!ok) fail(401, "This browser couldn't prove who it is. Reload the page.");
    used.set(String(n), now() + NONCE_MS);
    return publicKey;
  }

  // Opens a token sealed for this server by the browser that holds publicKey.
  function unseal(sealed, publicKey) {
    try {
      const theirs = bytes(sealed.key);
      const data = bytes(sealed.data);
      const key = crypto.hkdfSync('sha256', server.computeSecret(theirs), Buffer.concat([theirs, serverKey]), 'sprint-board:sealed-token', 32);
      const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key), bytes(sealed.iv), { authTagLength: 16 });
      d.setAAD(Buffer.from(publicKey)).setAuthTag(data.subarray(-16));
      return Buffer.concat([d.update(data.subarray(0, -16)), d.final()]).toString('utf8');
    } catch { return fail(400, "That token didn't arrive safely. Reload the page and try again."); }
  }

  return {
    serverKey: serverKey.toString('base64url'),
    nonce, checkProof, unseal,
    startSession(device) {
      const id = crypto.randomBytes(32).toString('base64url');
      sessions.set(id, { device, ends: now() + SESSION_MS });
      return id;
    },
    sessionEnds(id, device) {
      const s = sessions.get(id);
      return s && s.device === device && now() < s.ends ? s.ends : null;
    },
    hasSession: (device) => [...sessions.values()].some((s) => s.device === device && now() < s.ends),
    sweep() {
      for (const [n, at] of used) if (now() >= at) used.delete(n);
      for (const [id, s] of sessions) if (now() >= s.ends) sessions.delete(id);
    },
  };
}

module.exports = { createKeys, SESSION_MS };
