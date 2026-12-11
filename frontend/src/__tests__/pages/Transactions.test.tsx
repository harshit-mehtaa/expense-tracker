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
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import TransactionsPage from '@/pages/Transactions';
import { renderPage, failOnConsoleError, SearchParamsProbe, pickMember } from '../support/renderPage';
import { url } from '../support/handlers';
import { server } from '../mswServer';
import { MONEY, MEMBER_USER, ACCOUNTS, CATEGORIES } from '../support/fixtures';
import { getCurrentFY, getPreviousFY } from '@/lib/financialYear';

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
      HttpResponse.json({ data: transactions, pagination: PAGINATION })),
    http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data: [] })),
    http.get(url('/dashboard/cashflow'), () => HttpResponse.json({ data: [] })),
    http.get(url('/category-rules'), () => HttpResponse.json({ data: [] })),
    http.get(url('/recurring'), ({ request }) => {
      recurringRequests?.push(new URL(request.url).searchParams.get('targetUserId'));
      return HttpResponse.json({ data: rules });
    }),
    // The Add modal fetches these for its link pickers.
    http.get(url('/loans'), () => HttpResponse.json({ data: [] })),
    http.get(url('/investments/sip'), () => HttpResponse.json({ data: [] })),
    http.get(url('/insurance'), () => HttpResponse.json({ data: [] })),
  ];
};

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

    // Leg 4: real data rendered, in Indian format.
    expect((await screen.findAllByText('Grocery run')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1,25,000\.00/).length).toBeGreaterThan(0);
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

