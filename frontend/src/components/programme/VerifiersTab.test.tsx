import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { VerifiersTab } from './VerifiersTab';
import { FIXTURE_VERIFIERS } from '../../fixtures/programmeFixtures';
import type { AddressLabel } from '../../lib/metadata';

const VERIFIER = `GVER${'A'.repeat(52)}`;
const REVIEWER = `GREV${'B'.repeat(52)}`;
const PAYEE = `GPAY${'C'.repeat(52)}`;
const PROGRAMME = 'CPROGRAMME';

const mocks = vi.hoisted(() => {
  const programme = {
    is_verifier: vi.fn(),
    is_reviewer: vi.fn(),
    is_payee: vi.fn(),
  };
  return { programme, soroban: { programmeAt: () => programme } as { programmeAt: () => typeof programme } | null };
});

vi.mock('../../context/useSoroban', () => ({
  useSoroban: () => mocks.soroban,
  useOptionalSoroban: () => mocks.soroban,
}));

const answer = (value: boolean) => vi.fn(async () => ({ result: value }));

const labels: AddressLabel[] = [
  { address: VERIFIER, role: 'verifier', label: 'Riverside extension office' },
  { address: REVIEWER, role: 'reviewer', label: 'Panel chair' },
  { address: PAYEE, role: 'payee', label: 'Rosa Farms' },
];

describe('VerifiersTab — named by the creator', () => {
  beforeEach(() => {
    mocks.soroban = { programmeAt: () => mocks.programme };
    mocks.programme.is_verifier = answer(true);
    mocks.programme.is_reviewer = answer(true);
    mocks.programme.is_payee = answer(true);
  });

  it('shows a named verifier whose role is confirmed now', async () => {
    render(<VerifiersTab programmeId={PROGRAMME} labels={[labels[0]]} />);

    expect(screen.getByRole('heading', { name: 'Named by the creator' })).toBeTruthy();
    const row = screen.getByText('Riverside extension office').closest('li') as HTMLElement;
    expect(within(row).getByText('Checking…')).toBeTruthy();
    expect(await within(row).findByText('Holds the role now')).toBeTruthy();
    expect(within(row).getByText('Verifier')).toBeTruthy();
    expect(mocks.programme.is_verifier).toHaveBeenCalledWith({ addr: VERIFIER });
  });

  it('says so when a named address is no longer a verifier', async () => {
    mocks.programme.is_verifier = answer(false);
    render(<VerifiersTab programmeId={PROGRAMME} labels={[labels[0]]} />);

    const row = screen.getByText('Riverside extension office').closest('li') as HTMLElement;
    expect(await within(row).findByText('No longer holds it')).toBeTruthy();
    expect(within(row).queryByText('Holds the role now')).toBeNull();
  });

  it('says it could not check when the read fails', async () => {
    mocks.programme.is_verifier = vi.fn(async () => {
      throw new Error('rpc down');
    });
    render(<VerifiersTab programmeId={PROGRAMME} labels={[labels[0]]} />);
    expect(await screen.findByText('Couldn’t check')).toBeTruthy();
  });

  it('checks each role through its own call: reviewer, verifier and payee rows', async () => {
    mocks.programme.is_reviewer = answer(false);
    render(<VerifiersTab programmeId={PROGRAMME} labels={labels} />);

    const reviewerRow = screen.getByText('Panel chair').closest('li') as HTMLElement;
    const payeeRow = screen.getByText('Rosa Farms').closest('li') as HTMLElement;
    expect(await within(reviewerRow).findByText('No longer holds it')).toBeTruthy();
    expect(within(reviewerRow).getByText('Reviewer')).toBeTruthy();
    expect(await within(payeeRow).findByText('Holds the role now')).toBeTruthy();
    expect(within(payeeRow).getByText('Payee')).toBeTruthy();
    expect(mocks.programme.is_reviewer).toHaveBeenCalledWith({ addr: REVIEWER });
    expect(mocks.programme.is_payee).toHaveBeenCalledWith({ payee: PAYEE });
  });

  it('shows no names when the programme has no description', () => {
    render(<VerifiersTab programmeId={PROGRAMME} labels={undefined} />);
    expect(screen.queryByRole('heading', { name: 'Named by the creator' })).toBeNull();
    expect(screen.queryByText('Riverside extension office')).toBeNull();
    expect(mocks.programme.is_verifier).not.toHaveBeenCalled();
  });

  it('shows no names when the description fails its hash (the parent passes none)', () => {
    // ProgrammeDetail passes labels only for a description that checks out.
    render(<VerifiersTab programmeId={PROGRAMME} labels={undefined} />);
    expect(screen.queryByText(/Named by the creator/)).toBeNull();
    expect(screen.getByText(/Verifiers are trusted signers/)).toBeTruthy();
  });

  it('shows no names section for an empty list', () => {
    render(<VerifiersTab programmeId={PROGRAMME} labels={[]} />);
    expect(screen.queryByRole('heading', { name: 'Named by the creator' })).toBeNull();
  });
});

describe('VerifiersTab — check an address', () => {
  beforeEach(() => {
    mocks.soroban = { programmeAt: () => mocks.programme };
    mocks.programme.is_verifier = answer(true);
    mocks.programme.is_reviewer = answer(false);
    mocks.programme.is_payee = answer(false);
  });

  it('keeps Check disabled until an address is typed, then lists the reviewer, verifier and payee answers', async () => {
    render(<VerifiersTab programmeId={PROGRAMME} />);
    const check = screen.getByRole('button', { name: 'Check' }) as HTMLButtonElement;
    expect(check.disabled).toBe(true);

    fireEvent.change(screen.getByRole('textbox', { name: /Check an address/ }), { target: { value: `  ${VERIFIER}  ` } });
    expect(check.disabled).toBe(false);
    fireEvent.click(check);

    expect(await screen.findByText('Verifier: Yes')).toBeTruthy();
    expect(screen.getByText('Reviewer: No')).toBeTruthy();
    expect(screen.getByText('Payee: No')).toBeTruthy();
    expect(mocks.programme.is_reviewer).toHaveBeenCalledWith({ addr: VERIFIER });
  });
});

describe('VerifiersTab — sample programme', () => {
  it('lists the example verifiers with their schema and hides the address check', () => {
    mocks.soroban = null;
    render(<VerifiersTab verifiers={FIXTURE_VERIFIERS} isSample programmeId={PROGRAMME} labels={labels} />);

    expect(screen.queryByRole('group', { name: 'Check an address' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Named by the creator' })).toBeNull();
    expect(screen.getByText('Programme verifier A')).toBeTruthy();
    expect(screen.getByText(FIXTURE_VERIFIERS[1].address)).toBeTruthy();
    expect(screen.getAllByText('Schema · condition-met/v1')).toHaveLength(2);
    expect(screen.getByText(/Reviewers decide the award amount/)).toBeTruthy();
  });

  it('shows the default sample roster when none is passed', () => {
    mocks.soroban = null;
    render(<VerifiersTab isSample />);
    expect(screen.getAllByText(/Schema ·/).length).toBeGreaterThan(0);
  });
});
