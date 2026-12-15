/**
 * Subscriptions page (the Subscriptions tab of Transactions).
 *
 * Includes POST/PUT handlers that capture the request body. The loans feature shipped a
 * pair of HTTP 500s precisely because no frontend test ever completed a submit — 100%
 * backend coverage and 694 green frontend tests could not see that the form sent `""`
 * for cleared fields. These tests exist so that cannot happen twice.
 *
 * The page's "Add subscription" button lives in the Transactions page header, which owns
 * the `creating` state. Most tests here mount the page through `Harness`, which holds
 * that state for real and supplies a button to open the add form. Anything about WHEN
 * the header offers that button is the parent's rule, so those tests render the real
 * TransactionsPage instead.
 *
 * Row actions (price change, cancel/resume, delete, cancellation link) live in the edit
 * dialog, opened by clicking the subscription's name.
 */
import { useState } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import SubscriptionsPage from '@/pages/subscriptions/Subscriptions';
import TransactionsPage from '@/pages/Transactions';
import { renderPage, failOnConsoleError, pickMember } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER, ADMIN_USER } from '../support/fixtures';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';

failOnConsoleError();

const NETFLIX = {
  id: 'sub-1',
  userId: 'u-member',
  name: 'Netflix',
  vendor: 'Netflix India',
  status: 'ACTIVE',
  cancellationUrl: 'https://netflix.com/cancelplan',
  startDate: '2025-01-01T00:00:00.000Z',
  trialEndDate: null as string | null,
  cancelledAt: null as string | null,
  cancelReason: null,
  notes: null as string | null,
  prices: [
    { id: 'p-2', amount: 649, effectiveFrom: '2026-07-01T00:00:00.000Z', note: null },
    { id: 'p-1', amount: 499, effectiveFrom: '2025-01-01T00:00:00.000Z', note: null },
  ],
  currentPrice: 649 as number | null,
  annualisedCost: 7788 as number | null,
  nextRenewalDate: '2026-09-01T00:00:00.000Z' as string | null,
  recurringRule: {
    id: 'rule-1', frequency: 'MONTHLY', nextRunDate: '2026-09-01T00:00:00.000Z', isActive: true,
    paymentMode: 'UPI',
    bankAccountId: 'acct-1',
    categoryId: 'cat-1',
    bankAccount: {
      id: 'acct-1', bankName: 'HDFC Bank', accountType: 'CREDIT_CARD', accountNumberLast4: '4821',
    },
    category: { id: 'cat-1', name: 'Streaming', icon: null, color: null },
  },
  usage: {
    chargeCount: 3, totalPaid: 1947, averageCharge: 649,
    firstChargeDate: '2026-05-01T00:00:00.000Z',
    lastChargeDate: '2026-08-01T00:00:00.000Z',
    priceMismatch: null as null | { date: string; charged: number; expected: number },
  },
};

const ACCOUNTS = [
  { id: 'acct-1', bankName: 'HDFC Bank', accountType: 'CREDIT_CARD', accountNumberLast4: '4821' },
  { id: 'acct-2', bankName: 'ICICI Bank', accountType: 'SAVINGS', accountNumberLast4: '9003' },
];

const CATEGORIES = [
  { id: 'cat-1', name: 'Streaming', type: 'EXPENSE', parentId: null, icon: null, color: null },
  { id: 'cat-2', name: 'Utilities', type: 'EXPENSE', parentId: null, icon: null, color: null },
  { id: 'cat-sal', name: 'Salary', type: 'INCOME', parentId: null, icon: null, color: null },
];

const handlers = (subscriptions: unknown[] = [NETFLIX]) => [
  http.get(url('/subscriptions'), () => HttpResponse.json({ data: subscriptions })),
  http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
  http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
];

/** What the Transactions page asks for besides the subscriptions themselves. */
const transactionsPageHandlers = () => [
  http.get(url('/transactions'), () =>
    HttpResponse.json({ data: [], pagination: { total: 0, hasMore: false, nextCursor: null } })),
  http.get(url('/budgets/vs-actuals'), () => HttpResponse.json({ data: [] })),
  http.get(url('/dashboard/cashflow'), () => HttpResponse.json({ data: [] })),
  http.get(url('/recurring'), () => HttpResponse.json({ data: [] })),
  http.get(url('/loans'), () => HttpResponse.json({ data: [] })),
];

/**
 * Stands in for the Transactions page header: owns `creating` (a real state setter, so
 * stable, as the page expects) and offers a button to open the add form. Whether the
 * real header shows that button is tested against TransactionsPage, not here.
 */
function Harness({ viewUserId }: { viewUserId: string | undefined }) {
  const [creating, setCreating] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setCreating(true)}>Open add form</button>
      <SubscriptionsPage viewUserId={viewUserId} creating={creating} onCreatingChange={setCreating} />
    </>
  );
}

type User = ReturnType<typeof userEvent.setup>;

