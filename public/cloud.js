'use strict';
// Cloudflare version: the sign-in page, and on the board who is signed in and whether syncing works.
(() => {
  const gate = document.querySelector('#gate');
  function el(tag, props = {}, ...children) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...children);
    return n;
  }
  async function api(path, body) {
    const res = await fetch(`/api/hub/${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  if (gate) {
    const error = new URLSearchParams(location.search).get('error');
    if (error) {
      document.querySelector('#gateError').textContent = error === 'denied' ? 'You chose not to allow access.' : "Sign-in didn't work. Please try again.";
      history.replaceState(null, '', '/');
    }
    api('state').then((s) => {
      if (s.stage === 'ready') { location.replace('/'); return; }
      document.querySelector('#gateButtons').append(...s.gitlabs.map((g) => el('a', { className: 'btn btn-primary', href: `/oauth/start?gitlab=${encodeURIComponent(g)}` }, `Sign in with ${new URL(g).host}`)));
    }).catch(() => { document.querySelector('#gateError').textContent = "Can't reach the site. Reload to try again."; });
    return;
  }

  // ---------- the board page ----------
  // The page draws its own My board dialog and sync status; this script tells it who is signed in, when the
  // visit ends and whether the site can reach GitLab. window.boardHost is read by web/src/host.ts.
  const host = window.boardHost = { kind: 'cloud', mode: 'public', panel: null, note: '', syncOk: true, act: async (path, body) => {
    try { await api(path, body || {}); location.reload(); } catch (e) { window.ask?.({ title: 'Something went wrong', text: e.message }); }
  } };
  const emit = () => window.dispatchEvent(new Event('boardhost'));
  // The site syncs on its own; coming back to the tab asks for fresh cards at most every 10 seconds.
  let lastAsked = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || Date.now() - lastAsked < 10000) return;
    lastAsked = Date.now();
    window.dispatchEvent(new Event('board:sync'));
  });

  async function check() {
    let s;
    try { s = await api('state'); } catch { return; }
    if (s.stage !== 'ready') { location.reload(); return; }
    host.syncOk = s.syncOk;
    host.note = `Signed in as @${s.username}. Your board and GitLab access are wiped from this site at ${new Date(s.ends).toLocaleString()}. Export your board to keep it.`;
    emit();
  }
  setInterval(check, 30000);
  check();
})();
