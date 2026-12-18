import type { MouseEvent, RefObject } from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { useAnnouncer } from '../context/useAnnouncer';

interface PendingMove {
  /** The activated button is disabled on the new page, so focus must move. */
  moveFocus: boolean;
  /** Activated with a pointer: move focus without scrolling the page. */
  preventScroll: boolean;
}

interface PagerFocus<T extends HTMLElement> {
  /** Attach to the list (or its table) that the pager controls. */
  targetRef: RefObject<T | null>;
  /**
   * Call from a Previous or Next click handler, before changing the page.
   * `nextPage` is the page about to be shown; `totalPages` the page count.
   */
  beforePage: (event: MouseEvent<HTMLButtonElement>, nextPage: number, totalPages: number) => void;
}

/**
 * Keeps a pager's focus in the list it controls (#845).
 *
 * Reaching the first or last page disables the button that was just
 * pressed, and a disabled button drops focus to the page body. When that is
 * about to happen, focus moves to `targetRef` instead, whose accessible name
 * carries the range shown. Otherwise focus stays on the button, so repeated
 * Next presses keep working, and the new range is announced through the
 * shared announcer.
 *
 * Pointer activations move focus with `preventScroll`, so mouse users stay
 * where they are on the page.
 */
export function usePagerFocus<T extends HTMLElement>(page: number, rangeLabel: string): PagerFocus<T> {
  const targetRef = useRef<T>(null);
  const pending = useRef<PendingMove | null>(null);
  const announce = useAnnouncer();

  const beforePage = useCallback(
    (event: MouseEvent<HTMLButtonElement>, nextPage: number, totalPages: number) => {
      pending.current = {
        moveFocus: nextPage <= 1 || nextPage >= totalPages,
        // `detail` is 0 for keyboard activation (Enter / Space).
        preventScroll: event.detail > 0,
      };
    },
    [],
  );

  useEffect(() => {
    const move = pending.current;
    if (!move) return;
    pending.current = null;
    const target = targetRef.current;
    if (move.moveFocus && target) {
      target.focus({ preventScroll: move.preventScroll });
    } else {
      announce(rangeLabel);
    }
  }, [page, rangeLabel, announce]);

  return { targetRef, beforePage };
}
