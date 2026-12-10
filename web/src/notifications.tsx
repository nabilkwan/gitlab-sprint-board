// GitLab notifications: the bell's panel, the pop-ups, the chime and desktop notifications.
import { useEffect, useRef, useState } from 'react';
import { S, emit, toast, openDrawer, cardById, useStore } from './store.ts';
import { api, ago, fullDate, shortRef, Avatar, cx } from './lib/util.tsx';

export type Notif = any;
type Group = { ref: string; items: Notif[]; id: string };
type Popup = { id: string; items: Notif[]; group: boolean; test?: boolean };

// New notifications collect in a bucket until 2s pass with nothing new (8s at most), so a burst (a review with many
// comments, several approvals) gives one chime, one pop-up and one desktop notification.
const BUCKET_QUIET_MS = 2 * 1000;
const BUCKET_MAX_MS = 8 * 1000;
// Updates on the same MR or work item within this gap of each other are shown as one group.
const GROUP_GAP_MS = 30 * 60 * 1000;
const POLL_MS = 60 * 1000;
const KIND: Record<string, [string, string]> = {
  comment: ['k-comment', 'Comment'], mentioned: ['k-mention', 'Mention'], directly_addressed: ['k-mention', 'Reply'],
  assigned: ['k-assigned', 'Assigned'], review_requested: ['k-review', 'Review request'], review_submitted: ['k-review', 'Review'],
  approval_required: ['k-review', 'Approval'], build_failed: ['k-fail', 'Pipeline failed'], unmergeable: ['k-fail', 'Unmergeable'],
  merged: ['k-assigned', 'Merged'], closed: ['k-fail', 'Closed'], reopened: ['k-review', 'Reopened'],
  approved: ['k-assigned', 'Approved'], unapproved: ['k-fail', 'Approval removed'], review_change: ['k-review', 'Reviewers'],
  assignment: ['k-assigned', 'Assignees'], resolved: ['k-comment', 'Threads resolved'], ready: ['k-review', 'Ready'],
  draft: ['k-review', 'Draft'], pushed: ['k-comment', 'New commits'], labels: ['k-review', 'Labels'],
};

const flag = (key: string, fallback: boolean) => (localStorage.getItem(key) === null ? fallback : localStorage.getItem(key) === 'true');
export const N = {
  data: null as null | { items: Notif[] },
  known: null as null | Set<string>,
  open: false,
  openGroups: new Set<string>(),
  bots: flag('notif-notifBots', false),
  unreadOnly: flag('notif-notifUnreadOnly', false),
  sound: localStorage.getItem('notif-sound') !== 'false',
  desktop: localStorage.getItem('notif-desktop') === 'true',
  popups: [] as Popup[],
  ring: 0,
  bucket: [] as Notif[],
  bucketStarted: 0,
  bucketTimer: undefined as ReturnType<typeof setTimeout> | undefined,
};
export function setN(patch: Partial<typeof N>) { Object.assign(N, patch); emit(); }