async function openAddForm(user: User) {
  await user.click(screen.getByRole('button', { name: 'Open add form' }));
  await screen.findByRole('heading', { name: 'Add subscription' });
}

/** Click a subscription's name, which opens its edit dialog. */
async function openEdit(user: User, name = 'Netflix') {
  await user.click(await screen.findByRole('button', { name }));
  await screen.findByRole('heading', { name: 'Edit subscription' });
}

/** The card for a subscription, named by its title. */
const cardFor = (name: string) => screen.getByRole('article', { name });

/**
 * One part of that card: its price ("Price"), the line under the name ("Subscription"),
 * or a labelled row of its details by the row's label.
 */
function cellFor(name: string, part: 'Subscription' | 'Price' | 'Renews' | 'Trial ends' | 'Works out to' | 'Charged to' | 'Status') {
  const card = cardFor(name);
  if (part === 'Price') return card.querySelector('[data-price]') as HTMLElement;
  if (part === 'Subscription') return card.querySelector('button')!.parentElement as HTMLElement;
  const dt = within(card).getByText(part, { selector: 'dt' });
  return dt.nextElementSibling as HTMLElement;
}

/** A banner above the cards, found by the text in it. */
const banner = (text: RegExp) => screen.getAllByRole('note').find((n) => text.test(n.textContent ?? ''));

/** A summary tile, by its label. */
function tile(label: string) {
  const card = screen.getByText(label, { selector: 'p' }).closest('[data-card]');
  if (!card) throw new Error(`No tile labelled ${label}`);
  return card as HTMLElement;
}

describe('Subscriptions page — smoke', () => {
  it('shows loading, then the subscription', async () => {
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers() });

    expect(screen.getByText(/Loading subscriptions/i)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Netflix' })).toBeInTheDocument();
    expect(screen.queryByText(/Loading subscriptions/i)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Subscriptions' })).toBeInTheDocument();
  });

  it('shows a distinct empty state, not a loading state', async () => {
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers([]) });

    expect(await screen.findByText(/No subscriptions yet/i)).toBeInTheDocument();
  });

  it('surfaces price, monthly and yearly cost, and next charge', async () => {
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers() });
    await screen.findByRole('button', { name: 'Netflix' });

    expect(cellFor('Netflix', 'Price')).toHaveTextContent('₹649a month');
    // A monthly price is already the monthly cost: no "works out to" line.
    expect(within(cardFor('Netflix')).queryByText('Works out to')).not.toBeInTheDocument();
    expect(cellFor('Netflix', 'Renews')).toHaveTextContent('01/09/2026');
    // Annualised: 649 x 12 = 7,788 — the number that decides whether it is worth keeping.
    expect(tile('Per year')).toHaveTextContent('₹7,788');
    expect(tile('Per month')).toHaveTextContent('₹649');
    expect(tile('Per month')).toHaveTextContent('1 active');
  });

  it('masks the totals while amounts are hidden', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers() });
    await screen.findByRole('button', { name: 'Netflix' });
    expect(tile('Per month')).toHaveTextContent('₹••••');
    expect(tile('Per year')).not.toHaveTextContent('7,788');
  });

  it('renders card dates as dd/mm/yyyy, as the mock does', async () => {
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers() });
    await screen.findByRole('button', { name: 'Netflix' });

    expect(screen.getByText('01/09/2026')).toBeInTheDocument();
    expect(screen.queryByText('1 Sep')).not.toBeInTheDocument();
  });

  it('links to the cancellation page from the edit dialog', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', user: MEMBER_USER, handlers: handlers() });
    await screen.findByRole('button', { name: 'Netflix' });
    // Not in the list any more.
    expect(screen.queryByRole('link', { name: /how to cancel/i })).not.toBeInTheDocument();

    await openEdit(user);
    const link = screen.getByRole('link', { name: /how to cancel/i });
    expect(link).toHaveAttribute('href', 'https://netflix.com/cancelplan');
    // Opening a third-party page from an app must not hand it window.opener.
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('shows the trial end date instead of a renewal while trialing', async () => {
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      handlers: handlers([{
        ...NETFLIX,
        status: 'TRIALING',
        trialEndDate: '2030-09-15T00:00:00.000Z',
      }]),
    });
    await screen.findByRole('button', { name: 'Netflix' });

    expect(cellFor('Netflix', 'Trial ends')).toHaveTextContent('15/09/2030');
    expect(within(cardFor('Netflix')).queryByText('Renews')).not.toBeInTheDocument();
    expect(cellFor('Netflix', 'Status')).toHaveTextContent(/Trial ends in \d+ days/);
  });

  it('warns when a real charge exceeds the recorded price, and the warning opens the price dialog', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: handlers([{
        ...NETFLIX,
        usage: {
          ...NETFLIX.usage,
          priceMismatch: { date: '2026-08-01T00:00:00.000Z', charged: 799, expected: 649 },
        },
      }]),
    });
    await screen.findByRole('button', { name: 'Netflix' });

    // The accessible name inserts a space after each amount's <span>; the visible text
    // does not, so check both.
    const warning = within(cardFor('Netflix'))
      .getByRole('button', { name: /charged ₹799(\.00)?\s*, not ₹649(\.00)?\s*· record the new price/i });
    expect(warning).toHaveTextContent(/^Charged ₹799(\.00)?, not ₹649(\.00)? · record the new price$/);
    await user.click(warning);

    expect(await screen.findByRole('heading', { name: 'Price change — Netflix' })).toBeInTheDocument();
    // Pre-filled with the price on record, ready to be overwritten with what was charged.
    expect(screen.getByLabelText(/New amount/i)).toHaveValue(649);
    // Straight to the price dialog, not through the edit form.
    expect(screen.queryByRole('heading', { name: 'Edit subscription' })).not.toBeInTheDocument();
  });

  it('offers Resume rather than Cancel once cancelled', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: handlers([{ ...NETFLIX, status: 'CANCELLED' }]),
    });
    await openEdit(user);

    expect(screen.getByRole('button', { name: /^resume$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cancel subscription/i })).not.toBeInTheDocument();
  });

  it('offers Cancel subscription, not Resume, while active', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', user: MEMBER_USER, handlers: handlers() });
    await openEdit(user);

    expect(screen.getByRole('button', { name: /cancel subscription/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^resume$/i })).not.toBeInTheDocument();
  });
});

