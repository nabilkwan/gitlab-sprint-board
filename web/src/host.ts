// What the server the page runs on adds: on a hub, its machines and sign-in (public/hub.js); on Cloudflare,
// the sign-in and sync status (public/cloud.js). Those scripts fill in window.boardHost; the plain server has none.
import { useSyncExternalStore } from 'react';

export type Host = {
  kind: 'hub' | 'cloud';
  mode?: string;
  panel?: HTMLElement | null;
  note?: string;
  badge?: number;
  syncOk?: boolean;
  act: (path: string, body?: unknown) => Promise<void>;
};

declare global {
  interface Window {
    boardHost?: Host;
    ask?: (o: { title: string; text?: string; actions?: { key: string; label: string; kind?: string }[] }) => Promise<string | null>;
    sure?: (title: string, text: string, yes: string, kind?: 'primary' | 'danger') => Promise<boolean>;
    toast?: (msg: string, err?: boolean, ms?: number) => void;
    boardEditor?: { open: () => void };
  }
}

let seen = 0;
const subscribe = (fn: () => void) => {
  const on = () => { seen++; fn(); };
  window.addEventListener('boardhost', on);
  return () => window.removeEventListener('boardhost', on);
};
export function useHost(): Host | undefined {
  useSyncExternalStore(subscribe, () => seen);
  return window.boardHost;
}
export const hostAct = (path: string, body: unknown = {}) => window.boardHost?.act(path, body) ?? Promise.resolve();