describe('Transactions page — category chip color (mobile card) and Refunded chip parity (desktop)', () => {
  it('colors the mobile category chip from the category\'s own color, not a flat gray', async () => {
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

    const chips = (await screen.findAllByText('Food')).filter((el) => el.tagName === 'SPAN');
    expect(chips.length).toBeGreaterThan(0);
    // jsdom normalizes #ff000022 (hex+alpha) to an rgba() string — assert the translucent
    // red made it through, not the exact serialization format.
    expect(chips[0].style.backgroundColor).toMatch(/rgba\(255,\s*0,\s*0,/i);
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

    const chips = (await screen.findAllByText('Food')).filter((el) => el.tagName === 'SPAN');
    expect(chips.length).toBeGreaterThan(0);
    expect(chips[0].className).toMatch(/bg-muted/);
  });

  it('gives the desktop "Refunded" indicator the same chip styling mobile already has, not plain text', async () => {
    const REFUNDED_TX = { ...TX, refunds: [{ id: 'refund-1', amount: 500 }] };
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [REFUNDED_TX] }) });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    // "Refunded" text is split across elements (INRDisplay renders the amount as a
    // sibling node) — wait for it to land, then find every chip-styled element whose
    // full textContent includes it (desktop's wrapping span + mobile's).
    await screen.findAllByText('Grocery run');
    const refundedChips = Array.from(document.querySelectorAll('span.rounded-full'))
      .filter((el) => el.textContent?.includes('Refunded'));
    // Both the desktop and mobile renderings should now be proper dark-mode-aware chips.
    expect(refundedChips.length).toBeGreaterThanOrEqual(2);
    refundedChips.forEach((chip) => {
      expect(chip.className).toMatch(/rounded-full/);
      // Semantic tokens carry their own dark-mode values; no dark: override needed.
      expect(chip.className).toMatch(/bg-caution\/\[0\.08\] text-caution-ink/);
    });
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

  it('offers "Delete transaction" for a transfer-pair row (e.g. an import-created cash withdrawal) — softDeleteTransaction cascades to the paired leg correctly, so this must not be permanently locked', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers({ transactions: [WITHDRAWAL_TX] }) });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    await screen.findAllByText(/Cash Withdrawal/);

    const actionsButtons = await screen.findAllByRole('button', { name: /transaction actions/i });
    await user.click(actionsButtons[0]);

    expect(await screen.findByText(/delete transaction/i)).toBeInTheDocument();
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
    await user.click(await screen.findByRole('button', { name: /add rule/i }));
    return screen.findByLabelText('Category (optional)');
  }

  it('offers only categories of the selected type, none for a transfer, and resets on a type change', async () => {
    const user = userEvent.setup();
    const category = await openAddRule(user);
    const type = screen.getByLabelText(/^type/i);

    await within(category).findByRole('option', { name: 'Food' });
    expect(within(category).queryByRole('option', { name: 'Salary' })).toBeNull();
    await user.selectOptions(category, 'cat-food');

    await user.selectOptions(type, 'INCOME');
    expect(category).toHaveValue('');
    expect(within(category).getByRole('option', { name: 'Salary' })).toBeInTheDocument();
    expect(within(category).queryByRole('option', { name: 'Food' })).toBeNull();

    await user.selectOptions(type, 'TRANSFER');
    expect(within(category).getAllByRole('option')).toHaveLength(1); // just "— None —"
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
    expect(await screen.findByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Everyone/);
    expect(await screen.findByText(/· Whole family/)).toBeInTheDocument();
    expect(seen.every((t) => t === null)).toBe(true);
    // Subscriptions is genuinely family-wide, so it carries no own-data note.
    expect(screen.queryByText(/Showing your own data/)).toBeNull();
    expect(screen.getByText(/choose a member .* to add a subscription/i)).toBeInTheDocument();
    // The FY select, Filters/Export/Import and Add belong to the transactions list only.
    expect(screen.queryByRole('combobox', { name: 'Financial year' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Add transaction' })).toBeNull();
  });

  it('scopes the list to the member chosen on Transactions, and then allows adding', async () => {
    const user = userEvent.setup();
    const seen: (string | null)[] = [];
    renderPage(<TransactionsPage />, { route: '/transactions?tab=subscriptions', handlers: [subsHandler(seen), ...txHandlers()], memberSwitch: true });
    await screen.findByText('Netflix');

    await pickMember(user, 'Ravi');

    await waitFor(() => expect(seen).toContain('u-member'));
    expect(await screen.findByText(/· Ravi/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /add subscription/i })).toBeInTheDocument();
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

    expect(await screen.findByText('Netflix')).toBeInTheDocument();

    const link = screen.getByRole('link', { name: /manage subscription/i });
    expect(link).toHaveAttribute('href', '/transactions?tab=subscriptions');

    expect(screen.queryByTitle('Edit')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Delete')).not.toBeInTheDocument();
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

    expect(await screen.findByText('Netflix')).toBeInTheDocument();
    expect(screen.getByTitle('Edit')).toBeInTheDocument();
    expect(screen.getByTitle('Delete')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /manage subscription/i })).not.toBeInTheDocument();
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
      await screen.findByRole('heading', { level: 2, name: 'Recurring Transactions' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Transactions' }),
    ).toBeInTheDocument();
  });

  it('an unknown ?tab value falls back to Transactions, never a blank page', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions?tab=bogus', handlers: txHandlers() });
    expect((await screen.findAllByText('Grocery run')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { level: 2, name: 'Recurring Transactions' })).not.toBeInTheDocument();
    // "Recurring" also appears as the tab-switcher button's own label, so absence of
    // that heading (not absence of the text "recurring") is the real signal here.
    expect(screen.getByRole('tab', { name: /^transactions$/i })).toHaveClass('border-primary');
  });

  it('?tab=constructor also falls back — an object-key lookup would wrongly accept it', async () => {
    // The reason the tab guard is TABS.includes(v), not TAB_META[v]: a plain object's
    // inherited keys (constructor, toString, __proto__, ...) are truthy lookups too.
    renderPage(<TransactionsPage />, { route: '/transactions?tab=constructor', handlers: txHandlers() });
    expect((await screen.findAllByText('Grocery run')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('heading', { level: 2, name: 'Recurring Transactions' })).not.toBeInTheDocument();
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
      await screen.findByRole('heading', { level: 2, name: 'Add Transaction' }),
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

    expect(await screen.findByRole('heading', { name: 'Import Bank Statement' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /import/i })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => {
      expect(screen.getByTestId('search-params')).toHaveTextContent(/^tab=import$/);
    });
  });

  it('Import is a tab: the header button opens it, and closing it returns to the list', async () => {
    const user = userEvent.setup();
    renderPage(<><TransactionsPage /><SearchParamsProbe /></>, { route: '/transactions', handlers: txHandlers() });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    await user.click(screen.getByRole('button', { name: /^import$/i }));
    expect(await screen.findByRole('region', { name: 'Import Bank Statement' })).toBeInTheDocument();
    expect(screen.getByTestId('search-params')).toHaveTextContent(/^tab=import$/);
    // The list's own controls (FY, Add) belong to the list, not the Import tab.
    expect(screen.queryByRole('link', { name: 'Add transaction' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Close import' }));
    expect(screen.queryByRole('region', { name: 'Import Bank Statement' })).toBeNull();
    expect(screen.getByRole('tab', { name: /^transactions$/i })).toHaveAttribute('aria-selected', 'true');
  });

  it('?add=1 opens the add modal for a MEMBER', async () => {
    renderPage(<TransactionsPage />, {
      route: '/transactions?add=1',
      handlers: txHandlers(),
      user: MEMBER_USER,
    });

    await screen.findByRole('heading', { level: 1, name: 'Transactions' });

    // A MEMBER is never "viewing family-wide", so canCreateForView is true and the
    // mount effect's first branch fires.
    // 'Add Transaction' is both the modal's h2 and its submit button
    // (components/transactions/AddTransactionModal.tsx:130,215), so match the heading
    // specifically.
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Add Transaction' }),
    ).toBeInTheDocument();
  });

  it('?add=1 opens the Add modal for an ADMIN, self-selecting them as the target', async () => {
    // Regression guard for a fixed bug. The mount effect used to run BEFORE `user`
    // resolved: isAdmin was false, so canCreateForView was misleadingly true, the first
    // branch fired, and the same pass stripped `add` from the URL. Once the user resolved
    // as ADMIN, canCreateForView flipped false and the render gate hid the modal — the
    // deep link silently did nothing and the ADMIN fallback was unreachable code.
    // The effect now waits for `user`, so the fallback runs and self-selects the admin.
    renderPage(<TransactionsPage />, {
      route: '/transactions?add=1',
      handlers: txHandlers(),
      memberSwitch: true,
    });

    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    // ADMIN is known only once the switch renders as a button (a member gets a label).
    await screen.findByRole('button', { name: 'Whose money to show' });

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Add Transaction' }),
    ).toBeInTheDocument();
  });
});

describe('Transactions page — quick add deep link', () => {
  it('?add=1 with a draft opens the Add form pre-filled, and closing it forgets the draft', async () => {
    const user = userEvent.setup();
    const { container } = renderPage(<TransactionsPage />, {
      route: '/transactions?add=1&amount=1284.50&description=Swiggy%20Instamart&type=INCOME',
      handlers: txHandlers(),
      user: MEMBER_USER,
    });
    await screen.findByRole('heading', { level: 2, name: 'Add Transaction' });
    expect(container.querySelector('input[name="amount"]')).toHaveValue(1284.5);
    expect(screen.getByPlaceholderText(/swiggy order/i)).toHaveValue('Swiggy Instamart');
    expect(container.querySelector('select[name="type"]')).toHaveValue('INCOME');

    await user.click(screen.getByRole('button', { name: /close|cancel/i }));
    expect(screen.queryByRole('heading', { level: 2, name: 'Add Transaction' })).toBeNull();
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
    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByRole('heading', { name: 'Import Bank Statement' });
    if (linkAccount) {
      // Inside the dialog: the page's title row has its own select (Financial year).
      const link = screen.getByRole('region', { name: 'Import Bank Statement' }).querySelector('select') as HTMLSelectElement;
      await within(link).findByRole('option', { name: /HDFC/ });
      await user.selectOptions(link, 'acc-1');
    }
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement,
      new File(['date,amount\n2025-06-01,100'], 'statement.csv', { type: 'text/csv' }));
    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByText('Import Complete');
  }

  it('shows how many rows were sorted from past categories', async () => {
    await importWith({ categorized: 2, rememberedCategories: 5 });
    expect(screen.getByText(/sorted using your past categories/i)).toHaveTextContent('5');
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
    expect(screen.getByText(new RegExp(`^FY ${previousFY} ·`))).toBeInTheDocument();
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
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Import undone: 10 transactions removed, plus 2 linked transfer legs.',
    );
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
    expect(screen.queryByText(/sorted using your past categories/i)).toBeNull();
    expect(screen.getByText(/no saved category rules matched/i)).toBeInTheDocument();
  });
});