describe('Subscriptions page — submitted payload', () => {
  it('sends null, not an empty string, for cleared optional fields', async () => {
    // The exact shape that produced an Invalid Date and a dangling FK in loans.
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        ...handlers([]),
        http.post(url('/subscriptions'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: NETFLIX }, { status: 201 });
        }),
      ],
    });

    await screen.findByText(/No subscriptions yet/i);
    await openAddForm(user);

    await user.type(screen.getByLabelText(/^Service/), 'Spotify');
    await user.type(screen.getByLabelText(/^Price/), '119');
    await user.click(screen.getByRole('button', { name: 'Add subscription' }));

    await waitFor(() => expect(body).not.toBeNull());

    expect(body.name).toBe('Spotify');
    expect(body.amount).toBe(119);
    expect(body.trialEndDate).toBeNull();
    expect(body.bankAccountId).toBeNull();
    expect(body.categoryId).toBeNull();
    expect(body.paymentMode).toBeNull();
    // Success closes the form (and hands `creating` back to the header).
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Add subscription' })).not.toBeInTheDocument());
  });

  it('records a price change against the dedicated endpoint, not the update route', async () => {
    // Price must append to history. Sending it through PUT would overwrite silently and
    // past charges would be repriced.
    const user = userEvent.setup();
    let priceBody: any = null;
    let putCalled = false;

    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        ...handlers(),
        http.post(url('/subscriptions/sub-1/price'), async ({ request }) => {
          priceBody = await request.json();
          return HttpResponse.json({ data: NETFLIX });
        }),
        http.put(url('/subscriptions/sub-1'), () => {
          putCalled = true;
          return HttpResponse.json({ data: NETFLIX });
        }),
      ],
    });

    await openEdit(user);
    await user.click(screen.getByRole('button', { name: /price change/i }));
    await screen.findByRole('heading', { name: /price change/i });

    const amount = screen.getByLabelText(/New amount/i);
    await user.clear(amount);
    await user.type(amount, '799');
    await user.click(screen.getByRole('button', { name: /^record$/i }));

    await waitFor(() => expect(priceBody).not.toBeNull());

    expect(priceBody.amount).toBe(799);
    expect(priceBody.effectiveFrom).toBeTruthy();
    expect(putCalled).toBe(false);
  });

  it('edit pre-fills the current price without rewriting history on save', async () => {
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        ...handlers(),
        http.put(url('/subscriptions/sub-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: NETFLIX });
        }),
      ],
    });

    await openEdit(user);

    expect(screen.getByLabelText(/^Amount/i)).toHaveValue(649);

    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(body).not.toBeNull());

    // trialEndDate was empty on this record and must not go out as ''.
    expect(body.trialEndDate).toBeNull();
  });

  it('cancels through the cancel endpoint, then closes the dialog', async () => {
    const user = userEvent.setup();
    let cancelled = false;

    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        ...handlers(),
        http.post(url('/subscriptions/sub-1/cancel'), () => {
          cancelled = true;
          return HttpResponse.json({ data: { ...NETFLIX, status: 'CANCELLED' } });
        }),
      ],
    });

    await openEdit(user);
    await user.click(screen.getByRole('button', { name: /cancel subscription/i }));

    await waitFor(() => expect(cancelled).toBe(true));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit subscription' })).not.toBeInTheDocument());
  });

  it('a cancellation also refreshes the dashboard caches, so its renewal leaves Reminders', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        ...handlers(),
        http.post(url('/subscriptions/sub-1/cancel'), () => HttpResponse.json({ data: { ...NETFLIX, status: 'CANCELLED' } })),
      ],
    });
    const spy = vi.spyOn(queryClient, 'invalidateQueries');

    await openEdit(user);
    await user.click(screen.getByRole('button', { name: /cancel subscription/i }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['dashboard'] }));
  });
});

