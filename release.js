'use strict';

// Release MRs: one MR that ships many people's MRs to production. The board shows each release that lists one of
// your MRs as a card of its own, and moves it to Urgent while someone has asked you about it in a comment.

const RELEASE_TITLE = /^release\b/i;
const RELEASE_TARGETS = new Set(['master', 'main']);

function isRelease(mr) {
  return RELEASE_TITLE.test(mr.title || '') && RELEASE_TARGETS.has(mr.target_branch);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The MRs a release lists, one per "+ <MR link>+ @person / EM: @lead" line, in order and each once.
function releaseItems(description, web) {
  const line = new RegExp(`^\\s*[+*-]\\s+${escapeRe(web)}/(.+?)/-/merge_requests/(\\d+)\\+?(?:\\s+@([\\w.-]+))?`);
  const out = [];
  const seen = new Set();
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
function mineIn(items, me, boardRefs) {
  return items.filter((i) => i.by === me || boardRefs.has(i.ref));
}

const shortText = (s) => String(s || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);

// Comments that name you and still wait for you: in a thread that isn't resolved and that you haven't answered since.
// A plain comment (not a thread) waits until you comment anywhere on the release after it.
function openMentions(discussions, me, isBot) {
  const named = new RegExp(`(^|[^\\w.-])@${escapeRe(me)}(?![\\w-]|\\.\\w)`, 'i');
  const mine = (n) => n.author?.username === me;
  const human = (d) => (d.notes || []).filter((n) => !n.system);
  const lastOwn = discussions.flatMap(human).filter(mine).map((n) => n.created_at).sort().pop() || '';
  const out = [];
  for (const d of discussions) {
    const notes = human(d);
    if (!notes.length) continue;
    const thread = notes[0].resolvable;
    if (thread && notes.every((n) => !n.resolvable || n.resolved)) continue;
    const asks = notes.filter((n) => !mine(n) && !isBot(n.author) && named.test(n.body || ''));
    const ask = asks[asks.length - 1];
    if (!ask) continue;
    const answered = thread ? notes.some((n) => mine(n) && Date.parse(n.created_at) > Date.parse(ask.created_at)) : Date.parse(lastOwn) > Date.parse(ask.created_at);
    if (answered) continue;
    // "Please look at the comment above": the comment above, often a review bot's finding, is what to look at.
    const first = notes[0];
    const text = first !== ask && isBot(first.author) ? first.body : ask.body;
    out.push({ by: ask.author.username, at: ask.created_at, about: (String(ask.body).match(/![0-9]+/) || [null])[0], text: shortText(text), noteId: ask.id });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

function releaseStatus({ state, mentions, labels, mine, total, unresolved }) {
  if (state === 'merged') return { auto: 'approved', urgent: false, reason: 'Released' };
  if (state === 'closed') return { auto: 'approved', urgent: false, reason: 'Release closed without merging' };
  const ask = mentions[mentions.length - 1];
  if (ask) return { auto: 'review', urgent: true, reason: `${ask.by} mentioned you${ask.about ? ` about ${ask.about}` : ''}: ${ask.text}` };
  const stage = (labels || []).find((l) => /^DO::/.test(l));
  const parts = [...(stage ? [stage.slice(4)] : []), `${mine} of ${total} MRs are yours`];
  if (unresolved) parts.push(`${unresolved} open thread${unresolved === 1 ? '' : 's'}`);
  return { auto: 'review', urgent: false, reason: `Release: ${parts.join(' · ')}` };
}

// Backlog: in Approved for longer than backlogDays (a finished release: releaseBacklogDays, 1 by default), or
// cancelled (closed without merging) unless moved back by hand.
function inBacklog(card, { backlogDays, releaseBacklogDays = 1 }, now = Date.now()) {
  if (card.cancelled && !card.manual) return true;
  const days = card.release ? releaseBacklogDays : backlogDays;
  return card.column === 'approved' && !!card.approvedAt && now - Date.parse(card.approvedAt) > days * 864e5;
}

module.exports = { isRelease, releaseItems, mineIn, openMentions, releaseStatus, inBacklog };
