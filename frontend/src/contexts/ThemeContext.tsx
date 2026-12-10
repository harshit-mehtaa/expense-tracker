import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

/**
 * One owner for light/dark. Before this, Header and Login each read localStorage and
 * toggled `.dark` on <html> themselves, and could disagree.
 *
 * Storage contract (shared with the pre-paint script in index.html — keep them in step):
 * localStorage 'theme' = 'light' | 'dark' | 'system'; absent means 'system'.
 */
export type ThemePreference = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

interface ThemeContextValue {
  /** What the user picked. */
  preference: ThemePreference;
  /** What is on screen right now ('system' resolved against the OS). */
  resolved: 'light' | 'dark';
  setPreference: (p: ThemePreference) => void;
  /** Flip between light and dark explicitly (header button). */
  toggle: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readPreference(): ThemePreference {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' ? stored : 'system';
}

function systemIsDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readPreference);
  const [osDark, setOsDark] = useState<boolean>(systemIsDark);

  // Follow the OS while the preference is 'system'.
  useEffect(() => {
    if (preference !== 'system') return;
    const mq = window.matchMedia(DARK_QUERY);
    // The OS may have changed while a light/dark choice was pinned and nothing listened.
    setOsDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setOsDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [preference]);

  const resolved: 'light' | 'dark' =
    preference === 'system' ? (osDark ? 'dark' : 'light') : preference;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
  }, [resolved]);

  const setPreference = useCallback((p: ThemePreference) => {
    setPreferenceState(p);
    localStorage.setItem(STORAGE_KEY, p);
  }, []);

  const toggle = useCallback(() => {
    setPreference(resolved === 'dark' ? 'light' : 'dark');
  }, [resolved, setPreference]);

  return (
    <ThemeContext.Provider value={{ preference, resolved, setPreference, toggle }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
