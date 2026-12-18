import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { MoneyRow } from './MoneyRow';
import type { FixtureChainRead } from '../../fixtures/programmes';

const chain: FixtureChainRead = {
  contributed: '100_0000000',
  fee: '0',
  awarded: '60_0000000',
  released: '40_0000000',
  refundable: '0',
} as unknown as FixtureChainRead;

describe('MoneyRow accessible summary', () => {
  it('names the given asset, not a hard-coded one', () => {
    const { container } = render(<MoneyRow chain={chain} asset="XLM" />);
    const label = container.querySelector('[role="img"]')?.getAttribute('aria-label') ?? '';
    expect(label).toContain('XLM');
    expect(label).not.toContain('USDC');
  });

  it('describes amounts with no unit while the asset is unknown', () => {
    const { container } = render(<MoneyRow chain={chain} />);
    const label = container.querySelector('[role="img"]')?.getAttribute('aria-label') ?? '';
    expect(label).not.toContain('USDC');
    expect(label).not.toContain('XLM');
  });
});
