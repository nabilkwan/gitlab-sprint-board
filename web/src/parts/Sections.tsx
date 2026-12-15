// Sections you can add anywhere on the page: counters, notifications, mentions, lists, notes, links and text.
import { useEffect, useRef, useState } from 'react';
import { COMPONENTS, contextFor, countOf, counterLevel, describe, type Condition, type Style } from '../../../shared/layout.ts';
import { S, columnMeta, layoutNow, liveMRs, listRows, openDrawer, pickCards, saveNodeProps, sectionCards, toast, useStore } from '../store.ts';
import { Card } from '../board/Card.tsx';
import { N, NotifList } from '../notifications.tsx';
import { ago, Avatar, cx, fullDate, ICONS, shortProject, shortRef, StatusIcon } from '../lib/util.tsx';
import { Part, type PuckBits } from './Part.tsx';
import { counts, toggleFocus } from './TopParts.tsx';

export type Base = { id: string; style?: Style; puck?: PuckBits; title?: string };
export const Empty = ({ children }: { children: React.ReactNode }) => <div className="blk-empty">{children}</div>;
const cardsNow = () => (S.board?.cards || []).filter((c: any) => !c.backlog && !c.hidden && !c.view?.hidden);

// An info section: a framed card titled with its own title, or the part's name.
export function Section({ type, p, children, bare }: { type: string; p: Base; children: React.ReactNode; bare?: boolean }) {
  const title = bare && !p.title ? '' : p.title || COMPONENTS[type].name;
  return <Part type={type} id={p.id} style={p.style} puck={p.puck} className={`blk blk-${type.toLowerCase()} blk-framed`} title={title} label={p.title || COMPONENTS[type].name}>{children}</Part>;
}

