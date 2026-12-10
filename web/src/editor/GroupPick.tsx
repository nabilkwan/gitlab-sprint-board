// Ctrl (or Cmd) + click picks the whole group under the pointer instead of the one part inside it, so the
// group can be selected and dragged with everything in it. While the key is held, the group to be picked is
// outlined, and the parts inside it stop taking the pointer, so Puck's own select and drag reach the group.
import { useEffect } from 'react';

// Parts that hold other parts. The board counts too, for its columns.
const CONTAINERS = ['Group', 'Split', 'Box', 'Columns', 'Tabs', 'Fold', 'Header', 'FilterBar', 'Board'];
const isContainer = (el: Element) => CONTAINERS.some((t) => el.classList.contains(`part-${t}`));

// The deepest part under the point, then the nearest part around it that holds others.
function groupAt(x: number, y: number): HTMLElement | null {
  let deepest: HTMLElement | null = null;
  for (const el of document.querySelectorAll<HTMLElement>('.editor-shell [data-part]')) {
    const r = el.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) deepest = el; // document order: children come later
  }
  if (!deepest) return null;
  if (isContainer(deepest)) return deepest;
  let up = deepest.parentElement?.closest<HTMLElement>('[data-part]') || null;
  while (up && !isContainer(up)) up = up.parentElement?.closest<HTMLElement>('[data-part]') || null;
  return up;
}

export function useGroupPick() {
  useEffect(() => {
    const root = document.documentElement;
    let x = -1;
    let y = -1;
    let picked: HTMLElement | null = null;
    let pressed = false;
    const mark = (el: HTMLElement | null) => {
      if (el === picked) return;
      picked?.removeAttribute('data-pick');
      picked = el;
      picked?.setAttribute('data-pick', '');
    };
    const on = () => { root.classList.add('pick-group'); mark(groupAt(x, y)); };
    const off = () => { if (pressed) return; root.classList.remove('pick-group'); mark(null); };
    const held = (e: KeyboardEvent | PointerEvent) => e.ctrlKey || e.metaKey;

    const keydown = (e: KeyboardEvent) => { if (e.key === 'Control' || e.key === 'Meta') on(); };
    const keyup = (e: KeyboardEvent) => { if (e.key === 'Control' || e.key === 'Meta') off(); };
    const move = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
      if (pressed) return;
      if (held(e)) on(); else off();
    };
    // A drag that started on a picked group keeps it picked until the button goes up.
    const down = (e: PointerEvent) => { if (held(e) && picked) pressed = true; };
    const up = (e: PointerEvent) => { pressed = false; if (!held(e)) off(); };
    const blur = () => { pressed = false; off(); };

    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('blur', blur);
    return () => {
      blur();
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('blur', blur);
    };
  }, []);
}
