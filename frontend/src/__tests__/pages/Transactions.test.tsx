/**
 * Transactions page — the file this coverage task exists for.
 *
 * This is one of only TWO pages in the app with a real `if (isLoading) return
 * <PageLoader/>` (Transactions.tsx:2303; Reports is the other). That matters: the
 * historical hook-order bug (commit aad140d) put a `useMemo` BELOW that early return,
 * so React threw "Rendered more hooks than during the previous render" the instant
 * loading completed. A test that only saw the loaded state, or only the loading state,
 * would have missed it entirely — the failure lives strictly on the transition.
 * The first test below traverses that transition deliberately.
 *
 * Scope note: most of this file's statements sit inside modals that only open on click
 * (Edit, Import, Delete, ConvertToTransfer, ConvertToSIP, LinkPolicy, LinkRefund,
 * Documents). Deep UI-detail tests for those (field layouts, exact copy, validation
 * messages) are still out of scope — brittle, cosmetic-change-breaking, and rejected.
 * The "Cache invalidation" describe block below is a deliberate, narrow exception: it
 * opens Edit/Delete/Import/Convert-to-Transfer specifically to assert on
 * `invalidateQueries` calls, not on DOM structure or copy — click an already-reachable
 * button, assert a spy was called with certain query keys. Judged low-brittleness
 * (2026-09-08) because it doesn't touch the assertions the original rejection was about.
 */
import { useNavigate } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { InitialEntry } from 'react-router-dom';
import { http, HttpResponse, type RequestHandler } from 'msw';
import TransactionsPage from '@/pages/Transactions';
import { renderPage, failOnConsoleError, SearchParamsProbe, pickMember } from '../support/renderPage';
import { url } from '../support/handlers';
import { server } from '../mswServer';
import { MONEY, MEMBER_USER, ACCOUNTS, CATEGORIES } from '../support/fixtures';
import { getCurrentFY, getISTMonthKey, getPreviousFY } from '@/lib/financialYear';
import { softAvatarStyle } from '@/lib/memberAvatar';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';

failOnConsoleError();

const TX = {
  id: 'tx-1',
  description: 'Grocery run',
  amount: MONEY, // ₹1,25,000.00
  type: 'EXPENSE',
  date: '2025-06-01T00:00:00.000Z',
  userId: 'u-admin',
  userName: 'Asha',
  remark: null,
  paymentMode: 'UPI',
  categoryId: 'cat-food',
  category: { id: 'cat-food', name: 'Food', type: 'EXPENSE' },
  bankAccount: { id: 'acc-1', bankName: 'HDFC Bank', accountNumberMasked: 'XXXX1234' },
  transferPairId: null,
  sipId: null,
  sipTransactionId: null,
  insurancePolicyId: null,
  refundForTransactionId: null,
  balanceImpactApplied: true,
};

const PAGINATION = { total: 1, hasMore: false, nextCursor: null };

const RULE = {
  id: 'rule-1', userId: 'u-member',
  frequency: 'MONTHLY', nextRunDate: '2026-09-01T00:00:00.000Z', isActive: true,
  subscriptionId: null,
  createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z',
  amount: 500, type: 'EXPENSE', description: 'Gym membership',
  categoryId: null, category: null, bankAccountId: null, bankAccount: null,
  paymentMode: null, tags: [], gstAmount: null,
};

/** The list's summary line, the tiles, the daily strip, the tab counts and the detail
 *  panel's payee history: empty by default. */
const txExtras = () => [
  http.get(url('/transactions/summary'), () => HttpResponse.json({ data: { count: 0, spent: 0, received: 0, byDay: [] } })),
  http.get(url('/transactions/:id/payee-history'), () => HttpResponse.json({
    data: { merchant: null, thisFY: 0, last6Months: [], monthsSeen: 0, recent: [] },
  })),
  http.get(url('/dashboard/daily-spend'), () => HttpResponse.json({ data: { month: '2026-12', days: new Array(31).fill(0), total: 0 } })),
  http.get(url('/dashboard/flow-breakdown'), () => HttpResponse.json({
    data: { fy: '2026-27', month: null, emi: 0, prepayments: 0, premiums: 0, advanceTax: null, transfersOut: 0, sipInvested: 0, assetInvested: 0 },
  })),
  http.get(url('/subscriptions'), () => HttpResponse.json({ data: [] })),
];

// `recurringRequests`, when given, records each /recurring GET's `targetUserId` param
// (present or absent, as MSW sees it — fetchRecurringRules string-concats it onto the
// path rather than using axios `params`, so it must be read via
// `new URL(...).searchParams`, not a `params`-object match, to catch that call shape too).
const txHandlers = (opts: {
  transactions?: unknown[];
  recurringRequests?: (string | null)[];
  rules?: unknown[];
} = {}) => {
  const { transactions = [TX], recurringRequests, rules = [] } = opts;
  return [
    http.get(url('/transactions'), () =>
      HttpResponse.json({ data: transactions, pagination: { ...PAGINATION, total: transactions.length } })),
    http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data: [] })),
    http.get(url('/dashboard/cashflow'), () => HttpResponse.json({ data: [] })),
    ...txExtras(),
    http.get(url('/category-rules'), () => HttpResponse.json({ data: [] })),
    http.get(url('/recurring'), ({ request }) => {
      recurringRequests?.push(new URL(request.url).searchParams.get('targetUserId'));
      return HttpResponse.json({ data: rules });
    }),
    // The Add modal fetches these for its link pickers.
    http.get(url('/loans'), () => HttpResponse.json({ data: [] })),
    http.get(url('/investments/sip'), () => HttpResponse.json({ data: [] })),
    http.get(url('/insurance'), () => HttpResponse.json({ data: [] })),
    // The detail pane lists a row's documents as soon as it opens.
    http.get(url('/documents'), () => HttpResponse.json({ data: [] })),
  ];
};

/** Every row action lives in the detail panel, a slide-over opened by clicking the payee. */
async function openDetails(user: ReturnType<typeof userEvent.setup>, description = 'Grocery run') {
  await user.click((await screen.findAllByRole('button', { name: description }))[0]);
  return screen.findByRole('dialog', { name: description });
}

/** Bulk selection is a mode: turn it on (once), then tick the n-th row on the page. */
async function pickRow(user: ReturnType<typeof userEvent.setup>, n: number) {
  const toggle = screen.queryByRole('button', { name: 'Select' });
  if (toggle) await user.click(toggle);
  const boxes = (await screen.findAllByRole('checkbox')).filter((b) => /^Select (?!all)/.test(b.getAttribute('aria-label') ?? ''));
  await user.click(boxes[n]);
}

describe('Transactions page — smoke', () => {
  it('goes loading -> loaded (the transition that would catch a conditional hook)', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });

    // Leg 2: the early return at :2303 means the page is genuinely a loader on first
    // paint. Queried SYNCHRONOUSLY — an async findBy would retry past the transition
    // and find nothing, which is exactly the no-op this bar is designed to avoid.
    expect(screen.getByRole('status')).toBeInTheDocument();

    // Leg 3: crossing the transition. A hook called conditionally around the early
    // return throws HERE, not on first paint — which is why this await is the point
    // of the whole file.
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Transactions' }),
    ).toBeInTheDocument();

    // Leg 4: real data rendered, in Indian format (whole rupees when there are no paise).
    expect((await screen.findAllByText('Grocery run')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('−₹1,25,000').length).toBeGreaterThan(0);
  });

  it('renders an empty state when there are no transactions', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [] }) });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    expect(screen.queryByText('Grocery run')).toBeNull();
  });

  it('surfaces an error toast when the transactions request fails', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), () =>
          HttpResponse.json({ message: 'Ledger exploded' }, { status: 500 })),
        ...txHandlers().slice(1),
      ],
    });

    await waitFor(() => {
      // The list and the stat tile's count both read /transactions, so both report it.
      expect(screen.getAllByText(/Ledger exploded/i).length).toBeGreaterThan(0);
    });
  });
});

/**
 * A cash withdrawal is a TRANSFER leg whose destination account is the user's
 * system-managed cash account. It should read as "Cash Withdrawal", not the generic
 * "Transfer Debit" label used for an ordinary account-to-account transfer.
 */
const WITHDRAWAL_TX = {
  ...TX,
  id: 'tx-withdrawal',
  description: 'ATM withdrawal',
  type: 'EXPENSE',
  transferPairId: 'pair-cash-1',
  bankAccount: { id: 'acc-1', bankName: 'HDFC Bank', accountNumberMasked: 'XXXX1234', accountType: 'SAVINGS' },
  transferCounterpartyAccount: { bankName: 'Cash', accountNumberLast4: null, accountType: 'CASH' },
};

// The other leg of the same withdrawal: an INCOME row sitting directly on the cash
// account. Both legs describe the SAME event and must agree on the label — this is the
// leg a naive `type === 'EXPENSE' ? Withdrawal : Deposit` rule gets backwards.
const WITHDRAWAL_CREDIT_LEG_TX = {
  ...TX,
  id: 'tx-withdrawal-credit',
  description: 'ATM withdrawal',
  type: 'INCOME',
  transferPairId: 'pair-cash-1',
  bankAccount: { id: 'acc-cash', bankName: 'Cash', accountNumberMasked: null, accountType: 'CASH' },
  transferCounterpartyAccount: { bankName: 'HDFC Bank', accountNumberLast4: '1234', accountType: 'SAVINGS' },
};

// A deposit is the reverse movement: cash account is the SOURCE, not the destination.
const DEPOSIT_DEBIT_LEG_TX = {
  ...TX,
  id: 'tx-deposit-debit',
  description: 'Deposit to bank',
  type: 'EXPENSE',
  transferPairId: 'pair-cash-2',
  bankAccount: { id: 'acc-cash', bankName: 'Cash', accountNumberMasked: null, accountType: 'CASH' },
  transferCounterpartyAccount: { bankName: 'HDFC Bank', accountNumberLast4: '1234', accountType: 'SAVINGS' },
};

const DEPOSIT_CREDIT_LEG_TX = {
  ...TX,
  id: 'tx-deposit-credit',
  description: 'Deposit to bank',
  type: 'INCOME',
  transferPairId: 'pair-cash-2',
  bankAccount: { id: 'acc-1', bankName: 'HDFC Bank', accountNumberMasked: 'XXXX1234', accountType: 'SAVINGS' },
  transferCounterpartyAccount: { bankName: 'Cash', accountNumberLast4: null, accountType: 'CASH' },
};

const ORDINARY_TRANSFER_TX = {
  ...TX,
  id: 'tx-transfer',
  description: 'Move to savings',
  type: 'EXPENSE',
  transferPairId: 'pair-ordinary-1',
  bankAccount: { id: 'acc-1', bankName: 'HDFC Bank', accountNumberMasked: 'XXXX1234', accountType: 'SAVINGS' },
  transferCounterpartyAccount: { bankName: 'SBI', accountNumberLast4: '9999', accountType: 'SAVINGS' },
};

describe('Transactions page — category pill color (desktop) and the Refunded chip (detail pane)', () => {
  // The row's Category cell is a pill: the category name inside a span that carries
  // the category's own colour as CSS vars (hidden on a phone, where a line says it).
  const pillOf = async () => {
    // The pill, not the phone-only line under the payee that also names the category.
    const names = (await screen.findAllByText('Food')).filter((el) => el.closest('li') && !el.closest('.md\\:hidden'));
    expect(names.length).toBeGreaterThan(0);
    return names[0].parentElement as HTMLElement;
  };

  it("colors the category pill from the category's own color, not a flat gray", async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/categories'), () => HttpResponse.json({
          data: [{ id: 'cat-food', name: 'Food', type: 'EXPENSE', parentId: null, color: '#ff0000', icon: null }],
        })),
        ...txHandlers(),
      ],
    });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    const pill = await pillOf();
    const expected = softAvatarStyle('#ff0000')!;
    await waitFor(() => expect(pill.style.getPropertyValue('--avatar-bg')).toBe(expected['--avatar-bg']));
    expect(pill.style.getPropertyValue('--avatar-ink')).toBe(expected['--avatar-ink']);
    expect(pill.className).toMatch(/bg-\[var\(--avatar-bg\)\]/);
    expect(pill.className).not.toMatch(/bg-muted/);
  });

  it('falls back to flat gray when the category has no color set', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/categories'), () => HttpResponse.json({
          data: [{ id: 'cat-food', name: 'Food', type: 'EXPENSE', parentId: null, color: null, icon: null }],
        })),
        ...txHandlers(),
      ],
    });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    const pill = await pillOf();
    expect(pill.className).toMatch(/bg-muted/);
    expect(pill.style.getPropertyValue('--avatar-bg')).toBe('');
  });

  it('shows "Refunded ₹X" as a caution chip in the detail pane, not on the row', async () => {
    const user = userEvent.setup();
    const REFUNDED_TX = { ...TX, refunds: [{ id: 'refund-1', amount: 500 }] };
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [REFUNDED_TX] }) });
    await screen.findAllByText('Grocery run');
    expect(screen.queryByText(/Refunded/)).toBeNull();

    const pane = await openDetails(user);
    // "Refunded" and the amount are sibling nodes (INRDisplay renders the amount).
    const chips = Array.from(pane.querySelectorAll('span.rounded-full'))
      .filter((el) => el.textContent?.includes('Refunded'));
    expect(chips).toHaveLength(1);
    expect(chips[0]).toHaveTextContent(/Refunded\s*₹500/);
    // Semantic tokens carry their own dark-mode values; no dark: override needed.
    expect(chips[0]).toHaveClass('bg-caution/[0.08]', 'text-caution-ink');
  });
});

describe('Transactions page — cash withdrawal labeling', () => {
  it('labels the debit leg (bank account) of a withdrawal as "Cash Withdrawal"', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [WITHDRAWAL_TX] }) });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    expect((await screen.findAllByText(/Cash Withdrawal/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^Transfer Debit$/)).toBeNull();
    expect(screen.queryByText(/Cash Deposit/)).toBeNull();
  });

  it('labels the credit leg (cash account itself) of the SAME withdrawal as "Cash Withdrawal" too, not "Cash Deposit"', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [WITHDRAWAL_CREDIT_LEG_TX] }) });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    expect((await screen.findAllByText(/Cash Withdrawal/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Cash Deposit/)).toBeNull();
  });

  it('labels the debit leg (cash account itself) of a deposit as "Cash Deposit", not "Cash Withdrawal"', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [DEPOSIT_DEBIT_LEG_TX] }) });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    expect((await screen.findAllByText(/Cash Deposit/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Cash Withdrawal/)).toBeNull();
  });

  it('labels the credit leg (bank account) of the SAME deposit as "Cash Deposit" too', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [DEPOSIT_CREDIT_LEG_TX] }) });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    expect((await screen.findAllByText(/Cash Deposit/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Cash Withdrawal/)).toBeNull();
  });

  it('keeps the generic "Transfer Debit" label for an ordinary account-to-account transfer', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [ORDINARY_TRANSFER_TX] }) });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    expect((await screen.findAllByText(/Transfer Debit/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Cash Withdrawal/)).toBeNull();
  });

  it('offers Delete for a transfer-pair row (e.g. an import-created cash withdrawal) — softDeleteTransaction cascades to the paired leg correctly, so this must not be permanently locked', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [WITHDRAWAL_TX] }) });
    await screen.findAllByText(/Cash Withdrawal/);

    const pane = await openDetails(user, 'ATM withdrawal');
    // A transfer leg's fields are fixed by the pair: no edit dialog, but Delete stays.
    expect(within(pane).queryByRole('button', { name: 'Edit transaction' })).toBeNull();
    await user.click(within(pane).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('heading', { name: 'Delete Transaction' })).toBeInTheDocument();
  });

  it('puts the label in the row\'s pill, with the route as its title, and lists the route in the detail pane', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [ORDINARY_TRANSFER_TX] }) });
    const label = (await screen.findAllByText('Transfer Debit')).find((el) => el.closest('li') && !el.closest('.md\\:hidden'))!;
    expect(label.parentElement).toHaveAttribute('title', 'From HDFC Bank · To SBI ****9999');

    const pane = await openDetails(user, 'Move to savings');
    expect(within(pane).getByText('From HDFC Bank · To SBI ****9999')).toBeInTheDocument();
  });
});

const SUBSCRIPTION_RULE = {
  id: 'rule-sub', userId: 'u-member',
  frequency: 'MONTHLY', nextRunDate: '2026-09-01T00:00:00.000Z', isActive: true,
  subscriptionId: 'sub-1',
  createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z',
  // The spec is flat on the rule: it is a specification, not a Transaction, so it never
  // appears in the ledger.
  amount: 649, type: 'EXPENSE', description: 'Netflix',
  categoryId: null, category: null, bankAccountId: null, bankAccount: null,
  paymentMode: null, tags: [], gstAmount: null,
};

/**
 * A subscription owns its rule, and the backend rejects direct edits and deletes with a
 * 409. The row still belongs in this list — it is real recurring money — but offering
 * buttons that can only fail is worse than pointing at the page that works.
 */
describe('Recurring tab — category picker follows the rule type', () => {
  async function openAddRule(user: ReturnType<typeof userEvent.setup>) {
    renderPage(<TransactionsPage />, {
      route: '/transactions?tab=recurring',
      handlers: [http.get(url('/recurring'), () => HttpResponse.json({ data: [] })), ...txHandlers()],
    });
    await user.click(await screen.findByRole('button', { name: /new recurring rule/i }));
    return screen.findByLabelText(/^Category/);
  }

  it('offers only categories of the selected money, none for a transfer, and resets on a change', async () => {
    const user = userEvent.setup();
    const category = await openAddRule(user);
    const money = screen.getByRole('group', { name: 'Money' });

    await within(category).findByRole('option', { name: 'Food' });
    expect(within(category).queryByRole('option', { name: 'Salary' })).toBeNull();
    await user.selectOptions(category, 'cat-food');

    await user.click(within(money).getByRole('button', { name: 'Coming in' }));
    expect(category).toHaveValue('');
    expect(within(category).getByRole('option', { name: 'Salary' })).toBeInTheDocument();
    expect(within(category).queryByRole('option', { name: 'Food' })).toBeNull();

    await user.click(within(money).getByRole('button', { name: 'Transfer' }));
    expect(category).toBeDisabled();
    expect(within(category).getAllByRole('option')).toHaveLength(1); // just "None for a transfer"
  });
});

describe('Subscriptions tab', () => {
  const SUB = {
    id: 'sub-1', userId: 'u-member', name: 'Netflix', status: 'ACTIVE', category: null, cancelledAt: null,
    trialEndDate: null, startDate: '2025-01-01T00:00:00.000Z', cancelReason: null, notes: null,
    prices: [{ id: 'p-1', amount: 649, effectiveFrom: '2025-01-01T00:00:00.000Z', note: null }],
    currentPrice: 649, annualisedCost: 7788, nextRenewalDate: '2026-09-01T00:00:00.000Z',
    recurringRule: { id: 'rule-1', frequency: 'MONTHLY', nextRunDate: '2026-09-01T00:00:00.000Z', isActive: true, paymentMode: null, bankAccountId: null, categoryId: null, bankAccount: null, category: null },
    usage: { chargeCount: 0, totalPaid: 0, averageCharge: 0, firstChargeDate: null, lastChargeDate: null, priceMismatch: null },
  };
  const subsHandler = (seen: (string | null)[] = []) => http.get(url('/subscriptions'), ({ request }) => {
    seen.push(new URL(request.url).searchParams.get('targetUserId'));
    return HttpResponse.json({ data: [SUB] });
  });

  it('mounts Subscriptions under Transactions with no member selector of its own; "Everyone" in the switch means the whole family', async () => {
    const seen: (string | null)[] = [];
    renderPage(<TransactionsPage />, { route: '/transactions?tab=subscriptions', handlers: [subsHandler(seen), ...txHandlers()], memberSwitch: true });

    expect(await screen.findByRole('heading', { level: 2, name: /subscriptions/i })).toBeInTheDocument();
    expect(await screen.findByText('Netflix')).toBeInTheDocument();
    // The only scope control is the app-wide switch; neither page nor tab adds its own.
    expect(screen.queryByRole('radiogroup')).toBeNull();
    // The tab no longer repeats the scope under its own heading ("· Whole family"): the
    // switch is the one place that says whose data this is.
    expect(await screen.findByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Everyone/);
    expect(screen.queryByText(/· Whole family/)).toBeNull();
    expect(seen.every((t) => t === null)).toBe(true);
    // Subscriptions is genuinely family-wide, so it carries no own-data note.
    expect(screen.queryByText(/Showing your data only/)).toBeNull();
    expect(screen.getByText(/choose a member .* to add a subscription/i)).toBeInTheDocument();
    // The period picker, search, Import and Add belong to the transactions list only.
    expect(screen.queryByRole('combobox', { name: 'Period' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Search transactions' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add transaction' })).toBeNull();
  });

  it('scopes the list to the member chosen on Transactions, and then allows adding', async () => {
    const user = userEvent.setup();
    const seen: (string | null)[] = [];
    renderPage(<TransactionsPage />, { route: '/transactions?tab=subscriptions', handlers: [subsHandler(seen), ...txHandlers()], memberSwitch: true });
    await screen.findByText('Netflix');

    await pickMember(user, 'Ravi');

    await waitFor(() => expect(seen).toContain('u-member'));
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/);
    expect(await screen.findByRole('button', { name: /add subscription/i })).toBeInTheDocument();
    expect(screen.queryByText(/choose a member .* to add a subscription/i)).toBeNull();
  });

  it('the header\'s "Add subscription" opens the add form, and closing it lets it open again', async () => {
    // The button lives in the page header and the form in the tab: the open state is
    // handed across, and must be handed back on close or the button goes dead.
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions?tab=subscriptions', user: MEMBER_USER, handlers: [subsHandler(), ...txHandlers()],
    });
    await screen.findByRole('button', { name: 'Netflix' });

    await user.click(screen.getByRole('button', { name: /add subscription/i }));
    expect(await screen.findByRole('heading', { name: 'Add subscription' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Price/)).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('heading', { name: 'Add subscription' })).toBeNull();

    await user.click(screen.getByRole('button', { name: /add subscription/i }));
    expect(await screen.findByRole('heading', { name: 'Add subscription' })).toBeInTheDocument();
  });

  // The form stays mounted between edit and add; a partial reset used to leave the edited
  // subscription's name and price in the add form (a duplicate on save). Reachable by
  // keyboard: the overlay blocks a mouse click on the header button but not Tab + Enter.
  it('"Add subscription" while editing one starts a blank form', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions?tab=subscriptions', user: MEMBER_USER, handlers: [subsHandler(), ...txHandlers()],
    });
    await user.click(await screen.findByRole('button', { name: 'Netflix' }));
    expect(await screen.findByRole('heading', { name: 'Edit subscription' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/i)).toHaveValue('Netflix');

    // The dialog overlays the page, but the header button is still in the DOM.
    await user.click(screen.getByRole('button', { name: /add subscription/i }));

    expect(await screen.findByRole('heading', { name: 'Add subscription' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Edit subscription' })).toBeNull();
    expect(screen.getByLabelText(/^Service/)).toHaveValue('');
  });

  it('is not blanked while the (unrelated) transactions list is still loading', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions?tab=subscriptions',
      handlers: [
        subsHandler(),
        http.get(url('/transactions'), () => new Promise<never>(() => {})), // never resolves
        ...txHandlers(),
      ],
    });
    expect(await screen.findByText('Netflix')).toBeInTheDocument();
  });

  it('does not claim "0 transactions" while the list is still loading', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [http.get(url('/transactions'), () => new Promise<never>(() => {})), ...txHandlers()],
    });
    expect(await screen.findByText(/… transactions/)).toBeInTheDocument();
    expect(screen.queryByText(/\b0 transactions/)).toBeNull();
  });

  it('"Manage subscription" on a subscription-owned recurring rule switches to this tab in place', async () => {
    const user = userEvent.setup();
    renderPage(<><TransactionsPage /><SearchParamsProbe /></>, {
      route: '/transactions?tab=recurring',
      handlers: [
        http.get(url('/recurring'), () => HttpResponse.json({ data: [SUBSCRIPTION_RULE] })),
        subsHandler(),
        ...txHandlers(),
      ],
    });
    await user.click(await screen.findByRole('link', { name: /manage subscription/i }));

    expect(await screen.findByRole('heading', { level: 2, name: /subscriptions/i })).toBeInTheDocument();
    expect(screen.getByTestId('search-params')).toHaveTextContent('tab=subscriptions');
  });
});

