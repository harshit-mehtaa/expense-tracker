/**
 * Accounts & deposits › Accounts tab.
 *
 * Two behaviours worth knowing before reading the assertions:
 *  - The <h1> paints before the accounts load, so awaiting the heading would resolve
 *    mid-load. The loaded sentinel is the bank name from the fixture.
 *  - Balances start hidden (`₹ ••••••`) until the eye button is pressed. The money-format
 *    leg therefore has to unmask first.
 *
 * Each card's actions (edit, delete, reconcile, opening balance, statement, reveal number
 * or IFSC) live in its "Actions for <name>" menu.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import AccountsPage from '@/pages/accounts/Accounts';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { ACCOUNTS, MEMBER_USER } from '../support/fixtures';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';

failOnConsoleError();

/** The fixture's ₹1,25,000.00, as the reskin shows it: whole rupees. */
const MONEY_WHOLE = '₹1,25,000';

// The page totals deposits on this tab too, so it always asks for them.
const depositHandlers = (fds: unknown[] = [], rds: unknown[] = []) => [
  http.get(url('/investments/fd'), () => HttpResponse.json({ data: fds })),
  http.get(url('/investments/rd'), () => HttpResponse.json({ data: rds })),
];

const accountHandlers = (data: unknown = ACCOUNTS) => [
  http.get(url('/accounts'), () => HttpResponse.json({ data })),
  ...depositHandlers(),
];

type User = ReturnType<typeof userEvent.setup>;

async function openMenu(user: User, name: string) {
  await user.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  return screen.findByRole('menu');
}

async function menuItems(user: User, name: string) {
  const menu = await openMenu(user, name);
  return within(menu).getAllByRole('menuitem').map((item) => item.textContent?.trim());
}

async function edit(user: User, name: string) {
  const menu = await openMenu(user, name);
  await user.click(within(menu).getByRole('menuitem', { name: 'Edit account' }));
  return screen.findByRole('dialog', { name: 'Edit account' });
}

afterEach(() => { vi.useRealTimers(); });

describe('Accounts page — smoke', () => {
  it('shows loading, then renders account data (the loading->loaded transition)', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers() });

    expect(screen.getByText(/Loading accounts/i)).toBeInTheDocument();

    expect(await screen.findByText(/HDFC Bank/)).toBeInTheDocument();
    expect(screen.queryByText(/Loading accounts/i)).toBeNull();
  });

  it('renders the page heading and says how many accounts across how many people', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /^accounts & deposits$/i }),
    ).toBeInTheDocument();
    expect(await screen.findByText('1 account across 1 family member')).toBeInTheDocument();
  });

  it('gives the type tile a semantic token colour, which carries its own dark-mode value', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers() });
    const card = await screen.findByRole('article', { name: 'HDFC Bank' });
    expect(card.querySelector('[data-type-tile]')?.className).toMatch(/bg-info\/\[0\.12\] text-info-ink/);
    expect(card).toHaveTextContent('Savings');
  });

  it('masks balances by default and reveals Indian-formatted money on toggle', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers() });
    await screen.findByText(/HDFC Bank/);

    // Masked on first paint — this is the default, not a bug.
    expect(screen.getAllByText('₹ ••••••').length).toBeGreaterThan(0);
    expect(screen.queryByText(MONEY_WHOLE)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show balances' }));

    expect(screen.getAllByText(MONEY_WHOLE).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Hide balances' })).toBeInTheDocument();
  });

  it('drops its own balance eye while every amount is hidden, so the header has one eye', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers() });
    await screen.findByText(/HDFC Bank/);
    expect(screen.queryByRole('button', { name: /balances$/ })).not.toBeInTheDocument();
    expect(screen.queryByText(MONEY_WHOLE)).toBeNull();
  });

  it('renders the empty state when there are no accounts', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers([]) });
    expect(await screen.findByText(/No accounts added yet/i)).toBeInTheDocument();
  });

  // Changed in the reskin: an admin viewing the whole family used to get no create
  // button. The dialog now asks whose account it is, so the button is always there.
  it('an ADMIN viewing family-wide can add an account for another member', async () => {
    const user = userEvent.setup();
    let posted: { body: any; userId: string | null } | undefined;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      memberSwitch: true,
      handlers: [
        ...accountHandlers(),
        http.post(url('/accounts'), async ({ request }) => {
          posted = { body: await request.json(), userId: new URL(request.url).searchParams.get('userId') };
          return HttpResponse.json({ data: { id: 'acc-new' } });
        }),
      ],
    });
    await screen.findByText(/HDFC Bank/);
    expect(await screen.findByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Everyone/);
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add account' });
    await user.selectOptions(within(dialog).getByLabelText('Belongs to'), 'u-member');
    await user.click(within(dialog).getByRole('button', { name: 'Add savings account' }));
    await waitFor(() => expect(posted).toBeDefined());
    expect(posted!.userId).toBe('u-member');
    expect(posted!.body).toMatchObject({ bankName: 'HDFC Bank', accountType: 'SAVINGS' });
  });

  it('a MEMBER gets the create button, without a Belongs to choice', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, {
      route: '/accounts', handlers: accountHandlers(), user: MEMBER_USER,
    });
    await screen.findByText(/HDFC Bank/);
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add account' });
    expect(within(dialog).queryByLabelText('Belongs to')).toBeNull();
  });

  it('surfaces an error toast when the accounts request fails', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts',
      handlers: [
        http.get(url('/accounts'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
        ...depositHandlers(),
      ],
    });

    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });
});

