/**
 * Dashboard page — smoke.
 *
 * Dashboard is one of the few pages with a REAL early return:
 *   `if (summaryLoading || (isAdmin && isMembersLoading)) return <HomeLoading />`
 * so the <h1> genuinely is gated behind loading here, unlike most pages. The loaded
 * sentinel is still a data-derived string rather than the heading, so the assertion
 * stays honest if that early return is ever removed.
 *
 * Note POST /snapshots/net-worth, fired from a mount effect whenever the current month
 * has no snapshot — omitting it trips onUnhandledRequest:'error'. GET
 * /reports/net-worth-statement backs the net-worth card's asset-class bar and the card
 * debt; GET /loans its "What you owe" lines; GET /dashboard/net-worth-trend its deltas
 * and line. GET /reports/spending-by-category stays for the MEMBER's Home.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useLocation } from 'react-router-dom';
import DashboardPage, { handleCashflowClick } from '@/pages/Dashboard';
import { renderPage, failOnConsoleError, pickMember } from '../support/renderPage';
import { url } from '../support/handlers';
import { getCurrentFY, listFYOptions } from '@/lib/financialYear';
import { formatLongDate, istDayKey } from '@/lib/homeMetrics';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';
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
/** Kept as a share of what came in: (9L - 4L) / 9L, to one decimal. Derived, so it
 *  cannot be met by static chrome: the loaded sentinel. */
const KEPT_PCT = '55.6%';

// month is a bare abbreviation (no year suffix) and monthIndex is 1-indexed (SQL
// EXTRACT(MONTH...) convention, April=4) — matches backend/src/services/
// dashboardService.ts's getCashflow exactly.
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

// Today's IST month, which the budget card and "Spent by" are about.
const IST_NOW = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
const CUR_YEAR = IST_NOW.getUTCFullYear();
const CUR_MONTH = IST_NOW.getUTCMonth() + 1;
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PREV_MONTH = CUR_MONTH === 1 ? 12 : CUR_MONTH - 1;
const PREV_PARAM = `${CUR_MONTH === 1 ? CUR_YEAR - 1 : CUR_YEAR}-${String(PREV_MONTH).padStart(2, '0')}`;

/** An FY-period budget: normalised to a month, it still gives Home a monthly budget. */
const FY_BUDGETS = [{ ...BUDGETS_VS_ACTUALS[0], period: 'FY' }];
const MONTHLY = (over: Record<string, unknown> = {}) => ({ ...BUDGETS_VS_ACTUALS[0], amount: 60000, ...over });

const SPENDING_BY_CATEGORY = [
  { categoryId: 'cat-food', category: { id: 'cat-food', name: 'Food' }, total: 50000 },
  { categoryId: 'cat-rent', category: { id: 'cat-rent', name: 'Rent' }, total: 30000 },
  { categoryId: 'cat-travel', category: { id: 'cat-travel', name: 'Travel' }, total: 10000 },
];

const STATEMENT = {
  assets: {
    bankBalances: 50000, fixedDeposits: 20000, recurringDeposits: 0, investments: 300000,
    gold: 80000, realEstate: 530000, otherAssets: 20000,
  },
  totalAssets: 1000000,
  totalLiabilities: 75000,
  netWorth: 925000,
};

const NO_TREND = { fy: '2026-27', points: [], today: MONEY, sinceMonthStart: null, sinceFyStart: null };

const HOME_LOAN = {
  id: 'loan-1', loanType: 'HOME', lenderName: 'HDFC', interestRate: '8.5', outstandingBalance: '1910000',
  principalAmount: '2500000', emiAmount: '25000', closedAt: null,
};

const regime = (tax: number) => ({ taxableIncome: 0, tax, taxAfterPaid: tax, refund: 0 });
const NO_SALARY = {
  fy: '2026-27', grossSalary: 0, deductions: {}, oldRegime: regime(0), newRegime: regime(0),
  taxPaid: 0, electedRegime: 'NEW', recommendedRegime: 'NEW', savings: 0,
};

function dashboardHandlers(over: Partial<{
  summary: unknown; cashflow: unknown; alerts: unknown;
  history: unknown; budgets: unknown; spending: unknown; statement: unknown; recent: unknown;
  trend: unknown; loans: unknown;
  /** Tax summary for the signed-in user; everyone else has no salary. */
  taxSummary: unknown; taxProfile: unknown; policies: unknown;
}> = {}) {
  return [
    // The FY card's advance tax (the Tax Centre's own queries) and yearly renewals.
    http.get(url('/tax/summary'), ({ request }) =>
      HttpResponse.json({ data: new URL(request.url).searchParams.get('targetUserId') ? NO_SALARY : over.taxSummary ?? NO_SALARY })),
    http.get(url('/tax/profile'), ({ request }) =>
      HttpResponse.json({ data: new URL(request.url).searchParams.get('targetUserId') ? null : over.taxProfile ?? null })),
    http.get(url('/tax/itr2-summary'), () => HttpResponse.json({ data: null })),
    http.get(url('/tax/advance-tax-calendar'), () => HttpResponse.json({ data: [] })),
    http.get(url('/insurance'), () => HttpResponse.json({ data: over.policies ?? [] })),
    http.get(url('/dashboard/summary'), () =>
      HttpResponse.json({ data: over.summary ?? SUMMARY })),
    http.get(url('/dashboard/cashflow'), () =>
      HttpResponse.json({ data: over.cashflow ?? CASHFLOW })),
    http.get(url('/dashboard/upcoming-alerts'), () =>
      HttpResponse.json({ data: over.alerts ?? ALERTS })),
    http.get(url('/dashboard/net-worth-trend'), () =>
      HttpResponse.json({ data: over.trend ?? NO_TREND })),
    http.get(url('/loans'), () =>
      HttpResponse.json({ data: over.loans ?? [] })),
    http.get(url('/snapshots/net-worth'), () =>
      HttpResponse.json({ data: over.history ?? NET_WORTH_HISTORY })),
    // Mount effect writes this when the current month has no snapshot.
    http.post(url('/snapshots/net-worth'), () =>
      HttpResponse.json({ data: NET_WORTH_HISTORY[0] })),
    http.get(url('/budgets/vs-actuals'), () =>
      HttpResponse.json({ data: over.budgets ?? FY_BUDGETS })),
    http.get(url('/reports/spending-by-category'), () =>
      HttpResponse.json({ data: over.spending ?? SPENDING_BY_CATEGORY })),
    http.get(url('/reports/net-worth-statement'), () =>
      HttpResponse.json({ data: over.statement ?? STATEMENT })),
    // The Home page's "Recent transactions" card.
    http.get(url('/transactions'), () =>
      HttpResponse.json({ data: over.recent ?? [] })),
  ];
}