function Item({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <li><button type="button" className="blk-item" onClick={() => { if (!S.editing) onClick(); }}>{children}</button></li>;
}

export function CountersPart(p: Base) {
  useStore();
  const n = counts();
  const tiles: [null | 'needs' | 'new' | 'failed', string, number][] = [['needs', 'need you', n.needs], ['new', 'new comments', n.new], ['failed', 'failing pipelines', n.failed], [null, 'open MRs', n.open]];
  return (
    <Section type="Counters" p={p} bare>
      <div className="tiles">{tiles.map(([key, label, v]) => (
        <button key={label} type="button" className={cx('tile', key && v > 0 && key !== 'new' && 'hot', key && S.focus === key && 'active')} disabled={!key} title={key ? 'Show only these on the board' : undefined} onClick={() => key && !S.editing && toggleFocus(key)}>
          <b>{v}</b><span>{label}</span>
        </button>
      ))}</div>
    </Section>
  );
}

export function NotificationsPart(p: Base & { unreadOnly: boolean }) {
  useStore();
  const items = (N.data?.items || []).filter((n) => !n.bot && (!p.unreadOnly || n.unread));
  return (
    <Section type="Notifications" p={p}>
      {!N.data ? <Empty>Loading…</Empty> : <div className="notif-list-blk"><NotifList items={items} limit={40} empty={p.unreadOnly ? 'All caught up.' : 'No notifications in the last 30 days.'} /></div>}
    </Section>
  );
}

export function MentionsPart(p: Base & { pendingOnly: boolean }) {
  useStore();
  const data = S.mentions.data;
  const items = (data?.items || []).filter((m: any) => !m.bot && (!p.pendingOnly || m.pending)).slice(0, 40);
  return (
    <Section type="Mentions" p={p}>
      {!data ? <Empty>Loading…</Empty> : !items.length ? <Empty>{p.pendingOnly ? 'No pending mentions.' : 'No recent mentions.'}</Empty> : (
        <ul className="blk-list">{items.map((m: any) => (
          <Item key={m.id} onClick={() => (m.cardId ? openDrawer(m.cardId) : window.open(m.url, '_blank', 'noopener'))}>
            <span className="row"><Avatar user={m.author.username} name={m.author.name} /><b>{m.author.name}</b><span className="ref">{shortRef(m.ref)}</span><time title={fullDate(m.at)}>{ago(m.at)}</time></span>
            <span className="t">{m.excerpt || m.title}</span>
          </Item>
        ))}</ul>
      )}
    </Section>
  );
}

export function ReviewListPart(p: Base & { column: string }) {
  useStore();
  const rows = listRows(p.column);
  return (
    <Section type="ReviewList" p={p}>
      {!rows.length ? <Empty>Nothing in {columnMeta()[p.column]?.title || 'this column'}.</Empty> : (
        <ul className="blk-list">{rows.map(({ card, mr }) => (
          <Item key={card.id + (mr?.key || '')} onClick={() => openDrawer(card.id, mr?.key)}>
            <span className="row">{mr && <StatusIcon status={mr.pipeline?.status} />}<span className="ref">{mr ? shortRef(mr.ref) : card.issues[0] ? shortRef(card.issues[0].ref) : ''}</span>{mr?.needsYou && <span className="pill needs">You</span>}<span className="muted grow">{mr ? mr.reviewers.join(', ') || 'no reviewer' : ''}</span></span>
            <span className="t">{card.title}</span>
          </Item>
        ))}</ul>
      )}
    </Section>
  );
}

export function PipelinesPart(p: Base) {
  useStore();
  const rows = cardsNow().flatMap((c: any) => liveMRs(c).filter((m) => m.pipeline?.status === 'failed').map((m) => ({ c, m })));
  return (
    <Section type="Pipelines" p={p}>
      {!rows.length ? <Empty>No failing pipelines.</Empty> : (
        <ul className="blk-list">{rows.map(({ c, m }: any) => (
          <Item key={m.key} onClick={() => openDrawer(c.id, m.key)}>
            <span className="row"><StatusIcon status="failed" /><span className="ref">{shortRef(m.ref)}</span><span className="muted grow">{shortProject(m.project)}</span></span>
            <span className="t">{m.title}</span>
          </Item>
        ))}</ul>
      )}
    </Section>
  );
}

export function DueSoonPart(p: Base & { days: number }) {
  useStore();
  const today = new Date(new Date().toDateString()).getTime();
  const rows = cardsNow().filter((c: any) => !c.done)
    .flatMap((c: any) => c.issues.filter((i: any) => i.dueDate && i.state !== 'closed').map((i: any) => ({ c, i, days: Math.round((new Date(`${i.dueDate}T00:00:00`).getTime() - today) / 86400000) })))
    .filter((r: any) => r.days <= p.days).sort((a: any, b: any) => a.days - b.days);
  const when = (d: number) => (d < 0 ? `${-d} day${d === -1 ? '' : 's'} late` : d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);
  return (
    <Section type="DueSoon" p={p}>
      {!rows.length ? <Empty>Nothing due in the next {p.days} days.</Empty> : (
        <ul className="blk-list">{rows.map(({ c, i, days }: any) => (
          <Item key={i.key} onClick={() => openDrawer(c.id)}>
            <span className="row"><span className="ref">{shortRef(i.ref)}</span><span className={cx('due', days < 0 ? 'late' : days <= 2 && 'soon')}>{when(days)}</span></span>
            <span className="t">{i.title}</span>
          </Item>
        ))}</ul>
      )}
    </Section>
  );
}

// "2 days late", "today", "in 3 days" for a YYYY-MM-DD date, counted from the board's today.
function dueWords(day: string, today: string) {
  const d = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
  return { d, text: d < 0 ? `${-d} day${d === -1 ? '' : 's'} late` : d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days` };
}
const firstDue = (c: any): string | null => c.issues.filter((i: any) => i.state !== 'closed' && i.dueDate).map((i: any) => i.dueDate).sort()[0] || null;
const refOf = (c: any) => shortRef(c.issues[0]?.ref || c.mrs[0]?.ref || '');

function Due({ card, today }: { card: any; today: string }) {
  const day = firstDue(card);
  if (!day) return null;
  const { d, text } = dueWords(day, today);
  return <span className={cx('due', d < 0 ? 'late' : d <= 2 && 'soon')} title={`Due ${day}`}>{text}</span>;
}
function ColumnChip({ card }: { card: any }) {
  const m = columnMeta()[card.view?.column];
  return m ? <span className="list-col"><span className="status-dot" style={{ background: m.color }} />{m.title}</span> : <span className="list-col muted">Not in a column</span>;
}

const FIELD_HEADS: Record<string, string> = {
  ref: 'Ref', title: 'Title', column: 'Column', project: 'Project', due: 'Due', milestone: 'Milestone', severity: 'Severity', priority: 'Priority', mrs: 'MRs', reviewers: 'Reviewers', updated: 'Updated',
};
function cell(field: string, c: any, today: string) {
  const live = liveMRs(c);
  switch (field) {
    case 'ref': return <span className="ref">{refOf(c)}</span>;
    case 'title': return c.title;
    case 'column': return <ColumnChip card={c} />;
    case 'project': return shortProject(c.issues[0]?.project || c.mrs[0]?.project || '');
    case 'due': return <Due card={c} today={today} />;
    case 'milestone': return [...new Set(c.issues.map((i: any) => i.milestone).filter(Boolean))].join(', ');
    case 'severity': return c.severityLevel ? <span className={`pill sev sev${c.severityLevel}`}>S{c.severityLevel}</span> : null;
    case 'priority': return c.priority;
    case 'mrs': return live.map((m) => `!${m.iid}`).join(', ');
    case 'reviewers': return [...new Set(live.flatMap((m) => m.reviewers))].join(', ');
    case 'updated': return <time title={fullDate(c.updatedAt)}>{ago(c.updatedAt)}</time>;
    default: return null;
  }
}

type ListProps = Base & { when: Condition[]; look: string; sort: string; fields: string[]; limit: number; empty: string; follow: boolean };
export function CardListPart(p: ListProps) {
  useStore();
  const [all, setAll] = useState(false);
  const list = sectionCards({ when: p.when || [], sort: p.sort, follow: p.follow });
  const shown = all ? list : list.slice(0, p.limit);
  const today = contextFor(layoutNow()).today;
  const open = (c: any) => { if (!S.editing) openDrawer(c.id); };
  return (
    <Section type="CardList" p={p}>
      {!list.length ? <Empty>{p.empty}</Empty> : p.look === 'cards' ? (
        <div className="blk-cards">{shown.map((c: any) => <Card key={c.id} card={c} />)}</div>
      ) : p.look === 'table' ? (
        <div className="table-wrap"><table className="list-table blk-cardtable">
          <thead><tr>{p.fields.map((f) => <th key={f}>{FIELD_HEADS[f]}</th>)}</tr></thead>
          <tbody>{shown.map((c: any) => (
            <tr key={c.id} className="clickable" tabIndex={0} onClick={() => open(c)} onKeyDown={(e) => { if (e.key === 'Enter') open(c); }}>
              {p.fields.map((f) => <td key={f} className={`f-${f}`}>{cell(f, c, today)}</td>)}
            </tr>
          ))}</tbody>
        </table></div>
      ) : (
        <ul className="blk-list">{shown.map((c: any) => (
          <Item key={c.id} onClick={() => openDrawer(c.id)}>
            <span className="row"><span className="ref">{refOf(c)}</span><ColumnChip card={c} /><Due card={c} today={today} /></span>
            <span className="t">{c.title}</span>
          </Item>
        ))}</ul>
      )}
      {list.length > p.limit && (
        <button type="button" className="btn btn-sm btn-ghost blk-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all (${list.length})`}</button>
      )}
    </Section>
  );
}

