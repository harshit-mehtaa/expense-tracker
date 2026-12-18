/**
 * AddTransactionModal — the Add transaction dialog: Kind, Amount, Date, Payee, Category*,
 * Paid from* (Cash in hand first), For (admins), transfers From and To (both required), Note, and More
 * options (Repeat this, Attach a receipt, More details: payment mode, tags, loan).
 *
 * The category and account are required here only; quick add, import, recurring and the
 * API still accept them blank.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { AddTransactionModal, UNTRACKED } from '@/components/transactions/AddTransactionModal';
import api from '@/lib/api';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { CATEGORIES, ACCOUNTS, MEMBER_USER } from '../../support/fixtures';
import { nextMonthlyAfter } from '@/lib/monthly';
import { getISTDateKey } from '@/lib/financialYear';
import type { BudgetActualItem } from '@/hooks/useBudgetsVsActuals';

failOnConsoleError();

const CASH_ACCOUNT = { id: 'acc-cash', bankName: 'Cash', accountType: 'CASH', isCashAccount: true, userId: 'u-admin', isActive: true };
const SBI = { id: 'acc-2', bankName: 'SBI', accountType: 'SAVINGS', accountNumberLast4: '1188', userId: 'u-admin', isActive: true };

const formHandlers = (accounts: unknown[] = ACCOUNTS) => [
  http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
  http.get(url('/accounts'), () => HttpResponse.json({ data: accounts })),
  http.get(url('/loans'), () => HttpResponse.json({ data: [] })),
];

type User = ReturnType<typeof userEvent.setup>;
const payee = () => screen.getByLabelText('Payee');
const amount = () => screen.getByLabelText(/^Amount/);
const category = () => screen.getByLabelText(/^Category/) as HTMLSelectElement;
const paidFrom = () => screen.getByLabelText(/^(Paid from|Received in)/) as HTMLSelectElement;
const kind = (name: string) => within(screen.getByRole('group', { name: 'Kind' })).getByRole('button', { name });
const save = () => screen.getByRole('button', { name: /^Save (expense|income|transfer)$/ });

/** Waits for the options, then fills the required fields. */
async function fillMinimalForm(user: User, { categoryId = 'cat-food', account = 'acc-1' } = {}) {
  await screen.findByRole('option', { name: /HDFC Bank/ });
  await screen.findByRole('option', { name: categoryId === 'cat-sal' ? 'Salary' : 'Food' });
  await user.type(payee(), 'Test transaction');
  await user.type(amount(), '500');
  await user.selectOptions(category(), categoryId);
  await user.selectOptions(paidFrom(), account);
}

/** Renders with a POST /transactions that records the body and query, and answers `created`. */
function renderCapturing(ui: React.ReactElement, created: Record<string, unknown> = { id: 'tx-new' }, extra: Parameters<typeof renderPage>[1] = {}) {
  const seen: { body?: any; params?: URLSearchParams } = {};
  const r = renderPage(ui, {
    route: '/',
    ...extra,
    handlers: [
      ...(extra.handlers ?? formHandlers()),
      http.post(url('/transactions'), async ({ request }) => {
        seen.body = await request.json();
        seen.params = new URL(request.url).searchParams;
        return HttpResponse.json({ data: created }, { status: 201 });
      }),
    ],
  });
  return { ...r, seen };
}