/** The Home card titled `name`, found by its heading rather than by any style class. */
async function card(name: string | RegExp) {
  return (await screen.findByRole('heading', { level: 2, name })).closest('[data-card]') as HTMLElement;
}

/**
 * Wait for the page to reach its FINAL settled state: isAdmin flips false->true when the
 * session restores, which enables the members query, so the page renders loaded,
 * re-enters loading, then loads again. "Home" also heads the loading view
 * (HomeLoading), so the true end is the heading with the page's loader gone.
 */
async function settled() {
  const heading = await screen.findByRole('heading', { level: 1, name: 'Home' });
  await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading...' })).toBeNull());
  return heading;
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

describe('Dashboard page — smoke', () => {
  it('shows loading, then renders summary data (the loading->loaded transition)', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });

    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(await screen.findByText(KEPT_PCT)).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('is titled Home under today, with the year select and no search', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    const heading = await settled();
    const header = heading.closest('[data-page-header]') as HTMLElement;
    expect(header).toHaveTextContent(formatLongDate(new Date()));
    expect(within(header).queryByRole('searchbox')).toBeNull();
    expect(within(header).queryByRole('textbox')).toBeNull();
  });

  it('reflects the selected member when an ADMIN switches views', async () => {
    const user = userEvent.setup();
    const seenTargetUserIds: (string | null)[] = [];
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: [
        // Listed before dashboardHandlers()'s own handler: MSW matches the FIRST one.
        http.get(url('/dashboard/net-worth-trend'), ({ request }) => {
          seenTargetUserIds.push(new URL(request.url).searchParams.get('targetUserId'));
          return HttpResponse.json({ data: NO_TREND });
        }),
        ...dashboardHandlers(),
      ],
    });
    await screen.findByText(KEPT_PCT);

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/));
    await waitFor(() => expect(seenTargetUserIds).toContain('u-member'));
  });

  it('an ADMIN gets the member switch and can switch to a member', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardPage />, { memberSwitch: true, route: '/', handlers: dashboardHandlers() });
    await screen.findByText(KEPT_PCT);

    // ADMIN defaults to the whole family.
    const sw = await screen.findByRole('button', { name: 'Whose money to show' });
    expect(sw).toHaveTextContent(/Showing:\s*Everyone/);
    expect(screen.getByRole('heading', { level: 2, name: 'Family net worth' })).toBeInTheDocument();
    await user.click(sw);
    expect(screen.getByRole('option', { name: 'Everyone' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('option', { name: 'Ravi' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/));
    await user.click(screen.getByRole('button', { name: 'Whose money to show' }));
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
    await screen.findByText(KEPT_PCT);

    // The failure surfaces in the sidebar switch's list, and the page still renders.
    await user.click(await screen.findByRole('button', { name: 'Whose money to show' }));
    expect(await within(screen.getByRole('listbox')).findByText(/Could not load members/i)).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });

  it('skips the snapshot write when the current month already has one', async () => {
    let posted = false;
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

    await screen.findByText(KEPT_PCT);
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(posted).toBe(false);
  });

  it('fires the snapshot write when the most recent snapshot is from a prior month', async () => {
    let posted = false;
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

    await screen.findByText(KEPT_PCT);
    await waitFor(() => expect(posted).toBe(true));
  });

  it('fires the snapshot write only once across the invalidate-and-refetch cycle', async () => {
    let postCount = 0;
    let getCount = 0;
    const lastMonth = istMonthStartISO(new Date(Date.now() - 32 * 24 * 60 * 60 * 1000));
    const currentMonthSnapshot = { snapshotDate: istMonthStartISO(new Date()), netWorth: MONEY, totalAssets: 1, totalLiabilities: 0 };
    // Stateful GET: starts missing the current month, "gains" it once the POST fires.
    let historyState = [{ snapshotDate: lastMonth, netWorth: MONEY, totalAssets: 1, totalLiabilities: 0 }];
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/snapshots/net-worth'), () => { getCount += 1; return HttpResponse.json({ data: historyState }); }),
        http.post(url('/snapshots/net-worth'), () => {
          postCount += 1;
          historyState = [...historyState, currentMonthSnapshot];
          return HttpResponse.json({ data: currentMonthSnapshot });
        }),
        ...dashboardHandlers(),
      ],
    });

    await screen.findByText(KEPT_PCT);
    await waitFor(() => expect(postCount).toBe(1));
    // Wait for the ACTUAL refetch (the mutation's onSuccess invalidates the history).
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

  it('with amounts hidden, says so and masks every figure while percentages still show', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ loans: [HOME_LOAN], budgets: [MONTHLY()] }),
    });
    await screen.findByText(KEPT_PCT);
    await settled();
    const note = screen.getByRole('status', { name: /^Amounts are hidden/ });
    expect(note).toHaveTextContent('Percentages and labels remain visible');
    const hero = await card('Family net worth');
    expect(within(hero).getAllByText(/••••/).length).toBeGreaterThan(0);
    await within(hero).findByText('Home loan');
    // No digit of the real figures survives anywhere on the page, nor in a tooltip.
    const digits = MONEY_FORMATTED.replace('₹', '').replace('.00', ''); // 1,25,000
    expect(document.body.textContent).not.toContain(digits);
    expect(document.body.textContent).not.toContain('19,10,000');
    expect(document.body.innerHTML).not.toContain(MONEY_FORMATTED);
  });

  it('shows no hidden-amounts note while amounts show', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText(KEPT_PCT);
    expect(screen.queryByRole('status', { name: /^Amounts are hidden/ })).not.toBeInTheDocument();
  });

  it('renders money in Indian format, whole rupees with the paise in the tooltip', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();
    const hero = await card('Family net worth');
    expect(within(hero).getByText(MONEY_FORMATTED.replace('.00', ''))).toHaveAttribute('title', MONEY_FORMATTED);
  });

  it('offers a single Add in the title row, not separate Add Expense/Add Income buttons', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers(), user: MEMBER_USER });
    await settled();

    expect(screen.queryByRole('button', { name: /Add Expense/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add Income/i })).toBeNull();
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
    await screen.findByText(KEPT_PCT);
    const select = screen.getByRole('combobox', { name: 'Financial year' });
    select.focus();
    await user.selectOptions(select, listFYOptions(5)[1]);
    // Still the same element, still focused: no full-page loader swapped it out.
    expect(screen.getByRole('combobox', { name: 'Financial year' })).toBe(select);
    expect(select).toHaveFocus();
    // Last FY's figures stay up meanwhile, but dimmed and marked busy.
    const netWorth = screen.getByRole('region', { name: /net worth/i }).parentElement!;
    expect(netWorth).toHaveAttribute('aria-busy', 'true');
    expect(netWorth).toHaveClass('opacity-50');
    release();
    await waitFor(() => expect(netWorth).not.toHaveAttribute('aria-busy'));
    expect(netWorth).not.toHaveClass('opacity-50');
  });
});

