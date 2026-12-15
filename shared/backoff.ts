// How long to wait before trying GitLab (or the board server) again after it fails, shared by the server and the page.

export const BASE_MS = 10_000;
export const CAP_MS = 5 * 60_000;
export const RETRY_AFTER_CAP_MS = 15 * 60_000;
// A try that never reports back stops holding the gate after this long.
const TRY_MS = 90_000;

type WaitOptions = { baseMs?: number; capMs?: number; random?: () => number };

// Attempt 1 waits base, then double each time up to cap; spread between half and all of that so callers don't retry together.
export function waitFor(attempt: number, { baseMs = BASE_MS, capMs = CAP_MS, random = Math.random }: WaitOptions = {}): number {
  const step = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(step / 2 + (step / 2) * random());
}

// Timeouts, dropped connections, 5xx and 429 mean GitLab is struggling; other replies are about one request.
export function isOutage(err: { status?: number } | null | undefined): boolean {
  const s = err?.status;
  return !s || s >= 500 || s === 429;
}

// Retry-After as seconds or an HTTP date; 0 when missing, invalid or already past.
export function retryAfterMs(header: string | null | undefined, now = Date.now()): number {
  if (!header) return 0;
  const text = header.trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  return Number.isFinite(at) && at > now ? at - now : 0;
}

export type GateStatus = { down: boolean; since: number | null; tries: number; nextAt: number; downFor?: number; reason?: string };

type GateOptions = WaitOptions & {
  now?: () => number;
  retryAfterCapMs?: number;
  onDown?: (s: GateStatus) => void;
  onFail?: (s: GateStatus) => void;
  onBack?: (s: GateStatus) => void;
};

export function createGate({ now = Date.now, retryAfterCapMs = RETRY_AFTER_CAP_MS, onDown = () => {}, onFail = () => {}, onBack = () => {}, ...wait }: GateOptions = {}) {
  let since: number | null = null;
  let tries = 0;
  let nextAt = 0;
  let lastFailAt = -Infinity;
  let tryingUntil = 0;
  let reason = '';

  const status = (): GateStatus => ({ down: since !== null, since, tries, nextAt, reason });

  return {
    // Open, or the wait is over and nobody else is already trying.
    ready(): boolean {
      if (since === null) return true;
      const t = now();
      if (t < nextAt || t < tryingUntil) return false;
      tryingUntil = t + TRY_MS;
      return true;
    },
    // startedAt: when the failed call began, so calls of one attempt that fail together count once.
    failed(startedAt: number, askedMs = 0, why = ''): void {
      if (since !== null && startedAt <= lastFailAt) return;
      const t = now();
      tries++;
      lastFailAt = t;
      tryingUntil = 0;
      reason = why;
      const ms = Math.max(waitFor(tries, wait), Math.min(askedMs, retryAfterCapMs));
      nextAt = t + ms;
      if (since === null) { since = t; onDown(status()); }
      onFail(status());
    },
    succeeded(): void {
      if (since === null) return;
      const s = { ...status(), downFor: now() - since };
      since = null;
      tries = 0;
      nextAt = 0;
      tryingUntil = 0;
      lastFailAt = -Infinity;
      reason = '';
      onBack(s);
    },
    status,
  };
}

export type Gate = ReturnType<typeof createGate>;