describe('Recurring tab — subscription-owned rules', () => {
  it('offers a link to the subscription instead of edit/delete controls', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions?tab=recurring',
      handlers: [
        http.get(url('/recurring'), () => HttpResponse.json({ data: [SUBSCRIPTION_RULE] })),
        ...txHandlers(),
      ],
    });

    expect(await screen.findByRole('row', { name: /Netflix/ })).toBeInTheDocument();

    const link = screen.getByRole('link', { name: /manage subscription/i });
    expect(link).toHaveAttribute('href', '/transactions?tab=subscriptions');

    // No way into the edit form (which holds Delete) and no pause switch.
    expect(screen.queryByRole('button', { name: 'Netflix' })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('still shows the normal controls for an ordinary rule', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions?tab=recurring',
      handlers: [
        http.get(url('/recurring'), () =>
          HttpResponse.json({ data: [{ ...SUBSCRIPTION_RULE, subscriptionId: null }] })),
        ...txHandlers(),
      ],
    });

    expect(await screen.findByRole('button', { name: 'Netflix' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /Netflix runs on schedule/ })).toBeChecked();
    expect(screen.queryByRole('link', { name: /manage subscription/i })).not.toBeInTheDocument();
  });
});

// Far-future run dates, so none of them is "today" or "tomorrow" whenever this runs.
const RULE_SET = [
  { ...RULE, id: 'r-salary', type: 'INCOME', description: 'Salary', amount: 318000, nextRunDate: '2030-01-01T00:00:00.000Z',
    category: { id: 'c-inc', name: 'Income', color: null, icon: null }, bankAccount: { bankName: 'HDFC salary', accountNumberLast4: '7730' } },
  { ...RULE, id: 'r-emi', description: 'Home loan EMI', amount: 42850, nextRunDate: '2030-01-05T00:00:00.000Z',
    paymentMode: 'AUTO_DEBIT', category: { id: 'c-loan', name: 'Loan', color: null, icon: null } },
  { ...RULE, id: 'r-term', description: 'Term life premium', amount: 21600, frequency: 'YEARLY', nextRunDate: '2030-12-18T00:00:00.000Z' },
  { ...RULE, id: 'r-elss', description: 'ELSS SIP', amount: 5000, isActive: false, nextRunDate: '2030-01-20T00:00:00.000Z' },
];

describe('Recurring tab — summary, filters and rows', () => {
  function renderRules(extra: RequestHandler[] = []) {
    return renderPage(<TransactionsPage />, {
      route: '/transactions?tab=recurring',
      handlers: [...extra, ...txHandlers({ rules: RULE_SET })],
    });
  }
  const tile = (label: string) => screen.getByText(label, { selector: 'p' }).closest('[data-card]') as HTMLElement;

  it('puts the page eyebrow and a "New recurring rule" action in the header, which opens the form', async () => {
    const user = userEvent.setup();
    renderRules();
    await screen.findByRole('button', { name: 'Salary' });
    expect(screen.getByText('Scheduled recurring entries')).toBeInTheDocument();
    // Transactions' own Import/Add actions belong to that tab only.
    expect(screen.queryByRole('link', { name: 'Add transaction' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'New recurring rule' }));
    expect(screen.getByRole('heading', { level: 2, name: 'New recurring rule' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { level: 2, name: 'New recurring rule' })).not.toBeInTheDocument();
  });

  it('masks the monthly in and out totals while amounts are hidden', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    renderRules();
    await screen.findByRole('button', { name: 'Salary' });
    expect(tile('Regular money in, monthly')).toHaveTextContent('₹••••');
    expect(tile('Regular money in, monthly')).not.toHaveTextContent('3,18,000');
    expect(tile('Regular money out, monthly')).toHaveTextContent('₹••••');
  });

  it('totals the active monthly money in and out, what is left, and names what sits outside the totals', async () => {
    renderRules();
    await screen.findByRole('button', { name: 'Salary' });
    const inTile = tile('Regular money in, monthly');
    expect(inTile).toHaveTextContent('₹3,18,000');
    expect(inTile).toHaveTextContent('1 rule');
    // The paused ELSS SIP and the yearly premium are not in the monthly figure.
    const outTile = tile('Regular money out, monthly');
    expect(outTile).toHaveTextContent('₹42,850');
    expect(outTile).toHaveTextContent('1 monthly rule + 1 yearly');
    const left = tile('Left after regular items');
    expect(left).toHaveTextContent('₹2,75,150');
    expect(left).toHaveTextContent('1 paused, not counted');
  });

  it('shows each rule’s schedule, next run, account, autopay and kind', async () => {
    renderRules();
    const salary = (await screen.findByRole('button', { name: 'Salary' })).closest('tr')!;
    expect(salary).toHaveTextContent('Monthly · 1st');
    expect(salary).toHaveTextContent('01/01/2030');
    expect(salary).toHaveTextContent(/In \d+ days/);
    expect(salary).toHaveTextContent('HDFC salary ··7730');
    expect(within(salary).getByText('Manual')).toBeInTheDocument();
    expect(salary).toHaveTextContent('+₹3,18,000');
    const emi = screen.getByRole('button', { name: 'Home loan EMI' }).closest('tr')!;
    expect(within(emi).getByText('Loan · auto-debit')).toBeInTheDocument();
    expect(within(emi).getByText('Autopay')).toBeInTheDocument();
    const term = screen.getByRole('button', { name: 'Term life premium' }).closest('tr')!;
    expect(term).toHaveTextContent('Yearly · 18 Dec');
    expect(term).toHaveTextContent('18/12/2030');
    // A paused rule has no next run.
    const elss = screen.getByRole('button', { name: 'ELSS SIP' }).closest('tr')!;
    const nextCol = screen.getAllByRole('columnheader').findIndex((h) => h.textContent === 'Next');
    expect(within(elss).getAllByRole('cell')[nextCol]).toHaveTextContent(/^—$/);
    expect(within(elss).getByRole('switch')).not.toBeChecked();
    expect(elss).toHaveTextContent('Paused');
  });

  it('names whose rule it is in the family view', async () => {
    renderRules();
    const salary = (await screen.findByRole('button', { name: 'Salary' })).closest('tr')!;
    expect(screen.getByRole('columnheader', { name: 'Who' })).toBeInTheDocument();
    await waitFor(() => expect(salary).toHaveTextContent('Ravi'));
  });

  it('the switch pauses a rule in place', async () => {
    const user = userEvent.setup();
    let body: unknown = null;
    let path = '';
    renderRules([
      http.put(url('/recurring/:id'), async ({ request, params }) => {
        path = String(params.id);
        body = await request.json();
        return HttpResponse.json({ data: { ...RULE_SET[1], isActive: false } });
      }),
    ]);
    await user.click(await screen.findByRole('switch', { name: 'Home loan EMI runs on schedule' }));
    await waitFor(() => expect(body).toEqual({ isActive: false }));
    expect(path).toBe('r-emi');
  });

  it('filters by direction, status and search, and Clear brings everything back', async () => {
    const user = userEvent.setup();
    renderRules();
    await screen.findByRole('button', { name: 'Salary' });
    const rows = () => screen.getAllByRole('switch').length;
    expect(rows()).toBe(4);

    await user.selectOptions(screen.getByLabelText('Direction'), 'in');
    expect(rows()).toBe(1);
    expect(screen.getByRole('button', { name: 'Salary' })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Direction'), 'out');
    await user.selectOptions(screen.getByLabelText('Status'), 'paused');
    expect(rows()).toBe(1);
    expect(screen.getByRole('button', { name: 'ELSS SIP' })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Status'), 'all');
    await user.type(screen.getByLabelText('Search rules'), 'loan');
    expect(rows()).toBe(1);
    await user.type(screen.getByLabelText('Search rules'), 'zzz');
    expect(screen.getByText('No rules match these filters.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(rows()).toBe(4);
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
  });

  it('a rule’s name opens it for editing, where it can be deleted', async () => {
    const user = userEvent.setup();
    let deleted = '';
    renderRules([
      http.delete(url('/recurring/:id'), ({ params }) => {
        deleted = String(params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    ]);
    await user.click(await screen.findByRole('button', { name: 'Home loan EMI' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Edit rule' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Home loan EMI');
    expect(screen.getByLabelText(/^Name/)).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(deleted).toBe('r-emi'));
    await waitFor(() => expect(screen.queryByRole('heading', { level: 2, name: 'Edit rule' })).not.toBeInTheDocument());
  });

  it('"Run now" is off for a paused rule', async () => {
    const user = userEvent.setup();
    renderRules();
    await user.click(await screen.findByRole('button', { name: 'ELSS SIP' }));
    expect(screen.getByRole('button', { name: 'Run now' })).toBeDisabled();
  });
});

describe('Transactions page — URL-driven tabs', () => {
  it('?tab=recurring mounts the RecurringRules page (a second file)', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions?tab=recurring',
      handlers: txHandlers(),
    });

    // TWO <h1>s exist on this mount — 'Transactions' from the parent and 'Recurring
    // Transactions' from the child — so findByRole({level:1}) alone would throw on
    // multiple matches. Match by name.
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Recurring' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Transactions' }),
    ).toBeInTheDocument();
  });

  it('an unknown ?tab value falls back to Transactions, never a blank page', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions?tab=bogus', handlers: txHandlers() });
    expect((await screen.findAllByText('Grocery run')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { level: 2, name: 'Recurring' })).not.toBeInTheDocument();
    // "Recurring" also appears as the tab-switcher button's own label, so absence of
    // that heading (not absence of the text "recurring") is the real signal here.
    expect(screen.getByRole('tab', { name: /^transactions$/i })).toHaveAttribute('aria-selected', 'true');
  });

  it('?tab=constructor also falls back — an object-key lookup would wrongly accept it', async () => {
    // The reason the tab guard is TABS.includes(v), not TAB_META[v]: a plain object's
    // inherited keys (constructor, toString, __proto__, ...) are truthy lookups too.
    renderPage(<TransactionsPage />, { route: '/transactions?tab=constructor', handlers: txHandlers() });
    expect((await screen.findAllByText('Grocery run')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { level: 2, name: 'Recurring' })).not.toBeInTheDocument();
  });

  it('?tab=bogus&add=1 still opens the Add modal, over the (fallback) Transactions tab, and the bogus tab survives in the URL', async () => {
    // The one path where this fix intersects the ?add=1 mount effect's own documented
    // ordering-bug history: the effect strips `add`/`startDate`/`endDate` from the URL
    // but deliberately re-writes the RAW (unvalidated) tab value back in.
    renderPage(<><TransactionsPage /><SearchParamsProbe /></>, {
      route: '/transactions?tab=bogus&add=1',
      handlers: txHandlers(),
    });

    expect((await screen.findAllByText('Grocery run')).length).toBeGreaterThan(0);
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Add transaction' }),
    ).toBeInTheDocument();
    // Exact final state, not just "doesn't contain add=1" — pins both that `tab`
    // survives AND that every other param (add, or some other value like add=0) is gone.
    await waitFor(() => {
      expect(screen.getByTestId('search-params')).toHaveTextContent(/^tab=bogus$/);
    });
  });

  it('?import=1 (the old "Import statement" link) opens the Import tab', async () => {
    renderPage(<><TransactionsPage /><SearchParamsProbe /></>, {
      route: '/transactions?import=1',
      handlers: txHandlers(),
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Import a bank statement' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Import a bank statement' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /import/i })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => {
      expect(screen.getByTestId('search-params')).toHaveTextContent(/^tab=import$/);
    });
  });

  it('Import is a tab: picking it opens the panel, and closing it returns to the list', async () => {
    const user = userEvent.setup();
    renderPage(<><TransactionsPage /><SearchParamsProbe /></>, { route: '/transactions', handlers: txHandlers() });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    await user.click(screen.getByRole('tab', { name: /^import$/i }));
    expect(await screen.findByRole('region', { name: 'Import a bank statement' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Import a bank statement' })).toBeInTheDocument();
    expect(screen.getByTestId('search-params')).toHaveTextContent(/^tab=import$/);
    // The list's own controls (FY, Add) belong to the list, not the Import tab.
    expect(screen.queryByRole('link', { name: 'Add transaction' })).toBeNull();
    // Closing the tab is the page header's Cancel: back to the list.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('region', { name: 'Import a bank statement' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Transactions' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^transactions$/i })).toHaveAttribute('aria-selected', 'true');
  });

  it('?add=1 opens the add modal for a MEMBER', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions?add=1',
      handlers: txHandlers(),
      user: MEMBER_USER,
    });

    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Add transaction' }),
    ).toBeInTheDocument();
  });

  it('?add=1 opens the Add modal for an ADMIN in the whole-family view, adding for themselves', async () => {
    // The page stays on the whole family; the form's For starts on the admin.
    renderPage(<TransactionsPage />, {
      route: '/transactions?add=1',
      handlers: txHandlers(),
      memberSwitch: true,
    });

    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    // ADMIN is known only once the switch renders as a button (a member gets a label).
    await screen.findByRole('button', { name: 'Whose money to show' });

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Add transaction' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('For')).toHaveValue('u-admin'));
  });
});

describe('Transactions page — quick add deep link', () => {
  it('?add=1 with a draft opens the Add form pre-filled, and closing it forgets the draft', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions?add=1&amount=1284.50&description=Swiggy%20Instamart&type=INCOME',
      handlers: txHandlers(),
      user: MEMBER_USER,
    });
    await screen.findByRole('heading', { level: 2, name: 'Add transaction' });
    expect(document.querySelector('input[name="amount"]')).toHaveValue('1284.50');
    expect(screen.getByPlaceholderText(/swiggy order/i)).toHaveValue('Swiggy Instamart');
    expect(within(screen.getByRole('group', { name: 'Kind' })).getByRole('button', { name: 'Income' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { level: 2, name: 'Add transaction' })).toBeNull();
  });
});

