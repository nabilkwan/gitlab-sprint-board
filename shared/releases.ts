// Release MRs: one MR that ships many people's MRs to production. Each release that lists one of your MRs is shown
// in the Releases section, first while someone has asked you about it in a comment.

type User = { username?: string; bot?: boolean } | null | undefined;
type Note = { id?: number; author: User; body?: string; created_at: string; system?: boolean; resolvable?: boolean; resolved?: boolean };
type Discussion = { notes?: Note[] };
export type ReleaseItem = { ref: string; project: string; iid: number; url: string; by: string | null };
export type Mention = { by: string; at: string; about: string | null; text: string; noteId?: number };

const RELEASE_TITLE = /^release\b/i;
const RELEASE_TARGETS = new Set(['master', 'main']);

export const isRelease = (mr: { title?: string; target_branch?: string }): boolean => RELEASE_TITLE.test(mr.title || '') && RELEASE_TARGETS.has(mr.target_branch || '');

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The MRs a release lists, one per "+ <MR link>+ @person / EM: @lead" line, in order and each once.
export function releaseItems(description: string | null | undefined, web: string): ReleaseItem[] {
  const line = new RegExp(`^\\s*[+*-]\\s+${escapeRe(web)}/(.+?)/-/merge_requests/(\\d+)\\+?(?:\\s+@([\\w.-]+))?`);
  const out: ReleaseItem[] = [];
  const seen = new Set<string>();
  for (const text of String(description || '').split('\n')) {
    const m = text.match(line);
    if (!m) continue;
    const ref = `${m[1]}!${m[2]}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    out.push({ ref, project: m[1], iid: Number(m[2]), url: `${web}/${m[1]}/-/merge_requests/${m[2]}`, by: m[3] || null });
  }
  return out;
}

// Yours: listed under your name, or already on your board (an MR a bot opened for your work item).
export const mineIn = (items: ReleaseItem[], me: string, boardRefs: Set<string>): ReleaseItem[] => items.filter((i) => i.by === me || boardRefs.has(i.ref));

const shortText = (s: unknown) => String(s || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);

// Comments that name you and still wait for you: in a thread that isn't resolved and that you haven't answered since.
// A plain comment (not a thread) waits until you comment anywhere on the release after it.
export function openMentions(discussions: Discussion[], me: string, isBot: (u: User) => boolean): Mention[] {
  const named = new RegExp(`(^|[^\\w.-])@${escapeRe(me)}(?![\\w-]|\\.\\w)`, 'i');
  const mine = (n: Note) => n.author?.username === me;
  const human = (d: Discussion) => (d.notes || []).filter((n) => !n.system);
  const lastOwn = discussions.flatMap(human).filter(mine).map((n) => n.created_at).sort().pop() || '';
  const out: Mention[] = [];
  for (const d of discussions) {
    const notes = human(d);
    if (!notes.length) continue;
    const thread = !!notes[0].resolvable;
    if (thread && notes.every((n) => !n.resolvable || n.resolved)) continue;
    const asks = notes.filter((n) => !mine(n) && !isBot(n.author) && named.test(n.body || ''));
    const ask = asks[asks.length - 1];
    if (!ask) continue;
    const answered = thread ? notes.some((n) => mine(n) && Date.parse(n.created_at) > Date.parse(ask.created_at)) : Date.parse(lastOwn) > Date.parse(ask.created_at);
    if (answered) continue;
    // "Please look at the comment above": the comment above, often a review bot's finding, is what to look at.
    const first = notes[0];
    const text = first !== ask && isBot(first.author) ? first.body : ask.body;
    out.push({ by: ask.author?.username || '', at: ask.created_at, about: (String(ask.body).match(/![0-9]+/) || [null])[0], text: shortText(text), noteId: ask.id });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

export function releaseStatus({ state, mentions, labels, mine, total, unresolved }: { state: string; mentions: Mention[]; labels?: string[]; mine: number; total: number; unresolved: number }) {
  if (state === 'merged') return { asked: false, finished: true, reason: 'Released' };
  if (state === 'closed') return { asked: false, finished: true, reason: 'Closed without releasing' };
  const ask = mentions[mentions.length - 1];
  if (ask) return { asked: true, finished: false, reason: `${ask.by} mentioned you${ask.about ? ` about ${ask.about}` : ''}: ${ask.text}` };
  const stage = (labels || []).find((l) => /^DO::/.test(l));
  const parts = [...(stage ? [stage.slice(4)] : []), `${mine} of ${total} MRs are yours`];
  if (unresolved) parts.push(`${unresolved} open thread${unresolved === 1 ? '' : 's'}`);
  return { asked: false, finished: false, reason: `Release: ${parts.join(' · ')}` };
}

type Ordered = { asked?: boolean; finishedAt?: string | null; updatedAt?: string };
const rank = (r: Ordered) => (r.asked ? 0 : r.finishedAt ? 2 : 1);
// Asked first, then open releases by last update, then finished ones (crossed out), the newest first.
export const orderReleases = <T extends Ordered>(list: T[]): T[] => [...list].sort((a, b) => rank(a) - rank(b)
  || (b.finishedAt || b.updatedAt || '').localeCompare(a.finishedAt || a.updatedAt || ''));

// A finished release leaves the section once it was merged or closed more than `days` ago, by GitLab's time, so
// time the board was off counts too.
export const inBacklog = (r: { finishedAt?: string | null }, days: number, now = Date.now()): boolean => !!r.finishedAt && now - Date.parse(r.finishedAt) > days * 864e5;
