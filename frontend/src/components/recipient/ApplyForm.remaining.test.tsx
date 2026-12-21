import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApplyForm } from './ApplyForm';
import { explain } from '../../lib/errors';

const mockAnnounce = vi.fn();
vi.mock('../../context/useAnnouncer', () => ({
  useAnnouncer: () => mockAnnounce,
}));

describe('ApplyForm remaining paths (#813)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('disables submit when amount is empty and shows error for zero or non-numeric input', () => {
    render(
      <MemoryRouter>
        <ApplyForm />
      </MemoryRouter>
    );

    const submitBtn = screen.getByRole('button', { name: /Submit application/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    const input = screen.getByLabelText(/How much do you need/i);
    fireEvent.change(input, { target: { value: '0' } });
    expect(screen.getByRole('alert').textContent).toBe(explain(3, 'program').message);
    expect(submitBtn.disabled).toBe(true);

    fireEvent.change(input, { target: { value: 'abc' } });
    expect(screen.getByRole('alert').textContent).toBe(explain(3, 'program').message);
    expect(submitBtn.disabled).toBe(true);
  });

  it('submits a valid application and triggers onSubmitted callback', () => {
    const onSubmitted = vi.fn();
    render(
      <MemoryRouter>
        <ApplyForm onSubmitted={onSubmitted} />
      </MemoryRouter>
    );

    const input = screen.getByLabelText(/How much do you need/i);
    fireEvent.change(input, { target: { value: '1,250' } });

    const submitBtn = screen.getByRole('button', { name: /Submit application/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(false);

    fireEvent.submit(submitBtn.closest('form')!);
    expect(mockAnnounce).toHaveBeenCalledWith('Submitting your application…');

    act(() => {
      vi.advanceTimersByTime(1200);
    });

    expect(mockAnnounce).toHaveBeenCalledWith('Application submitted.');
    expect(onSubmitted).toHaveBeenCalledWith(expect.any(String), '1250');
  });
});
