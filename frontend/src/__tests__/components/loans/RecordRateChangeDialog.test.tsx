/**
 * RecordRateChangeDialog — Loan with today's rate chips, the New rate slider, Effective
 * from, Why, Fee, "What should change?", and the server's preview of what saving does.
 */
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { RecordRateChangeDialog } from '@/components/loans/RecordRateChangeDialog';
import type { Loan } from '@/api/loans';
import { toDateInputValue, addMonths, formatDate } from '@/lib/dateFormat';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';

failOnConsoleError();

const SBI: Loan = {
  id: 'l-1', userId: 'u-admin', lenderName: 'SBI', loanType: 'HOME',
  principalAmount: 5000000, outstandingBalance: 3820000, interestRate: 8.5, emiAmount: 42850,
  emiDate: 5, tenureMonths: 240, disbursementDate: '2018-10-01T00:00:00.000Z', endDate: '2038-10-05T00:00:00.000Z',
  isTaxDeductible: true, section24bEligible: true, prepaymentChargesAmount: 0,
  rateType: 'FLOATING', rateBenchmark: 'REPO', rateSpread: 2.75, rateChangeAdjust: null,
};
const CAR: Loan = {
  ...SBI, id: 'l-2', lenderName: 'HDFC', loanType: 'AUTO', outstandingBalance: 400000, interestRate: 9.25,
  emiAmount: 15000, rateType: 'FIXED', rateBenchmark: null, rateSpread: null, rateChangeAdjust: 'KEEP_TENURE',
};

const KEEP_EMI_PLAN = {
  ok: true, waits: false, currentEndDate: '2038-10-05T00:00:00.000Z',
  newEmi: 42850, newTenureMonths: 247, newEndDate: '2039-05-05T00:00:00.000Z',
  remainingBefore: 142, remainingAfter: 149, interestBefore: 2264000, interestAfter: 2564000,
};
const KEEP_TENURE_PLAN = { ...KEEP_EMI_PLAN, newEmi: 43900, newTenureMonths: 240, newEndDate: '2038-10-05T00:00:00.000Z' };


function setup({ loans = [SBI, CAR], preview, record }: {
  loans?: Loan[];
  preview?: (body: any) => Response;
  record?: (body: any) => Response;
} = {}) {
  const seen: { previews: any[]; record?: any } = { previews: [] };
  const onClose = vi.fn();
  const r = renderPage(<RecordRateChangeDialog loans={loans} initialLoanId="l-1" onClose={onClose} />, {
    route: '/loans',
    handlers: [
      http.post(url('/loans/:id/rate-changes/preview'), async ({ request }) => {
        const body = await request.json();
        seen.previews.push(body);
        return preview ? preview(body) : HttpResponse.json({ data: (body as any).adjust === 'KEEP_TENURE' ? KEEP_TENURE_PLAN : KEEP_EMI_PLAN });
      }),
      http.post(url('/loans/:id/rate-changes'), async ({ request }) => {
        seen.record = await request.json();
        return record ? record(seen.record) : HttpResponse.json({ data: { change: { id: 'rc-1', newRate: 8.75 }, loan: SBI } }, { status: 201 });
      }),
    ],
  });
  return { ...r, seen, onClose };
}

const slider = () => screen.getByLabelText('New rate') as HTMLInputElement;
const saveButton = () => screen.getByRole('button', { name: 'Save new rate' });
const moveTo = (rate: number) => fireEvent.change(slider(), { target: { value: String(rate) } });

