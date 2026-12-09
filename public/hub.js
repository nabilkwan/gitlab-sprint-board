'use strict';
// Hub pages: joining and signing in (gate.html), and the Machines panel on the board.
(() => {
  const gate = document.querySelector('#gate');
  const ACTIONS = { setup: 'joined with the setup code', approved: 'approved by', joined: 'joined, let in by', rejected: 'turned away by', suspended: 'suspended by', restored: 'restored by', removed: 'removed by', left: 'left' };

  // el('p', { class: 'muted' }, 'text', child): text is always set as text, never as HTML.
  function el(tag, props = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k in n && k !== 'list') n[k] = v;
      else n.setAttribute(k, v);
    }
    n.append(...children.filter((c) => c !== null));
    return n;
  }
  async function api(path, body) {
    const res = await fetch(`/api/hub/${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }
  function form(children, submit) {
    const error = el('p', { className: 'error', role: 'alert' });
    return el('form', { onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      const button = e.submitter;
      if (button) button.disabled = true;
      try { await submit(new FormData(e.target)); await tick(); } catch (err) { error.textContent = err.message; } finally { if (button) button.disabled = false; }
    } }, ...children, error);
  }
  // ---------- keys ----------
  const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const utf8 = (s) => new TextEncoder().encode(s);
  const done = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

  // This browser's key pair. The private half is non-extractable: even this page can use it but not read it.
  let pairPromise = null;
  function keyPair() {
    pairPromise ||= (async () => {
      const opening = indexedDB.open('sprint-board', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('keys');
      const db = await done(opening);
      const fresh = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
      // One transaction, so two tabs opening at once end up with the same pair.
      const store = db.transaction('keys', 'readwrite').objectStore('keys');
      const saved = await done(store.get('pair'));
      if (saved) return saved;
      await done(store.put(fresh, 'pair'));
      return fresh;
    })();
    pairPromise.catch(() => { pairPromise = null; });
    return pairPromise;
  }
  const publicKey = async () => b64(await crypto.subtle.exportKey('spki', (await keyPair()).publicKey));
  async function proof() {
    const { nonce } = await api('state');
    const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, (await keyPair()).privateKey, utf8(`sprint-board:prove:${location.origin}:${nonce}`));
    return { publicKey: await publicKey(), nonce, signature: b64(signature) };
  }
  // Locks the token so that only the server can open it, and only for this browser.
  async function sealToken(token) {
    const server = unb64((await api('state')).serverKey);
    const ecdh = { name: 'ECDH', namedCurve: 'P-256' };
    const mine = await crypto.subtle.generateKey(ecdh, false, ['deriveBits']);
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', server, ecdh, false, []) }, mine.privateKey, 256);
    const aes = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array([...pub, ...server]), info: utf8('sprint-board:sealed-token') },
      await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(await publicKey()) }, aes, utf8(token));
    return { key: b64(pub), iv: b64(iv), data: b64(data) };
  }

  async function act(path, body) {
    try { await api(path, body); } catch (e) { ask({ title: 'Something went wrong', text: e.message }); }
    await tick();
  }

  // ---------- joining and signing in ----------
  const input = (name, label, props = {}) => el('label', { className: 'gate-field' }, label, el('input', { name, type: 'text', autocomplete: 'off', ...props }));
  const submitBtn = (text) => el('button', { className: 'btn btn-primary', type: 'submit' }, text);
  const screens = {
    join: () => [
      el('h1', {}, 'Join this Sprint Board'),
      el('p', { className: 'muted' }, 'Someone already inside has to let this machine in.'),
      form([
        input('name', 'Name for this machine', { required: true, maxLength: 40, placeholder: 'e.g. Home laptop' }),
        el('details', {}, el('summary', {}, 'First machine? Use the setup code'), input('setupCode', 'Setup code shown on the server')),
        submitBtn('Ask to join'),
      ], async (f) => api('join', { name: f.get('name'), setupCode: f.get('setupCode').trim(), ...(await proof()) })),
    ],
    pending: (s) => [
      el('h1', {}, 'Waiting to be let in'),
      el('p', { className: 'muted' }, 'Give this code to a member in person or by phone. They type it in under Machines.'),
      el('p', { className: 'gate-code' }, `${s.code.slice(0, 3)} ${s.code.slice(3)}`),
      el('p', { className: 'muted' }, 'This page moves on by itself. The code lasts 10 minutes.'),
    ],
    login: (s) => {
      const isPublic = s.mode === 'public';
      const host = (url) => url.replace(/^https:\/\//, '');
      const link = el('a', { target: '_blank', rel: 'noopener noreferrer' }, 'Create a token in GitLab');
      const own = input('own', 'Your GitLab address', { placeholder: 'gitlab.example.com', oninput: () => update() });
      const pick = el('select', { name: 'gitlab', className: 'tb-select', onchange: () => update() },
        ...s.gitlabs.map((g) => el('option', { value: g }, host(g))), ...(s.customGitlab ? [el('option', { value: '' }, 'Another GitLab…')] : []));
      function update() {
        own.hidden = pick.value !== '';
        own.querySelector('input').required = !own.hidden;
        const address = own.querySelector('input').value.trim().replace(/^https:\/\//, '');
        const base = pick.value || (/^[\w.-]+\.[a-z][\w-]+$/i.test(address) ? `https://${address}` : '');
        link.hidden = !base;
        if (base) link.href = `${base}/-/user_settings/personal_access_tokens`;
      }
      update();
      return [
        el('h1', {}, 'Sign in with GitLab'),
        el('p', { className: 'muted' }, `Create a token with only the read_api scope and an expiry date${isPublic ? ' of tomorrow' : ''}, then paste it here.`),
        form([
          el('label', { className: 'gate-field', hidden: pick.options.length < 2 }, 'GitLab', pick), own, link,
          ...(s.invite ? [input('invite', 'Invite code', { required: true })] : []),
          input('token', 'GitLab token', { type: 'password', required: true }), submitBtn('Open my board'),
        ], async (f) => api('login', { gitlab: f.get('gitlab') || f.get('own').trim(), sealed: await sealToken(f.get('token')), invite: f.get('invite')?.trim(), ...(await proof()) })),
        el('p', { className: 'muted' }, isPublic
          ? 'Your token and board are wiped from this server 24 hours after you sign in. The token itself keeps working in GitLab until it expires or you revoke it there.'
          : 'The token is stored encrypted, and only this browser keeps the key.'),
        ...(isPublic ? [] : [machinesBox]),
      ];
    },
    prove: () => [
      el('h1', {}, 'Opening your board'),
      el('p', { className: 'muted' }, "Checking this browser's key. If this page stays here, the key is missing and you need to start again."),
      el('button', { className: 'btn', type: 'button', onclick: () => act('forget', {}) }, 'Start again'),
    ],
    suspended: () => [
      el('h1', {}, 'This machine is suspended'),
      el('p', { className: 'muted' }, 'A member has cut its access. Ask someone inside to restore it.'),
    ],
  };

  // ---------- Machines panel ----------
  const machinesBox = el('div', { className: 'machines' });
  let dialog = null;
  let badge = null;
  let mode = null;
  const importFile = el('input', { type: 'file', accept: '.json', hidden: true, onchange: async () => {
    const file = importFile.files[0];
    importFile.value = '';
    if (!file || !(await sure('Replace your board?', 'Your current board is replaced with the one in this file.', 'Replace', 'danger'))) return;
    try { await api('world', JSON.parse(await file.text())); location.reload(); } catch (e) { ask({ title: "Couldn't import", text: e instanceof SyntaxError ? "That isn't a Sprint Board file." : e.message }); }
  } });
  const worldButtons = () => [
    importFile,
    el('button', { className: 'btn', type: 'button', onclick: () => { location.href = '/api/hub/world'; } }, 'Export board'),
    el('button', { className: 'btn', type: 'button', onclick: () => importFile.click() }, 'Import board'),
  ];
  function buildPanel() {
    const isPublic = mode === 'public';
    dialog = el('dialog', { className: 'dialog dialog-wide' },
      el('div', { className: 'list-head' }, el('h3', {}, isPublic ? 'My board' : 'Machines')),
      machinesBox,
      el('div', { className: 'dialog-actions hub-actions' },
        el('button', { className: 'btn', type: 'button', onclick: () => { dialog.close(); boardEditor.open(); } }, 'Edit board'),
        ...worldButtons(),
        el('button', { className: 'btn', type: 'button', onclick: async () => { if (!isPublic || await sure('Sign out?', 'Your board here is deleted. Export it first if you want to keep it.', 'Sign out', 'danger')) act('logout', {}); } }, 'Sign out'),
        isPublic ? null : el('button', { className: 'btn', type: 'button', onclick: async () => { if (await sure('Leave?', 'This machine will need to be let in again.', 'Leave', 'danger')) act('leave', {}); } }, 'Leave'),
        el('button', { className: 'btn', type: 'button', onclick: () => dialog.close() }, 'Close')));
    badge = el('span', { className: 'badge', hidden: true });
    document.body.append(dialog);
    document.querySelector('#refreshBtn').before(el('button', { className: 'btn', type: 'button', id: 'machinesBtn', onclick: () => dialog.showModal() }, isPublic ? 'My board' : 'Machines ', badge));
  }

  function renderMachines(s) {
    const typed = new Map([...machinesBox.querySelectorAll('input')].map((i) => [i.dataset.id, i.value]));
    const focused = machinesBox.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    const me = s.device.id;
    const btn = (text, path, id, question) => el('button', { className: 'btn btn-sm', type: 'button', onclick: async () => { if (!question || await sure(question, '', text, 'danger')) act(path, { id }); } }, text);
    const alone = s.members.filter((m) => m.status === 'active').length === 1;

    const pending = s.pending.map((p) => {
      const code = el('input', { type: 'text', inputMode: 'numeric', maxLength: 7, required: true, placeholder: '6-digit code', value: typed.get(p.id) || '' });
      code.dataset.id = p.id;
      code.setAttribute('aria-label', `Code shown on ${p.name}`);
      return el('div', { className: 'machine waiting' },
        el('div', { className: 'machine-name' }, el('b', {}, p.name), el('span', { className: 'muted' }, `wants to join · ${p.approvals} of ${s.needed} approvals`)),
        p.approvedByYou ? el('span', { className: 'muted' }, 'You approved')
          : form([code, el('button', { className: 'btn btn-sm btn-primary', type: 'submit' }, 'Accept')], () => api('approve', { id: p.id, code: code.value })),
        btn('Reject', 'reject', p.id));
    });
    const rows = s.members.map((m) => {
      const suspended = m.status === 'suspended';
      const canRemove = suspended && (m.suspendedBy !== me || alone);
      return el('div', { className: 'machine' },
        el('div', { className: 'machine-name' }, el('b', {}, m.name), el('span', { className: 'muted' }, [m.user ? `@${m.user}` : 'not signed in', m.id === me ? 'this machine' : '', suspended ? 'suspended' : ''].filter(Boolean).join(' · '))),
        m.id === me ? null : suspended ? btn('Restore', 'restore', m.id) : btn('Suspend', 'suspend', m.id, `Suspend ${m.name}? It is cut off right away.`),
        canRemove ? btn('Remove', 'remove', m.id, `Remove ${m.name} for good?`) : null);
    });
    const history = [...s.log].reverse().slice(0, 30).map((e) => el('li', {}, `${new Date(e.at).toLocaleString()}: ${e.name} ${ACTIONS[e.action] || e.action}${['setup', 'left'].includes(e.action) ? '' : ` ${e.byName}`}`));
    const wasOpen = machinesBox.querySelector('details')?.open || false;
    machinesBox.replaceChildren(
      ...(logProblem ? [el('p', { className: 'error', role: 'alert' }, 'The machine history no longer matches what this browser saw before. Check with whoever runs the server.')] : []),
      ...pending, ...rows, el('details', { open: wasOpen }, el('summary', {}, 'History'), el('ul', {}, ...history)));
    if (focused) machinesBox.querySelector(`input[data-id="${focused}"]`)?.focus();
  }

  // This browser remembers the newest log entry it saw; if that entry later changes or disappears, history was rewritten.
  let logProblem = false;
  function checkLog(log) {
    const last = log.at(-1);
    if (!last) return;
    const seen = JSON.parse(localStorage.getItem('hub-log') || 'null');
    if (seen && seen.seq >= log[0].seq && !log.some((e) => e.seq === seen.seq && e.hash === seen.hash)) { logProblem = true; return; }
    logProblem = false;
    localStorage.setItem('hub-log', JSON.stringify({ seq: last.seq, hash: last.hash }));
  }

  // ---------- keep up to date ----------
  let shown = '';
  let known = null;
  let stage = null;
  function announce(s) {
    const ids = s.pending.map((p) => p.id);
    const fresh = known ? s.pending.filter((p) => !known.has(p.id)) : s.pending;
    known = new Set(ids);
    if (badge) { badge.hidden = !ids.length; badge.textContent = ids.length; }
    if (!fresh.length || !dialog) return;
    const text = `${fresh.map((p) => p.name).join(', ')} wants to join. Open Machines to accept or reject.`;
    const toast = document.querySelector('#toast');
    toast.textContent = text;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 8000);
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification('Sprint Board', { body: text });
  }
  async function tick() {
    let s;
    try { s = await api('state'); } catch { return; }
    if (s.stage === 'prove' || s.sessionSeconds < 300) {
      try { await api('prove', await proof()); } catch { /* shown by the screen below */ }
      if (s.stage === 'prove') s = await api('state').catch(() => s);
    }
    if (gate ? s.stage === 'ready' : s.stage !== 'ready') { location.reload(); return; }
    if (gate && s.stage !== stage) { stage = s.stage; gate.replaceChildren(...screens[stage](s)); }
    if (!gate && !dialog) { mode = s.mode; buildPanel(); }
    if (s.ends && !gate) machinesBox.replaceChildren(el('p', {}, `Your token and this board are wiped from the server at ${new Date(s.ends).toLocaleString()}.`), el('p', { className: 'muted' }, 'Export your board to carry it into your next visit. Revoke the token in GitLab when you are done.'));
    if (!s.members) return;
    checkLog(s.log);
    const now = JSON.stringify([s.members, s.pending, s.needed, s.log.at(-1)?.hash, logProblem]);
    if (now !== shown) { shown = now; renderMachines(s); }
    announce(s);
  }
  setInterval(tick, 5000);
  tick();
})();
