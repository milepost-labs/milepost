import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ErrorBoundary } from './ErrorBoundary';
import { Layout } from './layout/Layout';
import { expectConsoleError } from '../test/consoleErrors';

vi.mock('./layout/Navbar', async () => {
  const { Link } = await import('react-router-dom');
  return {
    Navbar: () => (
      <nav aria-label="Primary">
        <Link to="/other">Other page</Link>
      </nav>
    ),
  };
});
vi.mock('./layout/OfflineBanner', () => ({ OfflineBanner: () => null }));
vi.mock('../context/useAnnouncer', () => ({ useAnnouncer: () => vi.fn() }));

const page = { broken: true };

function Page() {
  if (page.broken) throw new Error('page exploded');
  return <h1>Working page</h1>;
}

const fallback = () => screen.queryByRole('heading', { name: 'Something went wrong' });

function renderInLayout() {
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<Layout />}>
          <Route index element={<Page />} />
          <Route path="other" element={<h1>Another route</h1>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  page.broken = true;
  expectConsoleError(/page exploded/, 'the page under test throws on purpose');
});

describe('the page boundary inside Layout', () => {
  it('keeps the header when a page throws, and clears the error on navigation', () => {
    renderInLayout();

    expect(fallback()).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeTruthy();

    fireEvent.click(screen.getByRole('link', { name: 'Other page' }));

    expect(screen.getByRole('heading', { name: 'Another route' })).toBeTruthy();
    expect(fallback()).toBeNull();
  });

  it('renders the page again on retry', () => {
    renderInLayout();
    page.broken = false;

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(screen.getByRole('heading', { name: 'Working page' })).toBeTruthy();
  });
});

describe('the outer boundary', () => {
  it('catches what nothing closer did, and offers a retry', () => {
    render(
      <MemoryRouter>
        <ErrorBoundary>
          <Page />
        </ErrorBoundary>
      </MemoryRouter>,
    );

    expect(fallback()).toBeTruthy();
    expect(screen.getByText(/its outcome is unknown/)).toBeTruthy();

    page.broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(screen.getByRole('heading', { name: 'Working page' })).toBeTruthy();
  });
});
