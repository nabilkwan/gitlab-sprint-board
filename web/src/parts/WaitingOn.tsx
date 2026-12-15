// Who you are waiting for, or who is waiting for you, grouped by person with the longest wait first.
import { useState } from 'react';
import { describe, sourcesOf, type Condition } from '../../../shared/layout.ts';
import { waitingOn, type Mention, type WaitItem } from '../../../shared/waiting.ts';
import { S, layoutNow, openDrawer, sectionCards, useStore } from '../store.ts';
import { ago, Avatar, cx, fullDate, shortRef } from '../lib/util.tsx';
import { Empty, Section, type Base } from './Sections.tsx';

const FIRST = 4;
// "4d", or a date once it is over a month.
const short = (at: string) => ago(at).replace(/ ago$/, '');
function why(i: WaitItem, others: boolean): string {
  const threads = i.threads > 1 ? `${i.threads} threads` : 'a thread';
  const out = others
    ? [i.review && "hasn't approved", i.threads && `hasn't answered in ${threads}`]
    : [i.review && 'wants your review', i.threads && `waits for your answer in ${threads}`, i.mention && 'mentioned you'];
  return out.filter(Boolean).join(', ');
}

export function WaitingOnPart(p: Base & { mode: string; when: Condition[]; follow: boolean }) {
  useStore();
  const [open, setOpen] = useState<string[]>([]);
  const when = p.when || [];
  const others = p.mode !== 'me';
  const cards = sectionCards({ when, sort: 'board', follow: p.follow });
  // Mentions on things that aren't on the board have no card to check, so they show only while nothing is narrowed down.
  const narrowed = when.length > 0 || (p.follow && !!(S.search.trim() || S.severity !== 'all' || S.focus || S.pick));
  const shown = new Set(cards.map((c: any) => c.id));
  const hidden = new Set((S.board?.cards || []).filter((c: any) => c.hidden || c.view?.hidden).map((c: any) => c.id));
  // Mentions can arrive before the board does, so their cards are looked up here.
  const cardOf = new Map<string, string>((S.board?.cards || []).flatMap((c: any) => [...c.issues, ...c.mrs].map((x: any) => [x.ref, c.id])));
  const mentions = ((S.mentions.data?.items || []) as Mention[]).map((m) => ({ ...m, cardId: cardOf.get(m.ref) || m.cardId })).filter((m) => (m.cardId && shown.has(m.cardId)) || (!narrowed && !hidden.has(m.cardId as string)));
  const people = waitingOn({ cards: cards as any, mentions, me: S.board?.me || '', mode: p.mode });

  const go = (i: WaitItem) => {
    if (S.editing) return;
    if (i.cardId) openDrawer(i.cardId, i.mrKey);
    else window.open(i.url, '_blank', 'noopener');
  };
  return (
    <Section type="WaitingOn" p={{ ...p, title: p.title || (others ? 'Waiting on others' : 'Waiting on you') }}>
      {!people.length ? <Empty>{others ? "You aren't waiting on anyone." : 'Nobody is waiting on you.'}</Empty> : (
        <div className="wait" title={when.length ? `Only where ${when.map(describe).join(' and ')}` : undefined}>{people.map((x) => {
          const all = open.includes(x.who);
          return (
            <section key={x.who} className="wait-person" data-who={x.who}>
              <header><Avatar user={x.who} /><b>{x.who}</b><span className="n">{x.items.length}</span><time title={`Quiet since ${fullDate(x.since)}`}>{x.items.length > 1 ? `longest ${short(x.since)}` : short(x.since)}</time></header>
              <ul>{(all ? x.items : x.items.slice(0, FIRST)).map((i) => (
                <li key={i.ref}>
                  <button type="button" className="blk-item" title={i.title} onClick={() => go(i)}>
                    <span className="row"><span className="ref">{shortRef(i.ref)}</span><span className="wait-why">{why(i, others)}</span>{x.items.length > 1 && <time title={`Quiet since ${fullDate(i.since)}`}>{short(i.since)}</time>}</span>
                    <span className="t">{i.title}</span>
                    {i.excerpt && !others && <span className="wait-said">{i.excerpt}</span>}
                  </button>
                </li>
              ))}</ul>
              {x.items.length > FIRST && <button type="button" className={cx('tl-more', 'wait-more')} aria-expanded={all} onClick={() => setOpen(all ? open.filter((w) => w !== x.who) : [...open, x.who])}>{all ? 'Show fewer' : `+${x.items.length - FIRST} more`}</button>}
            </section>
          );
        })}</div>
      )}
      {!others && !sourcesOf(layoutNow()).reviewing && <p className="tl-after">MRs you review aren't on this board, so they aren't counted. To add them, edit the board and turn on "MRs you review" under "What the board tracks".</p>}
      {!others && S.mentions.error && <p className="tl-after">Mentions couldn't be loaded, so some may be missing.</p>}
    </Section>
  );
}
