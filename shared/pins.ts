// Pinned cards: kept in the page as references such as group/project#12 or group/project!34, and looked up on the board.
type Item = { ref: string; title: string };
export type PinCard = { id: string; title: string; issues: Item[]; mrs: Item[] };

const itemsOf = (c: PinCard): Item[] => [...(c.issues || []), ...(c.mrs || [])];

// Each pin with its card, or without one when it isn't on the board any more. Two pins on one card show it once.
export function findPinned<T extends PinCard>(cards: T[], refs: string[]): { ref: string; card?: T }[] {
  const cardOf = new Map(cards.flatMap((c) => itemsOf(c).map((i) => [i.ref, c] as const)));
  const seen = new Set<T>();
  return refs.map((ref) => ({ ref, card: cardOf.get(ref) })).filter(({ card }) => !card || (!seen.has(card) && !!seen.add(card)));
}

// "https://host/group/project/-/issues/12" → "group/project#12"; anything else stays as typed.
function fromLink(text: string): string {
  const m = text.match(/^https?:\/\/[^/]+\/(.+?)\/-\/(issues|work_items|merge_requests)\/(\d+)/i);
  return m ? `${m[1]}${m[2].toLowerCase() === 'merge_requests' ? '!' : '#'}${m[3]}` : text;
}

// What the picker offers: by number (#12, !34 or 12), by words, or by a pasted link. One entry per card.
export function searchPins<T extends PinCard>(cards: T[], query: string, taken: string[] = [], limit = 8): { ref: string; title: string; card: T }[] {
  const q = fromLink(query.trim()).toLowerCase();
  if (!q) return [];
  const number = q.match(/^([#!]?)(\d+)$/);
  const words = q.split(/\s+/);
  const pinned = new Set(taken);
  const found: { ref: string; title: string; card: T; rank: number }[] = [];
  for (const card of cards) {
    const items = itemsOf(card);
    if (items.some((i) => pinned.has(i.ref))) continue;
    let best: { item: Item; rank: number } | null = null;
    for (const item of items) {
      const [, sign, iid] = item.ref.match(/([#!])(\d+)$/) || [];
      const text = `${item.ref} ${item.title}`.toLowerCase();
      let rank = -1;
      if (number) rank = (number[1] && number[1] !== sign) || !iid?.startsWith(number[2]) ? -1 : iid === number[2] ? 0 : 1;
      else if (item.ref.toLowerCase() === q) rank = 0;
      else if (words.every((w) => text.includes(w))) rank = 1;
      if (rank >= 0 && (!best || rank < best.rank)) best = { item, rank };
    }
    if (best) found.push({ ref: best.item.ref, title: best.item.title, card, rank: best.rank });
  }
  const hit = found.some((f) => f.rank === 0) && q.includes('/') ? found.filter((f) => f.rank === 0) : found;
  return hit.sort((a, b) => a.rank - b.rank).slice(0, limit).map(({ ref, title, card }) => ({ ref, title, card }));
}

export function refUrl(gitlab: string, ref: string): string {
  const [, project, sign, iid] = ref.match(/^(.*)([#!])(\d+)$/) || [];
  return `${gitlab.replace(/\/$/, '')}/${project}/-/${sign === '!' ? 'merge_requests' : 'issues'}/${iid}`;
}
