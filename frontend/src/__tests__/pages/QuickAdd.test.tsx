import { describe, it, expect } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import QuickAddPage from '@/pages/QuickAdd';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { ACCOUNTS, MEMBER_USER } from '../support/fixtures';
import { getISTDateKey } from '@/lib/financialYear';
import { UNTRACKED } from '@/lib/accountFormat';

failOnConsoleError();

const TWO_ACCOUNTS = [
  ...ACCOUNTS,
  { ...ACCOUNTS[0], id: 'acc-2', bankName: 'SBI', accountNumberMasked: 'XXXX1188' },
];

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function setup(opts: { user?: typeof MEMBER_USER; accounts?: unknown[] } = {}) {
  const posts: { body: any; params: URLSearchParams }[] = [];
  const accountRequests: (string | null)[] = [];
  const user = userEvent.setup();
  renderPage(<><QuickAddPage /><Where /></>, {
    route: '/quick-add',
    user: opts.user,
    handlers: [
      http.get(url('/accounts'), ({ request }) => {
        accountRequests.push(new URL(request.url).searchParams.get('userId'));
        return HttpResponse.json({ data: opts.accounts ?? ACCOUNTS });
      }),
      http.post(url('/transactions'), async ({ request }) => {
        posts.push({ body: await request.json(), params: new URL(request.url).searchParams });
        return HttpResponse.json({ data: { id: 'tx-new' } }, { status: 201 });
      }),
    ],
  });
  return { user, posts, accountRequests };
}

const amount = () => screen.getByTestId('quick-amount');
const tap = async (user: ReturnType<typeof userEvent.setup>, keys: string) => {
  for (const k of keys) await user.click(screen.getByRole('button', { name: k === '.' ? 'Decimal point' : k }));
};

