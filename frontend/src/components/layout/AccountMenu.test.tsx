import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { AccountMenu } from './AccountMenu';

const mockUseWallet = vi.fn();
vi.mock('../../context/useWallet', () => ({
  useWallet: () => mockUseWallet(),
}));

// A mutable stand-in for the network setting, so both cases can render.
const network = vi.hoisted(() => ({ friendbot: true }));
vi.mock('../../config/network', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../config/network')>()),
  NETWORK: network,
}));

const mockUseBalances = vi.fn();
vi.mock('../../hooks/useBalances', () => ({
  useBalances: (addr: string) => mockUseBalances(addr),
}));

// Issue #484: Friendbot outcomes and manual refreshes are announced through
// the shared announcer, so the tests assert on what it was told — and that the
// on-screen messages carry no live role that would read them a second time.
const mockAnnounce = vi.hoisted(() => vi.fn());
vi.mock('../../context/useAnnouncer', () => ({
  useAnnouncer: () => mockAnnounce,
}));

const FUNDED = 'Account funded with 10,000 testnet XLM!';

describe('AccountMenu', () => {
  const address = 'GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ';

  beforeEach(() => {
    vi.restoreAllMocks();
    mockAnnounce.mockClear();
    network.friendbot = true;
    mockUseWallet.mockReturnValue({
      disconnect: vi.fn(),
      expectedNetwork: 'testnet',
    });
  });

  it('renders balance when funded', () => {
    mockUseBalances.mockReturnValue({
      xlm: 50_000_000_000n, // 5,000 XLM
      asset: null,
      assetCode: 'XLM',
      isUnfunded: false,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(
      <BrowserRouter>
        <AccountMenu address={address} />
      </BrowserRouter>
    );

    expect(screen.getByText('5,000.00 XLM')).toBeTruthy();
  });

  it('shows Unavailable when balance read fails', () => {
    mockUseBalances.mockReturnValue({
      xlm: null,
      asset: null,
      assetCode: 'XLM',
      isUnfunded: false,
      loading: false,
      error: new Error('Failed to read balance'),
      refetch: vi.fn(),
    });

    render(
      <BrowserRouter>
        <AccountMenu address={address} />
      </BrowserRouter>
    );

    expect(screen.getByText('Unavailable')).toBeTruthy();
  });

  it('shows Friendbot button when account is unfunded on testnet', async () => {
    const refetch = vi.fn();
    mockUseBalances.mockReturnValue({
      xlm: 0n,
      asset: null,
      assetCode: 'XLM',
      isUnfunded: true,
      loading: false,
      error: null,
      refetch,
    });

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
    } as unknown as Response);

    render(
      <BrowserRouter>
        <AccountMenu address={address} />
      </BrowserRouter>
    );

    const button = screen.getByRole('button', { name: /Fund with Friendbot/i });
    expect(button).toBeTruthy();

    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByText(/Account funded with 10,000 testnet XLM!/i)).toBeTruthy();
    });

    expect(refetch).toHaveBeenCalled();
  });

  it('offers no Friendbot, and says the account needs XLM, where Friendbot does not exist', () => {
    network.friendbot = false;
    mockUseBalances.mockReturnValue({
      xlm: 0n,
      asset: null,
      assetCode: 'XLM',
      isUnfunded: true,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(
      <BrowserRouter>
        <AccountMenu address={address} />
      </BrowserRouter>
    );

    expect(screen.queryByRole('button', { name: /Friendbot/i })).toBeNull();
    expect(screen.queryByText(/Friendbot/i)).toBeNull();
    expect(screen.getByText('This account needs XLM before it can sign.')).toBeTruthy();
  });

  // --- Issue #484: outcomes reach a screen reader, exactly once -------------

  it('announces Friendbot success once, politely, with no live role on screen', async () => {
    mockUseBalances.mockReturnValue({
      xlm: 0n,
      asset: null,
      assetCode: 'XLM',
      isUnfunded: true,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
    } as unknown as Response);

    render(
      <BrowserRouter>
        <AccountMenu address={address} />
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Fund with Friendbot/i }));

    await waitFor(() => expect(mockAnnounce).toHaveBeenCalledWith(FUNDED));
    // Once only, polite (no kind given), and the message itself is visual.
    expect(mockAnnounce).toHaveBeenCalledTimes(1);
    expect(mockAnnounce.mock.calls[0][1]).toBeUndefined();
    expect(screen.getByText(FUNDED).getAttribute('role')).toBeNull();
  });

  it('announces a Friendbot failure once, as an alert, with a plain message rather than the raw body (#757)', async () => {
    mockUseBalances.mockReturnValue({
      xlm: 0n,
      asset: null,
      assetCode: 'XLM',
      isUnfunded: true,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    const rawBody = JSON.stringify({
      type: 'https://stellar.org/horizon-errors/server_error',
      title: 'Internal Server Error',
      status: 503,
      detail: 'Friendbot is temporarily unavailable.',
    });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => rawBody,
    } as unknown as Response);

    render(
      <BrowserRouter>
        <AccountMenu address={address} />
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Fund with Friendbot/i }));

    const plainMessage = 'Friendbot is unavailable right now. Try again later.';
    await waitFor(() => expect(mockAnnounce).toHaveBeenCalledWith(plainMessage, 'alert'));
    expect(mockAnnounce).toHaveBeenCalledTimes(1);
    expect(screen.getByText(plainMessage).getAttribute('role')).toBeNull();
    expect(screen.queryByText(rawBody)).toBeNull();
    expect(screen.queryByText(/temporarily unavailable/)).toBeNull();
  });

  it('maps an already-funded account to a plain message, never the raw problem document (#757)', async () => {
    mockUseBalances.mockReturnValue({
      xlm: 0n,
      asset: null,
      assetCode: 'XLM',
      isUnfunded: true,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    const rawBody = JSON.stringify({
      type: 'https://stellar.org/horizon-errors/transaction_failed',
      title: 'Transaction Failed',
      status: 400,
      detail: 'createAccountAlreadyExist',
    });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => rawBody,
    } as unknown as Response);

    render(
      <BrowserRouter>
        <AccountMenu address={address} />
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Fund with Friendbot/i }));

    await waitFor(() =>
      expect(mockAnnounce).toHaveBeenCalledWith('This account is already funded.', 'alert'),
    );
    expect(screen.queryByText(/createAccountAlreadyExist/)).toBeNull();
  });

  it('announces the new balance once after a manual refresh', async () => {
    const refetch = vi.fn();
    mockUseBalances.mockReturnValue({
      xlm: 50_000_000_000n, // 5,000 XLM
      asset: null,
      assetCode: 'XLM',
      isUnfunded: false,
      loading: false,
      error: null,
      refetch,
    });

    render(
      <BrowserRouter>
        <AccountMenu address={address} />
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Refresh balances/i }));

    await waitFor(() =>
      expect(mockAnnounce).toHaveBeenCalledWith('Balance refreshed: 5,000.00 XLM.'),
    );
    expect(mockAnnounce).toHaveBeenCalledTimes(1);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('announces a failed refresh as an alert rather than silently', async () => {
    mockUseBalances.mockReturnValue({
      xlm: null,
      asset: null,
      assetCode: 'XLM',
      isUnfunded: false,
      loading: false,
      error: new Error('RPC unreachable'),
      refetch: vi.fn(),
    });

    render(
      <BrowserRouter>
        <AccountMenu address={address} />
      </BrowserRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Refresh balances/i }));

    await waitFor(() =>
      expect(mockAnnounce).toHaveBeenCalledWith("Couldn't refresh the XLM balance.", 'alert'),
    );
    expect(mockAnnounce).toHaveBeenCalledTimes(1);
  });
});
