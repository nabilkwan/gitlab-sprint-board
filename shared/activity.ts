// The activity feed: GitLab notifications, cards changing column and finished cards in one list, newest first.
import { ACTIVITY_KINDS, dayIn } from './layout.ts';
import { refUrl } from './pins.ts';

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
export type Notice = { id: string; kind: string; text: string; at: string; actor: { username: string; name: string }; bot: boolean; target: { ref: string; title: string; url: string }; excerpt?: string | null; cardId?: string; unread?: boolean };
type FeedCard = { id: string; title: string; done?: boolean; approvedAt?: string | null; mrs: { mergedAt?: string | null; closedAt?: string | null }[] };
export type ActivityEvent = {
  id: string; kind: ActivityKind; at: string; ref: string; title: string; url: string; cardId: string | null;
  // Moves: the columns. from is missing for a card that is new on the board.
  from?: string; to?: string;
  // From GitLab: who did what.
  what?: string; text?: string; actor?: Notice['actor']; excerpt?: string; unread?: boolean;
};
export type ActivityRow = ActivityEvent & { day: string; ids: string[] };

const DAYS = 30;
const KIND_OF: Record<string, ActivityKind> = {
  comment: 'comments', mentioned: 'comments', directly_addressed: 'comments',
  review_requested: 'reviews', review_submitted: 'reviews', review_change: 'reviews', approval_required: 'reviews', approved: 'reviews', unapproved: 'reviews', resolved: 'reviews', ready: 'reviews', draft: 'reviews',
  build_failed: 'pipelines',
};
const time = (t: string) => Date.parse(t);
type Moves = Record<string, [string, string][]>;
// When the board began recording where cards are, or null before its first sync.
export function recordingSince(cards: Moves): number | null {
  const all = Object.values(cards).flatMap((moves) => moves.map((m) => time(m[1])));
  return all.length ? Math.min(...all) : null;
}

export function activityOf({ notifs, history, cards, gitlab, bots, now }: { notifs: Notice[]; history: { cards: Moves }; cards: FeedCard[]; gitlab: string; bots: boolean; now: number }): ActivityEvent[] {
  const since = now - DAYS * 864e5;
  const byId = new Map(cards.map((c) => [c.id, c]));
  const out: ActivityEvent[] = [];
  // A card's id is its work item or MR with "i:" or "m:" in front, which still names it once it has left the board.
  const about = (id: string) => {
    const ref = id.slice(2);
    const card = byId.get(id);
    return { ref, title: card?.title || '', url: refUrl(gitlab, ref), cardId: card ? id : null };
  };

  for (const n of notifs) {
    if (n.bot && !bots) continue;
    out.push({ id: n.id, kind: KIND_OF[n.kind] || 'changes', at: n.at, ref: n.target.ref, title: n.target.title, url: n.target.url, cardId: n.cardId || null, what: n.kind, text: n.text, actor: n.actor, excerpt: n.excerpt || '', unread: !!n.unread });
  }

  const began = recordingSince(history.cards);
  for (const [id, moves] of Object.entries(history.cards)) {
    moves.forEach(([to, at], i) => {
      // The first sync finds every card where it already was.
      if (!i && time(at) === began) return;
      out.push({ id: `v:${id}:${at}`, kind: 'moves', at, ...about(id), from: moves[i - 1]?.[0], to });
    });
  }

  for (const c of cards) {
    const at = c.done && [c.approvedAt, ...c.mrs.flatMap((m) => [m.mergedAt, m.closedAt])].filter((t): t is string => !!t).sort((a, b) => time(b) - time(a))[0];
    if (at) out.push({ id: `f:${c.id}`, kind: 'finished', at, ...about(c.id) });
  }
  return out.filter((e) => time(e.at) >= since).sort((a, b) => time(b.at) - time(a.at));
}

// One line for a person doing the same thing to the same item several times in a row, told by the newest one.
export function activityRows(events: ActivityEvent[], timeZone: string): ActivityRow[] {
  const rows: ActivityRow[] = [];
  for (const e of events) {
    const day = dayIn(time(e.at), timeZone);
    const last = rows.at(-1);
    if (last && e.actor && last.day === day && last.what === e.what && last.ref === e.ref && last.actor?.username === e.actor.username) {
      last.ids.push(e.id);
      last.unread ||= e.unread;
    } else rows.push({ ...e, day, ids: [e.id] });
  }
  return rows;
}