describe('AddTransactionModal — the form', () => {
  it('is the Add transaction dialog, Expense by default, saving as "Save expense"', async () => {
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { route: '/', handlers: formHandlers() });
    expect(screen.getByRole('dialog', { name: 'Add transaction' })).toBeInTheDocument();
    expect(amount()).toHaveFocus();
    expect(screen.getByText('Or press ⌘K and type “450 swiggy dinner”')).toBeInTheDocument();
    expect(kind('Expense')).toHaveAttribute('aria-pressed', 'true');
    expect(save()).toHaveTextContent('Save expense');
    expect(screen.getByLabelText(/^Paid from/)).toBeInTheDocument();
  });

  it('a live preview beside the form follows the amount, the category’s budget and the account', async () => {
    const user = userEvent.setup();
    const food: BudgetActualItem = {
      id: 'b-food', userId: 'u-admin', categoryId: 'cat-food', amount: 10000, period: 'MONTHLY', fyYear: null,
      category: { id: 'cat-food', name: 'Food', color: null, icon: null },
      actual: 9000, remaining: 1000, pctUsed: 90,
    };
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[food]} />, { route: '/', handlers: formHandlers() });
    const preview = screen.getByRole('complementary', { name: 'Live preview' });
    expect(within(preview).getByText('Choose a category to see its budget.')).toBeInTheDocument();

    await fillMinimalForm(user);
    // The ₹500 typed: Food goes from ₹9,000 to ₹9,500 of ₹10,000, the account down by ₹500.
    expect(within(preview).getByText('Food envelope')).toBeInTheDocument();
    expect(within(preview).getByText('Spent').parentElement).toHaveTextContent(/₹9,000.*₹9,500/);
    expect(within(preview).getByText(/HDFC Bank.* balance/).parentElement).toHaveTextContent(/₹1,25,000.*₹1,24,500/);

    await user.type(amount(), '0');
    expect(within(preview).getByText('This takes Food over budget.')).toBeInTheDocument();
  });

  it('starts on Income for defaultType="INCOME": income categories only, "Received in", "Save income"', async () => {
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} defaultType="INCOME" />, { route: '/', handlers: formHandlers() });
    expect(kind('Income')).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByRole('option', { name: 'Salary' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Food' })).toBeNull();
    expect(screen.getByLabelText(/^Received in/)).toBeInTheDocument();
    expect(save()).toHaveTextContent('Save income');
  });

  it('re-filters the categories and clears the chosen one when the kind changes', async () => {
    const user = userEvent.setup();
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} defaultType="INCOME" />, { route: '/', handlers: formHandlers() });
    await screen.findByRole('option', { name: 'Salary' });
    await user.selectOptions(category(), 'cat-sal');
    await user.click(kind('Expense'));
    expect(screen.getByRole('option', { name: 'Food' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Salary' })).toBeNull();
    expect(category()).toHaveValue('');
  });

  it('lists Cash in hand first in Paid from, then the live bank accounts — never the cash account itself', async () => {
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
      route: '/', handlers: formHandlers([CASH_ACCOUNT, ...ACCOUNTS, { ...SBI, isActive: false }]),
    });
    await screen.findByRole('option', { name: /HDFC Bank/ });
    const options = Array.from(paidFrom().options).map((o) => o.textContent);
    expect(options).toEqual(['Choose…', 'Cash in hand', 'HDFC Bank']);
  });

  it('asks for amount, category and account before saving, and posts nothing', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />);
    await user.click(save());
    expect(await screen.findByText('Enter an amount')).toBeInTheDocument();
    expect(screen.getByText('Pick a category')).toBeInTheDocument();
    expect(screen.getByText('Pick an account, or Cash in hand')).toBeInTheDocument();
    expect(seen.body).toBeUndefined();
    // Fixing a field clears its message once the form has been submitted.
    await screen.findByRole('option', { name: 'Food' });
    await user.selectOptions(category(), 'cat-food');
    await waitFor(() => expect(screen.queryByText('Pick a category')).toBeNull());
  });

  it('posts the expense with an empty select never sent as ""', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { seen } = renderCapturing(<AddTransactionModal onClose={onClose} budgetActuals={[]} />);
    await fillMinimalForm(user);
    await user.type(screen.getByLabelText(/^Note/), '  with team  ');
    await user.click(save());
    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toMatchObject({
      description: 'Test transaction', amount: 500, type: 'EXPENSE', categoryId: 'cat-food', bankAccountId: 'acc-1', remark: 'with team',
    });
    for (const key of ['transferToAccountId', 'paymentMode', 'loanId']) expect(seen.body[key]).toBeUndefined();
    expect(seen.params!.has('targetUserId')).toBe(false);
    expect(await screen.findByText('Transaction added')).toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });

  it('starts Paid from at the account this member last paid from, and only for them', async () => {
    const user = userEvent.setup();
    const first = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />);
    await fillMinimalForm(user, { account: 'acc-1' });
    await user.click(save());
    await waitFor(() => expect(first.seen.body).toBeDefined());
    await screen.findByText('Transaction added');
    first.unmount();

    const again = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />);
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await waitFor(() => expect(paidFrom()).toHaveValue('acc-1'));
    again.unmount();

    // Another member's habits are their own.
    renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} targetUserId="u-member" />);
    await screen.findByRole('option', { name: /HDFC Bank/ });
    expect(paidFrom()).toHaveValue('');
  });

  it('names a blank payee after its category', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />);
    await fillMinimalForm(user);
    await user.clear(payee());
    await user.click(save());
    await waitFor(() => expect(seen.body).toMatchObject({ description: 'Food' }));
  });

  it('Cash in hand sends no account and the payment mode CASH, which it also shows', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />);
    await fillMinimalForm(user, { account: '__cash__' });
    const mode = document.querySelector('select[name="paymentMode"]') as HTMLSelectElement;
    expect(mode).toHaveValue('CASH');
    expect(mode).toBeDisabled();
    await user.click(save());
    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body.bankAccountId).toBeUndefined();
    expect(seen.body.paymentMode).toBe('CASH');
  });

  it('fills payee, amount and kind from a quick-add draft and submits the amount as a number', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} prefill={{ amount: '450', description: 'swiggy dinner', type: 'EXPENSE' }} />,
    );
    expect(payee()).toHaveValue('swiggy dinner');
    expect(amount()).toHaveValue('450');
    expect(kind('Expense')).toHaveAttribute('aria-pressed', 'true');
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(category(), 'cat-food');
    await user.selectOptions(paidFrom(), 'acc-1');
    await user.click(save());
    await waitFor(() => expect(seen.body).toMatchObject({ amount: 450, description: 'swiggy dinner', type: 'EXPENSE' }));
  });

  it('an empty prefill falls back to the defaults', () => {
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} defaultType="INCOME" prefill={{}} />, { route: '/', handlers: formHandlers() });
    expect(payee()).toHaveValue('');
    expect(kind('Income')).toHaveAttribute('aria-pressed', 'true');
  });

  it('a copied row keeps its category and account — its cash account shows as Cash in hand', async () => {
    renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} prefill={{ description: 'Chai', amount: '20', type: 'EXPENSE', categoryId: 'cat-food', bankAccountId: 'acc-cash' }} />,
      { route: '/', handlers: formHandlers([CASH_ACCOUNT, ...ACCOUNTS]) },
    );
    await waitFor(() => expect(category()).toHaveValue('cat-food'));
    await waitFor(() => expect(paidFrom()).toHaveValue('__cash__'));
  });

  it('invalidates dashboard/report-spending/profit-and-loss on success, not just transactions/loans/budgets', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} defaultType="INCOME" />);
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    await fillMinimalForm(user, { categoryId: 'cat-sal' });
    await user.click(save());
    await waitFor(() => {
      for (const key of ['transactions', 'loans', 'budgets', 'budgets-actuals', 'dashboard', 'profit-and-loss', 'report-spending', 'accounts']) {
        expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
      }
    });
  });

  it('shows the server\'s reason when saving fails, and stays open', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderPage(<AddTransactionModal onClose={onClose} budgetActuals={[]} />, {
      route: '/',
      handlers: [...formHandlers(), http.post(url('/transactions'), () => HttpResponse.json({ message: 'Account is closed' }, { status: 400 }))],
    });
    await fillMinimalForm(user);
    await user.click(save());
    // In the dialog, as well as in the app's error toast.
    expect(await within(screen.getByRole('dialog')).findByText('Account is closed')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a save failing without a reason says it could not be saved', async () => {
    const user = userEvent.setup();
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
      route: '/', handlers: [...formHandlers(), http.post(url('/transactions'), () => HttpResponse.error())],
    });
    await fillMinimalForm(user);
    await user.click(save());
    expect(await screen.findByText('The transaction could not be saved')).toBeInTheDocument();
  });

  it('"Import a statement instead" goes to the Import tab and closes the dialog', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderPage(<AddTransactionModal onClose={onClose} budgetActuals={[]} />, { route: '/', handlers: formHandlers() });
    const link = screen.getByRole('link', { name: 'Import a statement instead' });
    expect(link).toHaveAttribute('href', '/transactions?tab=import');
    await user.click(link);
    expect(onClose).toHaveBeenCalled();
  });

  it('links an expense to a loan under More details', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't' }, {
      handlers: [
        ...formHandlers().slice(0, 2),
        http.get(url('/loans'), () => HttpResponse.json({ data: [
          { id: 'loan-1', lenderName: 'SBI', loanType: 'HOME', outstandingBalance: '100000' },
          { id: 'loan-2', lenderName: 'HDFC', loanType: 'CAR', outstandingBalance: '0', closedAt: '2026-01-10' },
        ] })),
      ],
    });
    await fillMinimalForm(user);
    const picker = await screen.findByLabelText(/^Link to loan/);
    // A link only records the payment, so a closed loan can take one too.
    expect(within(picker).getByRole('option', { name: 'HDFC (CAR) · closed' })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'SBI (HOME)' })).toBeInTheDocument();
    await user.selectOptions(picker, 'loan-1');
    await user.type(screen.getByLabelText('Tags'), 'emi, home');
    await user.selectOptions(screen.getByLabelText('Payment Mode'), 'NEFT');
    await user.click(save());
    await waitFor(() => expect(seen.body).toMatchObject({ loanId: 'loan-1', tags: ['emi', 'home'], paymentMode: 'NEFT' }));
  });

  it('needs no category for a loan payment: the loan names it', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't' }, {
      handlers: [
        ...formHandlers().slice(0, 2),
        http.get(url('/loans'), () => HttpResponse.json({ data: [{ id: 'loan-1', lenderName: 'SBI', loanType: 'HOME', outstandingBalance: '100000' }] })),
      ],
    });
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.type(payee(), 'EMI');
    await user.type(amount(), '30000');
    await user.selectOptions(paidFrom(), 'acc-1');
    await user.selectOptions(await screen.findByLabelText(/^Link to loan/), 'loan-1');
    expect(screen.getByText('Optional for a loan payment')).toBeInTheDocument();
    await user.click(save());
    await waitFor(() => expect(seen.body).toMatchObject({ loanId: 'loan-1', amount: 30000 }));
    expect(seen.body.categoryId).toBeUndefined();
    expect(screen.queryByText('Pick a category')).toBeNull();
  });
});

