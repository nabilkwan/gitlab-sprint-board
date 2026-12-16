// What happened lately, by day: GitLab notifications, cards changing column and finished work.
import { useState } from 'react';
import { ACTIVITY_KINDS, addDays, contextFor, describe, timeZoneOf, type Condition } from '../../../shared/layout.ts';
import { activityOf, activityRows, recordingSince, type ActivityKind, type ActivityRow } from '../../../shared/activity.ts';
import { S, columnMeta, layoutNow, openDrawer, sectionCards, useStore } from '../store.ts';
import { N, markRead, openNotif } from '../notifications.tsx';
import { Avatar, cx, fullDate, ICONS, shortRef, StatusIcon } from '../lib/util.tsx';
import { Empty, Section, type Base } from './Sections.tsx';

const PAGE = 50;
const NAMES: Record<ActivityKind, string> = { comments: 'Comments', reviews: 'Reviews', pipelines: 'Pipelines', changes: 'Changes', moves: 'Moves', finished: 'Finished' };

export function ActivityPart(p: Base & { kinds: ActivityKind[]; bots: boolean; when: Condition[]; follow: boolean }) {
  useStore();
  const [only, setOnly] = useState<ActivityKind | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const when = p.when || [];
  const layout = layoutNow();
  const { now, today } = contextFor(layout);
  const timeZone = timeZoneOf(layout);
  const meta = columnMeta();
  const column = (id: string) => <b style={{ color: meta[id]?.color }}>{meta[id]?.title || 'a removed column'}</b>;

  const cards = S.board?.cards || [];
  const shown = new Set(sectionCards({ when, sort: 'board', follow: p.follow }).map((c: any) => c.id));
  // What is on no card, or on one finished a while ago, shows only while nothing is narrowed down.
  const narrowed = when.length > 0 || (p.follow && !!(S.search.trim() || S.severity !== 'all' || S.focus || S.pick));
  const hidden = new Set(cards.filter((c: any) => c.hidden || c.view?.hidden).map((c: any) => c.id));
  const kinds = ACTIVITY_KINDS.filter((k) => (p.kinds || ACTIVITY_KINDS).includes(k));
  const events = activityOf({ notifs: N.data?.items || [], history: S.history || { cards: {} }, cards, gitlab: S.board?.gitlab || '', bots: p.bots, now })
    .filter((e) => kinds.includes(e.kind) && ((e.cardId && shown.has(e.cardId)) || (!narrowed && !hidden.has(e.cardId))));
  const picked = only && kinds.includes(only) ? only : null;
  const rows = activityRows(picked ? events.filter((e) => e.kind === picked) : events, timeZone);
  const days = new Map<string, ActivityRow[]>();
  for (const r of rows.slice(0, limit)) days.set(r.day, [...(days.get(r.day) || []), r]);

  const dayName = (day: string) => (day === today ? 'Today' : day === addDays(today, -1) ? 'Yesterday' : new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.parse(`${day}T00:00:00Z`)));
  const clock = (at: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(Date.parse(at));
  const go = (r: ActivityRow) => {
    if (S.editing) return;
    if (r.actor) { markRead(r.ids); openNotif(r.id); } else if (r.cardId) openDrawer(r.cardId);
    else window.open(r.url, '_blank', 'noopener');
  };
  const face = (r: ActivityRow) => (r.kind === 'pipelines' ? <StatusIcon status="failed" /> : r.actor ? <Avatar user={r.actor.username} name={r.actor.name} />
    : <span className="act-dot" style={{ color: r.to ? meta[r.to]?.color : 'var(--ok)' }}>{r.to ? <i /> : ICONS.check}</span>);
  const line = (r: ActivityRow) => {
    const ref = <span className="ref">{shortRef(r.ref)}</span>;
    if (r.kind === 'finished') return <>{ref} is finished</>;
    if (r.to) return r.from ? <>{ref} moved from {column(r.from)} to {column(r.to)}</> : <>{ref} is new in {column(r.to)}</>;
    if (r.kind === 'pipelines') return <><b>Pipeline</b> failed on {ref}</>;
    return <><b>{r.actor!.name}</b> {r.text} {ref}{r.ids.length > 1 && <span className="act-times"> {r.ids.length} times</span>}</>;
  };
  const since = recordingSince(S.history?.cards || {});
  const nothing = picked === 'moves' && !narrowed && since ? `No card has changed column since ${fullDate(new Date(since).toISOString())}, when this board began recording it.` : picked || narrowed ? 'Nothing like that in the last 30 days.' : 'Nothing in the last 30 days.';
  const pick = (k: ActivityKind | null) => { setOnly(k); setLimit(PAGE); };

  return (
    <Section type="Activity" p={p}>
      {!S.board || !N.data ? <Empty>Loading…</Empty> : (
        <div className="act" title={when.length ? `Only where ${when.map(describe).join(' and ')}` : undefined}>
          {kinds.length > 1 && <div className="act-kinds" role="group" aria-label="Show">{[null, ...kinds].map((k) => (
            <button key={k || 'all'} type="button" className={cx('act-kind', picked === k && 'active')} aria-pressed={picked === k} onClick={() => pick(k)}>{k ? NAMES[k] : 'All'}</button>
          ))}</div>}
          {!rows.length && <Empty>{nothing}</Empty>}
          {[...days].map(([day, list]) => (
            <section key={day}>
              <h4 className="act-day">{dayName(day)}</h4>
              <ul>{list.map((r) => (
                <li key={r.id}>
                  <button type="button" className={cx('act-item', r.unread && 'unread')} onClick={() => go(r)}>
                    {face(r)}
                    <span className="act-line">{line(r)}</span>
                    <time title={fullDate(r.at)}>{clock(r.at)}</time>
                    {r.title && <span className="act-title">{r.title}</span>}
                    {r.excerpt && <span className="act-said">{r.excerpt}</span>}
                  </button>
                </li>
              ))}</ul>
            </section>
          ))}
          {rows.length > limit && <button type="button" className="tl-more act-more" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</button>}
        </div>
      )}
    </Section>
  );
}