describe('Transactions page — import result reports merchant memory', () => {
  async function importWith(result: Record<string, unknown>, { linkAccount = false } = {}) {
    const user = userEvent.setup();
    const { container } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers(),
        http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
        http.get(url('/category-rules'), () => HttpResponse.json({ data: [] })),
        http.post(url('/transactions/import'), () => HttpResponse.json({ data: {
          bank: 'HDFC', total: 10, imported: 10, duplicatesSkipped: 0, errors: [], warnings: [], ...result,
        } })),
      ],
    });
    await screen.findAllByText('Grocery run');
    await user.click(screen.getByRole('tab', { name: /^import$/i }));
    await screen.findByRole('region', { name: 'Import a bank statement' });
    if (linkAccount) {
      const link = screen.getByLabelText('Import into') as HTMLSelectElement;
      await within(link).findByRole('option', { name: /HDFC/ });
      await user.selectOptions(link, 'acc-1');
    }
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement,
      new File(['date,amount\n2025-06-01,100'], 'statement.csv', { type: 'text/csv' }));
    // On the Import tab the header has no Import button, so this is the panel's submit.
    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByText('Import complete');
  }

  it('shows how many rows were sorted from past categories', async () => {
    await importWith({ categorized: 2, rememberedCategories: 5 });
    // Anchored: the progress line "7 of 10 sorted using your past categories and rules" matches the bare phrase too.
    expect(screen.getByText(/^sorted using your past categories:/i)).toHaveTextContent('5');
    expect(screen.queryByText(/no saved category rules matched/i)).toBeNull();
  });

  it('does not claim "no rules matched" when memory sorted rows on its own', async () => {
    await importWith({ categorized: 0, rememberedCategories: 3 });
    expect(screen.queryByText(/no saved category rules matched/i)).toBeNull();
  });

  it('shows how many rows were tagged from past habits, and only when some were', async () => {
    await importWith({ rememberedTags: 4 });
    expect(screen.getByText(/tagged from your past habits/i)).toHaveTextContent('4');
  });

  it('says nothing about tags when history tagged no rows', async () => {
    await importWith({ rememberedTags: 0 });
    expect(screen.queryByText(/tagged from your past habits/i)).toBeNull();
  });

  // Relative to today's FY, so the tests don't depend on the date they run.
  const currentFY = getCurrentFY();
  const previousFY = getPreviousFY(currentFY);
  const fyStart = (fy: string) => Number(fy.slice(0, 4));

  it('says which financial year the imported rows are in, and offers to switch to it', async () => {
    const y = fyStart(previousFY);
    const user = userEvent.setup();
    await importWith({ dateRange: { from: `${y}-04-02T00:00:00.000Z`, to: `${y + 1}-03-30T00:00:00.000Z` } });

    const note = screen.getByRole('status', { name: /imported rows' dates/i });
    expect(note).toHaveTextContent(`02/04/${y} – 30/03/${y + 1}`);
    expect(note).toHaveTextContent(`FY ${previousFY}`);
    expect(note).toHaveTextContent(`You're viewing FY ${currentFY}`);

    await user.click(within(note).getByRole('button', { name: `View FY ${previousFY}` }));
    // Back on the list, now showing that year.
    const label = `FY ${previousFY.replace('-', '–')}`;
    expect(await screen.findByText(new RegExp(`transactions\\s+in ${label}$`))).toBeInTheDocument();
    expect(within(screen.getByRole('radiogroup', { name: 'Period' })).getByRole('radio', { name: `All of ${label}` })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByText(/you're viewing fy/i)).toBeNull();
  });

  it('only notes the dates when the rows are in the year being viewed', async () => {
    const y = fyStart(currentFY);
    await importWith({ dateRange: { from: `${y}-05-01T00:00:00.000Z`, to: `${y}-05-20T00:00:00.000Z` } });
    const note = screen.getByRole('status', { name: /imported rows' dates/i });
    expect(note).toHaveTextContent(`FY ${currentFY}`);
    expect(note).not.toHaveTextContent(/you're viewing/i);
    expect(within(note).queryByRole('button')).toBeNull();
  });

  it('names every year a statement spans, pointing at the latest one when none is being viewed', async () => {
    const older = getPreviousFY(previousFY);
    const y = fyStart(older);
    await importWith({ dateRange: { from: `${y}-12-01T00:00:00.000Z`, to: `${y + 1}-06-01T00:00:00.000Z` } });
    const note = screen.getByRole('status', { name: /imported rows' dates/i });
    expect(note).toHaveTextContent(`FY ${older} and ${previousFY}`);
    expect(within(note).getByRole('button', { name: `View FY ${previousFY}` })).toBeInTheDocument();
  });

  it('mentions the other years when the statement spans the viewed one too', async () => {
    const y = fyStart(previousFY);
    await importWith({ dateRange: { from: `${y}-12-01T00:00:00.000Z`, to: `${y + 1}-06-01T00:00:00.000Z` } });
    const note = screen.getByRole('status', { name: /imported rows' dates/i });
    expect(note).toHaveTextContent(/rows in other years show when you switch the year/i);
    expect(within(note).queryByRole('button')).toBeNull();
  });

  it('cannot offer a year the picker does not list, and says so', async () => {
    let old = currentFY;
    for (let i = 0; i < 6; i++) old = getPreviousFY(old);
    const y = fyStart(old);
    await importWith({ dateRange: { from: `${y}-05-01T00:00:00.000Z`, to: `${y}-05-02T00:00:00.000Z` } });
    const note = screen.getByRole('status', { name: /imported rows' dates/i });
    expect(within(note).queryByRole('button')).toBeNull();
    expect(note).toHaveTextContent(/older than the year picker/i);
  });

  it('names a run of three or more years by its ends', async () => {
    const oldest = getPreviousFY(getPreviousFY(previousFY));
    const y = fyStart(oldest);
    await importWith({ dateRange: { from: `${y}-05-01T00:00:00.000Z`, to: `${y + 2}-05-01T00:00:00.000Z` } });
    expect(screen.getByRole('status', { name: /imported rows' dates/i })).toHaveTextContent(`FY ${oldest} to ${previousFY}`);
  });

  it('says nothing about dates when the server sends none (nothing inserted, or an older server)', async () => {
    await importWith({ dateRange: null });
    expect(screen.queryByRole('status', { name: /imported rows' dates/i })).toBeNull();
  });

  it('links to what has been learned', async () => {
    await importWith({ rememberedCategories: 1 });
    expect(screen.getByRole('link', { name: /see what has been learned/i }))
      .toHaveAttribute('href', '/settings?tab=categories#learned');
  });

  it('offers to undo the import straight away, and says what was removed', async () => {
    server.use(http.post(url('/transactions/import/imp-9/undo'), () =>
      HttpResponse.json({ data: { removed: 10, partnersRemoved: 2 } })));
    await importWith({ importId: 'imp-9' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /undo import/i }));
    await user.click(screen.getByRole('button', { name: /remove 10 transactions/i }));
    // "Import complete" is a status line too now, so find the undo one by its text.
    const undone = await screen.findByText(/^Import undone:/);
    expect(undone).toHaveAttribute('role', 'status');
    expect(undone).toHaveTextContent('Import undone: 10 transactions removed, plus 2 linked transfer legs.');
    expect(screen.queryByRole('button', { name: /undo import/i })).toBeNull();
  });

  it('lists many PDF warnings in their own scroll box, with Done still below them', async () => {
    const warnings = Array.from({ length: 40 }, (_, i) => `Page ${i + 1}: a row could not be read and was skipped.`);
    await importWith({ warnings });
    expect(screen.getByText('40 warnings')).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Import warnings' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(40);
    expect(list).toHaveClass('max-h-32', 'overflow-y-auto');
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('says "1 warning" for a single warning', async () => {
    await importWith({ warnings: ['Opening balance row ignored.'] });
    expect(screen.getByText('1 warning')).toBeInTheDocument();
  });

  it('counts the linked cash legs in what undo would remove', async () => {
    await importWith({ importId: 'imp-9', imported: 10, linkedCount: 12 });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /undo import/i }));
    expect(screen.getByRole('button', { name: /remove 12 transactions/i })).toBeInTheDocument();
    expect(screen.getByText(/skipped rows as duplicates of these/i)).toBeInTheDocument();
  });

  it('ties the balance to the statement instead of overwriting it, and still offers undo', async () => {
    const bodies: unknown[] = [];
    const overwrite = vi.fn();
    server.use(
      http.put(url('/accounts/acc-1/balance-as-of'), async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ data: {
          currentBalance: '45230.50', derivedOpeningBalance: '50000', derivedOpeningBalanceDate: '2026-05-31T18:30:00.000Z',
        } });
      }),
      http.put(url('/accounts/acc-1'), () => { overwrite(); return HttpResponse.json({ data: {} }); }),
    );
    await importWith(
      // The statement ends later than the rows it inserted (its last days were duplicates).
      { importId: 'imp-9', dateRange: { from: '2026-06-01T04:00:00.000Z', to: '2026-06-20T04:00:00.000Z' }, statementEnd: '2026-06-30T20:00:00.000Z' },
      { linkAccount: true },
    );
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: /undo import/i })).toBeInTheDocument();
    expect(screen.getByText("Balance on the statement's last day")).toBeInTheDocument();
    // The statement's last row is 1 Jul in IST (20:00 UTC on 30 Jun).
    expect(screen.getByLabelText('Statement date')).toHaveValue('2026-07-01');
    await user.type(screen.getByLabelText('Statement balance'), '45230.50');
    await user.click(screen.getByRole('button', { name: 'Set balance' }));
    expect(await screen.findByRole('status', { name: 'Statement balance' })).toHaveTextContent('Opening balance set to ₹50,000.00 on 01/06/2026');
    expect(bodies).toEqual([{ balance: 45230.5, asOf: '2026-07-01' }]);
    expect(overwrite).not.toHaveBeenCalled();
    // Undo stays safe: the server keeps the statement figure by adjusting the opening balance.
    expect(screen.getByRole('button', { name: /undo import/i })).toBeInTheDocument();
  });

  it('offers no statement balance when no account was linked', async () => {
    await importWith({ importId: 'imp-9' });
    expect(screen.queryByLabelText('Statement balance')).toBeNull();
  });

  it('offers no undo when nothing was imported, or the server sent no import id', async () => {
    await importWith({ importId: 'imp-9', imported: 0, duplicatesSkipped: 10 });
    expect(screen.queryByRole('button', { name: /undo import/i })).toBeNull();
  });

  it('says nothing about memory when it sorted nothing (or the server is older)', async () => {
    await importWith({ categorized: 0 });
    expect(screen.queryByText(/^sorted using your past categories:/i)).toBeNull();
    expect(screen.getByText(/no saved category rules matched/i)).toBeInTheDocument();
  });
});

describe('Transactions page — import panel: steps, what we found, Back', () => {
  async function openImportTab(
    result: Record<string, unknown> = {},
    { gate, fail = false }: { gate?: Promise<void>; fail?: boolean } = {},
  ) {
    const user = userEvent.setup();
    const { container } = renderPage(<><TransactionsPage /><SearchParamsProbe /></>, {
      route: '/transactions',
      handlers: [
        ...txHandlers(),
        http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
        http.post(url('/transactions/import'), async () => {
          await gate;
          if (fail) return HttpResponse.json({ message: 'Could not read this statement' }, { status: 422 });
          return HttpResponse.json({ data: {
            bank: 'HDFC', total: 10, imported: 10, duplicatesSkipped: 0, errors: [], warnings: [], ...result,
          } });
        }),
      ],
    });
    await screen.findAllByText('Grocery run');
    await user.click(screen.getByRole('tab', { name: /^import$/i }));
    await screen.findByRole('region', { name: 'Import a bank statement' });
    const input = container.querySelector('input[type="file"][accept=".csv,.pdf"]') as HTMLInputElement;
    return { user, input };
  }

  const statement = () => new File(['date,amount\n2025-06-01,100'], 'statement.csv', { type: 'text/csv' });

  /** The label of the step marked aria-current="step", or null when none is (all done). */
  function currentStep() {
    const items = within(screen.getByRole('list', { name: 'Import steps' })).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining('Choose file'), expect.stringContaining('Review'), expect.stringContaining('Done'),
    ]);
    const current = items.filter((li) => li.getAttribute('aria-current') === 'step');
    expect(current.length).toBeLessThanOrEqual(1);
    return current[0]?.textContent?.replace(/^\d/, '') ?? null;
  }

  /** A result tile's figure, found by its label. */
  const tile = (label: string) => (screen.getByText(label, { selector: 'p' }).closest('[data-card]') as HTMLElement).children[1];
  /** A result tile's note line. */
  const tileNote = (label: string) => (screen.getByText(label, { selector: 'p' }).closest('[data-card]') as HTMLElement).children[2];

  it('the stepper moves from Choose file to Review on choosing a file, and is all done after the import', async () => {
    const { user, input } = await openImportTab();
    expect(currentStep()).toBe('Choose file');

    await user.upload(input, statement());
    expect(currentStep()).toBe('Review');

    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByText('Import complete');
    expect(currentStep()).toBeNull();
    // Done is the panel's button, not the stepper's label: it goes back to the list.
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('region', { name: 'Import a bank statement' })).toBeNull();
    expect(screen.getByRole('tab', { name: /^transactions$/i })).toHaveAttribute('aria-selected', 'true');
    // The list is the default tab, so the URL drops ?tab altogether.
    expect(screen.getByTestId('search-params')).toBeEmptyDOMElement();
  });

  it('the result tiles show new, already imported, and how many still need a category (imported − rules − memory)', async () => {
    const { user, input } = await openImportTab({ imported: 10, duplicatesSkipped: 4, categorized: 2, rememberedCategories: 5 });
    await user.upload(input, statement());
    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByText('Import complete');

    expect(tile('New')).toHaveTextContent(/^10$/);
    expect(tile('Already imported')).toHaveTextContent(/^4$/);
    expect(tile('Auto-categorised')).toHaveTextContent(/^7 of 10$/);
    expect(tileNote('Auto-categorised')).toHaveTextContent(/^3 need a category$/);
    expect(tile('Rows read')).toHaveTextContent(/^10$/);
    expect(tileNote('Rows read')).toHaveTextContent('HDFC format');
    expect(screen.getByText('7 of 10 sorted using your past categories and rules')).toBeInTheDocument();
  });

  it('counts every new row as needing a category when nothing sorted them (or the server is older), and never goes below zero', async () => {
    const first = await openImportTab({ imported: 6, duplicatesSkipped: 0, categorized: undefined, rememberedCategories: undefined });
    await first.user.upload(first.input, statement());
    await first.user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByText('Import complete');
    expect(tileNote('Auto-categorised')).toHaveTextContent(/^6 need a category$/);
    expect(screen.getByText('0 of 6 sorted using your past categories and rules')).toBeInTheDocument();
  });

  it('never shows a negative "need a category" when the sorted counts exceed the new rows', async () => {
    const { user, input } = await openImportTab({ imported: 2, categorized: 2, rememberedCategories: 1 });
    await user.upload(input, statement());
    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByText('Import complete');
    expect(tileNote('Auto-categorised')).toHaveTextContent(/^0 need a category$/);
  });

  it('the drop zone is a button: Enter or Space opens the file picker', async () => {
    const { user, input } = await openImportTab();
    const pick = vi.spyOn(input as HTMLInputElement, 'click').mockImplementation(() => {});
    const zone = screen.getByRole('button', { name: 'Choose a statement file' });
    zone.focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(pick).toHaveBeenCalledTimes(2);
    await user.keyboard('a');
    expect(pick).toHaveBeenCalledTimes(2);
  });

  it('Back clears the chosen file and returns to Choose file, and the same file can be picked again', async () => {
    const { user, input } = await openImportTab();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();

    await user.upload(input, statement());
    expect(screen.getByText('statement.csv')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^import$/i })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByText('statement.csv')).toBeNull();
    expect(screen.getByText('Drop a statement here')).toBeInTheDocument();
    // Only what the parsers read, and where the file goes.
    expect(screen.getByText(/CSV or digital PDF from HDFC, SBI, ICICI, Axis, or Kotak/)).toBeInTheDocument();
    expect(screen.getByText(/deleted immediately after import/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^import$/i })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(input.value).toBe('');
    expect(currentStep()).toBe('Choose file');

    // The input was cleared, so re-picking the very same file fires onChange again.
    await user.upload(input, statement());
    expect(screen.getByText('statement.csv')).toBeInTheDocument();
    expect(currentStep()).toBe('Review');
  });

  it('keeps the header Cancel disabled while an import runs, so its result (and Undo) is not lost', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { user, input } = await openImportTab({}, { gate });
    await user.upload(input, statement());
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(cancel).toBeEnabled();

    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await waitFor(() => expect(cancel).toBeDisabled());

    release();
    await screen.findByText('Import complete');
    await waitFor(() => expect(cancel).toBeEnabled());
  });

  it('clears a failed import\'s error once another file is chosen', async () => {
    const { user, input } = await openImportTab({}, { fail: true });
    await user.upload(input, statement());
    await user.click(screen.getByRole('button', { name: /^import$/i }));
    // The panel's own line; the same message also goes out as a toast.
    const inPanel = () => within(screen.getByRole('region', { name: 'Import a bank statement' })).queryByText('Could not read this statement');
    await waitFor(() => expect(inPanel()).toBeInTheDocument());

    await user.upload(input, new File(['date,amount\n2025-06-02,200'], 'other.csv', { type: 'text/csv' }));
    expect(screen.getByText('other.csv')).toBeInTheDocument();
    expect(inPanel()).toBeNull();
  });

  it('previews a statement before importing, renders summary/warnings/rows/truncation, and clears on input changes', async () => {
    server.use(
      http.post(url('/transactions/import/preview'), () => HttpResponse.json({
        data: {
          bank: 'ICICI',
          total: 52,
          willImport: 50,
          duplicatesSkipped: 2,
          fuzzyDuplicatesSkipped: 1,
          cashLegsToCreate: 1,
          categorized: 30,
          rememberedCategories: 5,
          rememberedTags: 2,
          supersededByAnchorCount: 1,
          dateRange: { from: '2025-04-01T00:00:00.000Z', to: '2025-04-10T00:00:00.000Z' },
          statementEnd: '2025-04-10T00:00:00.000Z',
          parseErrors: [{ row: 4, message: 'Invalid date', raw: 'bad' }],
          warnings: ['1 row matched an existing transaction'],
          rows: [
            {
              date: '2025-04-01T00:00:00.000Z',
              description: 'Grocery mart',
              amount: 450,
              type: 'EXPENSE',
              paymentMode: 'UPI',
              categoryId: CATEGORIES[0].id,
              categorySource: 'rule',
              status: 'new',
              isCashTransfer: false,
              supersededByAnchor: false,
            },
            {
              date: '2025-04-02T00:00:00.000Z',
              description: 'ATM WDL',
              amount: 2000,
              type: 'EXPENSE',
              paymentMode: 'CASH',
              categoryId: null,
              categorySource: null,
              status: 'new',
              isCashTransfer: true,
              supersededByAnchor: true,
            },
            {
              date: '2025-04-03T00:00:00.000Z',
              description: 'Salary credit',
              amount: 50000,
              type: 'INCOME',
              paymentMode: 'NEFT',
              categoryId: 'unknown-cat',
              categorySource: 'memory',
              status: 'fuzzy_duplicate',
              isCashTransfer: false,
              supersededByAnchor: false,
            },
            {
              date: '2025-04-04T00:00:00.000Z',
              description: 'Already imported',
              amount: 100,
              type: 'EXPENSE',
              paymentMode: null,
              categoryId: null,
              categorySource: null,
              status: 'duplicate',
              isCashTransfer: false,
              supersededByAnchor: false,
            },
          ],
          rowsTruncated: true,
        },
      })),
    );

    const { user, input } = await openImportTab();
    await user.upload(input, statement());
    await user.click(screen.getByRole('button', { name: /^preview$/i }));

    const previewCard = await screen.findByLabelText('Import preview');
    expect(within(previewCard).getByText(/Nothing has been saved yet/i)).toBeInTheDocument();
    expect(within(previewCard).getByText('+ 1 cash leg')).toBeInTheDocument();
    expect(within(previewCard).getByText('1 parse error skipped')).toBeInTheDocument();
    expect(within(previewCard).getByRole('list', { name: 'Preview warnings' })).toHaveTextContent('1 row matched');
    expect(within(previewCard).getByText('Grocery mart')).toBeInTheDocument();
    expect(within(previewCard).getByText(CATEGORIES[0].name)).toBeInTheDocument();
    expect(within(previewCard).getByText('Cash transfer')).toBeInTheDocument();
    expect(within(previewCard).getByText('New (before anchor)')).toBeInTheDocument();
    expect(within(previewCard).getByText('Likely duplicate')).toBeInTheDocument();
    expect(within(previewCard).getByText('Uncategorised')).toBeInTheDocument();
    expect(within(previewCard).getByText(/Showing first 4 of 52 rows/i)).toBeInTheDocument();

    // Changing the target account clears the stale preview immediately.
    await user.selectOptions(screen.getByLabelText('Import into'), '');
    expect(screen.queryByLabelText('Import preview')).toBeNull();

    // Changing manual bank hint also keeps preview cleared after re-previewing.
    await user.click(screen.getByRole('button', { name: /^preview$/i }));
    await screen.findByLabelText('Import preview');
    await user.selectOptions(screen.getByLabelText(/bank format/i), 'ICICI');
    expect(screen.queryByLabelText('Import preview')).toBeNull();

    // Proceeding from Preview to Import succeeds.
    await user.click(screen.getByRole('button', { name: /^preview$/i }));
    await screen.findByLabelText('Import preview');
    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByText('Import complete');
    expect(screen.queryByLabelText('Import preview')).toBeNull();
  });

  it('shows preview errors and clears them when the PDF password changes', async () => {
    server.use(
      http.post(url('/transactions/import/preview'), () =>
        HttpResponse.json({ message: 'PDF is password-protected' }, { status: 400 }),
      ),
    );
    const { user, input } = await openImportTab();
    await user.upload(input, new File(['%PDF-1.4'], 'statement.pdf', { type: 'application/pdf' }));
    await user.click(screen.getByRole('button', { name: /^preview$/i }));

    const region = screen.getByRole('region', { name: 'Import a bank statement' });
    await waitFor(() => expect(within(region).getByText('PDF is password-protected')).toBeInTheDocument());

    await user.type(screen.getByLabelText(/pdf password/i), 'secret');
    expect(within(region).queryByText('PDF is password-protected')).toBeNull();
  });
});

describe('Transactions page — quick add while the form is open', () => {
  it('a second quick add replaces the draft in the already-open form', async () => {
    const user = userEvent.setup();
    renderPage(
      <>
        <TransactionsPage />
        <QuickAddLink />
      </>,
      { route: '/transactions?add=1&amount=450&description=swiggy', handlers: txHandlers(), user: MEMBER_USER },
    );
    await screen.findByRole('heading', { level: 2, name: 'Add transaction' });
    expect(screen.getByPlaceholderText(/swiggy order/i)).toHaveValue('swiggy');
    await user.click(screen.getByRole('button', { name: 'second quick add' }));
    await waitFor(() => expect(screen.getByPlaceholderText(/swiggy order/i)).toHaveValue('zomato'));
    expect(document.querySelector('input[name="amount"]')).toHaveValue('99');
  });
});

function QuickAddLink() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate('/transactions?add=1&amount=99&description=zomato')}>
      second quick add
    </button>
  );
}

describe('Transactions page — member filter persists across tabs', () => {
  it('a selection made on Transactions survives Recurring -> back to Transactions, sent as the real outgoing param on each', async () => {
    const user = userEvent.setup();
    const txRequests: (string | null)[] = [];
    const recurringRequests: (string | null)[] = [];
    renderPage(<TransactionsPage />, {
      memberSwitch: true,
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), ({ request }) => {
          // The "Needs a category" tile's and the year's count queries are not the list request.
          const p = new URL(request.url).searchParams;
          if (p.has('uncategorized') || p.get('limit') === '1') return HttpResponse.json({ data: [], pagination: PAGINATION });
          txRequests.push(new URL(request.url).searchParams.get('targetUserId'));
          return HttpResponse.json({ data: [TX], pagination: PAGINATION });
        }),
        http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data: [] })),
        http.get(url('/dashboard/cashflow'), () => HttpResponse.json({ data: [] })),
    ...txExtras(),
        http.get(url('/category-rules'), () => HttpResponse.json({ data: [] })),
        http.get(url('/recurring'), ({ request }) => {
          recurringRequests.push(new URL(request.url).searchParams.get('targetUserId'));
          return HttpResponse.json({ data: [] });
        }),
        http.get(url('/loans'), () => HttpResponse.json({ data: [] })),
        http.get(url('/investments/sip'), () => HttpResponse.json({ data: [] })),
        http.get(url('/insurance'), () => HttpResponse.json({ data: [] })),
      ],
    });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    await waitFor(() => expect(txRequests).toEqual([null]));

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(txRequests).toEqual([null, 'u-member']));

    await user.click(screen.getByRole('tab', { name: /^recurring\b/i }));
    await screen.findByRole('heading', { level: 2, name: 'Recurring' });
    // The regression this guards: before the fix, RecurringRulesPage held its own
    // independent viewUserId state and this request would carry no targetUserId param
    // at all (null). The Recurring tab's count is fetched from the list tab too, so the
    // whole-family request comes first; every one after the pick must carry the member.
    await waitFor(() => expect(recurringRequests).toContain('u-member'));
    const afterPick = recurringRequests.slice(recurringRequests.indexOf('u-member'));
    expect(afterPick.every((id) => id === 'u-member')).toBe(true);
    expect(recurringRequests.slice(0, recurringRequests.indexOf('u-member'))).toEqual([null]);
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/);

    await user.click(screen.getByRole('tab', { name: /^transactions$/i }));
    expect((await screen.findAllByText('Grocery run')).length).toBeGreaterThan(0);
    // Unlike Assets.tsx's `assets` query, the transactions query has no `enabled` gate
    // on activeTab — it's always mounted with the always-visible parent, so it was
    // already re-fetched at the point of selection above and switching tabs triggers no
    // further request. Asserted once, after the DOM has settled on the returned tab
    // (a waitFor here would only prove the array reaches this shape, not that it stays
    // there — it resolves on the first passing check).
    expect(txRequests).toEqual([null, 'u-member']);
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/);
  });

  it('changing the member while on the Recurring tab immediately re-scopes it', async () => {
    const user = userEvent.setup();
    const recurringRequests: (string | null)[] = [];
    renderPage(<TransactionsPage />, {
      memberSwitch: true,
      route: '/transactions?tab=recurring',
      handlers: txHandlers({ recurringRequests }),
    });
    await screen.findByRole('heading', { level: 2, name: 'Recurring' });
    await waitFor(() => expect(recurringRequests).toEqual([null]));

    await pickMember(user, 'Ravi');

    await waitFor(() => expect(recurringRequests).toEqual([null, 'u-member']));
  });

  it('the selector is absent for a MEMBER role on both tabs', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions', user: MEMBER_USER, handlers: txHandlers(), memberSwitch: true,
    });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    expect(await screen.findByText('Mine + shared')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Whose money to show' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: /member/i })).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^recurring\b/i }));
    await screen.findByRole('heading', { level: 2, name: 'Recurring' });
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    // A member's view is always their own, so no own-data note either.
    expect(screen.queryByText(/Showing your data only/)).toBeNull();
  });

  it('with nobody chosen, only Import says it shows the admin\'s own data; Transactions and Recurring are family-wide; picking a member clears it', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers(), memberSwitch: true });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    // Wait for ADMIN to be known before asserting a negative.
    expect(await screen.findByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Everyone/);
    // The transactions list really is family-wide, so no note.
    expect(screen.queryByText(/Showing your data only/)).toBeNull();

    await user.click(screen.getByRole('tab', { name: /^recurring\b/i }));
    await screen.findByRole('heading', { level: 2, name: 'Recurring' });
    // Recurring lists the whole family under "Everyone", so no own-data note.
    expect(screen.queryByText(/Showing your data only/)).toBeNull();

    await user.click(screen.getByRole('tab', { name: /^import$/i }));
    expect(await screen.findByText(/Showing your data only \(statements import to one member's account\)\./)).toBeInTheDocument();

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.queryByText(/Showing your data only/)).toBeNull());

    await user.click(screen.getByRole('tab', { name: /^recurring\b/i }));
    await screen.findByRole('heading', { level: 2, name: 'Recurring' });
    expect(screen.queryByText(/Showing your data only/)).toBeNull();
  });
});

describe('Transactions page — Recurring tab mutations carry the selected member', () => {
  it('Generate Now carries the selected member as targetUserId', async () => {
    const user = userEvent.setup();
    let capturedParam: string | null = null;
    renderPage(<TransactionsPage />, {
      memberSwitch: true,
      route: '/transactions?tab=recurring',
      handlers: [
        ...txHandlers({ rules: [RULE] }),
        http.post(url('/recurring/generate'), ({ request }) => {
          capturedParam = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: { generated: 1 } });
        }),
      ],
    });
    await screen.findByRole('button', { name: 'Gym membership' });
    await pickMember(user, 'Ravi');

    await user.click(screen.getByRole('button', { name: /run due rules now/i }));

    await waitFor(() => expect(capturedParam).toBe('u-member'));
  });

  it('creating a rule carries the selected member as targetUserId', async () => {
    const user = userEvent.setup();
    let capturedParam: string | null = null;
    renderPage(<TransactionsPage />, {
      memberSwitch: true,
      route: '/transactions?tab=recurring',
      handlers: [
        ...txHandlers({ transactions: [] }),
        http.post(url('/recurring'), ({ request }) => {
          capturedParam = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: { ...RULE, id: 'rule-new' } }, { status: 201 });
        }),
      ],
    });
    await screen.findByRole('heading', { level: 2, name: 'Recurring' });
    await pickMember(user, 'Ravi');

    await user.click(screen.getByRole('button', { name: /new recurring rule/i }));
    await user.type(screen.getByLabelText(/^Name/), 'Netflix');
    await user.type(screen.getByLabelText(/^Amount/), '499');
    await user.selectOptions(await screen.findByLabelText(/^Category/), 'cat-food');
    await user.selectOptions(screen.getByLabelText(/^Account/), 'acc-1');
    // Starts already defaults to today.
    await user.click(screen.getByRole('button', { name: 'Save rule' }));

    await waitFor(() => expect(capturedParam).toBe('u-member'));
  });

  it('applying (Zap) a rule targets the rule owner, not the current viewUserId selection', async () => {
    const user = userEvent.setup();
    let capturedParam: string | null = null;
    renderPage(<TransactionsPage />, {
      memberSwitch: true,
      route: '/transactions?tab=recurring',
      handlers: [
        ...txHandlers({ rules: [RULE] }),
        http.post(url('/transactions'), ({ request }) => {
          capturedParam = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: { ...TX, id: 'tx-applied' } }, { status: 201 });
        }),
      ],
    });
    await screen.findByRole('button', { name: 'Gym membership' });
    // Deliberately select a DIFFERENT member than the rule's own owner (u-member) to
    // prove apply targets rule.userId, not the shared selector's current value.
    await pickMember(user, 'Asha');

    await user.click(screen.getByRole('button', { name: 'Gym membership' }));
    await user.click(screen.getByRole('button', { name: 'Run now' }));

    await waitFor(() => expect(capturedParam).toBe('u-member'));
  });

  it('shows a holding-linked rule label and passes assetLink (without categoryId) on Run now', async () => {
    const user = userEvent.setup();
    let capturedBody: any = null;
    const rdRule = {
      ...RULE,
      id: 'rule-rd',
      description: 'Monthly RD',
      categoryId: null,
      category: null,
      recurringDepositId: 'rd-1',
      recurringDeposit: { bankName: 'HDFC RD' },
    };
    renderPage(<TransactionsPage />, {
      route: '/transactions?tab=recurring',
      handlers: [
        ...txHandlers({ rules: [rdRule] }),
        http.post(url('/transactions'), async ({ request }) => {
          capturedBody = await request.json();
          return HttpResponse.json({ data: { ...TX, id: 'tx-rd' } }, { status: 201 });
        }),
      ],
    });
    expect(await screen.findByText(/Recurring deposit · HDFC RD/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Monthly RD' }));
    await user.click(screen.getByRole('button', { name: 'Run now' }));

    await waitFor(() => expect(capturedBody).toMatchObject({
      description: 'Monthly RD',
      type: 'EXPENSE',
      assetLink: { kind: 'RECURRING_DEPOSIT', id: 'rd-1' },
    }));
    expect(capturedBody.categoryId).toBeUndefined();
  });

  // Both mutations create transactions server-side (generate bulk-creates, apply POSTs
  // /transactions directly — the same endpoint AddTransactionModal's create mutation
  // uses) so both need the same invalidation contract, not just ['transactions'].
  it('Generate Now invalidates the full key set on success', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions?tab=recurring',
      handlers: [
        ...txHandlers({ rules: [RULE] }),
        http.post(url('/recurring/generate'), () => HttpResponse.json({ data: { generated: 1 } })),
      ],
    });
    await screen.findByRole('button', { name: 'Gym membership' });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('button', { name: /run due rules now/i }));

    await waitFor(() => {
      for (const key of FULL_INVALIDATION_KEYS) expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
    });
  });

  it('Apply Now invalidates the full key set on success', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions?tab=recurring',
      handlers: [
        ...txHandlers({ rules: [RULE] }),
        http.post(url('/transactions'), () => HttpResponse.json({ data: { ...TX, id: 'tx-applied' } }, { status: 201 })),
      ],
    });
    await screen.findByRole('button', { name: 'Gym membership' });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('button', { name: 'Gym membership' }));
    await user.click(screen.getByRole('button', { name: 'Run now' }));

    await waitFor(() => {
      for (const key of FULL_INVALIDATION_KEYS) expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
    });
  });

  it('a selection made on Transactions is inherited by Recurring — Generate Now and Create Rule both carry it', async () => {
    const user = userEvent.setup();
    let generateParam: string | null = null;
    renderPage(<TransactionsPage />, {
      memberSwitch: true,
      route: '/transactions',
      handlers: [
        ...txHandlers({ rules: [RULE] }),
        http.post(url('/recurring/generate'), ({ request }) => {
          generateParam = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: { generated: 1 } });
        }),
      ],
    });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    // Selection made on the TRANSACTIONS tab — the Recurring tab has no selector of its
    // own; the app-wide switch scopes both.
    await pickMember(user, 'Ravi');

    await user.click(screen.getByRole('tab', { name: /^recurring\b/i }));
    await screen.findByRole('button', { name: 'Gym membership' });
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/);

    await user.click(screen.getByRole('button', { name: /run due rules now/i }));
    await waitFor(() => expect(generateParam).toBe('u-member'));
  });
});

