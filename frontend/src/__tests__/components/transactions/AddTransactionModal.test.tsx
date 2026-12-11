/**
 * AddTransactionModal — extracted from Transactions.tsx (Task 6 of the Dashboard
 * improvement series) so Dashboard's new quick-add buttons and Transactions.tsx's
 * existing "Add Transaction" flow share one implementation, not two copies.
 *
 * The `defaultType` prop is the actual new behavior this extraction adds — omitting it
 * (as Transactions.tsx's own call site does) must still default to EXPENSE, unchanged
 * from before the extraction.
 *
 * Amount/Type/Payment-Mode/Bank-Account fields have no htmlFor/id label association
 * (pre-existing, unchanged by this extraction — out of scope to fix here), so tests
 * query by the `name` attribute react-hook-form's `register()` sets, via `container`,
 * rather than `getByLabelText`.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { AddTransactionModal } from '@/components/transactions/AddTransactionModal';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { CATEGORIES, ACCOUNTS } from '../../support/fixtures';
import type { BudgetActualItem } from '@/hooks/useBudgetsVsActuals';

failOnConsoleError();

const formHandlers = () => [
  http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
  http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
  http.get(url('/loans'), () => HttpResponse.json({ data: [] })),
];

async function fillMinimalForm(user: ReturnType<typeof userEvent.setup>, container: HTMLElement) {
  await user.type(screen.getByPlaceholderText(/swiggy order/i), 'Test transaction');
  const amountInput = container.querySelector('input[name="amount"]') as HTMLInputElement;
  await user.type(amountInput, '500');
}

describe('AddTransactionModal', () => {
  it('defaults to EXPENSE when defaultType is omitted (Transactions.tsx\'s own call site)', async () => {
    const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
      route: '/', handlers: formHandlers(),
    });
    await screen.findByPlaceholderText(/swiggy order/i);

    const typeSelect = container.querySelector('select[name="type"]') as HTMLSelectElement;
    expect(typeSelect.value).toBe('EXPENSE');
  });

  it('pre-selects INCOME when defaultType="INCOME" (Dashboard\'s new "Add Income" shortcut)', async () => {
    const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} defaultType="INCOME" />, {
      route: '/', handlers: formHandlers(),
    });
    await screen.findByPlaceholderText(/swiggy order/i);

    const typeSelect = container.querySelector('select[name="type"]') as HTMLSelectElement;
    expect(typeSelect.value).toBe('INCOME');
    // Category list is filtered to INCOME categories once the /categories query settles.
    expect(await screen.findByRole('option', { name: 'Salary' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Food' })).toBeNull();
  });

  it('fills amount, description and type from a quick-add prefill, and submits the amount as a number', async () => {
    const user = userEvent.setup();
    let body: Record<string, unknown> | undefined;
    const { container } = renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} prefill={{ amount: '450', description: 'swiggy dinner', type: 'EXPENSE' }} />,
      {
        route: '/',
        handlers: [...formHandlers(), http.post(url('/transactions'), async ({ request }) => {
          body = await request.json() as Record<string, unknown>;
          return HttpResponse.json({ data: {} });
        })],
      },
    );
    expect(await screen.findByPlaceholderText(/swiggy order/i)).toHaveValue('swiggy dinner');
    expect(container.querySelector('input[name="amount"]')).toHaveValue(450);
    expect((container.querySelector('select[name="type"]') as HTMLSelectElement).value).toBe('EXPENSE');
    await user.click(screen.getByRole('button', { name: 'Add Transaction' }));
    await waitFor(() => expect(body).toMatchObject({ amount: 450, description: 'swiggy dinner', type: 'EXPENSE' }));
  });

  it('an empty prefill falls back to the defaults', async () => {
    const { container } = renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} defaultType="INCOME" prefill={{}} />,
      { route: '/', handlers: formHandlers() },
    );
    expect(await screen.findByPlaceholderText(/swiggy order/i)).toHaveValue('');
    expect((container.querySelector('select[name="type"]') as HTMLSelectElement).value).toBe('INCOME');
  });

  it('category dropdown re-filters when the type is switched', async () => {
    const user = userEvent.setup();
    const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} defaultType="INCOME" />, {
      route: '/', handlers: formHandlers(),
    });
    await screen.findByPlaceholderText(/swiggy order/i);

    const typeSelect = container.querySelector('select[name="type"]') as HTMLSelectElement;
    await screen.findByRole('option', { name: 'Salary' }); // wait for /categories to settle first
    await user.selectOptions(typeSelect, 'EXPENSE');

    expect(screen.getByRole('option', { name: 'Food' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Rent' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Salary' })).toBeNull();
  });

  it('invalidates dashboard/report-spending/profit-and-loss on success, not just transactions/loans/budgets', async () => {
    const user = userEvent.setup();
    const { container, queryClient } = renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} defaultType="INCOME" />,
      {
        route: '/',
        handlers: [...formHandlers(), http.post(url('/transactions'), () => HttpResponse.json({ data: {} }))],
      },
    );
    await screen.findByPlaceholderText(/swiggy order/i);
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await fillMinimalForm(user, container);
    await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

    await waitFor(() => {
      for (const key of ['transactions', 'loans', 'budgets', 'budgets-actuals', 'dashboard', 'profit-and-loss', 'report-spending', 'accounts']) {
        expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
      }
    });
  });

  it('sends targetUserId as a query param when provided', async () => {
    const user = userEvent.setup();
    let seenParams: URLSearchParams | null = null;
    const { container } = renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} targetUserId="u-member" />,
      {
        route: '/',
        handlers: [
          ...formHandlers(),
          http.post(url('/transactions'), ({ request }) => {
            seenParams = new URL(request.url).searchParams;
            return HttpResponse.json({ data: {} });
          }),
        ],
      },
    );
    await screen.findByPlaceholderText(/swiggy order/i);

    await fillMinimalForm(user, container);
    await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

    await waitFor(() => expect(seenParams?.get('targetUserId')).toBe('u-member'));
  });

  it('the minimal quick-add path (description + amount only) never sends empty-string cuid/enum fields', async () => {
    // The backend's Zod schema types categoryId/bankAccountId/transferToAccountId as
    // `.cuid().optional()` and paymentMode as `.enum().optional()` — all four accept
    // `undefined` but reject `''`. The <select>s' "— None —"/"— Select —" options have
    // value="", so submitting the FASTEST possible path (the whole point of a quick-add
    // button) without touching any dropdown must not send those as empty strings, or
    // the backend 422s and the feature's primary use case is broken.
    const user = userEvent.setup();
    let seenBody: Record<string, unknown> | null = null;
    const { container } = renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />,
      {
        route: '/',
        handlers: [
          ...formHandlers(),
          http.post(url('/transactions'), async ({ request }) => {
            seenBody = (await request.json()) as Record<string, unknown>;
            return HttpResponse.json({ data: {} });
          }),
        ],
      },
    );
    await screen.findByPlaceholderText(/swiggy order/i);

    await fillMinimalForm(user, container);
    await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

    await waitFor(() => expect(seenBody).not.toBeNull());
    expect(seenBody!.categoryId).toBeUndefined();
    expect(seenBody!.bankAccountId).toBeUndefined();
    expect(seenBody!.paymentMode).toBeUndefined();
    expect(seenBody!.transferToAccountId).toBeUndefined();
  });

  describe('rule-based auto-categorization (category left blank)', () => {
    const FOOD_BUDGET: BudgetActualItem = {
      id: 'b-1', userId: 'u-admin', categoryId: 'cat-food', amount: 1000, period: 'MONTHLY', fyYear: null,
      category: { id: 'cat-food', name: 'Food', color: null, icon: null },
      actual: 900, remaining: 100, pctUsed: 90,
    };

    function renderWithServerCategory(created: Record<string, unknown>, budgetActuals: BudgetActualItem[] = []) {
      return renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={budgetActuals} />, {
        route: '/',
        handlers: [...formHandlers(), http.post(url('/transactions'), () => HttpResponse.json({ data: created }))],
      });
    }

    it('shows a hint that a blank category may be auto-assigned', async () => {
      renderWithServerCategory({});
      expect(await screen.findByText('Leave blank to auto-assign using matching rules.')).toBeInTheDocument();
    });

    it('hides that hint for a TRANSFER, which is never categorized', async () => {
      const user = userEvent.setup();
      const { container } = renderWithServerCategory({});
      await screen.findByText('Leave blank to auto-assign using matching rules.');
      await user.selectOptions(container.querySelector('select[name="type"]') as HTMLSelectElement, 'TRANSFER');
      expect(screen.queryByText('Leave blank to auto-assign using matching rules.')).toBeNull();
    });

    it('names the category the server auto-assigned in the success toast', async () => {
      const user = userEvent.setup();
      const { container } = renderWithServerCategory({ categoryId: 'cat-food', category: { name: 'Food' } });
      await screen.findByPlaceholderText(/swiggy order/i);

      await fillMinimalForm(user, container);
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

      expect(await screen.findByText('Auto-categorized as Food')).toBeInTheDocument();
    });

    it('says so when the row fell inside a statement balance, which kept its figure', async () => {
      const user = userEvent.setup();
      const { container } = renderWithServerCategory({
        categoryId: null,
        statementBalancesKept: [{
          accountId: 'acc-1', bankName: 'ICICI', statementBalance: '900', statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance: '900',
        }],
      });
      await screen.findByPlaceholderText(/swiggy order/i);

      await fillMinimalForm(user, container);
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

      expect(await screen.findByText('Statement balance kept')).toBeInTheDocument();
      expect(screen.getByText(/ICICI still shows the ₹900\.00 you entered for 30\/11\/2026/)).toBeInTheDocument();
    });

    it('runs the budget check against the auto-assigned category (the server response, not the empty form value)', async () => {
      const user = userEvent.setup();
      const { container } = renderWithServerCategory(
        { userId: 'u-admin', categoryId: 'cat-food', category: { name: 'Food' } },
        [FOOD_BUDGET],
      );
      await screen.findByPlaceholderText(/swiggy order/i);

      await fillMinimalForm(user, container); // ₹500 on top of ₹900 of a ₹1000 budget
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

      expect(await screen.findByText('Budget exceeded: Food')).toBeInTheDocument();
    });

    it('checks the budget only for an expense dated inside the period its spending covers', async () => {
      const user = userEvent.setup();
      const DECEMBER_FOOD: BudgetActualItem = {
        ...FOOD_BUDGET, periodStart: '2026-11-30T18:30:00.000Z', periodEnd: '2026-12-31T18:30:00.000Z',
      };
      const { container } = renderWithServerCategory({ userId: 'u-admin', categoryId: 'cat-food', category: { name: 'Food' } }, [DECEMBER_FOOD]);
      await screen.findByPlaceholderText(/swiggy order/i);

      await fillMinimalForm(user, container);
      // 30 Nov: last month, so December's ₹900 is not what it adds to.
      fireEvent.change(container.querySelector('input[name="date"]')!, { target: { value: '2026-11-30' } });
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

      expect(await screen.findByText('Transaction added')).toBeInTheDocument();
      expect(screen.queryByText(/Budget exceeded/)).toBeNull();
    });

    it('still warns for an expense on the first day of the period', async () => {
      const user = userEvent.setup();
      const DECEMBER_FOOD: BudgetActualItem = {
        ...FOOD_BUDGET, periodStart: '2026-11-30T18:30:00.000Z', periodEnd: '2026-12-31T18:30:00.000Z',
      };
      const { container } = renderWithServerCategory({ userId: 'u-admin', categoryId: 'cat-food', category: { name: 'Food' } }, [DECEMBER_FOOD]);
      await screen.findByPlaceholderText(/swiggy order/i);

      await fillMinimalForm(user, container);
      fireEvent.change(container.querySelector('input[name="date"]')!, { target: { value: '2026-12-01' } });
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

      expect(await screen.findByText('Budget exceeded: Food')).toBeInTheDocument();
    });

    it('checks only the budgets of the person the expense belongs to', async () => {
      const user = userEvent.setup();
      // Whole-family view: the list holds Ravi's Food budget too, already over.
      const RAVI_FOOD: BudgetActualItem = { ...FOOD_BUDGET, id: 'b-2', userId: 'u-member', actual: 5000 };
      const ASHA_FOOD: BudgetActualItem = { ...FOOD_BUDGET, actual: 0 };
      const { container } = renderWithServerCategory(
        { userId: 'u-admin', categoryId: 'cat-food', category: { name: 'Food' } },
        [RAVI_FOOD, ASHA_FOOD],
      );
      await screen.findByPlaceholderText(/swiggy order/i);

      await fillMinimalForm(user, container); // ₹500 of Asha's ₹1000: 50%, no warning
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

      expect(await screen.findByText('Transaction added')).toBeInTheDocument();
      expect(screen.queryByText(/Budget (exceeded|warning)/)).toBeNull();
    });

    it('warns for every budget of that person the expense tips, e.g. monthly and quarterly', async () => {
      const user = userEvent.setup();
      const QUARTER_FOOD: BudgetActualItem = { ...FOOD_BUDGET, id: 'b-3', period: 'QUARTERLY', amount: 3000, actual: 2000 };
      const { container } = renderWithServerCategory(
        { userId: 'u-admin', categoryId: 'cat-food', category: { name: 'Food' } },
        [FOOD_BUDGET, QUARTER_FOOD],
      );
      await screen.findByPlaceholderText(/swiggy order/i);

      await fillMinimalForm(user, container); // monthly 1400/1000 over; quarterly 2500/3000 = 83%
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

      expect(await screen.findByText('Budget exceeded: Food')).toBeInTheDocument();
      expect(screen.getByText('Budget warning: Food')).toBeInTheDocument();
    });

    it('says nothing about auto-categorization when no rule matched', async () => {
      const user = userEvent.setup();
      const { container } = renderWithServerCategory({ categoryId: null, category: null });
      await screen.findByPlaceholderText(/swiggy order/i);

      await fillMinimalForm(user, container);
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

      expect(await screen.findByText('Transaction added')).toBeInTheDocument();
      expect(screen.queryByText(/Auto-categorized as/)).toBeNull();
    });

    it('does not claim auto-categorization when the user picked the category themselves', async () => {
      const user = userEvent.setup();
      const { container } = renderWithServerCategory({ categoryId: 'cat-rent', category: { name: 'Rent' } });
      await screen.findByRole('option', { name: 'Rent' });

      await fillMinimalForm(user, container);
      await user.selectOptions(screen.getByLabelText('Category (optional)'), 'cat-rent');
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

      expect(await screen.findByText('Transaction added')).toBeInTheDocument();
      expect(screen.queryByText(/Auto-categorized as/)).toBeNull();
    });
  });

  it('omits targetUserId entirely when none is provided (not even as an empty string)', async () => {
    const user = userEvent.setup();
    let seenParams: URLSearchParams | null = null;
    const { container } = renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />,
      {
        route: '/',
        handlers: [
          ...formHandlers(),
          http.post(url('/transactions'), ({ request }) => {
            seenParams = new URL(request.url).searchParams;
            return HttpResponse.json({ data: {} });
          }),
        ],
      },
    );
    await screen.findByPlaceholderText(/swiggy order/i);

    await fillMinimalForm(user, container);
    await user.click(screen.getByRole('button', { name: 'Add Transaction' }));

    await waitFor(() => expect(seenParams).not.toBeNull());
    expect(seenParams!.has('targetUserId')).toBe(false);
  });

  describe('fills in from the merchant\'s history', () => {
    type Sug = { categoryId: string | null; categorySource: 'rule' | 'memory' | null; paymentMode: string | null; tags: string[] };
    const NONE: Sug = { categoryId: null, categorySource: null, paymentMode: null, tags: [] };
    /** Answers per description; records every request. */
    function suggest(byDescription: Record<string, Sug>, seen: URLSearchParams[] = []) {
      return http.get(url('/transactions/suggest'), ({ request }) => {
        const params = new URL(request.url).searchParams;
        seen.push(params);
        return HttpResponse.json({ data: byDescription[params.get('description')!] ?? NONE });
      });
    }
    const SWIGGY: Sug = { categoryId: 'cat-food', categorySource: 'memory', paymentMode: 'UPI', tags: ['food', 'work'] };
    const fields = (c: HTMLElement) => ({
      category: c.querySelector('select[name="categoryId"]') as HTMLSelectElement,
      mode: c.querySelector('select[name="paymentMode"]') as HTMLSelectElement,
      tags: c.querySelector('input[name="tags"]') as HTMLInputElement,
    });

    it('fills category, payment mode and tags, says so, and submits them', async () => {
      let posted: any;
      const user = userEvent.setup();
      const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
        route: '/',
        handlers: [
          ...formHandlers(),
          suggest({ Swiggy: SWIGGY }),
          http.post(url('/transactions'), async ({ request }) => {
            posted = await request.json();
            return HttpResponse.json({ data: { id: 't1' } }, { status: 201 });
          }),
        ],
      });
      await screen.findByRole('option', { name: 'Food' });
      await user.type(screen.getByPlaceholderText(/swiggy order/i), 'Swiggy');
      const f = fields(container);
      await waitFor(() => expect(f.category).toHaveValue('cat-food'));
      expect(f.mode).toHaveValue('UPI');
      expect(f.tags).toHaveValue('food, work');
      expect(screen.getAllByText('Filled from your history')).toHaveLength(3);

      await user.type(container.querySelector('input[name="amount"]') as HTMLInputElement, '450');
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));
      await waitFor(() => expect(posted).toBeDefined());
      expect(posted).toMatchObject({ categoryId: 'cat-food', paymentMode: 'UPI', tags: ['food', 'work'] });
      // Saved as learned, so these rows do not vote for themselves next time.
      expect(posted).toMatchObject({ learnedTags: ['food', 'work'], categoryLearned: true });
    });

    /** Types a Swiggy row, lets history fill it, runs `adjust`, submits; returns the body. */
    async function submitSwiggy(sug: Sug, adjust: (f: ReturnType<typeof fields>, user: ReturnType<typeof userEvent.setup>) => Promise<void>) {
      let posted: any;
      const user = userEvent.setup();
      const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
        route: '/',
        handlers: [
          ...formHandlers(),
          suggest({ Swiggy: sug }),
          http.post(url('/transactions'), async ({ request }) => {
            posted = await request.json();
            return HttpResponse.json({ data: { id: 't1' } }, { status: 201 });
          }),
        ],
      });
      await screen.findByRole('option', { name: 'Food' });
      await user.type(screen.getByPlaceholderText(/swiggy order/i), 'Swiggy');
      const f = fields(container);
      await waitFor(() => expect(f.mode).toHaveValue(sug.paymentMode ?? ''));
      await adjust(f, user);
      await user.type(container.querySelector('input[name="amount"]') as HTMLInputElement, '450');
      await user.click(screen.getByRole('button', { name: 'Add Transaction' }));
      await waitFor(() => expect(posted).toBeDefined());
      return posted;
    }

    it('values the user changed are theirs, not learned', async () => {
      const posted = await submitSwiggy(SWIGGY, async (f, user) => {
        await user.type(f.tags, ', weekly');
        await user.selectOptions(f.category, 'cat-rent');
      });
      expect(posted).toMatchObject({ tags: ['food', 'work', 'weekly'], learnedTags: [], categoryId: 'cat-rent', categoryLearned: false });
    });

    it('a category set by a rule is not marked as learned from history', async () => {
      const posted = await submitSwiggy({ ...SWIGGY, categorySource: 'rule' }, async () => {});
      expect(posted).toMatchObject({ categoryId: 'cat-food', categoryLearned: false, learnedTags: ['food', 'work'] });
    });

    it('nothing is learned when history had nothing to fill', async () => {
      const posted = await submitSwiggy(NONE, async () => {});
      expect(posted).toMatchObject({ tags: [], learnedTags: [], categoryLearned: false });
    });

    it('never overwrites what the user chose, even a field set back to blank', async () => {
      const user = userEvent.setup();
      const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
        route: '/', handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })],
      });
      await screen.findByRole('option', { name: 'Food' });
      const f = fields(container);
      await user.selectOptions(f.mode, 'CARD');
      await user.selectOptions(f.category, 'cat-rent');
      await user.selectOptions(f.category, '');
      await user.type(screen.getByPlaceholderText(/swiggy order/i), 'Swiggy');
      await waitFor(() => expect(f.tags).toHaveValue('food, work'));
      expect(f.mode).toHaveValue('CARD');
      expect(f.category).toHaveValue('');
      expect(screen.getAllByText('Filled from your history')).toHaveLength(1);
    });

    it('takes back its own fill when the description moves to a merchant with no history', async () => {
      const user = userEvent.setup();
      const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
        route: '/', handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })],
      });
      await screen.findByRole('option', { name: 'Food' });
      const input = screen.getByPlaceholderText(/swiggy order/i);
      await user.type(input, 'Swiggy');
      const f = fields(container);
      await waitFor(() => expect(f.mode).toHaveValue('UPI'));
      await user.clear(input);
      await user.type(input, 'Zomato');
      await waitFor(() => expect(f.mode).toHaveValue(''));
      expect(f.category).toHaveValue('');
      expect(f.tags).toHaveValue('');
      expect(screen.queryByText('Filled from your history')).toBeNull();
    });

    it('labels a category that came from a rule, and asks for the member being added for', async () => {
      const seen: URLSearchParams[] = [];
      const user = userEvent.setup();
      const { container } = renderPage(
        <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} targetUserId="member-2" />,
        {
          route: '/',
          handlers: [...formHandlers(), suggest({ Rent: { ...NONE, categoryId: 'cat-rent', categorySource: 'rule' } }, seen)],
        },
      );
      await screen.findByRole('option', { name: 'Rent' });
      await user.type(screen.getByPlaceholderText(/swiggy order/i), 'Rent');
      await waitFor(() => expect(fields(container).category).toHaveValue('cat-rent'));
      expect(screen.getByText('Set by your category rule')).toBeInTheDocument();
      expect(seen.at(-1)!.get('targetUserId')).toBe('member-2');
      expect(seen.at(-1)!.get('type')).toBe('EXPENSE');
    });

    it('re-suggests for the new type, ignores a category of the wrong type, and skips transfers', async () => {
      const seen: URLSearchParams[] = [];
      const user = userEvent.setup();
      const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
        route: '/',
        handlers: [
          ...formHandlers(),
          http.get(url('/transactions/suggest'), ({ request }) => {
            const params = new URL(request.url).searchParams;
            seen.push(params);
            // Food is an expense category: never applied to an income.
            return HttpResponse.json({ data: { ...NONE, categoryId: params.get('type') === 'INCOME' ? 'cat-food' : 'cat-rent', categorySource: 'memory' } });
          }),
        ],
      });
      await screen.findByRole('option', { name: 'Food' });
      await user.type(screen.getByPlaceholderText(/swiggy order/i), 'Acme');
      const f = fields(container);
      await waitFor(() => expect(f.category).toHaveValue('cat-rent'));

      const type = container.querySelector('select[name="type"]') as HTMLSelectElement;
      await user.selectOptions(type, 'INCOME');
      await waitFor(() => expect(seen.at(-1)!.get('type')).toBe('INCOME'));
      expect(f.category).toHaveValue('');

      const before = seen.length;
      await user.selectOptions(type, 'TRANSFER');
      await user.type(screen.getByPlaceholderText(/swiggy order/i), ' corp');
      // Past the 400 ms debounce: a transfer never asks.
      await act(() => new Promise((r) => setTimeout(r, 500)));
      expect(seen.length).toBe(before);
    });

    it('takes back its fill when the description is cleared, so the last merchant\'s values are not saved', async () => {
      const user = userEvent.setup();
      const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
        route: '/', handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })],
      });
      await screen.findByRole('option', { name: 'Food' });
      const input = screen.getByPlaceholderText(/swiggy order/i);
      await user.type(input, 'Swiggy');
      const f = fields(container);
      await waitFor(() => expect(f.tags).toHaveValue('food, work'));
      await user.clear(input);
      await waitFor(() => expect(f.tags).toHaveValue(''));
      expect(f.mode).toHaveValue('');
      expect(f.category).toHaveValue('');
    });

    it('ignores a slow answer for an earlier description', async () => {
      const user = userEvent.setup();
      const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
        route: '/',
        handlers: [
          http.get(url('/transactions/suggest'), async ({ request }) => {
            const d = new URL(request.url).searchParams.get('description');
            if (d === 'Uber') {
              await new Promise((r) => setTimeout(r, 700));
              return HttpResponse.json({ data: { ...NONE, paymentMode: 'CARD', tags: ['travel'] } });
            }
            return HttpResponse.json({ data: d === 'Swiggy' ? SWIGGY : NONE });
          }),
          ...formHandlers(),
        ],
      });
      await screen.findByRole('option', { name: 'Food' });
      const input = screen.getByPlaceholderText(/swiggy order/i);
      await user.type(input, 'Uber');
      await act(() => new Promise((r) => setTimeout(r, 450))); // Uber's request is out
      await user.clear(input);
      await user.type(input, 'Swiggy');
      const f = fields(container);
      await waitFor(() => expect(f.tags).toHaveValue('food, work'));
      await act(() => new Promise((r) => setTimeout(r, 600))); // Uber's answer arrives now
      expect(f.tags).toHaveValue('food, work');
      expect(f.mode).toHaveValue('UPI');
    });

    it('does not loop while categories cannot be loaded', async () => {
      const user = userEvent.setup();
      const { container } = renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
        route: '/',
        handlers: [
          http.get(url('/categories'), () => new HttpResponse(null, { status: 500 })),
          ...formHandlers(),
          suggest({ Swiggy: SWIGGY }),
        ],
      });
      await user.type(screen.getByPlaceholderText(/swiggy order/i), 'Swiggy');
      const f = fields(container);
      // Payment mode and tags still fill; the category cannot (no categories to check it
      // against). With the loop back (a fresh `[]` default and an unconditional setFilled)
      // this test does not fail, it hangs: React re-renders without ever throwing.
      await waitFor(() => expect(f.tags).toHaveValue('food, work'));
      expect(f.mode).toHaveValue('UPI');
      await act(() => new Promise((r) => setTimeout(r, 100)));
    });

    it('fills from a quick-add draft as soon as the form opens', async () => {
      const { container } = renderPage(
        <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} prefill={{ description: 'Swiggy', amount: '450' }} />,
        { route: '/', handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })] },
      );
      await waitFor(() => expect(fields(container).category).toHaveValue('cat-food'));
    });
  });
});