describe('Transactions page — quick add while the form is open', () => {
  it('a second quick add replaces the draft in the already-open form', async () => {
    const user = userEvent.setup();
    const { container } = renderPage(
      <>
        <TransactionsPage />
        <QuickAddLink />
      </>,
      { route: '/transactions?add=1&amount=450&description=swiggy', handlers: txHandlers(), user: MEMBER_USER },
    );
    await screen.findByRole('heading', { level: 2, name: 'Add Transaction' });
    expect(screen.getByPlaceholderText(/swiggy order/i)).toHaveValue('swiggy');
    await user.click(screen.getByRole('button', { name: 'second quick add' }));
    await waitFor(() => expect(screen.getByPlaceholderText(/swiggy order/i)).toHaveValue('zomato'));
    expect(container.querySelector('input[name="amount"]')).toHaveValue(99);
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
          // The "Needs a category" tile's count query is not the list request.
          if (new URL(request.url).searchParams.has('uncategorized')) return HttpResponse.json({ data: [], pagination: PAGINATION });
          txRequests.push(new URL(request.url).searchParams.get('targetUserId'));
          return HttpResponse.json({ data: [TX], pagination: PAGINATION });
        }),
        http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data: [] })),
        http.get(url('/dashboard/cashflow'), () => HttpResponse.json({ data: [] })),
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

    await user.click(screen.getByRole('tab', { name: /^recurring$/i }));
    await screen.findByRole('heading', { level: 2, name: 'Recurring Transactions' });
    // The regression this guards: before the fix, RecurringRulesPage held its own
    // independent viewUserId state and this request would carry no targetUserId param
    // at all (null). Asserting the full array, not just the last entry.
    await waitFor(() => expect(recurringRequests).toEqual(['u-member']));
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Ravi/);

    await user.click(screen.getByRole('tab', { name: /^transactions$/i }));
    expect((await screen.findAllByText('Grocery run')).length).toBeGreaterThan(0);
    // Unlike Assets.tsx's `assets` query, the transactions query has no `enabled` gate
    // on activeTab — it's always mounted with the always-visible parent, so it was
    // already re-fetched at the point of selection above and switching tabs triggers no
    // further request. Asserted once, after the DOM has settled on the returned tab
    // (a waitFor here would only prove the array reaches this shape, not that it stays
    // there — it resolves on the first passing check).
    expect(txRequests).toEqual([null, 'u-member']);
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Ravi/);
  });

  it('changing the member while on the Recurring tab immediately re-scopes it', async () => {
    const user = userEvent.setup();
    const recurringRequests: (string | null)[] = [];
    renderPage(<TransactionsPage />, {
      memberSwitch: true,
      route: '/transactions?tab=recurring',
      handlers: txHandlers({ recurringRequests }),
    });
    await screen.findByRole('heading', { level: 2, name: 'Recurring Transactions' });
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
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: /^recurring$/i }));
    await screen.findByRole('heading', { level: 2, name: 'Recurring Transactions' });
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    // A member's view is always their own, so no own-data note either.
    expect(screen.queryByText(/Showing your own data/)).toBeNull();
  });

  it('with nobody chosen, Recurring and Import say they show the admin\'s own data; Transactions does not; picking a member clears it', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers(), memberSwitch: true });
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    // Wait for ADMIN to be known before asserting a negative.
    expect(await screen.findByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Everyone/);
    // The transactions list really is family-wide, so no note.
    expect(screen.queryByText(/Showing your own data/)).toBeNull();

    await user.click(screen.getByRole('tab', { name: /^recurring$/i }));
    await screen.findByRole('heading', { level: 2, name: 'Recurring Transactions' });
    // Recurring can't express true family-wide scope (backend falls back to the
    // admin's own data when unselected) — the page must say so, not lie.
    expect(screen.getByText(/Showing your own data: recurring rules belong to one person\./)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /^import$/i }));
    expect(await screen.findByText(/Showing your own data: a statement goes into one person’s accounts\./)).toBeInTheDocument();

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.queryByText(/Showing your own data/)).toBeNull());

    await user.click(screen.getByRole('tab', { name: /^recurring$/i }));
    await screen.findByRole('heading', { level: 2, name: 'Recurring Transactions' });
    expect(screen.queryByText(/Showing your own data/)).toBeNull();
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
    await screen.findByText('Gym membership');
    await pickMember(user, 'Ravi');

    await user.click(screen.getByRole('button', { name: /generate now/i }));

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
    await screen.findByRole('heading', { level: 2, name: 'Recurring Transactions' });
    await pickMember(user, 'Ravi');

    await user.click(screen.getByRole('button', { name: /add rule/i }));
    await user.type(screen.getByLabelText(/description/i), 'Netflix');
    await user.type(screen.getByLabelText(/amount/i), '499');
    // nextRunDate already has a valid default (toDateInputValue(new Date())) — typing
    // into it would append onto the prefilled value instead of replacing it.
    await user.click(screen.getByRole('button', { name: /create rule/i }));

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
    await screen.findByText('Gym membership');
    // Deliberately select a DIFFERENT member than the rule's own owner (u-member) to
    // prove apply targets rule.userId, not the shared selector's current value.
    await pickMember(user, 'Asha');

    await user.click(screen.getByTitle(/apply now/i));

    await waitFor(() => expect(capturedParam).toBe('u-member'));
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
    await screen.findByText('Gym membership');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('button', { name: /generate now/i }));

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
    await screen.findByText('Gym membership');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByTitle(/apply now/i));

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

    await user.click(screen.getByRole('tab', { name: /^recurring$/i }));
    await screen.findByText('Gym membership');
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Ravi/);

    await user.click(screen.getByRole('button', { name: /generate now/i }));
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
      .filter((t) => !t.includes('Uncategorized'));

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
  const openFilters = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByRole('heading', { level: 1, name: 'Transactions' });
    await user.click(screen.getByRole('button', { name: /filters/i }));
    return screen.findByPlaceholderText(/search description or remark/i);
  };

  it('VQ1: keeps focus across a whole word, not just the second letter', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });

    const search = await openFilters(user);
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
          // The "Needs a category" tile's count query is not the list request.
          if (new URL(request.url).searchParams.has('uncategorized')) return HttpResponse.json({ data: [], pagination: PAGINATION });
          seenSearchParams.push(new URL(request.url).searchParams.get('search') ?? '');
          return HttpResponse.json({ data: [TX], pagination: PAGINATION });
        }),
        ...txHandlers().slice(1),
      ],
    });

    const search = await openFilters(user);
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
          // The "Needs a category" tile's count query is not the list request.
          if (new URL(request.url).searchParams.has('uncategorized')) return HttpResponse.json({ data: [], pagination: PAGINATION });
          seenTypeParams.push(new URL(request.url).searchParams.get('type'));
          return HttpResponse.json({ data: [TX], pagination: PAGINATION });
        }),
        ...txHandlers().slice(1),
      ],
    });

    await openFilters(user);
    // Chips are click-driven, not typed — they must not be debounced.
    await user.click(screen.getByRole('button', { name: /^expense$/i }));

    await waitFor(() => expect(seenTypeParams).toContain('EXPENSE'));
  });

  it('VQ5: infinite scroll still works after a search settles', async () => {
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

    const search = await openFilters(user);
    await user.type(search, 'grocery');
    await waitFor(() => expect(screen.getAllByText('Grocery run').length).toBeGreaterThan(0));
    // The debounce has to settle — Load-more is deliberately disabled while it has not
    // (VQ5 continued: paging a stale term must not append results for the new one).
    await waitFor(() => expect(screen.getByRole('button', { name: /load more/i })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: /load more/i }));
    await waitFor(() => {
      expect(screen.getAllByText('Grocery run 2').length).toBeGreaterThan(0);
    });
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

  async function openEdit(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await user.click(await screen.findByText('Edit transaction'));
    await screen.findByRole('heading', { name: 'Edit Transaction' });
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
    await openEdit(user);

    await user.selectOptions(await screen.findByLabelText('Category (optional)'), '');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body.categoryId).toBeNull();
  });

  it('shows the row\'s tags, prefills them in the edit dialog, and saves edited tags as a clean list', async () => {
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
    // Desktop row and mobile card both render in jsdom.
    expect(screen.getAllByText('#groceries').length).toBeGreaterThan(0);
    expect(screen.getAllByText('#family').length).toBeGreaterThan(0);

    await openEdit(user);
    const tags = screen.getByLabelText('Tags (optional)');
    expect(tags).toHaveValue('groceries, family');
    await user.clear(tags);
    await user.type(tags, ' groceries ,, weekly ');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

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
    await openEdit(user);
    await user.type(screen.getByPlaceholderText('Bank transaction remark or note'), 'note');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).not.toHaveProperty('tags');
    // Saving the dialog still confirms the row's learned category and tags.
    expect(body.confirmLearned).toBe(true);
  });

  it('shows no tag chips for a row without tags', async () => {
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    await screen.findAllByText('Grocery run');
    expect(screen.queryByLabelText('Tags')).toBeNull();
  });

  it('resends the unchanged category on an ordinary save', async () => {
    const user = userEvent.setup();
    let body: any = null;
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), capturePut('tx-1', (b) => { body = b; })],
    });
    await screen.findAllByText('Grocery run');
    await openEdit(user);
    await screen.findByRole('option', { name: 'Food' });

    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(body?.categoryId).toBe('cat-food'));
  });

  it('switching the type away and back restores the original category', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    await screen.findAllByText('Grocery run');
    await openEdit(user);
    const category = await screen.findByLabelText('Category (optional)');
    await screen.findByRole('option', { name: 'Food' });
    const type = screen.getByDisplayValue('Expense');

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
    await user.click(within(screen.getAllByRole('row')[1]).getByRole('checkbox'));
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

    await user.click(within(screen.getAllByRole('row')[1]).getByRole('checkbox'));
    await user.click(within(screen.getAllByRole('row')[2]).getByRole('checkbox'));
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

    await user.click(within(screen.getAllByRole('row')[1]).getByRole('checkbox'));
    await user.click(within(screen.getAllByRole('row')[2]).getByRole('checkbox'));
    await user.selectOptions(screen.getByDisplayValue(/assign category/i), 'cat-rent');
    await user.click(screen.getByRole('button', { name: /^apply$/i }));

    expect(await screen.findByText('Categorized 0/1 — 1 failed · skipped 1')).toBeInTheDocument();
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

    await user.click(within(screen.getAllByRole('row')[1]).getByRole('checkbox'));
    await user.selectOptions(screen.getByDisplayValue(/assign category/i), 'cat-rent');
    await user.click(screen.getByRole('button', { name: /^apply$/i }));

    expect(await screen.findByText('Categorized 0/1 — 1 failed')).toBeInTheDocument();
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
    await user.click(within(screen.getAllByRole('row')[1]).getByRole('checkbox'));
    await user.click(within(screen.getAllByRole('row')[2]).getByRole('checkbox'));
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

describe('Transactions page — edit/delete/import/bulk/convert cache invalidation', () => {
  it('editMutation invalidates the full key set on success', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.put(url('/transactions/tx-1'), () => HttpResponse.json({ data: TX }))],
    });
    await screen.findAllByText('Grocery run');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await user.click(await screen.findByText('Edit transaction'));
    await screen.findByRole('heading', { name: 'Edit Transaction' });
    await user.click(screen.getByRole('button', { name: /save changes/i }));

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

    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await user.click(await screen.findByText('Delete transaction'));
    await screen.findByRole('heading', { name: 'Delete Transaction' });
    await user.click(screen.getByRole('button', { name: /^delete$/i }));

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

    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await user.click(await screen.findByText('Delete transaction'));
    await screen.findByRole('heading', { name: 'Delete Transaction' });
    await user.click(screen.getByRole('button', { name: /^delete$/i }));

    expect(await screen.findByText('Statement balance kept')).toBeInTheDocument();
    expect(screen.getByText(/ICICI still shows the ₹900\.00 you entered for 30\/11\/2026/)).toBeInTheDocument();
  });

  it('a bulk delete inside a statement balance says the figure was kept', async () => {
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.delete(url('/transactions/tx-1'), () => HttpResponse.json({ data: { statementBalancesKept: KEPT } }))],
    });
    await screen.findAllByText('Grocery run');

    await user.click(within(screen.getAllByRole('row')[1]).getByRole('checkbox'));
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

    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByRole('heading', { name: 'Import Bank Statement' });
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
    await user.click(within(screen.getAllByRole('row')[1]).getByRole('checkbox'));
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
    await user.click(within(screen.getAllByRole('row')[1]).getByRole('checkbox'));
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

    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await user.click(await screen.findByText('Mark as transfer'));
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
    await screen.findAllByText('Grocery run');
    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await user.click(await screen.findByText('Mark as transfer'));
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

  async function openDialog(menuItem: string, heading: string, handlers: Parameters<typeof txHandlers>[0] & { extra: any[] }) {
    const user = userEvent.setup();
    const { extra, ...opts } = handlers;
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: [...extra, ...txHandlers(opts)] }); // first match wins: extra overrides
    await screen.findAllByText('Grocery run');
    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await user.click(await screen.findByText(menuItem));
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
    const { modal } = await openDialog('Mark as transfer', 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-card', count: 5, total: 6, reason: 'usual' } }));
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'To account' })).toHaveValue('acc-card'));
    expect(within(modal).getByText(FROM_HISTORY)).toBeInTheDocument();
    expect(within(modal).getByRole('checkbox')).toBeChecked();
  });

  it('transfer: the user\'s own pick replaces the suggestion and its note, and is not reverted', async () => {
    const { user, modal } = await openDialog('Mark as transfer', 'Mark as Transfer',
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
    const { user, modal } = await openDialog('Mark as transfer', 'Mark as Transfer',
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
    await screen.findAllByText('Grocery run');
    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await user.click(await screen.findByText('Mark as transfer'));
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
    const { modal } = await openDialog('Mark as transfer', 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-gone', count: 5, total: 6, reason: 'usual' } }));
    await screen.findByRole('option', { name: /ICICI Card/ });
    expect(within(modal).getByRole('combobox', { name: 'To account' })).toHaveValue('');
    expect(within(modal).queryByText(FROM_HISTORY)).not.toBeInTheDocument();
  });

  it('transfer: says when the card number in the description chose the account', async () => {
    const { modal } = await openDialog('Mark as transfer', 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-card', count: 1, total: 6, reason: 'evidence' } }));
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'To account' })).toHaveValue('acc-card'));
    expect(within(modal).getByText(/this account's number is in the transaction's description/i)).toBeInTheDocument();
    expect(within(modal).queryByText(FROM_HISTORY)).not.toBeInTheDocument();
  });

  it('transfer: says when the most recent payments chose the account', async () => {
    const { modal } = await openDialog('Mark as transfer', 'Mark as Transfer',
      transferHandlers({ transfer: { accountId: 'acc-card', count: 3, total: 7, reason: 'recent' } }));
    await waitFor(() => expect(within(modal).getByRole('combobox', { name: 'To account' })).toHaveValue('acc-card'));
    expect(within(modal).getByText(/the last 3 times you linked this merchant, you picked this/i)).toBeInTheDocument();
  });

  it('transfer: a merchant split between two accounts selects neither but names both, until the user picks', async () => {
    const { user, modal } = await openDialog('Mark as transfer', 'Mark as Transfer',
      transferHandlers({ alternatives: { transfer: ['acc-card', 'acc-1'], sip: [], policy: [] } }));
    const note = await within(modal).findByText(/this merchant usually goes to/i);
    expect(note).toHaveTextContent(/ICICI Card.* or .*HDFC Bank/);
    const select = within(modal).getByRole('combobox', { name: 'To account' });
    expect(select).toHaveValue('');
    await user.selectOptions(select, 'acc-1');
    expect(within(modal).queryByText(/this merchant usually goes to/i)).not.toBeInTheDocument();
  });

  it('transfer: names no alternatives when one of them is not offered', async () => {
    const { modal } = await openDialog('Mark as transfer', 'Mark as Transfer',
      transferHandlers({ alternatives: { transfer: ['acc-card', 'acc-gone'], sip: [], policy: [] } }));
    await screen.findByRole('option', { name: /ICICI Card/ });
    expect(within(modal).queryByText(/this merchant usually goes to/i)).not.toBeInTheDocument();
  });

  it('SIP: says when the amount matched the instalment', async () => {
    const { modal } = await openDialog('Mark as SIP', 'Mark as SIP', {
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
    const { modal } = await openDialog('Link policy', 'Link Policy', {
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
    const { modal } = await openDialog('Link policy', 'Link Policy', {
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
    const { modal } = await openDialog('Mark as SIP', 'Mark as SIP', {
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
    const { modal } = await openDialog('Link policy', 'Link Policy', {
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

    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByRole('heading', { name: 'Import Bank Statement' });
    const input = container.querySelector('input[type="file"][accept=".csv,.pdf"]') as HTMLInputElement;
    await user.upload(input, fileOfSize('huge.csv', 'text/csv', 15 * 1024 * 1024 + 1));

    expect(screen.getByRole('alert')).toHaveTextContent('File too large — the limit is 15 MB');
    expect(screen.getByRole('button', { name: /^import$/i })).toBeDisabled();
    expect(input.value).toBe(''); // cleared, so re-picking a fixed file fires onChange
  });

  it('import dialog: a valid file after an oversized one clears the error', async () => {
    const user = userEvent.setup();
    const { container } = renderPage(<TransactionsPage />, { route: '/transactions', handlers: txHandlers() });
    await screen.findAllByText('Grocery run');

    await user.click(screen.getByRole('button', { name: /^import$/i }));
    await screen.findByRole('heading', { name: 'Import Bank Statement' });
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

    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await user.click(await screen.findByText('Documents'));
    await screen.findByRole('heading', { name: 'Documents' });
    const input = container.querySelector('input[type="file"][accept^=".pdf"]') as HTMLInputElement;
    await user.upload(input, fileOfSize('scan.pdf', 'application/pdf', 10 * 1024 * 1024 + 1));

    expect(screen.getByRole('alert')).toHaveTextContent('File too large — the limit is 10 MB');
    expect(screen.getByRole('button', { name: /^upload$/i })).toBeDisabled();
    expect(input.value).toBe('');
  });
});

describe('category filter dropdown', () => {
  it('closes when a Radix menu trigger is clicked (pointerdown, not mousedown)', async () => {
    // Radix triggers preventDefault on pointerdown, which suppresses the compatibility
    // mousedown — a mousedown outside-click listener never fires and both stay open.
    const user = userEvent.setup();
    renderPage(<TransactionsPage />, {
      route: '/transactions',
      handlers: [...txHandlers(), http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES }))],
    });
    await screen.findAllByText('Grocery run');

    await user.click(screen.getByRole('button', { name: /filters/i }));
    await user.click(await screen.findByRole('button', { name: /all categories/i }));
    expect(await screen.findByText('Rent')).toBeInTheDocument();

    await user.click(screen.getAllByTitle('Transaction actions')[0]);
    await screen.findByRole('menu');
    // ByText, not ByRole: the open Radix menu aria-hides everything else, so a role
    // query would report the dropdown gone even while it is still rendered.
    expect(screen.queryByText('Rent')).toBeNull();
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
      ...txHandlers().slice(1),
    ];
  }

  it("shows this month's money in, out and a signed net, plus the uncategorized count", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T06:00:00Z'));
    try {
      renderPage(<TransactionsPage />, { route: '/transactions', handlers: statHandlers([]) });
      const tiles = await screen.findByLabelText('This month');
      await within(tiles).findByText('₹3,18,000');
      expect(within(tiles).getByRole('region', { name: 'Money in · Dec' })).toHaveTextContent('₹3,18,000');
      expect(within(tiles).getByRole('region', { name: 'Money out · Dec' })).toHaveTextContent('₹3,41,360');
      const net = within(tiles).getByRole('region', { name: 'Net' });
      expect(net).toHaveTextContent('−₹23,360');
      expect(within(net).getByText('−₹23,360')).toHaveClass('text-danger-ink');
      expect(await within(tiles).findByText('6')).toBeInTheDocument();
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
    await user.click(screen.getByRole('button', { name: /filters/i }));
    await user.click(await screen.findByRole('button', { name: /all categories/i }));
    await user.click(screen.getByRole('checkbox', { name: /rent/i }));
    await waitFor(() => expect(seen.at(-1)?.categoryId).toBeTruthy());

    await user.click(screen.getByRole('button', { name: 'Review them' }));
    await waitFor(() => expect(seen.at(-1)?.uncategorized).toBe('true'));
    expect(seen.at(-1)?.categoryId).toBeNull();
    const picker = screen.getByRole('button', { name: /any category/i });
    expect(picker).toBeDisabled();
    expect(picker).toHaveAccessibleDescription('Not used while showing transactions that need a category.');
    expect(screen.queryByRole('checkbox', { name: /rent/i })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show all transactions' }));
    await waitFor(() => expect(seen.at(-1)?.uncategorized).toBeNull());
    expect(seen.at(-1)?.categoryId).toBeTruthy();
    expect(screen.getByRole('button', { name: /1 selected/i })).toBeEnabled();
    // The dropdown that was open when the filter paused stays closed, rather than reappearing.
    expect(screen.queryByRole('checkbox', { name: /rent/i })).toBeNull();
  });

  it('"Review them" narrows the list to uncategorized rows, and toggles back', async () => {
    const user = userEvent.setup();
    const listRequests: string[] = [];
    renderPage(<TransactionsPage />, { route: '/transactions', handlers: statHandlers(listRequests) });
    const review = await screen.findByRole('button', { name: 'Review them' });
    expect(review).toHaveAttribute('aria-pressed', 'false');

    await user.click(review);
    await waitFor(() => expect(listRequests).toContain('true'));
    const showAll = screen.getByRole('button', { name: 'Show all transactions' });
    expect(showAll).toHaveAttribute('aria-pressed', 'true');

    await user.click(showAll);
    expect(await screen.findByRole('button', { name: 'Review them' })).toBeInTheDocument();
  });
});
