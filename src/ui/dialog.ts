import type { TargetedEvent, TargetedMouseEvent } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

/**
 * Wires a native <dialog> as a modal: opens on mount, closes on Escape or a click on the backdrop.
 * The browser traps focus inside it and returns focus to the previous element when it closes.
 */
export function useModal(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (!d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    return () => {
      if (d.open && typeof d.close === 'function') d.close();
    };
  }, []);
  return {
    ref,
    onCancel: (e: TargetedEvent<HTMLDialogElement, Event>) => {
      e.preventDefault();
      onClose();
    },
    onClick: (e: TargetedMouseEvent<HTMLDialogElement>) => {
      if (e.target === ref.current) onClose();
    },
  };
}