describe('Quick add', () => {
  it('builds the amount on the keypad, grouped in lakhs and spelt out', async () => {
    const { user } = setup();
    expect(await screen.findByRole('heading', { name: 'New entry' })).toBeInTheDocument();
    expect(amount()).toHaveTextContent('₹0');
    expect(screen.getByRole('button', { name: 'Enter an amount' })).toBeDisabled();

    await tap(user, '318000');
    expect(amount()).toHaveTextContent('₹3,18,000');
    expect(screen.getByText('Three lakh eighteen thousand rupees')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(amount()).toHaveTextContent('₹31,800');
    await tap(user, '.5');
    expect(screen.getByText('Thirty-one thousand eight hundred rupees and fifty paise')).toBeInTheDocument();
  });

  it('saves an expense with its category, account and today\'s date, naming it after the category when left blank', async () => {
    const { user, posts } = setup();
    await screen.findByRole('button', { name: 'Food' });
    await tap(user, '450');
    await user.click(screen.getByRole('button', { name: 'Food' }));
    await user.selectOptions(screen.getByLabelText('From'), 'acc-1');

    await user.click(screen.getByRole('button', { name: 'Save ₹450 · Food' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({
      description: 'Food', amount: 450, type: 'EXPENSE', date: getISTDateKey(new Date()),
      categoryId: 'cat-food', bankAccountId: 'acc-1',
    });
    // An admin adding for themselves sends no targetUserId.
    expect(posts[0].params.get('targetUserId')).toBeNull();

    expect(await screen.findByRole('button', { name: 'Saved · add another' })).toBeInTheDocument();
    expect(amount()).toHaveTextContent('₹0');
    expect(screen.getByText('Transaction added')).toBeInTheDocument();
  });

  it('offers the chosen type\'s categories only, and keeps what was typed as the description', async () => {
    const { user, posts } = setup();
    await screen.findByRole('button', { name: 'Food' });
    await user.click(screen.getByRole('button', { name: 'Income' }));
    const cats = within(screen.getByRole('group', { name: 'Category' }));
    expect(cats.getAllByRole('button').map((r) => r.textContent)).toEqual(['Salary']);
    expect(screen.getByLabelText('Into')).toBeInTheDocument();

    await tap(user, '5000');
    await user.type(screen.getByLabelText('What was it for'), 'Bonus');
    await user.click(screen.getByRole('button', { name: 'Save ₹5,000' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({ description: 'Bonus', type: 'INCOME', amount: 5000 });
    expect(posts[0].body.categoryId).toBeUndefined();
  });

  it('a transfer needs both accounts, and sends where it went', async () => {
    const { user, posts } = setup({ accounts: TWO_ACCOUNTS });
    await screen.findByRole('heading', { name: 'New entry' });
    await user.click(screen.getByRole('button', { name: 'Transfer' }));
    expect(screen.queryByRole('group', { name: 'Category' })).toBeNull();
    await tap(user, '50000');
    const save = screen.getByRole('button', { name: 'Save ₹50,000' });
    expect(save).toBeDisabled();

    await waitFor(() => expect(within(screen.getByLabelText('From')).getAllByRole('option')).toHaveLength(4));
    await user.selectOptions(screen.getByLabelText('From'), 'acc-1');
    // The account money leaves is not on offer as where it goes.
    expect(within(screen.getByLabelText('To')).queryByRole('option', { name: /HDFC/ })).toBeNull();
    await user.selectOptions(screen.getByLabelText('To'), 'acc-2');
    await user.click(save);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toMatchObject({
      description: 'Transfer', type: 'TRANSFER', bankAccountId: 'acc-1', transferToAccountId: 'acc-2',
    });
    expect(posts[0].body.untrackedAccount).toBeUndefined();
    expect(posts[0].body.transferExternalAccount).toBeUndefined();
  });

  it('supports outgoing one-sided transfer to an untracked account with an external label and clears the label on save', async () => {
    const { user, posts } = setup({ accounts: ACCOUNTS });
    await screen.findByRole('heading', { name: 'New entry' });
    await user.click(screen.getByRole('button', { name: 'Transfer' }));
    await waitFor(() => expect(within(screen.getByLabelText('From')).getAllByRole('option')).toHaveLength(3));
    await user.selectOptions(screen.getByLabelText('From'), 'acc-1');
    await user.selectOptions(screen.getByLabelText('To'), UNTRACKED);

    const extInput = screen.getByLabelText('External account name');
    expect(extInput).toHaveAttribute('maxLength', '120');
    await user.type(extInput, 'Zerodha 123');
    // Typing digits in the external account input must not trigger the keypad.
    expect(amount()).toHaveTextContent('₹0');

    await tap(user, '5000');
    await user.click(screen.getByRole('button', { name: 'Save ₹5,000' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({
      description: 'Transfer to Zerodha 123',
      amount: 5000,
      type: 'TRANSFER',
      date: getISTDateKey(new Date()),
      bankAccountId: 'acc-1',
      untrackedAccount: true,
      transferExternalAccount: 'Zerodha 123',
    });
    expect(posts[0].body.transferToAccountId).toBeUndefined();
    // External name resets on save so the next transfer doesn't inherit it silently.
    expect(screen.getByLabelText('External account name')).toHaveValue('');
  });

  it('supports incoming one-sided transfer from an untracked account and blocks selecting UNTRACKED on both sides', async () => {
    const { user, posts } = setup({ accounts: TWO_ACCOUNTS });
    await screen.findByRole('heading', { name: 'New entry' });
    await user.click(screen.getByRole('button', { name: 'Transfer' }));
    await waitFor(() => expect(within(screen.getByLabelText('From')).getAllByRole('option')).toHaveLength(4));

    // Pick To = UNTRACKED first, then switch From = UNTRACKED: To must clear and hide UNTRACKED.
    await user.selectOptions(screen.getByLabelText('To'), UNTRACKED);
    await user.selectOptions(screen.getByLabelText('From'), UNTRACKED);
    expect(screen.getByLabelText('To')).toHaveValue('');
    expect(within(screen.getByLabelText('To')).queryByRole('option', { name: /Untracked/i })).toBeNull();

    await tap(user, '12000');
    const save = screen.getByRole('button', { name: 'Save ₹12,000' });
    expect(save).toBeDisabled();

    await user.selectOptions(screen.getByLabelText('To'), 'acc-2');
    await user.type(screen.getByLabelText('External account name'), '   ');
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({
      description: 'Transfer from external account',
      amount: 12000,
      type: 'TRANSFER',
      date: getISTDateKey(new Date()),
      transferToAccountId: 'acc-2',
      untrackedAccount: true,
    });
    expect(posts[0].body.bankAccountId).toBeUndefined();
    expect(posts[0].body.transferExternalAccount).toBeUndefined();
  });

  it('scrubs UNTRACKED and external account name when switching away from Transfer, changing member, or picking tracked accounts', async () => {
    const { user, posts } = setup({ accounts: TWO_ACCOUNTS });
    await screen.findByRole('heading', { name: 'New entry' });
    await user.click(screen.getByRole('button', { name: 'Transfer' }));
    await waitFor(() => expect(within(screen.getByLabelText('From')).getAllByRole('option')).toHaveLength(4));

    // Switch back from UNTRACKED to tracked clears external name and hides input.
    await user.selectOptions(screen.getByLabelText('From'), 'acc-1');
    await user.selectOptions(screen.getByLabelText('To'), UNTRACKED);
    await user.type(screen.getByLabelText('External account name'), 'Zerodha');
    await user.selectOptions(screen.getByLabelText('To'), 'acc-2');
    expect(screen.queryByLabelText('External account name')).toBeNull();

    // Switching For member resets external name along with accounts.
    await user.selectOptions(screen.getByLabelText('To'), UNTRACKED);
    await user.type(screen.getByLabelText('External account name'), 'Wise');
    const forGroup = await screen.findByRole('group', { name: 'For' });
    await user.click(within(forGroup).getByRole('button', { name: 'Ravi' }));
    expect(screen.queryByLabelText('External account name')).toBeNull();

    // Switching Transfer -> Expense scrubs From = UNTRACKED so Expense never submits the sentinel.
    await user.selectOptions(screen.getByLabelText('From'), UNTRACKED);
    await user.type(screen.getByLabelText('External account name'), 'Foreign bank');
    await user.click(screen.getByRole('button', { name: 'Expense' }));
    expect(screen.getByLabelText('From')).toHaveValue('');
    expect(screen.queryByLabelText('External account name')).toBeNull();

    await tap(user, '250');
    await user.click(screen.getByRole('button', { name: 'Save ₹250' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body.bankAccountId).toBeUndefined();
    expect(posts[0].body.untrackedAccount).toBeUndefined();
    expect(posts[0].body.transferExternalAccount).toBeUndefined();
  });

  it('an admin can add for another member: their accounts, and targetUserId on the save', async () => {
    const { user, posts, accountRequests } = setup();
    const forGroup = await screen.findByRole('group', { name: 'For' });
    expect(within(forGroup).getAllByRole('button').map((r) => r.textContent)).toEqual(['Me', 'Ravi']);
    expect(within(forGroup).getByRole('button', { name: 'Me' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(forGroup).getByRole('button', { name: 'Ravi' }));
    await waitFor(() => expect(accountRequests).toContain('u-member'));
    await tap(user, '99');
    await user.click(screen.getByRole('button', { name: 'Save ₹99' }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].params.get('targetUserId')).toBe('u-member');
  });

  it('a member adds only for themselves: no For choice', async () => {
    setup({ user: MEMBER_USER });
    await screen.findByRole('button', { name: 'Food' });
    expect(screen.queryByRole('group', { name: 'For' })).toBeNull();
  });

  it('takes digits from a keyboard too, but not while typing in a field', async () => {
    const { user } = setup();
    await screen.findByRole('heading', { name: 'New entry' });
    await user.keyboard('12{Backspace}5');
    expect(amount()).toHaveTextContent('₹15');

    await user.click(screen.getByLabelText('What was it for'));
    await user.keyboard('7');
    expect(amount()).toHaveTextContent('₹15');
    expect(screen.getByLabelText('What was it for')).toHaveValue('7');
  });

  it('the type, category and person choices are toggle buttons, and a category can be unpicked', async () => {
    const { user } = setup();
    const food = await screen.findByRole('button', { name: 'Food' });
    expect(screen.getByRole('button', { name: 'Expense' })).toHaveAttribute('aria-pressed', 'true');
    expect(food).toHaveAttribute('aria-pressed', 'false');
    await user.click(food);
    expect(food).toHaveAttribute('aria-pressed', 'true');
    await user.click(food);
    expect(food).toHaveAttribute('aria-pressed', 'false');
  });

  it('Enter saves once an amount is in, and tapping the keypad does not steal focus', async () => {
    const { user, posts } = setup();
    await screen.findByRole('heading', { name: 'New entry' });
    await user.keyboard('{Enter}');
    expect(posts).toHaveLength(0);

    await tap(user, '25');
    // Focus stayed off the keypad, so Enter does not also press the last digit again.
    expect(document.activeElement).not.toHaveAttribute('aria-label', '5');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body.amount).toBe(25);
  });

  it('ignores keys while an input method is composing', async () => {
    setup();
    await screen.findByRole('heading', { name: 'New entry' });
    fireEvent.keyDown(window, { key: '5', isComposing: true });
    expect(amount()).toHaveTextContent('₹0');
  });

  it('caps the note at 500 characters', async () => {
    setup();
    expect(await screen.findByLabelText('What was it for')).toHaveAttribute('maxLength', '500');
  });

  it('Close goes home when the page was opened directly, even after another site in the tab', async () => {
    // The browser tab has history from elsewhere, but none inside the app.
    window.history.pushState({}, '', window.location.href);
    const { user } = setup();
    await screen.findByRole('heading', { name: 'New entry' });
    expect(screen.getByTestId('where')).toHaveTextContent('/quick-add');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/);
  });

  it('picks another date from the date button', async () => {
    const { user, posts } = setup();
    await screen.findByRole('heading', { name: 'New entry' });
    expect(screen.getByText('Today')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-04-02' } });
    expect(screen.getByText('2 Apr')).toBeInTheDocument();
    await tap(user, '10');
    await user.click(screen.getByRole('button', { name: /^Save ₹10/ }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body.date).toBe('2026-04-02');
  });
});