describe('Subscriptions page — destructive and misleading actions', () => {
  it('requires confirmation before deleting', async () => {
    // Deleting removes the subscription and its price history from view. The Recurring
    // tab uses two steps for a lighter action; this must not be weaker.
    const user = userEvent.setup();
    let deleted = false;

    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        http.delete(url('/subscriptions/sub-1'), () => { deleted = true; return new HttpResponse(null, { status: 204 }); }),
        ...handlers(),
      ],
    });

    await openEdit(user);
    await user.click(screen.getByRole('button', { name: /delete subscription/i }));

    expect(deleted).toBe(false);
    expect(screen.getByRole('button', { name: /confirm delete/i })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /confirm delete/i }));
    await waitFor(() => expect(deleted).toBe(true));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit subscription' })).not.toBeInTheDocument());
  });

  it('"Keep" backs out of a delete without deleting', async () => {
    const user = userEvent.setup();
    let deleted = false;

    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        http.delete(url('/subscriptions/sub-1'), () => { deleted = true; return new HttpResponse(null, { status: 204 }); }),
        ...handlers(),
      ],
    });

    await openEdit(user);
    await user.click(screen.getByRole('button', { name: /delete subscription/i }));
    await user.click(screen.getByRole('button', { name: /^keep$/i }));

    expect(screen.queryByRole('button', { name: /confirm delete/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /delete subscription/i })).toBeInTheDocument();
    expect(deleted).toBe(false);
  });

  it('does not let the edit form pretend the amount is editable', async () => {
    // It renders Amount, but updateSchema has no `amount` — Zod strips it, so the user
    // typed a new price, saw a success, and nothing changed. Start date is NOT the same
    // case — it is metadata, now genuinely editable; see "editing the start date" below.
    const user = userEvent.setup();

    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers(),
    });

    await openEdit(user);

    expect(screen.getByLabelText(/^Amount/i)).toBeDisabled();
  });

  it('resumes from tomorrow, so it does not bill the instant you click', async () => {
    // Today's date satisfies `nextRunDate <= now`, so the next hourly scheduler tick
    // would charge immediately.
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/subscriptions/sub-1/resume'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: NETFLIX });
        }),
        ...handlers([{ ...NETFLIX, status: 'CANCELLED' }]),
      ],
    });

    await openEdit(user);
    await user.click(screen.getByRole('button', { name: /^resume$/i }));
    await waitFor(() => expect(body).not.toBeNull());

    const todayLocal = new Date();
    expect(new Date(body.nextRunDate).getTime()).toBeGreaterThan(todayLocal.getTime() - 86400000);
    expect(body.nextRunDate).not.toBe(
      `${todayLocal.getFullYear()}-${String(todayLocal.getMonth() + 1).padStart(2, '0')}-${String(todayLocal.getDate()).padStart(2, '0')}`,
    );
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit subscription' })).not.toBeInTheDocument());
  });

  it('surfaces a backend error instead of failing silently', async () => {
    // The service writes user-facing 409s that nothing was showing.
    const user = userEvent.setup();

    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/subscriptions/sub-1/cancel'), () =>
          HttpResponse.json(
            { success: false, message: 'This subscription is already cancelled' },
            { status: 409 },
          )),
        ...handlers(),
      ],
    });

    await openEdit(user);
    await user.click(screen.getByRole('button', { name: /cancel subscription/i }));

    // Rendered in the toast and mirrored into the aria-live region, so more than one
    // node matches — what matters is that the backend's own wording reaches the user.
    await waitFor(() => expect(screen.getAllByText(/already cancelled/i).length).toBeGreaterThan(0));
    // A failure leaves the dialog open, so the user can try something else.
    expect(screen.getByRole('heading', { name: 'Edit subscription' })).toBeInTheDocument();
  });
});

// ─── Adding one as an ADMIN ──────────────────────────────────────────────────

/**
 * A subscription needs exactly one owner, so the family-wide view cannot create one —
 * and family-wide is an admin's DEFAULT view. The page had the read-only guard copied
 * from Loans but not the member selector that makes it escapable, so an admin saw no Add
 * button and had no way to get one. Every test here rendered as a MEMBER, which is how
 * that shipped.
 *
 * The Add button now sits in the Transactions page header, so these render that page.
 */
