import { useState, useEffect, useMemo } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { PhoneTabBar } from './PhoneTabBar';
import { TopUtilityBar } from './TopUtilityBar';
import { CommandPalette } from '@/components/shared/CommandPalette';
import { ErrorBoundary } from '@/components/shared/ErrorBoundary';
import { CommandPaletteContext } from '@/contexts/CommandPaletteContext';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { ModalScope } from '@/hooks/useModal';
import { cn } from '@/lib/utils';

/** The sidebar rail's width + left/right breathing room on desktop. */
const SIDEBAR = 'lg:pl-[284px]';

/**
 * The app frame, as the Kosh mock draws it: a fixed sidebar and a content column that
 * scrolls with the document. Each page draws its own sticky header (PageHeader) with its
 * title, summary, controls and action. Search is the ⌘K palette, bound here. Below the
 * lg breakpoint a bottom tab bar takes over (Home, Money, Quick add, Reminders, More), and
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
  // back/forward and programmatic navigation), and start the new page at its top: the
  // document is the scroller now, so it would otherwise keep the last page's position.
  useEffect(() => {
    setShowNav(false);
    window.scrollTo(0, 0);
  }, [location.pathname]);

  const palette = useMemo(() => ({ open: () => setShowPalette(true) }), []);

  return (
    <CommandPaletteContext.Provider value={palette}>
    <div className="min-h-screen bg-transparent">
      <a
        href="#main"
        onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-lg focus:bg-card focus:px-3 focus:py-2 focus:text-[14px] focus:font-semibold focus:shadow-pop"
      >
        Skip to content
      </a>
      <div className="fixed inset-y-4 left-4 z-40 hidden lg:flex print:hidden">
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
              className="absolute inset-0 h-full w-full animate-fade bg-overlay/35 backdrop-blur-[5px]"
              onClick={() => setShowNav(false)}
            />
            <div role="dialog" aria-modal="true" aria-label="Navigation" className="relative h-full w-fit animate-slide-up-fade">
              <Sidebar onNavigate={() => setShowNav(false)} onClose={() => setShowNav(false)} />
            </div>
          </div>
        </ModalScope>
      )}
      {/* overflow-x: clip, not hidden: it stops the header's full-width backdrop from
          scrolling the page sideways without making a scroll container, which would
          break the header's position: sticky. */}
      <div className={cn('min-w-0 [overflow-x:clip] print:pl-0', SIDEBAR)}>
        <main
          id="main"
          tabIndex={-1}
          // Bottom room for the phone tab bar (72px + its floating Quick add + the safe area).
          className="mx-auto min-w-0 max-w-[1360px] px-4 pb-[calc(96px+env(safe-area-inset-bottom,0px))] outline-none sm:px-6 lg:px-8 lg:pb-14"
        >
          <TopUtilityBar />
          <div key={location.pathname} className="sig-arrive">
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
            <ErrorBoundary
              key={location.pathname}
              resetKey={`${location.pathname}:${new URLSearchParams(location.search).get('tab') ?? ''}`}
              pageHeader
            >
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
