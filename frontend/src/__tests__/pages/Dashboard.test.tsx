/**
 * Dashboard page — smoke.
 *
 * Dashboard is one of the few pages with a REAL early return:
 *   `if (summaryLoading || (isAdmin && isMembersLoading)) return <PageLoader />` (:91)
 * so the <h1> genuinely is gated behind loading here, unlike most pages. The loaded
 * sentinel is still a data-derived string rather than the heading, so the assertion
 * stays honest if that early return is ever removed.
 *
 * Handler count: 13 page-specific + 5 base = 18. Note POST /snapshots/net-worth, fired
 * from a mount effect (:77-84) whenever the current month has no snapshot — omitting it
 * trips onUnhandledRequest:'error'. GET /reports/spending-by-category backs the
 * Spend by Category widget, shared with Reports.tsx under the same query key. GET
 * /tax/profile, /tax/80c-tracker, /insurance/80d-summary back the Tax Deductions
 * widget, shared with TaxCentre.tsx/Tracker80DTab.tsx under the same query keys. GET
 * /investments/portfolio-summary, /loans back the Investments & Loans widget, shared
 * with Investments.tsx/Loans.tsx under the same query keys.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, delay } from 'msw';
import { useLocation } from 'react-router-dom';
import DashboardPage, { handleCashflowClick, handleFamilyMemberClick } from '@/pages/Dashboard';
import { renderPage, failOnConsoleError, pickMember } from '../support/renderPage';
import { url } from '../support/handlers';
import { listFYOptions } from '@/lib/financialYear';
import { MONEY, MONEY_FORMATTED, BUDGETS_VS_ACTUALS, MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

const SUMMARY = {
  fyYear: '2025-26',
  netWorth: MONEY,
  netWorthChange: 5000,
  netWorthChangePct: 4.2,
  totalIncome: 900000,
  totalExpense: 400000,
  savingsRate: 55.5,
  totalAssets: 200000,
  totalLiabilities: 75000,
};

// month is a bare abbreviation (no year suffix) and monthIndex is 1-indexed (SQL
// EXTRACT(MONTH...) convention, April=4) — matches backend/src/services/
// dashboardService.ts's getCashflow exactly. A prior version of this fixture used
// monthIndex:3/4 (0-indexed) and "Apr '25" (with a year suffix neither the backend nor
// Dashboard.tsx's handleCashflowClick ever produces) — silently validating the wrong
// shape for every test that rendered this chart.
const CASHFLOW = [
  { month: 'Apr', monthIndex: 4, year: 2025, income: 75000, expense: 40000, net: 35000 },
  { month: 'May', monthIndex: 5, year: 2025, income: 80000, expense: 42000, net: 38000 },
];

const ALERTS = [
  {
    type: 'EMI' as const,
    title: 'Home loan EMI',
    amount: 25000,
    dueDate: '2025-04-05',
    daysUntilDue: 3,
    entityId: 'loan-1',
  },
];

const NET_WORTH_HISTORY = [
  { snapshotDate: '2025-04-15', netWorth: MONEY, totalAssets: 200000, totalLiabilities: 75000 },
];

/** Mirrors backend's getMonthStart(): 1st of `date`'s IST month, 00:00:00 IST,
 *  serialized the same way a real snapshotDate arrives from the API. */
function istMonthStartISO(date: Date): string {
  const istOffset = 5.5 * 60 * 60 * 1000;
  const ist = new Date(date.getTime() + istOffset);
  const istMidnightAsIfUTC = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1, 0, 0, 0);
  return new Date(istMidnightAsIfUTC - istOffset).toISOString();
}

/** An FY-period budget — Dashboard's Budget Health panel filters to period === 'FY'. */
const FY_BUDGETS = [{ ...BUDGETS_VS_ACTUALS[0], period: 'FY' }];

const FAMILY_OVERVIEW = {
  members: [
    { id: 'u-admin', name: 'Asha', colorTag: '#ff0000' },
    { id: 'u-member', name: 'Ravi', colorTag: '#00ff00' },
  ],
  chartData: [{ month: "Apr '25", 'u-admin': 40000, 'u-member': 20000 }],
};

const SPENDING_BY_CATEGORY = [
  { categoryId: 'cat-food', category: { id: 'cat-food', name: 'Food' }, total: 50000 },
  { categoryId: 'cat-rent', category: { id: 'cat-rent', name: 'Rent' }, total: 30000 },
  { categoryId: 'cat-travel', category: { id: 'cat-travel', name: 'Travel' }, total: 10000 },
];

const TAX_PROFILE = { id: 'prof-1', regime: 'OLD' };

const TRACKER_80C = {
  limit: 150000,
  utilized: 90000,
  remaining: 60000,
  pctUtilized: 60,
  breakdown: { elss: 50000, ppf: 40000 },
};

const SUMMARY_80D = {
  selfFamily: { paid: 15000, limit: 25000, deductible: 15000 },
  parents: { paid: 10000, limit: 25000, deductible: 10000 },
  total: 25000,
  policies: [],
};

const PORTFOLIO = {
  totalInvested: 300000,
  totalCurrentValue: 350000,
  absoluteGain: 50000,
  absoluteReturnPct: 16.7,
  byType: {},
};

const LOANS = [
  { id: 'loan-1', outstandingBalance: 120000, outstandingBalanceShare: undefined },
  { id: 'loan-2', outstandingBalance: 200000, outstandingBalanceShare: 80000 },
];

function dashboardHandlers(over: Partial<{
  summary: unknown; cashflow: unknown; alerts: unknown;
  history: unknown; budgets: unknown; family: unknown; spending: unknown;
  taxProfile: unknown; tracker80C: unknown; summary80D: unknown;
  portfolio: unknown; loans: unknown; recent: unknown;
}> = {}) {
  return [
    http.get(url('/dashboard/summary'), () =>
      HttpResponse.json({ data: over.summary ?? SUMMARY })),
    http.get(url('/dashboard/cashflow'), () =>
      HttpResponse.json({ data: over.cashflow ?? CASHFLOW })),
    http.get(url('/dashboard/upcoming-alerts'), () =>
      HttpResponse.json({ data: over.alerts ?? ALERTS })),
    http.get(url('/dashboard/family-overview'), () =>
      HttpResponse.json({ data: over.family ?? FAMILY_OVERVIEW })),
    http.get(url('/snapshots/net-worth'), () =>
      HttpResponse.json({ data: over.history ?? NET_WORTH_HISTORY })),
    // Mount effect writes this when the current month has no snapshot.
    http.post(url('/snapshots/net-worth'), () =>
      HttpResponse.json({ data: NET_WORTH_HISTORY[0] })),
    http.get(url('/budgets/vs-actuals'), () =>
      HttpResponse.json({ data: over.budgets ?? FY_BUDGETS })),
    http.get(url('/reports/spending-by-category'), () =>
      HttpResponse.json({ data: over.spending ?? SPENDING_BY_CATEGORY })),
    http.get(url('/tax/profile'), () =>
      HttpResponse.json({ data: over.taxProfile ?? TAX_PROFILE })),
    http.get(url('/tax/80c-tracker'), () =>
      HttpResponse.json({ data: over.tracker80C ?? TRACKER_80C })),
    http.get(url('/insurance/80d-summary'), () =>
      HttpResponse.json({ data: over.summary80D ?? SUMMARY_80D })),
    http.get(url('/investments/portfolio-summary'), () =>
      HttpResponse.json({ data: over.portfolio ?? PORTFOLIO })),
    http.get(url('/loans'), () =>
      HttpResponse.json({ data: over.loans ?? LOANS })),
    // The Home page's "Recent" card.
    http.get(url('/transactions'), () =>
      HttpResponse.json({ data: over.recent ?? [] })),
  ];
}