describe('AddTransactionModal — transfers', () => {
  const accounts = [CASH_ACCOUNT, ...ACCOUNTS, SBI];

  it('asks From and To from the member\'s own accounts (cash included), To leaving out From', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't' }, { handlers: formHandlers(accounts) });
    await user.click(kind('Transfer'));
    expect(screen.queryByLabelText('Payee')).toBeNull();
    expect(screen.queryByText('Repeat this')).toBeNull();
    expect(save()).toHaveTextContent('Save transfer');
    expect(screen.getByText('Transfers between your own accounts don’t count as spending or income.')).toBeInTheDocument();

    await user.type(amount(), '2000');
    await user.click(save());
    expect(await screen.findByText('Pick the account it left')).toBeInTheDocument();
    // Back to an expense and over again: only that kind's messages, never the other's.
    await user.click(kind('Expense'));
    expect(await screen.findByText('Pick a category')).toBeInTheDocument();
    expect(screen.queryByText('Pick the account it left')).toBeNull();
    await user.click(kind('Transfer'));
    expect(await screen.findByText('Pick the account it left')).toBeInTheDocument();
    expect(screen.queryByText('Pick a category')).toBeNull();
    expect(screen.getByText('Pick the account it went to')).toBeInTheDocument();

    await screen.findAllByRole('option', { name: /SBI/ });
    const from = screen.getByLabelText(/^From/) as HTMLSelectElement;
    const to = screen.getByLabelText(/^To/) as HTMLSelectElement;
    await user.selectOptions(to, 'acc-1');
    await user.selectOptions(from, 'acc-1'); // the same account clears To
    expect(to).toHaveValue('');
    expect(Array.from(to.options).map((o) => o.value)).toEqual(['', UNTRACKED, 'acc-cash', 'acc-2']);
    await user.selectOptions(to, 'acc-2');
    await user.click(save());
    await waitFor(() => expect(seen.body).toMatchObject({
      type: 'TRANSFER', bankAccountId: 'acc-1', transferToAccountId: 'acc-2', description: 'Transfer to SBI',
    }));
    expect(seen.body.categoryId).toBeUndefined();
  });

  it('switching to a transfer drops Cash in hand, which a transfer cannot name', async () => {
    const user = userEvent.setup();
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { route: '/', handlers: formHandlers(accounts) });
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(paidFrom(), '__cash__');
    await user.click(kind('Transfer'));
    expect(screen.getByLabelText(/^From/)).toHaveValue('');
  });
});

