import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { setAmountsHidden } from '@/lib/indianFormat';

/**
 * Hide amounts: the page header's eye ("Hide amounts for screen-sharing"). Masks every money
 * figure on screen as "₹ ••••" while names, percentages and dates still show.
 *
 * The formatters in lib/indianFormat read one module-level switch; this provider is the
 * only thing that sets it, and it sets it *before* React renders (in the state
 * initialiser and in toggle), so no figure is drawn with the stale setting. The page
 * area is keyed on `hidden` in AppShell, so pages redraw: their elements come through
 * <Outlet>, which React would otherwise skip.
 *
 * Remembered per device, not per account: it is about who can see this screen.
 */
export const HIDE_AMOUNTS_KEY = 'hideAmounts';

interface HideAmountsValue {
  hidden: boolean;
  toggle: () => void;
}

const HideAmountsContext = createContext<HideAmountsValue | null>(null);

export function HideAmountsProvider({ children }: { children: React.ReactNode }) {
  const [hidden, setHidden] = useState<boolean>(() => {
    const stored = localStorage.getItem(HIDE_AMOUNTS_KEY) === '1';
    setAmountsHidden(stored);
    return stored;
  });

  // A ref mirror, so toggle does its side effects itself rather than inside a state
  // updater (which React may call twice). The switch still flips before React renders.
  const current = useRef(hidden);
  const toggle = useCallback(() => {
    const next = !current.current;
    current.current = next;
    setAmountsHidden(next);
    if (next) localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    else localStorage.removeItem(HIDE_AMOUNTS_KEY);
    setHidden(next);
  }, []);

  // Another tab of the app pressed the eye: follow it, so a second window being shared
  // does not keep showing amounts. (The storage event fires only in the other tabs.)
  useEffect(() => {
    const follow = (e: StorageEvent) => {
      if (e.key !== HIDE_AMOUNTS_KEY) return;
      const next = e.newValue === '1';
      current.current = next;
      setAmountsHidden(next);
      setHidden(next);
    };
    window.addEventListener('storage', follow);
    return () => window.removeEventListener('storage', follow);
  }, []);

  return <HideAmountsContext.Provider value={{ hidden, toggle }}>{children}</HideAmountsContext.Provider>;
}

const OUTSIDE: HideAmountsValue = { hidden: false, toggle: () => {} };

/** Outside the provider (isolated tests) amounts always show. main.tsx wraps the whole app, sign-in included. */
export function useHideAmounts(): HideAmountsValue {
  return useContext(HideAmountsContext) ?? OUTSIDE;
}
