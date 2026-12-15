// Keeps a crash inside the box it happened in: the rest of the page works on, and the box says it failed.
import { Component, type ReactNode } from 'react';
import { S, useStore } from '../store.ts';
import { N } from '../notifications.tsx';
import { Part, type PuckBits } from './Part.tsx';
import { COMPONENTS, type Style } from '../../../shared/layout.ts';

type Failed = (retry: () => void) => ReactNode;
type Props = { watch: unknown[]; failed: Failed; children: ReactNode };
type State = { broken: boolean; watch: unknown[] };

const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

class Catch extends Component<Props, State> {
  state: State = { broken: false, watch: this.props.watch };
  static getDerivedStateFromError() { return { broken: true }; }
  // New data or settings may draw fine, so they get a fresh try.
  static getDerivedStateFromProps(p: Props, s: State) { return same(p.watch, s.watch) ? null : { broken: false, watch: p.watch }; }
  render() {
    return this.state.broken ? this.props.failed(() => this.setState({ broken: false })) : this.props.children;
  }
}

// watch: what else, besides the board's data, makes a failed box worth drawing again.
export function Boundary({ watch = [], failed, children }: { watch?: unknown[]; failed: Failed; children: ReactNode }) {
  useStore();
  return <Catch watch={[S.board, S.mentions.data, N.data, ...watch]} failed={failed}>{children}</Catch>;
}

export function FailedNote({ what, retry, onClose }: { what: string; retry: () => void; onClose?: () => void }) {
  return (
    <div className="failed-note" role="alert">
      <p>{what} couldn't be shown.</p>
      <button type="button" className="btn btn-sm" onClick={(e) => { e.stopPropagation(); retry(); }}>Retry</button>
      {onClose && <button type="button" className="btn btn-sm" onClick={onClose}>Close</button>}
    </div>
  );
}

// One part of the page. The failed box keeps the part's place, size and drag handle, so it can still be edited or removed.
// draw is called on every board change, so a part that reads the board shows the latest.
export function PartBoundary({ type, p, draw }: { type: string; p: { id: string; style?: Style; puck?: PuckBits }; draw: () => ReactNode }) {
  useStore();
  const settings = Object.values(p).filter((v) => v !== p.puck && typeof v !== 'function');
  return (
    <Boundary watch={settings} failed={(retry) => (
      <Part type={type} id={p.id} style={p.style} puck={p.puck} className="blk part-failed" label={COMPONENTS[type].name}>
        <FailedNote what={COMPONENTS[type].name} retry={retry} />
      </Part>
    )}>{draw()}</Boundary>
  );
}
