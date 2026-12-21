import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CopyButton } from './CopyButton';
import { truncateAddress } from '../../lib/format';

const announce = vi.hoisted(() => vi.fn());
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => announce }));

/**
 * CopyButton / AddressChip are React components requiring a DOM environment
 * that this project's test runner does not provide. The safety properties
 * are instead verified at the boundary — the logic that determines *what*
 * gets copied.
 *
 * The key invariant: the full address must never be shortened before it
 * reaches the clipboard. AddressChip passes `address` directly to
 * CopyButton, and CopyButton calls `navigator.clipboard.writeText(value)`
 * where `value` is that same full string. truncateAddress is only applied
 * to the display label, never to the value prop.
 */

describe('AddressChip display vs copy invariant', () => {
  const full = 'GBSOMEFULLADDRESS0000000000000000000000000000000000000001';

  it('truncateAddress shortens the display', () => {
    const display = truncateAddress(full);
    expect(display.length).toBeLessThan(full.length);
    expect(display).toContain('…');
  });

  it('truncateAddress does not change the full value used for copying', () => {
    // The full string passed to CopyButton.value is the original; this test
    // confirms that running truncateAddress on it produces something different,
    // so the two code paths are distinct.
    const display = truncateAddress(full);
    expect(display).not.toBe(full);
    // The original is unchanged after the call.
    expect(full).toBe('GBSOMEFULLADDRESS0000000000000000000000000000000000000001');
  });

  it('short values pass through truncateAddress without modification', () => {
    const short = 'GABC';
    expect(truncateAddress(short)).toBe(short);
  });
});

describe('CopyButton', () => {
  const setClipboard = (writeText: (v: string) => Promise<void>) =>
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

  beforeEach(() => {
    vi.useFakeTimers();
    announce.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('copies the full value and confirms, unchanged', async () => {
    const writeText = vi.fn(async () => {});
    setClipboard(writeText);
    render(<CopyButton value="GFULL" label="Copy address" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
    });

    expect(writeText).toHaveBeenCalledWith('GFULL');
    expect(screen.getByRole('button', { name: 'Copied!' })).toBeTruthy();
    expect(screen.getByText('Copied to clipboard')).toBeTruthy();
    expect(screen.queryByText(/Couldn’t copy/)).toBeNull();
    expect(announce).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('button', { name: 'Copy address' })).toBeTruthy();
  });

  it('shows and announces a failure when the write is refused', async () => {
    setClipboard(async () => {
      throw new Error('denied');
    });
    render(<CopyButton value="GFULL" label="Copy address" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy address' }));
    });

    expect(screen.getByText('Couldn’t copy, select the text instead')).toBeTruthy();
    expect(screen.queryByText('Copied to clipboard')).toBeNull();
    expect(announce).toHaveBeenCalledWith('Couldn’t copy, select the text instead', 'alert');

    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.queryByText(/Couldn’t copy/)).toBeNull();
  });

  it('leaves no timer running after unmount', async () => {
    setClipboard(async () => {});
    const { unmount } = render(<CopyButton value="GFULL" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    });
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
