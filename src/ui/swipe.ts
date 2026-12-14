import { useRef, useState } from 'preact/hooks';

const THRESHOLD = 84;

/**
 * Swipe a row with a finger: far enough to the right or left runs the matching action. Touch only, so mouse text
 * selection and drag-and-drop are untouched, and every action also has an ordinary button for people who do not swipe.
 */
export function useSwipe(onRight?: () => void, onLeft?: () => void) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const locked = useRef<'h' | 'v' | null>(null);
  const swiped = useRef(false);
  // The latest distance, kept apart from render state so a fast flick released before the next frame still counts.
  const last = useRef(0);

  const end = (commit: boolean) => {
    const moved = last.current;
    last.current = 0;
    start.current = null;
    locked.current = null;
    setDx(0);
    if (!commit) return;
    if (moved >= THRESHOLD && onRight) {
      swiped.current = true;
      onRight();
    } else if (moved <= -THRESHOLD && onLeft) {
      swiped.current = true;
      onLeft();
    }
  };

  return {
    dx,
    active: dx !== 0,
    ready: dx >= THRESHOLD ? 'right' : dx <= -THRESHOLD ? 'left' : null,
    bind: {
      onPointerDown: (e: PointerEvent) => {
        if (e.pointerType !== 'touch') return;
        start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        locked.current = null;
        swiped.current = false;
        last.current = 0;
      },
      onPointerMove: (e: PointerEvent) => {
        const s = start.current;
        if (!s || e.pointerId !== s.id) return;
        const mx = e.clientX - s.x;
        const my = e.clientY - s.y;
        if (!locked.current && (Math.abs(mx) > 10 || Math.abs(my) > 10)) locked.current = Math.abs(mx) > Math.abs(my) * 1.5 ? 'h' : 'v';
        if (locked.current !== 'h') return;
        const v = Math.max(onLeft ? -140 : 0, Math.min(onRight ? 140 : 0, mx));
        last.current = v;
        setDx(v);
      },
      onPointerUp: () => end(true),
      onPointerCancel: () => end(false),
      // A swipe must not also count as a tap on whatever was underneath.
      onClickCapture: (e: Event) => {
        if (swiped.current) {
          e.stopPropagation();
          e.preventDefault();
          swiped.current = false;
        }
      },
    },
  };
}
