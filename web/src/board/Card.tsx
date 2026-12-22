// One card on the board: a work item with its merge requests, or an MR on its own.
import type { CSSProperties, DragEvent } from 'react';
import { S, emit, liveMRs, openDrawer, statusName, type Card as CardT, type Mr } from '../store.ts';
import { Boundary, FailedNote } from '../parts/Boundary.tsx';
import { ReleaseLinks } from '../parts/Releases.tsx';
import { ICONS, StatusIcon, ago, cx, fullDate, shortProject, shortRef } from '../lib/util.tsx';

const draftsLabel = () => S.board?.ui?.draftsDir || '~/mr-drafts';

function MrRow({ m, cardId }: { m: Mr; cardId: string }) {
  return (
    <div className={`mr-row ${m.state}`} title={m.title} onClick={(e) => { e.stopPropagation(); openDrawer(cardId, m.key); }}>
      <StatusIcon status={m.pipeline?.status} />
      <span className="mr-ref">!{m.iid}</span>
      <span className="mr-proj">{shortProject(m.project)}</span>
      <span className="mr-meta">
        {m.isTest && <span className="pill test">test</span>}
        {m.state === 'merged' && <span className="pill done">merged</span>}
        {m.draft && <span className="pill draft">draft</span>}
        {m.conflicts && <span className="pill conflict">conflict</span>}
        {m.unresolved > 0 && <span className="count unres" title="Unresolved threads">{ICONS.thread}{m.unresolved}</span>}
        <span className="count" title="Comments">{ICONS.chat}{m.commentCount}</span>
        <span className="col-chip" style={{ '--col': `var(--c-${m.auto})` } as CSSProperties} title={`${statusName(m.auto)}: ${m.reason}`}><span className="status-dot" /></span>
      </span>
    </div>
  );
}

export function Card({ card }: { card: CardT }) {
  return (
    <Boundary failed={(retry) => (
      <article className="card card-failed" data-card={card.id} onClick={() => openDrawer(card.id)}>
        <div className="card-title">{String(card.title || '')}</div>
        <FailedNote what="This card" retry={retry} />
      </article>
    )}>
      <CardBody card={card} />
    </Boundary>
  );
}

function CardBody({ card }: { card: CardT }) {
  const live = liveMRs(card);
  const needs = live.some((m) => m.needsYou);
  const fresh = live.reduce((n, m) => n + m.newComments, 0);
  const last = live.map((m) => m.lastComment && { ...m.lastComment, mr: m }).filter(Boolean).sort((a, b) => b.at.localeCompare(a.at))[0];
  const urgentMr = live.find((m) => m.urgent);
  const hl = card.view?.highlight;
  const style = { '--col': `var(--c-${card.view?.column || card.column})`, ...(hl ? { '--hl': hl } : {}) } as CSSProperties;
  const drag = {
    onDragStart: (e: DragEvent) => {
      S.dragId = card.id;
      (e.currentTarget as HTMLElement).classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', card.id);
    },
    onDragEnd: (e: DragEvent) => {
      (e.currentTarget as HTMLElement).classList.remove('dragging');
      document.querySelectorAll('.drop-target').forEach((c) => c.classList.remove('drop-target'));
      S.dragId = null;
      emit();
    },
  };
  return (
    <article
      className={cx('card', card.done && 'is-done', (card.hidden || card.view?.hidden) && 'is-hidden', needs && 'attn', hl && 'hl')}
      draggable={!S.editing} tabIndex={0} data-card={card.id} style={style} {...drag}
      onClick={() => openDrawer(card.id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openDrawer(card.id); }}
    >
      <div className="card-top">
        {card.issues.length
          ? card.issues.map((i: any) => <span key={i.key} className={cx('ref', i.state === 'closed' && 'closed')} title={i.ref}>{shortRef(i.ref)}</span>)
          : <span className="ref" title="MR not linked to a work item">no work item</span>}
        {card.severityLevel > 0 && <span className={`pill sev sev${card.severityLevel}`} title={`Severity ${card.severityLevel} - ${card.severity}`}>S{card.severityLevel} {card.severity}</span>}
        {card.priority && <span className={`pill ${card.priority.toLowerCase()}`}>{card.priority}</span>}
        <span className="card-flags">
          {needs && <span className="pill needs" title="Assigned back to you with reviewer comments">{ICONS.flag}You</span>}
          {fresh > 0 && <span className="pill new" title="New comments since you last opened the MR">{fresh} new</span>}
          {!live.length && (card.drafts || []).some((f: any) => f.kind === 'md') && <span className="pill draftready" title={`An MR draft for this work item is in ${draftsLabel()}`}>MR draft</span>}
          {card.manual && <span className="pill manual" title="Moved by you. Goes back to automatic when the status changes.">{ICONS.pin}</span>}
          {card.done && <span className="pill done">Done</span>}
          {card.hidden && <span className="pill hiddenp">Hidden</span>}
        </span>
      </div>
      <div className="card-title">{card.title}</div>
      {card.mrs.some((m: Mr) => m.state !== 'closed') && <div className="card-mrs">{card.mrs.filter((m: Mr) => m.state !== 'closed').map((m: Mr) => <MrRow key={m.key} m={m} cardId={card.id} />)}</div>}
      <ReleaseLinks card={card} />
      {urgentMr
        ? <div className="card-urgent">{ICONS.flag} !{urgentMr.iid}: {urgentMr.urgentReason}</div>
        : last && (needs || fresh > 0) && <div className="card-last"><span><b>{last.by}</b> on !{last.mr.iid}: {last.excerpt}</span></div>}
      <div className="card-foot"><span className="reason">{card.reason}</span><time title={fullDate(card.updatedAt)}>{ago(card.updatedAt)}</time></div>
    </article>
  );
}
