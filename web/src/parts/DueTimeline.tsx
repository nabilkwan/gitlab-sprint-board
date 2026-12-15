// Open work items by due date: a strip of days from today with the late ones on the left. Where there is no room
// for the strip, such as on a phone, the same items are listed in four groups.
import { useState, type CSSProperties, type ReactNode } from 'react';
import { contextFor, describe, dueGroups, dueTimeline, type Condition, type DueItem } from '../../../shared/layout.ts';
import { S, columnMeta, layoutNow, openDrawer, sectionCards, useStore } from '../store.ts';
import { cx, shortRef } from '../lib/util.tsx';
import { Empty, Section, dueWords, type Base } from './Sections.tsx';

const FIRST = 4;
const GROUPS: Record<string, string> = { overdue: 'Overdue', today: 'Today', week: 'This week', later: 'Later' };
const inWords = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(Date.parse(`${day}T00:00:00Z`));

export function DueTimelinePart(p: Base & { range: string; when: Condition[]; follow: boolean }) {
  useStore();
  const [open, setOpen] = useState<string[]>([]);
  const { today } = contextFor(layoutNow());
  const when = p.when || [];
  const line = dueTimeline(sectionCards({ when, sort: 'board', follow: p.follow }), { range: Number(p.range), today });
  const groups = dueGroups(line, today);
  const meta = columnMeta();
  const last = line.days[line.days.length - 1].day;

  const item = ({ card, issue }: DueItem<any>, withDay: boolean, wide: boolean) => {
    const ref = issue.ref || '';
    const col = meta[card.view?.column];
    const { d, text } = dueWords(issue.dueDate!, today);
    return (
      <li key={issue.key}>
        <button type="button" className="tl-item" style={{ '--col': col?.color || 'var(--muted)' } as CSSProperties} title={`${shortRef(ref)} ${issue.title}\n${col?.title || 'Not in a column'} · due ${issue.dueDate} (${text})`}
          onClick={() => { if (!S.editing) openDrawer(card.id); }}>
          <span className="row"><span className="tl-ref">{wide ? shortRef(ref) : ref.slice(ref.lastIndexOf('#'))}</span>{withDay && <span className={cx('due', d < 0 ? 'late' : d <= 2 && 'soon')}>{text}</span>}</span>
          <span className="t">{issue.title}</span>
        </button>
      </li>
    );
  };
  const list = (key: string, items: DueItem<any>[], withDay: boolean, wide: boolean) => {
    const all = open.includes(key);
    return (
      <>
        <ul>{(all ? items : items.slice(0, FIRST)).map((x) => item(x, withDay, wide))}</ul>
        {items.length > FIRST && <button type="button" className="tl-more" aria-expanded={all} onClick={() => setOpen(all ? open.filter((k) => k !== key) : [...open, key])}>{all ? 'Show fewer' : `+${items.length - FIRST} more`}</button>}
      </>
    );
  };
  const lane = (key: string, className: string | false, head: ReactNode, items: DueItem<any>[], withDay: boolean, wide = false) => (
    <section key={key} className={cx('tl-lane', className)} data-day={key}>
      <header>{head}{items.length > 0 && <span className="n">{items.length}</span>}</header>
      {list(key, items, withDay, wide)}
    </section>
  );

  const shown = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <Section type="DueTimeline" p={p}>
      <div className="tl" title={when.length ? `Only where ${when.map(describe).join(' and ')}` : undefined}>
        {!shown ? <Empty>Nothing due in the next {p.range} days.</Empty> : (
          <>
            <div className="tl-strip" tabIndex={0} role="group" aria-label={`Work due from today to ${inWords(last, { day: 'numeric', month: 'long' })}`}>
              {lane('overdue', cx('tl-first', line.overdue.length > 0 && 'tl-late'), <b>Overdue</b>, line.overdue, true)}
              {line.days.map(({ day, items }, i) => {
                const weekend = [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
                const month = day.endsWith('-01') ? ` ${inWords(day, { month: 'short' })}` : '';
                return lane(day, cx(i === 0 && 'tl-today', weekend && 'tl-weekend'), <><b>{i === 0 ? 'Today' : inWords(day, { weekday: 'short' })}</b><span>{Number(day.slice(8))}{month}</span></>, items, false);
              })}
            </div>
            <div className="tl-groups">{groups.filter((g) => g.items.length).map((g) => lane(g.key, g.key === 'overdue' && 'tl-late', <b>{GROUPS[g.key]}</b>, g.items, g.key !== 'today', true))}</div>
          </>
        )}
        {line.after > 0 && <p className="tl-after">{line.after} more due after {inWords(last, { day: 'numeric', month: 'short' })}.</p>}
      </div>
    </Section>
  );
}
