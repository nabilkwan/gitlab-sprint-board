'use strict';
// Cloudflare version: the sign-in page, and on the board the sync status and the My board panel.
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

  // ---------- sync status instead of the Sync button ----------
  // app.js keeps writing to #syncLabel, so move that label out of the button and hide the button.
  const button = document.querySelector('#refreshBtn');
  const warning = el('span', { className: 'sync-warning', hidden: true, textContent: "Can't reach GitLab, retrying" });
  button.before(el('span', { className: 'sync-status', role: 'status' }, document.querySelector('#syncLabel'), warning));
  button.hidden = true;
  let lastAsked = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || Date.now() - lastAsked < 10000) return;
    lastAsked = Date.now();
    button.click();
  });

  // ---------- My board ----------
  const note = el('p');
  const importFile = el('input', { type: 'file', accept: '.json', hidden: true, onchange: async () => {
    const file = importFile.files[0];
    importFile.value = '';
    if (!file || !(await sure('Replace your board?', 'Your current board is replaced with the one in this file.', 'Replace', 'danger'))) return;
    try { await api('world', JSON.parse(await file.text())); location.reload(); } catch (e) { ask({ title: "Couldn't import", text: e instanceof SyntaxError ? "That isn't a Sprint Board file." : e.message }); }
  } });
  const action = (text, onclick) => el('button', { className: 'btn', type: 'button', onclick }, text);
  const dialog = el('dialog', { className: 'dialog' },
    el('h3', {}, 'My board'), note,
    el('div', { className: 'dialog-actions hub-actions' }, importFile,
      action('Edit board', () => { dialog.close(); boardEditor.open(); }),
      action('Export board', () => { location.href = '/api/hub/world'; }),
      action('Import board', () => importFile.click()),
      action('Sign out', async () => {
        if (!(await sure('Sign out?', 'Your board here is deleted. Export it first if you want to keep it.', 'Sign out', 'danger'))) return;
        try { await api('logout', {}); location.reload(); } catch (e) { ask({ title: 'Something went wrong', text: e.message }); }
      }),
      action('Close', () => dialog.close())));
  document.body.append(dialog);
  const open = action('My board', () => dialog.showModal());
  open.id = 'worldBtn';
  document.querySelector('#refreshBtn').before(open);

  async function check() {
    let s;
    try { s = await api('state'); } catch { return; }
    if (s.stage !== 'ready') { location.reload(); return; }
    warning.hidden = s.syncOk;
    note.textContent = `Signed in as @${s.username}. Your board and GitLab access are wiped from this site at ${new Date(s.ends).toLocaleString()}. Export your board to keep it.`;
  }
  setInterval(check, 30000);
  check();
})();
