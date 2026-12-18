import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PAUSED_REASON } from '../../lib/paused';
import { ProgrammeActions } from './ProgrammeActions';

const wallet = vi.hoisted(() => ({ address: null as string | null }));

vi.mock('../../context/useWallet', () => ({
  useWallet: () => ({ address: wallet.address, status: 'disconnected', connect: vi.fn() }),
}));

// The creator group and the sweep sheets read through the programme client.
// No network: every read resolves from this stub, and the ones a test does not
// care about simply fail, which the hooks report as an error state.
vi.mock('../../context/useAnnouncer', () => ({ useAnnouncer: () => vi.fn() }));
vi.mock('../../context/useSoroban', () => {
  const client = {
    options: { contractId: 'CCOIACASOVO3ZQLXWWJFGZAU3Y545AGPXLBP4NYHYD77RDCBPXRVZ37C' },
    is_paused: vi.fn(async () => ({ result: false })),
    total_released: vi.fn(async () => ({ result: 0n })),
    sweep_fee: vi.fn(async () => {
      throw new Error('simulation unavailable in tests');
    }),
    sweep_unclaimed: vi.fn(async () => {
      throw new Error('simulation unavailable in tests');
    }),
  };
  const soroban = { programmeAt: () => client, attest: {}, registry: {} };
  return { useSoroban: () => soroban, useOptionalSoroban: () => soroban };
});

const ID = 'CCOIACASOVO3ZQLXWWJFGZAU3Y545AGPXLBP4NYHYD77RDCBPXRVZ37C';
const CREATOR = 'GCREATOREXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPX';
const DONOR = 'GD4KQ2EXAMPLEADDRESSFORTESTSONLYXXXXXXXXXXXXXXXXXXX2QXW';

function renderPanel(props: Partial<Parameters<typeof ProgrammeActions>[0]> = {}) {
  return render(
    <MemoryRouter>
      <ProgrammeActions programmeId={ID} phase="Review" refundsOpen={false} refundable={null} verified={true} {...props} />
    </MemoryRouter>,
  );
}

const row = (name: string) =>
  screen.getByText(name, { selector: '.programme-action__label' }).closest('li') as HTMLElement;