// ─── Category picker ordering ────────────────────────────────────────────────

/** Travel › {Auto, Cab}, deliberately out of order and interleaved with a root. */
const NESTED_CATEGORIES = [
  { id: 'cab', name: 'Cab', type: 'EXPENSE', parentId: 'travel', icon: '🚕' },
  { id: 'groceries', name: 'Groceries', type: 'EXPENSE', parentId: null, icon: '🛒' },
  { id: 'travel', name: 'Travel', type: 'EXPENSE', parentId: null, icon: '🧳' },
  { id: 'auto', name: 'Auto', type: 'EXPENSE', parentId: 'travel', icon: '🛺' },
];

describe('Transactions — the category picker is a tree', () => {
  it('lists each child directly under its parent, not alphabetically by leaf name', async () => {
    // Sorted by leaf name, "Cab" filed under C and "Travel" under T — a sub-category and
    // its parent could sit far apart with only the label to relate them.
    // ?add=1 opens the create dialog; there is no toolbar button for it.
    renderPage(<TransactionsPage />, {
      route: '/transactions?add=1',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/categories'), () => HttpResponse.json({ data: NESTED_CATEGORIES })),
        ...txHandlers(),
      ],
    });

    const select = await screen.findByLabelText(/^Category/i);
    const labels = Array.from(select.querySelectorAll('option'))
      .map((o) => o.textContent ?? '')
      .filter((t) => !t.includes('Choose'));

    const names = labels.map((l) => l.replace(/[\s\u00A0└]/g, '').replace(/[^\w]/g, ''));
    expect(names).toEqual(['Groceries', 'Travel', 'Auto', 'Cab']);
  });

  it('indents a child so the hierarchy is visible in the dropdown', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions?add=1',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/categories'), () => HttpResponse.json({ data: NESTED_CATEGORIES })),
        ...txHandlers(),
      ],
    });

    const select = await screen.findByLabelText(/^Category/i);
    const cab = Array.from(select.querySelectorAll('option')).find((o) => o.textContent?.includes('Cab'))!;

    expect(cab.textContent).toContain('└');
    // Non-breaking, because browsers collapse ordinary leading spaces in an <option>.
    expect(cab.textContent!.startsWith('\u00A0')).toBe(true);
  });
});

// ─── Search: the cursor bug ───────────────────────────────────────────────────

/**
 * `search` is server-side (fetchTransactions sends it as a query param) and it sat
 * inside the useInfiniteQuery key, so every keystroke produced a NEW key. With no
 * placeholderData, a new key has no cached data — status is `pending`, isLoading flips
 * true, and `if (isLoading) return <PageLoader />` replaced the WHOLE page, search input
 * included. A fresh, unfocused input mounted once the new results landed. One letter,
 * cursor gone.
 *
 * Real timers throughout — 300ms debounce, well inside findBy*'s default 1000ms budget.
 * See CommandPalette.test.tsx for the same call.
 */
describe('Transactions page — search', () => {
  // The search box sits in the list's filter row, always visible once the list loads.
  const findSearch = async () => {
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    return screen.findByRole('textbox', { name: 'Search transactions' });
  };

  it('VQ1: keeps focus across a whole word, not just the second letter', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });

    const search = await findSearch();
    await user.type(search, 'grocer');

    // The old bug: the SECOND keystroke unmounted this element and a new one took its
    // place, unfocused. Asserting focus after typing more than one letter is the point.
    await waitFor(() => expect(search).toHaveFocus());
    expect(search).toHaveValue('grocer');
  });

  it('VQ2: fires exactly one request, for the settled term, not one per keystroke', async () => {
    const user = userEvent.setup();
    const seenSearchParams: string[] = [];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), ({ request }) => {
          // The "Needs a category" tile's and the year's count queries are not the list request.
          const p = new URL(request.url).searchParams;
          if (p.has('uncategorized') || p.get('limit') === '1') return HttpResponse.json({ data: [], pagination: PAGINATION });
          seenSearchParams.push(new URL(request.url).searchParams.get('search') ?? '');
          return HttpResponse.json({ data: [TX], pagination: PAGINATION });
        }),
        ...txHandlers().slice(1),
      ],
    });

    const search = await findSearch();
    await user.type(search, 'grocery');

    // Wait for the debounced request to land, then confirm nothing further arrives.
    await waitFor(() => expect(seenSearchParams).toContain('grocery'));
    await new Promise((r) => setTimeout(r, 350));

    // One request on mount (search=''), one for the settled term. Not one per letter.
    expect(seenSearchParams).toEqual(['', 'grocery']);
  });

  it('VQ3: a genuine first load still shows PageLoader (the guard is not dead)', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    // Queried synchronously, same as the smoke test above — this is the transition, not
    // the settled state.
    expect(screen.getByRole('status')).toBeInTheDocument();
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
  });

  it('VQ4: a chip filter still refetches correctly alongside a debounced search', async () => {
    const user = userEvent.setup();
    const seenTypeParams: Array<string | null> = [];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), ({ request }) => {
          // The "Needs a category" tile's and the year's count queries are not the list request.
          const p = new URL(request.url).searchParams;
          if (p.has('uncategorized') || p.get('limit') === '1') return HttpResponse.json({ data: [], pagination: PAGINATION });
          seenTypeParams.push(new URL(request.url).searchParams.get('type'));
          return HttpResponse.json({ data: [TX], pagination: PAGINATION });
        }),
        ...txHandlers().slice(1),
      ],
    });

    await findSearch();
    // The Type select is click-driven, not typed — it must not be debounced.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'EXPENSE');

    await waitFor(() => expect(seenTypeParams).toContain('EXPENSE'));
  });

  it('VQ5: paging (Next) still works after a search settles', async () => {
    const user = userEvent.setup();
    const PAGE_1 = { total: 2, hasMore: true, nextCursor: 'cursor-2' };
    const PAGE_2 = { total: 2, hasMore: false, nextCursor: null };
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), ({ request }) => {
          const cursor = new URL(request.url).searchParams.get('cursor');
          return HttpResponse.json(
            cursor === 'cursor-2'
              ? { data: [{ ...TX, id: 'tx-2', description: 'Grocery run 2' }], pagination: PAGE_2 }
              : { data: [TX], pagination: PAGE_1 },
          );
        }),
        ...txHandlers().slice(1),
      ],
    });

    const search = await findSearch();
    await user.type(search, 'grocery');
    await waitFor(() => expect(screen.getAllByText('Grocery run').length).toBeGreaterThan(0));
    // The debounce has to settle — Next is deliberately disabled while it has not
    // (VQ5 continued: paging a stale term must not fetch a page of the old one).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => {
      expect(screen.getAllByText('Grocery run 2').length).toBeGreaterThan(0);
    });
  });
});

// ─── The list's filter row and pager ──────────────────────────────────────────
describe('Transactions page — filter row and pager', () => {
  /** Records each list request's query string (not the stat tile's limit=1 count). */
  function listHandler(seen: URLSearchParams[], respond?: (params: URLSearchParams) => unknown) {
    return http.get(url('/transactions'), ({ request }) => {
      const params = new URL(request.url).searchParams;
      if (params.get('limit') === '1') return HttpResponse.json({ data: [], pagination: PAGINATION });
      seen.push(params);
      return HttpResponse.json(respond ? respond(params) as Record<string, unknown> : { data: [TX], pagination: PAGINATION });
    });
  }

  it('Next fetches the next page by cursor and shows its range; Previous goes back without refetching', async () => {
    const user = userEvent.setup();
    const seen: URLSearchParams[] = [];
    const page1 = Array.from({ length: 50 }, (_, i) => ({ ...TX, id: `tx-p1-${i}`, description: `First page row ${i}` }));
    const page2 = [{ ...TX, id: 'tx-p2-0', description: 'Second page row' }];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        listHandler(seen, (params) => params.get('cursor') === 'cursor-2'
          ? { data: page2, pagination: { total: 51, hasMore: false, nextCursor: null } }
          : { data: page1, pagination: { total: 51, hasMore: true, nextCursor: 'cursor-2' } }),
        ...txHandlers().slice(1),
      ],
    });
    expect(await screen.findByText(/^Showing 1–50 of 51/)).toBeInTheDocument();
    const previous = screen.getByRole('button', { name: 'Previous' });
    expect(previous).toBeDisabled();
    expect(seen.map((p) => p.get('cursor'))).toEqual([null]);

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText(/^Showing 51–51 of 51/)).toBeInTheDocument();
    expect(seen.map((p) => p.get('cursor'))).toEqual([null, 'cursor-2']);
    expect(screen.getAllByRole('button', { name: 'Second page row' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'First page row 0' })).toBeNull();
    // The last page: nothing further to fetch.
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    await user.click(previous);
    expect(await screen.findByText(/^Showing 1–50 of 51/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'First page row 0' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Second page row' })).toBeNull();
    // Already loaded: going back is not another request.
    expect(seen.map((p) => p.get('cursor'))).toEqual([null, 'cursor-2']);
  });

  it('opens on this month, keeps the whole year\'s count in the eyebrow, and the Period select moves between month and year', async () => {
    const user = userEvent.setup();
    const seen: URLSearchParams[] = [];
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: [listHandler(seen), ...txHandlers().slice(1)] });
    // A month is where you are looking, not a filter: the eyebrow still counts the year.
    expect(await screen.findByText(/transactions\s+this financial year$/)).toBeInTheDocument();

    const now = new Date();
    const thisMonth = getISTMonthKey(now);
    const [y, m] = thisMonth.split('-').map(Number);
    const lastDay = String(new Date(y, m, 0).getDate()).padStart(2, '0');
    await waitFor(() => expect(seen.at(-1)?.get('startDate')).toBe(`${thisMonth}-01`));
    expect(seen.at(-1)?.get('endDate')).toBe(`${thisMonth}-${lastDay}`);
    const period = screen.getByRole('radiogroup', { name: 'Period' });
    const monthChip = within(period).getByRole('radio', { name: `${new Date(y, m - 1, 1).toLocaleString('en-IN', { month: 'long' })} ${y}` });
    expect(monthChip).toHaveAttribute('aria-checked', 'true');
    // Nothing narrows the list: no count badge on More filters.
    expect(screen.getByRole('button', { name: 'More filters' }).textContent).toBe('');

    // The whole year clears both dates.
    await user.click(within(period).getByRole('radio', { name: /^All/ }));
    await waitFor(() => expect(seen.at(-1)?.get('startDate')).toBeNull());
    expect(seen.at(-1)?.get('endDate')).toBeNull();

    // And back to the month.
    await user.click(monthChip);
    await waitFor(() => expect(seen.at(-1)?.get('startDate')).toBe(`${thisMonth}-01`));
    expect(screen.getByText(/transactions\s+this financial year$/)).toBeInTheDocument();
  });

  it('a day on the Daily spending strip narrows the list to it; its chip, or the day again, brings the month back', async () => {
    const user = userEvent.setup();
    const seen: URLSearchParams[] = [];
    const month = getISTMonthKey(new Date());
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        listHandler(seen),
        http.get(url('/dashboard/daily-spend'), () => HttpResponse.json({ data: { month, days: [500, ...new Array(30).fill(0)], total: 500 } })),
        ...txHandlers().slice(1),
      ],
    });
    const strip = await screen.findByRole('region', { name: 'Daily spending' });
    const first = await within(strip).findByRole('button', { name: /^\w{3}, 01\/.*: spent ₹500$/ });
    await user.click(first);
    await waitFor(() => expect(seen.at(-1)?.get('startDate')).toBe(`${month}-01`));
    expect(seen.at(-1)?.get('endDate')).toBe(`${month}-01`);
    expect(first).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: /only\. Show all days$/ }));
    await waitFor(() => expect(seen.at(-1)?.get('endDate')).not.toBe(`${month}-01`));
    expect(seen.at(-1)?.get('startDate')).toBe(`${month}-01`);

    await user.click(first);
    await waitFor(() => expect(seen.at(-1)?.get('endDate')).toBe(`${month}-01`));
    await user.click(first);
    await waitFor(() => expect(seen.at(-1)?.get('endDate')).not.toBe(`${month}-01`));
  });

  it('Another period picks an earlier month, or another year', async () => {
    const user = userEvent.setup();
    const seen: URLSearchParams[] = [];
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: [listHandler(seen), ...txHandlers().slice(1)] });
    await screen.findAllByText('Grocery run');
    const other = screen.getByRole('combobox', { name: 'Another period' });
    const earlier = within(other).queryAllByRole('option').filter((o) => (o as HTMLOptionElement).value.startsWith('m:'));
    if (earlier.length) {
      const value = (earlier[0] as HTMLOptionElement).value;
      await user.selectOptions(other, value);
      const [y, m] = value.slice(2).split('-').map(Number);
      await waitFor(() => expect(seen.at(-1)?.get('startDate')).toBe(`${y}-${String(m).padStart(2, '0')}-01`));
      // An earlier month is not one of the chips, so none of them is picked.
      expect(within(screen.getByRole('radiogroup', { name: 'Period' })).queryByRole('radio', { checked: true })).toBeNull();
    }
    await user.selectOptions(other, `fy:${getPreviousFY(getCurrentFY())}`);
    expect(await screen.findByText(new RegExp(`transactions\\s+in FY ${getPreviousFY(getCurrentFY()).replace('-', '–')}$`))).toBeInTheDocument();
  });

  it('the Recurring and Subscriptions tabs carry their counts', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/subscriptions'), () => HttpResponse.json({ data: [{ id: 's1' }, { id: 's2' }] })),
        ...txHandlers({ rules: [RULE] }),
      ],
    });
    expect(await screen.findByRole('tab', { name: 'Recurring 1' })).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: 'Subscriptions 2' })).toBeInTheDocument();
  });

  it('Select turns on row checkboxes for bulk actions, and Done selecting turns them off', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    await screen.findAllByText('Grocery run');
    expect(screen.queryByRole('checkbox', { name: 'Select Grocery run' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Grocery run' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done selecting' }));
    expect(screen.queryByRole('checkbox', { name: 'Select Grocery run' })).toBeNull();
    expect(screen.queryByText('1 selected')).toBeNull();
  });

  it('a month with nothing in it offers the whole year, when the year has some', async () => {
    const user = userEvent.setup();
    const seen: URLSearchParams[] = [];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), ({ request }) => {
          const params = new URL(request.url).searchParams;
          if (params.get('limit') === '1' && !params.has('uncategorized')) return HttpResponse.json({ data: [], pagination: { ...PAGINATION, total: 12 } });
          seen.push(params);
          const empty = params.has('startDate') || params.has('uncategorized');
          return HttpResponse.json({ data: empty ? [] : [TX], pagination: { ...PAGINATION, total: empty ? 0 : 1 } });
        }),
        ...txHandlers().slice(1),
      ],
    });
    expect(await screen.findByText(/^Nothing in .+ yet\.$/)).toBeInTheDocument();
    expect(screen.getByText(/^12 transactions\s+this financial year$/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show the whole year' }));
    expect(await screen.findAllByText(TX.description)).not.toHaveLength(0);
    expect(within(screen.getByRole('radiogroup', { name: 'Period' })).getByRole('radio', { name: /^All/ })).toHaveAttribute('aria-checked', 'true');
  });

  it('groups rows under a header per IST day, with that day\'s spending from the summary', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        // The summary covers every page, so its day totals win over the rows on screen.
        http.get(url('/transactions/summary'), () => HttpResponse.json({
          data: { count: 3, spent: 125200, received: 50000, byDay: [{ date: '2025-05-30', spent: 200 }, { date: '2025-06-01', spent: 125000 }] },
        })),
        ...txHandlers({
          transactions: [
            TX, // Sun 1 Jun, ₹1,25,000 out
            { ...TX, id: 'tx-salary', description: 'Salary', type: 'INCOME', amount: 50000 },
            { ...TX, id: 'tx-petrol', description: 'Petrol', amount: 200, date: '2025-05-30T06:00:00.000Z' },
          ],
        }),
      ],
    });
    const sunday = await screen.findByRole('region', { name: 'Sun, 01/06/2025' });
    expect(within(sunday).getByText('Spent')).toHaveTextContent('Spent ₹1,25,000');
    expect(within(sunday).getAllByRole('listitem').map((li) => li.querySelector('button')?.textContent))
      .toEqual(['Grocery run', 'Salary']);
    const friday = screen.getByRole('region', { name: 'Fri, 30/05/2025' });
    expect(within(friday).getByText('Spent')).toHaveTextContent('Spent ₹200');
    // The summary line: everything matched, not just this page.
    expect(screen.getByText(/^3 transactions,/)).toHaveTextContent('3 transactions, ₹1,25,200 spent, ₹50,000 in');
  });

  it('with no account yet, says one comes first and offers to add it', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [http.get(url('/accounts'), () => HttpResponse.json({ data: [] })), ...txHandlers({ transactions: [] })],
    });
    expect(await screen.findByText(/Add a bank account first to import statements or record transactions\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add account' })).toHaveAttribute('href', '/accounts');
    expect(screen.getByRole('button', { name: 'Import statement' })).toBeInTheDocument();
  });

  it('while the year\'s count is still loading, an empty month does not claim there are no transactions', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), async ({ request }) => {
          // The year's count never answers in this test.
          if (new URL(request.url).searchParams.get('limit') === '1') await new Promise(() => {});
          return HttpResponse.json({ data: [], pagination: { ...PAGINATION, total: 0 } });
        }),
        ...txHandlers().slice(1),
      ],
    });
    expect(await screen.findByText(/^Nothing in .+ yet\.$/)).toBeInTheDocument();
    expect(screen.queryByText('No transactions yet')).toBeNull();
  });

  it('with accounts but no rows, offers an import', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [] }) });
    expect(await screen.findByRole('button', { name: 'Import a bank statement' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add account' })).toBeNull();
  });

  it('the Account select sends bankAccountId', async () => {
    const user = userEvent.setup();
    const seen: URLSearchParams[] = [];
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: [listHandler(seen), ...txHandlers().slice(1)] });
    await screen.findAllByText('Grocery run');
    const account = screen.getByRole('combobox', { name: 'Account' });
    await within(account).findByRole('option', { name: /HDFC Bank/ });
    expect(seen.at(-1)?.get('bankAccountId')).toBeNull();

    await user.selectOptions(account, 'acc-1');
    await waitFor(() => expect(seen.at(-1)?.get('bankAccountId')).toBe('acc-1'));

    await user.selectOptions(account, '');
    await waitFor(() => expect(seen.at(-1)?.get('bankAccountId')).toBeNull());
  });

  it('Export CSV sits in the footer, not the header', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    const list = await screen.findByRole('region', { name: 'Transactions list' });
    await within(list).findAllByText('Grocery run');
    expect(within(list).getByRole('button', { name: /export csv/i })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /export csv/i })).toHaveLength(1);
  });
});

// ─── The detail pane: inline fields, Duplicate, Close ─────────────────────────
describe('Transactions page — detail pane', () => {
  function capturePut(onBody: (body: any) => void) {
    return http.put(url('/transactions/tx-1'), async ({ request }) => {
      onBody(await request.json());
      return HttpResponse.json({ data: TX });
    });
  }

  it('Save changes sends the category, the trimmed note, confirmLearned — and no tags when they were not edited', async () => {
    const user = userEvent.setup();
    let body: any = null;
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers({ transactions: [{ ...TX, tags: ['x'.repeat(60)] }] }), capturePut((b) => { body = b; })],
    });
    const pane = await openDetails(user);
    const save = within(pane).getByRole('button', { name: 'Save changes' });
    // Nothing changed yet.
    expect(save).toBeDisabled();

    const category = within(pane).getByLabelText('Category');
    await within(category).findByRole('option', { name: 'Rent' });
    expect(category).toHaveValue('cat-food');
    await user.selectOptions(category, 'cat-rent');
    await user.type(within(pane).getByLabelText('Note'), '  weekly shop  ');
    await user.click(save);

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toEqual({ categoryId: 'cat-rent', remark: 'weekly shop', confirmLearned: true });
    expect(body).not.toHaveProperty('tags');
    expect(await screen.findByText('Transaction updated')).toBeInTheDocument();
  });

  it('Save changes sends edited tags as a clean list, a cleared category as null, and an empty note as null', async () => {
    const user = userEvent.setup();
    let body: any = null;
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers({ transactions: [{ ...TX, remark: 'old note', tags: ['groceries'] }] }), capturePut((b) => { body = b; })],
    });
    const pane = await openDetails(user);
    const note = within(pane).getByLabelText('Note');
    expect(note).toHaveValue('old note');
    const tags = within(pane).getByLabelText('Tags');
    expect(tags).toHaveValue('groceries');

    await user.selectOptions(within(pane).getByLabelText('Category'), '');
    await user.clear(note);
    await user.clear(tags);
    await user.type(tags, ' groceries ,, weekly ');
    await user.click(within(pane).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toEqual({ categoryId: null, remark: null, tags: ['groceries', 'weekly'], confirmLearned: true });
  });

  it('Duplicate opens the Add dialog prefilled from the row', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: 'Duplicate' }));

    expect(await screen.findByRole('heading', { level: 2, name: 'Add transaction' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/swiggy order/i)).toHaveValue('Grocery run');
    expect(Number((document.querySelector('input[name="amount"]') as HTMLInputElement).value)).toBe(MONEY);
    expect(within(screen.getByRole('group', { name: 'Kind' })).getByRole('button', { name: 'Expense' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens in a slide-over over the list, and Close or Escape shuts it', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    const pane = await openDetails(user);
    expect(within(pane).getByText('Food, 01/06/2025')).toBeInTheDocument();
    expect(within(pane).getByText('−₹1,25,000')).toBeInTheDocument();

    await user.click(within(pane).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Grocery run' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Search transactions' })).toBeInTheDocument();

    await openDetails(user);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Grocery run' })).toBeNull();
  });

  it('moves focus into the panel, and closing hands it back to the row', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    const pane = await openDetails(user);
    await waitFor(() => expect(pane.contains(document.activeElement)).toBe(true));

    await user.click(within(pane).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-open-tx'));
    expect(document.activeElement).toHaveTextContent('Grocery run');
  });

  it('shows what the same owner has paid the merchant: three stats, six months and the latest rows', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions/:id/payee-history'), ({ params }) => HttpResponse.json({
          data: {
            merchant: params.id === 'tx-1' ? 'BigBasket' : null,
            thisFY: 342000,
            last6Months: ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05', '2025-06'].map((month, k) => ({ month, total: k * 1000 })),
            monthsSeen: 5,
            recent: [{ id: 'r1', date: '2025-05-12T05:00:00.000Z', amount: 2846, description: 'BigBasket' }],
          },
        })),
        ...txHandlers(),
      ],
    });
    const pane = await openDetails(user);
    expect(await within(pane).findByText('History at BigBasket')).toBeInTheDocument();
    expect(within(pane).getByText('This FY').nextElementSibling).toHaveTextContent('₹3.42L');
    expect(within(pane).getByText('Months seen').nextElementSibling).toHaveTextContent('5 of 12');
    const recent = within(pane).getByRole('list', { name: 'Recent at BigBasket' });
    expect(recent).toHaveTextContent('12/05/2025');
    expect(within(recent).getByText('−₹2,846')).toHaveClass('text-warning-ink');
  });

  it('shows no payee history for a narration it cannot name', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    const pane = await openDetails(user);
    expect(within(pane).getByText('Receipt')).toBeInTheDocument();
    expect(within(pane).queryByText(/^History at/)).toBeNull();
    expect(within(pane).queryByText('This FY')).toBeNull();
  });

  it('Attach a receipt opens the documents dialog for that row', async () => {
    const user = userEvent.setup();
    const asked: Array<string | null> = [];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/documents'), ({ request }) => {
          asked.push(new URL(request.url).searchParams.get('entityId'));
          return HttpResponse.json({ data: [] });
        }),
        ...txHandlers(),
      ],
    });
    const pane = await openDetails(user);
    await waitFor(() => expect(asked).toContain('tx-1'));
    await user.click(within(pane).getByRole('button', { name: /Attach a receipt/ }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Documents' })).toBeInTheDocument();
  });
});

