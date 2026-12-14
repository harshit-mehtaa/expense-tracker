/**
 * Budgets page — the proving ground for the shared page smoke bar.
 *
 * The bar, applied identically to every page:
 *   1. mount at the real route, handlers resolving asynchronously
 *   2. assert the LOADING state is genuinely visible first
 *   3. await a LOADED SENTINEL — a string that only appears once fixture data lands —
 *      and assert the loading text is gone. NOT the <h1>: most pages render their h1
 *      unconditionally above the loading switch (here: h1 at Budgets.tsx:88, loading at
 *      :142), so awaiting the heading resolves while still loading and asserts nothing.
 *   4. assert one exact Indian-formatted money string
 *   5. zero console.error (React reports hook-order and update-during-render this way,
 *      without throwing)
 *   6. one interaction, and one all-500 case asserting the error TOAST — because a
 *      failed load renders "No budgets set up yet", byte-identical to the empty state
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import BudgetsPage from '@/pages/budgets/Budgets';
import { renderPage, failOnConsoleError, pickMember } from '../support/renderPage';
import { url } from '../support/handlers';
import { BUDGETS_VS_ACTUALS, MEMBER_USER } from '../support/fixtures';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';

failOnConsoleError();

/** Daily spending in budgeted categories: 28,260 over the first five days. */
const DAYS = [5000, 3000, 0, 10000, 10260, ...Array(26).fill(0)];
const dailyHandler = (seen: URLSearchParams[] = []) =>
  http.get(url('/dashboard/daily-spend'), ({ request }) => {
    const params = new URL(request.url).searchParams;
    seen.push(params);
    return HttpResponse.json({ data: { month: params.get('month'), days: DAYS, total: 28260 } });
  });

const budgetHandlers = (data: unknown = BUDGETS_VS_ACTUALS) => [
  http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data })),
  dailyHandler(),
];

describe('Budgets page — smoke', () => {
  it('shows loading, then renders budget data (the loading->loaded transition)', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: budgetHandlers() });

    // Leg 2: loading is genuinely the first paint.
    expect(screen.getByText(/Loading budgets/i)).toBeInTheDocument();

    // Leg 3: the sentinel only exists once data lands.
    expect(await screen.findByText('Food', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText(/Loading budgets/i)).toBeNull();

    // Leg 4: exact Indian formatting, lakh grouping included. Budgets are summary
    // figures, so they show whole rupees (the ledger keeps paise).
    const summary = screen.getByRole('region', { name: 'Budget summary' });
    expect(summary).toHaveTextContent(/budget₹1,25,000/);
    expect(summary).toHaveTextContent(/Spent( so far)?₹50,000/);
    expect(summary).toHaveTextContent('Left to spend₹75,000');
    // The same handler answers last month's recap too, so look inside the envelopes.
    const card = within(screen.getByRole('region', { name: /envelopes/ })).getByRole('article', { name: 'Food' });
    expect(card).toHaveTextContent('₹50,000 of ₹1,25,000');
    expect(within(card).getByText('40%')).toBeInTheDocument();
    expect(card).toHaveTextContent('₹75,000 left');
  });

  it('flags an over-spent budget with how far over it is, in the card and the summary', async () => {
    renderPage(<BudgetsPage />, {
      route: '/budgets',
      handlers: budgetHandlers([{ ...BUDGETS_VS_ACTUALS[0], actual: 140000, remaining: 0, pctUsed: 112 }]),
    });
    await screen.findByText('Food', { selector: 'p' });
    expect(screen.getByText('112%')).toHaveClass('text-danger-ink');
    expect(screen.getByText('₹15,000 over')).toHaveClass('text-danger-ink');
    expect(screen.getByRole('region', { name: 'Budget summary' })).toHaveTextContent('Over budget₹15,000');
    expect(within(screen.getByRole('article', { name: 'Food' })).getByText('Over')).toBeInTheDocument();
  });

  it('renders the page heading', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: budgetHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /budgets/i }),
    ).toBeInTheDocument();
  });

  it('renders the empty state when there are no budgets, with Set budgets offered', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: budgetHandlers([]), user: MEMBER_USER });
    expect(await screen.findByText(/No budgets set up yet/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set budgets' })).toBeEnabled();
  });

  it('a MEMBER opens Set budgets on the budgets they have', async () => {
    // MEMBER, not ADMIN: the button is gated on !isViewingFamilyWide, and an ADMIN with
    // no selected member IS viewing family-wide, so it is correctly absent for them.
    const user = userEvent.setup();
    renderPage(<BudgetsPage />, {
      route: '/budgets', handlers: budgetHandlers(), user: MEMBER_USER,
    });
    await screen.findByText('Food', { selector: 'p' });

    await user.click(screen.getByRole('button', { name: 'Set budgets' }));
    expect(await screen.findByRole('dialog', { name: 'Set budgets' })).toBeInTheDocument();
    expect(screen.getByLabelText('Food budget')).toHaveValue('125000');
  });

  it('an ADMIN viewing family-wide gets no create button', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: budgetHandlers(), memberSwitch: true });
    await screen.findByText('Food', { selector: 'p' });
    // Wait for the ADMIN state to exist before asserting a negative: the sidebar switch is a
    // button only once auth resolves as ADMIN (a member gets a plain label). Without it this
    // races the session restore and passes for the wrong reason.
    expect(await screen.findByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Everyone/);
    expect(screen.queryByRole('button', { name: 'Set budgets' })).toBeNull();
  });

  it('surfaces an error toast when the budgets request fails', async () => {
    renderPage(<BudgetsPage />, {
      route: '/budgets',
      handlers: [
        http.get(url('/budgets/vs-actuals'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
      ],
    });

    // The page itself renders the empty state on failure — indistinguishable from
    // "no budgets". The toast is the only signal that anything went wrong, so that is
    // what this asserts. It also covers lib/api.ts's api:error dispatch.
    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });
});

