/**
 * Dashboard page — smoke.
 *
 * Dashboard is one of the few pages with a REAL early return:
 *   `if (summaryLoading || (isAdmin && isMembersLoading)) return <PageLoader />` (:91)
 * so the <h1> genuinely is gated behind loading here, unlike most pages. The loaded
 * sentinel is still a data-derived string rather than the heading, so the assertion
 * stays honest if that early return is ever removed.
 *
 * Note POST /snapshots/net-worth, fired from a mount effect whenever the current month
 * has no snapshot — omitting it trips onUnhandledRequest:'error'. GET
 * /reports/spending-by-category (with a month) backs "Where {month} went", and GET
 * /reports/net-worth-statement backs the net-worth card's asset-class bar; both share
 * their query keys with Reports.tsx.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, delay } from 'msw';
import { useLocation } from 'react-router-dom';
import DashboardPage, { handleCashflowClick } from '@/pages/Dashboard';
import { renderPage, failOnConsoleError, pickMember } from '../support/renderPage';
import { url } from '../support/handlers';
import { listFYOptions } from '@/lib/financialYear';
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

function dashboardHandlers(over: Partial<{
  summary: unknown; cashflow: unknown; alerts: unknown;
  history: unknown; budgets: unknown; spending: unknown; statement: unknown; recent: unknown;
}> = {}) {
  return [
    http.get(url('/dashboard/summary'), () =>
      HttpResponse.json({ data: over.summary ?? SUMMARY })),
    http.get(url('/dashboard/cashflow'), () =>
      HttpResponse.json({ data: over.cashflow ?? CASHFLOW })),
    http.get(url('/dashboard/upcoming-alerts'), () =>
      HttpResponse.json({ data: over.alerts ?? ALERTS })),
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
  // The greeting needs the restored session, but it also heads the loading view
  // (HomeLoading), so the true end is the greeting with the page's loader gone.
  const heading = await screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), \S+\.$/ });
  await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading...' })).toBeNull());
  return heading;
}

describe('Dashboard page — smoke', () => {
  it('shows loading, then renders summary data (the loading->loaded transition)', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });

    // Leg 2: PageLoader has role="status" (LoadingSpinner.tsx).
    expect(screen.getByRole('status')).toBeInTheDocument();

    // Leg 3: sentinel is DERIVED from the fixture (savingsRate 55.5), so it cannot be
    // satisfied by static UI chrome.
    expect(await screen.findByText('56%')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('greets the signed-in user by first name, under a date and FY line', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Asha\.$/ }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/· FY \d{4}-\d{2}, month \d+ of 12$/)).toBeInTheDocument();
  });

  it('renders upcoming alerts from the API', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    expect(await screen.findByText('Home loan EMI')).toBeInTheDocument();
    await settled();
    const row = screen.getByText('Home loan EMI').closest('li') as HTMLElement;
    expect(row).toHaveTextContent('Loan EMI · in 3 days');
    expect(row).toHaveTextContent('₹25,000');
  });

  it('totals what goes out in the next 30 days, leaving out maturities, and links it to /reminders', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({
        alerts: [
          ALERTS[0],
          { type: 'SIP', title: 'Flexi cap SIP', amount: 5000, dueDate: '2025-04-10', daysUntilDue: 8, entityId: 'sip-1' },
          { type: 'FD_MATURITY', title: 'SBI FD', amount: 100000, dueDate: '2025-04-20', daysUntilDue: 18, entityId: 'fd-1' },
        ],
      }),
    });
    await screen.findByText('Home loan EMI');

    const widget = await card('Next 30 days');
    expect(within(widget).getByRole('link', { name: '₹30,000 out' })).toHaveAttribute('href', '/reminders');
    expect(within(widget).getByText('SBI FD').closest('li')).toHaveTextContent('FD matures · in 18 days');
  });

  it('links to /reminders with "View all" when nothing goes out', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ alerts: [] }) });
    await settled();

    const widget = await card('Next 30 days');
    expect(within(widget).getByText('Nothing due in the next 30 days.')).toBeInTheDocument();
    expect(within(widget).getByRole('link', { name: 'View all' })).toHaveAttribute('href', '/reminders');
  });

  it('shows "Due today" when an alert is due today (daysUntilDue: 0)', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ alerts: [{ ...ALERTS[0], daysUntilDue: 0 }] }),
    });
    expect(await screen.findByText(/· due today$/)).toBeInTheDocument();
  });

  it('shows "due tomorrow" when an alert is due in exactly 1 day, not "in 1 days"', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ alerts: [{ ...ALERTS[0], daysUntilDue: 1 }] }),
    });
    expect(await screen.findByText(/· due tomorrow$/)).toBeInTheDocument();
    expect(screen.queryByText(/in 1 days/i)).toBeNull();
  });

  it('renders the net worth hero without a trend chip when there is no comparable snapshot', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ summary: { ...SUMMARY, netWorthChange: undefined, netWorthChangePct: undefined } }),
    });
    await settled();

    const hero = await card('Family net worth');
    expect(within(hero).getByText('No snapshot from 1 April to compare with yet')).toBeInTheDocument();
    expect(within(hero).queryByText(/since 1 April/)).toBeNull();
    expect(within(hero).queryByText(/this financial year/)).toBeNull();
  });

  it('shows a down-trend (red, down arrow) on the net worth hero when net worth declined this FY', async () => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ summary: { ...SUMMARY, netWorthChange: -5000, netWorthChangePct: -3.5 } }),
    });
    await settled();

    const hero = await card('Family net worth');
    const chip = within(hero).getByText(/since 1 April/).closest('div') as HTMLElement;
    expect(chip).toHaveTextContent('₹5,000 since 1 April');
    expect(chip).toHaveClass('text-danger-ink');
    expect(chip.querySelector('.lucide-arrow-down-right')).not.toBeNull();
    expect(chip.querySelector('.lucide-arrow-up-right')).toBeNull();
    expect(within(hero).getByText(/this financial year/)).toHaveTextContent(/· down 3\.5% this financial year$/);
  });

  it('shows an up-trend (green) with the rupee gain when net worth grew', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();

    const hero = await card('Family net worth');
    const chip = within(hero).getByText(/since 1 April/).closest('div') as HTMLElement;
    expect(chip).toHaveTextContent('₹5,000 since 1 April');
    expect(chip).toHaveClass('text-success-ink');
    expect(chip.querySelector('.lucide-arrow-up-right')).not.toBeNull();
    expect(within(hero).getByText(/this financial year/)).toHaveTextContent(/· up 4\.2% this financial year$/);
    expect(within(hero).getByText(/^Assets/)).toHaveTextContent('Assets ₹2,00,000 · Loans and card dues −₹75,000');
  });

  it.each([
    [45, 'text-primary-text'],
    [5, 'text-primary-text'],
    [-20, 'text-danger-ink'],
  ])('colors a %s%% savings rate %s in the cash-flow card', async (rate, tone) => {
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: dashboardHandlers({ summary: { ...SUMMARY, savingsRate: rate } }),
    });
    await settled();

    const cash = await card(/^Cash flow/);
    expect(within(cash).getByText('Saved or invested')).toBeInTheDocument();
    expect(within(cash).getByText(`${rate}%`)).toHaveClass(tone);
  });

  it('renders top spend-by-category rows sorted by spend descending', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('56%');

    const widget = await card(/^Where \w+ went$/);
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
    await screen.findByText('56%');

    const widget = await card(/^Where \w+ went$/);
    expect(within(widget).getByText('Uncategorized')).toBeInTheDocument();
  });

  it('renders an empty state when there is no spending recorded this month', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers({ spending: [] }) });
    await screen.findByText('56%');

    expect(await screen.findByText(/No spending recorded this month/i)).toBeInTheDocument();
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
    await screen.findByText('56%');

    expect(await screen.findByTestId('spend-category-error')).toHaveTextContent('Unable to load spending data.');
    expect(screen.queryByText(/No spending recorded this month/i)).not.toBeInTheDocument();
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
    const widget = await card(/^Where \w+ went$/);
    expect(within(widget).getByTestId('spend-category-loading')).toBeInTheDocument();
    expect(screen.queryByText(/No spending recorded this month/i)).not.toBeInTheDocument();
    expect(screen.queryAllByTestId('spend-category-row')).toHaveLength(0);

    expect(await screen.findAllByTestId('spend-category-row', {}, { timeout: 3000 })).toHaveLength(3);
  });

  it('a MEMBER (not just ADMIN) sees spending by category, on their own Home', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers(), user: MEMBER_USER });
    const month = await card(/^\w+ so far$/);
    expect(within(within(month).getByRole('list', { name: 'Spending by category' })).getAllByRole('listitem')
      .map((li) => li.textContent)).toEqual(['Food₹50,000', 'Rent₹30,000', 'Travel₹10,000']);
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
    await screen.findByText('56%');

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
    await screen.findByText('56%');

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
    await screen.findByText('56%');

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/));

    await waitFor(() => expect(seenTargetUserIds).toContain('u-member'));
  });

  it('an ADMIN gets the member switch and can switch to a member', async () => {
    const user = userEvent.setup();
    renderPage(<DashboardPage />, { memberSwitch: true, route: '/', handlers: dashboardHandlers() });
    await screen.findByText('56%');

    // ADMIN defaults to the whole family.
    const sw = await screen.findByRole('button', { name: 'Whose money to show' });
    expect(sw).toHaveTextContent(/Showing:\s*Everyone/);
    expect(screen.getByRole('heading', { level: 2, name: 'Family net worth' })).toBeInTheDocument();
    await user.click(sw);
    expect(screen.getByRole('option', { name: 'Everyone' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('option', { name: 'Ravi' }));

    await waitFor(() => expect(sw).toHaveTextContent(/Showing:\s*Ravi/));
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
    await screen.findByText('56%');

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

    await screen.findByText('56%');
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

    await screen.findByText('56%');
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
        http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data: FY_BUDGETS })),
        http.get(url('/reports/spending-by-category'), () => HttpResponse.json({ data: SPENDING_BY_CATEGORY })),
        http.get(url('/reports/net-worth-statement'), () => HttpResponse.json({ data: STATEMENT })),
        http.get(url('/transactions'), () => HttpResponse.json({ data: [] })),
        http.get(url('/snapshots/net-worth'), () => { getCount += 1; return HttpResponse.json({ data: historyState }); }),
        http.post(url('/snapshots/net-worth'), () => {
          postCount += 1;
          historyState = [...historyState, currentMonthSnapshot];
          return HttpResponse.json({ data: currentMonthSnapshot });
        }),
      ],
    });

    await screen.findByText('56%');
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

  it('with amounts hidden, says so and masks every figure while percentages still show', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('56%');
    await settled();
    const note = screen.getByRole('status', { name: /^Amounts are hidden/ });
    expect(note).toHaveTextContent('Percentages and names still show');
    const hero = await card('Family net worth');
    expect(within(hero).getAllByText('••••').length).toBeGreaterThan(0);
    // No digit of the real figure survives anywhere on the page, nor in a tooltip.
    const digits = MONEY_FORMATTED.replace('₹', '').replace('.00', ''); // 1,25,000
    expect(document.body.textContent).not.toContain(digits);
    expect(document.body.innerHTML).not.toContain(MONEY_FORMATTED);
  });

  it('shows no hidden-amounts note while amounts show', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('56%');
    expect(screen.queryByRole('status', { name: /^Amounts are hidden/ })).not.toBeInTheDocument();
  });

  it('renders money in Indian format', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await screen.findByText('56%');
    await settled();
    // The hero sets the figure in whole rupees with Indian grouping, ₹ glyph apart;
    // every headline amount carries the exact paise value as its tooltip.
    const hero = await card('Family net worth');
    expect(within(hero).getByText(MONEY_FORMATTED.replace('₹', '').replace('.00', ''))).toBeInTheDocument();
    expect(hero.querySelector(`[title="${MONEY_FORMATTED}"]`)).not.toBeNull();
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
    await screen.findByText('56%');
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

  it('splits what the family owns by asset class, largest first', async () => {
    renderPage(<DashboardPage />, { route: '/', handlers: dashboardHandlers() });
    await settled();

    const legend = within(await card('Family net worth')).getByRole('list', { name: 'What the family owns, by class' });
    // STATEMENT: real estate 5.3L, investments 3L, gold 80k, bank 50k + FD 20k, other 20k.
    expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual(
      ['Real estate 53%', 'Investments 30%', 'Gold 8%', 'Bank & deposits 7%', 'Vehicles 2%'],
    );
  });

  it('asks for this month only, and lists six categories then the rest in one line', async () => {
    const seenMonths: (string | null)[] = [];
    const spending = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((n, i) => ({
      categoryId: `cat-${n}`, category: { id: `cat-${n}`, name: n }, total: 8000 - i * 1000,
    }));
    renderPage(<DashboardPage />, {
      route: '/',
      handlers: [
        http.get(url('/reports/spending-by-category'), ({ request }) => {
          seenMonths.push(new URL(request.url).searchParams.get('month'));
          return HttpResponse.json({ data: spending });
        }),
        ...dashboardHandlers(),
      ],
    });
    await settled();

    const now = new Date();
    const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
    const ym = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}`;
    await waitFor(() => expect(seenMonths).toContain(ym));
    const where = await card(/^Where \w+ went$/);
    expect(await within(where).findAllByTestId('spend-category-row')).toHaveLength(6);
    // G 2,000 + H 1,000.
    expect(within(where).getByText(/^\+ G and 1 more/)).toHaveTextContent('+ G and 1 more · ₹3,000');
    expect(within(where).getByRole('link', { name: 'Budgets' })).toHaveAttribute('href', '/budgets');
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
    expect(screen.getByText(/signed in as a Member/)).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/your own money, plus loans and property you co-own/i);
    // Not the admin's dashboard.
    expect(screen.queryByRole('heading', { name: 'Your financial year' })).toBeNull();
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
    const upcoming = await card('Coming up for you');
    expect(within(upcoming).getByText('Home loan EMI')).toBeInTheDocument();
    expect(within(upcoming).getByText('5 Apr')).toBeInTheDocument();
    expect(within(upcoming).getByText('₹25,000')).toBeInTheDocument();
    const limits = await card('What members can’t do');
    expect(within(limits).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'See other members’ own accounts and spending',
      'Add people, change roles or reset passwords',
      'Download a backup or read the audit log',
      'Set currency exchange rates',
    ]);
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
    expect(screen.getByText('Nothing is here yet. Five short steps and your dashboard fills itself in.')).toBeInTheDocument();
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
    await waitFor(() => expect(steps[3]).toHaveTextContent('You start with 2, like Food and Rent.'));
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
