// Who is waiting on whom, worked out from the MRs on the board and your mentions.
type Thread = { noteId: number; by: string; lastBy: string; at: string; excerpt: string };
type WaitMr = {
  key: string; ref: string; title: string; url: string; state: string; draft?: boolean; author?: string; assignees?: string[]; reviewers?: string[];
  approvedByMe?: boolean; awaiting?: string[]; threads?: Thread[]; homeRefs?: string[]; updatedAt: string; error?: string;
};
export type WaitCard = { id: string; issues?: { ref?: string; assigned?: boolean }[]; mrs?: WaitMr[] };
export type Mention = { pending: boolean; bot: boolean; targetState?: string; ref: string; title: string; url: string; author: { username: string }; at: string; excerpt?: string; cardId?: string | null };
// One MR or work item a person is waited on for (or waits on you for), and why. since is when it last moved.
export type WaitItem = { ref: string; title: string; url: string; cardId: string | null; mrKey: string | null; since: string; review: boolean; threads: number; mention: boolean; excerpt: string };
export type WaitPerson = { who: string; since: string; items: WaitItem[] };

const time = (t: string) => Date.parse(t) || 0;
const oldest = (a: string, b: string) => (time(b) < time(a) ? b : a);
const numberOf = (ref = '') => ref.slice(ref.lastIndexOf('#') + 1);
// Whether the MR is for a work item assigned to you, even when a bot opened it. Its tests in another project share the number.
const forYourWork = (card: WaitCard, mr: WaitMr) => (card.issues || []).some((i) => i.assigned && mr.homeRefs?.some((r) => numberOf(r) === numberOf(i.ref)));
const longestFirst = (a: { since: string }, b: { since: string }) => time(a.since) - time(b.since);

// mode "others": what you wait for. mode "me": what waits for you. A thread waits on whoever didn't speak last,
// so one MR is never in both lists for the same person because of the same thread.
export function waitingOn({ cards, mentions, me, mode }: { cards: WaitCard[]; mentions: Mention[]; me: string; mode: string }): WaitPerson[] {
  const people = new Map<string, Map<string, WaitItem>>();
  const add = (who: string, at: string, on: Pick<WaitItem, 'ref' | 'title' | 'url' | 'cardId' | 'mrKey'>, why: { review?: boolean; mention?: boolean; excerpt?: string }) => {
    if (!people.has(who)) people.set(who, new Map());
    const items = people.get(who)!;
    const item = items.get(on.ref) || { ...on, since: at, review: false, threads: 0, mention: false, excerpt: '' };
    item.since = oldest(item.since, at);
    if (why.review) item.review = true;
    else if (why.mention) item.mention = true;
    else item.threads++;
    item.excerpt ||= why.excerpt || '';
    items.set(on.ref, item);
  };

  const mrs = new Map<string, { mr: WaitMr; cardId: string }>();
  for (const c of cards) for (const mr of c.mrs || []) if (mr.state === 'opened' && !mr.error && !mrs.has(mr.key)) mrs.set(mr.key, { mr, cardId: c.id });
  const yourWork = new Set(cards.flatMap((c) => (c.mrs || []).filter((mr) => forYourWork(c, mr)).map((mr) => mr.key)));
  const listed = new Set<number>();
  for (const { mr, cardId } of mrs.values()) {
    const on = { ref: mr.ref, title: mr.title, url: mr.url, cardId, mrKey: mr.key };
    const mine = mr.author === me || !!mr.assignees?.includes(me) || yourWork.has(mr.key);
    // The other side of a thread: whoever opened it, or the MR's author when you did.
    const threads = (mr.threads || []).filter((t) => (t.by === me ? mr.author !== me : mine)).map((t) => ({ ...t, who: t.by === me ? mr.author! : t.by, yourTurn: t.lastBy !== me }));
    for (const t of threads) {
      if (t.yourTurn) listed.add(t.noteId);
      if (t.yourTurn === (mode === 'me')) add(t.who, t.at, on, { excerpt: t.excerpt });
    }
    if (mr.draft) continue;
    if (mode === 'others' && mine) {
      for (const who of mr.awaiting || []) if (who !== me && !threads.some((t) => t.who === who && t.yourTurn)) add(who, mr.updatedAt, on, { review: true });
    }
    const yourReview = mr.author && mr.author !== me && mr.reviewers?.includes(me) && !mr.approvedByMe;
    if (mode === 'me' && yourReview && !threads.some((t) => t.by === me && !t.yourTurn)) add(mr.author!, mr.updatedAt, on, { review: true });
  }
  if (mode === 'me') {
    for (const m of mentions) {
      if (!m.pending || m.bot || m.author.username === me || (m.targetState && m.targetState !== 'opened')) continue;
      if (listed.has(Number((m.url?.match(/#note_(\d+)/) || [])[1]))) continue;
      const mr = [...mrs.values()].find((x) => x.mr.ref === m.ref);
      add(m.author.username, m.at, { ref: m.ref, title: m.title, url: m.url, cardId: m.cardId || null, mrKey: mr?.mr.key || null }, { mention: true, excerpt: m.excerpt });
    }
  }
  return [...people].map(([who, items]) => {
    const list = [...items.values()].sort(longestFirst);
    return { who, since: list[0].since, items: list };
  }).sort((a, b) => longestFirst(a, b) || a.who.localeCompare(b.who));
}