/**
 * Wait for the page to reach its FINAL settled state.
 *
 * Dashboard.tsx:91 gates on `summaryLoading || (isAdmin && isMembersLoading)`. isAdmin
 * flips false->true when the session restores, and that flip is what ENABLES the members
 * query — so the page renders loaded, re-enters loading, then loads again. Any
 * `await findBy...` can resolve in the FIRST window and have its node unmounted before a
 * following synchronous getBy runs. The member selector only exists once members have
 * settled, so awaiting it marks the true end of loading.
 */
/** The Home card titled `name`, found by its heading rather than by any style class. */
async function card(name: string | RegExp) {
  return (await screen.findByRole('heading', { level: 2, name })).closest('[data-card]') as HTMLElement;
}

async function settled() {
  // The greeting needs the restored session (so isAdmin is final) AND the page past its
  // `summaryLoading || (isAdmin && isMembersLoading)` loader, so it marks the true end.
  return screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), \S+\.$/ });
}

describe('Dashboard page — smoke', () => {
  it('shows loading, then renders summary data (the loading->loaded transition)', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });

    // Leg 2: PageLoader has role="status" (LoadingSpinner.tsx).
    expect(screen.getByRole('status')).toBeInTheDocument();

    // Leg 3: sentinel is DERIVED from the fixture (savingsRate 55.5), so it cannot be
    // satisfied by static UI chrome.
    expect(await screen.findByText('55.5%')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('greets the signed-in user by first name, under a date and FY line', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Asha\.$/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/· FY \d{4}-\d{2}, month \d+ of 12$/)).toBeInTheDocument();
  });

  it('renders upcoming alerts from the API', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    expect(await screen.findByText('Home loan EMI')).toBeInTheDocument();
    await settled();
    expect(screen.getByText(/Due in 3 days/i)).toBeInTheDocument();
  });

  it('the alerts card\'s "View all" link points to /reminders', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('Home loan EMI');

    const widget = await card('Coming up');
    expect(within(widget).getByRole('link', { name: /View all/i })).toHaveAttribute('href', '/reminders');
  });

  it('shows "Due today" when an alert is due today (daysUntilDue: 0)', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ alerts: [{ ...ALERTS[0], daysUntilDue: 0 }] }),
    });
    expect(await screen.findByText(/Due today/i)).toBeInTheDocument();
  });

  it('shows "Due tomorrow" when an alert is due in exactly 1 day, not "Due in 1 days"', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ alerts: [{ ...ALERTS[0], daysUntilDue: 1 }] }),
    });
    expect(await screen.findByText(/Due tomorrow/i)).toBeInTheDocument();
    expect(screen.queryByText(/Due in 1 days/i)).toBeNull();
  });

  it('renders the FY budget health panel with the exact percentage', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });

    await settled();

    // BUDGETS_VS_ACTUALS[0].pctUsed === 40
    expect(await screen.findByText('(40%)')).toBeInTheDocument();
  });

  it('colors the Budget Health bar and label red once usage reaches 100%', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ budgets: [{ ...BUDGETS_VS_ACTUALS[0], period: 'FY', pctUsed: 100 }] }),
    });
    await settled();

    const widget = await card('Budget Health');
    expect(within(widget).getByText('(100%)')).toHaveClass('text-danger-ink');
    const bar = widget.querySelector('.h-2.rounded-full.transition-all') as HTMLElement;
    expect(bar.style.background).toBe('hsl(var(--danger))');
  });

  it('colors the Budget Health bar and label amber between 75% and 99% usage', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ budgets: [{ ...BUDGETS_VS_ACTUALS[0], period: 'FY', pctUsed: 85 }] }),
    });
    await settled();

    const widget = await card('Budget Health');
    expect(within(widget).getByText('(85%)')).toHaveClass('text-caution-ink');
    const bar = widget.querySelector('.h-2.rounded-full.transition-all') as HTMLElement;
    expect(bar.style.background).toBe('hsl(var(--caution))');
  });

  it('renders the net worth hero without a trend chip when there is no comparable snapshot', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ summary: { ...SUMMARY, netWorthChange: undefined, netWorthChangePct: undefined } }),
    });
    await settled();

    const hero = await card('Family net worth');
    expect(within(hero).getByText('No snapshot from last FY to compare with yet')).toBeInTheDocument();
    expect(within(hero).queryByText(/vs last FY/)).toBeNull();
    expect(within(hero).queryByText(/this financial year/)).toBeNull();
  });

  it('shows a down-trend (red, TrendingDown icon) on the net worth hero when net worth declined this FY', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ summary: { ...SUMMARY, netWorthChange: -5000, netWorthChangePct: -3.5 } }),
    });
    await settled();

    const hero = await card('Family net worth');
    const trendRow = within(hero).getByText(/3\.5% vs last FY/).closest('div') as HTMLElement;
    expect(trendRow).toHaveClass('text-danger-ink');
    expect(trendRow.querySelector('.lucide-trending-down')).not.toBeNull();
    expect(trendRow.querySelector('.lucide-trending-up')).toBeNull();
    expect(within(hero).getByText(/this financial year/)).toHaveTextContent('down ₹5,000 this financial year');
  });

  it('shows an up-trend (green) with the rupee gain when net worth grew', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();

    const hero = await card('Family net worth');
    const chip = within(hero).getByText(/% vs last FY/).closest('div') as HTMLElement;
    expect(chip).toHaveClass('text-success-ink');
    expect(chip.querySelector('.lucide-trending-up')).not.toBeNull();
  });

  it.each([
    [45, 'text-success-ink'],
    [20, 'text-caution-ink'],
    [5, 'text-danger-ink'],
  ])('colors a %s%% savings rate %s in the cash-flow card', async (rate, tone) => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ summary: { ...SUMMARY, savingsRate: rate } }),
    });
    await settled();

    const cash = await card(/^Cash flow/);
    expect(within(cash).getByText(`${rate.toFixed(1)}%`)).toHaveClass(tone);
  });

  it('renders top spend-by-category rows sorted by spend descending', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('55.5%');

    const widget = await card(/^Where FY .* went$/);
    const rowNames = within(widget).getAllByText(/Food|Rent|Travel/).map((el) => el.textContent);
    // SPENDING_BY_CATEGORY: Food 50000 > Rent 30000 > Travel 10000.
    expect(rowNames).toEqual(['Food', 'Rent', 'Travel']);
  });

  it('renders "Uncategorized" for a row with no category', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        spending: [{ categoryId: null, category: null, total: 15000 }],
      }),
    });
    await screen.findByText('55.5%');

    const widget = await card(/^Where FY .* went$/);
    expect(within(widget).getByText('Uncategorized')).toBeInTheDocument();
  });

  it('renders an empty state when there is no spending recorded for the FY', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ spending: [] }) });
    await screen.findByText('55.5%');

    expect(await screen.findByText(/No spending recorded for FY/i)).toBeInTheDocument();
  });

  it('shows a persistent error message on failure — not the misleading empty state', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        // Deliberately a DIFFERENT message than the widget's own fixed copy — a
        // toast DOES appear in this harness for a 500 (via the axios response
        // interceptor in lib/api.ts, not the queryCache-level handler, which only
        // fires for response-less errors and is dormant in tests anyway). Asserting
        // on a matching string could be satisfied by the toast instead of the
        // actual widget state.
        http.get(url('/reports/spending-by-category'), () =>
          HttpResponse.json({ message: 'Spending blew up' }, { status: 500 })),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    expect(await screen.findByTestId('spend-category-error')).toHaveTextContent('Unable to load spending data.');
    expect(screen.queryByText(/No spending recorded for FY/i)).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('spend-category-row')).toHaveLength(0);
  });

  it('shows a loading skeleton while in flight — not the misleading empty state', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/reports/spending-by-category'), async () => {
          await delay(300);
          return HttpResponse.json({ data: SPENDING_BY_CATEGORY });
        }),
        ...dashboardHandlers(),
      ],
    });
    await settled();

    // Positive assertion, not just absences — a regression that rendered nothing at
    // all while pending would otherwise still pass. Scoped to the widget's own card:
    // an unscoped /Loading/ match would also hit the cashflow chart's own skeleton.
    const widget = await card(/^Where FY .* went$/);
    expect(within(widget).getByTestId('spend-category-loading')).toBeInTheDocument();
    expect(screen.queryByText(/No spending recorded for FY/i)).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('spend-category-row')).toHaveLength(0);

    expect(await screen.findAllByTestId('spend-category-row', {}, { timeout: 3000 })).toHaveLength(3);
  });

  it('a failed background refetch (e.g. after a quick-add) replaces the rows with the error message', async () => {
    const user = userEvent.setup();
    // Toggled by the create mutation, not by call count — selecting a member below
    // ALSO changes the query key (viewUserId) and triggers its own refetch, which
    // must still succeed; only the refetch caused by the create's invalidation
    // (i.e. after the toggle flips) should fail.
    let shouldFail = false;
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: [
        http.get(url('/categories'), () => HttpResponse.json({ data: [] })),
        http.get(url('/accounts'), () => HttpResponse.json({ data: [] })),
        http.post(url('/transactions'), () => {
          shouldFail = true;
          return HttpResponse.json({ data: {} });
        }),
        http.get(url('/reports/spending-by-category'), () => {
          if (shouldFail) return HttpResponse.json({ message: 'Spending blew up' }, { status: 500 });
          return HttpResponse.json({ data: SPENDING_BY_CATEGORY });
        }),
        ...dashboardHandlers(),
      ],
    });
    await settled();
    expect(await screen.findAllByTestId('spend-category-row')).toHaveLength(3);

    // Add Expense/Income is hidden while `isViewingFamilyWide` (ADMIN, no selection).
    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Ravi/));
    expect(await screen.findAllByTestId('spend-category-row')).toHaveLength(3);

    await user.click(await screen.findByRole('button', { name: /Add Expense/i }));
    const heading = await screen.findByRole('heading', { level: 2, name: 'Add Transaction' });
    const modal = heading.closest('[role="dialog"]') as HTMLElement;
    await user.type(within(modal).getByPlaceholderText(/swiggy order/i), 'Groceries');
    const amountInput = modal.querySelector('input[name="amount"]') as HTMLInputElement;
    await user.type(amountInput, '250');
    await user.click(within(modal).getByRole('button', { name: 'Add Transaction' }));

    // The create mutation invalidates ['report-spending'], and this deliberate choice
    // (matching Reports.tsx's simpler behavior, not a stale-data-preserving one) means
    // a FAILED refetch replaces the previously-correct rows with the error message,
    // rather than leaving them on screen.
    expect(await screen.findByTestId('spend-category-error')).toBeInTheDocument();
    expect(screen.queryAllByTestId('spend-category-row')).toHaveLength(0);
  });

  it('a MEMBER (not just ADMIN) sees the Spend by Category widget', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers(), user: MEMBER_USER });
    await screen.findByText('55.5%');

    expect(await screen.findByRole('heading', { level: 2, name: /^Where FY .* went$/ })).toBeInTheDocument();
  });

  it('a negative-total category (net refund) renders a 0-width bar, not negative/NaN CSS', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        spending: [
          { categoryId: 'cat-food', category: { id: 'cat-food', name: 'Food' }, total: 20000 },
          { categoryId: 'cat-travel', category: { id: 'cat-travel', name: 'Travel' }, total: -5000 },
        ],
      }),
    });
    await screen.findByText('55.5%');

    const rows = await screen.findAllByTestId('spend-category-row');
    const travelRow = rows.find((row) => within(row).queryByText('Travel')) as HTMLElement;
    const bar = within(travelRow).getByTestId('spend-category-bar');
    expect(bar.style.width).toBe('0%');
  });

  it('renders every bar at 0 width when all top-5 totals are zero or negative (denominator itself is 0)', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        spending: [
          { categoryId: 'cat-food', category: { id: 'cat-food', name: 'Food' }, total: -2000 },
          { categoryId: 'cat-travel', category: { id: 'cat-travel', name: 'Travel' }, total: 0 },
        ],
      }),
    });
    await screen.findByText('55.5%');

    const bars = await screen.findAllByTestId('spend-category-bar');
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      expect(bar.style.width).toBe('0%');
    }
  });

  it('reflects the selected member when an ADMIN switches views', async () => {
    const user = userEvent.setup();
    const seenTargetUserIds: (string | null)[] = [];
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: [
        // Listed before dashboardHandlers()'s own spending-by-category handler —
        // MSW matches the FIRST registered handler for a given request.
        http.get(url('/reports/spending-by-category'), ({ request }) => {
          seenTargetUserIds.push(new URL(request.url).searchParams.get('targetUserId'));
          return HttpResponse.json({ data: SPENDING_BY_CATEGORY });
        }),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Ravi/));

    await waitFor(() => expect(seenTargetUserIds).toContain('u-member'));
  });

  it('renders the 80C and 80D rows with correct amounts and a red bar below 75%', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('55.5%');

    const widget = await card('Tax Deductions');
    // TRACKER_80C: utilized 90000 of limit 150000, pctUtilized 60 (< 75 -> red).
    expect(within(widget).getByText(/80C — FY/i)).toBeInTheDocument();
    // SUMMARY_80D: total 25000 of combined limit 50000 (25000 self + 25000 parents), 50% (< 75 -> red).
    expect(within(widget).getByText('80D')).toBeInTheDocument();
    const bars = widget.querySelectorAll('.bg-danger');
    expect(bars).toHaveLength(2);
  });

  it('colors a bar green once its threshold reaches 100%', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        tracker80C: { ...TRACKER_80C, utilized: 150000, remaining: 0, pctUtilized: 100 },
      }),
    });
    await screen.findByText('55.5%');

    const widget = await card('Tax Deductions');
    expect(widget.querySelectorAll('.bg-success')).toHaveLength(1);
  });

  it('colors a bar yellow at exactly the 75% threshold, not red', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        tracker80C: { ...TRACKER_80C, utilized: 112500, remaining: 37500, pctUtilized: 75 },
      }),
    });
    await screen.findByText('55.5%');

    const widget = await card('Tax Deductions');
    expect(widget.querySelectorAll('.bg-caution')).toHaveLength(1);
    expect(widget.querySelectorAll('.bg-danger')).toHaveLength(1); // 80D row is still 50%, unaffected
  });

  it('a MEMBER (not just ADMIN) sees the Tax Deductions widget', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers(), user: MEMBER_USER });
    await screen.findByText('55.5%');

    expect(await screen.findByRole('heading', { level: 2, name: 'Tax Deductions' })).toBeInTheDocument();
  });

  it('replaces both bars with a New Regime notice, not misleading numbers', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ taxProfile: { ...TAX_PROFILE, regime: 'NEW' } }),
    });
    await screen.findByText('55.5%');

    expect(await screen.findByTestId('tax-widget-new-regime-notice')).toBeInTheDocument();
    const widget = await card('Tax Deductions');
    expect(within(widget).queryByText(/80C — FY/i)).toBeNull();
    expect(within(widget).queryByText('80D')).toBeNull();
  });

  it('shows a distinct "regime unknown" state on a profile fetch error, instead of silently defaulting to Old Regime', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/tax/profile'), () => HttpResponse.json({ message: 'boom' }, { status: 500 })),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    expect(await screen.findByTestId('tax-widget-regime-unknown')).toBeInTheDocument();
    const widget = await card('Tax Deductions');
    // Not the New Regime notice either — a distinct third state.
    expect(within(widget).queryByTestId('tax-widget-new-regime-notice')).toBeNull();
    expect(within(widget).queryByText(/80C — FY/i)).toBeNull();
  });

  it('an independent 80C fetch failure shows "Unable to load 80C data.", distinct from the 80D row and from a profile fetch failure', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/tax/80c-tracker'), () => HttpResponse.json({ message: 'boom' }, { status: 500 })),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    const widget = await card('Tax Deductions');
    expect(await within(widget).findByText('Unable to load 80C data.')).toBeInTheDocument();
    // 80D, unaffected, still renders its real numbers.
    expect(within(widget).getByText('80D')).toBeInTheDocument();
    expect(within(widget).queryByText('Unable to load 80D data.')).toBeNull();
  });

  it('an independent 80D fetch failure shows "Unable to load 80D data.", distinct from the 80C row', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/insurance/80d-summary'), () => HttpResponse.json({ message: 'boom' }, { status: 500 })),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    const widget = await card('Tax Deductions');
    expect(await within(widget).findByText('Unable to load 80D data.')).toBeInTheDocument();
    // 80C, unaffected, still renders its real numbers.
    expect(within(widget).getByText(/80C — FY/i)).toBeInTheDocument();
    expect(within(widget).queryByText('Unable to load 80C data.')).toBeNull();
  });

  it('defaults to the OLD regime (real numbers) when the profile fetched successfully but has no regime set yet — a distinct state from both the error and NEW-regime cases', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ taxProfile: { id: 'prof-1' } }),
    });
    await screen.findByText('55.5%');

    const widget = await card('Tax Deductions');
    expect(within(widget).queryByTestId('tax-widget-regime-unknown')).toBeNull();
    expect(within(widget).queryByTestId('tax-widget-new-regime-notice')).toBeNull();
    expect(within(widget).getByText(/80C — FY/i)).toBeInTheDocument();
    expect(within(widget).getByText('80D')).toBeInTheDocument();
  });

  it('renders a 0-width 80D bar when both combined limits are zero, not NaN CSS (the 80D-specific divide-by-zero guard)', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        summary80D: {
          selfFamily: { paid: 0, limit: 0, deductible: 0 },
          parents: { paid: 0, limit: 0, deductible: 0 },
          total: 0,
          policies: [],
        },
      }),
    });
    await screen.findByText('55.5%');

    const widget = await card('Tax Deductions');
    expect(within(widget).getByText('80D')).toBeInTheDocument();
    const bars = widget.querySelectorAll('.h-2.rounded-full.transition-all');
    // 80C's bar precedes 80D's in DOM order; 80D's bar (the last one) must be 0-width.
    const eightyDBar = bars[bars.length - 1] as HTMLElement;
    expect(eightyDBar.style.width).toBe('0%');
  });

  it('renders 0-width bars for zero usage, not NaN CSS', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        tracker80C: { limit: 150000, utilized: 0, remaining: 150000, pctUtilized: 0, breakdown: {} },
        summary80D: {
          selfFamily: { paid: 0, limit: 25000, deductible: 0 },
          parents: { paid: 0, limit: 25000, deductible: 0 },
          total: 0,
          policies: [],
        },
      }),
    });
    await screen.findByText('55.5%');

    const widget = await card('Tax Deductions');
    const bars = widget.querySelectorAll('.h-2.rounded-full.transition-all');
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      expect((bar as HTMLElement).style.width).toBe('0%');
    }
  });

  it('refetches the 80C/80D/profile queries with the new member when an ADMIN switches views', async () => {
    const user = userEvent.setup();
    const seenTargetUserIds: (string | null)[] = [];
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: [
        http.get(url('/tax/80c-tracker'), ({ request }) => {
          seenTargetUserIds.push(new URL(request.url).searchParams.get('targetUserId'));
          return HttpResponse.json({ data: TRACKER_80C });
        }),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Ravi/));

    await waitFor(() => expect(seenTargetUserIds).toContain('u-member'));
  });

  it('renders Portfolio Value and Loan Outstanding for the default (family-wide ADMIN) view', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('55.5%');

    const widget = await card('Investments & Loans');
    // PORTFOLIO.totalCurrentValue = 350000.
    expect(within(widget).getByText('Portfolio Value')).toBeInTheDocument();
    expect(within(widget).getByText('₹3.50L')).toBeInTheDocument();
    // LOANS: loan-1 has no share (falls back to outstandingBalance 120000), loan-2's
    // share (80000) wins over its outstandingBalance (200000) — total 200000, exactly
    // mirroring Loans.tsx's own outstandingBalanceShare ?? outstandingBalance reduce.
    // A regression that dropped the `??` fallback or summed both fields would produce
    // a different total and fail this exact assertion.
    expect(within(widget).getByText('Loan Outstanding')).toBeInTheDocument();
    expect(within(widget).getByText('₹2.00L')).toBeInTheDocument();
    const links = within(widget).getAllByRole('link', { name: /View all/i });
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/investments', '/loans']);
  });

  it('renders ₹0 Loan Outstanding when there are no loans, not an error', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ loans: [] }) });
    await screen.findByText('55.5%');

    const widget = await card('Investments & Loans');
    expect(within(widget).getByText('Loan Outstanding')).toBeInTheDocument();
    expect(within(widget).getByText('₹0')).toBeInTheDocument();
    // ₹0 is a legitimate state here, not an "unconfigured" empty-state message or error.
    expect(within(widget).queryByText(/no /i)).toBeNull();
    expect(within(widget).queryByText(/unable to load/i)).toBeNull();
  });

  it('renders ₹0 Portfolio Value when the user has never invested', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        portfolio: { totalInvested: 0, totalCurrentValue: 0, absoluteGain: 0, absoluteReturnPct: 0, byType: {} },
      }),
    });
    await screen.findByText('55.5%');

    const widget = await card('Investments & Loans');
    expect(within(widget).getByText('Portfolio Value')).toBeInTheDocument();
    expect(within(widget).getByText('₹0')).toBeInTheDocument();
  });

  it('shows a distinct "Unable to load" state per row on a fetch error, not a false ₹0', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/investments/portfolio-summary'), () => HttpResponse.json({ message: 'boom' }, { status: 500 })),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    const widget = await card('Investments & Loans');
    await waitFor(() => expect(within(widget).getByText('Unable to load')).toBeInTheDocument());
    // The loan row, unaffected by the portfolio error, still renders its real value.
    expect(within(widget).getByText('₹2.00L')).toBeInTheDocument();
  });

  it('shows a distinct "Unable to load" state for the Loan row on a fetch error, not a false ₹0 (mirrors the Portfolio Value case above)', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/loans'), () => HttpResponse.json({ message: 'boom' }, { status: 500 })),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    const widget = await card('Investments & Loans');
    // Scoped to the Loan Outstanding row specifically (not a bare widget-wide query) —
    // both rows can render this exact text, so an unscoped getByText would become
    // ambiguous the moment a test combines both a loans and a portfolio error.
    const loanRow = within(widget).getByText('Loan Outstanding').closest('div.flex') as HTMLElement;
    await waitFor(() => expect(within(loanRow).getByText('Unable to load')).toBeInTheDocument());
    // The portfolio row, unaffected by the loans error, still renders its real value.
    expect(within(widget).getByText('₹3.50L')).toBeInTheDocument();
  });

  it('prompts to set up FY budgets when none have period FY', async () => {
    // The fixture's default period is MONTHLY, which the panel filters out.
    renderPage(<DashboardPage />, {
      route: '/', handlers: dashboardHandlers({ budgets: BUDGETS_VS_ACTUALS }),
    });
    expect(await screen.findByText(/No FY budgets configured/i)).toBeInTheDocument();
  });

  it('an ADMIN gets the member switch and can switch to a member', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardPage />, { memberSwitch: true, route: '/', handlers: dashboardHandlers() });
    await screen.findByText('55.5%');

    // ADMIN defaults to the whole family.
    const sw = await screen.findByRole('button', { name: 'Whose money to show' });
    expect(sw).toHaveTextContent(/Showing\s*Everyone/);
    expect(screen.getByRole('heading', { level: 2, name: 'Family net worth' })).toBeInTheDocument();
    await user.click(sw);
    expect(screen.getByRole('option', { name: 'Everyone' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('option', { name: 'Ravi' }));

    await waitFor(() => expect(sw).toHaveTextContent(/Showing\s*Ravi/));
    await user.click(sw);
    expect(screen.getByRole('option', { name: 'Ravi' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('option', { name: 'Everyone' })).toHaveAttribute('aria-selected', 'false');
    expect(await screen.findByRole('heading', { level: 2, name: 'Net worth' })).toBeInTheDocument();
  });

  it('shows "Could not load members" in the switch when the member-list fetch fails for an ADMIN', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: [
        http.get(url('/users/members'), () => HttpResponse.json({ message: 'boom' }, { status: 500 })),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    // The failure surfaces in the sidebar switch's list, and the page still renders.
    await user.click(await screen.findByRole('button', { name: 'Whose money to show' }));
    expect(await within(screen.getByRole('listbox')).findByText(/Could not load members/i)).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('skips the snapshot write when the current month already has one', async () => {
    let posted = false;
    // A realistic snapshotDate — "1st of this IST month, 00:00 IST" — NOT the old
    // buggy `new Date().toISOString().slice(0,7)-01`, which the SUT itself no
    // longer uses and which happened to make this test pass for the wrong reason
    // (both sides shared the same bug, so they always "matched").
    const thisMonth = istMonthStartISO(new Date());
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.post(url('/snapshots/net-worth'), () => {
          posted = true;
          return HttpResponse.json({ data: NET_WORTH_HISTORY[0] });
        }),
        ...dashboardHandlers({
          history: [{ snapshotDate: thisMonth, netWorth: MONEY, totalAssets: 1, totalLiabilities: 0 }],
        }),
      ],
    });

    await screen.findByText('55.5%');
    // The effect guards on hasCurrentMonthSnapshot (:73-84); no write-on-read.
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(posted).toBe(false);
  });

  it('fires the snapshot write when the most recent snapshot is from a prior month', async () => {
    let posted = false;
    // A month-old snapshot, real IST-month-start shape — proves the fix's positive
    // case (missing current-month snapshot -> write fires), not just the negative
    // case above.
    const lastMonth = istMonthStartISO(new Date(Date.now() - 32 * 24 * 60 * 60 * 1000));
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.post(url('/snapshots/net-worth'), () => {
          posted = true;
          return HttpResponse.json({ data: NET_WORTH_HISTORY[0] });
        }),
        ...dashboardHandlers({
          history: [{ snapshotDate: lastMonth, netWorth: MONEY, totalAssets: 1, totalLiabilities: 0 }],
        }),
      ],
    });

    await screen.findByText('55.5%');
    await waitFor(() => expect(posted).toBe(true));
  });

  it('fires the snapshot write only once across the invalidate-and-refetch cycle', async () => {
    let postCount = 0;
    let getCount = 0;
    const lastMonth = istMonthStartISO(new Date(Date.now() - 32 * 24 * 60 * 60 * 1000));
    const currentMonthSnapshot = { snapshotDate: istMonthStartISO(new Date()), netWorth: MONEY, totalAssets: 1, totalLiabilities: 0 };
    // Stateful GET: starts missing the current month, "gains" it once the POST
    // fires — mirrors the real invalidate->refetch cycle instead of a static fixture.
    let historyState = [{ snapshotDate: lastMonth, netWorth: MONEY, totalAssets: 1, totalLiabilities: 0 }];
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/dashboard/summary'), () => HttpResponse.json({ data: SUMMARY })),
        http.get(url('/dashboard/cashflow'), () => HttpResponse.json({ data: CASHFLOW })),
        http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: ALERTS })),
        http.get(url('/dashboard/family-overview'), () => HttpResponse.json({ data: FAMILY_OVERVIEW })),
        http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data: FY_BUDGETS })),
        http.get(url('/reports/spending-by-category'), () => HttpResponse.json({ data: SPENDING_BY_CATEGORY })),
        http.get(url('/tax/profile'), () => HttpResponse.json({ data: TAX_PROFILE })),
        http.get(url('/tax/80c-tracker'), () => HttpResponse.json({ data: TRACKER_80C })),
        http.get(url('/insurance/80d-summary'), () => HttpResponse.json({ data: SUMMARY_80D })),
        http.get(url('/investments/portfolio-summary'), () => HttpResponse.json({ data: PORTFOLIO })),
        http.get(url('/loans'), () => HttpResponse.json({ data: LOANS })),
        http.get(url('/transactions'), () => HttpResponse.json({ data: [] })),
        http.get(url('/snapshots/net-worth'), () => { getCount += 1; return HttpResponse.json({ data: historyState }); }),
        http.post(url('/snapshots/net-worth'), () => {
          postCount += 1;
          historyState = [...historyState, currentMonthSnapshot];
          return HttpResponse.json({ data: currentMonthSnapshot });
        }),
      ],
    });

    await screen.findByText('55.5%');
    await waitFor(() => expect(postCount).toBe(1));
    // Wait for the ACTUAL refetch this test claims to exercise (the mutation's
    // onSuccess invalidates ['net-worth-history'], triggering a 2nd GET) rather
    // than just the loading spinner, which can clear before that refetch even
    // fires and would let this assertion pass without proving anything.
    await waitFor(() => expect(getCount).toBeGreaterThanOrEqual(2));
    expect(postCount).toBe(1);
  });

  it('surfaces an error toast when the summary request fails', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/dashboard/summary'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
        ...dashboardHandlers(),
      ],
    });

    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });

  it('renders money in Indian format', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('55.5%');
    await settled();
    // The hero sets the figure in whole rupees with Indian grouping, ₹ glyph apart;
    // every headline amount carries the exact paise value as its tooltip.
    const hero = await card('Family net worth');
    expect(within(hero).getByText(MONEY_FORMATTED.replace('₹', '').replace('.00', ''))).toBeInTheDocument();
    expect(hero.querySelector(`[title="${MONEY_FORMATTED}"]`)).not.toBeNull();
  });

  it('hides the Add Expense/Add Income buttons when an ADMIN is viewing the whole family', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('55.5%');
    await settled();

    expect(screen.queryByRole('button', { name: /Add Expense/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add Income/i })).toBeNull();
    // The title row's Add (moved from the old top bar) stays, even family-wide.
    expect(screen.getByRole('link', { name: 'Add transaction' })).toHaveAttribute('href', '/transactions?add=1');
  });

  it('keeps the FY select mounted and focused while the newly chosen FY loads', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        // Every summary after the first waits, so the second FY is still loading.
        http.get(url('/dashboard/summary'), async ({ request }) => {
          const fy = new URL(request.url).searchParams.get('fy');
          if (fy !== listFYOptions(5)[0]) await gate;
          return HttpResponse.json({ data: SUMMARY });
        }),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');
    const select = screen.getByRole('combobox', { name: 'Financial year' });
    select.focus();
    await user.selectOptions(select, listFYOptions(5)[1]);
    // Still the same element, still focused: no full-page loader swapped it out.
    expect(screen.getByRole('combobox', { name: 'Financial year' })).toBe(select);
    expect(select).toHaveFocus();
    // Last FY's figures stay up meanwhile, but dimmed and marked busy, not passed off as
    // the new year's; they clear once the new FY lands.
    const netWorth = screen.getByRole('region', { name: /net worth/i }).parentElement!;
    expect(netWorth).toHaveAttribute('aria-busy', 'true');
    expect(netWorth).toHaveClass('opacity-50');
    release();
    await waitFor(() => expect(netWorth).not.toHaveAttribute('aria-busy'));
    expect(netWorth).not.toHaveClass('opacity-50');
  });

  it('shows the Add Expense/Add Income buttons for a MEMBER', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers(), user: MEMBER_USER });
    await screen.findByText('55.5%');

    expect(await screen.findByRole('button', { name: /Add Expense/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Income/i })).toBeInTheDocument();
  });

  it('shows the buttons for an ADMIN once a specific member is selected, and clicking "Add Income" opens the modal pre-set to Income', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: [
        http.get(url('/categories'), () => HttpResponse.json({ data: [] })),
        http.get(url('/accounts'), () => HttpResponse.json({ data: [] })),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Ravi/));

    const incomeButton = await screen.findByRole('button', { name: /Add Income/i });
    await user.click(incomeButton);

    const heading = await screen.findByRole('heading', { level: 2, name: 'Add Transaction' });
    const modal = heading.closest('[role="dialog"]') as HTMLElement;
    const typeSelect = modal.querySelector('select[name="type"]') as HTMLSelectElement;
    expect(typeSelect.value).toBe('INCOME');
  });

  it('clicking "Add Expense" opens the modal pre-set to Expense (the mirror of the Income case above — catches a swapped onClick)', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: [
        http.get(url('/categories'), () => HttpResponse.json({ data: [] })),
        http.get(url('/accounts'), () => HttpResponse.json({ data: [] })),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Ravi/));

    const expenseButton = await screen.findByRole('button', { name: /Add Expense/i });
    await user.click(expenseButton);

    const heading = await screen.findByRole('heading', { level: 2, name: 'Add Transaction' });
    const modal = heading.closest('[role="dialog"]') as HTMLElement;
    const typeSelect = modal.querySelector('select[name="type"]') as HTMLSelectElement;
    expect(typeSelect.value).toBe('EXPENSE');
  });

  it('submits a quick-add transaction with the SELECTED member as targetUserId, not the admin\'s own id', async () => {
    const user = userEvent.setup();
    let seenTargetUserId: string | null | undefined;
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: [
        http.get(url('/categories'), () => HttpResponse.json({ data: [] })),
        http.get(url('/accounts'), () => HttpResponse.json({ data: [] })),
        http.post(url('/transactions'), ({ request }) => {
          seenTargetUserId = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: {} });
        }),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText('55.5%');

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Ravi/));

    await user.click(await screen.findByRole('button', { name: /Add Expense/i }));
    const heading = await screen.findByRole('heading', { level: 2, name: 'Add Transaction' });
    const modal = heading.closest('[role="dialog"]') as HTMLElement;
    await user.type(within(modal).getByPlaceholderText(/swiggy order/i), 'Groceries');
    const amountInput = modal.querySelector('input[name="amount"]') as HTMLInputElement;
    await user.type(amountInput, '250');
    await user.click(within(modal).getByRole('button', { name: 'Add Transaction' }));

    await waitFor(() => expect(seenTargetUserId).toBe('u-member'));
  });

  // Prior MEMBER coverage only checked button PRESENCE (:664-670) — no test ever clicked
  // through as a MEMBER. This proves Dashboard's own onClick wiring (setQuickAddType) and
  // defaultType selection actually work end-to-end for a MEMBER, which is genuinely new.
  //
  // NOTE on scope: the targetUserId-omitted assertion below is the SAME assertion
  // AddTransactionModal.test.tsx:158-182 already makes in isolation, and a MEMBER's
  // viewUserId is always undefined — so this assertion alone would not catch a regression
  // that deleted `targetUserId={viewUserId}` from Dashboard.tsx (the existing
  // ADMIN-with-selected-member test at :858ish already catches that mutation, since
  // viewUserId is defined there). It's kept for documentation value, not as the test's
  // primary contribution. `showAccountOwner`/`fallbackAccountOwnerName` wiring remains
  // untested anywhere in the repo (accountFormat.ts's owner-name branch has 0 real
  // exercises) — out of scope for this task, logged as tech debt in progress.md.
  it('a MEMBER can click through Dashboard\'s own Add Expense button to open and submit the quick-add modal (not just see it — click-handler and defaultType wiring, not previously exercised for MEMBER)', async () => {
    const user = userEvent.setup();
    let seenParams: URLSearchParams | null = null;
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/categories'), () => HttpResponse.json({ data: [] })),
        http.get(url('/accounts'), () => HttpResponse.json({ data: [] })),
        http.post(url('/transactions'), ({ request }) => {
          seenParams = new URL(request.url).searchParams;
          return HttpResponse.json({ data: {} });
        }),
        ...dashboardHandlers(),
      ],
      user: MEMBER_USER,
    });
    await screen.findByText('55.5%');

    await user.click(await screen.findByRole('button', { name: /Add Expense/i }));
    const heading = await screen.findByRole('heading', { level: 2, name: 'Add Transaction' });
    const modal = heading.closest('[role="dialog"]') as HTMLElement;
    const typeSelect = modal.querySelector('select[name="type"]') as HTMLSelectElement;
    expect(typeSelect.value).toBe('EXPENSE');

    await user.type(within(modal).getByPlaceholderText(/swiggy order/i), 'Groceries');
    const amountInput = modal.querySelector('input[name="amount"]') as HTMLInputElement;
    await user.type(amountInput, '250');
    await user.click(within(modal).getByRole('button', { name: 'Add Transaction' }));

    await waitFor(() => expect(seenParams).not.toBeNull());
    expect(seenParams!.has('targetUserId')).toBe(false);
  });
});

