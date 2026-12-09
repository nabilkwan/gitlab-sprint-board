// The front door: sign-in, sessions and pages. Each person's board runs in its own Durable Object (world.js).
import { createSend } from '../../http.js';
import { deriveKey, deriveName, makeSession, open, randomSecret, readSession, seal, sha256 } from './crypto.js';
import { appFor, apps, authorizeUrl, exchange, revoke, whoAmI } from './oauth.js';

export { World } from './world.js';

const SIGN_IN_MS = 10 * 60 * 1000;

function cookies(request) {
  return new Map((request.headers.get('Cookie') || '').split(';').map((c) => { const i = c.indexOf('='); return [c.slice(0, i).trim(), c.slice(i + 1).trim()]; }));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const secure = url.protocol === 'https:';
    const SESSION = `${secure ? '__Host-' : ''}board_session`;
    const SIGNING_IN = `${secure ? '__Host-' : ''}board_signin`;
    const setCookie = (name, value, seconds) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${value ? seconds : 0}${secure ? '; Secure' : ''}`;
    const json = (status, data) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...createSend('').headers } });
    const redirect = (to, ...set) => {
      const headers = new Headers({ Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      for (const c of set) headers.append('Set-Cookie', c);
      return new Response(null, { status: 302, headers });
    };
    const callback = `${url.origin}/oauth/callback`;
    const signInKey = () => deriveKey(env, 'sign-in', 'sign-in');

    if (!['GET', 'HEAD', 'POST'].includes(request.method)) return json(405, { error: 'not allowed' });
    if (request.method === 'POST' && request.headers.get('Origin') !== url.origin) return json(403, { error: 'cross-origin' });

    if (url.pathname === '/oauth/start') {
      const app = appFor(env, url.searchParams.get('gitlab'));
      if (!app) return json(400, { error: 'That GitLab is not set up here' });
      const state = randomSecret();
      const verifier = randomSecret();
      const ticket = await seal(await signInKey(), { state, verifier, gitlab: app.url, at: Date.now() });
      return redirect(authorizeUrl(app, { redirect: callback, state, challenge: await sha256(verifier) }), setCookie(SIGNING_IN, ticket, SIGN_IN_MS / 1000));
    }

    if (url.pathname === '/oauth/callback') {
      const clear = setCookie(SIGNING_IN, '');
      if (url.searchParams.get('error')) return redirect('/?error=denied', clear);
      let granted = null;
      let app = null;
      try {
        const t = await open(await signInKey(), cookies(request).get(SIGNING_IN));
        if (t.state !== url.searchParams.get('state') || Date.now() - t.at > SIGN_IN_MS) throw new Error('state');
        app = appFor(env, t.gitlab);
        granted = await exchange(app, { code: url.searchParams.get('code'), verifier: t.verifier, redirect: callback });
        const username = await whoAmI(app, granted.access);
        const { secret, cookie } = await makeSession(env);
        const visit = Number(env.VISIT_SECONDS);
        await env.WORLD.get(env.WORLD.idFromName(await deriveName(env, secret, 'world')))
          .create(secret, { gitlab: app.url, username, tokens: granted, callback }, Date.now() + visit * 1000);
        return redirect('/', clear, setCookie(SESSION, cookie, visit));
      } catch (e) {
        console.error('Sign-in failed:', e.message);
        if (granted) await revoke(app, granted);
        return redirect('/?error=failed', clear);
      }
    }

    const secret = await readSession(env, cookies(request).get(SESSION));
    const world = secret && env.WORLD.get(env.WORLD.idFromName(await deriveName(env, secret, 'world')));

    if (url.pathname.startsWith('/api/')) {
      let res = null;
      if (world) {
        const headers = new Headers(request.headers);
        headers.set('X-Secret', secret);
        headers.delete('Cookie');
        res = await world.fetch(new Request(request, { headers }));
      }
      if (url.pathname === '/api/hub/state' && (!res || res.status === 401)) return json(200, { stage: 'login', gitlabs: apps(env).map((a) => a.url) });
      return res || json(401, { error: 'Sign in first' });
    }

    if (['/', '/index.html', '/cloud.html', '/gate.html'].includes(url.pathname)) {
      const gitlab = world && await world.gitlab(secret);
      const page = await (await env.ASSETS.fetch(new URL(gitlab ? '/index.html' : '/cloud.html', url))).text();
      const html = gitlab ? page.replace('</head>', '  <link rel="stylesheet" href="/hub.css">\n</head>').replace('</body>', '  <script src="/cloud.js"></script>\n</body>') : page;
      return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...createSend(gitlab || '').headers } });
    }
    return env.ASSETS.fetch(request);
  },
};