export const COUNTED: Record<string, string> = { cards: 'cards', mrs: 'open MRs', issues: 'open work items' };
type CounterProps = Base & { label: string; when: Condition[]; what: string; warnAt: number; alertAt: number; follow: boolean };
export function CounterPart(p: CounterProps) {
  useStore();
  const when = p.when || [];
  const n = countOf(sectionCards({ when, sort: 'board', follow: p.follow }), p.what);
  const level = counterLevel(n, p.warnAt, p.alertAt);
  const active = S.pick?.id === p.id;
  const tip = `${n} ${COUNTED[p.what]}${when.length ? ` where ${when.map(describe).join(' and ')}` : ''}. ${active ? 'Click to show every card again.' : 'Click to see them.'}`;
  return (
    <Part type="Counter" id={p.id} style={p.style} puck={p.puck} className="blk blk-counter" label={p.label}>
      <button type="button" className={cx('tile counter', level, active && 'active')} title={tip} aria-pressed={active}
        onClick={() => { if (!S.editing) pickCards({ id: p.id, label: p.label, when, follow: p.follow }); }}>
        <b>{n}</b><span>{p.label}</span>
      </button>
    </Part>
  );
}

// Typing into a note saves it shortly after you stop, without redrawing the page.
export function NotesPart(p: Base & { text: string }) {
  const [text, setText] = useState(p.text);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { setText(p.text); }, [p.text]);
  const change = (v: string) => {
    setText(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => saveNodeProps(p.id, { text: v }).catch((e) => toast(`Note not saved: ${e.message}`, true)), 700);
  };
  return (
    <Section type="Notes" p={p}>
      <textarea className="note-text" maxLength={5000} placeholder="Write anything. It saves on its own." aria-label={p.title || 'Notes'} value={text} readOnly={S.editing} onChange={(e) => change(e.target.value)} />
    </Section>
  );
}

export function LinksPart(p: Base & { items: { title: string; url: string }[] }) {
  return (
    <Section type="Links" p={p}>
      {!p.items.length ? <Empty>No links yet. Edit board to add some.</Empty> : (
        <ul className="link-list">{p.items.map((l, i) => <li key={i}><a href={l.url} target="_blank" rel="noopener noreferrer">{l.title}{ICONS.external}</a></li>)}</ul>
      )}
    </Section>
  );
}

export function HeadingPart(p: Base & { text: string; sub: string; size: string }) {
  return <Section type="Heading" p={{ ...p, title: '' }} bare><div className={`hd hd-${p.size}`}><h2>{p.text}</h2>{p.sub && <p>{p.sub}</p>}</div></Section>;
}
export function TextPart(p: Base & { text: string }) {
  return <Section type="Text" p={p} bare>{p.text ? <div className="txt">{p.text}</div> : <Empty>Nothing written yet. Edit board to write here.</Empty>}</Section>;
}
export function SpacerPart(p: Base & { line: boolean; size: string }) {
  return <Section type="Spacer" p={{ ...p, title: '' }} bare><div className={cx('spacer', `spacer-${p.size}`, p.line && 'line')} /></Section>;
}
