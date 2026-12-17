import { createContext } from 'react';

/** Context object and types, kept apart from the provider so Fast Refresh works. */

export type Theme = 'light' | 'dark';

export interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
}

export const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export const THEME_STORAGE_KEY = 'milepost-theme';

/** The reader's own pick, or null. Storage can throw (private windows, blocked site data). */
export function readSavedTheme(): Theme | null {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Treated as no choice.
  }
  return null;
}

/**
 * The saved choice if there is one, otherwise the system preference. A theme is
 * not worth failing to render over, so any error falls back to the system.
 */
export function readInitialTheme(): Theme {
  const saved = readSavedTheme();
  if (saved) return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
