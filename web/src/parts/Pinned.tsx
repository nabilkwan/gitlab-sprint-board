// Cards you picked, always in view: the search and filters don't touch them.
import { findPinned, refUrl } from '../../../shared/pins.ts';
import { S, boardView, useStore } from '../store.ts';
import { Card } from '../board/Card.tsx';
import { shortRef } from '../lib/util.tsx';
import { Empty, Section, type Base } from './Sections.tsx';

export function PinnedPart(p: Base & { pins: string[] }) {
  useStore();
  boardView(); // gives each card its column, for its colour
  const pins = findPinned<any>(S.board?.cards || [], p.pins || []);
  return (
    <Section type="Pinned" p={p}>
      {!pins.length ? <Empty>No cards pinned yet. Edit the board to pick some.</Empty> : !S.board ? <Empty>Loading…</Empty> : (
        <div className="pins">{pins.map(({ ref, card }) => (card ? <Card key={ref} card={card} /> : (
          <div key={ref} className="pin-gone"><a className="ref" href={refUrl(S.board.gitlab, ref)} target="_blank" rel="noopener noreferrer">{shortRef(ref)}</a>Not on your board any more.</div>
        )))}</div>
      )}
    </Section>
  );
}