// ─── The add dialog ──────────────────────────────────────────────────────────

describe('Accounts page — add account dialog', () => {
  it('picks a type with pressed chips, shows the card fields only for a credit card, and names the submit after the type', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', user: MEMBER_USER, handlers: accountHandlers() });
    await screen.findByText(/HDFC Bank/);
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add account' });
    const chips = within(dialog).getByRole('group', { name: 'Account type' });

    expect(within(chips).getByRole('button', { name: 'Savings' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).queryByLabelText(/credit limit/i)).toBeNull();
    expect(within(dialog).getByLabelText(/^IFSC/)).toBeInTheDocument();

    await user.click(within(chips).getByRole('button', { name: 'Credit card' }));
    expect(within(chips).getByRole('button', { name: 'Credit card' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(chips).getByRole('button', { name: 'Savings' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(dialog).getByLabelText(/credit limit/i)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Payment due')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/^IFSC/)).toBeNull();
    // The app keeps the whole number (masked to the last four), so the label says so.
    expect(within(dialog).getByLabelText(/^Card number/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Add credit card account' })).toBeInTheDocument();

    await user.click(within(chips).getByRole('button', { name: 'PPF' }));
    expect(within(dialog).getByRole('button', { name: 'Add PPF account' })).toBeInTheDocument();
  });

  it('never offers the cash wallet as a type', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', user: MEMBER_USER, handlers: accountHandlers() });
    await screen.findByText(/HDFC Bank/);
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    const chips = within(await screen.findByRole('dialog')).getByRole('group', { name: 'Account type' });
    const names = within(chips).getAllByRole('button').map((b) => b.textContent);
    expect(names).not.toContain('Cash');
  });

  it('creates a credit card with its limit and billing days, owed balance negative', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        ...accountHandlers(),
        http.post(url('/accounts'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { id: 'acc-new' } });
        }),
      ],
    });
    await screen.findByText(/HDFC Bank/);
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add account' });
    await user.click(within(dialog).getByRole('button', { name: 'Credit card' }));
    await user.selectOptions(within(dialog).getByLabelText(/^Bank or institution/), 'Axis Bank');
    await user.type(within(dialog).getByLabelText(/credit limit/i), '200000');
    await user.selectOptions(within(dialog).getByLabelText('Cycle starts'), '3');
    await user.selectOptions(within(dialog).getByLabelText('Statement day'), '2');
    await user.selectOptions(within(dialog).getByLabelText('Payment due'), '22');
    await user.type(within(dialog).getByLabelText(/^Amount owed/), '4500');
    await user.type(within(dialog).getByLabelText(/^Card number/), '4021');
    // The preview shows the card as the page will: what is owed, against its limit.
    const preview = within(dialog).getByRole('complementary', { name: 'Live preview' });
    expect(preview).toHaveTextContent('Amount owed₹4,5002% of a ₹2,00,000 limit');
    expect(preview).toHaveTextContent('Axis BankCredit card · ••4021Statement on the 2nd, pay by the 22nd');
    expect(preview).toHaveTextContent('What you owe on a card counts as a liability in net worth.');
    await user.click(within(dialog).getByLabelText(/This is a credit balance/));
    expect(preview).toHaveTextContent('Credit balance₹4,500');
    expect(preview).toHaveTextContent('A credit balance counts as an asset in net worth.');
    await user.click(within(dialog).getByLabelText(/This is a credit balance/));
    await user.click(within(dialog).getByRole('button', { name: 'Add credit card account' }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({
      bankName: 'Axis Bank', accountType: 'CREDIT_CARD', creditLimit: 200000,
      billingCycleStartDay: 3, billingCycleEndDay: 2, paymentDueDay: 22, currentBalance: -4500, accountNumber: '4021',
    });
    expect(body.ifscCode).toBeUndefined();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add account' })).toBeNull());
  });

  it('closes on Escape and on the close button', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', user: MEMBER_USER, handlers: accountHandlers() });
    await screen.findByText(/HDFC Bank/);
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    await screen.findByRole('dialog', { name: 'Add account' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Add account' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add account' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Add account' })).toBeNull();
  });
});

// ─── Tiles, filters and sections ─────────────────────────────────────────────

describe('Accounts page — tiles, filters and sections', () => {
  const MIXED = [
    ...ACCOUNTS,
    { id: 'acc-sal', bankName: 'SBI', accountType: 'SALARY', currentBalance: '25000', userId: 'u-member', isActive: true },
    {
      id: 'acc-cc', bankName: 'Axis Bank', accountType: 'CREDIT_CARD', accountNumberLast4: '4021', currentBalance: '-30000',
      creditLimit: '200000', billingCycleStartDay: 3, billingCycleEndDay: 2, paymentDueDay: 22, userId: 'u-admin', isActive: true,
    },
    { id: 'acc-ppf', bankName: 'SBI', accountType: 'PPF', currentBalance: '400000', userId: 'u-admin', isActive: true },
    { id: 'acc-epf', bankName: 'EPFO', accountType: 'EPF', currentBalance: '600000', userId: 'u-member', isActive: true },
  ];

  it('totals cash, card dues and EPF & PPF across every open account', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers(MIXED) });
    await screen.findByText(/HDFC Bank/);
    expect(screen.getByText('5 accounts across 2 family members')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show balances' }));
    const tile = (label: string) => screen.getByText(label).closest('[data-card]') as HTMLElement;
    expect(tile('Bank balances')).toHaveTextContent('₹1,50,000');
    expect(tile('Card dues')).toHaveTextContent('₹30,000');
    expect(tile('Card dues')).toHaveTextContent('1 card with a balance due');
    expect(tile('Credit available')).toHaveTextContent('₹1,70,00015% of limits used');
  });

  it('files cards under their sections, with the credit card limit, due date and cycle', async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T10:00:00+05:30'));
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers(MIXED) });
    await screen.findByText(/HDFC Bank/);
    const banks = screen.getByRole('region', { name: 'Bank accounts' });
    expect(within(banks).getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual(['HDFC Bank', 'SBI']);
    const card = within(screen.getByRole('region', { name: 'Credit cards' })).getByRole('article', { name: 'Axis Bank' });
    expect(card).toHaveTextContent('Credit card · ••4021');
    expect(card).toHaveTextContent('Limit ₹2,00,000');
    expect(card).toHaveTextContent('Pay by22/12/2026In 11 days');
    expect(card).toHaveTextContent('Cycle 3rd → 2nd');
    // How much of the limit is used would give a hidden balance away.
    expect(card).not.toHaveTextContent('%');
    await user.click(screen.getByRole('button', { name: 'Show balances' }));
    expect(card).toHaveTextContent('Due₹30,000');
    expect(card).toHaveTextContent('₹30,000 of ₹2,00,000 limit used15%');
    const savings = screen.getByRole('region', { name: 'Retirement and demat' });
    expect(within(savings).getByRole('article', { name: 'PPF' })).toHaveTextContent('Retirement · SBI');
  });

  it('narrows the cards by type, leaves the totals alone, and clears', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers(MIXED) });
    await screen.findByText(/HDFC Bank/);
    await user.selectOptions(screen.getByLabelText('Type'), 'CREDIT_CARD');
    expect(screen.queryByRole('region', { name: 'Bank accounts' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Credit cards' })).toBeInTheDocument();
    expect(screen.getByText('Bank balances')).toBeInTheDocument();
    // The balances toggle moves to the first section left showing.
    expect(within(screen.getByRole('region', { name: 'Credit cards' })).getByRole('button', { name: 'Show balances' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('region', { name: 'Bank accounts' })).toBeInTheDocument();
  });

  it('has no Status filter: the server never returns closed accounts', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers(MIXED) });
    await screen.findByText(/HDFC Bank/);
    expect(screen.queryByLabelText('Status')).toBeNull();
  });

  it('says so when nothing matches, and offers to clear the filters', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers(MIXED) });
    await screen.findByText(/HDFC Bank/);
    // MIXED holds no NRE account.
    await user.selectOptions(screen.getByLabelText('Type'), 'NRE');
    expect(screen.getByText('No accounts match these filters.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByRole('region', { name: 'Bank accounts' })).toBeInTheDocument();
  });

  it('lists deposits in their own section, with today’s value, and counts them in the deposits tile', async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T10:00:00+05:30'));
    renderPage(<AccountsPage />, {
      route: '/accounts',
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
        ...depositHandlers(
          [{ id: 'fd-1', bankName: 'HDFC Bank', principalAmount: '500000', maturityAmount: '575571', interestRate: '7.1', tenureMonths: 24,
            startDate: '2026-03-14', maturityDate: '2028-03-14', status: 'ACTIVE', interestPayoutType: 'MONTHLY', isTaxSaver: false, userId: 'u-admin' }],
          [{ id: 'rd-1', bankName: 'ICICI Bank', monthlyInstallment: '10000', maturityAmount: '257658', totalDeposited: '70000', interestRate: '6.8',
            tenureMonths: 24, startDate: '2026-06-06', maturityDate: '2028-06-06', status: 'ACTIVE', installmentsPaid: 7, userId: 'u-admin' }],
        ),
      ],
    });
    const section = await screen.findByRole('region', { name: 'Fixed and recurring deposits' });
    const row = (name: string) => within(section).getAllByRole('row').find((r) => r.textContent?.startsWith(name)) as HTMLElement;
    await waitFor(() => expect(row('HDFC Bank FD')).toBeDefined());
    expect(row('HDFC Bank FD')).toHaveTextContent('2 years, monthly payout');
    expect(row('HDFC Bank FD')).toHaveTextContent('7.10%14/03/2028');
    // Hidden balances hide what the deposits hold, and the ladder that would show it.
    expect(row('HDFC Bank FD')).toHaveTextContent('₹ ••••••');
    expect(screen.queryByRole('region', { name: 'When deposits mature' })).toBeNull();
    expect(row('ICICI Bank RD')).toHaveTextContent('a month, 7 paid');
    await user.click(screen.getByRole('button', { name: 'Show balances' }));
    expect(row('HDFC Bank FD')).toHaveTextContent('₹5,00,000');
    expect(row('HDFC Bank FD')).toHaveTextContent('₹5,75,571');
    expect(screen.getByRole('region', { name: 'When deposits mature' })).toBeInTheDocument();
    // A monthly-payout FD stays at its principal; an RD counts what has gone in.
    const tile = screen.getByText('Deposits, today’s value').closest('[data-card]') as HTMLElement;
    expect(tile).toHaveTextContent('₹5,70,000');
    expect(tile).toHaveTextContent('FDs ₹5,00,000 · RDs ₹70,000');
  });
});