describe('Dashboard page — net worth card', () => {
  const trend = (over: Record<string, unknown>) => ({ ...NO_TREND, ...over });

  it('says there is nothing to compare with yet when no earlier month is on record', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();
    const hero = await card('Family net worth');
    expect(within(hero).getByText('No prior month data yet.')).toBeInTheDocument();
    expect(within(hero).queryByText(/^since /)).toBeNull();
  });

  it('shows a fall since the month began in red, and marks a carried-forward change partial', async () => {
    const thisMonth = `${CUR_YEAR}-${String(CUR_MONTH).padStart(2, '0')}`;
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        trend: trend({
          points: [{ month: thisMonth, netWorth: MONEY, complete: true }],
          sinceMonthStart: { change: -5000, complete: true },
          sinceFyStart: { change: 20000, complete: false },
        }),
      }),
    });
    await settled();
    const hero = await card('Family net worth');
    const month = within(hero).getByText(`since 01/${thisMonth.slice(5)}/${CUR_YEAR}`).parentElement as HTMLElement;
    const fall = month.firstElementChild as HTMLElement;
    expect(fall).toHaveClass('text-danger-ink');
    expect(fall).toHaveTextContent(/^−₹/);
    expect(fall.querySelector('.lucide-arrow-down-right')).not.toBeNull();
    const fy = within(hero).getByText('since FY start').parentElement as HTMLElement;
    expect(fy.firstElementChild).toHaveClass('text-success-ink');
    expect(fy.firstElementChild).toHaveTextContent(/^\+₹/);
    expect(fy.querySelector('.lucide-arrow-up-right')).not.toBeNull();
    expect(within(fy).getByText('(partial)')).toBeInTheDocument();
    // One month on record is not a line yet.
    expect(within(hero).getByText(/Monthly snapshots build this chart automatically/)).toBeInTheDocument();
  });

  it('draws the FY line once two months are on record, skipping months with no figure', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        trend: trend({
          points: [
            { month: '2026-04', netWorth: null, complete: false },
            { month: '2026-11', netWorth: 100000, complete: true },
            { month: '2026-12', netWorth: MONEY, complete: true },
          ],
          sinceFyStart: { change: 25000, complete: true },
        }),
      }),
    });
    await settled();
    const hero = await card('Family net worth');
    expect(within(hero).getByRole('img', { name: 'Net worth by month, 2 months' })).toBeInTheDocument();
    expect(within(hero).getByText('Net worth this FY')).toBeInTheDocument();
  });

  it('splits what the family owns by asset class, largest first', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();

    const legend = within(await card('Family net worth')).getByRole('list', { name: 'Assets by class' });
    // STATEMENT: real estate 5.3L, investments 3L, gold 80k, bank 50k + FD 20k, other 20k.
    const items = within(legend).getAllByRole('listitem')
      .map((li) => `${li.querySelector('.truncate')?.textContent} ${li.lastElementChild?.lastElementChild?.textContent}`);
    expect(items).toEqual(
      ['Real estate 53%', 'Investments 30%', 'Gold 8%', 'Bank & deposits 7%', 'Vehicles 2%'],
    );
  });

  it('lists what is owed, each loan with its lender and rate, then the cards', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        loans: [HOME_LOAN, { ...HOME_LOAN, id: 'loan-2', closedAt: '2026-01-01T00:00:00.000Z' }],
        statement: { ...STATEMENT, creditCardDebt: 18460, creditCardAccounts: [{ bankName: 'Axis' }] },
      }),
    });
    await settled();
    const hero = await card('Family net worth');
    expect(within(hero).getByText('Assets').nextElementSibling).toHaveTextContent('₹2,00,000');
    expect(within(hero).getByText('Liabilities').nextElementSibling).toHaveTextContent('−₹75,000');
    const home = (await within(hero).findByText('Home loan')).closest('li') as HTMLElement;
    expect(home).toHaveTextContent('Home loan HDFC, 8.5%₹19,10,000');
    expect(within(hero).getByText('Credit cards').closest('li')).toHaveTextContent('Credit cards 1 card₹18,460');
    // The closed loan is not owed.
    expect(within(hero).getAllByText('Home loan')).toHaveLength(1);
  });

  it('says nothing is owed when there are no loans or card dues', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();
    expect(within(await card('Family net worth')).getByText('No liabilities.')).toBeInTheDocument();
  });
});