describe('Subscriptions page — as an ADMIN', () => {
  const renderTab = (user: typeof ADMIN_USER, memberSwitch = false) => renderPage(<TransactionsPage />, {
    route: '/transactions?tab=subscriptions',
    user,
    memberSwitch,
    handlers: [...handlers(), ...transactionsPageHandlers()],
  });

  it('explains why there is no Add button while viewing the whole family', async () => {
    // Silently omitting the button left the page with no way to act and no reason given.
    renderTab(ADMIN_USER);

    await screen.findByRole('button', { name: 'Netflix' });
    expect(screen.getByText(/choose a member in the sidebar/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add subscription/i })).not.toBeInTheDocument();
  });

  it('shows the Add button when scoped to one member', async () => {
    const user = userEvent.setup();
    renderTab(ADMIN_USER, true);
    await screen.findByRole('button', { name: 'Netflix' });

    await pickMember(user, 'Ravi');

    expect(await screen.findByRole('button', { name: /add subscription/i })).toBeInTheDocument();
    expect(screen.queryByText(/choose a member in the sidebar/i)).not.toBeInTheDocument();
  });

  it('a MEMBER gets the Add button immediately', async () => {
    renderTab(MEMBER_USER);

    await screen.findByRole('button', { name: 'Netflix' });
    expect(await screen.findByRole('button', { name: /add subscription/i })).toBeInTheDocument();
    expect(screen.queryByText(/choose a member in the sidebar/i)).not.toBeInTheDocument();
  });

  it('has no member selector of its own (the parent page owns it)', async () => {
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: ADMIN_USER, handlers: handlers(),
    });
    await screen.findByRole('button', { name: 'Netflix' });
    expect(screen.queryByRole('radiogroup', { name: 'View' })).not.toBeInTheDocument();
  });
});

// ─── How it is paid ──────────────────────────────────────────────────────────

/**
 * The form collected a name, amount and schedule but never how the charge is paid, even
 * though the owned rule has carried paymentMode, bankAccountId and categoryId all along.
 * A subscription therefore generated an uncategorised transaction attached to no account
 * — invisible to every budget.
 */
describe('Subscriptions page — payment method', () => {
  const openForm = async (user: User) => {
    await screen.findByRole('button', { name: 'Netflix' });
    await openAddForm(user);
  };

  it('offers a payment type, including netbanking', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers(),
    });
    await openForm(user);

    const select = screen.getByLabelText(/payment type/i);
    expect(select).toBeInTheDocument();
    // The enum had no netbanking value at all until this change.
    expect(within(select).getByRole('option', { name: 'Netbanking' })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'UPI' })).toBeInTheDocument();
  });

  it('offers the accounts to pay from, named as they are elsewhere', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers(),
    });
    await openForm(user);

    const select = await screen.findByLabelText(/paid from/i);
    expect(
      within(select).getByRole('option', { name: 'HDFC Bank ····4821 (Credit Card)' }),
    ).toBeInTheDocument();
  });

  it('sends the payment method when creating', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        ...handlers(),
        http.post(url('/subscriptions'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: NETFLIX }, { status: 201 });
        }),
      ],
    });
    await openForm(user);

    await user.type(screen.getByLabelText(/^Service/), 'Spotify');
    await user.type(screen.getByLabelText(/^Price/), '199');
    await user.selectOptions(screen.getByLabelText(/payment type/i), 'NETBANKING');
    await user.selectOptions(await screen.findByLabelText(/paid from/i), 'acct-1');
    await user.selectOptions(await screen.findByLabelText(/^category$/i), 'cat-1');
    await user.click(screen.getByRole('button', { name: 'Add subscription' }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({
      paymentMode: 'NETBANKING', bankAccountId: 'acct-1', categoryId: 'cat-1',
    });
  });

  it('shows how an existing subscription is paid', async () => {
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers(),
    });

    await screen.findByRole('button', { name: 'Netflix' });
    expect(cellFor('Netflix', 'Charged to')).toHaveTextContent('HDFC Bank ··4821 · UPI');
  });

  it('names the category under a subscription that has no vendor or notes', async () => {
    // The category used to be part of the "paid by" line; it now stands in for the
    // vendor line when there is nothing else to say about the subscription.
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers([{ ...NETFLIX, vendor: null }]),
    });

    await screen.findByRole('button', { name: 'Netflix' });
    expect(cellFor('Netflix', 'Subscription')).toHaveTextContent('Streaming');
  });

  it('says so plainly when the payment method is not set', async () => {
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: handlers([{
        ...NETFLIX,
        recurringRule: {
          id: 'rule-1', frequency: 'MONTHLY',
          nextRunDate: '2026-09-01T00:00:00.000Z', isActive: true,
        },
      }]),
    });

    await screen.findByRole('button', { name: 'Netflix' });
    expect(cellFor('Netflix', 'Charged to')).toHaveTextContent('Not set');
  });

  it('prefills the payment method when editing, rather than silently clearing it', async () => {
    // The three fields live on the rule, not the subscription. Reading them from the
    // wrong place would blank the card on every unrelated edit.
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers(),
    });

    await openEdit(user);

    expect(await screen.findByLabelText(/payment type/i)).toHaveValue('UPI');
    expect(await screen.findByLabelText(/paid from/i)).toHaveValue('acct-1');
    expect(await screen.findByLabelText(/^category$/i)).toHaveValue('cat-1');
  });

  it('only offers expense categories — a subscription only ever generates expenses', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers(),
    });
    await openEdit(user);

    const select = await screen.findByLabelText(/^category$/i);
    await within(select).findByRole('option', { name: 'Utilities' });
    expect(within(select).queryByRole('option', { name: 'Salary' })).toBeNull();
  });

  it('still shows (and keeps) a current category that the filter would hide', async () => {
    // Otherwise the select would read "Not set" while the form silently resubmits the id.
    const user = userEvent.setup();
    const legacy = {
      ...NETFLIX,
      recurringRule: {
        ...NETFLIX.recurringRule,
        categoryId: 'cat-sal',
        category: { id: 'cat-sal', name: 'Salary', icon: null, color: null },
      },
    };
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers([legacy]),
    });
    await openEdit(user);

    const select = await screen.findByLabelText(/^category$/i);
    expect(select).toHaveValue('cat-sal');
    expect(within(select).getByRole('option', { name: 'Salary' })).toBeInTheDocument();
  });
});

