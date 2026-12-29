/**
 * AddSubscriptionDialog — service, price, billing, next charge, how it is paid, a free
 * trial, and what it adds to the month.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { AddSubscriptionDialog } from '@/components/subscriptions/AddSubscriptionDialog';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';

failOnConsoleError();

// Friday 11 Dec 2026 IST. Only Date is faked, so MSW and user-event keep real timers.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-11T06:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

const CREATED = {
  id: 'sub-new', userId: 'u-member', name: 'Apple iCloud+', status: 'ACTIVE', startDate: '2026-12-11',
  prices: [], currentPrice: 219, annualisedCost: 2628, nextRenewalDate: '2026-12-18', recurringRule: null,
  usage: { chargeCount: 0, totalPaid: 0, averageCharge: 0, firstChargeDate: null, lastChargeDate: null, priceMismatch: null },
};

function setup({ viewUserId, monthlyNow = 1228, fail }: { viewUserId?: string; monthlyNow?: number; fail?: 'refused' | 'network' } = {}) {
  const seen: { created?: any; target?: string | null; accountParams: string[] } = { accountParams: [] };
  const onClose = vi.fn();
  const r = renderPage(<AddSubscriptionDialog viewUserId={viewUserId} monthlyNow={monthlyNow} onClose={onClose} />, {
    route: '/transactions?tab=subscriptions',
    handlers: [
      http.get(url('/accounts'), ({ request }) => {
        seen.accountParams.push(new URL(request.url).searchParams.get('userId') ?? '');
        return HttpResponse.json({ data: [{ id: 'acc-icici', bankName: 'ICICI Bank', accountType: 'CREDIT_CARD', accountNumberLast4: '8832' }] });
      }),
      http.get(url('/categories'), () => HttpResponse.json({
        data: [
          { id: 'cat-sub', name: 'Subscriptions', type: 'EXPENSE', parentId: null },
          { id: 'cat-food', name: 'Food', type: 'EXPENSE', parentId: null },
          { id: 'cat-sal', name: 'Salary', type: 'INCOME', parentId: null },
        ],
      })),
      http.post(url('/subscriptions'), async ({ request }) => {
        if (fail === 'network') return HttpResponse.error();
        if (fail) return HttpResponse.json({ message: 'You already track Apple iCloud+' }, { status: 409 });
        seen.created = await request.json();
        seen.target = new URL(request.url).searchParams.get('targetUserId');
        return HttpResponse.json({ data: CREATED }, { status: 201 });
      }),
    ],
  });
  return { ...r, seen, onClose };
}

type User = ReturnType<typeof userEvent.setup>;
const add = () => screen.getByRole('button', { name: 'Add subscription' });
const preview = () => screen.getByRole('status', { name: 'What it costs' });
async function setNext(user: User, iso: string) {
  await user.clear(screen.getByLabelText(/^Next charge/));
  await user.type(screen.getByLabelText(/^Next charge/), iso);
}
async function fill(user: User) {
  await user.type(screen.getByLabelText(/^Service/), 'Apple iCloud+');
  await user.type(screen.getByLabelText(/^Price/), '219');
}

describe('AddSubscriptionDialog', () => {
  it('opens as a dialog, first charge today, filed under Subscriptions', async () => {
    setup();
    expect(screen.getByRole('dialog', { name: 'Add subscription' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Next charge/)).toHaveValue('2026-12-11');
    expect(screen.getByLabelText(/^Billed/)).toHaveDisplayValue('Every month');
    await waitFor(() => expect(screen.getByLabelText(/^Category/)).toHaveValue('cat-sub'));
    // Expense categories only: a subscription never makes income.
    expect(within(screen.getByLabelText(/^Category/)).queryByRole('option', { name: 'Salary' })).toBeNull();
    expect(await screen.findByRole('option', { name: /ICICI Bank/ })).toBeInTheDocument();
  });

  it('shows what it costs a month and a year, and the month with everything else', async () => {
    const user = userEvent.setup();
    setup();
    await user.type(screen.getByLabelText(/^Price/), '219');
    expect(preview()).toHaveTextContent('Per month₹219');
    expect(preview()).toHaveTextContent('Per year₹2,628');
    expect(preview()).toHaveTextContent('All subscriptions after this₹1,447 / month');

    await user.selectOptions(screen.getByLabelText(/^Billed/), 'YEARLY');
    await user.clear(screen.getByLabelText(/^Price/));
    await user.type(screen.getByLabelText(/^Price/), '1200');
    expect(preview()).toHaveTextContent('Per month₹100');
    expect(preview()).toHaveTextContent('Per year₹1,200');
    expect(preview()).toHaveTextContent('₹1,328 / month');
  });

  it('sends the subscription for the member in view, billing from the next charge', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ viewUserId: 'u-member' });
    await fill(user);
    await setNext(user, '2026-12-18');
    await user.selectOptions(screen.getByLabelText(/^Paid from/), await screen.findByRole('option', { name: /ICICI Bank/ }));
    await user.selectOptions(screen.getByLabelText(/^Payment type/), 'UPI');
    await user.selectOptions(screen.getByLabelText(/^Category/), 'cat-food');
    await user.click(add());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.target).toBe('u-member');
    expect(seen.accountParams).toContain('u-member');
    expect(seen.created).toEqual({
      name: 'Apple iCloud+', amount: 219, frequency: 'MONTHLY',
      // Began paying today: the opening price has to be in effect now.
      startDate: '2026-12-11', nextRunDate: '2026-12-18', trialEndDate: null,
      bankAccountId: 'acc-icici', categoryId: 'cat-food', paymentMode: 'UPI',
    });
    expect(await screen.findByText('Subscription added')).toBeInTheDocument();
  });

  it('a free trial ends on the next charge; blanks go as null', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await fill(user);
    await setNext(user, '2026-12-25');
    await user.click(screen.getByRole('checkbox', { name: /free trial/i }));
    await waitFor(() => expect(screen.getByLabelText(/^Category/)).toHaveValue('cat-sub'));
    await user.click(add());

    await waitFor(() => expect(seen.created).toBeDefined());
    expect(seen.created).toMatchObject({
      nextRunDate: '2026-12-25', trialEndDate: '2026-12-25', categoryId: 'cat-sub',
      bankAccountId: null, paymentMode: null,
    });
    expect(seen.target).toBeNull();
  });

  it('says what is missing, refuses a past charge, and a trial that is already over', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.click(add());
    expect(screen.getByLabelText(/^Service/)).toHaveAccessibleDescription('Enter the service');
    expect(screen.getByText('Enter the price')).toBeInTheDocument();

    await fill(user);
    await setNext(user, '2026-12-10');
    expect(screen.getByLabelText(/^Next charge/)).toHaveAccessibleDescription('Pick today or later');

    await setNext(user, '2026-12-11');
    await user.click(screen.getByRole('checkbox', { name: /free trial/i }));
    expect(screen.getByText('A trial ends after today')).toBeInTheDocument();
    await user.click(add());
    expect(seen.created).toBeUndefined();
  });

  it('shows the server’s reason, or a plain fallback when there is none', async () => {
    const user = userEvent.setup();
    setup({ fail: 'refused' });
    await fill(user);
    await user.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent('You already track Apple iCloud+');
  });

  it('falls back to a plain message when the request never lands', async () => {
    const user = userEvent.setup();
    setup({ fail: 'network' });
    await fill(user);
    await user.click(add());
    expect(await screen.findByText('Could not save subscription. Try again.')).toBeInTheDocument();
  });
});