describe('Dashboard page — budget card', () => {
  it('paces the month on spending in monthly budgets, leaving out FY budgets and other outflow', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        budgets: [
          MONTHLY({ id: 'm' }),
          { ...BUDGETS_VS_ACTUALS[0], id: 'y', period: 'FY', amount: 120000, actual: 110000 },
        ],
        // All outflow this month is far larger: the ring must not use it.
        cashflow: [{ month: SHORT[CUR_MONTH - 1], monthIndex: CUR_MONTH, year: CUR_YEAR, income: 0, expense: 900000, net: -900000 }],
      }),
    });
    await settled();

    const budget = await card(`${LONG[CUR_MONTH - 1]} budget`);
    expect(within(budget).getByText('Family envelopes')).toBeInTheDocument();
    // Food: ₹50,000 of ₹60,000. The FY budget and the cash-flow outflow are not counted.
    expect(within(budget).getByText('Left to spend').nextElementSibling).toHaveTextContent('₹10,000');
    expect(within(budget).getByText(/a day for the remaining \d+ days?$/)).toBeInTheDocument();
    expect(within(budget).getByRole('img', { name: new RegExp(`^83% of the ${LONG[CUR_MONTH - 1]} budget spent by day \\d+ of \\d+$`) })).toBeInTheDocument();
    expect(within(budget).getByTestId('pace-tick')).toBeInTheDocument();
    expect(within(budget).getByText(/^Pace marker: day \d+ of \d+$/)).toBeInTheDocument();
    const envelopes = within(budget).getByRole('list', { name: 'Biggest envelopes this month' });
    expect(within(envelopes).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Food₹50,000 of ₹60,000']);
    expect(within(budget).getByRole('link', { name: 'Budgets' })).toHaveAttribute('href', '/budgets');
  });

  it('is on pace with nothing spent yet', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ budgets: [MONTHLY({ actual: 0 })] }) });
    await settled();
    const budget = await card(`${LONG[CUR_MONTH - 1]} budget`);
    expect(within(budget).getByText('On pace')).toBeInTheDocument();
    expect(within(budget).getByText('Left to spend').nextElementSibling).toHaveTextContent('₹60,000');
  });

  it('turns red and says so when budgeted spending runs ahead of an even pace', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ budgets: [MONTHLY({ actual: 90000 })] }),
    });
    await settled();
    const budget = await card(`${LONG[CUR_MONTH - 1]} budget`);
    expect(within(budget).getByText('Ahead of pace')).toBeInTheDocument();
    expect(budget.querySelector('circle.stroke-danger')).not.toBeNull();
  });

  it('prompts for a budget when there is none to pace against', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ budgets: [] }) });
    await settled();

    const month = await card(/ so far$/);
    expect(within(month).getByText('spent this month')).toBeInTheDocument();
    expect(within(month).getByRole('link', { name: 'Set a monthly budget' })).toHaveAttribute('href', '/budgets');
  });

  it('points to Budgets when every budget is quarterly or yearly', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ budgets: [{ ...BUDGETS_VS_ACTUALS[0], id: 'y', period: 'FY', amount: 120000 }] }),
    });
    await settled();
    const month = await card(/ so far$/);
    expect(within(month).getByText(/Only quarterly or yearly budgets are set\./)).toBeInTheDocument();
    expect(within(month).getByRole('link', { name: 'View Budgets' })).toHaveAttribute('href', '/budgets');
    expect(within(month).queryByRole('link', { name: 'Set a monthly budget' })).toBeNull();
  });

  it('shows each member’s budgeted spending family-wide, and not once one member is showing', async () => {
    const user = userEvent.setup();
    const food = (userId: string, actual: number, id: string) => MONTHLY({ id, userId, actual });
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: dashboardHandlers({
        budgets: [
          food('u-admin', 3000, 'a'), food('u-member', 2000, 'b'),
          // Nothing spent: left out. Unknown member: under Others. FY: not monthly.
          food('u-member', 0, 'c'), food('u-gone', 500, 'd'),
          { ...BUDGETS_VS_ACTUALS[0], id: 'y', userId: 'u-admin', period: 'FY', amount: 120000, actual: 9000 },
        ],
      }),
    });
    await settled();
    const budget = await card(`${LONG[CUR_MONTH - 1]} budget`);
    const by = (await within(budget).findByText('Budgeted spending by')).parentElement as HTMLElement;
    expect(within(by).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Asha₹3,000', 'Ravi₹2,000', 'Others₹500']);

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/));
    const own = await card(`${LONG[CUR_MONTH - 1]} budget`);
    expect(within(own).getByText('Envelopes')).toBeInTheDocument();
    expect(within(own).queryByText('Budgeted spending by')).toBeNull();
  });

  it('shows no member split, rather than all of it under Others, when the member list failed', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/users/members'), () => HttpResponse.json({ message: 'boom' }, { status: 500 })),
        ...dashboardHandlers({ budgets: [MONTHLY({ actual: 3000 })] }),
      ],
    });
    await settled();
    const budget = await card(`${LONG[CUR_MONTH - 1]} budget`);
    expect(within(budget).getByText('Left to spend').nextElementSibling).toHaveTextContent('₹57,000');
    expect(within(budget).queryByText('Budgeted spending by')).toBeNull();
    expect(within(budget).queryByText('Others')).toBeNull();
  });

  it.skipIf(CUR_MONTH === 4)('names last month’s envelopes that went over, and by how much in all', async () => {
    const seenMonths: (string | null)[] = [];
    const over = [
      MONTHLY({ amount: 1000, actual: 1500 }),
      MONTHLY({ id: 'fuel', categoryId: 'cat-fuel', category: { id: 'cat-fuel', name: 'Fuel' }, amount: 500, actual: 800 }),
      MONTHLY({ id: 'rent', categoryId: 'cat-rent', category: { id: 'cat-rent', name: 'Rent' }, amount: 900, actual: 100 }),
    ];
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/budgets/vs-actuals'), ({ request }) => {
          const month = new URL(request.url).searchParams.get('month');
          seenMonths.push(month);
          return HttpResponse.json({ data: month === PREV_PARAM ? over : [MONTHLY()] });
        }),
        ...dashboardHandlers(),
      ],
    });
    await settled();
    const budget = await card(`${LONG[CUR_MONTH - 1]} budget`);
    const banner = await within(budget).findByRole('link', { name: /exceeded budget/ });
    expect(banner).toHaveTextContent(`${LONG[PREV_MONTH - 1]}: Food and Fuel exceeded budget by ₹800.`);
    expect(banner).toHaveAttribute('href', '/budgets');
    expect(seenMonths).toContain(PREV_PARAM);
  });
});

describe('Dashboard page — cash flow card', () => {
  it('totals what came in, went out and was kept this FY', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();
    const cash = await card('Cash flow');
    expect(within(cash).getByText('In this FY').nextElementSibling!.firstElementChild).toHaveClass('text-success-ink');
    expect(within(cash).getByText('Out this FY').nextElementSibling!.firstElementChild).toHaveClass('text-warning-ink');
    expect(within(cash).getByText(KEPT_PCT)).toBeInTheDocument();
    expect(within(cash).getByText(/^Out includes spending, EMIs, premiums, and tax \(net of refunds\)\./)).toBeInTheDocument();
  });

  it('picks the latest month, lets another be picked, and opens its transactions', async () => {
    const user = userEvent.setup();
    renderPage(<><DashboardPage /><LocationProbe /></>, { route: '/', handlers: dashboardHandlers() });
    await settled();
    const cash = await card('Cash flow');
    const may = within(cash).getByRole('button', { name: /^May 2025: in / });
    const april = within(cash).getByRole('button', { name: /^April 2025: in / });
    expect(may).toHaveAttribute('aria-pressed', 'true');
    expect(april).toHaveAttribute('aria-pressed', 'false');
    expect(within(cash).getByText('May 2025')).toBeInTheDocument();

    await user.click(april);
    expect(april).toHaveAttribute('aria-pressed', 'true');
    expect(within(cash).getByText('April 2025')).toBeInTheDocument();
    await user.click(within(cash).getByRole('button', { name: 'View transactions' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/transactions?startDate=2025-04-01&endDate=2025-04-30');
  });

  it('says so when nothing has come in or gone out yet', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ cashflow: [] }) });
    await settled();
    expect(within(await card('Cash flow')).getByText('No income or expenses recorded in this FY.')).toBeInTheDocument();
  });
});

