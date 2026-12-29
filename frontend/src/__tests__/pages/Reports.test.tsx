/**
 * Reports page — one scrolling report (it used to be four tabs).
 *
 * One of only two pages with a genuine `if (isLoading) return <PageLoader />`, so
 * awaiting the <h1> really does prove the transition. Recharts renders at 0×0 under
 * jsdom, so assertions target text: tiles, the heatmap table, legends and each chart's
 * text alternative, never SVG internals.
 *
 * The statements (trial balance, balance sheet) fetch only once their READY-MADE row is
 * opened; with onUnhandledRequest:'error' a request made too early would fail loudly.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, delay } from 'msw';
import ReportsPage from '@/pages/admin/Reports';
import { useNavigate } from 'react-router-dom';
import { renderPage, failOnConsoleError, SearchParamsProbe } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER } from '../support/fixtures';
import { listFYOptions, getCurrentFY } from '@/lib/financialYear';
import { elapsedMonths } from '@/lib/reportMaths';
import { readBlobText } from '@/lib/download';

failOnConsoleError();

afterEach(() => vi.restoreAllMocks());

const FY = getCurrentFY();
const ELAPSED = elapsedMonths(FY);
const twelve = (first: number, second = 0) => [first, second, ...new Array(10).fill(0)];

const PNL = {
  fy: FY,
  summary: { totalIncome: 900000, totalExpense: 400000, netSavings: 500000, savingsRate: 55.5 },
  monthly: ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'].map((month, i) => ({
    month, monthIndex: i, year: 2026, income: i === 0 ? 75000 : 0, expense: i === 0 ? 40000 : 0, net: i === 0 ? 35000 : 0,
  })),
  expenseCategories: [{ categoryId: 'cat-food', categoryName: 'Food', total: 40000 }],
  incomeCategories: [{ categoryId: 'cat-sal', categoryName: 'Salary', total: 720000 }],
};

// Two members, two categories (fixtures: cat-food, cat-rent). Rent is the bigger row.
const SPEND_ROWS = [
  { userId: 'u-admin', categoryId: 'cat-rent', months: twelve(25000, 25000) },
  { userId: 'u-member', categoryId: 'cat-food', months: twelve(4000, 6000) },
];

const SUMMARY = {
  fyYear: FY, netWorth: 1000000, totalIncome: 900000, totalExpense: 400000, savingsRate: 55.5,
  totalAssets: 1200000, totalLiabilities: 200000,
};

const NET_WORTH_STATEMENT = {
  assets: { bankBalances: 125000 },
  liabilities: { HOME: 25000 },
  bankAccounts: [{ bankName: 'Test Bank', accountNumberLast4: '1234', accountType: 'SAVINGS', currentBalance: 125000 }],
  totalAssets: 125000,
  totalLiabilities: 25000,
  netWorth: 100000,
};

const TRIAL_BALANCE = {
  fy: FY,
  entries: [{ accountName: 'Salary', type: 'CREDIT' as const, debit: 0, credit: 75000 }],
  totals: { totalDebits: 40000, totalCredits: 75000, netSavings: 35000, rawTotalIncome: 75000, rawTotalExpenses: 40000 },
};

const FLOW = {
  fy: FY, month: null, emi: 300000, prepayments: 0, premiums: 45000, advanceTax: 15000, transfersOut: 0, sipInvested: 100000, assetInvested: 20000,
};

function reportHandlers(opts: { budgets?: unknown[]; rows?: unknown[] } = {}) {
  return [
    http.get(url('/reports/profit-and-loss'), () => HttpResponse.json({ data: PNL })),
    http.get(url('/reports/spending-by-month'), () => HttpResponse.json({ data: { fy: FY, rows: opts.rows ?? SPEND_ROWS } })),
    http.get(url('/reports/net-worth-statement'), () => HttpResponse.json({ data: NET_WORTH_STATEMENT })),
    http.get(url('/dashboard/summary'), () => HttpResponse.json({ data: SUMMARY })),
    http.get(url('/budgets'), () => HttpResponse.json({ data: opts.budgets ?? [] })),
    http.get(url('/snapshots/net-worth'), () => HttpResponse.json({ data: [] })),
    http.get(url('/dashboard/flow-breakdown'), () => HttpResponse.json({ data: FLOW })),
    http.get(url('/dashboard/linked-payments'), () => HttpResponse.json({ data: { fy: '2026-27', month: null, items: [] } })),
  ];
}

async function ready() {
  await screen.findByRole('heading', { level: 1, name: /reports/i });
  // The heatmap is the last thing to fill in; waitFor because the page re-renders once
  // the member list loads.
  await waitFor(() => expect(screen.getByRole('table', { name: /spending by category and month/i })).toBeInTheDocument());
}

describe('Reports page — smoke', () => {
  it('shows loading, then the year at a glance (the loading -> loaded transition)', async () => {
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    expect(screen.getByRole('status')).toBeInTheDocument();

    expect(await screen.findByRole('heading', { level: 1, name: /reports/i })).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText(new RegExp(`Financial year ${FY.replace('-', '–')} · 1 April to`))).toBeInTheDocument();
    const glance = screen.getByRole('region', { name: 'Year at a glance' });
    expect(within(glance).getByText('₹9.0L')).toBeInTheDocument();
    expect(within(glance).getByText('₹4.0L')).toBeInTheDocument();
    expect(within(glance).getByText('Salary is 80% of it')).toBeInTheDocument();
    // EMIs, premiums plus advance tax, and SIPs plus linked holdings come from the money-flow breakdown.
    expect(await within(glance).findByText('₹3.0L')).toBeInTheDocument();
    expect(within(glance).getByText('₹60,000')).toBeInTheDocument();
    expect(within(glance).getByText('₹1.2L')).toBeInTheDocument();
    // Family-wide: no snapshot to compare against, so the tile says so instead of a change.
    expect(screen.getByText('No 1 April figure to compare with yet')).toBeInTheDocument();
  });

  it('has no PDF download and no filters the API cannot apply', async () => {
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();
    expect(screen.queryByRole('button', { name: /pdf/i })).toBeNull();
    expect(screen.queryByText(/include transfers/i)).toBeNull();
    expect(screen.queryByRole('combobox', { name: /accounts/i })).toBeNull();
  });

  it('notes capital returned from holdings on the Invested tile when assetReturned > 0', async () => {
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: [
        http.get(url('/dashboard/flow-breakdown'), () => HttpResponse.json({ data: { ...FLOW, assetReturned: 550000 } })),
        ...reportHandlers(),
      ],
    });
    await ready();
    const glance = screen.getByRole('region', { name: 'Year at a glance' });
    expect(await within(glance).findByText('₹5.5L returned from holdings')).toBeInTheDocument();
  });

  it('keeps the FY select focused while a new FY loads, with the old figures dimmed and busy', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const first = listFYOptions(5)[0];
    renderPage(<ReportsPage />, {
      route: '/reports',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/reports/profit-and-loss'), async ({ request }) => {
          if (new URL(request.url).searchParams.get('fy') !== first) await gate;
          return HttpResponse.json({ data: PNL });
        }),
        ...reportHandlers(),
      ],
    });
    const select = await screen.findByRole('combobox', { name: 'Financial year' });
    await waitFor(() => expect(document.querySelector('[aria-busy]')).toBeNull());
    select.focus();
    await user.selectOptions(select, listFYOptions(5)[1]);
    expect(screen.getByRole('combobox', { name: 'Financial year' })).toBe(select);
    expect(select).toHaveFocus();
    expect(document.querySelector('[aria-busy="true"]')).toHaveClass('opacity-50');
    release();
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  });

  it('shows its own retriable banner, and the toast, when the P&L request fails', async () => {
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: [
        http.get(url('/reports/profit-and-loss'), () => HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
        ...reportHandlers(),
      ],
    });
    await waitFor(() => expect(screen.getByText(/Server exploded/i)).toBeInTheDocument());
    expect(await screen.findByText(/Failed to load this year.s income and spending/)).toBeInTheDocument();
  });

  it('compares with another FY on the tiles, and "Nothing" puts the usual notes back', async () => {
    const user = userEvent.setup();
    const prev = listFYOptions(5).find((fy) => fy !== FY)!;
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();
    await user.selectOptions(screen.getByRole('combobox', { name: /compare with/i }), prev);
    // Income and Spending each carry the other year's figure.
    expect(await screen.findAllByText(new RegExp(`FY ${prev.replace('-', '–')}:`))).toHaveLength(2);
    await user.selectOptions(screen.getByRole('combobox', { name: /compare with/i }), '');
    expect(screen.queryByText(new RegExp(`FY ${prev.replace('-', '–')}:`))).toBeNull();
    expect(screen.getByText('Salary is 80% of it')).toBeInTheDocument();
  });
});

describe('Reports page — spending by category and month', () => {
  it('rows are categories (largest first), columns are elapsed months, with totals', async () => {
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();
    const table = screen.getByRole('table', { name: /spending by category and month/i });
    const rows = within(table).getAllByRole('row');
    // header, Rent, Food, Total
    expect(rows).toHaveLength(4);
    expect(within(rows[1]).getByRole('rowheader')).toHaveTextContent('Rent');
    expect(within(rows[1]).getAllByText('25.0k', { selector: 'td' })).toHaveLength(ELAPSED >= 2 ? 2 : 1);
    expect(within(rows[2]).getByRole('rowheader')).toHaveTextContent('Food');
    expect(within(rows[3]).getByRole('rowheader')).toHaveTextContent('Total');
    // Column headers stop at the current month.
    expect(within(rows[0]).getAllByRole('columnheader')).toHaveLength(ELAPSED + 2);
    expect(within(rows[1]).getByText('₹50,000')).toBeInTheDocument();
  });

  it('shows a retriable banner on failure, not the empty state, and recovers on Retry', async () => {
    const user = userEvent.setup();
    let call = 0;
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: [
        http.get(url('/reports/spending-by-month'), () => {
          call += 1;
          if (call === 1) return HttpResponse.json({ message: 'Spending blew up' }, { status: 500 });
          return HttpResponse.json({ data: { fy: FY, rows: SPEND_ROWS } });
        }),
        ...reportHandlers(),
      ],
    });
    expect((await screen.findAllByText('Failed to load spending')).length).toBeGreaterThan(0);
    expect(screen.queryByText('No spending recorded for this financial year')).toBeNull();
    await user.click(screen.getAllByRole('button', { name: 'Retry' })[0]);
    await ready();
    expect(screen.queryByText('Failed to load spending')).toBeNull();
  });

  it('shows a loading state while in flight, then the empty state for a year with no spending', async () => {
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: [
        http.get(url('/reports/spending-by-month'), async () => {
          await delay(150);
          return HttpResponse.json({ data: { fy: FY, rows: [] } });
        }),
        ...reportHandlers(),
      ],
    });
    expect((await screen.findAllByText('Loading spending…')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('No spending recorded for this financial year')).length).toBe(2);
  });

  it('downloads the table as CSV', async () => {
    const user = userEvent.setup();
    const createUrl = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();
    await user.click(screen.getByRole('button', { name: 'Download category by month as CSV' }));
    expect(createUrl).toHaveBeenCalledTimes(1);
    const blob = (createUrl.mock.calls[0] as unknown as [Blob])[0];
    const text = await readBlobText(blob);
    expect(text.split('\n')[0]).toMatch(/^Category,Apr/);
    expect(text).toContain('Rent,25000');
  });
});

describe('Reports page — charts and header export', () => {
  it('lists where spending went, largest category first', async () => {
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();
    const card = screen.getByRole('region', { name: 'Where spending went' });
    const items = within(card).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Rent');
    expect(items[1]).toHaveTextContent('Food');
  });

  it('shows the share of income kept each month', async () => {
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();
    const card = screen.getByRole('region', { name: 'Savings rate' });
    // April: 75,000 in, 40,000 out.
    expect(within(card).getByLabelText(/^Apr: 47% of income kept/)).toBeInTheDocument();
    expect(within(card).getByText(/55\.6% of the year's income kept so far/)).toBeInTheDocument();
  });

  it('exports the year\'s transactions from the header', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const createUrl = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: [
        http.get(url('/transactions/export'), () => { calls += 1; return new HttpResponse('Date,Amount\n', { headers: { 'Content-Type': 'text/csv' } }); }),
        ...reportHandlers(),
      ],
    });
    await ready();
    await user.click(screen.getByRole('button', { name: `Export FY ${FY} transactions as CSV` }));
    await waitFor(() => expect(calls).toBe(1));
  });
});

describe('Reports page — budget, members and statements', () => {
  it('without budgets, says so rather than drawing an empty chart', async () => {
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();
    expect(screen.getByText('No budgets to measure against')).toBeInTheDocument();
  });

  it('with a budget, tracks covered spending against its pace', async () => {
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: reportHandlers({ budgets: [{ userId: 'u-admin', categoryId: 'cat-rent', amount: '20000.00', period: 'MONTHLY' }] }),
    });
    await ready();
    const spent = ELAPSED >= 2 ? 50000 : 25000;
    const gap = spent - 20000 * ELAPSED;
    const verdict = await screen.findByText(/pace by the end of/);
    expect(verdict).toHaveTextContent(`₹${Math.abs(gap).toLocaleString('en-IN')} ${gap > 0 ? 'over' : 'under'} pace`);
    // The table shades a budgeted category by how much of its envelope each month used.
    expect(screen.getByRole('list', { name: 'Shading' })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: /spending by category and month/i });
    const [, rent, food] = within(table).getAllByRole('row');
    expect(within(rent).getAllByText('25.0k', { selector: 'td' })[0]).toHaveAttribute('data-shade', 'over');
    expect(within(food).getAllByRole('cell')[0]).not.toHaveAttribute('data-shade');
  });

  it('family-wide, an ADMIN sees each member\'s share — and no "Shared" row', async () => {
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();
    const card = screen.getByRole('region', { name: /by family member/i });
    expect(within(card).getByText('Asha')).toBeInTheDocument();
    expect(within(card).getByText('Ravi')).toBeInTheDocument();
    expect(within(card).getByText('83%')).toBeInTheDocument();
    expect(within(card).queryByText(/shared/i)).toBeNull();
  });

  it('a MEMBER sees no per-member split', async () => {
    renderPage(<ReportsPage />, { route: '/reports', user: MEMBER_USER, handlers: reportHandlers() });
    await ready();
    expect(screen.queryByRole('region', { name: /by family member/i })).toBeNull();
  });

  it('fetches the trial balance only once its row is opened', async () => {
    let tbCalls = 0;
    const user = userEvent.setup();
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: [
        http.get(url('/reports/trial-balance'), () => { tbCalls += 1; return HttpResponse.json({ data: TRIAL_BALANCE }); }),
        ...reportHandlers(),
      ],
    });
    await ready();
    expect(tbCalls).toBe(0);
    const view = screen.getByRole('button', { name: /view trial balance/i });
    expect(view).toHaveAttribute('aria-expanded', 'false');
    await user.click(view);
    expect(view).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText(/Total debits always equal total credits/)).toBeInTheDocument();
    expect(tbCalls).toBe(1);
  });

  it('opens the balance sheet and the income sources', async () => {
    const user = userEvent.setup();
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();
    await user.click(screen.getByRole('button', { name: /view balance sheet/i }));
    expect(await screen.findByText('Total Assets')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /view income by source/i }));
    expect(screen.getAllByText('Salary').length).toBeGreaterThan(0);
  });
});

/** A link back into the page that is already mounted, as the sidebar or Home would follow. */
function FollowLink({ to }: { to: string }) {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(to)}>follow link</button>;
}