// ─── Editing the start date ──────────────────────────────────────────────────

/**
 * The date input was hard-disabled during edit, grouped with amount under "fixed here on
 * purpose" — but the reason (protecting price history) only actually applies to amount.
 * startDate is metadata; the backend now moves the opening price row's date along with
 * it, so unlocking the field here does not weaken that guarantee.
 */
describe('Subscriptions page — editing the start date', () => {
  it('is editable when editing an existing subscription', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers(),
    });

    await openEdit(user);

    const startDate = await screen.findByLabelText(/start date/i);
    expect(startDate).not.toBeDisabled();
    expect(startDate).not.toHaveAttribute('readonly');
  });

  it('amount stays locked, unlike start date', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions', user: MEMBER_USER, handlers: handlers(),
    });

    await openEdit(user);

    expect(await screen.findByLabelText(/^amount/i)).toBeDisabled();
    // The old copy said BOTH were fixed — now only amount should read that way.
    expect(screen.getByText(/amount is fixed here on purpose/i)).toBeInTheDocument();
    expect(screen.queryByText(/amount and start date are fixed/i)).not.toBeInTheDocument();
  });

  it('sends the edited start date on save', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        ...handlers(),
        http.put(url('/subscriptions/sub-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: NETFLIX });
        }),
      ],
    });

    await openEdit(user);

    const startDate = await screen.findByLabelText(/start date/i);
    await user.clear(startDate);
    await user.type(startDate, '2024-06-01');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.startDate).toBe('2024-06-01');
  });

  it('surfaces the backend\'s "before the next price change" rejection as a toast', async () => {
    const user = userEvent.setup();
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      user: MEMBER_USER,
      handlers: [
        ...handlers(),
        http.put(url('/subscriptions/sub-1'), () => HttpResponse.json(
          { message: 'Start date must be before the next recorded price change on 2026-07-01' },
          { status: 400 },
        )),
      ],
    });

    await openEdit(user);
    const startDate = await screen.findByLabelText(/start date/i);
    await user.clear(startDate);
    await user.type(startDate, '2026-08-01');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/before the next recorded price change/i).length).toBeGreaterThan(0);
    });
  });
});

describe('Subscriptions page — keeps the Recurring tab in sync', () => {
  it('a change to a subscription also refreshes recurring rules (a subscription owns its rule)', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<Harness viewUserId={undefined} />, {
      route: '/transactions?tab=subscriptions', user: MEMBER_USER,
      handlers: [...handlers(), http.delete(url('/subscriptions/sub-1'), () => new HttpResponse(null, { status: 204 }))],
    });
    await openEdit(user);
    const spy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('button', { name: /delete subscription/i }));
    await user.click(await screen.findByRole('button', { name: /confirm delete/i }));

    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['recurring-rules'] }));
    expect(spy).toHaveBeenCalledWith({ queryKey: ['subscriptions'] });
  });
});

// ─── Summary tiles, footer and status ────────────────────────────────────────

/**
 * "Today" is pinned (only Date is faked, so timers, MSW and user-event run normally) so
 * that trial countdowns and "cancelled this financial year" have fixed answers.
 * 15 Jun 2026 sits in FY 2026-27, which began 1 Apr 2026.
 */
