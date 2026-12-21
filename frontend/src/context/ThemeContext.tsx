import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ThemeContext, THEME_STORAGE_KEY, readInitialTheme, readSavedTheme, type Theme } from './themeStore';

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setTheme] = useState<Theme>(readInitialTheme);
  const [chosen, setChosen] = useState(() => readSavedTheme() !== null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    // only a real pick is saved, otherwise the system could never be followed again
    if (!chosen) return;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // The choice still applies for this visit; it just will not survive a reload.
    }
  }, [theme, chosen]);

  useEffect(() => {
    if (chosen) return;
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query?.addEventListener) return;
    const follow = (event: MediaQueryListEvent) => setTheme(event.matches ? 'dark' : 'light');
    query.addEventListener('change', follow);
    return () => query.removeEventListener('change', follow);
  }, [chosen]);

  const toggleTheme = useCallback(() => {
    setChosen(true);
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  }, []);
  const value = useMemo(() => ({ theme, toggleTheme }), [theme, toggleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};