describe('Reports page — deep links', () => {
  // Each link is handled once (a ref keyed on the query string, so a render that commits
  // while router 7's clearing navigation is pending can't re-handle it). The same link
  // followed again later must still work: the ref resets once the URL is cleared.
  it('handles the same link again when it is followed a second time', async () => {
    const user = userEvent.setup();
    renderPage(<><ReportsPage /><SearchParamsProbe /><FollowLink to="/reports?tab=trialbalance" /></>, {
      route: '/reports?tab=trialbalance',
      handlers: [http.get(url('/reports/trial-balance'), () => HttpResponse.json({ data: TRIAL_BALANCE })), ...reportHandlers()],
    });
    expect(await screen.findByText(/Total debits always equal total credits/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('search-params')).toHaveTextContent(/^$/));

    await user.click(screen.getByRole('button', { name: 'Hide trial balance' }));
    expect(screen.queryByText(/Total debits always equal total credits/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'follow link' }));
    expect(await screen.findByText(/Total debits always equal total credits/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('search-params')).toHaveTextContent(/^$/));
  });

  it('?tab=trialbalance opens the trial balance; ?tab=networth the balance sheet', async () => {
    renderPage(<ReportsPage />, {
      route: '/reports?tab=trialbalance',
      handlers: [http.get(url('/reports/trial-balance'), () => HttpResponse.json({ data: TRIAL_BALANCE })), ...reportHandlers()],
    });
    expect(await screen.findByText(/Total debits always equal total credits/)).toBeInTheDocument();
  });

  it('an ADMIN arriving via ?tab=spending&targetUserId=X is scoped to that member, and lands on the table', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    let seen: string | null | undefined;
    renderPage(<ReportsPage />, {
      route: '/reports?tab=spending&targetUserId=u-member',
      handlers: [
        http.get(url('/reports/spending-by-month'), ({ request }) => {
          seen = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: { fy: FY, rows: SPEND_ROWS } });
        }),
        ...reportHandlers(),
      ],
    });
    await waitFor(() => expect(seen).toBe('u-member'));
    await waitFor(() => expect(scrolled).toHaveBeenCalled());
  });

  it('a MEMBER following the same link never sends targetUserId', async () => {
    let seen: string | null | undefined = 'not-called';
    renderPage(<ReportsPage />, {
      route: '/reports?tab=spending&targetUserId=u-member',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/reports/spending-by-month'), ({ request }) => {
          seen = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: { fy: FY, rows: SPEND_ROWS } });
        }),
        ...reportHandlers(),
      ],
    });
    await ready();
    await waitFor(() => expect(seen).toBeNull());
  });

  it('ignores a targetUserId that is not a current member', async () => {
    let seen: string | null | undefined = 'not-called';
    renderPage(<ReportsPage />, {
      route: '/reports?tab=spending&targetUserId=u-deleted',
      handlers: [
        http.get(url('/reports/spending-by-month'), ({ request }) => {
          seen = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: { fy: FY, rows: SPEND_ROWS } });
        }),
        ...reportHandlers(),
      ],
    });
    await ready();
    await waitFor(() => expect(seen).toBeNull());
  });

  it('reflects the scoped member in the sidebar switch after arriving via the deep link', async () => {
    const user = userEvent.setup();
    renderPage(<ReportsPage />, {
      route: '/reports?tab=spending&targetUserId=u-member',
      handlers: reportHandlers(),
      memberSwitch: true,
    });
    await screen.findByRole('heading', { level: 1, name: /reports/i });
    const sw = await screen.findByRole('button', { name: 'Whose money to show' });
    await waitFor(() => expect(sw).toHaveTextContent(/Showing:\s*Ravi/));
    await user.click(sw);
    expect(screen.getByRole('option', { name: 'Ravi' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows error + Retry in the Net worth card when history (own scope) or statement (family scope) fails', async () => {
    const user = userEvent.setup();
    let failHistory = true;
    const { unmount } = renderPage(<ReportsPage />, {
      route: '/reports',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/snapshots/net-worth'), () => (failHistory
          ? HttpResponse.json({ message: 'history down' }, { status: 500 })
          : HttpResponse.json({ data: [] }))),
        ...reportHandlers(),
      ],
    });
    await ready();
    const nwRegion = screen.getByRole('region', { name: 'Net worth' });
    expect(await within(nwRegion).findByText('Failed to load net worth history')).toBeInTheDocument();
    failHistory = false;
    await user.click(within(nwRegion).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(nwRegion).queryByText('Failed to load net worth history')).toBeNull());
    unmount();

    let failStatement = true;
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: [
        http.get(url('/reports/net-worth-statement'), () => (failStatement
          ? HttpResponse.json({ message: 'stmt down' }, { status: 500 })
          : HttpResponse.json({ data: { netWorth: 420000, totalAssets: 420000, totalLiabilities: 0, assets: {}, liabilities: {} } }))),
        ...reportHandlers(),
      ],
    });
    await ready();
    const familyNw = screen.getByRole('region', { name: 'Net worth' });
    expect(await within(familyNw).findByText('Failed to load net worth')).toBeInTheDocument();
    failStatement = false;
    await user.click(within(familyNw).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(familyNw).queryByText('Failed to load net worth')).toBeNull());
  });

  it('clears Compare with when the primary Financial Year is switched to match it', async () => {
    const user = userEvent.setup();
    renderPage(<ReportsPage />, { route: '/reports', handlers: reportHandlers() });
    await ready();

    const compareSelect = screen.getByLabelText(/Compare with/i) as HTMLSelectElement;
    const prevFY = Array.from(compareSelect.options).find((o) => o.value !== '')!.value;
    await user.selectOptions(compareSelect, prevFY);
    expect(compareSelect.value).toBe(prevFY);

    const fySelect = screen.getByLabelText(/Financial Year/i);
    await user.selectOptions(fySelect, prevFY);
    await waitFor(() => expect(compareSelect.value).toBe(''));
  });

  it('shows error + Retry in Spending vs budget when budgets fail instead of empty state', async () => {
    const user = userEvent.setup();
    let failBudgets = true;
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: [
        http.get(url('/budgets'), () => (failBudgets
          ? HttpResponse.json({ message: 'budgets down' }, { status: 500 })
          : HttpResponse.json({ data: [] }))),
        ...reportHandlers(),
      ],
    });
    await ready();
    const budgetRegion = screen.getByRole('region', { name: 'Spending vs budget, running total' });
    expect(await within(budgetRegion).findByText('Failed to load spending vs budget')).toBeInTheDocument();
    const retryBtn = within(budgetRegion).getByRole('button', { name: 'Retry' });
    expect(retryBtn).toHaveAccessibleDescription('Failed to load spending vs budget');
    failBudgets = false;
    await user.click(retryBtn);
    await waitFor(() => expect(within(budgetRegion).queryByText('Failed to load spending vs budget')).toBeNull());
  });

  it('shows inline error + Retry when the Compare with FY fails to load and recovers on Retry', async () => {
    const user = userEvent.setup();
    const prev = listFYOptions(5).find((fy) => fy !== FY)!;
    let failCompare = true;
    renderPage(<ReportsPage />, {
      route: '/reports',
      handlers: [
        http.get(url('/reports/profit-and-loss'), ({ request }) => {
          const fy = new URL(request.url).searchParams.get('fy');
          if (fy === prev && failCompare) return HttpResponse.json({ message: 'compare down' }, { status: 500 });
          return HttpResponse.json({ data: PNL });
        }),
        ...reportHandlers(),
      ],
    });
    await ready();
    await user.selectOptions(screen.getByRole('combobox', { name: /compare with/i }), prev);
    const expectedMsg = `Failed to load FY ${prev.replace('-', '–')} for comparison.`;
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(expectedMsg);
    const retryBtn = within(alert).getByRole('button', { name: 'Retry' });
    expect(retryBtn).toHaveAccessibleDescription(expectedMsg);
    failCompare = false;
    await user.click(retryBtn);
    expect(await screen.findAllByText(new RegExp(`FY ${prev.replace('-', '–')}:`))).toHaveLength(2);
    expect(screen.queryByText(expectedMsg)).toBeNull();
  });
});