// ── The month view ───────────────────────────────────────────────────────────

const FOOD = BUDGETS_VS_ACTUALS[0];
const budget = (over: Record<string, unknown>) => ({ ...FOOD, ...over });

/** Answers by month, and records every request's query string. */
function byMonth(months: Record<string, unknown[]>, seen: URLSearchParams[] = [], daily: URLSearchParams[] = []) {
  return [
    dailyHandler(daily),
    http.get(url('/budgets/vs-actuals'), ({ request }) => {
      const params = new URL(request.url).searchParams;
      seen.push(params);
      return HttpResponse.json({ data: months[params.get('month') ?? ''] ?? [] });
    }),
  ];
}

describe('Budgets page — a month at a time', () => {
  // 5 Dec 2026 in IST, so the page opens on December 2026 in FY 2026-27.
  const TODAY = new Date('2026-12-05T06:30:00Z');
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TODAY);
  });
  afterEach(() => { vi.useRealTimers(); });

  const DECEMBER = [
    budget({ id: 'b-food', categoryId: 'cat-food', category: { id: 'cat-food', name: 'Groceries' }, amount: 18000, actual: 8420, remaining: 9580, pctUsed: 46.8 }),
    budget({ id: 'b-dine', categoryId: 'cat-dine', category: { id: 'cat-dine', name: 'Dining', parent: { id: 'cat-food-p', name: 'Food & drink' } }, amount: 12000, actual: 6150, remaining: 5850, pctUsed: 51.25 }),
    budget({ id: 'b-gift', categoryId: 'cat-gift', category: { id: 'cat-gift', name: 'Gifts' }, amount: 10000, actual: 0, remaining: 10000, pctUsed: 0 }),
    budget({ id: 'b-shop', categoryId: 'cat-shop', category: { id: 'cat-shop', name: 'Shopping' }, amount: 10000, actual: 13690, remaining: 0, pctUsed: 136.9 }),
    budget({
      id: 'b-travel', categoryId: 'cat-travel', category: { id: 'cat-travel', name: 'Travel' }, period: 'QUARTERLY',
      amount: 30000, actual: 9000, remaining: 21000, pctUsed: 30,
      periodStart: '2026-09-30T18:30:00.000Z', periodEnd: '2026-12-31T18:30:00.000Z',
    }),
  ];
  const NOVEMBER = [
    budget({ id: 'b-food', categoryId: 'cat-food', category: { id: 'cat-food', name: 'Groceries' }, amount: 18000, actual: 15700, remaining: 2300, pctUsed: 87 }),
    budget({ id: 'b-gift', categoryId: 'cat-gift', category: { id: 'cat-gift', name: 'Gifts' }, amount: 10000, actual: 22000, remaining: 0, pctUsed: 220 }),
    budget({ id: 'b-shop', categoryId: 'cat-shop', category: { id: 'cat-shop', name: 'Shopping' }, amount: 10000, actual: 18400, remaining: 0, pctUsed: 184 }),
    budget({ id: 'b-dine', categoryId: 'cat-dine', category: { id: 'cat-dine', name: 'Dining' }, amount: 12000, actual: 1000, remaining: 11000, pctUsed: 8 }),
    budget({ id: 'b-travel', categoryId: 'cat-travel', category: { id: 'cat-travel', name: 'Travel' }, period: 'QUARTERLY', amount: 30000, actual: 90000, remaining: 0, pctUsed: 300 }),
  ];
  const summary = () => screen.getByRole('region', { name: 'Budget summary' });
  const cardNames = () => within(screen.getByRole('region', { name: /[Ee]nvelopes/ })).getAllByText(/^(Groceries|Food & drink \/ Dining|Dining|Gifts|Shopping|Travel)$/, { selector: 'p' }).map((p) => p.textContent);

  it('opens on this month: asks for it, says how many days are left and what that leaves a day', async () => {
    const seen: URLSearchParams[] = [];
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER, '2026-11': NOVEMBER }, seen) });
    await screen.findByText('Groceries', { selector: 'p' });

    expect(screen.getByText('December 2026 · 26 days left')).toBeInTheDocument();
    expect(seen[0].get('month')).toBe('2026-12');
    expect(seen[0].get('fy')).toBe('2026-27');
    // Monthly budgets only: 8,420 + 6,150 + 0 + 13,690 of 18,000 + 12,000 + 10,000 + 10,000.
    expect(summary()).toHaveTextContent('December budget₹50,000');
    expect(summary()).toHaveTextContent('Spent so far₹28,260Day 5 of 31');
    // 21,740 left over 26 days.
    expect(summary()).toHaveTextContent('Left to spend₹21,740About ₹836 a day');
    // 28,260 in 5 days runs to 1,75,212 by the 31st.
    expect(summary()).toHaveTextContent('Month-end estimate₹1,75,212At the current pace');
    // Biggest spend first.
    expect(cardNames()).toEqual(['Shopping', 'Groceries', 'Food & drink / Dining', 'Gifts']);
  });

  it('shows monthly budgets by default; the quarterly one appears with "All budgets", with its quarter', async () => {
    const user = userEvent.setup();
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER, '2026-11': NOVEMBER }) });
    await screen.findByText('Groceries', { selector: 'p' });
    expect(screen.queryByText('Travel', { selector: 'p' })).toBeNull();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Show' }), 'ALL');
    expect(screen.getByText('Travel', { selector: 'p' })).toBeInTheDocument();
    // The whole family is showing, so whose budget it is follows.
    expect(screen.getByText('Quarterly · Oct–Dec · Asha')).toBeInTheDocument();
    expect(summary()).toHaveTextContent('Budgeted₹80,000All budgets');
    expect(summary()).toHaveTextContent('Over each budget’s own period');
    expect(summary()).not.toHaveTextContent('a day');
  });

  it('marks an untouched budget "Nothing yet" and an overspent one by how much', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER }) });
    await screen.findByText('Gifts', { selector: 'p' });
    expect(screen.getByText('Nothing yet')).toBeInTheDocument();
    expect(screen.getByText('₹3,690 over')).toHaveClass('text-danger-ink');
    expect(screen.getByText('137%')).toHaveClass('text-danger-ink');
    const pill = (name: string, label: string) => within(screen.getByRole('article', { name })).getByText(label);
    expect(pill('Gifts', 'Untouched')).toBeInTheDocument();
    expect(pill('Shopping', 'Over')).toBeInTheDocument();
    // 8,420 of 18,000 is 47% of the budget on day 5 of 31 (16%): well ahead of pace.
    expect(pill('Groceries', 'Ahead of pace')).toBeInTheDocument();
    // A tick marks today on every monthly envelope.
    expect(screen.getAllByTestId('today-tick')).toHaveLength(4);
  });

  it('draws the month so far against the budget, asking for budgeted spending only', async () => {
    const daily: URLSearchParams[] = [];
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER }, [], daily) });
    const burn = await screen.findByRole('region', { name: 'December so far' });
    expect(daily[0].get('month')).toBe('2026-12');
    expect(daily[0].get('budgeted')).toBe('true');
    expect(burn).toHaveTextContent('Cumulative spending against the ₹50,000 budget');
    // An even pace by day 5 is 8,065; 28,260 is 20,195 ahead of it.
    expect(screen.getByTestId('burn-summary')).toHaveTextContent(
      'Spending is ₹20,195 ahead of an even pace. At this pace December ends near ₹1,75,212, ₹1,25,212 over the budget.',
    );
    expect(within(burn).getByRole('img')).toHaveAccessibleName(
      'Spent ₹28,260 by day 5 of 31; an even pace would be ₹8,065; at this pace the month ends near ₹1,75,212 of ₹50,000.',
    );
  });

  it('refetches the burn-down when a transaction changes, with the envelopes', async () => {
    const seen: URLSearchParams[] = [];
    const { queryClient } = renderPage(<BudgetsPage />, {
      route: '/budgets',
      handlers: [http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data: BUDGETS_VS_ACTUALS })), dailyHandler(seen)],
    });
    await screen.findByRole('region', { name: /so far$/ });
    const before = seen.length;
    invalidateTransactionMutationCaches(queryClient);
    await waitFor(() => expect(seen.length).toBeGreaterThan(before));
  });

  it('says a slow month is under an even pace and what it leaves unspent', async () => {
    const slow = DECEMBER.map((b) => ({ ...b, actual: 0 }));
    renderPage(<BudgetsPage />, {
      route: '/budgets',
      handlers: [
        http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data: slow })),
        http.get(url('/dashboard/daily-spend'), () => HttpResponse.json({ data: { month: '2026-12', days: [1000, 0, 0, 0, 0], total: 1000 } })),
      ],
    });
    await screen.findByRole('region', { name: 'December so far' });
    expect(screen.getByTestId('burn-summary')).toHaveTextContent(
      'On day 5 an even pace would be ₹8,065, so spending is ₹7,065 under it. At this pace December ends near ₹6,200, leaving ₹43,800 unspent.',
    );
  });

  it('filters by group and to over-budget only, and Clear brings everything back', async () => {
    const user = userEvent.setup();
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER }) });
    await screen.findByText('Groceries', { selector: 'p' });
    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(clear).toBeDisabled();

    // A subcategory is grouped under its parent.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Group' }), 'Food & drink');
    expect(cardNames()).toEqual(['Food & drink / Dining']);

    await user.click(clear);
    await user.click(screen.getByRole('checkbox', { name: 'Over budget only' }));
    expect(cardNames()).toEqual(['Shopping']);
    expect(summary()).toHaveTextContent('Spent so far₹13,690');
    expect(summary()).toHaveTextContent('Over budget₹3,690137% of the budget');

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(cardNames()).toHaveLength(4);
  });

  it('drops the filters when another member is picked, whose groups may differ', async () => {
    const user = userEvent.setup();
    renderPage(<BudgetsPage />, { memberSwitch: true, route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER }) });
    await screen.findByText('Groceries', { selector: 'p' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Group' }), 'Food & drink');
    await user.click(screen.getByRole('checkbox', { name: 'Over budget only' }));

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Group' })).toHaveValue('all'));
    expect(screen.getByRole('checkbox', { name: 'Over budget only' })).not.toBeChecked();
  });

  it('says so when the filters hide every budget', async () => {
    const user = userEvent.setup();
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': [DECEMBER[0]] }) });
    await screen.findByText('Groceries', { selector: 'p' });
    await user.click(screen.getByRole('checkbox', { name: 'Over budget only' }));
    expect(screen.getByText('No budgets match these filters.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Groceries', { selector: 'p' })).toBeInTheDocument();
  });

  it('recaps last month: the biggest overspends first, monthly budgets only', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER, '2026-11': NOVEMBER }) });
    const recap = await screen.findByRole('region', { name: 'November recap' });
    expect(recap).toHaveTextContent('01/11/2026 to 30/11/2026');
    // 57,100 of 50,000.
    expect(recap).toHaveTextContent('Total spent₹57,100 of ₹50,000');
    expect(recap).toHaveTextContent('The month went ₹7,100 over budget overall, and 2 envelopes went over.');
    const over = within(recap).getAllByRole('listitem');
    expect(over).toHaveLength(2);
    expect(over[0]).toHaveTextContent('Gifts+₹12,000 overSpent ₹22,000 of ₹10,000.');
    expect(over[1]).toHaveTextContent('Shopping+₹8,400 over');
    const rows = within(within(recap).getByRole('table')).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([
      'EnvelopeBudgetSpentDifference',
      'Gifts₹10,000₹22,000+₹12,000',
      'Shopping₹10,000₹18,400+₹8,400',
      'Groceries₹18,000₹15,700−₹2,300',
      'Dining₹12,000₹1,000−₹11,000',
      'Total₹50,000₹57,100+₹7,100',
    ]);
    expect(within(recap).queryByText(/Travel/)).toBeNull();
    expect(within(recap).getByRole('link', { name: 'Full report' })).toHaveAttribute('href', '/reports');
    // Family-wide: no raising someone else's budget from here.
    expect(within(recap).queryByRole('button', { name: /Raise to/ })).toBeNull();
  });

  it('a member raises an overspent budget to what it cost, rounded up to the thousand', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const puts: Array<{ id: string; body: unknown }> = [];
    renderPage(<BudgetsPage />, {
      route: '/budgets',
      user: MEMBER_USER,
      handlers: [
        ...byMonth({ '2026-12': DECEMBER, '2026-11': NOVEMBER }),
        http.put(url('/budgets/:id'), async ({ params, request }) => {
          puts.push({ id: String(params.id), body: await request.json() });
          return HttpResponse.json({ data: {} });
        }),
      ],
    });
    const recap = await screen.findByRole('region', { name: 'November recap' });
    await user.click(within(recap).getByRole('button', { name: 'Raise to ₹22,000' }));
    await waitFor(() => expect(puts).toEqual([{ id: 'b-gift', body: { amount: 22000 } }]));
    expect(await screen.findByText('Budget raised to ₹22,000')).toBeInTheDocument();
  });

  it('a calm last month says nothing went over and offers no raise', async () => {
    const calm = NOVEMBER.slice(0, 1);
    renderPage(<BudgetsPage />, { route: '/budgets', user: MEMBER_USER, handlers: byMonth({ '2026-12': DECEMBER, '2026-11': calm }) });
    const recap = await screen.findByRole('region', { name: 'November recap' });
    expect(recap).toHaveTextContent('The month stayed ₹2,300 under budget overall, and no envelope went over.');
    expect(within(recap).queryByRole('listitem')).toBeNull();
  });

  it('a last month with nothing spent says so', async () => {
    const idle = NOVEMBER.slice(0, 1).map((b) => ({ ...b, actual: 0 }));
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER, '2026-11': idle }) });
    const recap = await screen.findByRole('region', { name: 'November recap' });
    expect(recap).toHaveTextContent('Nothing was spent against your monthly budgets in November.');
  });

  it('another month: asks for it, crossing into the previous FY, and drops the per-day figure', async () => {
    const user = userEvent.setup();
    const seen: URLSearchParams[] = [];
    renderPage(<BudgetsPage />, {
      route: '/budgets',
      handlers: byMonth({ '2026-12': DECEMBER, '2026-04': DECEMBER, '2026-03': NOVEMBER }, seen),
    });
    await screen.findByText('Groceries', { selector: 'p' });

    await user.selectOptions(screen.getByRole('combobox', { name: 'Month' }), '2026-04');
    expect(await screen.findByText('April 2026 · Finished')).toBeInTheDocument();
    await screen.findByRole('region', { name: 'March recap' });
    const april = seen.find((p) => p.get('month') === '2026-04')!;
    expect(april.get('fy')).toBe('2026-27');
    // March 2026 belongs to FY 2025-26: the backend rejects a month outside the FY sent.
    const march = seen.find((p) => p.get('month') === '2026-03')!;
    expect(march.get('fy')).toBe('2025-26');
    expect(summary()).toHaveTextContent('April budget₹50,000');
    expect(summary()).toHaveTextContent('Spent₹28,260Finished');
    expect(summary()).toHaveTextContent('Envelopes over1 of 4Shown first below');
    expect(summary()).not.toHaveTextContent('a day');
    // A month that has ended: the whole line, no projection, and no today tick.
    expect(await screen.findByRole('region', { name: 'April' })).toBeInTheDocument();
    expect(screen.getByTestId('burn-summary')).toHaveTextContent('April ended ₹21,740 under the budget.');
    expect(screen.queryByTestId('today-tick')).toBeNull();
  });

  it('skips the recap request when there are no monthly budgets', async () => {
    const seen: URLSearchParams[] = [];
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': [DECEMBER[4]] }, seen) });
    await screen.findByText('Travel', { selector: 'p' });
    expect(seen.map((p) => p.get('month'))).toEqual(['2026-12']);
    expect(screen.queryByRole('region', { name: /recap/ })).toBeNull();
    // The rules of the page sit under the envelopes' heading.
    expect(screen.getByRole('region', { name: 'Envelopes' })).toHaveTextContent('Refunds come off');
    // No monthly budget, so no burn-down.
    expect(screen.queryByTestId('burn-summary')).toBeNull();
  });
});
