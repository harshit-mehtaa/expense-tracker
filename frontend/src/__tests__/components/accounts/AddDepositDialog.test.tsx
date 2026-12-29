/**
 * AddDepositDialog — FD or RD, holder, amount, rate, tenure and start; the maturity is
 * worked out as you type, and a nominee is recorded once the deposit is saved.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { AddDepositDialog } from '@/components/accounts/AddDepositDialog';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { MEMBER_USER } from '../../support/fixtures';

failOnConsoleError();

const MEMBERS = [{ id: 'u-admin', name: 'Asha' }, { id: 'u-member', name: 'Ravi' }, { id: 'u-3', name: 'Meera' }];

function setup({ user, targetUserId, fail, failNominee }: { user?: typeof MEMBER_USER; targetUserId?: string; fail?: 'refused' | 'network'; failNominee?: boolean } = {}) {
  const seen: { fd?: any; rd?: any; params?: URLSearchParams; nomination?: { path: string; body: any }; accountParams: string[] } = { accountParams: [] };
  const onClose = vi.fn();
  const created = (kind: 'fd' | 'rd') => async ({ request }: { request: Request }) => {
    if (fail === 'network') return HttpResponse.error();
    seen[kind] = await request.json();
    seen.params = new URL(request.url).searchParams;
    return fail === 'refused'
      ? HttpResponse.json({ message: 'Maturity must follow the start' }, { status: 400 })
      : HttpResponse.json({ data: { id: `${kind}-2` } }, { status: 201 });
  };
  const r = renderPage(<AddDepositDialog targetUserId={targetUserId} ownerOptions={MEMBERS} onClose={onClose} />, {
    route: '/accounts?tab=deposits',
    user,
    handlers: [
      http.get(url('/accounts'), ({ request }) => {
        const who = new URL(request.url).searchParams.get('userId') ?? '';
        seen.accountParams.push(who);
        return HttpResponse.json({ data: who === 'u-member' ? [{ bankName: 'ICICI Bank' }] : [{ bankName: 'SBI' }, { bankName: 'SBI' }, { bankName: 'HDFC Bank' }] });
      }),
      http.post(url('/investments/fd'), created('fd')),
      http.post(url('/investments/rd'), created('rd')),
      http.put(url('/nominees/:kind/:id'), async ({ request, params }) => {
        seen.nomination = { path: `${params.kind}/${params.id}`, body: await request.json() };
        return failNominee ? HttpResponse.json({ message: 'Shares must total 100' }, { status: 400 }) : new HttpResponse(null, { status: 204 });
      }),
    ],
  });
  return { ...r, seen, onClose };
}

const add = () => screen.getByRole('button', { name: 'Add deposit' });
const preview = () => screen.getByRole('status', { name: 'At maturity' });

async function fill(user: ReturnType<typeof userEvent.setup>, { amount = '5,00,000', rate = '7.10' } = {}) {
  await user.type(screen.getByLabelText(/^Bank/), 'SBI');
  await user.type(screen.getByLabelText(/^(Amount|Every month)/), amount);
  await user.type(screen.getByLabelText(/^Interest rate/), rate);
  await user.selectOptions(screen.getByLabelText(/^Tenure/), '24');
  await user.clear(screen.getByLabelText(/^Start date/));
  await user.type(screen.getByLabelText(/^Start date/), '2026-12-05');
}

describe('AddDepositDialog', () => {
  it('starts on a fixed deposit and works out what it comes to, as the mock’s ₹5,00,000 at 7.1% for two years', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByText('Maturity reminders are set automatically')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fixed deposit' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(preview()).getAllByText('—')).toHaveLength(2);
    await fill(user);
    expect(within(preview()).getByText('5 Dec 2028')).toBeInTheDocument();
    expect(within(preview()).getByText('₹5,75,571')).toBeInTheDocument();
    expect(within(preview()).getByText('₹75,571')).toBeInTheDocument();
  });

  it('an FD paying interest out earns simple interest, as the server stores it', async () => {
    const user = userEvent.setup();
    setup();
    await fill(user, { amount: '1,00,000', rate: '6' });
    await user.selectOptions(screen.getByLabelText(/^Interest paid/), 'QUARTERLY');
    expect(within(preview()).getByText('₹1,12,000')).toBeInTheDocument();
    expect(within(preview()).getByText('₹12,000')).toBeInTheDocument();
  });

  it('a member records their own FD: the dates follow the tenure and the figures it feeds refresh', async () => {
    const user = userEvent.setup();
    const { seen, onClose, queryClient } = setup({ user: MEMBER_USER });
    expect(screen.queryByLabelText(/^Holder/)).not.toBeInTheDocument();
    await fill(user);
    await user.click(screen.getByLabelText(/Tax-saver FD/));
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.fd).toEqual({
      bankName: 'SBI', interestRate: 7.1, tenureMonths: 24, startDate: '2026-12-05', maturityDate: '2028-12-05',
      status: 'ACTIVE', principalAmount: 500000, interestPayoutType: 'CUMULATIVE', isTaxSaver: true,
    });
    expect(seen.params?.get('targetUserId')).toBeNull();
    expect(seen.nomination).toBeUndefined();
    const keys = invalidate.mock.calls.map(([f]) => f?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['fds'], ['tax-80c'], ['nominees'], ['dashboard']]));
    expect(await screen.findAllByText('Deposit added')).not.toHaveLength(0);
  });

  it('an admin adds an RD for another member: a monthly amount, no payout or tax-saver choice, their banks offered', async () => {
    const user = userEvent.setup();
    const { seen, onClose, queryClient } = setup({ targetUserId: 'u-admin' });
    await user.click(screen.getByRole('button', { name: 'Recurring deposit' }));
    expect(screen.queryByLabelText(/^Interest paid/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Tax-saver FD/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/^Holder/), 'u-member');
    await waitFor(() => expect(seen.accountParams).toContain('u-member'));
    await waitFor(() => expect(document.querySelectorAll('#dep-bank-options option')).toHaveLength(1));
    expect(document.querySelector('#dep-bank-options option')).toHaveAttribute('value', 'ICICI Bank');
    await fill(user, { amount: '5000', rate: '6.5' });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.rd).toEqual({
      bankName: 'SBI', interestRate: 6.5, tenureMonths: 24, startDate: '2026-12-05', maturityDate: '2028-12-05',
      status: 'ACTIVE', monthlyInstallment: 5000,
    });
    expect(seen.params?.get('targetUserId')).toBe('u-member');
    const keys = invalidate.mock.calls.map(([f]) => f?.queryKey);
    expect(keys).toContainEqual(['rds']);
    expect(keys).not.toContainEqual(['tax-80c']);
  });

  it('offers the family but the holder as nominee, and records the pick on the new deposit', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    const nominee = screen.getByLabelText(/^Nominee/);
    await waitFor(() => expect(within(nominee).getAllByRole('option').map((o) => o.textContent)).toEqual(['None', 'Ravi', 'Meera']));
    await user.selectOptions(nominee, 'u-member');
    // Making the nominee the holder clears the nominee.
    await user.selectOptions(screen.getByLabelText(/^Holder/), 'u-member');
    expect(nominee).toHaveValue('');
    await user.selectOptions(screen.getByLabelText(/^Holder/), 'u-admin');
    await user.selectOptions(nominee, 'u-3');
    await fill(user);
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.nomination).toEqual({
      path: 'FIXED_DEPOSIT/fd-2',
      body: { status: 'SET', nominees: [{ name: 'Meera', relation: null, sharePercent: '100' }], needsUpdateReason: null, nominatedOn: null },
    });
  });

  it('an RD’s nominee goes on the RD; picking another holder keeps an unrelated nominee', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Recurring deposit' }));
    await user.selectOptions(screen.getByLabelText(/^Nominee/), 'u-3');
    await user.selectOptions(screen.getByLabelText(/^Holder/), 'u-member');
    expect(screen.getByLabelText(/^Nominee/)).toHaveValue('u-3');
    await fill(user, { amount: '5000' });
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.nomination?.path).toBe('RECURRING_DEPOSIT/rd-2');
  });

  it('when the nominee fails after the deposit saved, says so and closes rather than invite a duplicate', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ failNominee: true });
    await user.selectOptions(screen.getByLabelText(/^Nominee/), 'u-member');
    await fill(user);
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await screen.findAllByText('Deposit added, but not its nominee: Shares must total 100. Set it from Nominees.')).not.toHaveLength(0);
  });

  it('says what is missing, and refuses a rate of 100% or more', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.clear(screen.getByLabelText(/^Start date/));
    await user.click(add());
    expect(screen.getByText('Enter the bank')).toBeInTheDocument();
    expect(screen.getByText('Enter the amount')).toBeInTheDocument();
    expect(screen.getByText('Enter the rate')).toBeInTheDocument();
    expect(screen.getByText('Pick the start date')).toBeInTheDocument();
    expect(within(preview()).getAllByText('—')).toHaveLength(3);
    await user.type(screen.getByLabelText(/^Interest rate/), '120');
    expect(screen.getByText('Enter a rate below 100%')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Recurring deposit' }));
    await user.click(add());
    expect(screen.getByText('Enter the monthly amount')).toBeInTheDocument();
    expect(seen.fd).toBeUndefined();
  });

  it('keeps the dialog open and says why when the save is refused', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ fail: 'refused' });
    await fill(user);
    await user.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent('Maturity must follow the start');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('an error with no message from the server still says it was not saved', async () => {
    const user = userEvent.setup();
    setup({ fail: 'network' });
    await fill(user);
    await user.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save deposit. Try again.');
  });
});
