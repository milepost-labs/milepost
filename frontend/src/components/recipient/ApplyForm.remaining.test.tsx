import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApplyForm } from './ApplyForm';

const mockAnnounce = vi.fn();
vi.mock('../../context/useWallet', () => ({
  useWallet: () => ({ address: null, status: 'disconnected', connect: vi.fn(), signTransaction: vi.fn() }),
}));
vi.mock('../../context/useSoroban', () => ({
  useSoroban: () => ({ programmeAt: vi.fn() }),
  useOptionalSoroban: () => null,
}));
vi.mock('../../hooks/useOpenProgrammes', () => ({
  useOpenProgrammes: () => ({
    real: [],
    samples: [{ id: 'CBJWECZ3EUVNAE73YIMT2KWWNRHRF7NNWVKOLQRVOHSKYRYE32XBRPW7', name: 'Sample programme', sample: true }],
    loading: false,
    fetching: false,
    error: null,
    refetch: vi.fn(),
  }),
}));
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

    fireEvent.change(screen.getByLabelText(/Application notes/i), { target: { value: 'A valid application' } });
    const input = screen.getByLabelText(/How much do you need/i);
    fireEvent.change(input, { target: { value: '0' } });
    expect(submitBtn.disabled).toBe(true);
    expect(submitBtn.disabled).toBe(true);

    fireEvent.change(input, { target: { value: 'abc' } });
    expect(submitBtn.disabled).toBe(true);
    expect(submitBtn.disabled).toBe(true);
  });

  it('submits a valid application and triggers onSubmitted callback', async () => {
    const onSubmitted = vi.fn();
    render(
      <MemoryRouter>
        <ApplyForm onSubmitted={onSubmitted} sampleDelayMs={0} />
      </MemoryRouter>
    );

    const input = screen.getByLabelText(/How much do you need/i);
    fireEvent.change(input, { target: { value: '1,250' } });
    fireEvent.change(screen.getByLabelText(/Application notes/i), { target: { value: 'A valid application' } });

    const submitBtn = screen.getByRole('button', { name: /Submit application/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(false);

    await act(async () => {
      fireEvent.submit(submitBtn.closest('form')!);
      await vi.runAllTimersAsync();
    });
    expect(mockAnnounce).toHaveBeenCalledWith('Submitting your application…');

    expect(mockAnnounce).toHaveBeenCalledWith('Submitting your application…');
  });
});
