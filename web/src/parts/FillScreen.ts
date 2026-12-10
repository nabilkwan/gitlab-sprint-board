// "Fill the screen" parts take the room left on the screen once everything else on the page is placed, so the
// page itself doesn't scroll. Measured again whenever something on the page changes size (an urgent row getting
// cards or being folded, the window resizing). Phones, short screens and the editor keep the CSS heights.
import { useEffect, type RefObject } from 'react';

const MIN = 360;
const OFF = '(max-width: 760px), (max-height: 500px)';

// Where the page's content ends. Not scrollHeight: it never drops below the visible height, so it can't show spare room.
function contentHeight(root: HTMLElement): number {
  const top = root.getBoundingClientRect().top - root.scrollTop;
  let bottom = 0;
  for (const c of root.children) {
    const b = c.getBoundingClientRect().bottom + parseFloat(getComputedStyle(c).marginBottom || '0');
    if (b > bottom) bottom = b;
  }
  return bottom - top + parseFloat(getComputedStyle(root).paddingBottom || '0');
}

export function useFillScreen(rootRef: RefObject<HTMLElement | null>, off: boolean) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const mq = window.matchMedia(OFF);
    let frame = 0;
    const parts = () => [...root.querySelectorAll<HTMLElement>('.part[data-height=screen]')];
    const clear = () => parts().forEach((p) => p.style.removeProperty('--fill-h'));

    function fit() {
      frame = 0;
      if (off || mq.matches) return clear();
      const list = parts().filter((p) => p.offsetParent);
      if (!list.length) return;
      const spare = root!.clientHeight - contentHeight(root!); // negative while the page overflows
      if (Math.abs(spare) < 1 && list.every((p) => p.style.getPropertyValue('--fill-h'))) return;
      // Parts side by side share one row of height; parts stacked share the spare room between them.
      const rows = new Set(list.map((p) => Math.round(p.getBoundingClientRect().top))).size;
      for (const p of list) {
        const h = Math.max(MIN, Math.floor(p.getBoundingClientRect().height + spare / rows));
        p.style.setProperty('--fill-h', `${h}px`);
      }
    }
    const later = () => { if (!frame) frame = requestAnimationFrame(fit); };

    // Every part's size can change the room left; the page's own size changes with the window.
    const sizes = new ResizeObserver(later);
    const watch = () => { sizes.disconnect(); sizes.observe(root); root.querySelectorAll('.part').forEach((p) => sizes.observe(p)); };
    const added = new MutationObserver(() => { watch(); later(); });
    watch();
    added.observe(root, { childList: true, subtree: true });
    mq.addEventListener('change', later);
    later();
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      added.disconnect();
      mq.removeEventListener('change', later);
      clear();
    };
  }, [rootRef, off]);
}