// ─── Cache invalidation: edit/delete/import/bulk/convert must keep Dashboard, Reports,
// and Accounts in sync, not just the transactions list itself ───────────────────────
//
// staleTime is 5 minutes and refetchOnWindowFocus is off (lib/queryClient.ts), so
// without invalidation these views would silently show stale data for up to 5 minutes
// after any of these mutations. Desktop table + mobile card both render every
// transaction row (Tailwind's responsive classes don't hide either in jsdom), so every
// query below reaches for the FIRST match via getAllBy*.
const FULL_INVALIDATION_KEYS = ['transactions', 'loans', 'budgets', 'budgets-actuals', 'accounts', 'dashboard', 'profit-and-loss', 'report-spending'];

describe('Transactions page — category ↔ type (edit + bulk re-categorize)', () => {
  const INCOME_TX = {
    ...TX, id: 'tx-2', description: 'Salary credit', type: 'INCOME',
    categoryId: 'cat-sal', category: { id: 'cat-sal', name: 'Salary', type: 'INCOME' },
  };

  // The edit dialog opens from the detail pane. The pane has a "Save changes" of its
  // own, so everything below is scoped to the dialog.
  async function openEdit(user: ReturnType<typeof userEvent.setup>) {
    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: 'Edit transaction' }));
    return (await screen.findByRole('heading', { name: 'Edit Transaction' })).closest('[role="dialog"]') as HTMLElement;
  }

  function capturePut(id: string, onBody: (body: any) => void, status = 200, message?: string) {
    return http.put(url(`/transactions/${id}`), async ({ request }) => {
      onBody(await request.json());
      return status === 200
        ? HttpResponse.json({ data: TX })
        : HttpResponse.json({ message }, { status });
    });
  }

  it('choosing "Uncategorized" actually clears the category (sends null, not "unchanged")', async () => {
    const user = userEvent.setup();
    let body: any = null;
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), capturePut('tx-1', (b) => { body = b; })],
    });
    await screen.findAllByText('Grocery run');
    const dialog = await openEdit(user);

    await user.selectOptions(await within(dialog).findByLabelText('Category (optional)'), '');
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body.categoryId).toBeNull();
  });

  it('shows the row\'s tags in the detail pane, prefills them in the edit dialog, and saves edited tags as a clean list', async () => {
    const user = userEvent.setup();
    let body: any = null;
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers({ transactions: [{ ...TX, tags: ['groceries', 'family'] }] }),
        capturePut('tx-1', (b) => { body = b; }),
      ],
    });
    await screen.findAllByText('Grocery run');

    const dialog = await openEdit(user);
    // Rows no longer carry tag chips: the pane's Tags field is where a row's tags show.
    const pane = screen.getByRole('dialog', { name: 'Grocery run' });
    expect(within(pane).getByLabelText('Tags')).toHaveValue('groceries, family');
    const tags = within(dialog).getByLabelText('Tags (optional)');
    expect(tags).toHaveValue('groceries, family');
    await user.clear(tags);
    await user.type(tags, ' groceries ,, weekly ');
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body.tags).toEqual(['groceries', 'weekly']);
  });

  it('leaves tags out of the save when the field was not edited, so an older row still saves', async () => {
    const user = userEvent.setup();
    let body: any = null;
    // Over today's 50-character limit and holding a comma: neither would round-trip.
    const legacy = ['x'.repeat(60), 'rent, march'];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers({ transactions: [{ ...TX, tags: legacy }] }), capturePut('tx-1', (b) => { body = b; })],
    });
    await screen.findAllByText('Grocery run');
    const dialog = await openEdit(user);
    await user.type(within(dialog).getByPlaceholderText('Bank transaction remark or note'), 'note');
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).not.toHaveProperty('tags');
    // Saving the dialog still confirms the row's learned category and tags.
    expect(body.confirmLearned).toBe(true);
  });

  it('shows an empty Tags field in the detail pane for a row without tags', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    const pane = await openDetails(user);
    expect(within(pane).getByLabelText('Tags')).toHaveValue('');
  });

  it('resends the unchanged category on an ordinary save', async () => {
    const user = userEvent.setup();
    let body: any = null;
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), capturePut('tx-1', (b) => { body = b; })],
    });
    await screen.findAllByText('Grocery run');
    const dialog = await openEdit(user);
    await within(within(dialog).getByLabelText('Category (optional)')).findByRole('option', { name: 'Food' });

    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(body?.categoryId).toBe('cat-food'));
  });

  it('switching the type away and back restores the original category', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    await screen.findAllByText('Grocery run');
    const dialog = await openEdit(user);
    const category = await within(dialog).findByLabelText('Category (optional)');
    await within(category).findByRole('option', { name: 'Food' });
    const type = within(dialog).getByDisplayValue('Expense');

    await user.selectOptions(type, 'INCOME');
    expect(category).toHaveValue('');
    await user.selectOptions(type, 'EXPENSE');
    expect(category).toHaveValue('cat-food');
  });

  it('bulk: only offers income/expense categories', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers(),
        http.get(url('/categories'), () => HttpResponse.json({
          data: [...CATEGORIES, { id: 'cat-gold', name: 'Gold', type: 'ASSET', parentId: null }],
        })),
      ],
    });
    await screen.findAllByText('Grocery run');
    const user = userEvent.setup();
    await pickRow(user, 0);
    const picker = screen.getByDisplayValue(/assign category/i);
    await within(picker).findByRole('option', { name: 'Rent' });
    expect(within(picker).queryByRole('option', { name: 'Gold' })).toBeNull();
  });

  it('bulk: skips rows whose type does not fit the chosen category, and says why', async () => {
    const user = userEvent.setup();
    const puts: string[] = [];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers({ transactions: [TX, INCOME_TX] }),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
        http.put(url('/transactions/:id'), ({ params }) => {
          puts.push(params.id as string);
          return HttpResponse.json({ data: TX });
        }),
      ],
    });
    await screen.findAllByText('Grocery run');

    await pickRow(user, 0);
    await pickRow(user, 1);
    await user.selectOptions(screen.getByDisplayValue(/assign category/i), 'cat-rent');
    await user.click(screen.getByRole('button', { name: /^apply$/i }));

    expect(await screen.findByText('Categorized 1 · skipped 1')).toBeInTheDocument();
    expect(screen.getByText('Rent is an expense category, so transactions of other types were skipped.')).toBeInTheDocument();
    expect(puts).toEqual(['tx-1']);
  });

  it('bulk: still reports skipped rows when others fail', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers({ transactions: [TX, INCOME_TX] }),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
        capturePut('tx-1', () => {}, 400, 'Transfers cannot be categorized'),
      ],
    });
    await screen.findAllByText('Grocery run');

    await pickRow(user, 0);
    await pickRow(user, 1);
    await user.selectOptions(screen.getByDisplayValue(/assign category/i), 'cat-rent');
    await user.click(screen.getByRole('button', { name: /^apply$/i }));

    expect(await screen.findByText('Categorized 0 of 1 (1 failed) · skipped 1')).toBeInTheDocument();
  });

  it('bulk: shows the server\'s reason when a row is rejected', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers(),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
        capturePut('tx-1', () => {}, 400, 'Transfers cannot be categorized'),
      ],
    });
    await screen.findAllByText('Grocery run');

    await pickRow(user, 0);
    await user.selectOptions(screen.getByDisplayValue(/assign category/i), 'cat-rent');
    await user.click(screen.getByRole('button', { name: /^apply$/i }));

    expect(await screen.findByText('Categorized 0 of 1 (1 failed)')).toBeInTheDocument();
    expect((await screen.findAllByText('Transfers cannot be categorized')).length).toBeGreaterThan(0);
  });
});

describe('Transactions page — bulk Set account', () => {
  const UNLINKED = { ...TX, id: 'tx-2', description: 'Rent transfer', bankAccountId: null };
  const PICKABLE = [
    ...ACCOUNTS,
    { id: 'acc-cash', bankName: 'Cash', accountType: 'CASH', isCashAccount: true, isActive: true, userId: 'u-admin' },
    { id: 'acc-old', bankName: 'Closed Bank', accountType: 'SAVINGS', isActive: false, userId: 'u-admin' },
  ];
  const OK = { assigned: 2, supersededByAnchor: 0, skipped: { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 0 } };

  function setup(response: { status?: number; body: unknown } = { body: { data: OK } }) {
    const posted: unknown[] = [];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers({ transactions: [TX, UNLINKED] }),
        http.get(url('/accounts'), () => HttpResponse.json({ data: PICKABLE })),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
        http.post(url('/transactions/bulk/assign-account'), async ({ request }) => {
          posted.push(await request.json());
          return HttpResponse.json(response.body as Record<string, unknown>, { status: response.status ?? 200 });
        }),
      ],
    });
    return posted;
  }

  async function selectBoth(user: ReturnType<typeof userEvent.setup>) {
    await screen.findAllByText('Grocery run');
    await pickRow(user, 0);
    await pickRow(user, 1);
  }

  it('offers only active, non-cash accounts', async () => {
    const user = userEvent.setup();
    setup();
    await selectBoth(user);
    const picker = screen.getByRole('combobox', { name: 'Set account' });
    await within(picker).findByRole('option', { name: /HDFC Bank/ });
    expect(within(picker).queryByRole('option', { name: /^Cash/ })).toBeNull();
    expect(within(picker).queryByRole('option', { name: /Closed Bank/ })).toBeNull();
  });

  it('sends the selected rows in one request and reports what moved', async () => {
    const user = userEvent.setup();
    const posted = setup();
    await selectBoth(user);
    const picker = screen.getByRole('combobox', { name: 'Set account' });
    await within(picker).findByRole('option', { name: /HDFC Bank/ });
    expect(screen.getByRole('button', { name: 'Set' })).toBeDisabled();

    await user.selectOptions(picker, 'acc-1');
    await user.click(screen.getByRole('button', { name: 'Set' }));

    expect(await screen.findByText(/^Set 2 transactions to HDFC Bank/)).toBeInTheDocument();
    expect(posted).toEqual([{ ids: ['tx-1', 'tx-2'], bankAccountId: 'acc-1' }]);
    // The batch is done: the bulk bar goes with the selection.
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Set account' })).toBeNull());
  });

  it('says why rows were skipped', async () => {
    const user = userEvent.setup();
    setup({ body: { data: { ...OK, assigned: 1, skipped: { ...OK.skipped, alreadyLinked: 1 } } } });
    await selectBoth(user);
    const picker = screen.getByRole('combobox', { name: 'Set account' });
    await within(picker).findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(picker, 'acc-1');
    await user.click(screen.getByRole('button', { name: 'Set' }));

    expect(await screen.findByText(/^Set 1 transaction to HDFC Bank.* · skipped 1$/)).toBeInTheDocument();
    expect(screen.getByText('Skipped: 1 already has an account.')).toBeInTheDocument();
  });

  it('keeps the selection when the server refuses, so it can be retried', async () => {
    const user = userEvent.setup();
    setup({ status: 409, body: { message: 'Some of these transactions changed while saving. Refresh and try again.' } });
    await selectBoth(user);
    const picker = screen.getByRole('combobox', { name: 'Set account' });
    await within(picker).findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(picker, 'acc-1');
    await user.click(screen.getByRole('button', { name: 'Set' }));

    expect(await screen.findByText(/changed while saving/i)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Set account' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set' })).toBeEnabled();
  });
});

