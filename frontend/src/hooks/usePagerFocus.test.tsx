import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { AnnouncerContext } from '../context/announcerStore';
import { usePagerFocus } from './usePagerFocus';

const TOTAL_PAGES = 3;

/** A minimal list and pager shaped like the awards tab and the directory. */
function Pager() {
  const [page, setPage] = useState(1);
  const range = `Items page ${page} of ${TOTAL_PAGES}`;
  const { targetRef, beforePage } = usePagerFocus<HTMLUListElement>(page, range);
  return (
    <>
      <ul ref={targetRef} tabIndex={-1} aria-label={range}>
        <li>row</li>
      </ul>
      <button
        type="button"
        disabled={page <= 1}
        onClick={(event) => {
          beforePage(event, page - 1, TOTAL_PAGES);
          setPage(page - 1);
        }}
      >
        Previous
      </button>
      <button
        type="button"
        disabled={page >= TOTAL_PAGES}
        onClick={(event) => {
          beforePage(event, page + 1, TOTAL_PAGES);
          setPage(page + 1);
        }}
      >
        Next
      </button>
    </>
  );
}

function renderPager() {
  const announce = vi.fn();
  render(
    <AnnouncerContext.Provider value={{ announce }}>
      <Pager />
    </AnnouncerContext.Provider>,
  );
  return { announce };
}

describe('usePagerFocus (#845)', () => {
  it('keeps focus on Next and announces the range while Next stays enabled', () => {
    const { announce } = renderPager();
    const next = screen.getByRole('button', { name: 'Next' });
    next.focus();

    fireEvent.click(next, { detail: 0 });

    expect(document.activeElement).toBe(next);
    expect(announce).toHaveBeenCalledWith('Items page 2 of 3');
  });

  it('moves focus into the list when Next becomes disabled on the last page', () => {
    renderPager();
    const next = screen.getByRole('button', { name: 'Next' });
    next.focus();

    fireEvent.click(next, { detail: 0 });
    fireEvent.click(next, { detail: 0 });

    expect((next as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('list', { name: 'Items page 3 of 3' }));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('moves focus into the list when Previous becomes disabled on the first page', () => {
    renderPager();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    const prev = screen.getByRole('button', { name: 'Previous' });
    prev.focus();

    fireEvent.click(prev, { detail: 0 });

    expect((prev as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('list', { name: 'Items page 1 of 3' }));
  });

  it('does not scroll the page when a mouse press disables the button', () => {
    renderPager();
    const list = screen.getByRole('list');
    const focus = vi.spyOn(list, 'focus');
    const next = screen.getByRole('button', { name: 'Next' });

    fireEvent.click(next, { detail: 1 });
    fireEvent.click(next, { detail: 1 });

    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });
});
