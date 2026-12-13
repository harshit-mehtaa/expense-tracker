import { useState, useEffect, useMemo } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { PhoneTabBar } from './PhoneTabBar';
import { CommandPalette } from '@/components/shared/CommandPalette';
import { ErrorBoundary } from '@/components/shared/ErrorBoundary';
import { CommandPaletteContext } from '@/contexts/CommandPaletteContext';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { ModalScope } from '@/hooks/useModal';

/**
 * The app frame, as the reskin draws it: a sidebar and the page — no app-wide top bar.
 * Each page draws its own title row (PageHeader) with the theme toggle and its actions;
 * search is the ⌘K palette, bound here and opened from Home's search field. Below the lg
 * breakpoint a bottom tab bar takes over (Home, Money, Quick add, Reminders, More), and
 * More opens the sidebar as a drawer.
 */
export function AppShell() {
  const [showPalette, setShowPalette] = useState(false);
  const [showNav, setShowNav] = useState(false);
  const location = useLocation();
  const { hidden } = useHideAmounts();

  useEffect(() => {
    function handler(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setShowPalette((v) => !v);
      }
    }
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  // Close the mobile drawer on navigation (links also call onNavigate; this covers
  // back/forward and programmatic navigation).
  useEffect(() => { setShowNav(false); }, [location.pathname]);

  const palette = useMemo(() => ({ open: () => setShowPalette(true) }), []);

  return (
    <CommandPaletteContext.Provider value={palette}>
    <div className="flex h-screen overflow-hidden bg-background">
      <div className="hidden lg:flex">
        <Sidebar />
      </div>
      {showNav && (
        <ModalScope onClose={() => setShowNav(false)}>
          <div className="fixed inset-0 z-40 lg:hidden">
            {/* A click target for the mouse; the keyboard closes the drawer with Escape, so the
                backdrop stays out of the Tab order and focus opens on the first link. */}
            <button
              type="button"
              tabIndex={-1}
              aria-label="Close navigation"
              className="absolute inset-0 h-full w-full bg-black/40"
              onClick={() => setShowNav(false)}
            />
            <div role="dialog" aria-modal="true" aria-label="Navigation" className="relative h-full w-[220px] animate-slide-up-fade">
              <Sidebar onNavigate={() => setShowNav(false)} />
            </div>
          </div>
        </ModalScope>
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
          <div className="px-4 pb-28 pt-5 md:px-9 md:pt-7 lg:pb-14">
            {/*
              Wraps only the routed page, so a crash inside one page shows the fallback
              while the sidebar, header and navigation stay usable — rather than React
              unmounting the whole tree and leaving a blank screen.

              Keyed on pathname so navigating away from a crashed page resets the boundary.
              Without the key, once a page throws, every subsequent route renders the
              fallback until a full reload.

              The Outlet is keyed on the hide-amounts switch: the formatters read a module
              switch, and React skips the routed page on a context change, so flipping the
              eye remounts the page to redraw every figure. Queries are cached, so the data
              is instant, but everything the page holds in component state starts over:
              unsaved form text, open dialogs, row selection, and filters not kept in the URL
              (Transactions' search and page, Reminders' filters). The eye is a deliberate
              switch, not something pressed mid-edit, so that trade is accepted; state worth
              keeping across it belongs in the URL.
            */}
            <ErrorBoundary key={location.pathname}>
              <Outlet key={hidden ? 'amounts-hidden' : 'amounts-shown'} />
            </ErrorBoundary>
          </div>
        </main>
      </div>
      <PhoneTabBar onMore={() => setShowNav(true)} />
      <CommandPalette open={showPalette} onClose={() => setShowPalette(false)} />
    </div>
    </CommandPaletteContext.Provider>
  );
}