// ─── Which side of zero a card balance sits on ───────────────────────────────

/**
 * A credit card's balance is negative when you owe. The form used to infer that from the
 * sign already stored: if a card held a positive number it was treated as a credit
 * balance and kept positive on every subsequent save. So a card recording what was
 * actually owed could never be corrected through the UI, and stayed on the asset side —
 * overstating net worth by twice the amount. One real card was wrong this way.
 */
describe('Accounts page — credit card balance sign', () => {
  const OWED_CARD = {
    id: 'card-1',
    bankName: 'HDFC Bank',
    accountType: 'CREDIT_CARD',
    accountNumberLast4: '7740',
    currentBalance: 6547,      // wrongly positive: this is what is owed
    isActive: true,
  };

  const handlers = (onPut: (body: any) => void) => [
    ...accountHandlers([OWED_CARD]),
    http.put(url('/accounts/card-1'), async ({ request }) => {
      onPut(await request.json());
      return HttpResponse.json({ data: OWED_CARD });
    }),
  ];

  it('lets a wrongly-signed card be corrected to what is owed', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, { route: '/accounts', user: MEMBER_USER, handlers: handlers((b) => { body = b; }) });

    const dialog = await edit(user, 'HDFC Bank');

    // Opening the form reflects what is stored: currently flagged as a credit balance.
    const creditToggle = within(dialog).getByLabelText(/credit balance, not an amount owed/i);
    expect(creditToggle).toBeChecked();

    // Say it is actually owed — previously impossible.
    await user.click(creditToggle);
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.currentBalance).toBe(-6547);
  });

  it('keeps a genuine credit balance positive when the user says so', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, { route: '/accounts', user: MEMBER_USER, handlers: handlers((b) => { body = b; }) });

    const dialog = await edit(user, 'HDFC Bank');
    expect(within(dialog).getByLabelText(/credit balance, not an amount owed/i)).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.currentBalance).toBe(6547);
  });
});

