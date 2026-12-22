// A chart of the cards on the board right now, as bars or a donut. Drawn here, so the page loads no chart library.
import { useState, type CSSProperties } from 'react';
import { dangerLevel, describe, groupCards, type CardGroup, type Condition, type Group } from '../../../shared/layout.ts';
import { S, columnMeta, layoutNow, pickCards, sectionCards, useStore } from '../store.ts';
import { cx, shortProject } from '../lib/util.tsx';
import { COUNTED, Empty, Section, type Base } from './Sections.tsx';

type ChartProps = Base & { look: string; groupBy: string; prefix: string; what: string; when: Condition[]; follow: boolean };
const BY: Record<string, string> = { column: 'column', project: 'project', severity: 'severity', milestone: 'milestone' };
// A donut stops being readable sooner than bars do.
const MOST = { bar: 10, donut: 6 };

const prefixName = (prefix: string) => prefix.replace(/[:\s]+$/, '') || prefix;
export function chartTitle(p: Pick<ChartProps, 'title' | 'groupBy' | 'prefix' | 'what'>) {
  const what = COUNTED[p.what];
  return p.title || `${what[0].toUpperCase()}${what.slice(1)} by ${BY[p.groupBy] || prefixName(p.prefix)}`;
}
function nameOf(g: Group, p: ChartProps): string {
  if (g.other) return `Other (${g.keys.length})`;
  if (!g.key) return `No ${BY[p.groupBy] || prefixName(p.prefix)}`;
  if (p.groupBy === 'column') return columnMeta()[g.key]?.title || g.key;
  if (p.groupBy === 'severity') return `Severity ${g.key}`;
  if (p.groupBy === 'project') return shortProject(g.key);
  return p.groupBy === 'label' ? g.key.slice(p.prefix.length) || g.key : g.key;
}
// Columns keep their own colours, and severity and P labels go from calm to red like their pills. Otherwise bars
// share one colour, since their names tell them apart, and a donut gets one each.
function colourOf(g: Group, i: number, p: ChartProps): string {
  if (p.groupBy === 'column') return columnMeta()[g.key]?.color || 'var(--series-other)';
  if (g.other) return 'var(--series-other)';
  if (!g.key) return 'var(--series-none)';
  const danger = dangerLevel({ by: p.groupBy, prefix: p.prefix }, g.key);
  if (danger) return `var(--danger-${danger})`;
  return p.look !== 'donut' ? 'var(--series-1)' : `var(--series-${i + 1})`;
}

const R = 50;
const WIDTH = 16;
const at = (turn: number) => `${(60 + R * Math.sin(turn * 2 * Math.PI)).toFixed(3)} ${(60 - R * Math.cos(turn * 2 * Math.PI)).toFixed(3)}`;
// One slice as a thick arc, from and to in turns, a little short at both ends to leave a gap.
function arc(from: number, to: number) {
  const gap = Math.min(1 / (2 * Math.PI * R), (to - from) / 4);
  const [a, b] = [from + gap, to - gap];
  return `M ${at(a)} A ${R} ${R} 0 ${b - a > 0.5 ? 1 : 0} 1 ${at(b)}`;
}

export function ChartPart(p: ChartProps) {
  useStore();
  const [over, setOver] = useState<string | null>(null);
  // Leaving one bar doesn't clear another the pointer has already reached.
  const leave = (id: string) => setOver((now) => (now === id ? null : now));
  const when = p.when || [];
  const by = { by: p.groupBy, prefix: p.prefix };
  // The whole set decides the groups, so a search changes the counts but never the order or the colours.
  const whole = sectionCards({ when, sort: 'board', follow: false });
  const cards = p.follow ? sectionCards({ when, sort: 'board', follow: true, exceptPick: p.id }) : whole;
  const donut = p.look === 'donut';
  const groups = groupCards(cards, layoutNow(), { ...by, what: p.what, max: donut ? MOST.donut : MOST.bar, sort: donut ? 'name' : 'size' }, [...new Set([...whole, ...cards])]);
  const total = groups.reduce((n, g) => n + g.count, 0);
  const most = Math.max(1, ...groups.map((g) => g.count));
  const picked = S.pick?.from === p.id ? S.pick.id : null;

  let turn = 0;
  const rows = groups.map((g, i) => {
    const id = `${p.id}:${g.other ? 'other' : `=${g.key}`}`;
    const from = turn;
    turn += total ? g.count / total : 0;
    return { g, id, name: nameOf(g, p), colour: colourOf(g, i, p), share: total ? Math.round((g.count / total) * 100) : 0, from, to: turn };
  });
  const click = (r: (typeof rows)[number]) => {
    if (S.editing || !r.g.count) return;
    const group: CardGroup = { ...by, keys: r.g.keys };
    pickCards({ id: r.id, from: p.id, label: `cards · ${r.name}`, when, follow: p.follow, group });
  };
  const shown = rows.find((r) => r.id === over);
  const title = chartTitle(p);
  return (
    <Section type="Chart" p={{ ...p, title }}>
      {!total ? <Empty>Nothing to count.</Empty> : (
        <div className={cx('chart', donut && 'chart-donut', picked && 'has-pick')} title={when.length ? `Only where ${when.map(describe).join(' and ')}` : undefined}>
          {donut && (
            <svg className="donut" viewBox="0 0 120 120" aria-hidden="true" onMouseLeave={() => setOver(null)}>
              {rows.filter((r) => r.g.count).map((r) => {
                const props = { className: cx('slice', picked === r.id && 'picked', over === r.id && 'over'), style: { stroke: r.colour }, strokeWidth: WIDTH, onMouseEnter: () => setOver(r.id), onClick: () => click(r) };
                return r.g.count === total ? <circle key={r.id} cx="60" cy="60" r={R} {...props} /> : <path key={r.id} d={arc(r.from, r.to)} {...props} />;
              })}
              <text x="60" y="62" className="donut-n">{shown ? shown.g.count : total}</text>
              <text x="60" y="77" className="donut-l">{shown ? `${shown.share}%` : COUNTED[p.what].replace('open ', '')}</text>
            </svg>
          )}
          <ul className="chart-rows">{rows.map((r) => (
            <li key={r.id}>
              <button type="button" className={cx('chart-row', picked === r.id && 'picked', over === r.id && 'over', !r.g.count && 'zero')} style={{ '--mark': r.colour } as CSSProperties}
                aria-pressed={picked === r.id} disabled={!r.g.count}
                title={`${r.name}: ${r.g.count} of ${total} ${COUNTED[p.what]} (${r.share}%)${r.g.other ? `\n${r.g.keys.join(', ')}` : ''}`}
                onMouseEnter={() => setOver(r.id)} onMouseLeave={() => leave(r.id)} onFocus={() => setOver(r.id)} onBlur={() => leave(r.id)} onClick={() => click(r)}>
                <span className="chart-name">{donut && <i className="chart-key" />}<span>{r.name}</span></span>
                <span className="chart-track">{r.g.count > 0 && <i style={{ width: `${(r.g.count / most) * 100}%` }} />}</span>
                <b>{r.g.count}</b>
              </button>
            </li>
          ))}</ul>
        </div>
      )}
    </Section>
  );
}