describe('Transactions page — loan links', () => {
  const LOANS = [
    { id: 'loan-1', userId: 'u-admin', lenderName: 'HDFC Bank', loanType: 'HOME', outstandingBalance: '3600000', principalAmount: '5000000', interestRate: '8.5', emiAmount: '42000', prepaymentChargesAmount: '0' },
    { id: 'loan-2', userId: 'u-admin', lenderName: 'SBI', loanType: 'CAR', outstandingBalance: '0', principalAmount: '800000', interestRate: '9', emiAmount: '17000', prepaymentChargesAmount: '0', closedAt: '2026-01-10' },
  ];
  const EMI = { ...TX, id: 'tx-2', description: 'HDFC EMI', amount: '42000' };
  const LINKED = { ...TX, description: 'HDFC EMI', loanId: 'loan-1', loan: { id: 'loan-1', lenderName: 'HDFC Bank', loanType: 'HOME' } };

  function setup(transactions: unknown[], extra: any[] = []) {
    const seen: { method: string; path: string; body: unknown }[] = [];
    const record = (status = 200, data: unknown = {}) => async ({ request }: { request: Request }) => {
      const text = await request.text();
      seen.push({ method: request.method, path: new URL(request.url).pathname, body: text ? JSON.parse(text) : undefined });
      return HttpResponse.json(status === 200 ? { data } : { message: 'Loan not found' }, { status });
    };
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...extra,
        http.get(url('/loans'), () => HttpResponse.json({ data: LOANS })),
        http.put(url('/transactions/:id/loan-link'), record(200, { id: 'tx-1', loanId: 'loan-2' })),
        http.delete(url('/transactions/:id/loan-link'), record(200, { id: 'tx-1', loanId: null })),
        http.post(url('/transactions/bulk/loan-link'), record(200, {
          linked: 1, skipped: { notFound: 0, alreadyLinked: 1, notEligible: 0, prepayment: 0, linkedElsewhere: 0, loanNotOwned: 0 },
        })),
        ...txHandlers({ transactions }),
      ],
    });
    return seen;
  }

  async function openLoanDialog(user: ReturnType<typeof userEvent.setup>, card: RegExp, description = 'Grocery run') {
    const pane = await openDetails(user, description);
    await user.click(within(pane).getByRole('button', { name: card }));
    return screen.findByRole('dialog', { name: /loan/i });
  }

  it('shows a linked expense as an EMI of its loan', async () => {
    setup([LINKED]);
    expect((await screen.findAllByText('EMI · HDFC Bank')).length).toBeGreaterThan(0);
  });

  it('links an expense from "Mark as": every loan offered, closed ones too, and the balance left alone', async () => {
    const user = userEvent.setup();
    const seen = setup([TX]);
    const dialog = await openLoanDialog(user, /^Loan EMI/);
    const picker = within(dialog).getByRole('combobox', { name: 'Loan' });
    await within(picker).findByRole('option', { name: 'SBI (CAR) · closed' });
    expect(within(dialog).getByText(/outstanding balance doesn.t change/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save Link' })).toBeDisabled();

    await user.selectOptions(picker, 'loan-2');
    await user.click(within(dialog).getByRole('button', { name: 'Save Link' }));

    expect(await screen.findByText('Transaction linked to loan')).toBeInTheDocument();
    expect(seen).toEqual([{ method: 'PUT', path: '/transactions/tx-1/loan-link', body: { loanId: 'loan-2' } }]);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /loan/i })).toBeNull());
  });

  it('changes or removes an existing link', async () => {
    const user = userEvent.setup();
    const seen = setup([LINKED]);
    const dialog = await openLoanDialog(user, /^Change loan link/, 'HDFC EMI');
    expect(within(dialog).getByText('Current loan: HDFC Bank')).toBeInTheDocument();
    // Re-saving the loan it is already on is not a change.
    await within(within(dialog).getByRole('combobox', { name: 'Loan' })).findByRole('option', { name: 'HDFC Bank (HOME)' });
    expect(within(dialog).getByRole('button', { name: 'Save Link' })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: 'Remove Link' }));

    expect(await screen.findByText('Loan link removed')).toBeInTheDocument();
    expect(seen).toEqual([{ method: 'DELETE', path: '/transactions/tx-1/loan-link', body: undefined }]);
  });

  it('says why a link failed and keeps the dialog open', async () => {
    const user = userEvent.setup();
    setup([TX], [http.put(url('/transactions/:id/loan-link'), () => HttpResponse.json({ message: 'Loan not found' }, { status: 404 }))]);
    const dialog = await openLoanDialog(user, /^Loan EMI/);
    const picker = within(dialog).getByRole('combobox', { name: 'Loan' });
    await within(picker).findByRole('option', { name: 'HDFC Bank (HOME)' });
    await user.selectOptions(picker, 'loan-1');
    await user.click(within(dialog).getByRole('button', { name: 'Save Link' }));
    expect(await screen.findByText('Could not link loan')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: /loan/i })).toBeInTheDocument();
  });

  it('says why removing a link failed', async () => {
    const user = userEvent.setup();
    setup([LINKED], [http.delete(url('/transactions/:id/loan-link'), () => HttpResponse.json({ message: 'Nope' }, { status: 400 }))]);
    const dialog = await openLoanDialog(user, /^Change loan link/, 'HDFC EMI');
    await user.click(within(dialog).getByRole('button', { name: 'Remove Link' }));
    expect(await screen.findByText('Could not remove loan link')).toBeInTheDocument();
  });

  it('a prepayment\'s own payment shows as one and offers no loan link change', async () => {
    const user = userEvent.setup();
    setup([{ ...LINKED, description: 'Loan prepayment', prepaymentPayment: { id: 'prepay-1' } }]);
    expect((await screen.findAllByText('Prepayment · HDFC Bank')).length).toBeGreaterThan(0);
    const pane = await openDetails(user, 'Loan prepayment');
    expect(within(pane).queryByRole('button', { name: /loan link|Loan EMI/ })).toBeNull();
  });

  it('bulk: links the selected rows to one loan and says what it skipped', async () => {
    const user = userEvent.setup();
    const seen = setup([TX, EMI]);
    await screen.findAllByText('Grocery run');
    await pickRow(user, 0);
    await pickRow(user, 1);
    const picker = screen.getByRole('combobox', { name: 'Link to loan' });
    await within(picker).findByRole('option', { name: 'HDFC Bank (HOME)' });
    expect(screen.getByRole('button', { name: 'Link' })).toBeDisabled();

    await user.selectOptions(picker, 'loan-1');
    await user.click(screen.getByRole('button', { name: 'Link' }));

    expect(await screen.findByText('Linked 1 transaction to HDFC Bank · skipped 1')).toBeInTheDocument();
    expect(screen.getByText('Skipped: 1 is already linked to it.')).toBeInTheDocument();
    expect(seen).toEqual([{ method: 'POST', path: '/transactions/bulk/loan-link', body: { ids: ['tx-1', 'tx-2'], loanId: 'loan-1' } }]);
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Link to loan' })).toBeNull());
  });

  it('bulk: keeps the selection when the server refuses', async () => {
    const user = userEvent.setup();
    setup([TX, EMI], [http.post(url('/transactions/bulk/loan-link'), () => HttpResponse.json({ message: 'Loan not found' }, { status: 404 }))]);
    await screen.findAllByText('Grocery run');
    await pickRow(user, 0);
    const picker = screen.getByRole('combobox', { name: 'Link to loan' });
    await within(picker).findByRole('option', { name: 'HDFC Bank (HOME)' });
    await user.selectOptions(picker, 'loan-1');
    await user.click(screen.getByRole('button', { name: 'Link' }));
    expect(await screen.findByText('Loan not found')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Link to loan' })).toBeInTheDocument();
  });

  it('bulk: no loan picker when there are no loans', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [TX] }) });
    await screen.findAllByText('Grocery run');
    await pickRow(user, 0);
    expect(screen.getByRole('combobox', { name: 'Set account' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Link to loan' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Link to investment' })).toBeNull();
  });

  it('bulk: links selected rows to an investment holding (with ownerName in Everyone view) and explains skips', async () => {
    const user = userEvent.setup();
    const seen: unknown[] = [];
    const options = {
      INVESTMENT: [{ id: 'inv-1', name: 'PPF', detail: 'PPF', closed: false, ownerName: 'Asha' }],
      FIXED_DEPOSIT: [{ id: 'fd-1', name: 'SBI', detail: '₹1,00,000.00 deposit', closed: true }],
      RECURRING_DEPOSIT: [],
      GOLD: [],
      REAL_ESTATE: [],
    };
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions/asset-link-options'), () => HttpResponse.json({ data: options })),
        http.post(url('/transactions/bulk/asset-link'), async ({ request }) => {
          seen.push(await request.json());
          return HttpResponse.json({
            data: { linked: 1, skipped: { notFound: 0, alreadyLinked: 1, notEligible: 0, notOwned: 0 } },
          });
        }),
        ...txHandlers({ transactions: [TX, EMI] }),
      ],
    });
    await screen.findAllByText('Grocery run');
    await pickRow(user, 0);
    await pickRow(user, 1);

    const picker = await screen.findByRole('combobox', { name: 'Link to investment' });
    expect(within(picker).getByRole('option', { name: 'PPF · PPF (Asha)' })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: 'SBI · ₹1,00,000.00 deposit (matured)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Link investment' })).toBeDisabled();

    await user.selectOptions(picker, 'INVESTMENT:inv-1');
    await user.click(screen.getByRole('button', { name: 'Link investment' }));

    expect(await screen.findByText('Linked 1 transaction to PPF · skipped 1')).toBeInTheDocument();
    expect(screen.getByText('Skipped: 1 is already linked to it.')).toBeInTheDocument();
    expect(seen).toEqual([{ ids: ['tx-1', 'tx-2'], kind: 'INVESTMENT', id: 'inv-1' }]);
    await waitFor(() => expect(screen.queryByRole('combobox', { name: 'Link to investment' })).toBeNull());
  });

  it('bulk: keeps selection when bulk asset link fails', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions/asset-link-options'), () => HttpResponse.json({
          data: {
            INVESTMENT: [], FIXED_DEPOSIT: [{ id: 'fd-1', name: 'HDFC', detail: null, closed: false }],
            RECURRING_DEPOSIT: [], GOLD: [], REAL_ESTATE: [],
          },
        })),
        http.post(url('/transactions/bulk/asset-link'), () => HttpResponse.json({ message: 'Fixed deposit not found' }, { status: 404 })),
        ...txHandlers({ transactions: [TX] }),
      ],
    });
    await screen.findAllByText('Grocery run');
    await pickRow(user, 0);
    const picker = await screen.findByRole('combobox', { name: 'Link to investment' });
    await user.selectOptions(picker, 'FIXED_DEPOSIT:fd-1');
    await user.click(screen.getByRole('button', { name: 'Link investment' }));
    expect(await screen.findByText('Fixed deposit not found')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Link to investment' })).toBeInTheDocument();
  });
  it('an uncategorized loan payment reads as its EMI, not "Needs a category"', async () => {
    setup([{ ...LINKED, categoryId: null, category: null, categoryName: null }]);
    // The row's own subline. (The "Needs a category" filter chip still counts the row: the mock ignores the param.)
    expect((await screen.findAllByText(/Loan EMI · HDFC Bank/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Needs a category', { ignore: 'button, button *' })).toBeNull();
    // Its detail pane offers the category as optional.
    const pane = await openDetails(userEvent.setup(), 'HDFC EMI');
    const select = within(pane).getByRole('combobox', { name: 'Category' });
    expect(within(select).getByRole('option', { name: 'No category (optional)' })).toBeInTheDocument();
    expect(within(select).queryByRole('option', { name: 'Needs a category' })).toBeNull();
  });
});

describe('Transactions page — holding links', () => {
  const INVESTED = {
    ...TX, id: 'tx-3', description: 'FD top-up', categoryId: null, category: null,
    fixedDepositId: 'fd-1', fixedDeposit: { id: 'fd-1', bankName: 'HDFC Bank', principalAmount: '100000' },
  };
  const OPTIONS = {
    INVESTMENT: [{ id: 'inv-1', name: 'Nifty ETF', detail: 'ETF', closed: false }],
    FIXED_DEPOSIT: [
      { id: 'fd-1', name: 'HDFC Bank', detail: '₹1,00,000 deposit', closed: false },
      { id: 'fd-2', name: 'SBI', detail: '₹50,000 deposit', closed: true },
    ],
    RECURRING_DEPOSIT: [],
    GOLD: [{ id: 'gold-1', name: 'Sovereign gold bond', detail: null, closed: true }],
    REAL_ESTATE: [],
  };

  function setup(transactions: unknown[], extra: any[] = []) {
    const seen: { method: string; path: string; body: unknown }[] = [];
    const record = (data: unknown) => async ({ request }: { request: Request }) => {
      const text = await request.text();
      seen.push({ method: request.method, path: new URL(request.url).pathname, body: text ? JSON.parse(text) : undefined });
      return HttpResponse.json({ data });
    };
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...extra,
        http.get(url('/transactions/:id/asset-link-options'), () => HttpResponse.json({ data: OPTIONS })),
        http.put(url('/transactions/:id/asset-link'), record({ id: 'tx-1' })),
        http.delete(url('/transactions/:id/asset-link'), record({ id: 'tx-3' })),
        ...txHandlers({ transactions }),
      ],
    });
    return seen;
  }

  async function openAssetDialog(user: ReturnType<typeof userEvent.setup>, card: RegExp, description = 'Grocery run') {
    const pane = await openDetails(user, description);
    await user.click(within(pane).getByRole('button', { name: card }));
    return screen.findByRole('dialog', { name: /investment/i });
  }

  it('shows a payment into a holding as invested: no category needed, and no other link offered', async () => {
    const user = userEvent.setup();
    setup([INVESTED]);
    expect((await screen.findAllByText(/Fixed deposit · HDFC Bank/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Needs a category', { ignore: 'button, button *' })).toBeNull();
    const pane = await openDetails(user, 'FD top-up');
    expect(within(pane).getByText('Invested: Fixed deposit · HDFC Bank')).toBeInTheDocument();
    expect(within(pane).getByText('Invested · no category')).toBeInTheDocument();
    expect(within(pane).getByRole('button', { name: /^Change investment link/ })).toBeInTheDocument();
    for (const other of [/^Transfer between/, /^SIP investment/, /^Loan EMI/, /^Insurance premium/, /refund/i]) {
      expect(within(pane).queryByRole('button', { name: other })).toBeNull();
    }
  });

  it('links an expense from "Mark as": any kind, matured and sold holdings too', async () => {
    const user = userEvent.setup();
    const seen = setup([TX]);
    const dialog = await openAssetDialog(user, /^Investment or deposit/);
    expect(within(dialog).getByText(/Counts as invested, not spending/)).toBeInTheDocument();
    const holding = within(dialog).getByRole('combobox', { name: 'Holding' });
    await within(holding).findByRole('option', { name: 'Nifty ETF · ETF' });
    expect(within(dialog).getByRole('button', { name: 'Save Link' })).toBeDisabled();

    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Kind' }), 'GOLD');
    expect(within(holding).getByRole('option', { name: 'Sovereign gold bond (sold)' })).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Kind' }), 'FIXED_DEPOSIT');
    expect(within(holding).getByRole('option', { name: 'SBI · ₹50,000 deposit (matured)' })).toBeInTheDocument();
    await user.selectOptions(holding, 'fd-2');
    await user.click(within(dialog).getByRole('button', { name: 'Save Link' }));

    expect(await screen.findByText('Linked as invested')).toBeInTheDocument();
    expect(seen).toEqual([{ method: 'PUT', path: '/transactions/tx-1/asset-link', body: { kind: 'FIXED_DEPOSIT', id: 'fd-2' } }]);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /investment/i })).toBeNull());
  });

  it('says when the member has nothing of that kind', async () => {
    const user = userEvent.setup();
    setup([TX]);
    const dialog = await openAssetDialog(user, /^Investment or deposit/);
    await within(within(dialog).getByRole('combobox', { name: 'Holding' })).findByRole('option', { name: 'Nifty ETF · ETF' });
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Kind' }), 'REAL_ESTATE');
    expect(within(dialog).getByText('No property on record for this member yet.')).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Holding' })).toBeDisabled();
  });

  it('changes or removes an existing link', async () => {
    const user = userEvent.setup();
    const seen = setup([INVESTED]);
    const dialog = await openAssetDialog(user, /^Change investment link/, 'FD top-up');
    expect(within(dialog).getByText('Currently: Fixed deposit · HDFC Bank')).toBeInTheDocument();
    // Re-saving the holding it is already on is not a change.
    await within(within(dialog).getByRole('combobox', { name: 'Holding' })).findByRole('option', { name: 'HDFC Bank · ₹1,00,000 deposit' });
    expect(within(dialog).getByRole('combobox', { name: 'Holding' })).toHaveValue('fd-1');
    expect(within(dialog).getByRole('button', { name: 'Save Link' })).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: 'Remove Link' }));
    expect(await screen.findByText('Investment link removed')).toBeInTheDocument();
    expect(seen).toEqual([{ method: 'DELETE', path: '/transactions/tx-3/asset-link', body: undefined }]);
  });

  it('says why a link or an unlink failed and keeps the dialog open', async () => {
    const user = userEvent.setup();
    setup([TX, INVESTED], [
      http.put(url('/transactions/:id/asset-link'), () => HttpResponse.json({ message: 'Fixed deposit not found' }, { status: 404 })),
      http.delete(url('/transactions/:id/asset-link'), () => HttpResponse.json({ message: 'Nope' }, { status: 400 })),
    ]);
    let dialog = await openAssetDialog(user, /^Investment or deposit/);
    const holding = within(dialog).getByRole('combobox', { name: 'Holding' });
    await within(holding).findByRole('option', { name: 'Nifty ETF · ETF' });
    await user.selectOptions(holding, 'inv-1');
    await user.click(within(dialog).getByRole('button', { name: 'Save Link' }));
    expect(await screen.findByText('Could not link the payment')).toBeInTheDocument();
    expect(screen.getAllByText('Fixed deposit not found').length).toBeGreaterThan(0);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    dialog = await openAssetDialog(user, /^Change investment link/, 'FD top-up');
    await user.click(within(dialog).getByRole('button', { name: 'Remove Link' }));
    expect(await screen.findByText('Could not remove the link')).toBeInTheDocument();
  });

  it('its Edit dialog takes no category for EXPENSE or INCOME while holding-linked, and saves without one', async () => {
    const user = userEvent.setup();
    let body: any;
    setup([INVESTED], [http.put(url('/transactions/tx-3'), async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ data: INVESTED });
    })]);
    const pane = await openDetails(user, 'FD top-up');
    await user.click(within(pane).getByRole('button', { name: 'Edit transaction' }));
    const dialog = (await screen.findByRole('heading', { name: 'Edit Transaction' })).closest('[role="dialog"]') as HTMLElement;
    expect(within(dialog).getByText('Invested · no category')).toBeInTheDocument();
    // Turned into income it keeps the holding link as capital returned, still taking no category.
    const type = within(dialog).getByDisplayValue('Expense');
    await user.selectOptions(type, 'INCOME');
    expect(within(dialog).getByText('Capital returned · no category')).toBeInTheDocument();
    await user.selectOptions(type, 'EXPENSE');
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body.categoryId ?? null).toBeNull();
  });

  it('links an INCOME transaction as capital returned and shows capital-back labels in detail pane', async () => {
    const user = userEvent.setup();
    const MATURITY = {
      ...TX, id: 'tx-mat', type: 'INCOME', description: 'HDFC FD Maturity', amount: 550000, categoryId: null, category: null,
    };
    const LINKED_MATURITY = { ...MATURITY, fixedDepositId: 'fd-1', fixedDeposit: { id: 'fd-1', bankName: 'HDFC Bank' } };
    let linkedBody: any;
    let current = MATURITY;
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), () => HttpResponse.json({ data: [current], pagination: { ...PAGINATION, total: 1 } })),
        http.get(url('/transactions/tx-mat/asset-link-options'), () => HttpResponse.json({
          data: {
            INVESTMENT: [],
            FIXED_DEPOSIT: [{ id: 'fd-1', name: 'HDFC Bank', detail: '₹5,00,000 deposit', closed: true }],
            RECURRING_DEPOSIT: [],
            GOLD: [],
            REAL_ESTATE: [],
          },
        })),
        http.put(url('/transactions/tx-mat/asset-link'), async ({ request }) => {
          linkedBody = await request.json();
          current = LINKED_MATURITY;
          return HttpResponse.json({ data: LINKED_MATURITY });
        }),
        ...txHandlers({ transactions: [MATURITY] }),
      ],
    });
    const pane = await openDetails(user, 'HDFC FD Maturity');
    await user.click(within(pane).getByRole('button', { name: /^Capital returned/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Link to an investment' });
    expect(within(dialog).getByText(/Counts as capital returned, not income/)).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('Kind'), 'FIXED_DEPOSIT');
    await user.selectOptions(within(dialog).getByLabelText('Holding'), 'fd-1');
    await user.click(within(dialog).getByRole('button', { name: 'Save Link' }));
    await waitFor(() => expect(linkedBody).toEqual({ kind: 'FIXED_DEPOSIT', id: 'fd-1' }));
    expect(await screen.findByText('Linked as capital returned')).toBeInTheDocument();
    await waitFor(() => expect(within(pane).getByText('Capital returned · no category')).toBeInTheDocument());
    expect(within(pane).getByText('Capital back: Fixed deposit · HDFC Bank')).toBeInTheDocument();
  });

  it('bulk: a payment into a holding cannot be picked', async () => {
    const user = userEvent.setup();
    setup([TX, INVESTED]);
    await screen.findAllByText('FD top-up');
    await user.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.queryByRole('checkbox', { name: 'Select FD top-up' })).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('the refund picker asks the server for refundable expenses, and searches it', async () => {
    const user = userEvent.setup();
    const CREDIT = { ...TX, id: 'tx-9', description: 'Cashback credit', type: 'INCOME', amount: '500', categoryId: null, category: null };
    const OLD_FLIGHT = { ...TX, id: 'tx-7', description: 'Flight to Goa', amount: '9000' };
    const pickerRequests: URLSearchParams[] = [];
    setup([CREDIT, TX, INVESTED], [
      http.get(url('/transactions'), ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (!params.has('refundable')) return undefined;
        pickerRequests.push(params);
        // The server leaves out SIP and holding payments (REFUNDABLE_WHERE), and searches.
        const rows = params.get('search') === 'goa' ? [OLD_FLIGHT] : [TX];
        return HttpResponse.json({ data: rows, pagination: { ...PAGINATION, total: rows.length } });
      }),
    ]);
    const pane = await openDetails(user, 'Cashback credit');
    await user.click(within(pane).getByRole('button', { name: /^Mark as refund/ }));
    const picker = (await screen.findByRole('option', { name: /Select original expense|Loading expenses/ })).closest('select')!;
    await within(picker).findByRole('option', { name: /Grocery run/ });
    expect(pickerRequests[0].get('refundable')).toBe('original');
    // The server's largest page, not its default 20.
    expect(pickerRequests[0].get('limit')).toBe('100');

    // An expense older than the first page is found by searching for it.
    await user.type(screen.getByRole('searchbox', { name: 'Search original expenses' }), 'goa');
    const flight = await within(picker).findByRole('option', { name: /Flight to Goa/ });
    expect(pickerRequests.at(-1)!.get('search')).toBe('goa');
    await user.selectOptions(picker, flight);

    // Picked, it stays listed and previewed when the search moves on.
    await user.clear(screen.getByRole('searchbox', { name: 'Search original expenses' }));
    await within(picker).findByRole('option', { name: /Grocery run/ });
    expect(within(picker).getByRole('option', { name: /Flight to Goa/ })).toBeInTheDocument();
    expect(picker).toHaveValue('tx-7');
  });

  it('an expense picks its refund credit from the server\'s unlinked credits, and links it', async () => {
    const user = userEvent.setup();
    const CREDIT = { ...TX, id: 'tx-9', description: 'Cashback credit', type: 'INCOME', amount: '500', categoryId: null, category: null };
    const pickerRequests: URLSearchParams[] = [];
    let linked: { path: string; body: unknown } | null = null;
    setup([TX], [
      http.get(url('/transactions'), ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (!params.has('refundable')) return undefined;
        pickerRequests.push(params);
        const rows = params.get('search') === 'nothing' ? [] : [CREDIT];
        return HttpResponse.json({ data: rows, pagination: { ...PAGINATION, total: rows.length } });
      }),
      http.put(url('/transactions/:id/refund-link'), async ({ request }) => {
        linked = { path: new URL(request.url).pathname, body: await request.json() };
        return HttpResponse.json({ data: CREDIT });
      }),
    ]);
    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: /^Link refund credit/ }));
    const picker = (await screen.findByRole('option', { name: /Select incoming refund|Loading credits/ })).closest('select')!;
    await user.selectOptions(picker, await within(picker).findByRole('option', { name: /Cashback credit/ }));
    expect(pickerRequests[0].get('refundable')).toBe('refund');

    // Searched away, the picked credit stays.
    await user.type(screen.getByRole('searchbox', { name: 'Search incoming refunds' }), 'nothing');
    await waitFor(() => expect(pickerRequests.at(-1)!.get('search')).toBe('nothing'));
    expect(picker).toHaveValue('tx-9');
    await user.click(screen.getByRole('button', { name: 'Save Link' }));
    await waitFor(() => expect(linked).toEqual({ path: '/transactions/tx-9/refund-link', body: { refundForTransactionId: 'tx-1' } }));
  });

  it('changing a refund link keeps its current original listed when it is not on the first page', async () => {
    const user = userEvent.setup();
    const LINKED = {
      ...TX, id: 'tx-9', description: 'Cashback credit', type: 'INCOME', amount: '500', categoryId: null, category: null,
      refundForTransactionId: 'old-1', refundFor: { id: 'old-1', description: 'Laptop, 2024' },
    };
    setup([LINKED, TX], [
      http.get(url('/transactions'), ({ request }) => {
        if (!new URL(request.url).searchParams.has('refundable')) return undefined;
        return HttpResponse.json({ data: [TX], pagination: { ...PAGINATION, total: 1 } });
      }),
    ]);
    const pane = await openDetails(user, 'Cashback credit');
    await user.click(within(pane).getByRole('button', { name: /^Change refund link/ }));
    const picker = (await screen.findByRole('option', { name: /Grocery run/ })).closest('select')!;
    expect(within(picker).getByRole('option', { name: 'Laptop, 2024' })).toBeInTheDocument();
    expect(picker).toHaveValue('old-1');
  });

  it('says when no credit matches the search', async () => {
    const user = userEvent.setup();
    setup([TX], [
      http.get(url('/transactions'), ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (!params.has('refundable')) return undefined;
        return HttpResponse.json({ data: [], pagination: { ...PAGINATION, total: 0 } });
      }),
    ]);
    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: /^Link refund credit/ }));
    expect(await screen.findByText('Add or import the incoming refund before linking it.')).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Search incoming refunds' }), 'zzz');
    expect(await screen.findByText('No incoming refund matches "zzz".')).toBeInTheDocument();
  });

  it('says when no expense matches the search', async () => {
    const user = userEvent.setup();
    const CREDIT = { ...TX, id: 'tx-9', description: 'Cashback credit', type: 'INCOME', amount: '500', categoryId: null, category: null };
    setup([CREDIT, TX], [
      http.get(url('/transactions'), ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (!params.has('refundable')) return undefined;
        const rows = params.get('search') ? [] : [TX];
        return HttpResponse.json({ data: rows, pagination: { ...PAGINATION, total: rows.length } });
      }),
    ]);
    const pane = await openDetails(user, 'Cashback credit');
    await user.click(within(pane).getByRole('button', { name: /^Mark as refund/ }));
    await screen.findByRole('option', { name: /Grocery run/ });
    await user.type(screen.getByRole('searchbox', { name: 'Search original expenses' }), 'zzz');
    expect(await screen.findByText('No expense matches "zzz".')).toBeInTheDocument();
  });
});

describe('Transactions page — Reports drill-down to linked payments', () => {
  function setup(route: InitialEntry, paid: number | null = 84000, returned: number | null = null) {
    const lists: URLSearchParams[] = [];
    const summaries: URLSearchParams[] = [];
    renderPage(<TransactionsPage />, {
      route,
      handlers: [
        http.get(url('/transactions/summary'), ({ request }) => {
          summaries.push(new URL(request.url).searchParams);
          return HttpResponse.json({ data: { count: 2, spent: 84000, received: 0, paid, returned, byDay: [] } });
        }),
        http.get(url('/transactions'), ({ request }) => {
          lists.push(new URL(request.url).searchParams);
          return HttpResponse.json({ data: [TX], pagination: { ...PAGINATION, total: 1 } });
        }),
        ...txHandlers({ transactions: [TX] }),
      ],
    });
    return { lists, summaries };
  }

  it('opens on the whole FY of one loan\'s payments, named from the Reports row, with what was paid', async () => {
    const { lists, summaries } = setup({ pathname: '/transactions', search: '?loanId=loan-1', state: { linkLabel: 'Loan · HDFC Bank' } });
    expect(await screen.findByRole('button', { name: 'Showing payments to Loan · HDFC Bank only. Show all transactions' })).toBeInTheDocument();
    await waitFor(() => expect(lists.some((p) => p.get('loanId') === 'loan-1')).toBe(true));
    const req = lists.find((p) => p.get('loanId') === 'loan-1')!;
    expect(req.get('fy')).toBeTruthy();
    expect(req.get('startDate')).toBeNull();
    expect(req.get('endDate')).toBeNull();
    await waitFor(() => expect(summaries.some((p) => p.get('loanId') === 'loan-1')).toBe(true));
    expect(await screen.findByText(/ paid$/)).toBeInTheDocument();
  });

  it('falls back to the kind of link when it arrives without a name, and clearing it shows everything', async () => {
    const user = userEvent.setup();
    const { lists } = setup('/transactions?sipId=sip-9');
    const chip = await screen.findByRole('button', { name: 'Showing payments to SIP only. Show all transactions' });
    await waitFor(() => expect(lists.some((p) => p.get('sipId') === 'sip-9')).toBe(true));
    await user.click(chip);
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Showing payments to/ })).toBeNull());
    await waitFor(() => expect(lists.at(-1)!.get('sipId')).toBeNull());
    expect(await screen.findByText(/ in$/)).toBeInTheDocument();
  });

  it('a type filter on top of the link shows that type\'s spent and in, not what was paid', async () => {
    const user = userEvent.setup();
    setup('/transactions?loanId=loan-1');
    await screen.findByRole('button', { name: 'Showing payments to Loan only. Show all transactions' });
    expect(await screen.findByText(/ paid$/)).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Type' }), 'INCOME');
    expect(await screen.findByText(/ in$/)).toBeInTheDocument();
    expect(screen.queryByText(/ paid$/)).toBeNull();
  });

  it('shows spent and in when the summary has no paid figure', async () => {
    setup('/transactions?insurancePolicyId=pol-1', null);
    await screen.findByRole('button', { name: 'Showing payments to Policy only. Show all transactions' });
    expect(await screen.findByText(/ in$/)).toBeInTheDocument();
    expect(screen.queryByText(/ paid$/)).toBeNull();
  });

  it('shows paid in, back and net when a holding drill-down has capital returned', async () => {
    setup({ pathname: '/transactions', search: '?fixedDepositId=fd-1', state: { linkLabel: 'Fixed deposit · HDFC Bank' } }, 500000, 550000);
    await screen.findByRole('button', { name: 'Showing payments to Fixed deposit · HDFC Bank only. Show all transactions' });
    expect(await screen.findByText(/paid in,/)).toBeInTheDocument();
    expect(screen.getByText('₹5,00,000')).toBeInTheDocument();
    expect(screen.getByText('₹5,50,000')).toBeInTheDocument();
    expect(screen.getByText('+₹50,000')).toBeInTheDocument();
  });

  it('shows only "₹Y back" without ₹0 paid in or a bogus period net on an INCOME-only holding period', async () => {
    setup({ pathname: '/transactions', search: '?fixedDepositId=fd-1', state: { linkLabel: 'Fixed deposit · HDFC Bank' } }, 0, 550000);
    await screen.findByRole('button', { name: 'Showing payments to Fixed deposit · HDFC Bank only. Show all transactions' });
    expect(await screen.findByText(/ back$/)).toBeInTheDocument();
    expect(screen.getByText('₹5,50,000')).toBeInTheDocument();
    expect(screen.queryByText(/paid in/)).toBeNull();
    expect(screen.queryByText(/\(net/)).toBeNull();
  });
});

/** Delete through the detail pane, confirming in the dialog (the pane has a Delete of its own). */
async function deleteFromPane(user: ReturnType<typeof userEvent.setup>) {
  const pane = await openDetails(user);
  await user.click(within(pane).getByRole('button', { name: 'Delete' }));
  const dialog = (await screen.findByRole('heading', { name: 'Delete Transaction' })).closest('[role="dialog"]') as HTMLElement;
  await user.click(within(dialog).getByRole('button', { name: /^delete$/i }));
}