describe('RecordRateChangeDialog', () => {
  it('names the loan with what is left, and shows its rate and terms as chips', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Record rate change' })).toBeInTheDocument();
    expect(screen.getByText('Recorded from the date it applies')).toBeInTheDocument();
    expect((screen.getByLabelText(/^Loan/) as HTMLSelectElement).selectedOptions[0].textContent)
      .toBe('SBI home loan · ₹38,20,000 left');
    const chips = within(screen.getByRole('list', { name: "Today's rate" }));
    expect(chips.getByText('Now 8.50%')).toBeInTheDocument();
    expect(chips.getByText('Floating · repo-linked')).toBeInTheDocument();
    expect(chips.getByText('Repo + 2.75%')).toBeInTheDocument();
  });

  it('starts at today’s rate: nothing to save, and no preview asked for', async () => {
    const { seen } = setup();
    expect(slider().value).toBe('8.5');
    expect(screen.getByText('No change')).toBeInTheDocument();
    expect(screen.getByText(/select a new rate/i)).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(seen.previews).toHaveLength(0);
  });

  it('reaches 3% either side in 0.05 steps, and says the change to a screen reader', () => {
    setup();
    expect(slider()).toHaveAttribute('min', '5.5');
    expect(slider()).toHaveAttribute('max', '11.5');
    expect(slider()).toHaveAttribute('step', '0.05');
    moveTo(8.75);
    expect(slider()).toHaveAttribute('aria-valuetext', '8.75%, +0.25% from 8.50%');
    expect(screen.getByText('8.75%')).toBeInTheDocument();
    expect(screen.getByText('+0.25%')).toBeInTheDocument();
    moveTo(8.25);
    expect(screen.getByText('−0.25%')).toBeInTheDocument();
  });

  it('keeps the EMI by default and shows the new end date, against the old one', async () => {
    const { seen } = setup();
    moveTo(8.75);
    expect(await screen.findByText('Loan now ends')).toBeInTheDocument();
    expect(screen.getByText('May 2039')).toBeInTheDocument();
    expect(screen.getByText('Compared with Oct 2038')).toBeInTheDocument();
    expect(screen.getByText('7 months later')).toBeInTheDocument();
    expect(screen.getByText('₹25,64,000')).toBeInTheDocument();
    expect(seen.previews.at(-1)).toEqual({ newRate: 8.75, effectiveFrom: toDateInputValue(new Date()), adjust: 'KEEP_EMI' });
    await waitFor(() => expect(saveButton()).toBeEnabled());
  });

  it('a lower rate at the same EMI ends sooner', async () => {
    setup({ preview: () => HttpResponse.json({ data: { ...KEEP_EMI_PLAN, newEndDate: '2038-06-05T00:00:00.000Z' } }) });
    moveTo(8.25);
    expect(await screen.findByText('4 months sooner')).toBeInTheDocument();
  });

  it('an end date in the same month says so', async () => {
    setup({ preview: () => HttpResponse.json({ data: { ...KEEP_EMI_PLAN, newEndDate: KEEP_EMI_PLAN.currentEndDate } }) });
    moveTo(8.55);
    expect(await screen.findByText('Same month')).toBeInTheDocument();
  });

  it('keeping the end date shows the new EMI and how much it moves', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    moveTo(8.75);
    await user.click(screen.getByRole('button', { name: 'Keep end date, change EMI' }));
    expect(await screen.findByText('New EMI')).toBeInTheDocument();
    expect(screen.getByText('₹43,900')).toBeInTheDocument();
    expect(screen.getByText('+₹1,050 a month')).toBeInTheDocument();
    expect(screen.getByText('Oct 2038')).toBeInTheDocument();
    await waitFor(() => expect(seen.previews.at(-1).adjust).toBe('KEEP_TENURE'));
  });

  it('a lower EMI shows the saving with a minus sign', async () => {
    const user = userEvent.setup();
    setup({ preview: () => HttpResponse.json({ data: { ...KEEP_TENURE_PLAN, newEmi: 42000 } }) });
    moveTo(8.25);
    await user.click(screen.getByRole('button', { name: 'Keep end date, change EMI' }));
    expect(await screen.findByText('−₹850 a month')).toBeInTheDocument();
  });

  it('defaults "What should change?" to what the loan says, and resets per loan', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByRole('button', { name: 'Keep EMI, change end date' })).toHaveAttribute('aria-pressed', 'true');
    await user.selectOptions(screen.getByLabelText(/^Loan/), 'l-2');
    expect(screen.getByRole('button', { name: 'Keep end date, change EMI' })).toHaveAttribute('aria-pressed', 'true');
    expect(slider().value).toBe('9.25');
    expect(screen.getByText('Now 9.25%')).toBeInTheDocument();
    expect(screen.getByText('Fixed')).toBeInTheDocument();
  });

  it('warns in red when the EMI would no longer cover the interest, and will not save', async () => {
    setup({
      preview: () => HttpResponse.json({ data: { ok: false, waits: false, reason: 'EMI_TOO_LOW', message: 'At this rate the EMI no longer covers the interest. Ask the bank to raise the EMI instead.' } }),
    });
    moveTo(11.5);
    expect(await screen.findByRole('alert')).toHaveTextContent(/no longer covers the interest/);
    expect(saveButton()).toBeDisabled();
  });

  it('shows why the server refused the preview', async () => {
    setup({ preview: () => HttpResponse.json({ message: 'The new rate cannot start before the latest rate change' }, { status: 422 }) });
    moveTo(9);
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot start before the latest rate change');
    expect(saveButton()).toBeDisabled();
  });

  it('a later date is saved pending: the preview says it is worked out again on the day', async () => {
    const user = userEvent.setup();
    const later = toDateInputValue(addMonths(new Date(), 1)!);
    const { seen, onClose } = setup({ preview: () => HttpResponse.json({ data: { ...KEEP_EMI_PLAN, waits: true } }) });
    moveTo(8.75);
    fireEvent.change(screen.getByLabelText(/^Effective from/), { target: { value: later } });
    const day = formatDate(new Date(`${later}T00:00:00`));
    expect(await screen.findByText(`Based on current balance; recalculated on ${day}.`)).toBeInTheDocument();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.record.effectiveFrom).toBe(later);
    expect(await screen.findByText(`New rate saved (effective ${day})`)).toBeInTheDocument();
  });

  it('saves the rate, date, reason, mode and fee, then closes', async () => {
    const user = userEvent.setup();
    const { seen, onClose, queryClient } = setup();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    moveTo(8.75);
    await user.selectOptions(screen.getByLabelText('Why it changed'), 'SPREAD_CHANGED');
    await user.type(screen.getByLabelText(/^Fee paid/), '5000');
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.record).toEqual({
      newRate: 8.75, effectiveFrom: toDateInputValue(new Date()), reason: 'SPREAD_CHANGED', adjust: 'KEEP_EMI', feeAmount: 5000,
    });
    expect(screen.getByText('New rate saved')).toBeInTheDocument();
    const keys = invalidate.mock.calls.map((c) => (c[0] as any).queryKey);
    expect(keys).toEqual(expect.arrayContaining([['loans'], ['loan-amort', 'l-1'], ['loan-rate-changes', 'l-1'], ['transactions'],
      // The fee leaves the EMI account and counts toward budgets.
      ['accounts'], ['budgets'], ['budgets-actuals'], ['dashboard']]));
  });

  it('sends no fee when none was paid', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    moveTo(9);
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.record.feeAmount).toBeNull();
  });

  it('will not save a fee that is not a number', async () => {
    const user = userEvent.setup();
    setup();
    moveTo(9);
    await user.type(screen.getByLabelText(/^Fee paid/), 'abc');
    expect(screen.getByText('Enter the fee in rupees')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('keeps the dialog open and says why when saving fails', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ record: () => HttpResponse.json({ message: 'A rate change is already waiting on this loan' }, { status: 409 }) });
    moveTo(9);
    await waitFor(() => expect(saveButton()).toBeEnabled());
    await user.click(saveButton());
    expect((await screen.findAllByText('A rate change is already waiting on this loan')).length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Cancel closes without saving', async () => {
    const user = userEvent.setup();
    const { onClose, seen } = setup();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
    expect(seen.record).toBeUndefined();
  });

  it('prefills initialRate and initialAdjust when initialLoanId matches, and ignores them on fallback', async () => {
    const seen: any[] = [];
    renderPage(
      <RecordRateChangeDialog
        loans={[SBI, CAR]}
        initialLoanId="l-1"
        initialRate={9.25}
        initialAdjust="KEEP_TENURE"
        onClose={vi.fn()}
      />,
      {
        route: '/loans',
        handlers: [
          http.post(url('/loans/:id/rate-changes/preview'), async ({ request }) => {
            seen.push(await request.json());
            return HttpResponse.json({ data: KEEP_TENURE_PLAN });
          }),
        ],
      },
    );
    expect(slider()).toHaveValue('9.25');
    expect(screen.getByRole('button', { name: 'Keep end date, change EMI' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(seen[0]).toMatchObject({ newRate: 9.25, adjust: 'KEEP_TENURE' }));
  });

  it('ignores initialRate and initialAdjust when initialLoanId is missing or falls back to another loan', () => {
    const { unmount } = renderPage(
      <RecordRateChangeDialog
        loans={[CAR]}
        initialLoanId="l-missing"
        initialRate={7.0}
        initialAdjust="KEEP_EMI"
        onClose={vi.fn()}
      />,
      { route: '/loans', handlers: [] },
    );
    expect(slider()).toHaveValue('9.25');
    expect(screen.getByRole('button', { name: 'Keep end date, change EMI' })).toHaveAttribute('aria-pressed', 'true');
    unmount();

    renderPage(
      <RecordRateChangeDialog
        loans={[CAR]}
        initialRate={7.0}
        initialAdjust="KEEP_EMI"
        onClose={vi.fn()}
      />,
      { route: '/loans', handlers: [] },
    );
    expect(slider()).toHaveValue('9.25');
    expect(screen.getByRole('button', { name: 'Keep end date, change EMI' })).toHaveAttribute('aria-pressed', 'true');
  });
});
