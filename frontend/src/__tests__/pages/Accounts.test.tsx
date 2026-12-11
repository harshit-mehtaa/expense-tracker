/**
 * Accounts page — smoke.
 *
 * Two behaviours worth knowing before reading the assertions:
 *  - The <h1> is at :661 and the loading switch at :738, so awaiting the heading would
 *    resolve mid-load. The loaded sentinel is the bank name from the fixture.
 *  - `maskedBalances` defaults to TRUE (:204), so balances render as `₹ ••••••` until
 *    the "Show Balances" toggle is clicked. The money-format leg therefore has to
 *    unmask first — asserting ₹1,25,000.00 on first paint would fail for a real reason.
 *
 * Handler count: 1 page-specific (/accounts, already in base) + 5 base.
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import AccountsPage from '@/pages/accounts/Accounts';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { ACCOUNTS, MONEY_FORMATTED, MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

const accountHandlers = (data: unknown = ACCOUNTS) => [
  http.get(url('/accounts'), () => HttpResponse.json({ data })),
];

describe('Accounts page — smoke', () => {
  it('shows loading, then renders account data (the loading->loaded transition)', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers() });

    expect(screen.getByText(/Loading accounts/i)).toBeInTheDocument();

    expect(await screen.findByText(/HDFC Bank/)).toBeInTheDocument();
    expect(screen.queryByText(/Loading accounts/i)).toBeNull();
  });

  it('renders the page heading', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /^accounts & deposits$/i }),
    ).toBeInTheDocument();
  });

  it('gives the account-type chip a semantic token colour, which carries its own dark-mode value', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers() });
    const chip = await screen.findByText('Savings');
    expect(chip.className).toMatch(/bg-info\/\[0\.12\] text-info-ink/);
  });

  it('masks balances by default and reveals Indian-formatted money on toggle', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers() });
    await screen.findByText(/HDFC Bank/);

    // Masked on first paint — this is the default, not a bug.
    expect(screen.getAllByText('₹ ••••••').length).toBeGreaterThan(0);
    expect(screen.queryByText(MONEY_FORMATTED)).toBeNull();

    await user.click(screen.getByRole('button', { name: /show balances/i }));

    expect(screen.getAllByText(MONEY_FORMATTED).length).toBeGreaterThan(0);
  });

  it('renders the empty state when there are no accounts', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers([]) });
    expect(await screen.findByText(/No accounts added yet/i)).toBeInTheDocument();
  });

  it('an ADMIN viewing family-wide gets no create button', async () => {
    // Same gate as Budgets: create is hidden while !isViewingFamilyWide is false (:691).
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountHandlers(), memberSwitch: true });
    await screen.findByText(/HDFC Bank/);
    // Wait for the ADMIN state to exist before asserting a negative: the sidebar switch is a
    // button only once auth resolves as ADMIN (a member gets a plain label). Without it this
    // races the session restore and passes for the wrong reason.
    expect(await screen.findByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing\s*Everyone/);
    expect(screen.queryByRole('button', { name: /add bank account/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /add card/i })).toBeNull();
  });

  it('a MEMBER gets the create button', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts', handlers: accountHandlers(), user: MEMBER_USER,
    });
    await screen.findByText(/HDFC Bank/);
    expect(await screen.findByRole('button', { name: /add bank account/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add card/i })).toBeInTheDocument();
  });

  it('surfaces an error toast when the accounts request fails', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts',
      handlers: [
        http.get(url('/accounts'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
      ],
    });

    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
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

  const openCardEditor = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByText(/HDFC Bank/);
    const editButtons = await screen.findAllByRole('button', { name: /edit/i });
    await user.click(editButtons[0]);
  };

  it('lets a wrongly-signed card be corrected to what is owed', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: [OWED_CARD] })),
        http.put(url('/accounts/card-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: OWED_CARD });
        }),
      ],
    });

    await openCardEditor(user);

    // Opening the form reflects what is stored: currently flagged as a credit balance.
    const creditToggle = await screen.findByLabelText(/credit balance, not an amount owed/i);
    expect(creditToggle).toBeChecked();

    // Say it is actually owed — previously impossible.
    await user.click(creditToggle);
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.currentBalance).toBe(-6547);
  });

  it('keeps a genuine credit balance positive when the user says so', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: [OWED_CARD] })),
        http.put(url('/accounts/card-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: OWED_CARD });
        }),
      ],
    });

    await openCardEditor(user);
    expect(await screen.findByLabelText(/credit balance, not an amount owed/i)).toBeChecked();
    await user.click(screen.getByRole('button', { name: /save|update/i }));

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

  it('does not offer CASH as a selectable type in the Add Bank Account form', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers([CASH_ACCOUNT]),
    });
    await screen.findAllByText(/^Cash$/);

    await user.click(screen.getByRole('button', { name: /add bank account/i }));
    const typeSelect = await screen.findByLabelText(/account type/i);
    const optionValues = Array.from(typeSelect.querySelectorAll('option')).map((o) => (o as HTMLOptionElement).value);
    expect(optionValues).not.toContain('CASH');
  });

  it('hides the delete and edit actions for the cash account row', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers([CASH_ACCOUNT]),
    });
    await screen.findAllByText(/^Cash$/);
    expect(screen.queryByRole('button', { name: /delete account/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /edit account/i })).toBeNull();
  });

  it('still offers Reconcile balance for the cash account row', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers([CASH_ACCOUNT]),
    });
    await screen.findAllByText(/^Cash$/);
    expect(await screen.findByRole('button', { name: /reconcile balance/i })).toBeInTheDocument();
  });

  it('shows the delete and edit actions for a regular (non-cash) account row', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers(ACCOUNTS),
    });
    await screen.findByText(/HDFC Bank/);
    expect(await screen.findByRole('button', { name: /delete account/i })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /edit account/i })).toBeInTheDocument();
  });

  it('does not show the Account/IFSC/UPI grid — none of them apply to a cash wallet', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers([CASH_ACCOUNT]),
    });
    await screen.findAllByText(/^Cash$/);
    expect(screen.queryByText('IFSC')).toBeNull();
    expect(screen.queryByText('UPI')).toBeNull();
    expect(screen.queryByText('Account')).toBeNull();
  });

  it('still shows the Account/IFSC/UPI grid for a regular (non-cash) account row', async () => {
    renderPage(<AccountsPage />, {
      route: '/accounts', user: MEMBER_USER, handlers: accountHandlers(ACCOUNTS),
    });
    await screen.findByText(/HDFC Bank/);
    expect(await screen.findByText('IFSC')).toBeInTheDocument();
    expect(await screen.findByText('UPI')).toBeInTheDocument();
  });
});

// ─── Clearing a field sends explicit null, gated by what the form actually renders ──

/**
 * Every field on this form is sent on every save (no partial diffing), so `null` is the
 * only way to signal "the user cleared this" — `undefined`/omitted means "not provided".
 * A field the current mode doesn't render must stay `undefined` (untouched), never `null`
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

  const openEditor = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
    await screen.findAllByText(name);
    const editButtons = await screen.findAllByRole('button', { name: /edit/i });
    await user.click(editButtons[0]);
  };

  it('BANK mode: blanking IFSC/UPI sends null; card-only fields stay absent', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: [BANK_ACCOUNT] })),
        http.put(url('/accounts/acc-bank-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: BANK_ACCOUNT });
        }),
      ],
    });

    await openEditor(user, /HDFC Bank/);
    await user.clear(await screen.findByLabelText(/^IFSC Code/i));
    await user.clear(screen.getByLabelText(/^UPI ID/i));
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.ifscCode).toBeNull();
    expect(body.upiId).toBeNull();
    expect(body).not.toHaveProperty('creditLimit');
    expect(body).not.toHaveProperty('billingCycleStartDay');
    expect(body).not.toHaveProperty('billingCycleEndDay');
    expect(body).not.toHaveProperty('paymentDueDay');
  });

  it('BANK mode: blanking the account number (rendered in both modes) sends null', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: [BANK_ACCOUNT] })),
        http.put(url('/accounts/acc-bank-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: BANK_ACCOUNT });
        }),
      ],
    });

    await openEditor(user, /HDFC Bank/);
    await user.clear(await screen.findByLabelText(/^Account Number/i));
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.accountNumber).toBeNull();
  });

  it('CREDIT_CARD mode: blanking previously-set billing cycle days sends null for each', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: [CREDIT_CARD] })),
        http.put(url('/accounts/acc-card-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: CREDIT_CARD });
        }),
      ],
    });

    await openEditor(user, /ICICI Bank/);
    await user.clear(await screen.findByLabelText(/start day/i));
    await user.clear(screen.getByLabelText(/statement day/i));
    await user.clear(screen.getByLabelText(/due day/i));
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.billingCycleStartDay).toBeNull();
    expect(body.billingCycleEndDay).toBeNull();
    expect(body.paymentDueDay).toBeNull();
  });

  it('CREDIT_CARD mode: blanking credit limit sends null; bank-only fields stay absent', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: [CREDIT_CARD] })),
        http.put(url('/accounts/acc-card-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: CREDIT_CARD });
        }),
      ],
    });

    await openEditor(user, /ICICI Bank/);
    await user.clear(await screen.findByLabelText(/credit limit/i));
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.creditLimit).toBeNull();
    expect(body).not.toHaveProperty('ifscCode');
    expect(body).not.toHaveProperty('upiId');
  });

  it('DEBIT_CARD mode: creditLimit is never rendered, so it stays absent (not nulled) on save', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AccountsPage />, {
      route: '/accounts',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/accounts'), () => HttpResponse.json({ data: [DEBIT_CARD] })),
        http.put(url('/accounts/acc-debit-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: DEBIT_CARD });
        }),
      ],
    });

    await openEditor(user, /SBI/);
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).not.toHaveProperty('creditLimit');
  });
});

describe('Accounts page — balance checks', () => {
  const ICICI = {
    id: 'acc-icici', bankName: 'ICICI Bank', accountType: 'SAVINGS', currentBalance: '-11981818.31',
    userId: 'u-admin', isActive: true, hasImportedRows: true, openingBalance: null, openingBalanceDate: null,
  };

  async function showBalances() {
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /show balances/i }));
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
    await user.click(screen.getByRole('button', { name: 'Set balance from statement' }));
    const dialog = screen.getByRole('dialog', { name: 'Set balance from statement' });
    expect(dialog).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Statement date'));
    await user.type(screen.getByLabelText('Statement date'), '2026-11-30');
    await user.type(screen.getByLabelText('Statement balance'), '37177.13');
    await user.click(screen.getByRole('button', { name: 'Set balance' }));
    expect(await screen.findByRole('status', { name: 'Statement balance' })).toHaveTextContent('Balance now ₹37,177.13');
    expect(bodies).toEqual([{ balance: 37177.13, asOf: '2026-11-30' }]);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Set balance from statement' })).toBeNull();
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
