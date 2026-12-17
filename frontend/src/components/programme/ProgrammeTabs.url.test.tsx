import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ProgrammeTabs } from './ProgrammeTabs';

vi.mock('../../lib/indexer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/indexer')>()),
  fetchAwards: vi.fn(async () => []),
}));

function LocationProbe() {
  return <output aria-label="current location">{useLocation().search}</output>;
}

async function renderTabs(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ProgrammeTabs programmeId={`C${'A'.repeat(55)}`} />
      <LocationProbe />
    </MemoryRouter>,
  );
  await act(async () => {});
}

const selected = (name: string) => screen.getByRole('tab', { name }).getAttribute('aria-selected');
const search = () => screen.getByLabelText('current location').textContent;

describe('ProgrammeTabs and the URL', () => {
  it('opens the tab named in the URL', async () => {
    await renderTabs('/?tab=awards');
    expect(selected('Awards')).toBe('true');
  });

  it('writes the chosen tab to the URL', async () => {
    await renderTabs('/');
    fireEvent.click(screen.getByRole('tab', { name: 'Terms' }));
    expect(search()).toBe('?tab=terms');
    expect(selected('Terms')).toBe('true');
  });

  it('falls back to the default tab for an unknown value', async () => {
    await renderTabs('/?tab=nope');
    expect(selected('Awards')).toBe('true');
  });
});