describe('Subscriptions page — summary tiles, footer and status', () => {
  const TODAY = new Date('2026-06-15T12:00:00+05:30');
  const pinToday = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TODAY);
  };
  afterEach(() => { vi.useRealTimers(); });

  const rule = (frequency: string) => ({ ...NETFLIX.recurringRule, frequency });
  const single = (amount: number) => [{ id: `p-${amount}`, amount, effectiveFrom: '2026-01-01T00:00:00.000Z', note: null }];

  // Two paying (₹7,788 + ₹1,499 a year), two on trial, one cancelled this FY and one
  // cancelled in the last FY (which must not count).
  const SPOTIFY_YEARLY = {
    ...NETFLIX, id: 'sub-2', name: 'Spotify', vendor: null, cancellationUrl: null,
    prices: single(1499), currentPrice: 1499, annualisedCost: 1499,
    nextRenewalDate: '2030-01-04T00:00:00.000Z', recurringRule: rule('YEARLY'),
  };
  const HOTSTAR_TRIAL = {
    ...NETFLIX, id: 'sub-3', name: 'Hotstar', vendor: null, status: 'TRIALING',
    trialEndDate: '2026-06-25T00:00:00.000Z', prices: single(199), currentPrice: 199, annualisedCost: 2388,
  };
  const ICLOUD_TRIAL = {
    ...NETFLIX, id: 'sub-4', name: 'iCloud', vendor: null, status: 'TRIALING',
    trialEndDate: '2026-07-10T00:00:00.000Z', prices: single(99), currentPrice: 99, annualisedCost: 1188,
  };
  const PRIME_CANCELLED = {
    ...NETFLIX, id: 'sub-5', name: 'Prime', vendor: null, status: 'CANCELLED',
    cancelledAt: '2026-05-10T06:00:00.000Z', prices: single(300), currentPrice: 300,
    annualisedCost: null, nextRenewalDate: null,
  };
  const ZEE_CANCELLED_LAST_FY = {
    ...PRIME_CANCELLED, id: 'sub-6', name: 'Zee5', cancelledAt: '2026-02-01T06:00:00.000Z',
    prices: single(1000), currentPrice: 1000,
  };
  const ALL = [NETFLIX, SPOTIFY_YEARLY, HOTSTAR_TRIAL, ICLOUD_TRIAL, PRIME_CANCELLED, ZEE_CANCELLED_LAST_FY];

  it('totals only what is being paid for, and names the soonest trial and this year\'s cancellation', async () => {
    pinToday();
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers(ALL) });
    await screen.findByRole('button', { name: 'Netflix' });

    // Paying only: (7,788 + 1,499) / 12 = 773.9 → ₹774. Trials and cancellations excluded.
    expect(tile('Per month')).toHaveTextContent('₹774');
    expect(tile('Per month')).toHaveTextContent('2 active');
    expect(tile('Per year')).toHaveTextContent('₹9,287');
    expect(tile('Per year')).toHaveTextContent('If nothing changes');
    expect(tile('Active subscriptions')).toHaveTextContent('2');
    expect(tile('Active subscriptions')).toHaveTextContent('+ 2 on a free trial');
    // One banner per trial, the soonest first: Hotstar's ends before iCloud's.
    const trials = screen.getAllByRole('note').filter((n) => /free trial ends/.test(n.textContent ?? ''));
    expect(trials.map((n) => n.textContent)).toEqual([
      expect.stringContaining('Hotstar’s free trial ends 25/06/2026'),
      expect.stringContaining('iCloud’s free trial ends 10/07/2026'),
    ]);
    expect(within(trials[1]).getByRole('button', { name: 'Review iCloud' })).toBeInTheDocument();
    // Prime (₹300 a month → ₹3,600 a year) was cancelled this FY; Zee5 last FY.
    const cancelled = banner(/Cancelled this year/)!;
    expect(cancelled).toHaveTextContent('₹3,600');
    expect(cancelled).toHaveTextContent('Prime');
    expect(cancelled).not.toHaveTextContent('Zee5');
  });

  it('works out a cancelled subscription\'s saving from its newest price, whatever order the prices come in', async () => {
    pinToday();
    // The API sends prices newest first; the old ₹300 must not be taken as the last price.
    const raised = {
      ...PRIME_CANCELLED, currentPrice: null,
      prices: [
        { id: 'p-new', amount: 500, effectiveFrom: '2026-04-01T00:00:00.000Z', note: null },
        { id: 'p-old', amount: 300, effectiveFrom: '2025-01-01T00:00:00.000Z', note: null },
      ],
    };
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers([raised]) });
    await screen.findByRole('button', { name: 'Prime' });
    expect(banner(/Cancelled this year/)).toHaveTextContent('saving ₹6,000 a year');
  });

  it('counts several cancellations this year instead of naming one', async () => {
    pinToday();
    const second = { ...PRIME_CANCELLED, id: 'sub-7', name: 'SonyLIV', cancelledAt: '2026-04-02T06:00:00.000Z', prices: single(100), currentPrice: 100 };
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers([PRIME_CANCELLED, second]) });
    await screen.findByRole('button', { name: 'Prime' });

    expect(banner(/Cancelled this year/)).toHaveTextContent('Prime, SonyLIV');
    expect(banner(/Cancelled this year/)).toHaveTextContent('saving ₹4,800 a year');
  });

  it('says plainly when there are no trials and nothing cancelled', async () => {
    pinToday();
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers() });
    await screen.findByRole('button', { name: 'Netflix' });

    expect(tile('Active subscriptions')).toHaveTextContent('No trials running');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('footer counts active and trial subscriptions, and its monthly total includes trials', async () => {
    pinToday();
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers(ALL) });
    await screen.findByRole('button', { name: 'Netflix' });

    const footer = screen.getByTestId('subscriptions-total');
    // ₹774 paying + (2,388 + 1,188) / 12 = ₹298 of trials.
    expect(footer).toHaveTextContent('2 active + 2 trials');
    expect(footer).toHaveTextContent('₹1,072');
  });

  it('footer says "trial" for a single one', async () => {
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      handlers: handlers([NETFLIX, { ...HOTSTAR_TRIAL, trialEndDate: '2030-06-25T00:00:00.000Z' }]),
    });
    await screen.findByRole('button', { name: 'Netflix' });

    expect(screen.getByTestId('subscriptions-total')).toHaveTextContent(/1 active \+ 1 trial(?!s)/);
  });

  it('counts down to the end of a trial', async () => {
    pinToday();
    const trial = (id: string, name: string, end: string) => ({ ...HOTSTAR_TRIAL, id, name, trialEndDate: end });
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      handlers: handlers([
        trial('t-1', 'Alpha', '2026-06-25T00:00:00.000Z'),
        trial('t-2', 'Bravo', '2026-06-16T00:00:00.000Z'),
        trial('t-3', 'Charlie', '2026-06-15T00:00:00.000Z'),
        trial('t-4', 'Delta', '2026-06-01T00:00:00.000Z'),
      ]),
    });
    await screen.findByRole('button', { name: 'Alpha' });

    expect(cellFor('Alpha', 'Status')).toHaveTextContent('Trial ends in 10 days');
    expect(cellFor('Bravo', 'Status')).toHaveTextContent('Trial ends tomorrow');
    expect(cellFor('Charlie', 'Status')).toHaveTextContent('Trial ends today');
    expect(cellFor('Delta', 'Status')).toHaveTextContent('Trial ended');
    // Next charge is the day the trial turns paid.
    expect(cellFor('Alpha', 'Trial ends')).toHaveTextContent('25/06/2026');
  });

  it('a cancelled row says when, and shows no monthly cost, next charge or account', async () => {
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers([PRIME_CANCELLED]) });
    await screen.findByRole('button', { name: 'Prime' });

    expect(cellFor('Prime', 'Status')).toHaveTextContent('Cancelled 10/05/2026');
    expect(within(cardFor('Prime')).queryByText('Works out to')).not.toBeInTheDocument();
    expect(cellFor('Prime', 'Renews')).toHaveTextContent('—');
    expect(cellFor('Prime', 'Charged to')).toHaveTextContent('—');
    // The price it had stays on show.
    expect(cellFor('Prime', 'Price')).toHaveTextContent('₹300a month');
  });

  it('an active row reads "Active"', async () => {
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers() });
    await screen.findByRole('button', { name: 'Netflix' });

    expect(cellFor('Netflix', 'Status')).toHaveTextContent(/^Active/);
  });

  it('notes a price rise, from what and since when', async () => {
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers() });
    await screen.findByRole('button', { name: 'Netflix' });

    // 499 → 649 from July 2026 (the prices arrive newest first; order must not matter).
    expect(cellFor('Netflix', 'Status')).toHaveTextContent('Up from ₹499 in Jul');
  });

  it('a yearly plan says what it works out to a month', async () => {
    renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', handlers: handlers([SPOTIFY_YEARLY]) });
    await screen.findByRole('button', { name: 'Spotify' });

    expect(cellFor('Spotify', 'Price')).toHaveTextContent('₹1,499a year');
    expect(cellFor('Spotify', 'Works out to')).toHaveTextContent('₹125 a month');
  });

  it('names the owner on each card in the family view, and not once a member is chosen', async () => {
    const { unmount } = renderPage(<Harness viewUserId={undefined} />, { route: '/subscriptions', user: ADMIN_USER, handlers: handlers() });
    await screen.findByRole('button', { name: 'Netflix' });
    await waitFor(() => expect(cellFor('Netflix', 'Subscription')).toHaveTextContent(/^NetflixRavi/));
    unmount();

    renderPage(<Harness viewUserId="u-member" />, { route: '/subscriptions', user: ADMIN_USER, handlers: handlers() });
    await screen.findByRole('button', { name: 'Netflix' });
    expect(cellFor('Netflix', 'Subscription')).not.toHaveTextContent('Ravi');
  });

  it('says nothing about a price move with a single price on record, or once cancelled', async () => {
    renderPage(<Harness viewUserId={undefined} />, {
      route: '/subscriptions',
      handlers: handlers([SPOTIFY_YEARLY, { ...NETFLIX, id: 'sub-x', name: 'Old Netflix', status: 'CANCELLED', cancelledAt: '2026-05-10T06:00:00.000Z', annualisedCost: null }]),
    });
    await screen.findByRole('button', { name: 'Spotify' });

    expect(screen.queryByText(/Up from/)).not.toBeInTheDocument();
  });
});
