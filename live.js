'use strict';
// GitLab live channel: the WebSocket (ActionCable + GraphQL subscriptions) that GitLab's own pages use for
// real-time updates. Read-only: it only subscribes. GitLab may drop or change these events between versions,
// so the board keeps its own periodic check as well.
const { Observable, Subject, BehaviorSubject, defer, timer } = require('rxjs');
const { retry, share, timeout, tap } = require('rxjs/operators');
const { waitFor } = require('./shared/backoff.ts');

// One GraphQL subscription per kind of change. Each returns only an id: the event is a signal to refresh.
const QUERIES = {
  userMergeRequestUpdated: ['UserID', 'subscription ($id: UserID!) { userMergeRequestUpdated(userId: $id) { id } }'],
  workItemNoteCreated: ['NoteableID', 'subscription ($id: NoteableID!) { workItemNoteCreated(noteableId: $id) { id } }'],
  workItemUpdated: ['WorkItemID', 'subscription ($id: WorkItemID!) { workItemUpdated(workItemId: $id) { id } }'],
  mergeRequestApprovalStateUpdated: ['IssuableID', 'subscription ($id: IssuableID!) { mergeRequestApprovalStateUpdated(issuableId: $id) { ... on MergeRequest { id } } }'],
  mergeRequestReviewersUpdated: ['IssuableID', 'subscription ($id: IssuableID!) { mergeRequestReviewersUpdated(issuableId: $id) { ... on MergeRequest { id } } }'],
  ciPipelineStatusUpdated: ['CiPipelineID', 'subscription ($id: CiPipelineID!) { ciPipelineStatusUpdated(pipelineId: $id) { id status } }'],
};

function createLive({ url, origin, token, log = console.log }) {
  const events$ = new Subject();
  const connected$ = new BehaviorSubject(false);
  const desired = new Map(); // key -> { key, name, id, ref, identifier }
  const stats = { connectedAt: null, reconnects: 0, confirmed: 0, rejected: [], errors: {}, events: {}, lastEvent: null };
  let ws = null;

  const identifierFor = (name, id) => JSON.stringify({
    channel: 'GraphqlChannel', query: QUERIES[name][1], variables: { id }, operationName: null, nonce: `sprint-board:${name}:${id}`,
  });
  const byIdentifier = () => new Map([...desired.values()].map((s) => [s.identifier, s]));
  const send = (command, identifier) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ command, identifier })); };

  // A socket as an Observable: it emits parsed messages and errors on close, so retry() can reconnect.
  const socket$ = defer(() => new Observable((sub) => {
    ws = new WebSocket(url, { headers: { Origin: origin, Authorization: `Bearer ${token}` } });
    ws.onmessage = (m) => { try { sub.next(JSON.parse(m.data)); } catch { /* not JSON */ } };
    ws.onclose = (e) => sub.error(new Error(`closed (${e.code}${e.reason ? ` ${e.reason}` : ''})`));
    ws.onerror = () => {};
    return () => { try { ws.close(); } catch { /* already closed */ } ws = null; };
  }));

  let lookup = new Map();
  const handle = (d) => {
    if (d.type === 'ping') return;
    if (d.type === 'welcome') {
      stats.connectedAt = new Date().toISOString();
      stats.confirmed = 0;
      connected$.next(true);
      lookup = byIdentifier();
      for (const s of desired.values()) send('subscribe', s.identifier);
      log(`Live: connected, subscribing to ${desired.size} feeds`);
      return;
    }
    if (d.type === 'disconnect') { log(`Live: GitLab asked to disconnect (${d.reason || 'no reason'})`); ws?.close(); return; }
    if (d.type === 'confirm_subscription') { stats.confirmed++; return; }
    if (d.type === 'reject_subscription') { const s = lookup.get(d.identifier); stats.rejected.push(s?.key || '?'); stats.rejected = stats.rejected.slice(-50); return; }
    const result = d.message?.result;
    if (!result) return;
    const s = lookup.get(d.identifier) || byIdentifier().get(d.identifier);
    if (result.errors?.length) {
      const k = `${s?.name || '?'}: ${result.errors[0].message}`;
      if (!stats.errors[k]) log(`Live: ${k}`);
      stats.errors[k] = (stats.errors[k] || 0) + 1;
      return;
    }
    // The first reply to a subscription carries no data; a real event has a non-null payload.
    if (!result.data || !Object.values(result.data).some((v) => v)) return;
    const ev = { name: s?.name || '?', ref: s?.ref || '?', at: new Date().toISOString() };
    stats.events[ev.name] = (stats.events[ev.name] || 0) + 1;
    stats.lastEvent = ev;
    log(`Live event: ${ev.name} on ${ev.ref}`);
    events$.next(ev);
  };

  const connection = socket$.pipe(
    // GitLab pings every few seconds; silence means a dead connection even if the socket looks open.
    timeout({ each: 30 * 1000 }),
    tap({ next: handle }),
    retry({
      resetOnSuccess: true,
      delay: (err, attempt) => {
        connected$.next(false);
        stats.reconnects++;
        const wait = waitFor(attempt, { baseMs: 2000 });
        log(`Live: ${err.message}; reconnecting in ${Math.round(wait / 1000)}s`);
        return timer(wait);
      },
    }),
    share(),
  );

  return {
    events$: events$.asObservable(),
    connected$: connected$.asObservable(),
    start() { return connection.subscribe(); },
    // targets: [{ name, id, ref }]. Subscribes to new ones, unsubscribes from ones no longer on the board.
    setTargets(targets) {
      const next = new Map();
      for (const t of targets) {
        if (!QUERIES[t.name] || !t.id) continue;
        const key = `${t.name}:${t.id}`;
        next.set(key, desired.get(key) || { key, name: t.name, id: t.id, ref: t.ref, identifier: identifierFor(t.name, t.id) });
      }
      for (const [key, s] of desired) if (!next.has(key)) send('unsubscribe', s.identifier);
      for (const [key, s] of next) if (!desired.has(key)) send('subscribe', s.identifier);
      desired.clear();
      for (const [k, v] of next) desired.set(k, v);
      lookup = byIdentifier();
    },
    status() {
      return { connected: connected$.value, subscriptions: desired.size, ...stats };
    },
  };
}

module.exports = { createLive, QUERIES };
