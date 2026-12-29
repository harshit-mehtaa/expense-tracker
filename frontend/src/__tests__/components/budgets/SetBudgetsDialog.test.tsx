/**
 * SetBudgetsDialog — every budget of a member's in one table: change, add, remove, and
 * a save that sends only what changed and says what didn't go through.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { SetBudgetsDialog, type SavedBudget } from '@/components/budgets/SetBudgetsDialog';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';

failOnConsoleError();

const CATEGORIES = [
  { id: 'housing', name: 'Housing & bills', type: 'EXPENSE', color: '#3b82f6' },
  { id: 'groceries', name: 'Groceries', type: 'EXPENSE', color: '#22c55e' },
  { id: 'travel', name: 'Travel', type: 'EXPENSE', color: '#14b8a6' },
  { id: 'salary', name: 'Salary', type: 'INCOME' },
];
const BUDGETS: SavedBudget[] = [
  { id: 'b-house', categoryId: 'housing', amount: '25000', period: 'MONTHLY' },
  { id: 'b-groc', categoryId: 'groceries', amount: 18000, period: 'MONTHLY' },
  { id: 'b-travel', categoryId: 'travel', amount: 60000, period: 'YEARLY' },
];

/** Groceries spent 15,000, 21,000 and 24,000 over Sep–Nov: a 20,000 average. Housing 25,000 each month. */
const HISTORY: Record<string, Array<{ categoryId: string; period: string; actual: number }>> = {
  '2026-11': [{ categoryId: 'groceries', period: 'MONTHLY', actual: 24000 }, { categoryId: 'housing', period: 'MONTHLY', actual: 25000 }, { categoryId: 'travel', period: 'YEARLY', actual: 90000 }],
  '2026-10': [{ categoryId: 'groceries', period: 'MONTHLY', actual: 21000 }, { categoryId: 'housing', period: 'MONTHLY', actual: 25000 }],
  '2026-09': [{ categoryId: 'groceries', period: 'MONTHLY', actual: 15000 }, { categoryId: 'housing', period: 'MONTHLY', actual: 25000 }],
};

function setup({ budgets = BUDGETS, viewUserId, refuse = [] as string[], history = HISTORY }: { budgets?: SavedBudget[]; viewUserId?: string; refuse?: string[]; history?: typeof HISTORY } = {}) {
  const calls: string[] = [];
  const bodies: Record<string, unknown> = {};
  const onClose = vi.fn();
  const refused = (key: string) => refuse.includes(key) ? HttpResponse.json({ message: 'no' }, { status: 400 }) : null;
  renderPage(<SetBudgetsDialog budgets={budgets} categories={CATEGORIES} viewUserId={viewUserId} fy="2026-27" month="2026-12" onClose={onClose} />, {
    route: '/budgets',
    handlers: [
      http.get(url('/budgets/vs-actuals'), ({ request }) => {
        const m = new URL(request.url).searchParams.get('month') ?? '';
        return HttpResponse.json({ data: history[m] ?? [] });
      }),
      http.put(url('/budgets/:id'), async ({ params, request }) => {
        calls.push(`PUT ${params.id}`);
        bodies[`PUT ${params.id}`] = await request.json();
        return refused(`PUT ${params.id}`) ?? HttpResponse.json({ data: {} });
      }),
      http.delete(url('/budgets/:id'), ({ params }) => {
        calls.push(`DELETE ${params.id}`);
        return refused(`DELETE ${params.id}`) ?? new HttpResponse(null, { status: 204 });
      }),
      http.post(url('/budgets'), async ({ request }) => {
        const body = await request.json() as any;
        calls.push(`POST ${body.categoryId}`);
        bodies[`POST ${body.categoryId}`] = { body, target: new URL(request.url).searchParams.get('targetUserId') };
        return refused(`POST ${body.categoryId}`) ?? HttpResponse.json({ data: {} }, { status: 201 });
      }),
    ],
  });
  return { calls, bodies, onClose };
}

type User = ReturnType<typeof userEvent.setup>;
const save = () => screen.getByRole('button', { name: 'Save budgets' });
const total = () => screen.getByRole('row', { name: /Total a month/ });
async function setAmount(user: User, label: string, value: string) {
  await user.clear(screen.getByLabelText(label));
  if (value) await user.type(screen.getByLabelText(label), value);
}

