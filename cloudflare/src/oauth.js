// Signing in with GitLab (OAuth, authorization code with PKCE).
const post = (app, path, fields) => fetch(`${app.url}${path}`, {
  method: 'POST',
  body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, ...fields }),
  redirect: 'manual',
  signal: AbortSignal.timeout(15000),
});

// OAUTH_APPS: [{ "url": "https://gitlab.com", "clientId": "...", "clientSecret": "..." }]
export const apps = (env) => JSON.parse(env.OAUTH_APPS || '[]');
export const appFor = (env, url) => apps(env).find((a) => a.url === url);

export function authorizeUrl(app, { redirect, state, challenge }) {
  const u = new URL(`${app.url}/oauth/authorize`);
  u.search = new URLSearchParams({ client_id: app.clientId, redirect_uri: redirect, response_type: 'code', scope: 'read_api', state, code_challenge: challenge, code_challenge_method: 'S256' });
  return u.href;
}

// Returns tokens, or throws. error.refused: GitLab said no, so trying again won't help.
async function tokens(app, fields) {
  const res = await post(app, '/oauth/token', fields);
  if (!res.ok) throw Object.assign(new Error(`GitLab sign-in ${res.status}`), { refused: res.status === 400 || res.status === 401 });
  const t = await res.json();
  if (t.scope !== 'read_api') {
    await revoke(app, { access: t.access_token, refresh: t.refresh_token });
    throw Object.assign(new Error('wrong scope'), { refused: true });
  }
  const life = (t.expires_in || 7200) * 1000;
  return { access: t.access_token, refresh: t.refresh_token, renewAt: Date.now() + life * 0.8, endsAt: Date.now() + life };
}
export const exchange = (app, { code, verifier, redirect }) => tokens(app, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
export const renew = (app, refresh, redirect) => tokens(app, { grant_type: 'refresh_token', refresh_token: refresh, redirect_uri: redirect });
export const revoke = (app, t) => Promise.allSettled([t.access, t.refresh].filter(Boolean).map((token) => post(app, '/oauth/revoke', { token })));

export async function whoAmI(app, access) {
  const res = await fetch(`${app.url}/api/v4/user`, { headers: { Authorization: `Bearer ${access}` }, redirect: 'manual', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`GitLab user ${res.status}`);
  return (await res.json()).username;
}