/**
 * handleCashflowClick — unit tests, not a page mount.
 *
 * Recharts renders at 0x0 under jsdom, so a real coordinate click can never produce
 * activePayload, and Dashboard.tsx renders a SECOND, unrelated AreaChart (Net Worth
 * Trend, no onClick) — a module-level recharts mock capturing "the" onClick prop would
 * collide between the two instances. Calling the exported handler directly with a
 * synthetic {activePayload} argument exercises the exact same runtime closure
 * production uses, without either problem.
 */
describe('handleCashflowClick', () => {
  const point = (overrides: Partial<{ month: string; monthIndex: unknown; year: unknown }>) => ({
    activePayload: [{ payload: { month: 'Apr', monthIndex: 4, year: 2025, income: 0, expense: 0, net: 0, ...overrides } }],
  });

  it('navigates to the full-month range for a mid-year month (April)', () => {
    const navigate = vi.fn();
    handleCashflowClick(point({}), navigate);
    expect(navigate).toHaveBeenCalledWith('/transactions?startDate=2025-04-01&endDate=2025-04-30');
  });

  it('navigates correctly for January, the FY-year-rollover month (monthIndex=1)', () => {
    const navigate = vi.fn();
    handleCashflowClick(point({ month: 'Jan', monthIndex: 1, year: 2026 }), navigate);
    expect(navigate).toHaveBeenCalledWith('/transactions?startDate=2026-01-01&endDate=2026-01-31');
  });

  it('resolves the correct end-of-month day for a non-leap February (28 days)', () => {
    const navigate = vi.fn();
    handleCashflowClick(point({ month: 'Feb', monthIndex: 2, year: 2026 }), navigate);
    expect(navigate).toHaveBeenCalledWith('/transactions?startDate=2026-02-01&endDate=2026-02-28');
  });

  it('resolves the correct end-of-month day for a leap February (29 days)', () => {
    const navigate = vi.fn();
    handleCashflowClick(point({ month: 'Feb', monthIndex: 2, year: 2028 }), navigate);
    expect(navigate).toHaveBeenCalledWith('/transactions?startDate=2028-02-01&endDate=2028-02-29');
  });

  it('resolves December correctly (the day-0-of-next-month trick must not roll into January)', () => {
    const navigate = vi.fn();
    handleCashflowClick(point({ month: 'Dec', monthIndex: 12, year: 2025 }), navigate);
    expect(navigate).toHaveBeenCalledWith('/transactions?startDate=2025-12-01&endDate=2025-12-31');
  });

  it('does not navigate when activePayload is absent (click missed every plotted point)', () => {
    const navigate = vi.fn();
    handleCashflowClick({ activePayload: undefined }, navigate);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not navigate when activePayload is an empty array', () => {
    const navigate = vi.fn();
    handleCashflowClick({ activePayload: [] }, navigate);
    expect(navigate).not.toHaveBeenCalled();
  });

  // Recharts types activePayload as `any[]` — a backend field rename or deploy-skew
  // could ship a payload shape this handler doesn't expect. Silently navigating to
  // "?startDate=&endDate=" would be worse than not navigating at all. Split into
  // separate cases (rather than one test with 3 calls) so a regression names the
  // exact malformed-input case that started slipping through, not just "something did".
  it('does not navigate when monthIndex is missing', () => {
    const navigate = vi.fn();
    handleCashflowClick(point({ monthIndex: undefined }), navigate);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not navigate when year is missing', () => {
    const navigate = vi.fn();
    handleCashflowClick(point({ year: undefined }), navigate);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not navigate when monthIndex is a non-numeric string', () => {
    const navigate = vi.fn();
    handleCashflowClick(point({ monthIndex: 'Apr' }), navigate);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('does not navigate when monthIndex or year is literal NaN (typeof NaN === "number", so a naive typeof guard would miss this)', () => {
    const navigate = vi.fn();
    handleCashflowClick(point({ monthIndex: NaN }), navigate);
    handleCashflowClick(point({ year: NaN }), navigate);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('Family Spending widget — render gating', () => {
  it('an ADMIN with multiple family members sees the chart', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('55.5%');
    expect(await screen.findByText(/Family Spending/i)).toBeInTheDocument();
  });

  it('a MEMBER never sees the Family Spending chart, regardless of family size (the click surface this task adds must not become reachable to a MEMBER)', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers(), user: MEMBER_USER });
    await screen.findByText('55.5%');
    expect(screen.queryByText(/Family Spending/i)).toBeNull();
  });
});

describe('handleFamilyMemberClick', () => {
  it('navigates to the Spending Analysis tab pre-scoped to the clicked member', () => {
    const navigate = vi.fn();
    handleFamilyMemberClick('u-member', navigate);
    expect(navigate).toHaveBeenCalledWith('/reports?tab=spending&targetUserId=u-member');
  });

  it('produces a distinct URL per member — no cross-member bleed', () => {
    const navigate = vi.fn();
    handleFamilyMemberClick('u-admin', navigate);
    handleFamilyMemberClick('u-member', navigate);
    expect(navigate).toHaveBeenNthCalledWith(1, '/reports?tab=spending&targetUserId=u-admin');
    expect(navigate).toHaveBeenNthCalledWith(2, '/reports?tab=spending&targetUserId=u-member');
  });
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

describe('Dashboard page — Home cards', () => {
  const today = new Date().toISOString();

  it('lists recent activity grouped by day, signed by direction, with who spent it family-wide', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        recent: [
          { id: 't1', description: 'Swiggy Instamart', amount: '1284', type: 'EXPENSE', date: today,
            category: { name: 'Groceries' }, bankAccount: { bankName: 'HDFC', accountNumberLast4: '4021' }, user: { name: 'Ravi' } },
          { id: 't2', description: 'Salary', amount: '318000', type: 'INCOME', date: today,
            category: null, bankAccount: null, user: { name: 'Asha' } },
          { id: 't3', description: 'To savings', amount: '5000', type: 'TRANSFER', date: '2020-01-03T00:00:00.000Z',
            category: null, bankAccount: null, user: { name: 'Asha' } },
        ],
      }),
    });
    await settled();

    const recent = await card('Recent');
    expect(within(recent).getByText('Today')).toBeInTheDocument();
    expect(within(recent).getByText('Fri, 3 Jan')).toBeInTheDocument();
    const swiggy = within(recent).getByText('Swiggy Instamart').closest('li') as HTMLElement;
    expect(swiggy).toHaveTextContent('Groceries · HDFC ··4021');
    expect(swiggy).toHaveTextContent('Ravi');
    expect(swiggy).toHaveTextContent('−₹1,284');
    const salary = within(recent).getByText('Salary').closest('li') as HTMLElement;
    expect(salary).toHaveTextContent('+₹3.18L');
    expect(salary).toHaveTextContent('—'); // no category, no account
    const transfer = within(recent).getByText('To savings').closest('li') as HTMLElement;
    expect(transfer).toHaveTextContent(/₹5,000$/);
    expect(within(recent).getByRole('link', { name: 'All transactions' })).toHaveAttribute('href', '/transactions');
  });

  it('says so when the FY has no transactions, and when they fail to load', async () => {
    const { unmount } = renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();
    expect(within(await card('Recent')).getByText('No transactions in this financial year yet.')).toBeInTheDocument();
    unmount();

    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [http.get(url('/transactions'), () => HttpResponse.json({ message: 'nope' }, { status: 500 })), ...dashboardHandlers()],
    });
    await settled();
    expect(within(await card('Recent')).getByText('Unable to load recent transactions.')).toBeInTheDocument();
  });

  it('paces the month against every budget, normalised to a month', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        budgets: [
          { ...BUDGETS_VS_ACTUALS[0], id: 'm', period: 'MONTHLY', amount: 60000 },
          { ...BUDGETS_VS_ACTUALS[0], id: 'y', period: 'FY', amount: 120000 },
        ],
      }),
    });
    await settled();

    const month = await card(/ so far$/);
    expect(within(month).getByText(/monthly budget/)).toHaveTextContent('of ₹70,000 monthly budget');
    expect(within(month).getByText('Left to spend')).toBeInTheDocument();
    expect(within(month).getByText(/^Per day, \d+ days?$/)).toBeInTheDocument();
    expect(within(month).getByText('of budget')).toBeInTheDocument();
  });

  it('prompts for a budget when there is none to pace against', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ budgets: [] }) });
    await settled();

    const month = await card(/ so far$/);
    expect(within(month).getByText('spent this month')).toBeInTheDocument();
    expect(within(month).getByRole('link', { name: 'Set a budget' })).toHaveAttribute('href', '/budgets');
  });

  it('opens a month of transactions from the FY strip', async () => {
    const user = userEvent.setup();
    renderPage(<><DashboardPage /><LocationProbe /></>, { route: '/', handlers: dashboardHandlers() });
    await settled();

    const fy = await card('Your financial year');
    expect(within(fy).getByText(/^April \d{4} → March \d{4}/)).toBeInTheDocument();
    // Every month that has started is a button; the current FY always has at least one.
    const [first] = within(fy).getAllByRole('button', { name: /Show transactions$/ });
    await user.click(first);
    expect(screen.getByTestId('location')).toHaveTextContent(/^\/transactions\?startDate=\d{4}-\d{2}-01&endDate=\d{4}-\d{2}-\d{2}$/);
    // The statutory dates are listed, and only dates, never a paid/filed claim.
    expect(within(fy).getByText('Adv. tax Q4')).toBeInTheDocument();
    expect(within(fy).queryByText(/Paid|Filed/)).toBeNull();
  });

  it('shows the investment mix as an allocation bar legend', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        portfolio: { totalInvested: 0, totalCurrentValue: 400, absoluteGain: 0, absoluteReturnPct: 0,
          byType: { MUTUAL_FUND: { invested: 0, current: 300 }, PPF: { invested: 0, current: 100 } } },
      }),
    });
    await settled();

    const legend = within(await card('Family net worth')).getByRole('list', { name: 'Investments by type' });
    expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Mutual funds 75%', 'EPF, PPF & NPS 25%']);
  });
});