describe('AddTransactionModal — For', () => {
  it('an admin adds for the member shown, by default, and the request names them', async () => {
    const user = userEvent.setup();
    const seenAccounts: (string | null)[] = [];
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} targetUserId="u-member" />, { id: 't' }, {
      handlers: [
        http.get(url('/accounts'), ({ request }) => {
          seenAccounts.push(new URL(request.url).searchParams.get('userId'));
          return HttpResponse.json({ data: ACCOUNTS });
        }),
        ...formHandlers(),
      ],
    });
    await waitFor(() => expect(screen.getByLabelText('For')).toHaveValue('u-member'));
    await fillMinimalForm(user);
    await user.click(save());
    await waitFor(() => expect(seen.params?.get('targetUserId')).toBe('u-member'));
    expect(seenAccounts).toContain('u-member');
  });

  it('changing For loads that member\'s accounts and starts Paid from afresh', async () => {
    const user = userEvent.setup();
    const seenAccounts: (string | null)[] = [];
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
      route: '/',
      handlers: [
        http.get(url('/accounts'), ({ request }) => {
          seenAccounts.push(new URL(request.url).searchParams.get('userId'));
          return HttpResponse.json({ data: ACCOUNTS });
        }),
        ...formHandlers(),
      ],
    });
    // Whole family (no member shown): the admin themselves.
    await waitFor(() => expect(screen.getByLabelText('For')).toHaveValue('u-admin'));
    expect(screen.getByRole('option', { name: 'Asha (you)' })).toBeInTheDocument();
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(paidFrom(), 'acc-1');
    await user.selectOptions(screen.getByLabelText('For'), 'u-member');
    expect(paidFrom()).toHaveValue('');
    await waitFor(() => expect(seenAccounts).toContain('u-member'));
  });

  it('a member never sees For and always adds their own', async () => {
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { route: '/', user: MEMBER_USER, handlers: formHandlers() });
    await screen.findByRole('option', { name: /HDFC Bank/ });
    expect(screen.queryByLabelText('For')).toBeNull();
  });
});

