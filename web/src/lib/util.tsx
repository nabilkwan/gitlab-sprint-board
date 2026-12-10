// Small helpers shared by every part of the page: dates, names, icons and avatars.
import type { ReactNode } from 'react';

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// Shorter project names, from the server's shortNames setting: [["regex", "replacement"], ...], applied in order.
let shortNameRules: [RegExp, string][] = [];
export function setShortNames(list: [string, string][] = []) {
  shortNameRules = list.flatMap(([re, to]) => { try { return [[new RegExp(re), to] as [RegExp, string]]; } catch { return []; } });
}
export const shortProject = (path: string) => shortNameRules.reduce((out, [re, to]) => out.replace(re, to), path || '');
export function shortRef(ref: string) {
  const m = String(ref || '').match(/^(.*?)([#!]\d+)$/);
  return m ? `${shortProject(m[1])}${m[2]}` : ref;
}
export function ago(iso?: string | null) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}
export const fullDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : '');
export function dur(sec?: number | null) {
  if (sec == null) return '';
  sec = Math.round(sec);
  return sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
}
const hue = (str: string) => { let x = 0; for (const c of String(str)) x = (x * 31 + c.charCodeAt(0)) % 360; return x; };

export function Avatar({ user, name, lg }: { user: string; name?: string; lg?: boolean }) {
  const initials = (name || user || '?').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
  return <span className={`avatar ${lg ? 'lg' : ''}`} style={{ background: `hsl(${hue(user)} 65% 70%)` }} title={name || user}>{initials}</span>;
}
export const User = ({ u }: { u: string }) => <span className="user"><Avatar user={u} />{u}</span>;
export const Users = ({ list }: { list: string[] }) => (list.length ? <>{list.map((u, i) => <span key={u}>{i ? ' ' : ''}<User u={u} /></span>)}</> : <span className="muted">none</span>);

const svg = (children: ReactNode) => <svg viewBox="0 0 24 24" aria-hidden="true">{children}</svg>;
export const ICONS = {
  check: svg(<path d="M5 12.5 10 17 19 7" />),
  x: svg(<path d="M6 6l12 12M18 6 6 18" />),
  pause: svg(<path d="M9 6v12M15 6v12" />),
  dot: svg(<circle cx="12" cy="12" r="3" fill="currentColor" />),
  slash: svg(<path d="M7 17 17 7" />),
  gear: svg(<path d="M12 8v8M8 12h8" />),
  chat: svg(<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />),
  thread: svg(<><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2" /></>),
  pin: svg(<path d="M12 17v5M5 17h14l-2-6V4H7v7z" />),
  external: svg(<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />),
  close: svg(<path d="M6 6l12 12M18 6 6 18" />),
  flag: svg(<path d="M5 21V4h11l-1.5 4L16 12H5" />),
  bell: svg(<><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>),
  at: svg(<><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9" /></>),
  box: svg(<path d="M3 7h18M5 7v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7M9 11h6M4 4h16v3H4z" />),
  list: svg(<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />),
  plus: svg(<path d="M12 5v14M5 12h14" />),
  sync: svg(<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>),
  menu: svg(<path d="M4 6h16M4 12h16M4 18h16" />),
  search: svg(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>),
  user: svg(<><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>),
};
export const Logo = () => (
  <svg viewBox="0 0 24 24" className="brand-mark" aria-hidden="true"><rect x="3" y="4" width="5" height="16" rx="1.5" /><rect x="9.5" y="4" width="5" height="11" rx="1.5" /><rect x="16" y="4" width="5" height="7" rx="1.5" /></svg>
);

export function StatusIcon({ status, title }: { status?: string | null; title?: string }) {
  const s = status || 'none';
  const icons: Record<string, ReactNode> = { success: ICONS.check, failed: ICONS.x, canceled: ICONS.slash, skipped: ICONS.slash, manual: ICONS.gear, running: null, none: ICONS.dot };
  return <span className={`st ${s}`} title={title || `Pipeline: ${s}`}>{s in icons ? icons[s] : ICONS.pause}</span>;
}

// HTML the server already cleaned (GitLab markdown rendered on the server), shown as it is.
export const Html = ({ html, className = 'md' }: { html: string; className?: string }) => <div className={className} dangerouslySetInnerHTML={{ __html: html || '' }} />;

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // The board is served over plain http on a LAN address, where the Clipboard API is unavailable.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    (document.querySelector('dialog[open]') || document.body).appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('copy blocked');
  }
}

export const cx = (...list: unknown[]) => list.filter(Boolean).join(' ');
