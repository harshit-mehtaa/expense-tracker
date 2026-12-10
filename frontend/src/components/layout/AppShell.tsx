import { useState, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { CommandPalette } from '@/components/shared/CommandPalette';
import { ErrorBoundary } from '@/components/shared/ErrorBoundary';

export function AppShell() {
  const [showPalette, setShowPalette] = useState(false);
  const [showNav, setShowNav] = useState(false);
  const location = useLocation();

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

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <div className="hidden lg:flex">
        <Sidebar />
      </div>
      {showNav && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            className="absolute inset-0 h-full w-full bg-black/40"
            onClick={() => setShowNav(false)}
          />
          <div className="relative h-full w-64 animate-slide-up-fade">
            <Sidebar onNavigate={() => setShowNav(false)} />
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <main className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
          <Header onOpenSearch={() => setShowPalette(true)} onOpenMenu={() => setShowNav(true)} />
          <div className="px-4 pb-14 pt-2 md:px-9">
            {/*
              Wraps only the routed page, so a crash inside one page shows the fallback
              while the sidebar, header and navigation stay usable — rather than React
              unmounting the whole tree and leaving a blank screen.

              Keyed on pathname so navigating away from a crashed page resets the boundary.
              Without the key, once a page throws, every subsequent route renders the
              fallback until a full reload.
            */}
            <ErrorBoundary key={location.pathname}>
              <Outlet />
            </ErrorBoundary>
          </div>
        </main>
      </div>
      <CommandPalette open={showPalette} onClose={() => setShowPalette(false)} />
    </div>
  );
}
