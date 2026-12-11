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

failOnConsoleError();

const budgetHandlers = (data: unknown = BUDGETS_VS_ACTUALS) => [
  http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data })),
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
    expect(summary).toHaveTextContent('₹50,000of ₹1,25,000');
    expect(summary).toHaveTextContent('₹75,000 left');
    // The same handler answers last month's recap too, so look inside the cards.
    const cards = screen.getByRole('region', { name: 'Categories' });
    expect(within(cards).getByText('₹50,000 of ₹1,25,000')).toBeInTheDocument();
    expect(within(cards).getByText('40%')).toBeInTheDocument();
    expect(within(cards).getByText('₹75,000 left')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Spent by category' })).toHaveTextContent('Food');
  });

  it('flags an over-spent budget with how far over it is, in the card and the summary', async () => {
    renderPage(<BudgetsPage />, {
      route: '/budgets',
      handlers: budgetHandlers([{ ...BUDGETS_VS_ACTUALS[0], actual: 140000, remaining: 0, pctUsed: 112 }]),
    });
    await screen.findByText('Food', { selector: 'p' });
    expect(screen.getByText('112%')).toHaveClass('text-danger-ink');
    expect(screen.getByText('₹15,000 over')).toHaveClass('text-danger-ink');
    expect(screen.getByRole('region', { name: 'Budget summary' })).toHaveTextContent('₹15,000 over');
  });

  it('names the budget on its delete button, shown only while editing', async () => {
    const user = userEvent.setup();
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: budgetHandlers(), user: MEMBER_USER });
    await screen.findByText('Food', { selector: 'p' });
    expect(screen.queryByRole('button', { name: 'Delete Food budget' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Edit budgets' }));
    expect(screen.getByRole('button', { name: 'Delete Food budget' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('button', { name: 'Delete Food budget' })).toBeNull();
  });

  it('renders the page heading', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: budgetHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /budgets/i }),
    ).toBeInTheDocument();
  });

  it('renders the empty state when there are no budgets, with Add budget offered directly', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: budgetHandlers([]), user: MEMBER_USER });
    expect(await screen.findByText(/No budgets set up yet/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add budget/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit budgets' })).toBeNull();
  });

  it('a MEMBER can open the add-budget form', async () => {
    // MEMBER, not ADMIN: the create button is gated on !isViewingFamilyWide
    // (Budgets.tsx:116) and an ADMIN with no selected member IS viewing family-wide,
    // so the button is correctly absent for them.
    const user = userEvent.setup();
    renderPage(<BudgetsPage />, {
      route: '/budgets', handlers: budgetHandlers(), user: MEMBER_USER,
    });
    await screen.findByText('Food', { selector: 'p' });

    await user.click(await screen.findByRole('button', { name: 'Edit budgets' }));
    await user.click(screen.getByRole('button', { name: /add budget/i }));

    expect(await screen.findByRole('dialog', { name: 'Add budget' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Amount/i)).toBeInTheDocument();
  });

  it('an ADMIN viewing family-wide gets no create button', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: budgetHandlers(), memberSwitch: true });
    await screen.findByText('Food', { selector: 'p' });
    // Wait for the ADMIN state to exist before asserting a negative: the sidebar switch is a
    // button only once auth resolves as ADMIN (a member gets a plain label). Without it this
    // races the session restore and passes for the wrong reason.
    expect(await screen.findByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Everyone/);
    expect(screen.queryByRole('button', { name: /add budget/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit budgets' })).toBeNull();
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
function byMonth(months: Record<string, unknown[]>, seen: URLSearchParams[] = []) {
  return [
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
  const cardNames = () => screen.getAllByText(/^(Groceries|Food & drink \/ Dining|Dining|Gifts|Shopping|Travel)$/, { selector: 'p' }).map((p) => p.textContent);

  it('opens on this month: asks for it, says how many days are left and what that leaves a day', async () => {
    const seen: URLSearchParams[] = [];
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER, '2026-11': NOVEMBER }, seen) });
    await screen.findByText('Groceries', { selector: 'p' });

    expect(screen.getByText('December 2026 · 26 days left')).toBeInTheDocument();
    expect(seen[0].get('month')).toBe('2026-12');
    expect(seen[0].get('fy')).toBe('2026-27');
    // Monthly budgets only: 8,420 + 6,150 + 0 + 13,690 of 18,000 + 12,000 + 10,000 + 10,000.
    expect(summary()).toHaveTextContent('Spent this month');
    expect(summary()).toHaveTextContent('₹28,260of ₹50,000');
    // 21,740 left over 26 days.
    expect(summary()).toHaveTextContent('₹21,740 left · about ₹836 a day');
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
    expect(summary()).toHaveTextContent('Spent against budgets');
    expect(summary()).not.toHaveTextContent('a day');
  });

  it('marks an untouched budget "Nothing yet" and an overspent one by how much', async () => {
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': DECEMBER }) });
    await screen.findByText('Gifts', { selector: 'p' });
    expect(screen.getByText('Nothing yet')).toBeInTheDocument();
    expect(screen.getByText('₹3,690 over')).toHaveClass('text-danger-ink');
    expect(screen.getByText('137%')).toHaveClass('text-danger-ink');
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
    expect(summary()).toHaveTextContent('₹13,690of ₹10,000');
    expect(summary()).toHaveTextContent('₹3,690 over');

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
    const rows = within(recap).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Gifts₹22,000 of ₹10,000+₹12,000 over');
    expect(rows[1]).toHaveTextContent('Shopping₹18,400 of ₹10,000+₹8,400 over');
    expect(rows[2]).toHaveTextContent('Groceries₹15,700 of ₹18,000₹2,300 under');
    expect(within(recap).queryByText(/Travel/)).toBeNull();
    expect(within(recap).getByRole('link', { name: 'Full report' })).toHaveAttribute('href', '/reports');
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
    expect(summary()).toHaveTextContent('Spent in April');
    expect(summary()).not.toHaveTextContent('a day');
  });

  it('skips the recap request when there are no monthly budgets', async () => {
    const seen: URLSearchParams[] = [];
    renderPage(<BudgetsPage />, { route: '/budgets', handlers: byMonth({ '2026-12': [DECEMBER[4]] }, seen) });
    await screen.findByText('Travel', { selector: 'p' });
    expect(seen.map((p) => p.get('month'))).toEqual(['2026-12']);
    expect(screen.queryByRole('region', { name: /recap/ })).toBeNull();
    expect(screen.getByRole('region', { name: 'How budgets work here' })).toBeInTheDocument();
  });
});