// items: newest first. Returns groups, newest first; each group is one MR/work item and a run of updates on it.
export function groupNotifs(items: Notif[]): Group[] {
  const groups: Group[] = [];
  const open = new Map<string, Group>();
  for (const n of items) {
    const g = open.get(n.target.ref);
    if (g && Date.parse(g.items[g.items.length - 1].at) - Date.parse(n.at) <= GROUP_GAP_MS) { g.items.push(n); continue; }
    const ng = { ref: n.target.ref, items: [n], id: '' };
    open.set(n.target.ref, ng);
    groups.push(ng);
  }
  // Keyed by the oldest item, so a group stays open when newer updates join it.
  for (const g of groups) g.id = `${g.ref}|${g.items[g.items.length - 1].id}`;
  return groups;
}
function kindSummary(items: Notif[]) {
  const counts = new Map<string, number>();
  for (const n of items) { const label = (KIND[n.kind] || ['', n.kind])[1]; counts.set(label, (counts.get(label) || 0) + 1); }
  return [...counts].map(([label, n]) => (n > 1 ? `${n} ${label === 'Reply' ? 'replies' : label.toLowerCase() + (/s$/.test(label) ? '' : 's')}` : label.toLowerCase()));
}
function peopleLine(items: Notif[]) {
  const names = [...new Map(items.map((n) => [n.actor.username, n.actor.name])).values()];
  return names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} others`;
}
export const visibleNotifs = () => (N.data?.items || []).filter((n) => (N.bots || !n.bot) && (!N.unreadOnly || n.unread));
export const unreadCount = () => (N.data ? N.data.items.filter((n) => n.unread && (N.bots || !n.bot)).length : 0);

// ---------- loading and reading ----------

export async function loadNotifs(force = false) {
  try { N.data = await api('/api/notifications' + (force ? '?refresh=1' : '')); } catch { return; }
  const fresh = N.data!.items.filter((n) => n.unread && !n.bot && N.known && !N.known.has(n.id));
  N.known = new Set(N.data!.items.map((n) => n.id));
  emit();
  if (fresh.length) queueAlerts(fresh);
}
export function markRead(ids: string[]) {
  for (const n of N.data?.items || []) if (ids.includes(n.id)) n.unread = false;
  emit();
  api('/api/notifications/read', { ids }).catch(() => {});
}
export async function markAllRead() {
  for (const n of N.data?.items || []) n.unread = false;
  emit();
  await api('/api/notifications/read', { all: true }).catch(() => {});
}
export function openNotif(id: string) {
  if (String(id).startsWith('test:')) { window.focus(); toast('That was the test notification. Alerts are working.'); return; }
  const n = N.data?.items.find((x) => x.id === id);
  if (!n) return;
  markRead([id]);
  N.open = false;
  if (n.cardId && cardById(n.cardId)) {
    if (['comment', 'mentioned', 'directly_addressed', 'review_submitted'].includes(n.kind)) {
      if (n.issueKey) S.drawer.issueTab = 'comments'; else S.drawer.mrTab = 'comments';
    }
    openDrawer(n.cardId, n.mrKey, n.issueKey);
  } else {
    emit();
    window.open(n.target.url, '_blank', 'noopener');
  }
}
// Open the bell with the groups for these MRs/work items expanded.
function openGroups(refs: string[]) {
  for (const g of groupNotifs(visibleNotifs())) if (refs.includes(g.ref) && g.items.length > 1) N.openGroups.add(g.id);
  setN({ open: true });
}

// ---------- alerts ----------

function queueAlerts(items: Notif[]) {
  N.bucket.push(...items);
  if (!N.bucketStarted) N.bucketStarted = Date.now();
  clearTimeout(N.bucketTimer);
  const wait = Math.min(BUCKET_QUIET_MS, BUCKET_MAX_MS - (Date.now() - N.bucketStarted));
  N.bucketTimer = setTimeout(flushAlerts, Math.max(0, wait));
}
function flushAlerts() {
  const items = N.bucket.splice(0).sort((a, b) => b.at.localeCompare(a.at));
  N.bucketTimer = undefined;
  N.bucketStarted = 0;
  if (!items.length) return;
  showPopups(items);
  if (N.sound) chime();
  desktopAlert(items);
}

let popupSeq = 0;
// One pop-up per bucket: a single item looks as it is; several become one grouped pop-up.
function showPopups(items: Notif[], test = false) {
  const p: Popup = { id: `p${++popupSeq}`, items, group: items.length > 1, test };
  N.popups = [p, ...N.popups].slice(0, 4);
  setTimeout(() => { N.popups = N.popups.filter((x) => x !== p); emit(); }, p.group ? 15000 : 12000);
  N.ring++;
  emit();
}

let audioCtx: AudioContext | null = null;
// A short two-note chime made with Web Audio, so there is no sound file to serve.
export function chime() {
  try {
    audioCtx = audioCtx || new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime + 0.02;
    for (const [freq, delay] of [[880, 0], [1318.5, 0.14]]) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + delay);
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + 0.45);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0 + delay);
      osc.stop(t0 + delay + 0.5);
    }
  } catch { /* audio unavailable */ }
}

const desktopSupported = () => 'Notification' in window && window.isSecureContext;
function desktopAlert(items: Notif[]) {
  if (!N.desktop || !desktopSupported() || Notification.permission !== 'granted') return;
  // Only when the board isn't what you're looking at; otherwise the in-page pop-up is enough.
  if (!document.hidden && document.hasFocus()) return;
  if (items.length === 1) {
    const n = items[0];
    const note = new Notification(`${n.actor.name} ${n.text} ${shortRef(n.target.ref)}`, { body: n.excerpt || n.target.title, tag: n.id, icon: '/favicon.svg' });
    note.onclick = () => { window.focus(); openNotif(n.id); note.close(); };
    return;
  }
  // Windows notifications can't expand, so one notification lists the groups; clicking opens them in the board.
  const groups = groupNotifs(items);
  const lines = groups.slice(0, 4).map((g) => `${shortRef(g.ref)} · ${peopleLine(g.items)}: ${kindSummary(g.items).join(', ')}`);
  if (groups.length > 4) lines.push(`and ${groups.length - 4} more`);
  const note = new Notification(`Sprint Board: ${items.length} new notifications`, { body: lines.join('\n'), tag: 'board-batch', icon: '/favicon.svg' });
  note.onclick = () => { window.focus(); openGroups(groups.map((g) => g.ref)); note.close(); };
}

export function startNotifications() {
  // Browsers only allow sound after the page has been clicked once; unlock audio on the first click or key.
  const unlock = () => { if (N.sound) try { audioCtx = audioCtx || new AudioContext(); audioCtx.resume(); } catch { /* audio unavailable */ } };
  document.addEventListener('pointerdown', unlock, { once: true });
  document.addEventListener('keydown', unlock, { once: true });
  window.addEventListener('board:notifications', () => loadNotifs(false));
  setInterval(() => { if (!S.failures) loadNotifs(false); }, POLL_MS);
  loadNotifs(false);
}

// ---------- drawing ----------

function NotifBody({ n }: { n: Notif }) {
  const [cls, label] = KIND[n.kind] || ['', n.kind];
  return (
    <>
      <Avatar user={n.actor.username} name={n.actor.name} lg />
      <div style={{ minWidth: 0 }}>
        <div className="notif-line"><b>{n.actor.name}</b> {n.text} <span className="ref">{shortRef(n.target.ref)}</span></div>
        <div className="notif-title">{n.target.title}</div>
        {n.excerpt && <div className="notif-ex"><span>{n.excerpt}</span></div>}
        <div className="notif-meta"><span className={`notif-kind ${cls}`}>{label}</span><time title={fullDate(n.at)}>{ago(n.at)}</time>{!n.cardId && <span>· opens GitLab</span>}</div>
      </div>
    </>
  );
}

function GroupView({ g }: { g: Group }) {
  if (g.items.length === 1) {
    const n = g.items[0];
    return <div className={cx('notif-item', n.unread && 'unread')} onClick={() => openNotif(n.id)}><NotifBody n={n} /></div>;
  }
  const first = g.items[0];
  const unread = g.items.filter((n) => n.unread).length;
  const isOpen = N.openGroups.has(g.id);
  const faces = [...new Map(g.items.map((n) => [n.actor.username, n.actor])).values()].slice(0, 3);
  const toggle = () => { if (isOpen) N.openGroups.delete(g.id); else N.openGroups.add(g.id); emit(); };
  return (
    <div className={cx('notif-group', unread && 'unread', isOpen && 'open')}>
      <div className="notif-item notif-group-head" aria-expanded={isOpen} onClick={toggle}>
        <div className="faces">{faces.map((a: any) => <Avatar key={a.username} user={a.username} name={a.name} lg />)}</div>
        <div style={{ minWidth: 0 }}>
          <div className="notif-line"><b>{peopleLine(g.items)}</b> · {g.items.length} updates on <span className="ref">{shortRef(g.ref)}</span></div>
          <div className="notif-title">{first.target.title}</div>
          <div className="notif-meta"><span className="notif-kind">{kindSummary(g.items).join(' · ')}</span><time title={fullDate(first.at)}>{ago(first.at)}</time>{unread > 0 && <span className="grp-unread">{unread} unread</span>}</div>
        </div>
        <div className="grp-side">
          {unread > 0 && <button className="btn btn-sm btn-ghost" title={`Mark these ${g.items.length} as read`} onClick={(e) => { e.stopPropagation(); markRead(g.items.map((n) => n.id)); }}>Mark read</button>}
          <span className="chev" aria-hidden="true">▾</span>
        </div>
      </div>
      <div className="notif-group-body">{g.items.map((n) => <div key={n.id} className={cx('notif-item sub', n.unread && 'unread')} onClick={() => openNotif(n.id)}><NotifBody n={n} /></div>)}</div>
    </div>
  );
}

export function NotifList({ items, empty, limit }: { items: Notif[]; empty: string; limit?: number }) {
  const groups = groupNotifs(items).slice(0, limit);
  return groups.length ? <>{groups.map((g) => <GroupView key={g.id} g={g} />)}</> : <div className="notif-empty">{empty}</div>;
}

function DesktopState() {
  if (!desktopSupported()) return <span className="muted">not available in this browser</span>;
  const p = Notification.permission;
  if (p === 'denied') return <span className="muted">blocked: allow it in the browser's site settings</span>;
  return <span className="muted">{N.desktop && p === 'default' ? 'click to allow' : ''}</span>;
}

// Fires the same pop-up, chime and desktop path as a real notification, after a countdown so you can switch away.
function TestButton() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!left) return;
    const t = setTimeout(() => {
      if (left > 1) { setLeft(left - 1); return; }
      setLeft(0);
      // A burst like a real review: three updates on one MR and one on a work item, sent as one bucket.
      const now = Date.now();
      const fake = (i: number, kind: string, text: string, ref: string, title: string, actor: string) => ({
        id: `test:${now}:${i}`, kind, text, at: new Date(now - i * 1000).toISOString(), bot: false, unread: true,
        actor: { username: actor.toLowerCase().replace(/\s+/g, ''), name: actor }, target: { ref, kind: ref.includes('!') ? 'mr' : 'issue', title, url: location.href },
        excerpt: kind === 'comment' ? 'This is a test comment.' : null,
      });
      const burst = [
        fake(0, 'comment', 'commented on', 'group/test-repo!1', 'Test MR', 'Test Reviewer'),
        fake(1, 'comment', 'commented on', 'group/test-repo!1', 'Test MR', 'Test Reviewer'),
        fake(2, 'approved', 'approved', 'group/test-repo!1', 'Test MR', 'Test Approver'),
        fake(3, 'labels', 'added the Approved label on', 'group/test#1', 'Test request', 'Test Approver'),
      ];
      showPopups(burst, true);
      if (N.sound) chime();
      desktopAlert(burst);
    }, 1000);
    return () => clearTimeout(t);
  }, [left]);
  const start = () => {
    toast(N.desktop ? 'Test in 10s: switch to another window or tab now to see the desktop notification.' : 'Test in 10s. Tick "Desktop notifications" too if you want to test that.');
    setLeft(10);
  };
  return <button className="btn btn-sm" disabled={left > 0} onClick={start} title="Sends a fake notification in 10 seconds so you can switch away and check every alert">{left ? `Sending in ${left}s…` : 'Send test in 10s'}</button>;
}

export function NotifPanel() {
  useStore();
  const setFlag = (key: 'bots' | 'unreadOnly', on: boolean) => { localStorage.setItem(key === 'bots' ? 'notif-notifBots' : 'notif-notifUnreadOnly', String(on)); setN({ [key]: on }); };
  const setDesktop = async (on: boolean) => {
    if (on && desktopSupported() && Notification.permission === 'default' && (await Notification.requestPermission()) !== 'granted') on = false;
    localStorage.setItem('notif-desktop', String(on));
    setN({ desktop: on });
    if (on && Notification.permission === 'granted') new Notification('Sprint Board desktop notifications are on', { body: 'You will get these when the board is in the background.', tag: 'board-test', icon: '/favicon.svg' });
  };
  return (
    <div className="notif-panel" onClick={(e) => e.stopPropagation()}>
      <div className="notif-head">
        <b>Notifications</b>
        <label className="chk"><input type="checkbox" checked={N.bots} onChange={(e) => setFlag('bots', e.target.checked)} /> Bots</label>
        <label className="chk"><input type="checkbox" checked={N.unreadOnly} onChange={(e) => setFlag('unreadOnly', e.target.checked)} /> Unread only</label>
        <button className="btn btn-sm btn-ghost" onClick={markAllRead}>Mark all read</button>
      </div>
      <div className="notif-settings">
        <label className="chk" title="Play a short chime when something new arrives"><input type="checkbox" checked={N.sound} onChange={(e) => { localStorage.setItem('notif-sound', String(e.target.checked)); setN({ sound: e.target.checked }); if (e.target.checked) chime(); }} /> Sound</label>
        <button className="btn btn-sm btn-ghost" title="Play the chime" onClick={chime}>Test</button>
        <label className="chk" title="Show a desktop notification when the board isn't in front"><input type="checkbox" checked={N.desktop} disabled={!desktopSupported()} onChange={(e) => setDesktop(e.target.checked)} /> Desktop notifications</label>
        <DesktopState />
        <TestButton />
      </div>
      <div className="notif-list">
        <NotifList items={visibleNotifs()} empty={N.unreadOnly ? 'All caught up.' : 'No notifications in the last 30 days.'} />
      </div>
    </div>
  );
}

export function NotifPopups() {
  useStore();
  const close = (p: Popup) => { N.popups = N.popups.filter((x) => x !== p); emit(); };
  return (
    <div className="notif-toasts" aria-live="polite">
      {N.popups.map((p) => {
        if (!p.group) {
          const n = p.items[0];
          return (
            <div key={p.id} className="notif-toast" onClick={() => { close(p); openNotif(n.id); }}>
              <NotifBody n={n} />
              <button className="x" title="Dismiss" onClick={(e) => { e.stopPropagation(); close(p); if (!p.test) markRead([n.id]); }}>✕</button>
            </div>
          );
        }
        const groups = groupNotifs(p.items);
        const click = () => {
          close(p);
          if (p.test) { window.focus(); toast('That was the test. Grouped alerts are working.'); return; }
          openGroups(groups.map((g) => g.ref));
        };
        return (
          <div key={p.id} className="notif-toast notif-toast-group" onClick={(e) => { e.stopPropagation(); click(); }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="notif-line"><b>{p.items.length} new notifications</b></div>
              {groups.slice(0, 4).map((g) => <div key={g.id} className="toast-grp"><span className="ref">{shortRef(g.ref)}</span> {peopleLine(g.items)}: {kindSummary(g.items).join(', ')}</div>)}
              {groups.length > 4 && <div className="toast-grp muted">and {groups.length - 4} more</div>}
              <div className="notif-meta"><span>Click to open them in the notification list</span></div>
            </div>
            <button className="x" title="Dismiss" onClick={(e) => { e.stopPropagation(); close(p); }}>✕</button>
          </div>
        );
      })}
    </div>
  );
}

// The bell button shakes when something new arrives.
export function useRing() {
  const ref = useRef<HTMLButtonElement>(null);
  const seen = useRef(N.ring);
  useEffect(() => {
    if (N.ring === seen.current || !ref.current) return;
    seen.current = N.ring;
    ref.current.classList.remove('ring');
    void ref.current.offsetWidth;
    ref.current.classList.add('ring');
  });
  return ref;
}