describe('Dashboard page — next 30 days card', () => {
  it('lists each item with its date, kind, signed amount and how soon', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    const widget = await card('Next 30 days');
    const row = (await within(widget).findByText('Home loan EMI')).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('05/04');
    expect(row).toHaveTextContent('Sat');
    expect(row).toHaveTextContent('Loan EMI');
    expect(row).toHaveTextContent('−₹25,000');
    expect(row).toHaveTextContent('In 3 days');
    expect(within(widget).getByRole('link', { name: 'Reminders' })).toHaveAttribute('href', '/reminders');
  });

  it('totals what comes in and what goes out', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        alerts: [
          ALERTS[0],
          { type: 'SIP', title: 'Flexi cap SIP', amount: 5000, dueDate: '2025-04-10', daysUntilDue: 8, entityId: 'sip-1' },
          { type: 'FD_MATURITY', title: 'SBI FD', amount: 100000, dueDate: '2025-04-20', daysUntilDue: 18, entityId: 'fd-1' },
          { type: 'BUDGET_ALERT', title: 'Food at 90%', amount: null, dueDate: '2025-04-02', daysUntilDue: 0, entityId: 'b-1' },
        ],
      }),
    });
    const widget = await card('Next 30 days');
    await within(widget).findByText('SBI FD');
    expect(within(widget).getByText('Coming in').nextElementSibling).toHaveTextContent('₹1,00,000');
    expect(within(widget).getByText('Going out').nextElementSibling).toHaveTextContent('₹30,000');
    expect(within(widget).getByText('SBI FD').closest('li')).toHaveTextContent('+₹1,00,000');
    expect(within(widget).getByText('Food at 90%').closest('li')).not.toHaveTextContent('₹');
  });

  it('says so when nothing is due', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ alerts: [] }) });
    await settled();
    expect(within(await card('Next 30 days')).getByText('Nothing due in the next 30 days.')).toBeInTheDocument();
  });

  it.each([[0, 'Today'], [1, 'Tomorrow']])('says %s days away as "%s"', async (days, label) => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ alerts: [{ ...ALERTS[0], daysUntilDue: days }] }),
    });
    const widget = await card('Next 30 days');
    expect(await within(widget).findByText(label)).toBeInTheDocument();
    expect(within(widget).queryByText(/in 1 days/i)).toBeNull();
  });

  it('shows seven, then the rest on request', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 9 }, (_, i) => ({ ...ALERTS[0], title: `EMI ${i + 1}`, entityId: `l-${i}` }));
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ alerts: many }) });
    const widget = await card('Next 30 days');
    await within(widget).findByText('EMI 7');
    expect(within(widget).queryByText('EMI 8')).toBeNull();
    const more = within(widget).getByRole('button', { name: 'Show 2 more' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(within(widget).getByText('EMI 9')).toBeInTheDocument();
    await user.click(within(widget).getByRole('button', { name: 'Show fewer' }));
    expect(within(widget).queryByText('EMI 8')).toBeNull();
  });
});

describe('Dashboard page — recent transactions card', () => {
  const today = new Date().toISOString();

  it('lists the eight newest with category, who, account and signed amount, each opening its day', async () => {
    const limits: (string | null)[] = [];
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/transactions'), ({ request }) => {
          limits.push(new URL(request.url).searchParams.get('limit'));
          return HttpResponse.json({ data: [
            { id: 't1', description: 'Swiggy Instamart', amount: '1284', type: 'EXPENSE', date: today, paymentMode: 'UPI',
              category: { name: 'Groceries', color: '#c2410c' }, bankAccount: { bankName: 'HDFC', accountNumberLast4: '4021' }, user: { name: 'Ravi Kumar', colorTag: '#0369a1' } },
            { id: 't2', description: 'Salary', amount: '318000', type: 'INCOME', date: today,
              category: null, bankAccount: null, user: { name: 'Asha' } },
            { id: 't3', description: 'To savings', amount: '5000', type: 'EXPENSE', date: '2026-01-03T00:00:00.000Z', transferPairId: 'p-1',
              category: null, bankAccount: null, user: null },
          ] });
        }),
        ...dashboardHandlers(),
      ],
    });
    await settled();

    const recent = await card('Recent transactions');
    const table = await within(recent).findByRole('table');
    const [swiggy, salary, transfer] = within(table).getAllByRole('row').slice(1);
    expect(swiggy).toHaveTextContent('Groceries');
    expect(swiggy).toHaveTextContent('Ravi');
    expect(swiggy).toHaveTextContent('HDFC ··4021UPI');
    expect(swiggy).toHaveTextContent('−₹1,284');
    const day = istDayKey(today);
    expect(within(swiggy).getByRole('link', { name: /Swiggy Instamart/ })).toHaveAttribute('href', `/transactions?startDate=${day}&endDate=${day}`);
    expect(salary).toHaveTextContent('+₹3,18,000');
    expect(salary).toHaveTextContent('Cash');
    expect(salary).toHaveTextContent('—');
    expect(within(transfer).getByLabelText('Transfer')).toBeInTheDocument();
    expect(transfer).toHaveTextContent(/₹5,000$/);
    expect(transfer).not.toHaveTextContent('−₹5,000');
    expect(within(recent).getByRole('link', { name: 'View all' })).toHaveAttribute('href', '/transactions');
    expect(limits).toContain('8');
  });

  it('says so when the FY has no transactions, and when they fail to load', async () => {
    const { unmount } = renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();
    expect(within(await card('Recent transactions')).getByText('No transactions in this financial year yet.')).toBeInTheDocument();
    unmount();

    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [http.get(url('/transactions'), () => HttpResponse.json({ message: 'nope' }, { status: 500 })), ...dashboardHandlers()],
    });
    await settled();
    expect(within(await card('Recent transactions')).getByText('Unable to load recent transactions.')).toBeInTheDocument();
  });
});