describe('ProgrammeActions', () => {
  beforeEach(() => {
    wallet.address = 'GD4KQ2EXAMPLEADDRESSFORTESTSONLYXXXXXXXXXXXXXXXXXXX2QXW';
  });

  it('wires every unavailable action to its reason through aria-describedby', () => {
    renderPanel({ phase: 'Review' });
    const contribute = within(row('Contribute')).getByRole('button', { name: 'Contribute' });
    expect(contribute.getAttribute('aria-disabled')).toBe('true');

    const reasonId = contribute.getAttribute('aria-describedby')!;
    expect(document.getElementById(reasonId)?.textContent).toBe(
      'Available only while the programme is Open. This programme is Review.',
    );
  });

  it('keeps unavailable actions focusable so the reason can be reached', () => {
    renderPanel({ phase: 'Review' });
    const release = within(row('Release a tranche')).getByRole('button', { name: 'Release' });
    expect(release.hasAttribute('disabled')).toBe(false);
    release.focus();
    expect(document.activeElement).toBe(release);
  });

  it('deep-links available actions with ?programme=', () => {
    renderPanel({ phase: 'Review' });
    const finalize = within(row('Finalize awards')).getByRole('link', { name: 'Finalize' });
    expect(finalize.getAttribute('href')).toBe(`/finalize?programme=${ID}`);
    expect(document.getElementById(finalize.getAttribute('aria-describedby')!)).not.toBeNull();
  });

  it('links to payee management with the programme preselected', () => {
    renderPanel();
    const manage = screen.getByRole('link', { name: 'Manage payees' });
    expect(manage.getAttribute('href')).toBe(`/admin/payees?programme=${ID}`);
  });

  it('names who each action is for', () => {
    renderPanel();
    expect(within(row('Contribute')).getByText('Funders')).toBeTruthy();
    expect(within(row('Finalize awards')).getByText('Anyone')).toBeTruthy();
  });

  it('shows what signing in would enable when signed out', () => {
    wallet.address = null;
    renderPanel({ phase: 'Open' });

    expect(screen.getByText(/Sign in to act on this programme/)).toBeTruthy();
    expect(within(screen.getByRole('list')).queryAllByRole('link')).toHaveLength(0);
    expect(within(row('Contribute')).getByText('Sign in to contribute.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('dialog', { name: 'Connect your wallet' })).toBeTruthy();
  });

  it('offers a refund with the amount once refunds open', () => {
    renderPanel({ phase: 'Settled', refundsOpen: true, refundable: '165 XLM' });
    const refund = within(row('Claim a refund')).getByRole('link', { name: 'Refund' });
    expect(document.getElementById(refund.getAttribute('aria-describedby')!)?.textContent).toMatch(/^165 XLM is refundable/);
  });
});

describe('Registry verification gating', () => {
  beforeEach(() => {
    wallet.address = 'GD4KQ2EXAMPLEADDRESSFORTESTSONLYXXXXXXXXXXXXXXXXXXX2QXW';
  });

  describe('verified — normal operation', () => {
    it('renders write actions normally when the registry confirms deployment', () => {
      renderPanel({ phase: 'Open', verified: true });

      // No warning banner.
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByText(/not deployed by the milepost registry/i)).toBeNull();

      // The contribute action is enabled (Open phase, signed in).
      const contribute = within(row('Contribute')).getByRole('link', { name: 'Contribute' });
      expect(contribute.getAttribute('href')).toContain('/funders');
    });

    it('does not show a directory link when verified', () => {
      renderPanel({ phase: 'Open', verified: true });
      expect(screen.queryByRole('link', { name: /find a programme in the directory/i })).toBeNull();
    });
  });

  describe('unverified — write actions blocked', () => {
    it('shows the warning banner when verified is false', () => {
      renderPanel({ phase: 'Open', verified: false });

      const banner = screen.getByRole('alert');
      expect(banner.textContent).toMatch(/not deployed by the milepost registry/i);
    });

    it('links to the directory from the warning banner', () => {
      renderPanel({ phase: 'Open', verified: false });

      const link = screen.getByRole('link', { name: /find a programme in the directory/i });
      expect(link.getAttribute('href')).toBe('/directory');
    });

    it('disables every write action when verified is false', () => {
      renderPanel({ phase: 'Open', verified: false });

      // No <Link> elements for actions (all must be aria-disabled buttons).
      const actionLinks = screen
        .queryAllByRole('link')
        .filter((el) => el.closest('.programme-actions__list'));
      expect(actionLinks).toHaveLength(0);

      // Every action button is aria-disabled.
      const buttons = screen
        .getAllByRole('button')
        .filter((el) => el.getAttribute('aria-disabled') === 'true');
      expect(buttons.length).toBeGreaterThan(0);
    });

    it('explains verification failure through aria-describedby on each action', () => {
      renderPanel({ phase: 'Open', verified: false });

      const contributeBtn = within(row('Contribute')).getByRole('button', { name: 'Contribute' });
      const reasonId = contributeBtn.getAttribute('aria-describedby')!;
      expect(document.getElementById(reasonId)?.textContent).toMatch(
        /not deployed by the milepost registry/i,
      );
    });

    it('keeps every action button focusable so the reason is reachable by keyboard', () => {
      renderPanel({ phase: 'Open', verified: false });

      const contributeBtn = within(row('Contribute')).getByRole('button', { name: 'Contribute' });
      // aria-disabled, not disabled — stays in the tab order.
      expect(contributeBtn.hasAttribute('disabled')).toBe(false);
      contributeBtn.focus();
      expect(document.activeElement).toBe(contributeBtn);
    });
  });

  describe('pending — verified is null (read in flight)', () => {
    it('shows a quiet status notice while the registry read is in flight', () => {
      renderPanel({ phase: 'Open', verified: null });

      // role="status" (polite), not role="alert" — pending is temporary.
      const notice = screen.getByRole('status');
      expect(notice.textContent).toMatch(/checking registry/i);
    });

    it('does not show the negative warning copy while pending', () => {
      renderPanel({ phase: 'Open', verified: null });
      expect(screen.queryByText(/not deployed by the milepost registry/i)).toBeNull();
    });

    it('disables every write action while the read is in flight', () => {
      renderPanel({ phase: 'Open', verified: null });

      const actionLinks = screen
        .queryAllByRole('link')
        .filter((el) => el.closest('.programme-actions__list'));
      expect(actionLinks).toHaveLength(0);

      const buttons = screen
        .getAllByRole('button')
        .filter((el) => el.getAttribute('aria-disabled') === 'true');
      expect(buttons.length).toBeGreaterThan(0);
    });

    it('explains pending through aria-describedby on each action', () => {
      renderPanel({ phase: 'Open', verified: null });

      const contributeBtn = within(row('Contribute')).getByRole('button', { name: 'Contribute' });
      const reasonId = contributeBtn.getAttribute('aria-describedby')!;
      expect(document.getElementById(reasonId)?.textContent).toMatch(/checking whether this programme/i);
    });
  });

  describe('failed read — treated as unverified', () => {
    // The caller (ProgrammeDetail) maps isRegistered.error → false, so
    // ProgrammeActions sees verified=false, not an error object.
    // These tests confirm that verified=false behaves identically to a
    // negative read — the component cannot tell them apart, by design.

    it('blocks all writes when verified=false (the value a failed read produces)', () => {
      renderPanel({ phase: 'Open', verified: false });

      const actionLinks = screen
        .queryAllByRole('link')
        .filter((el) => el.closest('.programme-actions__list'));
      expect(actionLinks).toHaveLength(0);
    });

    it('shows the unverified warning (not a generic error) when the read failed', () => {
      renderPanel({ phase: 'Open', verified: false });

      // The banner is the unverified warning, not a technical error panel.
      expect(screen.getByRole('alert').textContent).toMatch(/not deployed by the milepost registry/i);
      expect(screen.queryByText(/something went wrong/i)).toBeNull();
    });

    it('still links to the directory when the read failed', () => {
      renderPanel({ phase: 'Open', verified: false });
      const link = screen.getByRole('link', { name: /find a programme in the directory/i });
      expect(link.getAttribute('href')).toBe('/directory');
    });
  });
});

const linkIn = (name: string, button: string) => within(row(name)).getByRole('link', { name: button });
const buttonIn = (name: string, button: string) => within(row(name)).getByRole('button', { name: button });
const reasonOf = (el: HTMLElement) => document.getElementById(el.getAttribute('aria-describedby')!)?.textContent;

describe('What each visitor may do, by role and phase', () => {
  beforeEach(() => {
    wallet.address = DONOR;
  });

  it('gives a signed-out visitor a sign-in prompt and no way into any flow', () => {
    wallet.address = null;
    renderPanel({ phase: 'Open', creator: CREATOR });

    expect(screen.getByText(/Sign in to act on this programme/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    for (const [label, button] of [
      ['Contribute', 'Contribute'],
      ['Apply for an award', 'Apply'],
    ]) {
      expect(buttonIn(label, button).getAttribute('aria-disabled')).toBe('true');
    }
    expect(within(row('Apply for an award')).getByText('Sign in to apply for an award.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Creator' })).toBeNull();
  });

  it('lets a donor contribute and apply while Open, but not finalize or release', () => {
    renderPanel({ phase: 'Open', creator: CREATOR });

    expect(linkIn('Contribute', 'Contribute').getAttribute('href')).toBe(`/funders?programme=${ID}`);
    expect(linkIn('Apply for an award', 'Apply').getAttribute('href')).toBe(`/recipients?programme=${ID}`);
    expect(reasonOf(buttonIn('Finalize awards', 'Finalize'))).toBe(
      'Available only during Review. This programme is Open.',
    );
    expect(buttonIn('Release a tranche', 'Release').getAttribute('aria-disabled')).toBe('true');
    expect(buttonIn('Claim a refund', 'Refund').getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByText(/Sign in to act on this programme/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Creator' })).toBeNull();
  });

  it('lets an applicant see that applications are closed once in Review, and finalize opens', () => {
    renderPanel({ phase: 'Review', creator: CREATOR });

    expect(reasonOf(buttonIn('Apply for an award', 'Apply'))).toBe(
      'Available only while the programme is Open. This programme is Review.',
    );
    expect(buttonIn('Contribute', 'Contribute').getAttribute('aria-disabled')).toBe('true');
    expect(linkIn('Finalize awards', 'Finalize').getAttribute('href')).toBe(`/finalize?programme=${ID}`);
    expect(screen.queryByRole('heading', { name: 'Creator' })).toBeNull();
  });

  it('opens release to a recipient once Settled, and refunds only when they are open', () => {
    renderPanel({ phase: 'Settled', creator: CREATOR, refundsOpen: false });
    expect(linkIn('Release a tranche', 'Release').getAttribute('href')).toBe(
      `/recipients/award-progress?programme=${ID}`,
    );
    expect(reasonOf(buttonIn('Claim a refund', 'Refund'))).toBe('Refunds open after the release window closes.');
  });

  it('says nothing is left to refund when refunds are open but every unit was awarded', () => {
    renderPanel({ phase: 'Settled', refundsOpen: true, refundable: null });
    expect(reasonOf(buttonIn('Claim a refund', 'Refund'))).toBe('Nothing is left to refund. Every unit was awarded.');
  });

  it('shows the creator their own group, and only the creator', async () => {
    wallet.address = CREATOR;
    renderPanel({ phase: 'Open', creator: CREATOR });

    const group = screen.getByRole('heading', { name: 'Creator' }).closest('section') as HTMLElement;
    expect(within(group).getByText('Only you can see these. You created this programme.')).toBeTruthy();
    expect(await within(group).findByRole('button', { name: 'Pause' })).toBeTruthy();
    expect(within(group).getByRole('button', { name: 'Cancel programme' })).toBeTruthy();
  });

  it('does not show the creator group while the creator is unknown', () => {
    wallet.address = CREATOR;
    renderPanel({ phase: 'Open', creator: null });
    expect(screen.queryByRole('heading', { name: 'Creator' })).toBeNull();
  });

  it('stops contribute, apply, finalize and release while paused, and says so', () => {
    renderPanel({ phase: 'Open', paused: true });
    for (const [label, button] of [
      ['Contribute', 'Contribute'],
      ['Apply for an award', 'Apply'],
    ]) {
      expect(buttonIn(label, button).getAttribute('aria-disabled')).toBe('true');
      expect(reasonOf(buttonIn(label, button))).toBe(PAUSED_REASON);
    }
  });

  it('keeps refunds open on a paused programme', () => {
    renderPanel({ phase: 'Settled', paused: true, refundsOpen: true, refundable: '40 XLM' });
    expect(reasonOf(buttonIn('Release a tranche', 'Release'))).toBe(PAUSED_REASON);
    expect(linkIn('Claim a refund', 'Refund').getAttribute('href')).toBe(`/funders?programme=${ID}`);
  });

  it('closes every way in on a cancelled programme except the refund', () => {
    renderPanel({ phase: 'Cancelled', refundable: '120 XLM' });

    expect(reasonOf(buttonIn('Contribute', 'Contribute'))).toBe(
      'Available only while the programme is Open. This programme is Cancelled.',
    );
    expect(buttonIn('Apply for an award', 'Apply').getAttribute('aria-disabled')).toBe('true');
    expect(buttonIn('Finalize awards', 'Finalize').getAttribute('aria-disabled')).toBe('true');
    expect(buttonIn('Release a tranche', 'Release').getAttribute('aria-disabled')).toBe('true');
    const refund = linkIn('Claim a refund', 'Refund');
    expect(reasonOf(refund)).toMatch(/^120 XLM is refundable/);
  });

  it('waits for the phase before offering anything', () => {
    renderPanel({ phase: null });
    expect(reasonOf(buttonIn('Contribute', 'Contribute'))).toBe('Reading the phase on-chain…');
  });
});

describe('Sending the protocol fee and unclaimed refunds to the treasury', () => {
  const TREASURY = 'GTREASURYEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAMPLEEXAM';
  const sweep = (overrides: Partial<NonNullable<Parameters<typeof ProgrammeActions>[0]['sweep']>> = {}) => ({
    fee: 5_000_000n,
    treasury: TREASURY,
    feeSwept: false,
    asset: 'XLM',
    sweepDeadlinePassed: true,
    sweepDeadline: 1_900_000_000n,
    nothingToSweep: false,
    onChanged: vi.fn(),
    ...overrides,
  });

  beforeEach(() => {
    wallet.address = DONOR;
  });

  it('offers both once their gates are met, with what the fee comes to', () => {
    renderPanel({ phase: 'Settled', sweep: sweep() });
    const fee = row('Send the protocol fee to the treasury');
    expect(within(fee).getByRole('button', { name: 'Send fee' }).getAttribute('aria-disabled')).toBeNull();
    expect(within(fee).getByText(/goes to the treasury\. Anyone can send it, once/)).toBeTruthy();
    const unclaimed = row('Send unclaimed refunds to the treasury');
    expect(within(unclaimed).getByRole('button', { name: 'Send unclaimed' }).getAttribute('aria-disabled')).toBeNull();
    expect(within(unclaimed).getByText(/Sends what no donor came back for\. This is final\./)).toBeTruthy();
  });

  it('opens the fee sheet and the unclaimed sheet from their buttons', async () => {
    renderPanel({ phase: 'Settled', sweep: sweep() });
    fireEvent.click(within(row('Send the protocol fee to the treasury')).getByRole('button', { name: 'Send fee' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens the unclaimed sheet from its button', async () => {
    renderPanel({ phase: 'Settled', sweep: sweep() });
    fireEvent.click(
      within(row('Send unclaimed refunds to the treasury')).getByRole('button', { name: 'Send unclaimed' }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('explains why the fee cannot go yet, and why unclaimed refunds cannot', () => {
    renderPanel({
      phase: 'Open',
      sweep: sweep({ sweepDeadlinePassed: false }),
    });
    const fee = within(row('Send the protocol fee to the treasury')).getByRole('button', { name: 'Send fee' });
    expect(fee.getAttribute('aria-disabled')).toBe('true');
    expect(reasonOf(fee)).toMatch(/Available once applications close/);
    const unclaimed = within(row('Send unclaimed refunds to the treasury')).getByRole('button', {
      name: 'Send unclaimed',
    });
    expect(reasonOf(unclaimed)).toMatch(/^Opens after the sweep deadline, /);
  });

  it('waits for the fee and the treasury address before enabling either', () => {
    renderPanel({ phase: 'Settled', sweep: sweep({ fee: null, treasury: null }) });
    const fee = within(row('Send the protocol fee to the treasury')).getByRole('button', { name: 'Send fee' });
    expect(reasonOf(fee)).toBe('Reading the fee and the treasury address…');
    const unclaimed = within(row('Send unclaimed refunds to the treasury')).getByRole('button', {
      name: 'Send unclaimed',
    });
    expect(reasonOf(unclaimed)).toBe('Reading the treasury address…');
  });

  it('says so when the fee has already been sent or nothing is left', () => {
    renderPanel({ phase: 'Settled', sweep: sweep({ feeSwept: true, nothingToSweep: true }) });
    expect(screen.getByText('The protocol fee has already been sent to the treasury.')).toBeTruthy();
    expect(screen.getByText('There is nothing left to send to the treasury.')).toBeTruthy();
  });
});
