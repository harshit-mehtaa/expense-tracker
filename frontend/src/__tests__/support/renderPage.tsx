import React from 'react';
import { render, type RenderResult } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useSearchParams } from 'react-router-dom';
import type { InitialEntry } from 'react-router-dom';
import type { RequestHandler } from 'msw';
import { server } from '../mswServer';
import { ToastProvider } from '@/contexts/ToastContext';
import { AuthProvider } from '@/contexts/AuthContext';
import { FYProvider } from '@/contexts/FYContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { ViewMemberProvider } from '@/contexts/ViewMemberContext';
import { HideAmountsProvider } from '@/contexts/HideAmountsContext';
import { MemberSwitch } from '@/components/layout/MemberSwitch';
import { baseHandlers } from './handlers';
import type { TestUser } from './fixtures';

/**
 * Mount a page inside the real provider tree.
 *
 * Deliberately uses the REAL ToastProvider / AuthProvider / FYProvider rather than
 * mocks: AuthContext's context object is not exported, so it cannot be hand-provided
 * without editing production code, and the real provider is what exercises its
 * two-request session restore and its `auth:logout` listener. Substitution happens at
 * the HTTP boundary via MSW instead.
 *
 * Provider ORDER mirrors src/main.tsx (ToastProvider outside AuthProvider). A helper
 * that reorders these is testing a tree that does not exist in production.
 *
 * ONE deliberate deviation: main.tsx wraps everything in <React.StrictMode> and this
 * does not. StrictMode double-invokes render and mount effects, which would break
 * assertions that count requests (e.g. "the snapshot POST fired exactly once"). The
 * cost is real and worth knowing: StrictMode's double render is precisely what surfaces
 * render-phase side effects, the class of bug fixed in ChangePassword.tsx this cycle.
 * Those are guarded by explicit redirect tests instead.
 */
export function renderPage(
  ui: React.ReactElement,
  opts: {
    /** A path, or a location with router state (e.g. a link that navigates with `state`). */
    route?: InitialEntry;
    handlers?: RequestHandler[];
    user?: TestUser;
    gcTime?: number;
    staleTime?: number;
    /** Also mount the sidebar's "Showing" switch, for tests that change whose data a page shows. */
    memberSwitch?: boolean;
  } = {},
): RenderResult & { queryClient: QueryClient } {
  const { route = '/', handlers = [], user, gcTime = 0, staleTime = 0, memberSwitch = false } = opts;

  // Page-specific handlers first so they win over baseHandlers (MSW matches in order).
  server.use(...handlers, ...baseHandlers(user));

  // A FRESH client per render, never the lib/queryClient singleton: that one has
  // staleTime 5min and retry<2, so reusing it would leak cache between tests (a later
  // test renders an earlier test's data without hitting its own handlers — an invisible
  // false green) and would make 500-path tests retry past waitFor's 1s default.
  // gcTime/staleTime are overridable (still 0/0 by default) for the rare test that
  // specifically needs production-like cache retention to reproduce a real bug — a
  // gcTime:0 client discards a query's data the instant it becomes unobserved, which
  // can incidentally mask a bug that only appears when switching between two already-
  // cached identities (e.g. TaxCentre.test.tsx's cross-member dirty-value regression).
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime, staleTime },
      mutations: { retry: false },
    },
  });

  const result = render(
    <ThemeProvider>
      <HideAmountsProvider>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[route]}>
            <ToastProvider>
              <AuthProvider>
                <ViewMemberProvider>
                  <FYProvider>
                    {memberSwitch && <MemberSwitch />}
                    {ui}
                  </FYProvider>
                </ViewMemberProvider>
              </AuthProvider>
            </ToastProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </HideAmountsProvider>
    </ThemeProvider>,
  );

  return Object.assign(result, { queryClient });
}

/**
 * Asserts a URL-backed `?tab=`/`?param=` value actually round-trips through
 * `useSearchParams`, not just component state — used by any page whose tab/filter
 * state is URL-driven (Assets.tsx, Transactions.tsx).
 */
export function SearchParamsProbe() {
  const [params] = useSearchParams();
  return <div data-testid="search-params">{params.toString()}</div>;
}

/**
 * Fail the test if the component logged a console.error.
 *
 * React reports several serious problems this way WITHOUT throwing — hook-order
 * changes, "cannot update a component while rendering another", act() violations,
 * key warnings. Those are exactly the silent runtime failures a smoke test exists to
 * catch, so they must not be allowed to pass quietly.
 */
export function failOnConsoleError() {
  const seen: unknown[][] = [];
  let spy: { mockRestore: () => void };

  beforeEach(() => {
    seen.length = 0;
    spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      seen.push(args);
    });
  });

  afterEach(() => {
    spy.mockRestore();
    if (seen.length > 0) {
      const rendered = seen.map((a) => a.map(String).join(' ')).join('\n---\n');
      throw new Error(`Expected no console.error, got ${seen.length}:\n${rendered}`);
    }
  });
}

/**
 * Choose whose data the app shows, through the sidebar switch (render with
 * `memberSwitch: true`). `name` is a member's full name, or "Everyone".
 */
export async function pickMember(user: { click: (el: Element) => Promise<void> }, name: string) {
  const { screen } = await import('@testing-library/react');
  await user.click(await screen.findByRole('button', { name: 'Whose money to show' }));
  await user.click(await screen.findByRole('option', { name: new RegExp(`^${name}$`) }));
}
