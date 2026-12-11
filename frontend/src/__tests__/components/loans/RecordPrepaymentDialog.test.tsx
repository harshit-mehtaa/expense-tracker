/**
 * RecordPrepaymentDialog — one form: Loan, Amount, Paid on, Paid from, Prepayment
 * charge, "Finish sooner / Lower the EMI", and the server's live preview of what
 * recording does.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { RecordPrepaymentDialog } from '@/components/loans/RecordPrepaymentDialog';
import type { Loan } from '@/api/loans';
import { toDateInputValue } from '@/lib/dateFormat';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';

failOnConsoleError();

const SBI: Loan = {
  id: 'l-1', userId: 'u-admin', lenderName: 'SBI', loanType: 'HOME',
  principalAmount: 5000000, outstandingBalance: 3820000, interestRate: 8.5, emiAmount: 42850,
  emiDate: 5, tenureMonths: 240, disbursementDate: '2018-10-01T00:00:00.000Z', endDate: '2038-10-05T00:00:00.000Z',
  isTaxDeductible: true, section24bEligible: true, prepaymentChargesAmount: 0, bankAccountId: 'acc-2',
};
const CAR: Loan = { ...SBI, id: 'l-2', lenderName: 'HDFC', loanType: 'AUTO', outstandingBalance: 400000, bankAccountId: null };

const ACCOUNTS = [
  { id: 'acc-1', bankName: 'HDFC Bank', accountType: 'SAVINGS', accountNumberLast4: '7730' },
  { id: 'acc-2', bankName: 'SBI', accountType: 'SAVINGS', accountNumberLast4: '1188' },
];

const TENURE_PLAN = {
  newEmi: 42850, newTenureMonths: 211, newEndDate: '2036-05-05T00:00:00.000Z',
  remainingBefore: 142, remainingAfter: 113, interestBefore: 2264000, interestAfter: 1535582, closes: false,
};
const EMI_PLAN = { ...TENURE_PLAN, newEmi: 37240, newTenureMonths: 240, newEndDate: '2038-10-05T00:00:00.000Z', interestAfter: 1900000 };

function setup({ loans = [SBI, CAR], preview, record, initialAmount }: {
  loans?: Loan[];
  preview?: (body: any) => Response;
  record?: (body: any) => Response;
  initialAmount?: number;
} = {}) {
  const seen: { previews: any[]; record?: any; accountParams: string[] } = { previews: [], accountParams: [] };
  const onClose = vi.fn();
  const r = renderPage(
    <RecordPrepaymentDialog loans={loans} initialLoanId="l-1" initialAmount={initialAmount} onClose={onClose} />,
    {
      route: '/loans',
      handlers: [
        http.get(url('/accounts'), ({ request }) => {
          seen.accountParams.push(new URL(request.url).searchParams.get('userId') ?? '');
          return HttpResponse.json({ data: ACCOUNTS });
        }),
        http.post(url('/loans/:id/prepayments/preview'), async ({ request }) => {
          const body = await request.json();
          seen.previews.push(body);
          return preview ? preview(body) : HttpResponse.json({ data: (body as any).mode === 'reduce_emi' ? EMI_PLAN : TENURE_PLAN });
        }),
        http.post(url('/loans/:id/prepayments'), async ({ request }) => {
          seen.record = await request.json();
          return record ? record(seen.record) : HttpResponse.json({ data: { transaction: {}, prepayment: { id: 'p-1' }, loan: SBI } }, { status: 201 });
        }),
      ],
    },
  );
  return { ...r, seen, onClose };
}

const amount = () => screen.getByLabelText(/^Amount/);
const recordButton = () => screen.getByRole('button', { name: 'Record prepayment' });

describe('RecordPrepaymentDialog', () => {
  it('is one form: loan with what is left, amount, date, account and charge', async () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Record prepayment' })).toBeInTheDocument();
    expect(screen.getByText('Part-payment towards a loan')).toBeInTheDocument();
    expect((screen.getByLabelText(/^Loan/) as HTMLSelectElement).selectedOptions[0].textContent).toBe('SBI home loan · ₹38,20,000 left');
    expect(amount()).toHaveFocus();
    expect((screen.getByLabelText(/^Paid on/) as HTMLInputElement).value).toBe(toDateInputValue(new Date()));
    expect(screen.getByLabelText(/^Prepayment charge/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Finish sooner' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Tell your bank which option you chose; we update the schedule to match.')).toBeInTheDocument();
    expect(recordButton()).toBeDisabled();
  });

  it('offers the loan owner’s accounts, starting from the one its EMIs are paid from', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await screen.findByRole('option', { name: /HDFC Bank/ });
    expect((screen.getByLabelText('Paid from') as HTMLSelectElement).value).toBe('acc-2');
    expect(seen.accountParams[0]).toBe('u-admin');
    await user.selectOptions(screen.getByLabelText(/^Loan/), 'l-2');
    expect((screen.getByLabelText('Paid from') as HTMLSelectElement).value).toBe('');
  });

  it('finishing sooner shows the interest saved, the new end date, and the EMI that stays', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.type(amount(), '500000');
    expect(await screen.findByText('₹7,28,418')).toBeInTheDocument();
    expect(screen.getByText('New end date')).toBeInTheDocument();
    expect(screen.getByText('May 2036')).toBeInTheDocument();
    expect(screen.getByText('EMI stays')).toBeInTheDocument();
    expect(screen.getByText('₹42,850')).toBeInTheDocument();
    expect(seen.previews.at(-1)).toEqual({ amount: 500000, mode: 'reduce_tenure' });
  });

  it('lowering the EMI shows the new EMI and the end date that stays', async () => {
    const user = userEvent.setup();
    const { seen } = setup({ initialAmount: 500000 });
    await user.click(screen.getByRole('button', { name: 'Lower the EMI' }));
    expect(await screen.findByText('New EMI')).toBeInTheDocument();
    expect(screen.getByText('₹37,240')).toBeInTheDocument();
    expect(screen.getByText('Still ends')).toBeInTheDocument();
    expect(screen.getByText('Oct 2038')).toBeInTheDocument();
    await waitFor(() => expect(seen.previews.at(-1).mode).toBe('reduce_emi'));
  });

  it('says when the payment clears the loan', async () => {
    setup({ initialAmount: 3820000, preview: () => HttpResponse.json({ data: { ...TENURE_PLAN, interestAfter: 0, closes: true } }) });
    expect(await screen.findByText('Paid off')).toBeInTheDocument();
  });

  it('shows the server’s reason, in red, when it cannot be done', async () => {
    setup({ initialAmount: 9000000, preview: () => HttpResponse.json({ message: 'Payment amount exceeds outstanding loan balance' }, { status: 400 }) });
    expect(await screen.findByRole('alert')).toHaveTextContent('exceeds outstanding loan balance');
    expect(recordButton()).toBeDisabled();
  });

  it('asks for no preview without an amount', async () => {
    const { seen } = setup();
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(seen.previews).toHaveLength(0);
    expect(screen.queryByRole('region', { name: 'What this does' })).not.toBeInTheDocument();
  });

  it('records the amount, date, mode, account and charge, then closes', async () => {
    const user = userEvent.setup();
    const { seen, onClose, queryClient } = setup({ initialAmount: 500000 });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await screen.findByRole('option', { name: /HDFC Bank/ });
    await user.selectOptions(screen.getByLabelText('Paid from'), 'acc-1');
    fireEvent.change(screen.getByLabelText(/^Paid on/), { target: { value: '2026-12-05' } });
    await user.type(screen.getByLabelText(/^Prepayment charge/), '2000');
    await user.click(screen.getByRole('button', { name: 'Lower the EMI' }));
    await waitFor(() => expect(recordButton()).toBeEnabled());
    await user.click(recordButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.record).toEqual({
      amount: 500000, date: '2026-12-05', mode: 'reduce_emi', bankAccountId: 'acc-1', chargeAmount: 2000,
    });
    expect(screen.getByText('Prepayment recorded')).toBeInTheDocument();
    const keys = invalidate.mock.calls.map((c) => (c[0] as any).queryKey);
    expect(keys).toEqual(expect.arrayContaining([['loans'], ['loan-amort', 'l-1'], ['loan-prepayments', 'l-1'], ['transactions'],
      // Assets show each secured loan's balance; the payment is an expense budgets count.
      ['assets'], ['accounts'], ['budgets'], ['budgets-actuals'], ['dashboard']]));
  });

  it('sends no account and no charge when none was given', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup({ loans: [CAR], initialAmount: 100000 });
    await waitFor(() => expect(recordButton()).toBeEnabled());
    await user.click(recordButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.record).toMatchObject({ bankAccountId: null, chargeAmount: null });
  });

  it('will not record a charge that is not a number', async () => {
    const user = userEvent.setup();
    setup({ initialAmount: 500000 });
    await user.type(screen.getByLabelText(/^Prepayment charge/), 'x');
    expect(screen.getByText('Enter the charge in rupees')).toBeInTheDocument();
    expect(recordButton()).toBeDisabled();
  });

  it('keeps the dialog open and says why when recording fails', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({
      initialAmount: 500000,
      record: () => HttpResponse.json({ message: 'A prepayment cannot be dated in the future' }, { status: 422 }),
    });
    await waitFor(() => expect(recordButton()).toBeEnabled());
    await user.click(recordButton());
    expect((await screen.findAllByText('A prepayment cannot be dated in the future')).length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();
  });
});
