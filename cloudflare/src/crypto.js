// Encryption. Everything saved about a visit is locked with AES-256-GCM. The key is made from two halves kept in
// different places: the browser's session secret and the server's MASTER_KEY. Neither opens anything alone.
const utf8 = (s) => new TextEncoder().encode(s);
const b64 = (b) => Buffer.from(b).toString('base64url');
const unb64 = (s) => Buffer.from(s, 'base64url');

export const randomSecret = () => b64(crypto.getRandomValues(new Uint8Array(32)));
export const sha256 = async (s) => b64(await crypto.subtle.digest('SHA-256', utf8(s)));

function master(env) {
  if (String(env.MASTER_KEY || '').length < 32) throw new Error('MASTER_KEY is missing or too short');
  return utf8(env.MASTER_KEY);
}
async function derive(env, secret, use) {
  const base = await crypto.subtle.importKey('raw', utf8(secret), 'HKDF', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: master(env), info: utf8(`sprint-board:${use}`) }, base, 256);
}
export const deriveKey = async (env, secret, use) => crypto.subtle.importKey('raw', await derive(env, secret, use), 'AES-GCM', false, ['encrypt', 'decrypt']);
export const deriveName = async (env, secret, use) => b64(await derive(env, secret, use));

export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return `${b64(iv)}.${b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8(JSON.stringify(value))))}`;
}
export async function open(key, sealed) {
  const [iv, data] = sealed.split('.');
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(data))));
}

// A session cookie is "secret.mark". The mark shows this server issued it, so made-up cookies are turned away at once.
export const makeSession = async (env) => { const s = randomSecret(); return { secret: s, cookie: `${s}.${await deriveName(env, s, 'cookie')}` }; };
export async function readSession(env, cookie) {
  const m = String(cookie || '').match(/^([\w-]{43})\.([\w-]{43})$/);
  if (!m) return null;
  const want = utf8(await deriveName(env, m[1], 'cookie'));
  return crypto.subtle.timingSafeEqual(want, utf8(m[2])) ? m[1] : null;
}