describe('AddTransactionModal — more options', () => {
  function withFollowUps(over: { recurring?: () => Response; documents?: () => Response } = {}) {
    const calls: { rule?: any; ruleParams?: URLSearchParams; docPosted?: boolean } = {};
    const handlers = [
      ...formHandlers(),
      http.post(url('/recurring'), async ({ request }) => {
        calls.rule = await request.json();
        calls.ruleParams = new URL(request.url).searchParams;
        return over.recurring?.() ?? HttpResponse.json({ data: { id: 'r1' } }, { status: 201 });
      }),
      http.post(url('/documents'), async ({ request }) => {
        // jsdom's FormData does not survive MSW's interception: the body is read off the client call.
        calls.docPosted = true;
        void request;
        return over.documents?.() ?? HttpResponse.json({ data: { id: 'd1' } }, { status: 201 });
      }),
    ];
    return { calls, handlers };
  }

  it('Repeat this creates a monthly rule from the first date after today, for the same member', async () => {
    const user = userEvent.setup();
    const { calls, handlers } = withFollowUps();
    renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} targetUserId="u-member" />, { id: 't' }, { handlers });
    await fillMinimalForm(user);
    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: '2026-09-05' } });
    await user.click(screen.getByRole('checkbox', { name: /Repeat this/ }));
    const next = nextMonthlyAfter('2026-09-05', getISTDateKey(new Date()));
    expect(screen.getByText(`Every month from ${next.split('-').reverse().join('/')}`)).toBeInTheDocument();
    await user.click(save());
    await waitFor(() => expect(calls.rule).toBeDefined());
    expect(calls.rule).toMatchObject({
      description: 'Test transaction', amount: 500, type: 'EXPENSE', categoryId: 'cat-food', bankAccountId: 'acc-1',
      frequency: 'MONTHLY', nextRunDate: next,
    });
    expect(calls.ruleParams!.get('targetUserId')).toBe('u-member');
    expect(await screen.findByText('Transaction added')).toBeInTheDocument();
  });

  it('a repeat of an entry dated months ahead starts the month after it, not after today', async () => {
    const user = userEvent.setup();
    const { calls, handlers } = withFollowUps();
    renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't' }, { handlers });
    await fillMinimalForm(user);
    const [y, m] = getISTDateKey(new Date()).split('-').map(Number);
    const ahead = `${y + 1}-${String(m).padStart(2, '0')}-05`;
    fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: ahead } });
    await user.click(screen.getByRole('checkbox', { name: /Repeat this/ }));
    const next = `${m === 12 ? y + 2 : y + 1}-${String((m % 12) + 1).padStart(2, '0')}-05`;
    expect(screen.getByText(`Every month from ${next.split('-').reverse().join('/')}`)).toBeInTheDocument();
    await user.click(save());
    await waitFor(() => expect(calls.rule).toBeDefined());
    expect(calls.rule).toMatchObject({ nextRunDate: next });
  });

  it('attaches the receipt to the new transaction', async () => {
    const user = userEvent.setup();
    const { calls, handlers } = withFollowUps();
    renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 'tx-77' }, { handlers });
    await fillMinimalForm(user);
    await user.click(screen.getByRole('checkbox', { name: 'Attach a receipt' }));
    await user.upload(screen.getByLabelText('Receipt file'), new File(['img'], 'bill.png', { type: 'image/png' }));
    const post = vi.spyOn(api, 'post');
    await user.click(save());
    await waitFor(() => expect(calls.docPosted).toBe(true));
    const [, form, config] = post.mock.calls.find(([path]) => path === '/documents')!;
    expect((form as FormData).get('entityType')).toBe('Transaction');
    expect((form as FormData).get('entityId')).toBe('tx-77');
    expect(((form as FormData).get('file') as File).name).toBe('bill.png');
    expect(config).toEqual({ headers: { 'Content-Type': 'multipart/form-data' } });
    post.mockRestore();
  });

  it('asks for the file when Attach a receipt is ticked without one; unticking clears that', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />);
    await fillMinimalForm(user);
    const box = screen.getByRole('checkbox', { name: 'Attach a receipt' });
    await user.click(box);
    await user.click(save());
    expect(await screen.findByText('Choose the receipt to attach, or untick Attach a receipt')).toBeInTheDocument();
    expect(seen.body).toBeUndefined();
    await user.click(box);
    expect(screen.queryByLabelText('Receipt file')).toBeNull();
    await user.click(save());
    await waitFor(() => expect(seen.body).toBeDefined());
  });

  it('keeps the transaction and says so when the rule or the receipt fails', async () => {
    const user = userEvent.setup();
    const { handlers } = withFollowUps({
      recurring: () => HttpResponse.json({ message: 'no' }, { status: 500 }),
      documents: () => HttpResponse.json({ message: 'no' }, { status: 500 }),
    });
    const onClose = vi.fn();
    renderCapturing(<AddTransactionModal onClose={onClose} budgetActuals={[]} />, { id: 't' }, { handlers });
    await fillMinimalForm(user);
    await user.click(screen.getByRole('checkbox', { name: /Repeat this/ }));
    await user.click(screen.getByRole('checkbox', { name: 'Attach a receipt' }));
    await user.upload(screen.getByLabelText('Receipt file'), new File(['x'], 'r.pdf', { type: 'application/pdf' }));
    await user.click(save());
    expect(await screen.findByText('But it couldn’t create the repeat rule or attach the receipt. Try that again from the transaction.')).toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });
});

describe('AddTransactionModal — after saving', () => {
  const FOOD_BUDGET: BudgetActualItem = {
    id: 'b-1', userId: 'u-admin', categoryId: 'cat-food', amount: 1000, period: 'MONTHLY', fyYear: null,
    category: { id: 'cat-food', name: 'Food', color: null, icon: null },
    actual: 900, remaining: 100, pctUsed: 90,
  };
  const saveWith = async (created: Record<string, unknown>, budgets: BudgetActualItem[] = [], date?: string) => {
    const user = userEvent.setup();
    renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={budgets} />, created);
    await fillMinimalForm(user); // ₹500 of Food
    if (date) fireEvent.change(screen.getByLabelText(/^Date/), { target: { value: date } });
    await user.click(save());
  };
  const DECEMBER_FOOD: BudgetActualItem = { ...FOOD_BUDGET, periodStart: '2026-11-30T18:30:00.000Z', periodEnd: '2026-12-31T18:30:00.000Z' };

  it('says so when the row fell inside a statement balance, which kept its figure', async () => {
    await saveWith({
      statementBalancesKept: [{
        accountId: 'acc-1', bankName: 'ICICI', statementBalance: '900', statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance: '900',
      }],
    });
    expect(await screen.findByText('Statement balance kept')).toBeInTheDocument();
    expect(screen.getByText(/ICICI still shows the ₹900\.00 you entered for 30\/11\/2026/)).toBeInTheDocument();
  });

  it('warns when the expense takes its category\'s budget over', async () => {
    await saveWith({ userId: 'u-admin' }, [FOOD_BUDGET]); // 900 + 500 of 1000
    expect(await screen.findByText('Budget exceeded: Food')).toBeInTheDocument();
  });

  it('checks the budget only for an expense dated inside the period its spending covers', async () => {
    await saveWith({ userId: 'u-admin' }, [DECEMBER_FOOD], '2026-11-30');
    expect(await screen.findByText('Transaction added')).toBeInTheDocument();
    expect(screen.queryByText(/Budget exceeded/)).toBeNull();
  });

  it('still warns for an expense on the first day of the period', async () => {
    await saveWith({ userId: 'u-admin' }, [DECEMBER_FOOD], '2026-12-01');
    expect(await screen.findByText('Budget exceeded: Food')).toBeInTheDocument();
  });

  it('checks only the budgets of the person the expense belongs to', async () => {
    const RAVI_FOOD: BudgetActualItem = { ...FOOD_BUDGET, id: 'b-2', userId: 'u-member', actual: 5000 };
    await saveWith({ userId: 'u-admin' }, [RAVI_FOOD, { ...FOOD_BUDGET, actual: 0 }]); // 500 of Asha's 1000
    expect(await screen.findByText('Transaction added')).toBeInTheDocument();
    expect(screen.queryByText(/Budget (exceeded|warning)/)).toBeNull();
  });

  it('warns for every budget of that person the expense tips, e.g. monthly and quarterly', async () => {
    const QUARTER_FOOD: BudgetActualItem = { ...FOOD_BUDGET, id: 'b-3', period: 'QUARTERLY', amount: 3000, actual: 2000 };
    await saveWith({ userId: 'u-admin' }, [FOOD_BUDGET, QUARTER_FOOD]);
    expect(await screen.findByText('Budget exceeded: Food')).toBeInTheDocument();
    expect(screen.getByText('Budget warning: Food')).toBeInTheDocument();
  });

  it('falls back to the member being added for when the response names no owner', async () => {
    await saveWith({}, [FOOD_BUDGET]);
    expect(await screen.findByText('Budget exceeded: Food')).toBeInTheDocument();
  });
});