// ─── Cash account: system-managed, hidden from manual creation and deactivation ─

describe('Accounts page — cash account', () => {
  const CASH_ACCOUNT = {
    id: 'cash-1',
    bankName: 'Cash',
    accountType: 'CASH',
    currentBalance: 500,
    isActive: true,
    isCashAccount: true,
  };

  const BANK_ACCOUNT = {
    id: 'acc-bank-1', bankName: 'HDFC Bank', accountType: 'SAVINGS', accountNumber: '123456789012',
    accountNumberLast4: '9012', ifscCode: 'HDFC0001234', upiId: 'name@upi', currentBalance: 50000, isActive: true,
  };

  it('offers neither edit nor delete for the cash wallet, but still Reconcile balance', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers([CASH_ACCOUNT]),
    });
    const items = await menuItems(user, 'Cash');
    expect(items).toContain('Reconcile balance');
    expect(items).toContain('Set opening balance');
    expect(items).not.toContain('Edit account');
    expect(items).not.toContain('Delete account');
    expect(items).not.toContain('Set balance from statement');
  });

  it('offers edit and delete for a regular (non-cash) account', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers(ACCOUNTS),
    });
    const items = await menuItems(user, 'HDFC Bank');
    expect(items).toEqual(expect.arrayContaining(['Edit account', 'Delete account', 'Set balance from statement']));
  });

  it('deletes an account from its menu', async () => {
    const user = userEvent.setup();
    let deleted = false;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        ...accountHandlers(ACCOUNTS),
        http.delete(url('/accounts/acc-1'), () => { deleted = true; return HttpResponse.json({ data: null }); }),
      ],
    });
    const menu = await openMenu(user, 'HDFC Bank');
    await user.click(within(menu).getByRole('menuitem', { name: 'Delete account' }));
    await waitFor(() => expect(deleted).toBe(true));
  });

  it('says "Cash in hand" instead of UPI and IFSC — neither applies to a cash wallet', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers([CASH_ACCOUNT]),
    });
    const card = await screen.findByRole('article', { name: 'Cash' });
    expect(card).toHaveTextContent('Cash in hand');
    expect(card).not.toHaveTextContent('IFSC');
    expect(card).not.toHaveTextContent('UPI');
  });

  it('shows UPI and a masked IFSC for a bank account, and reveals the number and IFSC from the menu', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers([BANK_ACCOUNT]),
    });
    const card = await screen.findByRole('article', { name: 'HDFC Bank' });
    expect(card).toHaveTextContent('UPI name@upi · IFSC ••1234');
    expect(card).toHaveTextContent('Savings · ••9012');

    let menu = await openMenu(user, 'HDFC Bank');
    await user.click(within(menu).getByRole('menuitem', { name: 'Show account number' }));
    expect(card).toHaveTextContent('Savings · 123456789012');

    menu = await openMenu(user, 'HDFC Bank');
    await user.click(within(menu).getByRole('menuitem', { name: 'Show IFSC code' }));
    expect(card).toHaveTextContent('IFSC HDFC0001234');

    menu = await openMenu(user, 'HDFC Bank');
    expect(within(menu).getByRole('menuitem', { name: 'Hide account number' })).toBeInTheDocument();
  });

  it('reconciles a balance from the menu', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        ...accountHandlers([CASH_ACCOUNT]),
        http.post(url('/accounts/cash-1/reconcile'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: {} });
        }),
      ],
    });
    const menu = await openMenu(user, 'Cash');
    await user.click(within(menu).getByRole('menuitem', { name: 'Reconcile balance' }));
    const dialog = screen.getByRole('dialog', { name: 'Reconcile Balance' });
    const balance = within(dialog).getByLabelText(/actual balance/i);
    await user.clear(balance);
    await user.type(balance, '450');
    await user.click(within(dialog).getByRole('button', { name: /reconcile/i }));
    await waitFor(() => expect(body).toMatchObject({ actualBalance: 450 }));
  });
});

