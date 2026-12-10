// Editing the page in place: the page itself sits in the middle, the parts you can add on the left and the
// selected part's settings on the right. Nothing is saved until Save.
import { useEffect, useState } from 'react';
import { Puck, type Data } from '@puckeditor/core';
import '@puckeditor/core/no-external.css';
import * as L from '../../../shared/layout.ts';
import { S, ask, emit, saveLayout, stopEditing, toast } from '../store.ts';
import { config } from './config.tsx';
import { ResizeOverlay } from './Resize.tsx';
import { useGroupPick } from './GroupPick.tsx';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// What would be saved: the editor's page after the server's own checks.
const asLayout = (data: Data): L.Layout => L.sanitize({ v: 3, page: data });

export function Editor() {
  const [start] = useState(() => JSON.parse(JSON.stringify(S.layout.page)) as Data);
  const [data, setData] = useState<Data>(start);
  const [saving, setSaving] = useState(false);
  const dirty = () => !same(asLayout(data), S.layout);
  useGroupPick();

  async function save(d: Data = data) {
    setSaving(true);
    try {
      await saveLayout(asLayout(d));
      stopEditing();
      toast('Board saved');
    } catch (e: any) {
      toast(`Couldn't save: ${e.message}`, true);
    } finally {
      setSaving(false);
    }
  }
  async function close() {
    if (!dirty()) return stopEditing();
    const choice = await ask({
      title: 'Save your changes?', text: "You changed this page. If you don't save, the changes are lost.",
      actions: [{ key: 'keep', label: 'Keep editing' }, { key: 'discard', label: "Don't save", kind: 'danger' }, { key: 'save', label: 'Save', kind: 'primary' }],
    });
    if (choice === 'save') save();
    else if (choice === 'discard') stopEditing();
  }

  // Leaving the page with unsaved changes asks first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty()) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });

  return (
    <div className="editor-shell">
      <Puck
        config={config}
        data={start}
        iframe={{ enabled: false }}
        overrides={{ componentOverlay: ResizeOverlay }}
        headerTitle="Edit board"
        onChange={(d) => {
          setData(d);
          // The board and its lists follow the page being edited, before it is saved.
          S.draft = asLayout(d);
          emit();
        }}
        onPublish={(d) => save(d)}
        renderHeaderActions={() => (
          <>
            <span className="ed-hint">Ctrl+click picks a whole group</span>
            <button type="button" className="btn" onClick={close}>Close</button>
            <button type="button" className="btn btn-primary" disabled={saving} onClick={() => save()}>{saving ? 'Saving…' : 'Save'}</button>
          </>
        )}
      />
    </div>
  );
}