describe('AddTransactionModal — fills in from the merchant\'s history', () => {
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

  it('fills category, payment mode and tags, says so, and submits them as learned', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't1' }, {
      handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })],
    });
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.type(payee(), 'Swiggy');
    const f = fields(document.body);
    await waitFor(() => expect(f.category).toHaveValue('cat-food'));
    expect(f.mode).toHaveValue('UPI');
    expect(f.tags).toHaveValue('food, work');
    expect(screen.getAllByText('Filled from your history')).toHaveLength(3);

    await user.type(amount(), '450');
    await user.selectOptions(paidFrom(), 'acc-1');
    await user.click(save());
    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toMatchObject({ categoryId: 'cat-food', paymentMode: 'UPI', tags: ['food', 'work'] });
    // Saved as learned, so these rows do not vote for themselves next time.
    expect(seen.body).toMatchObject({ learnedTags: ['food', 'work'], categoryLearned: true });
  });

  /** Types a Swiggy row, lets history fill it, runs `adjust`, submits; returns the body. */
  async function submitSwiggy(sug: Sug, adjust: (f: ReturnType<typeof fields>, user: User) => Promise<void>) {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't1' }, {
      handlers: [...formHandlers(), suggest({ Swiggy: sug })],
    });
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.type(payee(), 'Swiggy');
    const f = fields(document.body);
    await waitFor(() => expect(f.mode).toHaveValue(sug.paymentMode ?? ''));
    await adjust(f, user);
    if (!f.category.value) await user.selectOptions(f.category, 'cat-food');
    await user.type(amount(), '450');
    await user.selectOptions(paidFrom(), 'acc-1');
    await user.click(save());
    await waitFor(() => expect(seen.body).toBeDefined());
    return seen.body;
  }

  describe('a loan payment gets no suggested category', () => {
    const LOAN = http.get(url('/loans'), () => HttpResponse.json({ data: [{ id: 'loan-1', lenderName: 'SBI', loanType: 'HOME', outstandingBalance: '100000' }] }));
    const RULED: Sug = { ...SWIGGY, categorySource: 'rule' };

    it('picking the loan after the payee takes back the category it filled, and leaving the loan puts it back', async () => {
      const user = userEvent.setup();
      const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't1' }, {
        handlers: [LOAN, ...formHandlers(), suggest({ Swiggy: RULED })],
      });
      await screen.findByRole('option', { name: /HDFC Bank/ });
      await user.type(payee(), 'Swiggy');
      const f = fields(document.body);
      await waitFor(() => expect(f.category).toHaveValue('cat-food'));
      const loan = await screen.findByLabelText(/^Link to loan/);
      await user.selectOptions(loan, 'loan-1');
      await waitFor(() => expect(f.category).toHaveValue(''));
      // Only the category: the other fills stay.
      expect(f.mode).toHaveValue('UPI');
      await user.selectOptions(loan, '');
      await waitFor(() => expect(f.category).toHaveValue('cat-food'));
      await user.selectOptions(loan, 'loan-1');
      await waitFor(() => expect(f.category).toHaveValue(''));

      await user.type(amount(), '30000');
      await user.selectOptions(paidFrom(), 'acc-1');
      await user.click(save());
      await waitFor(() => expect(seen.body).toBeDefined());
      expect(seen.body).toMatchObject({ loanId: 'loan-1', categoryLearned: false });
      expect(seen.body.categoryId).toBeUndefined();
    });

    it('with the loan picked first, the payee fills no category', async () => {
      const user = userEvent.setup();
      renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't1' }, {
        handlers: [LOAN, ...formHandlers(), suggest({ Swiggy: RULED })],
      });
      await screen.findByRole('option', { name: /HDFC Bank/ });
      await user.selectOptions(await screen.findByLabelText(/^Link to loan/), 'loan-1');
      await user.type(payee(), 'Swiggy');
      const f = fields(document.body);
      await waitFor(() => expect(f.mode).toHaveValue('UPI'));
      expect(f.category).toHaveValue('');
      expect(screen.queryByText('Set by your category rule')).toBeNull();
    });

    it('a category the user picked stays on a loan payment', async () => {
      const user = userEvent.setup();
      renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't1' }, {
        handlers: [LOAN, ...formHandlers(), suggest({ Swiggy: RULED })],
      });
      await screen.findByRole('option', { name: /HDFC Bank/ });
      await user.type(payee(), 'Swiggy');
      const f = fields(document.body);
      await waitFor(() => expect(f.category).toHaveValue('cat-food'));
      await user.selectOptions(f.category, 'cat-rent');
      await user.selectOptions(await screen.findByLabelText(/^Link to loan/), 'loan-1');
      expect(f.category).toHaveValue('cat-rent');
    });
  });

  it('values the user changed are theirs, not learned', async () => {
    const posted = await submitSwiggy(SWIGGY, async (f, user) => {
      await user.type(f.tags, ', weekly');
      await user.selectOptions(f.category, 'cat-rent');
    });
    expect(posted).toMatchObject({ tags: ['food', 'work', 'weekly'], learnedTags: [], categoryId: 'cat-rent', categoryLearned: false });
  });

  it('a category set by a rule satisfies Category and is not marked as learned from history', async () => {
    const posted = await submitSwiggy({ ...SWIGGY, categorySource: 'rule' }, async () => {});
    expect(posted).toMatchObject({ categoryId: 'cat-food', categoryLearned: false, learnedTags: ['food', 'work'] });
  });

  it('nothing is learned when history had nothing to fill', async () => {
    const posted = await submitSwiggy(NONE, async () => {});
    expect(posted).toMatchObject({ tags: [], learnedTags: [], categoryLearned: false });
  });

  it('never overwrites what the user chose, even a field set back to blank', async () => {
    const user = userEvent.setup();
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
      route: '/', handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })],
    });
    await screen.findByRole('option', { name: 'Food' });
    const f = fields(document.body);
    await user.selectOptions(f.mode, 'CARD');
    await user.selectOptions(f.category, 'cat-rent');
    await user.selectOptions(f.category, '');
    await user.type(payee(), 'Swiggy');
    await waitFor(() => expect(f.tags).toHaveValue('food, work'));
    expect(f.mode).toHaveValue('CARD');
    expect(f.category).toHaveValue('');
    expect(screen.getAllByText('Filled from your history')).toHaveLength(1);
  });

  it('takes back its own fill when the description moves to a merchant with no history', async () => {
    const user = userEvent.setup();
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
      route: '/', handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })],
    });
    await screen.findByRole('option', { name: 'Food' });
    await user.type(payee(), 'Swiggy');
    const f = fields(document.body);
    await waitFor(() => expect(f.mode).toHaveValue('UPI'));
    await user.clear(payee());
    await user.type(payee(), 'Zomato');
    await waitFor(() => expect(f.mode).toHaveValue(''));
    expect(f.category).toHaveValue('');
    expect(f.tags).toHaveValue('');
    expect(screen.queryByText('Filled from your history')).toBeNull();
  });

  it('Save pressed straight after typing waits for the rule to fill Category, instead of failing', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, { id: 't1' }, {
      handlers: [...formHandlers(), suggest({ Rent: { ...NONE, categoryId: 'cat-rent', categorySource: 'rule' } })],
    });
    await screen.findByRole('option', { name: 'Rent' });
    await user.type(amount(), '450');
    await user.selectOptions(paidFrom(), 'acc-1');
    await user.type(payee(), 'Rent');
    await user.click(save());
    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toMatchObject({ categoryId: 'cat-rent', description: 'Rent' });
    expect(screen.queryByText(/pick a category/i)).toBeNull();
  });

  it('labels a category that came from a rule, and asks for the member being added for', async () => {
    const seen: URLSearchParams[] = [];
    const user = userEvent.setup();
    renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} targetUserId="u-member" />,
      { route: '/', handlers: [...formHandlers(), suggest({ Rent: { ...NONE, categoryId: 'cat-rent', categorySource: 'rule' } }, seen)] },
    );
    await screen.findByRole('option', { name: 'Rent' });
    await user.type(payee(), 'Rent');
    await waitFor(() => expect(fields(document.body).category).toHaveValue('cat-rent'));
    expect(screen.getByText('Set by your category rule')).toBeInTheDocument();
    expect(seen.at(-1)!.get('targetUserId')).toBe('u-member');
    expect(seen.at(-1)!.get('type')).toBe('EXPENSE');
  });

  it('re-suggests for the new kind, ignores a category of the wrong type, and skips transfers', async () => {
    const seen: URLSearchParams[] = [];
    const user = userEvent.setup();
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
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
    await user.type(payee(), 'Acme');
    const f = fields(document.body);
    await waitFor(() => expect(f.category).toHaveValue('cat-rent'));

    await user.click(kind('Income'));
    await waitFor(() => expect(seen.at(-1)!.get('type')).toBe('INCOME'));
    expect(fields(document.body).category).toHaveValue('');

    const before = seen.length;
    await user.click(kind('Transfer'));
    // Past the 400 ms debounce: a transfer never asks.
    await act(() => new Promise((r) => setTimeout(r, 500)));
    expect(seen.length).toBe(before);
  });

  it('takes back its fill when the description is cleared, so the last merchant\'s values are not saved', async () => {
    const user = userEvent.setup();
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
      route: '/', handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })],
    });
    await screen.findByRole('option', { name: 'Food' });
    await user.type(payee(), 'Swiggy');
    const f = fields(document.body);
    await waitFor(() => expect(f.tags).toHaveValue('food, work'));
    await user.clear(payee());
    await waitFor(() => expect(f.tags).toHaveValue(''));
    expect(f.mode).toHaveValue('');
    expect(f.category).toHaveValue('');
  });

  it('ignores a slow answer for an earlier description', async () => {
    const user = userEvent.setup();
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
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
    await user.type(payee(), 'Uber');
    await act(() => new Promise((r) => setTimeout(r, 450))); // Uber's request is out
    await user.clear(payee());
    await user.type(payee(), 'Swiggy');
    const f = fields(document.body);
    await waitFor(() => expect(f.tags).toHaveValue('food, work'));
    await act(() => new Promise((r) => setTimeout(r, 600))); // Uber's answer arrives now
    expect(f.tags).toHaveValue('food, work');
    expect(f.mode).toHaveValue('UPI');
  });

  it('does not loop while categories cannot be loaded', async () => {
    const user = userEvent.setup();
    renderPage(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />, {
      route: '/',
      handlers: [
        http.get(url('/categories'), () => new HttpResponse(null, { status: 500 })),
        ...formHandlers(),
        suggest({ Swiggy: SWIGGY }),
      ],
    });
    await user.type(payee(), 'Swiggy');
    const f = fields(document.body);
    // Payment mode and tags still fill; the category cannot (no categories to check it
    // against). With the loop back (a fresh `[]` default and an unconditional setFilled)
    // this test does not fail, it hangs: React re-renders without ever throwing.
    await waitFor(() => expect(f.tags).toHaveValue('food, work'));
    expect(f.mode).toHaveValue('UPI');
    await act(() => new Promise((r) => setTimeout(r, 100)));
  });

  it('fills from a quick-add draft as soon as the form opens', async () => {
    renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} prefill={{ description: 'Swiggy', amount: '450' }} />,
      { route: '/', handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })] },
    );
    await waitFor(() => expect(fields(document.body).category).toHaveValue('cat-food'));
  });

  it('a copied row\'s own category is not replaced by history', async () => {
    renderPage(
      <AddTransactionModal onClose={vi.fn()} budgetActuals={[]} prefill={{ description: 'Swiggy', amount: '450', categoryId: 'cat-rent' }} />,
      { route: '/', handlers: [...formHandlers(), suggest({ Swiggy: SWIGGY })] },
    );
    const f = fields(document.body);
    await waitFor(() => expect(f.mode).toHaveValue('UPI'));
    expect(f.category).toHaveValue('cat-rent');
  });
});