describe('Transactions page — edit/delete/import/bulk/convert cache invalidation', () => {
  it('editMutation invalidates the full key set on success', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.put(url('/transactions/tx-1'), () => HttpResponse.json({ data: TX }))],
    });
    await screen.findAllByText('Grocery run');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: 'Edit transaction' }));
    const dialog = (await screen.findByRole('heading', { name: 'Edit Transaction' })).closest('[role="dialog"]') as HTMLElement;
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      for (const key of FULL_INVALIDATION_KEYS) expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
    });
  });

  it('deleteMutation invalidates the full key set on success', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.delete(url('/transactions/tx-1'), () => HttpResponse.json({ success: true }))],
    });
    await screen.findAllByText('Grocery run');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await deleteFromPane(user);

    await waitFor(() => {
      for (const key of FULL_INVALIDATION_KEYS) expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
    });
  });

  const KEPT = [{
    accountId: 'acc-1', bankName: 'ICICI', statementBalance: '900', statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance: '900',
  }];

  it('a delete inside a statement balance says the figure was kept', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.delete(url('/transactions/tx-1'), () => HttpResponse.json({ data: { statementBalancesKept: KEPT } }))],
    });
    await screen.findAllByText('Grocery run');

    await deleteFromPane(user);

    expect(await screen.findByText('Statement balance kept')).toBeInTheDocument();
    // Radix's aria-live announcer repeats the toast text for a moment, and the regex
    // would match it too whenever it is still mounted; only the visible toast counts.
    expect(screen.getByText(/ICICI still shows the ₹900\.00 you entered for 30\/11\/2026/, { ignore: '[aria-live], script, style' })).toBeInTheDocument();
  });

  it('a bulk delete inside a statement balance says the figure was kept', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.delete(url('/transactions/tx-1'), () => HttpResponse.json({ data: { statementBalancesKept: KEPT } }))],
    });
    await screen.findAllByText('Grocery run');

    await pickRow(user, 0);
    await user.click(screen.getByRole('button', { name: /^delete$/i }));
    await user.click(screen.getByRole('button', { name: /^confirm$/i }));

    expect(await screen.findByText('Statement balance kept')).toBeInTheDocument();
  });

  it('importMutation invalidates the full key set on success', async () => {
    const user = userEvent.setup();
    const { container, queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers(),
        http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
        http.get(url('/category-rules'), () => HttpResponse.json({ data: [] })),
        http.post(url('/transactions/import'), () => HttpResponse.json({ data: { imported: 1, skipped: 0, errors: [] } })),
      ],
    });
    await screen.findAllByText('Grocery run');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('tab', { name: /^import$/i }));
    await screen.findByRole('region', { name: 'Import a bank statement' });
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['date,amount\n2025-06-01,100'], 'statement.csv', { type: 'text/csv' });
    await user.upload(fileInput, file);
    await user.click(screen.getByRole('button', { name: /^import$/i }));

    await waitFor(() => {
      for (const key of FULL_INVALIDATION_KEYS) expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
    });
  });

  it('handleBulkDelete invalidates the full key set on success', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.delete(url('/transactions/tx-1'), () => HttpResponse.json({ success: true }))],
    });
    await screen.findAllByText('Grocery run');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    // Row 0 is the desktop table's header ('Select all'); row 1 is the first (only)
    // data row in this fixture — scoping avoids accidentally clicking select-all.
    await pickRow(user, 0);
    await user.click(screen.getByRole('button', { name: /^delete$/i }));
    await user.click(screen.getByRole('button', { name: /^confirm$/i }));

    await waitFor(() => {
      for (const key of FULL_INVALIDATION_KEYS) expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
    });
  });

  it('handleBulkCategorize invalidates transactions/budgets/dashboard/financial-reports but NOT accounts/loans (categoryId-only PUT cannot touch balances)', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers(),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
        http.put(url('/transactions/tx-1'), () => HttpResponse.json({ data: TX })),
      ],
    });
    await screen.findAllByText('Grocery run');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    // Row 0 is the desktop table's header ('Select all'); row 1 is the first (only)
    // data row in this fixture — scoping avoids accidentally clicking select-all.
    await pickRow(user, 0);
    await user.selectOptions(screen.getByDisplayValue(/assign category/i), 'cat-rent');
    await user.click(screen.getByRole('button', { name: /^apply$/i }));

    await waitFor(() => {
      for (const key of ['transactions', 'budgets', 'budgets-actuals', 'dashboard', 'profit-and-loss', 'report-spending']) {
        expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
      }
    });
    expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: ['accounts'] });
    expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: ['loans'] });
  });

  it('convertMutation (Mark as Transfer) invalidates dashboard/financial-reports in addition to its existing transactions/accounts/budgets', async () => {
    const user = userEvent.setup();
    // The txn's OWN source account: an id NOT in ACCOUNTS, so 'acc-1' remains a valid,
    // distinct destination option in the modal's "To Account" select.
    const TRANSFERABLE_TX = { ...TX, bankAccountId: 'acc-source' };
    const { queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...txHandlers({ transactions: [TRANSFERABLE_TX] }),
        http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
        http.get(url('/transactions/tx-1/transfer-counterpart-candidates'), () => HttpResponse.json({ data: [] })),
        http.post(url('/transactions/tx-1/convert-to-transfer'), () => HttpResponse.json({ data: TX })),
      ],
    });
    await screen.findAllByText('Grocery run');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: /Transfer between my accounts/ }));
    const heading = await screen.findByRole('heading', { name: 'Mark as Transfer' });
    const modal = heading.closest('div.space-y-4') as HTMLElement;
    // The destination-account <select> has no htmlFor/id pairing with its <Label> —
    // scope to the modal so the lookup cannot reach any background-page select.
    await user.selectOptions(within(modal).getByRole('combobox'), 'acc-1');
    await waitFor(() => expect(within(modal).getByRole('button', { name: /mark as transfer/i })).toBeEnabled());
    await user.click(within(modal).getByRole('button', { name: /^mark as transfer$/i }));

    await waitFor(() => {
      for (const key of FULL_INVALIDATION_KEYS.filter((k) => k !== 'loans')) {
        expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: [key] });
      }
    });
  });
});

// ─── Mark as transfer says what it needs, instead of a silently disabled Save ───
describe('Mark as transfer: explains what is missing', () => {
  const OTHER = { ...ACCOUNTS[0], id: 'acc-2', bankName: 'SBI', accountType: 'SAVINGS', accountNumberMasked: 'XXXX5555' };
  // TX is dated 1 Jun 2025 (IST). An opening balance dated that day already includes it.
  const ANCHORED = { ...OTHER, id: 'acc-3', bankName: 'Axis', openingBalanceDate: '2025-05-31T18:30:00.000Z' };
  const EARLIER = { ...OTHER, id: 'acc-4', bankName: 'Kotak', openingBalanceDate: '2025-05-30T18:30:00.000Z' };
  const CASH = { id: 'acc-cash', bankName: 'Cash', accountType: 'CASH', isCashAccount: true, isActive: true, userId: 'u-admin' };

  async function open(tx: Record<string, unknown>, extra: any[] = []) {
    const user = userEvent.setup();
    const assigned: unknown[] = [];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        ...extra,
        http.get(url('/accounts'), () => HttpResponse.json({ data: [...ACCOUNTS, OTHER, ANCHORED, EARLIER, CASH] })),
        http.get(url('/transactions/tx-1/transfer-counterpart-candidates'), () => HttpResponse.json({ data: [] })),
        http.post(url('/transactions/bulk/assign-account'), async ({ request }) => {
          assigned.push(await request.json());
          return HttpResponse.json({ data: { assigned: 1, supersededByAnchor: 0, skipped: { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 0 } } });
        }),
        ...txHandlers({ transactions: [tx] }),
      ],
    });
    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: /Transfer between my accounts/ }));
    const modal = (await screen.findByRole('heading', { name: 'Mark as Transfer' })).closest('div.space-y-4') as HTMLElement;
    return { user, modal, assigned };
  }

  const save = (modal: HTMLElement) => within(modal).getByRole('button', { name: /^mark as transfer$/i });
  const reason = (modal: HTMLElement) => within(modal).getByRole('note', { name: 'Why this cannot be saved yet' });

  it('is offered for a row with no account, and asks which account it came from', async () => {
    const { user, modal, assigned } = await open({ ...TX, bankAccountId: null });

    expect(within(modal).getByText(/isn't on an account yet/i)).toBeInTheDocument();
    expect(reason(modal)).toHaveTextContent('Set which account this came from first.');
    expect(save(modal)).toBeDisabled();
    // Only real accounts it could have come from: no cash account.
    const from = within(modal).getByRole('combobox', { name: 'Account this came from' });
    await within(from).findByRole('option', { name: /HDFC Bank/ });
    expect(within(from).queryByRole('option', { name: /^Cash/ })).toBeNull();
    expect(within(modal).queryByRole('combobox', { name: 'To account' })).toBeNull();

    await user.selectOptions(from, 'acc-1');
    await user.click(within(modal).getByRole('button', { name: 'Set account' }));

    await waitFor(() => expect(assigned).toEqual([{ ids: ['tx-1'], bankAccountId: 'acc-1' }]));
    expect(await within(modal).findByText(/From: HDFC Bank/)).toBeInTheDocument();
    expect(within(modal).queryByText(/isn't on an account yet/i)).toBeNull();
    // The account it now sits in is no longer offered as the other side.
    const to = within(modal).getByRole('combobox', { name: 'To account' });
    expect(within(to).queryByRole('option', { name: /HDFC Bank/ })).toBeNull();
    expect(reason(modal)).toHaveTextContent('Choose the account on the other side.');
  });

  it('says so when the row could not be put in the account', async () => {
    const { user, modal } = await open({ ...TX, bankAccountId: null }, [
      http.post(url('/transactions/bulk/assign-account'), () => HttpResponse.json({
        data: { assigned: 0, supersededByAnchor: 0, skipped: { alreadyLinked: 1, linked: 0, otherOwner: 0, notFound: 0 } },
      })),
    ]);
    const from = within(modal).getByRole('combobox', { name: 'Account this came from' });
    await within(from).findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(from, 'acc-1');
    await user.click(within(modal).getByRole('button', { name: 'Set account' }));

    expect(await within(modal).findByText('Skipped: 1 already has an account.')).toBeInTheDocument();
    expect(within(modal).getByText(/isn't on an account yet/i)).toBeInTheDocument();
  });

  it('keeps the dialog as it was when setting the account fails', async () => {
    const { user, modal } = await open({ ...TX, bankAccountId: null }, [
      http.post(url('/transactions/bulk/assign-account'), () => HttpResponse.json({ message: 'Bank account not found' }, { status: 404 })),
    ]);
    const from = within(modal).getByRole('combobox', { name: 'Account this came from' });
    await within(from).findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(from, 'acc-1');
    await user.click(within(modal).getByRole('button', { name: 'Set account' }));

    expect(await screen.findByText('Bank account not found')).toBeInTheDocument();
    expect(within(modal).getByRole('button', { name: 'Set account' })).toBeEnabled();
    expect(within(modal).getByText(/isn't on an account yet/i)).toBeInTheDocument();
  });

  it('drops a suggested other side once the row is put in that same account', async () => {
    const { user, modal } = await open({ ...TX, bankAccountId: null }, [
      http.get(url('/transactions/tx-1/suggestion'), () => HttpResponse.json({
        data: { transfer: { accountId: 'acc-1', count: 5, total: 6, reason: 'usual' }, sip: null, policy: null },
      })),
    ]);
    const from = within(modal).getByRole('combobox', { name: 'Account this came from' });
    await within(from).findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(from, 'acc-1');
    await user.click(within(modal).getByRole('button', { name: 'Set account' }));

    const to = await within(modal).findByRole('combobox', { name: 'To account' });
    await waitFor(() => expect(to).toHaveValue(''));
    expect(reason(modal)).toHaveTextContent('Choose the account on the other side.');
    expect(save(modal)).toBeDisabled();
  });

  it('says when the account\'s opening balance already includes the row', async () => {
    const { user, modal } = await open({ ...TX, bankAccountId: null }, [
      http.post(url('/transactions/bulk/assign-account'), () => HttpResponse.json({
        data: { assigned: 1, supersededByAnchor: 1, skipped: { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 0, duplicate: 0 } },
      })),
    ]);
    const from = within(modal).getByRole('combobox', { name: 'Account this came from' });
    await within(from).findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(from, 'acc-1');
    await user.click(within(modal).getByRole('button', { name: 'Set account' }));

    expect(await within(modal).findByText(/opening balance, which already includes it, so its balance doesn't change/i)).toBeInTheDocument();
    expect(within(modal).getByRole('combobox', { name: 'To account' })).toBeInTheDocument();
  });

  it('asks for the other side first', async () => {
    const { modal } = await open({ ...TX, bankAccountId: 'acc-source' });
    expect(reason(modal)).toHaveTextContent('Choose the account on the other side.');
    expect(save(modal)).toBeDisabled();
  });

  it('explains, before saving, that an opening balance dated on or after the row already includes it', async () => {
    const { user, modal } = await open({ ...TX, bankAccountId: 'acc-source' });
    const to = within(modal).getByRole('combobox', { name: 'To account' });
    await within(to).findByRole('option', { name: /Axis/ });

    await user.selectOptions(to, 'acc-3');
    await waitFor(() => expect(reason(modal)).toHaveTextContent(
      "Axis's opening balance is dated 01/06/2025, so it already includes this transaction. Pick another account, or move that opening date earlier in Accounts.",
    ));
    expect(save(modal)).toBeDisabled();

    // The day before the row is fine.
    await user.selectOptions(to, 'acc-4');
    await waitFor(() => expect(save(modal)).toBeEnabled());
    expect(within(modal).queryByRole('note', { name: 'Why this cannot be saved yet' })).toBeNull();
  });

  it('asks which matching transaction to link when there are several', async () => {
    const candidate = (id: string) => ({
      id, date: TX.date, description: `Credit ${id}`, amount: TX.amount, type: 'INCOME',
      bankAccount: { bankName: 'SBI' }, balanceImpactApplied: true,
    });
    const { user, modal } = await open({ ...TX, bankAccountId: 'acc-source' }, [
      http.get(url('/transactions/tx-1/transfer-counterpart-candidates'), () => HttpResponse.json({ data: [candidate('c1'), candidate('c2')] })),
    ]);
    const to = within(modal).getByRole('combobox', { name: 'To account' });
    await within(to).findByRole('option', { name: /SBI/ });
    await user.selectOptions(to, 'acc-2');

    await waitFor(() => expect(reason(modal)).toHaveTextContent('Choose which matching transaction to link.'));
    expect(save(modal)).toBeDisabled();
  });
});

// ─── Link dialogs pre-select what the merchant's history suggests ─────────────
describe('link dialogs: suggested from history', () => {
  const CARD = { ...ACCOUNTS[0], id: 'acc-card', bankName: 'ICICI Card', accountType: 'CREDIT_CARD', accountNumberMasked: 'XXXX9999' };
  const FROM_HISTORY = /suggested from your history: picked for 5 of 6 earlier transactions/i;
  const suggestion = (data: Record<string, unknown>) =>
    http.get(url('/transactions/tx-1/suggestion'), () => HttpResponse.json({
      data: { transfer: null, sip: null, policy: null, ...data },
    }));

  // The "Mark as" cards in the detail pane are named title + hint: match on the title.
  async function openDialog(card: RegExp, heading: string, handlers: Parameters<typeof txHandlers>[0] & { extra: any[] }) {
    const user = userEvent.setup();
    const { extra, ...opts } = handlers;
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: [...extra, ...txHandlers(opts)] }); // first match wins: extra overrides
    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: card }));
    const modal = (await screen.findByRole('heading', { name: heading })).closest('div.space-y-4') as HTMLElement;
    return { user, modal };
  }

  const transferHandlers = (data: Record<string, unknown>) => ({
    transactions: [{ ...TX, bankAccountId: 'acc-source' }],
    extra: [
      http.get(url('/accounts'), () => HttpResponse.json({ data: [...ACCOUNTS, CARD] })),
      http.get(url('/transactions/tx-1/transfer-counterpart-candidates'), () => HttpResponse.json({ data: [] })),
      suggestion(data),
    ],
  });

  it('transfer: selects the usual card, says why, and turns on the card balance adjustment', async () => {
    const { modal } = await openDialog(/Transfer between my accounts/, 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-card', count: 5, total: 6, reason: 'usual' } }));
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'To account' })).toHaveValue('acc-card'));
    expect(within(modal).getByText(FROM_HISTORY)).toBeInTheDocument();
    expect(within(modal).getByRole('checkbox')).toBeChecked();
  });

  it('transfer: the user\'s own pick replaces the suggestion and its note, and is not reverted', async () => {
    const { user, modal } = await openDialog(/Transfer between my accounts/, 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-card', count: 5, total: 6, reason: 'usual' } }));
    const select = within(modal).getByRole('combobox', { name: 'To account' });
    await waitFor(() => expect(select).toHaveValue('acc-card'));
    await user.selectOptions(select, 'acc-1');
    expect(select).toHaveValue('acc-1');
    expect(within(modal).queryByText(FROM_HISTORY)).not.toBeInTheDocument();
    // The card's balance adjustment goes with the card: not left on for a savings account.
    expect(within(modal).getByRole('checkbox')).not.toBeChecked();
    await user.selectOptions(select, '');
    expect(select).toHaveValue('');
  });

  it('transfer: once the user sets the balance box, changing account leaves it as they set it', async () => {
    const { user, modal } = await openDialog(/Transfer between my accounts/, 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-card', count: 5, total: 6, reason: 'usual' } }));
    const select = within(modal).getByRole('combobox', { name: 'To account' });
    await waitFor(() => expect(select).toHaveValue('acc-card'));
    const box = within(modal).getByRole('checkbox');
    await user.click(box); // off, by choice
    await user.selectOptions(select, 'acc-1');
    await user.selectOptions(select, 'acc-card');
    expect(box).not.toBeChecked();
  });

  it('transfer: drops the chosen account if it is deleted while the dialog is open', async () => {
    let accounts = [...ACCOUNTS, CARD];
    const user = userEvent.setup();
    const { queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: accounts })),
        http.get(url('/transactions/tx-1/transfer-counterpart-candidates'), () => HttpResponse.json({ data: [] })),
        ...txHandlers({ transactions: [{ ...TX, bankAccountId: 'acc-source' }] }),
      ],
    });
    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: /Transfer between my accounts/ }));
    const modal = (await screen.findByRole('heading', { name: 'Mark as Transfer' })).closest('div.space-y-4') as HTMLElement;
    const select = within(modal).getByRole('combobox', { name: 'To account' });
    await within(select).findByRole('option', { name: /ICICI Card/ });
    await user.selectOptions(select, 'acc-card');
    expect(select).toHaveValue('acc-card');
    const save = within(modal).getByRole('button', { name: 'Mark as Transfer' });
    await waitFor(() => expect(save).toBeEnabled());

    accounts = [...ACCOUNTS]; // the card was deleted elsewhere
    await queryClient.invalidateQueries({ queryKey: ['accounts'] });
    await waitFor(() => expect(within(select).queryByRole('option', { name: /ICICI Card/ })).toBeNull());
    // Not just hidden by the select: the choice itself is gone, so it cannot be saved.
    await waitFor(() => expect(save).toBeDisabled());
    expect(select).toHaveValue('');
  });

  it('transfer: ignores a suggested account that is not offered', async () => {
    const { modal } = await openDialog(/Transfer between my accounts/, 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-gone', count: 5, total: 6, reason: 'usual' } }));
    await within(modal).findByRole('option', { name: /ICICI Card/ });
    expect(within(modal).getByRole('combobox', { name: 'To account' })).toHaveValue('');
    expect(within(modal).queryByText(FROM_HISTORY)).not.toBeInTheDocument();
  });

  it('transfer: says when the card number in the description chose the account', async () => {
    const { modal } = await openDialog(/Transfer between my accounts/, 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-card', count: 1, total: 6, reason: 'evidence' } }));
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'To account' })).toHaveValue('acc-card'));
    expect(within(modal).getByText(/this account's number is in the transaction's description/i)).toBeInTheDocument();
    expect(within(modal).queryByText(FROM_HISTORY)).not.toBeInTheDocument();
  });

  it('transfer: says when the most recent payments chose the account', async () => {
    const { modal } = await openDialog(/Transfer between my accounts/, 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-card', count: 3, total: 7, reason: 'recent' } }));
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'To account' })).toHaveValue('acc-card'));
    expect(within(modal).getByText(/the last 3 times you linked this merchant, you picked this/i)).toBeInTheDocument();
  });

  it('transfer: a merchant split between two accounts selects neither but names both, until the user picks', async () => {
    const { user, modal } = await openDialog(/Transfer between my accounts/, 'Mark as Transfer',
      transferHandlers({ alternatives: { transfer: ['acc-card', 'acc-1'], sip: [], policy: [] } }));
    const note = await within(modal).findByText(/this merchant usually goes to/i);
    expect(note).toHaveTextContent(/ICICI Card.* or .*HDFC Bank/);
    const select = within(modal).getByRole('combobox', { name: 'To account' });
    expect(select).toHaveValue('');
    await user.selectOptions(select, 'acc-1');
    expect(within(modal).queryByText(/this merchant usually goes to/i)).not.toBeInTheDocument();
  });

  it('transfer: names no alternatives when one of them is not offered', async () => {
    const { modal } = await openDialog(/Transfer between my accounts/, 'Mark as Transfer',
      transferHandlers({ alternatives: { transfer: ['acc-card', 'acc-gone'], sip: [], policy: [] } }));
    await within(modal).findByRole('option', { name: /ICICI Card/ });
    expect(within(modal).queryByText(/this merchant usually goes to/i)).not.toBeInTheDocument();
  });

  it('SIP: says when the amount matched the instalment', async () => {
    const { modal } = await openDialog(/SIP investment/, 'Mark as SIP', {
      extra: [
        http.get(url('/investments/sip'), () => HttpResponse.json({
          data: [{
            id: 'sip-1', fundName: 'Index Fund', monthlyAmount: '5000.00', sipDate: 5, status: 'ACTIVE',
            investment: { id: 'inv-1', name: 'Index Fund', investedAmount: '0', currentValue: '0' },
          }],
        })),
        suggestion({ sip: { sipId: 'sip-1', count: 1, total: 6, reason: 'evidence' } }),
      ],
    });
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'SIP' })).toHaveValue('sip-1'));
    expect(within(modal).getByText(/the amount matches this SIP's monthly instalment/i)).toBeInTheDocument();
  });

  it('policy: names two usual policies without selecting either', async () => {
    const { modal } = await openDialog(/Insurance premium/, 'Link Policy', {
      extra: [
        http.get(url('/insurance'), () => HttpResponse.json({
          data: [
            { id: 'pol-1', providerName: 'LIC', policyName: 'Term Plan', premiumAmount: '12000.00', policyType: 'TERM' },
            { id: 'pol-2', providerName: 'HDFC Ergo', policyName: 'Health Plus', premiumAmount: '18000.00', policyType: 'HEALTH' },
          ],
        })),
        suggestion({ alternatives: { transfer: [], sip: [], policy: ['pol-2', 'pol-1'] } }),
      ],
    });
    const note = await within(modal).findByText(/this merchant usually goes to/i);
    expect(note).toHaveTextContent(/Health Plus.* or .*Term Plan/);
    expect(within(modal).getByRole('combobox', { name: 'Insurance policy' })).toHaveValue('');
  });

  it('policy: says when the amount matched the premium', async () => {
    const { modal } = await openDialog(/Insurance premium/, 'Link Policy', {
      extra: [
        http.get(url('/insurance'), () => HttpResponse.json({
          data: [{ id: 'pol-1', providerName: 'LIC', policyName: 'Term Plan', premiumAmount: '12000.00', policyType: 'TERM' }],
        })),
        suggestion({ policy: { insurancePolicyId: 'pol-1', count: 1, total: 6, reason: 'evidence' } }),
      ],
    });
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'Insurance policy' })).toHaveValue('pol-1'));
    expect(within(modal).getByText(/the amount matches this policy's premium/i)).toBeInTheDocument();
  });

  it('SIP: selects the usual SIP', async () => {
    const { modal } = await openDialog(/SIP investment/, 'Mark as SIP', {
      extra: [
        http.get(url('/investments/sip'), () => HttpResponse.json({
          data: [{
            id: 'sip-1', fundName: 'Index Fund', monthlyAmount: '5000.00', sipDate: 5, status: 'ACTIVE',
            investment: { id: 'inv-1', name: 'Index Fund', investedAmount: '0', currentValue: '0' },
          }],
        })),
        suggestion({ sip: { sipId: 'sip-1', count: 5, total: 6, reason: 'usual' } }),
      ],
    });
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'SIP' })).toHaveValue('sip-1'));
    expect(within(modal).getByText(FROM_HISTORY)).toBeInTheDocument();
  });

  it('policy: selects the usual policy', async () => {
    const { modal } = await openDialog(/Insurance premium/, 'Link Policy', {
      extra: [
        http.get(url('/insurance'), () => HttpResponse.json({
          data: [{ id: 'pol-1', providerName: 'LIC', policyName: 'Term Plan', premiumAmount: '12000.00', policyType: 'TERM' }],
        })),
        suggestion({ policy: { insurancePolicyId: 'pol-1', count: 5, total: 6, reason: 'usual' } }),
      ],
    });
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'Insurance policy' })).toHaveValue('pol-1'));
    expect(within(modal).getByText(FROM_HISTORY)).toBeInTheDocument();
  });

  const ASSET_OPTIONS = {
    INVESTMENT: [{ id: 'inv-1', name: 'PPF', detail: 'PPF', closed: false }],
    FIXED_DEPOSIT: [{ id: 'fd-1', name: 'HDFC FD', detail: '₹1,00,000.00 deposit', closed: false }],
    RECURRING_DEPOSIT: [{ id: 'rd-1', name: 'SBI RD', detail: '₹5,000.00 a month', closed: false }],
    GOLD: [{ id: 'g-1', name: 'SGB 2026', detail: 'Sovereign gold bond', closed: false }],
    REAL_ESTATE: [],
  };

  it('investment: pre-selects RD instalment evidence and FD principal evidence with distinct notes', async () => {
    const { modal: rdModal } = await openDialog(/Investment or deposit/, 'Link to an Investment', {
      extra: [
        http.get(url('/transactions/tx-1/asset-link-options'), () => HttpResponse.json({ data: ASSET_OPTIONS })),
        suggestion({ asset: { kind: 'RECURRING_DEPOSIT', id: 'rd-1', count: 1, total: 4, reason: 'evidence' } }),
      ],
    });
    await waitFor(() => {
      expect(within(rdModal).getByRole('combobox', { name: 'Kind' })).toHaveValue('RECURRING_DEPOSIT');
      expect(within(rdModal).getByRole('combobox', { name: 'Holding' })).toHaveValue('rd-1');
    });
    expect(within(rdModal).getByText(/recurring deposit's monthly instalment/i)).toBeInTheDocument();
  });

  it('investment: pre-selects FD principal evidence and lets user override without reverting', async () => {
    const { user, modal } = await openDialog(/Investment or deposit/, 'Link to an Investment', {
      extra: [
        http.get(url('/transactions/tx-1/asset-link-options'), () => HttpResponse.json({ data: ASSET_OPTIONS })),
        suggestion({ asset: { kind: 'FIXED_DEPOSIT', id: 'fd-1', count: 1, total: 3, reason: 'evidence' } }),
      ],
    });
    await waitFor(() => {
      expect(within(modal).getByRole('combobox', { name: 'Kind' })).toHaveValue('FIXED_DEPOSIT');
      expect(within(modal).getByRole('combobox', { name: 'Holding' })).toHaveValue('fd-1');
    });
    expect(within(modal).getByText(/fixed deposit's principal/i)).toBeInTheDocument();

    await user.selectOptions(within(modal).getByRole('combobox', { name: 'Kind' }), 'GOLD');
    await user.selectOptions(within(modal).getByRole('combobox', { name: 'Holding' }), 'g-1');
    expect(within(modal).getByRole('combobox', { name: 'Kind' })).toHaveValue('GOLD');
    expect(within(modal).getByRole('combobox', { name: 'Holding' })).toHaveValue('g-1');
    expect(within(modal).queryByText(/fixed deposit's principal/i)).toBeNull();
  });

  it('investment: mentions two usual holdings when history is split, and ignores suggestions when editing', async () => {
    const { modal } = await openDialog(/Investment or deposit/, 'Link to an Investment', {
      extra: [
        http.get(url('/transactions/tx-1/asset-link-options'), () => HttpResponse.json({ data: ASSET_OPTIONS })),
        suggestion({
          asset: null,
          alternatives: {
            transfer: [], sip: [], policy: [],
            asset: [{ kind: 'FIXED_DEPOSIT', id: 'fd-1' }, { kind: 'GOLD', id: 'g-1' }],
          },
        }),
      ],
    });
    expect(await within(modal).findByText(/This merchant usually goes to HDFC FD · ₹1,00,000\.00 deposit or SGB 2026 · Sovereign gold bond\./)).toBeInTheDocument();
  });

  it('investment: does not override an already-linked row when editing', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions/tx-1/asset-link-options'), () => HttpResponse.json({ data: ASSET_OPTIONS })),
        suggestion({ asset: { kind: 'GOLD', id: 'g-1', count: 5, total: 6, reason: 'usual' } }),
        ...txHandlers({
          transactions: [{ ...TX, fixedDepositId: 'fd-1', fixedDeposit: { bankName: 'HDFC FD' }, categoryId: null, category: null }],
        }),
      ],
    });
    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: /Change investment/i }));
    const modal = (await screen.findByRole('heading', { name: 'Change Investment Link' })).closest('div.space-y-4') as HTMLElement;
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'Holding' })).toHaveValue('fd-1'));
    expect(within(modal).getByRole('combobox', { name: 'Kind' })).toHaveValue('FIXED_DEPOSIT');
    expect(within(modal).queryByText(FROM_HISTORY)).toBeNull();
  });

  it('investment: changing Kind before a delayed suggestion resolves prevents the suggestion from overwriting Kind', async () => {
    let resolveSuggestion!: () => void;
    const delayed = new Promise<void>((r) => { resolveSuggestion = r; });
    const { user, modal } = await openDialog(/Investment or deposit/, 'Link to an Investment', {
      extra: [
        http.get(url('/transactions/tx-1/asset-link-options'), () => HttpResponse.json({ data: ASSET_OPTIONS })),
        http.get(url('/transactions/tx-1/suggestion'), async () => {
          await delayed;
          return HttpResponse.json({
            data: {
              transfer: null, sip: null, policy: null,
              asset: { kind: 'RECURRING_DEPOSIT', id: 'rd-1', count: 5, total: 6, reason: 'usual' },
              alternatives: { transfer: [], sip: [], policy: [], asset: [] },
            },
          });
        }),
      ],
    });
    // User switches Kind while the suggestion request is still in flight.
    await user.selectOptions(within(modal).getByRole('combobox', { name: 'Kind' }), 'GOLD');
    await act(async () => {
      resolveSuggestion();
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(within(modal).getByRole('combobox', { name: 'Kind' })).toHaveValue('GOLD');
    expect(within(modal).getByRole('combobox', { name: 'Holding' })).toHaveValue('');
    expect(within(modal).queryByText(FROM_HISTORY)).toBeNull();
  });
});