// ─── Clearing a field sends explicit null, gated by what the form actually renders ──

/**
 * Every field on this form is sent on every save (no partial diffing), so `null` is the
 * only way to signal "the user cleared this" — `undefined`/omitted means "not provided".
 * A field the current type doesn't render must stay `undefined` (untouched), never `null`
 * (which would destructively clear a column the user never saw). See cleanAccountPayload.
 */
describe('Accounts page — clearing a field sends null, not omission', () => {
  const BANK_ACCOUNT = {
    id: 'acc-bank-1',
    bankName: 'HDFC Bank',
    accountType: 'SAVINGS',
    accountNumber: '123456789012',
    ifscCode: 'HDFC0001234',
    upiId: 'name@upi',
    currentBalance: 50000,
    isActive: true,
  };

  const CREDIT_CARD = {
    id: 'acc-card-1',
    bankName: 'ICICI Bank',
    accountType: 'CREDIT_CARD',
    accountNumberLast4: '4444',
    currentBalance: -5000,
    creditLimit: 300000,
    billingCycleStartDay: 2,
    billingCycleEndDay: 1,
    paymentDueDay: 18,
    isActive: true,
  };

  const DEBIT_CARD = {
    id: 'acc-debit-1',
    bankName: 'SBI',
    accountType: 'DEBIT_CARD',
    accountNumberLast4: '9999',
    currentBalance: 0,
    isActive: true,
  };

  const setup = (account: { id: string }) => {
    const sent: { body?: any } = {};
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        ...accountHandlers([account]),
        http.put(url(`/accounts/${account.id}`), async ({ request }) => {
          sent.body = await request.json();
          return HttpResponse.json({ data: account });
        }),
      ],
    });
    return sent;
  };

  it('bank account: blanking IFSC/UPI sends null; card-only fields stay absent', async () => {
    const user = userEvent.setup();
    const sent = setup(BANK_ACCOUNT);
    const dialog = await edit(user, 'HDFC Bank');
    await user.clear(within(dialog).getByLabelText(/^IFSC/));
    await user.clear(within(dialog).getByLabelText(/^UPI ID/));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(sent.body).toBeDefined());
    expect(sent.body.ifscCode).toBeNull();
    expect(sent.body.upiId).toBeNull();
    expect(sent.body).not.toHaveProperty('creditLimit');
    expect(sent.body).not.toHaveProperty('billingCycleStartDay');
    expect(sent.body).not.toHaveProperty('billingCycleEndDay');
    expect(sent.body).not.toHaveProperty('paymentDueDay');
  });

  it('bank account: blanking the account number (shown for every type) sends null', async () => {
    const user = userEvent.setup();
    const sent = setup(BANK_ACCOUNT);
    const dialog = await edit(user, 'HDFC Bank');
    await user.clear(within(dialog).getByLabelText(/^Account number/));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(sent.body).toBeDefined());
    expect(sent.body.accountNumber).toBeNull();
  });

  it('credit card: unsetting previously-set billing cycle days sends null for each', async () => {
    const user = userEvent.setup();
    const sent = setup(CREDIT_CARD);
    const dialog = await edit(user, 'ICICI Bank');
    await user.selectOptions(within(dialog).getByLabelText('Cycle starts'), '');
    await user.selectOptions(within(dialog).getByLabelText('Statement day'), '');
    await user.selectOptions(within(dialog).getByLabelText('Payment due'), '');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(sent.body).toBeDefined());
    expect(sent.body.billingCycleStartDay).toBeNull();
    expect(sent.body.billingCycleEndDay).toBeNull();
    expect(sent.body.paymentDueDay).toBeNull();
  });

  it('credit card: blanking credit limit sends null; bank-only fields stay absent', async () => {
    const user = userEvent.setup();
    const sent = setup(CREDIT_CARD);
    const dialog = await edit(user, 'ICICI Bank');
    await user.clear(within(dialog).getByLabelText(/credit limit/i));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(sent.body).toBeDefined());
    expect(sent.body.creditLimit).toBeNull();
    expect(sent.body).not.toHaveProperty('ifscCode');
    expect(sent.body).not.toHaveProperty('upiId');
  });

  it('debit card: creditLimit is never rendered, so it stays absent (not nulled) on save', async () => {
    const user = userEvent.setup();
    const sent = setup(DEBIT_CARD);
    const dialog = await edit(user, 'SBI');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(sent.body).toBeDefined());
    expect(sent.body).not.toHaveProperty('creditLimit');
  });
});

