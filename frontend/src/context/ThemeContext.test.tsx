import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from './ThemeContext';
import { THEME_STORAGE_KEY } from './themeStore';
import { useTheme } from './useTheme';

let listeners: Set<(event: { matches: boolean }) => void>;

const systemTurnsDark = () => act(() => listeners.forEach((listener) => listener({ matches: true })));

function Probe() {
  const { theme, toggleTheme } = useTheme();
  return <button onClick={toggleTheme}>{theme}</button>;
}

const renderProbe = () =>
  render(
    <ThemeProvider>
      <Probe />
    </ThemeProvider>,
  );

beforeEach(() => {
  listeners = new Set();
  window.localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) => listeners.delete(listener),
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ThemeProvider and the system setting', () => {
  it('follows a system change when nothing is saved', () => {
    renderProbe();
    systemTurnsDark();
    expect(screen.getByRole('button').textContent).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('never overrides a saved choice', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    renderProbe();
    systemTurnsDark();
    expect(screen.getByRole('button').textContent).toBe('light');
  });

  it('stops following once the reader picks a theme', () => {
    renderProbe();
    fireEvent.click(screen.getByRole('button'));
    expect(listeners.size).toBe(0);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });
});