describe('Dashboard page — the FY card', () => {
  const OWED = {
    taxSummary: { ...NO_SALARY, grossSalary: 2_000_000, newRegime: regime(160_000) },
    taxProfile: { taxPaidTds: '0', taxPaidAdvance: '72000', estimatedTaxLiability: null },
  };

  it('lays out the year with the family advance tax and links to the tax calendar', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        // ₹1,60,000 on salary, none of it under TDS, ₹72,000 paid: Q1 and Q2 covered.
        ...OWED,
        policies: [{ id: 'pol', providerName: 'Star Health', policyName: 'Floater', premiumFrequency: 'ANNUALLY', startDate: `${Number(getCurrentFY().slice(0, 4)) - 2}-12-28T00:00:00.000Z`, premiumAmount: 38_420 }],
      }),
    });
    await settled();
    const start = Number(getCurrentFY().slice(0, 4));
    const fy = await card(`FY ${start}–${String(start + 1).slice(-2)}, April to March`);
    expect(within(fy).getByText(new RegExp(`^01/04/${start} to 31/03/${start + 1}\\. Day \\d+ of 36[56]\\.$`))).toBeInTheDocument();
    expect(within(fy).getByRole('link', { name: 'Tax calendar' })).toHaveAttribute('href', '/tax?tab=calendar');
    await waitFor(() => expect(fy).toHaveTextContent('Advance tax: ₹72,000 paid of ₹1,60,000.'));
    // The current month is marked, and every quarter has its card.
    expect(within(fy).getAllByText('Q1').length).toBeGreaterThan(0);
    expect(fy.querySelector('[aria-current="date"]')).not.toBeNull();
    // Last year's return is a deadline, never a claim that it was filed.
    expect(within(fy).getAllByText('ITR deadline').length).toBeGreaterThan(0);
    expect(within(fy).queryByText(/filed/i)).toBeNull();
    expect(within(fy).getAllByText('Star Health').length).toBeGreaterThan(0);
  });

  it('masks its rupee figures while amounts are hidden', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers(OWED) });
    await settled();
    const fy = await card(/, April to March$/);
    await waitFor(() => expect(fy).toHaveTextContent(/^.*Advance tax: ₹?\s*••••.*paid of/));
    expect(fy).not.toHaveTextContent('72,000');
    expect(fy).not.toHaveTextContent('1,60,000');
  });

  it("counts only the chosen member's tax", async () => {
    const user = userEvent.setup();
    const targets: Array<string | null> = [];
    renderPage(<DashboardPage />, {
      memberSwitch: true,
      route: '/',
      handlers: [
        // Ravi owes; the signed-in admin (no targetUserId) has no salary.
        http.get(url('/tax/summary'), ({ request }) => {
          const target = new URL(request.url).searchParams.get('targetUserId');
          targets.push(target);
          return HttpResponse.json({ data: target === 'u-member' ? OWED.taxSummary : NO_SALARY });
        }),
        http.get(url('/tax/profile'), ({ request }) =>
          HttpResponse.json({ data: new URL(request.url).searchParams.get('targetUserId') === 'u-member' ? OWED.taxProfile : null })),
        ...dashboardHandlers(),
      ],
    });
    await settled();
    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/));
    const fy = await card(/, April to March$/);
    await waitFor(() => expect(fy).toHaveTextContent('Advance tax: ₹72,000 paid of ₹1,60,000.'));
    expect(targets).toContain('u-member');
  });

  it('shows another year without a today, under its own dates', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();
    const last = listFYOptions(5)[1];
    await user.selectOptions(screen.getByRole('combobox', { name: 'Financial year' }), last);
    const start = Number(last.slice(0, 4));
    const fy = await card(`FY ${start}–${String(start + 1).slice(-2)}, April to March`);
    expect(within(fy).getByText(`01/04/${start} to 31/03/${start + 1}.`)).toBeInTheDocument();
    expect(fy.querySelector('[aria-current="date"]')).toBeNull();
  });

  it('never says "no advance tax" when the member list failed', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [http.get(url('/users/members'), () => HttpResponse.json({ message: 'boom' }, { status: 500 })), ...dashboardHandlers()],
    });
    await settled();
    const fy = await card(/, April to March$/);
    await waitFor(() => expect(fy).toHaveTextContent('Could not load advance tax.'));
    expect(fy).not.toHaveTextContent('No advance tax');
  });

  it('says when nobody owes advance tax', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();
    const fy = await card(/, April to March$/);
    await waitFor(() => expect(fy).toHaveTextContent('No advance tax due (tax beyond TDS is under ₹10,000).'));
    expect(within(fy).getAllByText('Not needed').length).toBeGreaterThan(0);
  });

  it('shows advance tax paid on record from linked transactions even with no TaxProfile row', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/tax/summary'), ({ request }) => {
          const target = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({
            data: target
              ? NO_SALARY
              : { ...NO_SALARY, advanceTax: { manual: 0, linked: 50000, effective: 50000 } },
          });
        }),
        http.get(url('/tax/profile'), () => HttpResponse.json({ data: null })),
        ...dashboardHandlers(),
      ],
    });
    await settled();
    const fy = await card(/, April to March$/);
    await waitFor(() => expect(fy).toHaveTextContent('Advance tax: ₹50,000 paid. Add expected tax in Tax Centre to track instalments.'));
  });

  it('shows partial multi-member coverage when one owing member paid and another has not', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/tax/summary'), ({ request }) => {
          const target = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({
            data: target === 'u-member'
              ? { ...OWED.taxSummary, advanceTax: { manual: 0, linked: 0, effective: 0 } }
              : { ...OWED.taxSummary, advanceTax: { manual: 0, linked: 72000, effective: 72000 } },
          });
        }),
        http.get(url('/tax/profile'), ({ request }) => {
          const target = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({
            data: target === 'u-member'
              ? { ...OWED.taxProfile, taxPaidAdvance: '0' }
              : OWED.taxProfile,
          });
        }),
        ...dashboardHandlers(),
      ],
    });
    await settled();
    const fy = await card(/, April to March$/);
    await waitFor(() => expect(fy).toHaveTextContent('Advance tax: ₹72,000 paid of ₹3,20,000.'));
    expect(within(fy).getAllByText('1 of 2 paid').length).toBeGreaterThan(0);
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

// ── Member Home ───────────────────────────────────────────────────────────────

const MEMBER_STATEMENT = {
  ...STATEMENT,
  netWorth: 8750000,
  bankAccounts: [{ bankName: 'SBI', accountNumberLast4: '1188', accountType: 'SAVINGS', currentBalance: 312940 }],
  fdItems: [{ bankName: 'HDFC', amount: 750000 }],
  rdItems: [],
  investmentItems: [{ name: 'Mid cap fund', currentValue: 1124610 }],
  goldItems: [],
  realEstateItems: [{ propertyName: 'Flat 1502', currentValue: 7400000, sharePercent: 50 }],
  otherAssetItems: [],
  creditCardAccounts: [{ bankName: 'Axis', accountNumberLast4: '5519', currentBalance: -18460 }],
  liabilities: { HOME: 1910000 },
};