describe('Accounts page — balance checks', () => {
  const ICICI = {
    id: 'acc-icici', bankName: 'ICICI Bank', accountType: 'SAVINGS', currentBalance: '-11981818.31',
    userId: 'u-admin', isActive: true, hasImportedRows: true, openingBalance: null, openingBalanceDate: null,
  };

  async function showBalances() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Show balances' }));
    return user;
  }

  it('flags an imported account with no opening balance, and fixes it from the statement figure', async () => {
    const bodies: unknown[] = [];
    renderPage(<AccountsPage />, {
      route: '/accounts',
      handlers: [
        ...accountHandlers([ICICI]),
        http.put(url('/accounts/acc-icici/balance-as-of'), async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json({ data: {
            currentBalance: '37177.13', derivedOpeningBalance: '12056172.57', derivedOpeningBalanceDate: '2026-03-31T18:30:00.000Z',
          } });
        }),
      ],
    });
    await screen.findByText('ICICI Bank');
    // Hidden balances hide the warning too, since it would reveal the sign.
    expect(screen.queryByRole('note', { name: 'Balance check' })).toBeNull();
    const user = await showBalances();
    const note = screen.getByRole('note', { name: 'Balance check' });
    expect(note).toHaveTextContent(/below zero and isn't tied to a statement/);
    await user.click(within(note).getByRole('button', { name: 'Set balance from statement' }));
    const dialog = screen.getByRole('dialog', { name: 'Set balance from statement' });
    expect(dialog).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Statement date'));
    await user.type(screen.getByLabelText('Statement date'), '2026-11-30');
    await user.type(screen.getByLabelText('Statement balance'), '37177.13');
    await user.click(screen.getByRole('button', { name: 'Set balance' }));
    expect(await screen.findByRole('status', { name: 'Statement balance' })).toHaveTextContent('Balance now ₹37,177.13');
    expect(bodies).toEqual([{ balance: 37177.13, asOf: '2026-11-30' }]);
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Set balance from statement' })).toBeNull();
  });

  it('also opens the statement dialog from the card menu', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers([ICICI]) });
    const menu = await openMenu(user, 'ICICI Bank');
    await user.click(within(menu).getByRole('menuitem', { name: 'Set balance from statement' }));
    expect(screen.getByRole('dialog', { name: 'Set balance from statement' })).toBeInTheDocument();
  });

  it('sends a negative account that already has an opening balance to the opening-balance dialog', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts',
      handlers: accountHandlers([{ ...ICICI, hasImportedRows: false, openingBalance: '100', openingBalanceDate: '2026-03-31T18:30:00.000Z' }]),
    });
    await screen.findByText('ICICI Bank');
    const user = await showBalances();
    expect(screen.getByRole('note', { name: 'Balance check' })).toHaveTextContent(/opening balance or its date is wrong/);
    await user.click(screen.getByRole('button', { name: 'Check opening balance' }));
    expect(screen.getByRole('heading', { name: 'Opening Balance' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Balance as of that date/)).toHaveValue(100);
  });

  it('says nothing for a healthy account, a card in debt, or the cash wallet', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts',
      handlers: accountHandlers([
        ...ACCOUNTS,
        { id: 'acc-cash', bankName: 'Cash', accountType: 'CASH', isCashAccount: true, currentBalance: '-500', userId: 'u-admin', isActive: true, hasImportedRows: true },
        { id: 'acc-cc', bankName: 'Axis Bank', accountType: 'CREDIT_CARD', currentBalance: '-40000', userId: 'u-admin', isActive: true },
      ]),
    });
    await screen.findByText(/HDFC Bank/);
    await showBalances();
    expect(screen.queryByRole('note', { name: 'Balance check' })).toBeNull();
  });

  it('flags an unanchored imported credit card under the card', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts',
      handlers: accountHandlers([
        { id: 'acc-cc', bankName: 'Axis Bank', accountType: 'CREDIT_CARD', currentBalance: '-40000', userId: 'u-admin', isActive: true, hasImportedRows: true },
      ]),
    });
    await screen.findAllByText('Axis Bank');
    await showBalances();
    expect(screen.getByRole('note', { name: 'Balance check' })).toHaveTextContent(/comes from imported transactions/);
  });
});
