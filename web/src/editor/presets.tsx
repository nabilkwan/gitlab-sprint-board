// Ready-made pages, designs and column sets. Each changes several things at once, so it edits the
// editor's whole page (one undo step) instead of a single setting.
import type { CSSProperties } from 'react';
import { useGetPuck } from '@puckeditor/core';
import * as L from '../../../shared/layout.ts';
import { sure } from '../store.ts';

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

function usePage() {
  const getPuck = useGetPuck();
  return (change: (data: any) => void) => {
    const { appState, dispatch } = getPuck();
    const data = clone(appState.data);
    change(data);
    dispatch({ type: 'setData', data });
  };
}

export function TemplatesField() {
  const edit = usePage();
  const use = async (key: string) => {
    if (!(await sure(`Start from "${L.TEMPLATES[key].name}"?`, 'Your page is replaced with this one. The board keeps its columns, tracking and rules. Nothing is saved until you press Save.', 'Use it'))) return;
    edit((data) => {
      let board: L.Node | null = null;
      L.walk(data.content, (n) => { if (!board && n.type === 'Board') board = n; });
      const fresh = L.defaultLayout(key).page.content;
      // The board's own settings carry over, so a new layout doesn't lose your columns.
      if (board) L.walk(fresh, (n) => { if (n.type === 'Board') Object.assign(n.props, { ...(board as L.Node).props, style: n.props.style }); });
      data.content = fresh;
    });
  };
  return (
    <div className="ed-library">
      {Object.entries(L.TEMPLATES).map(([k, t]) => (
        <button key={k} type="button" className="ed-add" onClick={() => use(k)}><b>{t.name}</b><span>{t.about}</span></button>
      ))}
    </div>
  );
}

export function DesignsField() {
  const edit = usePage();
  const base = L.defaultLayout().page.root.props;
  return (
    <div className="ed-designs">
      {Object.entries(L.DESIGNS).map(([k, d]) => {
        const look = { ...base, ...d.look };
        return (
          <button key={k} type="button" className="ed-design" data-d-theme={look.theme} style={{ '--d-bg': look.backgroundColor || (look.theme === 'light' ? '#f6f7fb' : '#0b0e14'), '--d-accent': look.accent } as CSSProperties}
            onClick={() => edit((data) => { data.root.props = { ...data.root.props, ...base, ...d.look }; })}>
            <span className="ed-design-swatch"><i /><i /><i /></span>
            <b>{d.name}</b><span>{d.about}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ColumnSetsField() {
  const edit = usePage();
  const use = async (key: string) => {
    const set = L.COLUMN_SETS[key];
    if (!(await sure(`Use the "${set.name}" columns?`, "The board's columns are replaced with these. Cards you moved by hand go back to where the board puts them if their column is gone.", 'Use them'))) return;
    edit((data) => L.walk(data.content, (n) => {
      if (n.type !== 'Board') return;
      n.props.columns = set.columns();
      if (set.sources) n.props.sources = { ...(n.props.sources as object), ...set.sources };
    }));
  };
  return (
    <div className="ed-library">
      {Object.entries(L.COLUMN_SETS).map(([k, s]) => (
        <button key={k} type="button" className="ed-add" onClick={() => use(k)}><b>{s.name}</b><span>{s.about}</span></button>
      ))}
    </div>
  );
}