describe('AddTransactionModal — one-sided untracked transfers', () => {
  it('submits an outgoing one-sided transfer to an untracked account with external name', async () => {
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />);
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.click(kind('Transfer'));
    await user.type(amount(), '15000');
    await user.selectOptions(screen.getByLabelText(/^From/), 'acc-1');
    await user.selectOptions(screen.getByLabelText(/^To/), UNTRACKED);
    await user.type(screen.getByLabelText(/External account name/i), '  Zerodha Demat  ');
    await user.click(save());

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toMatchObject({
      type: 'TRANSFER',
      amount: 15000,
      bankAccountId: 'acc-1',
      untrackedAccount: true,
      transferExternalAccount: 'Zerodha Demat',
      description: 'Transfer to Zerodha Demat',
    });
    expect(seen.body.transferToAccountId).toBeUndefined();
  });

  it('submits an incoming one-sided transfer from an untracked account without storing UNTRACKED in localStorage', async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const { seen } = renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />);
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.click(kind('Transfer'));
    await user.type(amount(), '8000');
    await user.selectOptions(screen.getByLabelText(/^From/), UNTRACKED);
    // To dropdown must not offer UNTRACKED when From is already UNTRACKED.
    expect(within(screen.getByLabelText(/^To/)).queryByRole('option', { name: /Untracked/i })).toBeNull();
    await user.selectOptions(screen.getByLabelText(/^To/), 'acc-1');
    await user.click(save());

    await waitFor(() => expect(seen.body).toBeDefined());
    expect(seen.body).toMatchObject({
      type: 'TRANSFER',
      amount: 8000,
      transferToAccountId: 'acc-1',
      untrackedAccount: true,
      description: 'Transfer from external account',
    });
    expect(seen.body.bankAccountId).toBeUndefined();
    expect(localStorage.getItem('add-transaction:last-account:u-admin')).toBeNull();
  });

  it('scrubs UNTRACKED sentinel when switching away from Transfer to Expense', async () => {
    const user = userEvent.setup();
    renderCapturing(<AddTransactionModal onClose={vi.fn()} budgetActuals={[]} />);
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.click(kind('Transfer'));
    await user.selectOptions(screen.getByLabelText(/^From/), UNTRACKED);
    await user.type(screen.getByLabelText(/External account name/i), 'External');

    await user.click(kind('Expense'));
    expect(paidFrom()).toHaveValue('');
  });
});