describe('SetBudgetsDialog', () => {
  it('lists each budget with its amount, notes the ones that are not monthly, and totals the month', () => {
    setup();
    expect(screen.getByRole('dialog', { name: 'Set budgets' })).toBeInTheDocument();
    expect(screen.getByLabelText('Housing & bills budget')).toHaveValue('25000');
    expect(screen.getByLabelText('Groceries budget')).toHaveValue('18000');
    expect(screen.getByRole('row', { name: /Travel/ })).toHaveTextContent('· a year');
    // The yearly one isn't a month's money.
    expect(total()).toHaveTextContent('₹43,000');
  });

  it('sends only what changed: a new amount, a removal, and a new category for the member in view', async () => {
    const user = userEvent.setup();
    const { calls, bodies, onClose } = setup({ viewUserId: 'u-member' });
    await setAmount(user, 'Groceries budget', '20000');
    await user.click(screen.getByRole('button', { name: 'Remove Travel budget' }));
    expect(screen.queryByRole('row', { name: /Travel/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: /Add a category budget/ }));
    const row = within(screen.getAllByRole('row').at(-2)!);
    // Only spending categories.
    expect(within(row.getByLabelText('Category')).queryByRole('option', { name: /Salary/ })).toBeNull();
    await user.selectOptions(row.getByLabelText('Category'), 'travel');
    await user.type(row.getByLabelText('Budget'), '9000');
    expect(total()).toHaveTextContent('₹54,000');
    await user.click(save());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls).toEqual(['DELETE b-travel', 'PUT b-groc', 'POST travel']);
    expect(bodies['PUT b-groc']).toEqual({ amount: 20000 });
    expect(bodies['POST travel']).toEqual({
      body: { categoryId: 'travel', amount: 9000, period: 'MONTHLY', fyYear: '2026-27' }, target: 'u-member',
    });
    expect(await screen.findByText('Budgets saved')).toBeInTheDocument();
  });

  it('a new budget can run over a year instead', async () => {
    const user = userEvent.setup();
    const { bodies } = setup({ budgets: [] });
    expect(screen.getByText('No budgets yet. Add a category to start.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Add a category budget/ }));
    await user.selectOptions(screen.getByLabelText('Category'), 'groceries');
    await user.selectOptions(screen.getByLabelText('Every'), 'YEARLY');
    await user.type(screen.getByLabelText('Budget'), '200000');
    expect(total()).toHaveTextContent('₹0');
    await user.click(save());
    await waitFor(() => expect(bodies['POST groceries']).toMatchObject({ body: { period: 'YEARLY' }, target: null }));
  });

  it('closes without a request when nothing changed', async () => {
    const user = userEvent.setup();
    const { calls, onClose } = setup();
    await setAmount(user, 'Groceries budget', '18,000');
    await user.click(save());
    expect(onClose).toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('says what is missing: a category, an amount, or a budget the category already has', async () => {
    const user = userEvent.setup();
    const { calls } = setup();
    await setAmount(user, 'Housing & bills budget', '');
    await user.click(screen.getByRole('button', { name: /Add a category budget/ }));
    await user.click(save());
    expect(screen.getByLabelText('Housing & bills budget')).toHaveAccessibleDescription('Enter an amount, or remove it');
    expect(screen.getByLabelText('Category')).toHaveAccessibleDescription('Pick a category');

    await user.selectOptions(screen.getByLabelText('Category'), 'groceries');
    expect(screen.getByLabelText('Category')).toHaveAccessibleDescription('Already has this budget');
    expect(calls).toEqual([]);
  });

  it('a half-done save keeps what went through and names what didn’t', async () => {
    const user = userEvent.setup();
    const { calls, onClose } = setup({ refuse: ['PUT b-house'] });
    await setAmount(user, 'Housing & bills budget', '26000');
    await setAmount(user, 'Groceries budget', '19000');
    await user.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls).toEqual(['PUT b-house', 'PUT b-groc']);
    expect(await screen.findByText('Saved 1 of 2 changes. Could not save Housing & bills. Try again.')).toBeInTheDocument();
  });

  it('previews the monthly total and flags a budget under its 3-month average', async () => {
    const user = userEvent.setup();
    setup();
    const preview = screen.getByRole('complementary', { name: 'Live preview' });
    expect(preview).toHaveTextContent('Working out the last three months…');
    // 18,000 against a 20,000 average.
    expect(await within(preview).findByText(/average ₹20,000, budget ₹18,000/)).toBeInTheDocument();
    expect(screen.getByText('3-month average ₹20,000')).toBeInTheDocument();
    expect(screen.getByText('3-month average ₹25,000')).toBeInTheDocument();
    // The yearly travel budget has no monthly average.
    expect(screen.queryByText('3-month average ₹90,000')).toBeNull();
    expect(preview).toHaveTextContent('New amounts apply from December onward');

    await setAmount(user, 'Groceries budget', '20000');
    expect(preview).toHaveTextContent('Every monthly budget is at or above its September to November average.');
    expect(preview).toHaveTextContent('All monthly budgetsfrom₹43,000.00to₹45,000.00');
  });
});