describe('Dashboard — a MEMBER’s Home', () => {
  const memberHome = () => renderPage(<DashboardPage />, {
    route: '/', handlers: dashboardHandlers({ statement: MEMBER_STATEMENT }), user: MEMBER_USER,
  });

  it('greets them as a Member and says, truthfully, what they see', async () => {
    memberHome();
    await settled();
    // Not the admin's budget card: no family "Budgeted spending by".
    expect(screen.queryByText('Budgeted spending by')).toBeNull();
    expect(screen.getByText(/· Member/)).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/your own accounts and spending, plus co-owned loans and property/i);
    // Not the admin's dashboard.
    expect(screen.queryByRole('heading', { name: /, April to March$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Whose money to show' })).toBeNull();
  });

  it('lists what makes up their net worth, owed amounts in red', async () => {
    memberHome();
    const nw = await card('My net worth');
    expect(within(nw).getByText('₹87,50,000')).toBeInTheDocument();
    const rows = within(within(nw).getByRole('list', { name: 'What makes up your net worth' })).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      'SBI ··1188₹3,12,940',
      'HDFC FD₹7,50,000',
      'Mid cap fund₹11,24,610',
      'Flat 1502 · your 50%₹74,00,000',
      'Axis card ··5519−₹18,460',
      'Home loan−₹19,10,000',
    ]);
    expect(within(rows[5]).getByText('−₹19,10,000')).toHaveClass('text-danger-ink');
    expect(within(nw).getByRole('link', { name: 'Details' })).toHaveAttribute('href', '/reports');
  });

  it('lists what is coming up for them, and what members can’t do', async () => {
    memberHome();
    const upcoming = await card('Upcoming');
    expect(within(upcoming).getByText('Home loan EMI')).toBeInTheDocument();
    expect(within(upcoming).getByText('5 Apr')).toBeInTheDocument();
    expect(within(upcoming).getByText('₹25,000')).toBeInTheDocument();
    const limits = await card('Admin-only actions');
    expect(within(limits).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'View other members\' personal accounts and spending',
      'Add members, change roles, or reset passwords',
      'Download backups or view the audit log',
      'Update currency exchange rates',
    ]);
  });

  it('a MEMBER sees spending by category, on their own Home', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers(), user: MEMBER_USER });
    const month = await card(/^\w+ so far$/);
    expect(within(within(month).getByRole('list', { name: 'Spending by category' })).getAllByRole('listitem')
      .map((li) => li.textContent)).toEqual(['Food₹50,000', 'Rent₹30,000', 'Travel₹10,000']);
  });

  it('never shows the Welcome checklist, even with nothing recorded', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [http.get(url('/accounts'), () => HttpResponse.json({ data: [] })), ...dashboardHandlers({ statement: STATEMENT })],
      user: MEMBER_USER,
    });
    await settled();
    expect(screen.queryByRole('list', { name: 'Setup steps' })).toBeNull();
  });
});

// ── Welcome (an admin's empty family) ─────────────────────────────────────────

const CASH_ONLY = [{ id: 'acc-cash', bankName: 'Cash', accountType: 'CASH', isCashAccount: true, isActive: true, currentBalance: '0.00' }];

describe('Dashboard — Welcome, for an admin whose family is empty', () => {
  function welcome(extra: NonNullable<NonNullable<Parameters<typeof renderPage>[1]>['handlers']> = []) {
    return renderPage(<DashboardPage />, {
      route: '/',
      handlers: [...extra, http.get(url('/accounts'), () => HttpResponse.json({ data: CASH_ONLY })), ...dashboardHandlers()],
    });
  }
  const welcomed = () => screen.findByRole('heading', { level: 1, name: 'Welcome to Family Finance, Asha.' });

  it('replaces the dashboard when there is only the cash wallet and no transaction', async () => {
    welcome();
    await welcomed();
    expect(screen.getByText('Complete these steps to set up your dashboard.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /net worth/i })).toBeNull();
  });

  it('marks steps done from real data and puts the next one first in line', async () => {
    welcome();
    await welcomed();
    // Password changed (the session says so) and a second member exists (MEMBERS has two).
    expect(await screen.findByText('2 of 5 done')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: '2 of 5 done' })).toHaveAttribute('aria-valuenow', '2');
    const steps = within(screen.getByRole('list', { name: 'Setup steps' })).getAllByRole('listitem');
    expect(steps.map((s) => s.hasAttribute('data-done'))).toEqual([true, false, true, false, false]);
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
    expect(within(steps[1]).getByRole('link', { name: 'Add account: Add your first bank account' })).toHaveAttribute('href', '/accounts');
    expect(within(steps[3]).getByRole('link', { name: /^Review/ })).toHaveAttribute('href', '/settings?tab=categories');
    expect(within(steps[4]).getByRole('link', { name: /^Import/ })).toHaveAttribute('href', '/transactions?tab=import');
    // The family's own categories, from the API.
    await waitFor(() => expect(steps[3]).toHaveTextContent('Starts with 2 defaults (e.g. Food, Rent).'));
    // Done steps offer no button.
    expect(within(steps[0]).queryByRole('link')).toBeNull();
  });

  it('counts an import as the last step done, and shows when the family was set up', async () => {
    welcome([
      http.get(url('/transactions/import/history'), () => HttpResponse.json({ data: [{ id: 'imp-1' }] })),
      http.get(url('/admin/users'), () => HttpResponse.json({ data: [
        { id: 'u-admin', name: 'Asha', createdAt: '2026-12-05T04:00:00.000Z' },
      ] })),
    ]);
    await welcomed();
    expect(await screen.findByText('Set up 5 December')).toBeInTheDocument();
    // Import done; family not (one member).
    expect(await screen.findByText('2 of 5 done')).toBeInTheDocument();
    const steps = within(screen.getByRole('list', { name: 'Setup steps' })).getAllByRole('listitem');
    expect(steps[2]).not.toHaveAttribute('data-done');
    expect(steps[4]).toHaveAttribute('data-done');
  });

  it('gives way to the dashboard once any transaction exists', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: CASH_ONLY })),
        ...dashboardHandlers({ recent: [{ id: 't1', description: 'Tea', amount: '20', type: 'EXPENSE', date: '2025-04-01' }] }),
      ],
    });
    await settled();
    expect(screen.queryByRole('list', { name: 'Setup steps' })).toBeNull();
  });
});