// ─── Browser-side upload size check ───────────────────────────────────────────
// An oversized file must never start uploading: nginx rejects bodies over its cap
// early, which a browser can surface as a connection reset rather than a 413. No POST
// handler is registered below, so an upload attempt would fail the test as an
// unhandled request.

/** A File whose reported size exceeds the limit without allocating the bytes. */
function fileOfSize(name: string, type: string, size: number): File {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('upload size limits (checked before uploading)', () => {
  it('import dialog: rejects a statement over 15 MB and keeps Import disabled', async () => {
    const user = userEvent.setup();
    const { container } = renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    await screen.findAllByText('Grocery run');

    await user.click(screen.getByRole('tab', { name: /^import$/i }));
    await screen.findByRole('region', { name: 'Import a bank statement' });
    const input = container.querySelector('input[type="file"][accept=".csv,.pdf"]') as HTMLInputElement;
    await user.upload(input, fileOfSize('huge.csv', 'text/csv', 15 * 1024 * 1024 + 1));

    expect(screen.getByRole('alert')).toHaveTextContent('File too large (limit is 15 MB)');
    expect(screen.getByRole('button', { name: /^import$/i })).toBeDisabled();
    expect(input.value).toBe(''); // cleared, so re-picking a fixed file fires onChange
  });

  it('import dialog: a valid file after an oversized one clears the error', async () => {
    const user = userEvent.setup();
    const { container } = renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    await screen.findAllByText('Grocery run');

    await user.click(screen.getByRole('tab', { name: /^import$/i }));
    await screen.findByRole('region', { name: 'Import a bank statement' });
    const input = container.querySelector('input[type="file"][accept=".csv,.pdf"]') as HTMLInputElement;
    await user.upload(input, fileOfSize('huge.csv', 'text/csv', 15 * 1024 * 1024 + 1));
    await user.upload(input, fileOfSize('ok.csv', 'text/csv', 1024));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^import$/i })).toBeEnabled();
  });

  it('documents dialog: rejects a file over 10 MB and keeps Upload disabled', async () => {
    const user = userEvent.setup();
    const { container } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.get(url('/documents'), () => HttpResponse.json({ data: [] }))],
    });
    await screen.findAllByText('Grocery run');

    const pane = await openDetails(user);
    await user.click(within(pane).getByRole('button', { name: /Attach a receipt/ }));
    // Level 2: the pane's own "Documents" section heading is an h3.
    await screen.findByRole('heading', { level: 2, name: 'Documents' });
    const input = container.querySelector('input[type="file"][accept^=".pdf"]') as HTMLInputElement;
    await user.upload(input, fileOfSize('scan.pdf', 'application/pdf', 10 * 1024 * 1024 + 1));

    expect(screen.getByRole('alert')).toHaveTextContent('File too large (limit is 10 MB)');
    expect(screen.getByRole('button', { name: /^upload$/i })).toBeDisabled();
    expect(input.value).toBe('');
  });
});

describe('category filter dropdown', () => {
  it('closes on a pointerdown outside, even when that pointerdown suppresses mousedown and click', async () => {
    // Radix triggers preventDefault on pointerdown, which suppresses the compatibility
    // mousedown — a mousedown outside-click listener never fires and both stay open. The
    // page has no Radix menu any more, so dispatch that lone pointerdown directly.
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES }))],
    });
    await screen.findAllByText('Grocery run');

    await user.click(screen.getByRole('button', { name: 'Categories' }));
    expect(await screen.findByRole('checkbox', { name: /rent/i })).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole('button', { name: 'More filters' }), { pointerType: 'mouse' });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: /rent/i })).toBeNull());
  });
});

describe('Transactions page — stat tiles', () => {
  const CASHFLOW = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'].map((m, i) => ({
    month: m, monthIndex: i < 9 ? i + 4 : i - 8, year: i < 9 ? 2026 : 2027,
    income: m === 'Dec' ? 318000 : 0, expense: m === 'Dec' ? 341360 : 0, net: 0,
  }));

  function statHandlers(listRequests: string[]) {
    return [
      http.get(url('/transactions'), ({ request }) => {
        const params = new URL(request.url).searchParams;
        if (params.get('limit') === '1' && params.get('uncategorized') === 'true') {
          return HttpResponse.json({ data: [], pagination: { ...PAGINATION, total: 6 } });
        }
        listRequests.push(params.get('uncategorized') ?? '');
        return HttpResponse.json({ data: [TX], pagination: PAGINATION });
      }),
      // Ahead of txHandlers' empty default: MSW answers with the first match.
      http.get(url('/dashboard/cashflow'), () => HttpResponse.json({ data: CASHFLOW })),
      ...txExtras(),
      ...txHandlers().slice(1),
    ];
  }

  it("shows this month's money in, spent, EMIs and transfers, from cash flow, daily spend and the flow breakdown", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T06:00:00Z'));
    const asked: string[] = [];
    try {
      renderPage(<TransactionsPage />, {
        route: '/transactions',
        handlers: [
          http.get(url('/dashboard/daily-spend'), ({ request }) => {
            asked.push(`daily:${new URL(request.url).searchParams.get('month')}`);
            return HttpResponse.json({ data: { month: '2026-12', days: [41360, ...new Array(30).fill(0)], total: 41360 } });
          }),
          http.get(url('/dashboard/flow-breakdown'), ({ request }) => {
            asked.push(`flow:${new URL(request.url).searchParams.get('month')}`);
            return HttpResponse.json({
              data: { fy: '2026-27', month: '2026-12', emi: 61810, prepayments: 0, premiums: 0, advanceTax: null, transfersOut: 100000, sipInvested: 40000, assetInvested: 15000 },
            });
          }),
          ...statHandlers([]),
        ],
      });
      const tiles = await screen.findByRole('group', { name: 'December at a glance' });
      await within(tiles).findByText('₹3,18,000');
      expect(within(tiles).getByText('₹3,18,000')).toHaveClass('text-success-ink');
      expect(await within(tiles).findByText('₹41,360')).toHaveClass('text-warning-ink');
      expect(await within(tiles).findByText('₹61,810')).toBeInTheDocument();
      expect(within(tiles).getByText('₹1,55,000')).toBeInTheDocument();
      expect(within(tiles).getByText('Not counted as spending')).toBeInTheDocument();
      expect(asked).toEqual(expect.arrayContaining(['daily:2026-12', 'flow:2026-12']));
      expect(await screen.findByRole('button', { name: 'Needs a category 6' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('pauses the category filter while showing uncategorized rows, and restores it after', async () => {
    const user = userEvent.setup();
    const seen: Array<{ uncategorized: string | null; categoryId: string | null }> = [];
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), ({ request }) => {
          const params = new URL(request.url).searchParams;
          if (params.get('limit') === '1') return HttpResponse.json({ data: [], pagination: { ...PAGINATION, total: 6 } });
          seen.push({ uncategorized: params.get('uncategorized'), categoryId: params.get('categoryId') });
          return HttpResponse.json({ data: [TX], pagination: PAGINATION });
        }),
        ...statHandlers([]).slice(1),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
      ],
    });
    await screen.findAllByText('Grocery run');
    // The picker's accessible name is "Categories"; its text says what is picked.
    const picker = screen.getByRole('button', { name: 'Categories' });
    expect(picker).toHaveTextContent('All categories');
    await user.click(picker);
    await user.click(screen.getByRole('checkbox', { name: /rent/i }));
    await waitFor(() => expect(seen.at(-1)?.categoryId).toBeTruthy());

    const chip = await screen.findByRole('button', { name: /^Needs a category/ });
    await user.click(chip);
    await waitFor(() => expect(seen.at(-1)?.uncategorized).toBe('true'));
    expect(seen.at(-1)?.categoryId).toBeNull();
    expect(picker).toHaveTextContent('Any category');
    expect(picker).toBeDisabled();
    expect(picker).toHaveAccessibleDescription('Not used while showing transactions that need a category.');
    expect(screen.queryByRole('checkbox', { name: /rent/i })).toBeNull();

    await user.click(chip);
    await waitFor(() => expect(seen.at(-1)?.uncategorized).toBeNull());
    expect(seen.at(-1)?.categoryId).toBeTruthy();
    expect(picker).toHaveTextContent('1 selected');
    expect(picker).toBeEnabled();
    // The dropdown that was open when the filter paused stays closed, rather than reappearing.
    expect(screen.queryByRole('checkbox', { name: /rent/i })).toBeNull();
  });

  it('the "Needs a category" chip narrows the list to uncategorized rows, and toggles back', async () => {
    const user = userEvent.setup();
    const listRequests: string[] = [];
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: statHandlers(listRequests) });
    const chip = await screen.findByRole('button', { name: 'Needs a category 6' });
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    await user.click(chip);
    await waitFor(() => expect(listRequests.at(-1)).toBe('true'));
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    await user.click(chip);
    await waitFor(() => expect(listRequests.at(-1)).toBe(''));
    expect(chip).toHaveAttribute('aria-pressed', 'false');
  });

  it('hides the chip when nothing needs a category', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), ({ request }) => (new URL(request.url).searchParams.get('uncategorized') === 'true'
          ? HttpResponse.json({ data: [], pagination: { ...PAGINATION, total: 0 } })
          : HttpResponse.json({ data: [TX], pagination: PAGINATION }))),
        ...txHandlers().slice(1),
      ],
    });
    await screen.findAllByText('Grocery run');
    expect(screen.queryByRole('button', { name: /^Needs a category/ })).toBeNull();
  });

  it('links, updates FY, and unlinks an expense as advance tax, and supports ?advanceTaxFy= drill-down', async () => {
    const user = userEvent.setup();
    const putBodies: unknown[] = [];
    let deleteCalled = false;
    const seenQuery: Array<{ fy: string | null; advanceTaxFy: string | null }> = [];
    const challan = {
      ...TX,
      id: 'tx-challan',
      description: 'ITNS 280 Challan',
      amount: '24000.00',
      categoryId: null,
      category: null,
      date: '2026-06-15T10:00:00.000Z',
    };
    let currentFy: string | null = null;

    renderPage(<TransactionsPage />, {
      route: '/transactions?advanceTaxFy=2026-27',
      handlers: [
        http.get(url('/transactions'), ({ request }) => {
          const sp = new URL(request.url).searchParams;
          seenQuery.push({ fy: sp.get('fy'), advanceTaxFy: sp.get('advanceTaxFy') });
          return HttpResponse.json({
            data: [{ ...challan, advanceTaxFy: currentFy }],
            pagination: PAGINATION,
          });
        }),
        http.put(url('/transactions/tx-challan/advance-tax-link'), async ({ request }) => {
          const body = await request.json() as { fy: string };
          putBodies.push(body);
          currentFy = body.fy;
          return HttpResponse.json({ data: { ...challan, advanceTaxFy: currentFy } });
        }),
        http.delete(url('/transactions/tx-challan/advance-tax-link'), () => {
          deleteCalled = true;
          currentFy = null;
          return HttpResponse.json({ data: { ...challan, advanceTaxFy: null } });
        }),
        ...txHandlers().slice(1),
      ],
    });

    // ?advanceTaxFy= drill-down omits date-range fy and shows the active filter chip.
    await screen.findAllByText('ITNS 280 Challan');
    expect(seenQuery.some((q) => q.advanceTaxFy === '2026-27' && q.fy === null)).toBe(true);
    expect(screen.getByText('Advance tax · FY 2026-27')).toBeInTheDocument();

    // Open detail pane and mark as advance tax; verify server error keeps modal open with alert,
    // then switching FY clears the error and succeeds.
    await user.click(screen.getAllByText('ITNS 280 Challan')[0]);
    await user.click(await screen.findByRole('button', { name: 'Advance tax' }));
    const dialog = await screen.findByRole('dialog', { name: /mark as advance tax/i });
    expect(within(dialog).getByLabelText(/financial year/i)).toHaveValue('2026-27');

    // First attempt fails -> inline error shown, dialog stays open
    server.use(http.put(url('/transactions/tx-challan/advance-tax-link'), () =>
      HttpResponse.json({ message: 'Server busy' }, { status: 500 }), { once: true }));
    await user.click(within(dialog).getByRole('button', { name: 'Save Link' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Server busy');

    // Change FY clears error and saves cleanly
    await user.selectOptions(within(dialog).getByLabelText(/financial year/i), '2025-26');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    await user.selectOptions(within(dialog).getByLabelText(/financial year/i), '2026-27');
    await user.click(within(dialog).getByRole('button', { name: 'Save Link' }));
    await waitFor(() => expect(putBodies).toEqual([{ fy: '2026-27' }]));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /mark as advance tax/i })).toBeNull());

    // Now linked: button changes to "Change advance tax FY", and Remove Link unlinks it.
    await user.click(await screen.findByRole('button', { name: 'Change advance tax FY' }));
    const editDialog = await screen.findByRole('dialog', { name: /change advance tax financial year/i });
    expect(within(editDialog).getByText('Currently: Advance tax · FY 2026-27')).toBeInTheDocument();
    await user.click(within(editDialog).getByRole('button', { name: 'Remove Link' }));
    await waitFor(() => expect(deleteCalled).toBe(true));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /change advance tax financial year/i })).toBeNull());
  });

  it('displays one-sided transfer route, fixes "Transfer · no category", guards cash labels, and unmarks via DELETE /transfer-link', async () => {
    const user = userEvent.setup();
    let deleteCount = 0;
    const oneSided = {
      ...TX,
      id: 'tx-ext-1',
      description: 'Transfer to Zerodha',
      amount: '15000.00',
      categoryId: null,
      category: null,
      transferPairId: 'pair-ext-1',
      transferExternalAccount: 'Zerodha',
      isOneSidedTransfer: true,
      bankAccount: { bankName: 'HDFC Bank', accountNumberLast4: '1234', accountType: 'SAVINGS' },
    };
    const cashOneSided = {
      ...TX,
      id: 'tx-cash-ext',
      description: 'Cash to external',
      amount: '500.00',
      categoryId: null,
      category: null,
      transferPairId: 'pair-ext-2',
      transferExternalAccount: null,
      isOneSidedTransfer: true,
      bankAccount: { bankName: 'Cash', accountNumberLast4: null, accountType: 'CASH' },
    };

    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), () => HttpResponse.json({ data: [oneSided, cashOneSided], pagination: PAGINATION })),
        http.delete(url('/transactions/tx-ext-1/transfer-link'), () => {
          deleteCount += 1;
          return HttpResponse.json({ data: { ...oneSided, transferPairId: null, transferExternalAccount: null, isOneSidedTransfer: false } });
        }),
        ...txHandlers().slice(1),
      ],
    });

    await screen.findAllByText('Transfer to Zerodha');
    // Cash one-sided transfer must NOT be mislabeled as Cash Deposit / Cash Withdrawal.
    expect(screen.queryByText('Cash Deposit')).toBeNull();
    expect(screen.queryByText('Cash Withdrawal')).toBeNull();
    expect(screen.getAllByText('Transfer Debit').length).toBeGreaterThan(0);

    await user.click(screen.getAllByText('Transfer to Zerodha')[0]);
    expect(await screen.findByText('From HDFC Bank ****1234 · To Zerodha')).toBeInTheDocument();
    expect(screen.getByText('Transfer · no category')).toBeInTheDocument();

    const unmarkBtn = screen.getByRole('button', { name: 'Remove transfer mark' });
    await user.click(unmarkBtn);
    await waitFor(() => expect(deleteCount).toBe(1));
  });

  it('ConvertToTransferModal defaults to Untracked when user has only 1 account and converts unlinked rows without assigning an account', async () => {
    const user = userEvent.setup();
    const posted: unknown[] = [];
    const onlyAccount = { id: 'acc-only', bankName: 'HDFC Bank', accountNumberLast4: '1234', accountType: 'SAVINGS', isActive: true, isCashAccount: false };
    const singleAccountTx = {
      ...TX,
      id: 'tx-single',
      description: 'To external broker',
      bankAccountId: 'acc-only',
      bankAccount: onlyAccount,
    };
    const unlinkedTx = {
      ...TX,
      id: 'tx-unlinked',
      description: 'Unlinked transfer row',
      bankAccountId: null,
      bankAccount: null,
    };

    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), () => HttpResponse.json({ data: [singleAccountTx, unlinkedTx], pagination: PAGINATION })),
        http.get(url('/accounts'), () => HttpResponse.json({ data: [onlyAccount] })),
        http.post(url('/transactions/tx-single/convert-to-transfer'), async ({ request }) => {
          posted.push(await request.json());
          return HttpResponse.json({ data: { ...singleAccountTx, transferPairId: 'pair-new', transferExternalAccount: 'Zerodha' } });
        }),
        http.post(url('/transactions/tx-unlinked/convert-to-transfer'), async ({ request }) => {
          posted.push(await request.json());
          return HttpResponse.json({ data: { ...unlinkedTx, transferPairId: 'pair-new-2', transferExternalAccount: null } });
        }),
        ...txHandlers().slice(1).filter((h) => !String((h as any).info?.path ?? '').endsWith('/accounts')),
      ],
    });

    await user.click((await screen.findAllByText('To external broker'))[0]);
    await user.click(await screen.findByRole('button', { name: 'Transfer between my accounts' }));
    const dialog = await screen.findByRole('dialog', { name: /mark as transfer/i });

    // Auto-defaults to Untracked account when destinationAccounts is empty.
    const untrackedBtn = within(dialog).getByRole('button', { name: 'Untracked account' });
    await waitFor(() => expect(untrackedBtn).toHaveAttribute('aria-pressed', 'true'));
    await user.type(within(dialog).getByLabelText(/External account name/i), 'Zerodha');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as Transfer' }));

    await waitFor(() => expect(posted).toEqual([{ untrackedAccount: true, transferExternalAccount: 'Zerodha' }]));

    // Unlinked row (bankAccountId: null) can switch to Untracked account above the warning and submit directly.
    await user.click((await screen.findAllByText('Unlinked transfer row'))[0]);
    await user.click(await screen.findByRole('button', { name: 'Transfer between my accounts' }));
    const dialog2 = await screen.findByRole('dialog', { name: /mark as transfer/i });
    await user.click(within(dialog2).getByRole('button', { name: 'Untracked account' }));
    expect(within(dialog2).queryByText(/isn't on an account yet/i)).toBeNull();
    await user.click(within(dialog2).getByRole('button', { name: 'Mark as Transfer' }));

    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toEqual({ untrackedAccount: true });
  });

  it('hides transfer, SIP, loan, and policy link actions for subscription-linked transactions', async () => {
    const user = userEvent.setup();
    const subTx = {
      ...TX,
      id: 'tx-sub-charge',
      description: 'Netflix subscription charge',
      subscriptionId: 'sub-1',
    };

    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [
        http.get(url('/transactions'), () => HttpResponse.json({ data: [subTx], pagination: PAGINATION })),
        ...txHandlers().slice(1),
      ],
    });

    const pane = await openDetails(user, 'Netflix subscription charge');
    expect(within(pane).getByRole('button', { name: /Link refund credit/i })).toBeInTheDocument();
    expect(within(pane).queryByRole('button', { name: /Transfer between my accounts/i })).toBeNull();
    expect(within(pane).queryByRole('button', { name: /Credit card payment/i })).toBeNull();
    expect(within(pane).queryByRole('button', { name: /SIP investment/i })).toBeNull();
    expect(within(pane).queryByRole('button', { name: /Loan EMI/i })).toBeNull();
    expect(within(pane).queryByRole('button', { name: /Insurance premium/i })).toBeNull();
  });
});
