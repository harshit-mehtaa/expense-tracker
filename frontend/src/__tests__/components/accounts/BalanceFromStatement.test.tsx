import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { renderPage } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { BalanceFromStatement } from '@/components/accounts/BalanceFromStatement';

const ACCOUNT = { id: 'acc-1', bankName: 'ICICI', accountType: 'SAVINGS', openingBalance: null, openingBalanceDate: null };
const RESULT = {
  currentBalance: '37177.13',
  derivedOpeningBalance: '12056172.57',
  derivedOpeningBalanceDate: '2026-03-31T18:30:00.000Z',
  statementBalanceDate: '2026-11-29T18:30:00.000Z',
};

function capture() {
  const bodies: unknown[] = [];
  const handler = http.put(url('/accounts/acc-1/balance-as-of'), async ({ request }) => {
    bodies.push(await request.json());
    return HttpResponse.json({ data: RESULT });
  });
  return { bodies, handler };
}

describe('BalanceFromStatement', () => {
  it('sends the statement balance and date, then says what opening balance it recorded', async () => {
    const { bodies, handler } = capture();
    const onSaved = vi.fn();
    renderPage(<BalanceFromStatement account={ACCOUNT} defaultAsOf="2026-11-30" onSaved={onSaved} />, { handlers: [handler] });
    const user = userEvent.setup();
    expect(screen.getByLabelText('Statement date')).toHaveValue('2026-11-30');
    await user.type(screen.getByLabelText('Statement balance'), '37177.13');
    await user.click(screen.getByRole('button', { name: 'Set balance' }));
    const status = await screen.findByRole('status', { name: 'Statement balance' });
    expect(status).toHaveTextContent('Opening balance set to ₹1,20,56,172.57 on 01/04/2026');
    expect(status).toHaveTextContent('Balance now ₹37,177.13');
    expect(status).toHaveTextContent('dated on or before 30/11/2026 are already reflected in the statement balance');
    expect(bodies).toEqual([{ balance: 37177.13, asOf: '2026-11-30' }]);
    expect(onSaved).toHaveBeenCalledWith(RESULT);
  });

  it('defaults the date to today and never past it', () => {
    renderPage(<BalanceFromStatement account={ACCOUNT} defaultAsOf="2999-01-01" />);
    const date = screen.getByLabelText('Statement date') as HTMLInputElement;
    expect(date.value).toBe(date.max);
    expect(date.max).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('keeps Set balance disabled until a balance is entered', async () => {
    renderPage(<BalanceFromStatement account={ACCOUNT} />);
    const button = screen.getByRole('button', { name: 'Set balance' });
    expect(button).toBeDisabled();
    await userEvent.setup().type(screen.getByLabelText('Statement balance'), '0');
    expect(button).toBeEnabled();
  });

  it('sends a card amount due as a negative balance, and a credit as positive', async () => {
    const { bodies, handler } = capture();
    const card = { ...ACCOUNT, accountType: 'CREDIT_CARD' };
    const user = userEvent.setup();
    const { unmount } = renderPage(<BalanceFromStatement account={card} defaultAsOf="2026-11-30" />, { handlers: [handler] });
    expect(screen.getByText('Amount due on the statement')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Statement balance'), '5000');
    await user.click(screen.getByRole('button', { name: 'Set balance' }));
    await screen.findByRole('status');
    unmount();

    renderPage(<BalanceFromStatement account={card} defaultAsOf="2026-11-30" />, { handlers: [handler] });
    await user.type(screen.getByLabelText('Statement balance'), '200');
    await user.click(screen.getByRole('checkbox', { name: /in credit/i }));
    await user.click(screen.getByRole('button', { name: 'Set balance' }));
    await screen.findByRole('status');
    expect(bodies).toEqual([{ balance: -5000, asOf: '2026-11-30' }, { balance: 200, asOf: '2026-11-30' }]);
  });

  it('leaves an account that already has an opening balance alone, pointing at Reconcile', () => {
    renderPage(
      <BalanceFromStatement account={{ ...ACCOUNT, openingBalance: '50000', openingBalanceDate: '2026-03-31T18:30:00.000Z' }} />,
    );
    const note = screen.getByRole('note', { name: 'Statement balance' });
    expect(note).toHaveTextContent('ICICI already starts from an opening balance of ₹50,000.00 on 01/04/2026');
    expect(note).toHaveTextContent(/use Reconcile/);
    expect(screen.queryByRole('button', { name: 'Set balance' })).toBeNull();
  });

  it('offers another statement for an account whose balance already came from one', async () => {
    const { bodies, handler } = capture();
    renderPage(<BalanceFromStatement
      account={{ ...ACCOUNT, openingBalance: '157177.13', openingBalanceDate: '2026-03-31T18:30:00.000Z', statementBalance: '37177.13', statementBalanceDate: '2026-10-30T18:30:00.000Z' }}
      defaultAsOf="2026-11-30"
    />, { handlers: [handler] });
    expect(screen.getByText(/Currently set from a statement: ₹37,177.13 on 31\/10\/2026\. Entering another statement's figure replaces it/)).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Statement balance'), '900');
    await user.click(screen.getByRole('button', { name: 'Set balance' }));
    await screen.findByRole('status', { name: 'Statement balance' });
    expect(bodies).toEqual([{ balance: 900, asOf: '2026-11-30' }]);
  });

  it('stays on the form when the server refuses, so the figure can be corrected', async () => {
    renderPage(<BalanceFromStatement account={ACCOUNT} defaultAsOf="2026-11-30" />, {
      handlers: [http.put(url('/accounts/acc-1/balance-as-of'), () =>
        HttpResponse.json({ success: false, message: 'This account already starts from…' }, { status: 409 }))],
    });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Statement balance'), '100');
    await user.click(screen.getByRole('button', { name: 'Set balance' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Set balance' })).toBeEnabled());
    expect(screen.queryByRole('status', { name: 'Statement balance' })).toBeNull();
    expect(screen.getByLabelText('Statement balance')).toHaveValue(100);
    expect(screen.getByRole('alert')).toHaveTextContent('This account already starts from…');
  });

  it('refreshes the account list after a refusal, so a stale form gives way to the note', async () => {
    const { queryClient } = renderPage(<BalanceFromStatement account={ACCOUNT} defaultAsOf="2026-11-30" />, {
      handlers: [http.put(url('/accounts/acc-1/balance-as-of'), () => HttpResponse.json({}, { status: 409 }))],
    });
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Statement balance'), '100');
    await user.click(screen.getByRole('button', { name: 'Set balance' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['accounts'] }));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not set the balance');
  });

  it('uses a past default date as given', () => {
    renderPage(<BalanceFromStatement account={ACCOUNT} defaultAsOf="2026-06-30" />);
    expect(screen.getByLabelText('Statement date')).toHaveValue('2026-06-30');
  });
});
