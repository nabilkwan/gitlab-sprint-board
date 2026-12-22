// Release MRs that ship your MRs: the ones asking for you first (outlined in red), then open ones, then finished
// ones crossed out until they go to the backlog.
import { useEffect, useState, type CSSProperties } from 'react';
import { inBacklog } from '../../../shared/releases.ts';
import { S, openDrawer, useStore, type Card } from '../store.ts';
import { ICONS, ago, cx, fullDate, shortProject, shortRef } from '../lib/util.tsx';
import { Empty, Section, type Base } from './Sections.tsx';

const left = (ms: number) => (ms < 3600e3 ? `${Math.max(1, Math.round(ms / 60e3))}m` : ms < 2 * 864e5 ? `${Math.round(ms / 3600e3)}h` : `${Math.round(ms / 864e5)}d`);

export function ReleasesPart(p: Base & { days: number }) {
  useStore();
  // Finished releases leave on their own time, not only when the board syncs.
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60e3); return () => clearInterval(t); }, []);
  const days = p.days || 1;
  const shown = (S.board?.releases || []).filter((r: Card) => !inBacklog(r, days));
  return (
    <Section type="Releases" p={p}>
      {!S.board ? <Empty>Loading…</Empty> : !shown.length ? <Empty>No release lists your MRs right now.</Empty> : (
        <div className="pins">{shown.map((r: Card) => <ReleaseCard key={r.id} r={r} days={days} />)}</div>
      )}
    </Section>
  );
}

function ReleaseCard({ r, days }: { r: Card; days: number }) {
  const rel = r.release;
  const finished = !!r.finishedAt;
  const ask = r.asked ? rel.mentions[rel.mentions.length - 1] : null;
  const style = { '--col': `var(--c-${r.asked ? 'urgent' : finished ? 'approved' : 'review'})` } as CSSProperties;
  return (
    <article
      className={cx('card release-card', r.asked && 'asked', finished && 'is-done')} tabIndex={0} data-card={r.id} style={style}
      onClick={() => { if (!S.editing) openDrawer(r.id); }} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openDrawer(r.id); }}
    >
      <div className="card-top">
        <span className={cx('ref', finished && 'closed')} title={r.mrs[0]?.ref}>{shortRef(r.mrs[0]?.ref || '')}</span>
        <span className="pill release">Release</span>
        {rel.stage && !finished && <span className="pill">{rel.stage}</span>}
        <span className="card-flags">
          {r.asked && <span className="pill needs">{ICONS.flag}Asks you</span>}
          {finished && <span className={cx('pill', rel.merged ? 'done' : 'closed')}>{rel.merged ? 'Released' : 'Closed'}</span>}
        </span>
      </div>
      <div className={cx('card-title', finished && 'crossed')}>{r.title}</div>
      <YourMRs r={r} />
      {ask && <div className="card-urgent">{ICONS.flag} <b>{ask.by}</b>{ask.about ? ` on ${ask.about}` : ''}: {ask.text}</div>}
      <div className="card-foot">
        <span className="reason">{finished ? `${rel.merged ? 'Released' : 'Closed'} ${ago(r.finishedAt)}` : `${rel.yours.length} of ${rel.total} MRs are yours`}</span>
        {finished
          ? <time title={`Goes to the backlog ${fullDate(new Date(Date.parse(r.finishedAt) + days * 864e5).toISOString())}`}>backlog in {left(Date.parse(r.finishedAt) + days * 864e5 - Date.now())}</time>
          : <time title={fullDate(r.updatedAt)}>{ago(r.updatedAt)}</time>}
      </div>
    </article>
  );
}

// Your MRs in a release: each opens its card, or GitLab when it isn't on your board.
export function YourMRs({ r }: { r: Card }) {
  return (
    <div className="release-mine">{r.release.yours.map((y: any) => (
      <a key={y.ref} className="release-mr" href={y.url} target="_blank" rel="noopener noreferrer" title={y.title || y.ref}
        onClick={(e) => { e.stopPropagation(); if (y.cardId && !S.editing) { e.preventDefault(); openDrawer(y.cardId); } }}>
        <b className="mono-ref">!{y.iid}</b><span className="muted">{shortProject(y.ref.replace(/!\d+$/, ''))}</span><span className="t">{y.title || 'Not on your board'}</span>
      </a>
    ))}</div>
  );
}

// On one of your cards: the releases that ship it. Red while one asks for you.
export function ReleaseLinks({ card }: { card: Card }) {
  if (!card.releases?.length) return null;
  return (
    <div className="card-releases">{card.releases.map((x: any) => (
      <button key={x.ref} type="button" className={cx('pill release', x.asked && 'asked', x.state !== 'opened' && 'finished')}
        title={`${x.title} · ${x.state === 'merged' ? 'released' : x.state === 'closed' ? 'closed' : 'open'}`}
        onClick={(e) => { e.stopPropagation(); if (!S.editing) openDrawer(x.cardId); }}>
        {x.asked && ICONS.flag}In release !{x.iid}
      </button>
    ))}</div>
  );
}