describe('Dashboard page — card error states and retry', () => {
  it('AdminHome shows explicit error + Retry instead of ₹0 or empty copy when summary, cashflow, alerts, budgets or loans fail', async () => {
    const user = userEvent.setup();
    let failSummary = true;
    let failCashflow = true;
    let failAlerts = true;
    let failBudgets = true;
    let failLoans = true;

    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/dashboard/summary'), () => (failSummary
          ? HttpResponse.json({ message: 'summary down' }, { status: 500 })
          : HttpResponse.json({ data: { ...SUMMARY, netWorth: 500000, totalAssets: 515000, totalLiabilities: 15000, totalIncome: 100000, totalExpense: 40000 } }))),
        http.get(url('/reports/net-worth-statement'), () => HttpResponse.json({
          data: {
            netWorth: 500000,
            totalAssets: 515000,
            totalLiabilities: 15000,
            creditCardDebt: 15000,
            creditCardAccounts: [{ bankName: 'HDFC', currentBalance: -15000 }],
            assets: { bankBalances: 515000, fdValue: 0, rdValue: 0, investmentValue: 0, goldValue: 0, realEstateValue: 0 },
            liabilities: {},
          },
        })),
        http.get(url('/dashboard/cashflow'), () => (failCashflow
          ? HttpResponse.json({ message: 'cashflow down' }, { status: 500 })
          : HttpResponse.json({ data: [{ month: 'Apr', monthIndex: 4, year: Number(getCurrentFY().slice(0, 4)), income: 100000, expense: 40000 }] }))),
        http.get(url('/dashboard/upcoming-alerts'), () => (failAlerts
          ? HttpResponse.json({ message: 'alerts down' }, { status: 500 })
          : HttpResponse.json({ data: [] }))),
        http.get(url('/budgets/vs-actuals'), () => (failBudgets
          ? HttpResponse.json({ message: 'budgets down' }, { status: 500 })
          : HttpResponse.json({ data: [] }))),
        http.get(url('/loans'), () => (failLoans
          ? HttpResponse.json({ message: 'loans down' }, { status: 500 })
          : HttpResponse.json({ data: [] }))),
        ...dashboardHandlers(),
      ],
    });

    await settled();
    const nw = await card('Family net worth');
    expect(within(nw).getByText('Unable to load net worth.')).toBeInTheDocument();
    expect(within(nw).queryByText('No liabilities.')).toBeNull();

    const monthCard = await card(/so far$|This month/);
    expect(within(monthCard).getByText('Unable to load budgets.')).toBeInTheDocument();
    expect(within(monthCard).queryByText(/Set a monthly budget/i)).toBeNull();

    const cf = await card('Cash flow');
    expect(within(cf).getByText('Unable to load cash flow.')).toBeInTheDocument();
    expect(within(cf).queryByText('No income or expenses recorded in this FY.')).toBeNull();

    const upcoming = await card(/^Next 30 days$/);
    expect(within(upcoming).getByText('Unable to load upcoming reminders.')).toBeInTheDocument();
    expect(within(upcoming).queryByText('Nothing due in the next 30 days.')).toBeNull();

    // Retry summary while loans still fail AND credit card debt is present:
    // NetWorthCard must still surface the loans error alongside Credit cards (never swallow it).
    failSummary = false;
    await user.click(within(nw).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(nw).getByText('₹5,00,000')).toBeInTheDocument());
    expect(within(nw).getByText('Credit cards')).toBeInTheDocument();
    expect(within(nw).getByRole('alert')).toHaveTextContent('Unable to load loan breakdown.');
    expect(within(nw).queryByText('No liabilities.')).toBeNull();

    // Retry budgets while cashflow still fails: month card shows cashflow error instead of ₹0 spent
    failBudgets = false;
    await user.click(within(monthCard).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(monthCard).getByRole('alert')).toHaveTextContent(/Unable to load this month/));

    // Retry cashflow, alerts, and loans to recover cleanly
    failCashflow = false;
    failAlerts = false;
    failLoans = false;
    await user.click(within(cf).getByRole('button', { name: 'Retry' }));
    await user.click(within(upcoming).getByRole('button', { name: 'Retry' }));
    await user.click(within(nw).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(upcoming).getByText('Nothing due in the next 30 days.')).toBeInTheDocument());
    await waitFor(() => expect(within(nw).queryByRole('alert')).toBeNull());
    expect(within(nw).getByText('Credit cards')).toBeInTheDocument();
  });

  it('MemberHome shows explicit error + Retry instead of ₹0 or empty copy when statement, cashflow or alerts fail', async () => {
    const user = userEvent.setup();
    let failStatement = true;
    let failCashflow = true;
    let failAlerts = true;

    renderPage(<DashboardPage />, {
      route: '/',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/reports/net-worth-statement'), () => (failStatement
          ? HttpResponse.json({ message: 'nw down' }, { status: 500 })
          : HttpResponse.json({ data: { netWorth: 150000, totalAssets: 150000, totalLiabilities: 0, assets: { bankBalances: 150000, fdValue: 0, rdValue: 0, investmentValue: 0, goldValue: 0, realEstateValue: 0 }, liabilities: {} } }))),
        http.get(url('/dashboard/cashflow'), () => (failCashflow
          ? HttpResponse.json({ message: 'cf down' }, { status: 500 })
          : HttpResponse.json({ data: [] }))),
        http.get(url('/dashboard/upcoming-alerts'), () => (failAlerts
          ? HttpResponse.json({ message: 'alerts down' }, { status: 500 })
          : HttpResponse.json({ data: [] }))),
        ...dashboardHandlers(),
      ],
    });

    const myNw = await card('My net worth');
    expect(within(myNw).getByText('Unable to load your net worth.')).toBeInTheDocument();
    expect(within(myNw).queryByText(/No accounts or assets yet/i)).toBeNull();

    const monthCard = await card(/so far$|This month/);
    expect(within(monthCard).getByText(/Unable to load this month/)).toBeInTheDocument();

    const upcoming = await card('Upcoming');
    expect(within(upcoming).getByText('Unable to load upcoming reminders.')).toBeInTheDocument();
    expect(within(upcoming).queryByText('Nothing due in the next 30 days.')).toBeNull();

    failStatement = false;
    failCashflow = false;
    failAlerts = false;
    await user.click(within(myNw).getByRole('button', { name: 'Retry' }));
    await user.click(within(monthCard).getByRole('button', { name: 'Retry' }));
    await user.click(within(upcoming).getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(within(myNw).getByText('₹1,50,000')).toBeInTheDocument());
    await waitFor(() => expect(within(upcoming).getByText('Nothing due in the next 30 days.')).toBeInTheDocument());
  });

  it('AdminHome surfaces asset breakdown error + Retry when net-worth statement fails, independently of loans', async () => {
    const user = userEvent.setup();
    let failStatement = true;
    let failLoans = true;
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/reports/net-worth-statement'), () => (failStatement
          ? HttpResponse.json({ message: 'statement down' }, { status: 500 })
          : HttpResponse.json({ data: STATEMENT }))),
        http.get(url('/loans'), () => (failLoans
          ? HttpResponse.json({ message: 'loans down' }, { status: 500 })
          : HttpResponse.json({ data: [] }))),
        ...dashboardHandlers(),
      ],
    });
    await settled();
    const nw = await card('Family net worth');
    expect(within(nw).getByText('Unable to load asset breakdown.')).toBeInTheDocument();
    expect(within(nw).getByText('Unable to load loan breakdown.')).toBeInTheDocument();
    expect(within(nw).queryByRole('list', { name: 'Assets by class' })).toBeNull();
    expect(within(nw).queryByText('No liabilities.')).toBeNull();

    const retryButtons = within(nw).getAllByRole('button', { name: 'Retry' });
    expect(retryButtons).toHaveLength(2);
    expect(retryButtons[0]).toHaveAccessibleDescription('Unable to load asset breakdown.');
    expect(retryButtons[1]).toHaveAccessibleDescription('Unable to load loan breakdown.');

    // Recover loans while statement still fails: must still NOT falsely claim "No liabilities."
    failLoans = false;
    await user.click(retryButtons[1]);
    await waitFor(() => expect(within(nw).queryByText('Unable to load loan breakdown.')).toBeNull());
    expect(within(nw).queryByText('No liabilities.')).toBeNull();

    // Recover statement: asset breakdown and credit-card debt appear.
    failStatement = false;
    await user.click(within(nw).getByRole('button', { name: 'Retry' }));
    expect(await within(nw).findByRole('list', { name: 'Assets by class' })).toBeInTheDocument();
    expect(within(nw).queryByText('Unable to load asset breakdown.')).toBeNull();
  });
});
