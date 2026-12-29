/**
 * RecurringRuleDialog — a new rule's money, name, amount, category, account and schedule;
 * an existing rule's schedule only. "On" and "Starts" make the first run.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { RecurringRuleDialog, firstRunOn } from '@/components/transactions/RecurringRuleDialog';
import type { RecurringRule } from '@/api/recurring';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';

failOnConsoleError();

// Friday 11 Dec 2026 IST. Only Date is faked, so MSW and user-event keep real timers.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-11T06:00:00Z')); });
afterEach(() => { vi.useRealTimers(); });

const RULE: RecurringRule = {
  id: 'r-rent', userId: 'u-admin', frequency: 'MONTHLY', nextRunDate: '2026-12-03T00:00:00.000Z', isActive: true,
  createdAt: '', updatedAt: '', amount: 16000, type: 'INCOME', description: 'Nagpur flat rent',
  categoryId: 'cat-rental', bankAccountId: 'acc-1', tags: [],
  category: { id: 'cat-rental', name: 'Rental income', color: null, icon: null }, bankAccount: { bankName: 'HDFC Bank', accountNumberLast4: '1234' },
};

function setup({ rule, viewUserId, fail }: { rule?: RecurringRule; viewUserId?: string; fail?: 'refused' | 'network' } = {}) {
  const seen: { created?: any; updated?: any; target?: string | null; accountParams: string[] } = { accountParams: [] };
  const onClose = vi.fn();
  const failing = () => (fail === 'network' ? HttpResponse.error() : HttpResponse.json({ message: 'Rule limit reached' }, { status: 400 }));
  const r = renderPage(
    <RecurringRuleDialog rule={rule} viewUserId={viewUserId} onClose={onClose} actions={rule && <button type="button">Run now</button>} />,
    {
      route: '/transactions?tab=recurring',
      handlers: [
        http.get(url('/accounts'), ({ request }) => {
          seen.accountParams.push(new URL(request.url).searchParams.get('userId') ?? '');
          return HttpResponse.json({ data: [{ id: 'acc-1', bankName: 'HDFC Bank', accountType: 'SAVINGS', accountNumberLast4: '1234' }] });
        }),
        http.post(url('/recurring'), async ({ request }) => {
          if (fail) return failing();
          seen.created = await request.json();
          seen.target = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: { ...RULE, id: 'r-new' } }, { status: 201 });
        }),
        http.put(url('/recurring/:id'), async ({ request }) => {
          if (fail) return failing();
          seen.updated = await request.json();
          return HttpResponse.json({ data: RULE });
        }),
      ],
    },
  );
  return { ...r, seen, onClose };
}

const save = () => screen.getByRole('button', { name: /^Save (rule|changes)$/ });
async function setStarts(user: ReturnType<typeof userEvent.setup>, iso: string) {
  await user.clear(screen.getByLabelText(/^(Starts|Next run)/));
  await user.type(screen.getByLabelText(/^(Starts|Next run)/), iso);
}

describe('firstRunOn', () => {
  it('lands on the day of the month, the next month when it has passed, clamped to a short month', () => {
    expect(firstRunOn('2026-12-11', 'MONTHLY', 20)).toBe('2026-12-20');
    expect(firstRunOn('2026-12-11', 'QUARTERLY', 3)).toBe('2027-01-03');
    expect(firstRunOn('2027-02-10', 'YEARLY', 31)).toBe('2027-02-28');
    expect(firstRunOn('2026-12-31', 'MONTHLY', 30)).toBe('2027-01-30');
  });

  it('lands on the weekday for a weekly rule, and on the start for a daily one', () => {
    expect(firstRunOn('2026-12-11', 'WEEKLY', 1)).toBe('2026-12-14');
    expect(firstRunOn('2026-12-11', 'WEEKLY', 5)).toBe('2026-12-11');
    expect(firstRunOn('2026-12-11', 'DAILY', 3)).toBe('2026-12-11');
  });
});

describe('RecurringRuleDialog — new', () => {
  it('starts on money going out, monthly from today, with the day following the start until it is picked', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByRole('heading', { name: 'New recurring rule' })).toBeInTheDocument();
    expect(screen.getByText('Salary, rent, SIPs, EMIs, or bills')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Going out' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/^Repeats/)).toHaveValue('MONTHLY');
    expect(screen.getByLabelText(/^Starts/)).toHaveValue('2026-12-11');
    expect(screen.getByLabelText(/^On/)).toHaveValue('11');
    await setStarts(user, '2027-01-03');
    expect(screen.getByLabelText(/^On/)).toHaveValue('3');
    expect(screen.queryByRole('button', { name: 'Run now' })).not.toBeInTheDocument();
  });

  it('saves the rule for the member in view, its first run on the day picked', async () => {
    const user = userEvent.setup();
    const { seen, onClose, queryClient } = setup({ viewUserId: 'u-member' });
    await user.click(screen.getByRole('button', { name: 'Coming in' }));
    await user.type(screen.getByLabelText(/^Name/), ' Nagpur flat rent ');
    await user.type(screen.getByLabelText(/^Amount/), '16,000');
    await user.selectOptions(await screen.findByLabelText(/^Category/), 'cat-sal');
    await user.selectOptions(screen.getByLabelText(/^Account/), 'acc-1');
    expect(seen.accountParams).toContain('u-member');
    await user.selectOptions(screen.getByLabelText(/^On/), '3');
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.created).toEqual({
      description: 'Nagpur flat rent', amount: 16000, type: 'INCOME', frequency: 'MONTHLY', nextRunDate: '2027-01-03',
      categoryId: 'cat-sal', bankAccountId: 'acc-1',
    });
    expect(seen.target).toBe('u-member');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['recurring-rules'] });
    expect(await screen.findAllByText('Recurring rule created')).not.toHaveLength(0);
  });

  it('a weekly rule runs on a weekday, a daily one has no day, and a transfer takes no category', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await user.selectOptions(screen.getByLabelText(/^Repeats/), 'DAILY');
    expect(screen.queryByLabelText(/^On/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/^Repeats/), 'WEEKLY');
    expect(screen.getByLabelText(/^On/)).toHaveValue('5');
    await user.selectOptions(screen.getByLabelText(/^On/), '1');
    await user.click(screen.getByRole('button', { name: 'Transfer' }));
    await user.type(screen.getByLabelText(/^Name/), 'To savings');
    await user.type(screen.getByLabelText(/^Amount/), '5000');
    await user.selectOptions(await screen.findByLabelText(/^Account/), 'acc-1');
    await user.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.created).toMatchObject({ type: 'TRANSFER', frequency: 'WEEKLY', nextRunDate: '2026-12-14' });
    expect(seen.created).not.toHaveProperty('categoryId');
  });

  it('says what is missing, and refuses a start in the past', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.clear(screen.getByLabelText(/^Starts/));
    await user.click(save());
    for (const text of ['Enter a name', 'Enter the amount', 'Pick a category', 'Pick the account', 'Pick when it starts']) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    // Each message is read out with its field, not only shown beside it.
    expect(screen.getByLabelText(/^Name/)).toHaveAccessibleDescription('Enter a name');
    expect(screen.getByLabelText(/^Category/)).toHaveAccessibleDescription('Pick a category');
    expect(screen.getByLabelText(/^Account/)).toHaveAccessibleDescription('Pick the account');
    expect(screen.getByLabelText(/^Starts/)).toHaveAccessibleDescription('Pick when it starts');
    await user.type(screen.getByLabelText(/^Starts/), '2026-12-01');
    expect(screen.getByText('Pick today or later')).toBeInTheDocument();
    expect(seen.created).toBeUndefined();
  });

  it('keeps the dialog open and says why when the save is refused, or that it was not saved', async () => {
    const user = userEvent.setup();
    const { onClose, unmount } = setup({ fail: 'refused' });
    await user.type(screen.getByLabelText(/^Name/), 'Gym');
    await user.type(screen.getByLabelText(/^Amount/), '1500');
    await user.selectOptions(await screen.findByLabelText(/^Category/), 'cat-food');
    await user.selectOptions(screen.getByLabelText(/^Account/), 'acc-1');
    await user.click(save());
    expect(await screen.findByText('Rule limit reached', { selector: '[role="alert"]' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    unmount();
    setup({ rule: RULE, fail: 'network' });
    await user.click(save());
    expect(await screen.findByText('Could not save rule. Try again.')).toBeInTheDocument();
  });

  it('links an EXPENSE rule to a holding (no category needed), validates half-picked kind, and resets on type change', async () => {
    const user = userEvent.setup();
    const seen: { created?: any; optionUserId?: string | null } = {};
    const onClose = vi.fn();
    renderPage(
      <RecurringRuleDialog viewUserId="u-member" onClose={onClose} />,
      {
        route: '/transactions?tab=recurring',
        handlers: [
          http.get(url('/accounts'), () => HttpResponse.json({
            data: [{ id: 'acc-1', bankName: 'HDFC Bank', accountType: 'SAVINGS', accountNumberLast4: '1234' }],
          })),
          http.get(url('/transactions/asset-link-options'), ({ request }) => {
            seen.optionUserId = new URL(request.url).searchParams.get('targetUserId');
            return HttpResponse.json({
              data: {
                INVESTMENT: [],
                FIXED_DEPOSIT: [],
                RECURRING_DEPOSIT: [{ id: 'rd-1', name: 'HDFC RD', detail: '₹5,000.00 a month', closed: false }],
                GOLD: [],
                REAL_ESTATE: [],
              },
            });
          }),
          http.post(url('/recurring'), async ({ request }) => {
            seen.created = await request.json();
            return HttpResponse.json({ data: { ...RULE, id: 'r-rd' } }, { status: 201 });
          }),
        ],
      },
    );

    await user.type(screen.getByLabelText(/^Name/), 'Monthly RD');
    await user.type(screen.getByLabelText(/^Amount/), '5000');
    await user.selectOptions(await screen.findByLabelText(/^Account/), 'acc-1');
    await user.selectOptions(screen.getByLabelText(/^Pays into/), 'RECURRING_DEPOSIT');
    expect(screen.getByLabelText(/^Category/)).toBeDisabled();

    // Half-picked kind without choosing a specific holding triggers validation
    await user.click(save());
    expect(screen.getByText('Pick a holding')).toBeInTheDocument();
    expect(seen.created).toBeUndefined();

    // Switching Money to Coming in hides holding picker & re-enables category
    await user.click(screen.getByRole('button', { name: 'Coming in' }));
    expect(screen.queryByLabelText(/^Pays into/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Category/)).not.toBeDisabled();

    // Switch back to Going out and link to RD
    await user.click(screen.getByRole('button', { name: 'Going out' }));
    await user.selectOptions(screen.getByLabelText(/^Pays into/), 'RECURRING_DEPOSIT');
    await user.selectOptions(await screen.findByLabelText(/^Recurring deposit/), 'rd-1');
    await user.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.optionUserId).toBe('u-member');
    expect(seen.created).toMatchObject({
      description: 'Monthly RD',
      amount: 5000,
      type: 'EXPENSE',
      assetLink: { kind: 'RECURRING_DEPOSIT', id: 'rd-1' },
    });
    expect(seen.created).not.toHaveProperty('categoryId');
  });
});

describe('RecurringRuleDialog — edit', () => {
  it('shows the rule but changes only its schedule, and keeps an overdue run date', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ rule: RULE });
    expect(screen.getByRole('heading', { name: 'Edit rule' })).toBeInTheDocument();
    expect(screen.getByText('Coming in')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Money' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Nagpur flat rent');
    for (const label of [/^Name/, /^Amount/, /^Category/, /^Account/]) expect(screen.getByLabelText(label)).toBeDisabled();
    expect(within(screen.getByLabelText(/^Category/)).getByRole('option', { name: 'Rental income' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Next run/)).toHaveValue('2026-12-03');
    expect(screen.getByRole('button', { name: 'Run now' })).toBeInTheDocument();
    await user.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.updated).toEqual({ frequency: 'MONTHLY', nextRunDate: '2026-12-03' });
    expect(await screen.findAllByText('Rule updated')).not.toHaveLength(0);
  });

  it('moves the schedule to a new day and frequency', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ rule: { ...RULE, categoryId: null, category: null, bankAccountId: null, bankAccount: null } });
    expect(screen.getByLabelText(/^Account/)).toHaveDisplayValue('None');
    await user.selectOptions(screen.getByLabelText(/^Repeats/), 'QUARTERLY');
    await setStarts(user, '2026-12-20');
    await user.selectOptions(screen.getByLabelText(/^On/), '5');
    await user.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.updated).toEqual({ frequency: 'QUARTERLY', nextRunDate: '2027-01-05' });
  });

  it('shows the linked holding read-only when editing a holding-linked rule', () => {
    setup({
      rule: {
        ...RULE,
        type: 'EXPENSE',
        categoryId: null,
        category: null,
        recurringDepositId: 'rd-1',
        recurringDeposit: { bankName: 'SBI RD' },
      },
    });
    expect(screen.getByLabelText(/^Pays into/)).toHaveValue('Recurring deposit · SBI RD');
    expect(screen.getByLabelText(/^Pays into/)).toBeDisabled();
    expect(screen.getByLabelText(/^Category/)).toHaveDisplayValue('None for an investment');
  });
});
