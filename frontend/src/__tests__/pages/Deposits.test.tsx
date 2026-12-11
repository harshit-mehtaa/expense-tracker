/**
 * Accounts & deposits › Fixed & recurring deposits (DepositsPanel). FD and RD used to be
 * tabs on Investments; the reskin files them under Accounts & deposits.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import AccountsPage from '@/pages/accounts/Accounts';
import { DepositsPanel } from '@/pages/accounts/Deposits';
import { renderPage, failOnConsoleError, SearchParamsProbe } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

const FD = {
  id: 'fd-1', bankName: 'HDFC Bank', principalAmount: '100000', maturityAmount: '110000',
  interestRate: '7.1', tenureMonths: 12, startDate: '2025-01-01', maturityDate: '2026-01-01',
  status: 'ACTIVE', interestPayoutType: 'CUMULATIVE',
};
const RD = {
  id: 'rd-1', bankName: 'ICICI Bank', monthlyInstallment: '5000', maturityAmount: '62000',
  totalDeposited: '60000', interestRate: '6.5', tenureMonths: 12, startDate: '2025-01-01',
  maturityDate: '2026-01-01', status: 'ACTIVE', installmentsPaid: 6,
};

const depositHandlers = (fds: unknown[] = [FD], rds: unknown[] = [RD]) => [
  http.get(url('/investments/fd'), () => HttpResponse.json({ data: fds })),
  http.get(url('/investments/rd'), () => HttpResponse.json({ data: rds })),
];

describe('Deposits panel', () => {
  it('lists fixed and recurring deposits under their own headings', async () => {
    renderPage(<DepositsPanel isViewingFamilyWide={false} />, { handlers: depositHandlers() });
    const fds = await screen.findByRole('region', { name: 'Fixed deposits' });
    expect(await within(fds).findByText('HDFC Bank')).toBeInTheDocument();
    const rds = screen.getByRole('region', { name: 'Recurring deposits' });
    expect(await within(rds).findByText('ICICI Bank')).toBeInTheDocument();
  });

  it('sums the running deposits and flags fixed deposits maturing within 30 days', async () => {
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    renderPage(<DepositsPanel isViewingFamilyWide={false} />, {
      handlers: depositHandlers([FD, { ...FD, id: 'fd-2', maturityDate: soon }, { ...FD, id: 'fd-3', status: 'MATURED' }]),
    });
    const summary = await screen.findByTestId('deposit-summary');
    // Two active FDs and one RD; the matured FD is left out.
    expect(summary).toHaveTextContent('3 active deposits');
    expect(summary).toHaveTextContent('2,82,000');
    expect(summary).toHaveTextContent('1 fixed deposit maturing within 30 days');
  });

  it('shows the empty states when there are none', async () => {
    renderPage(<DepositsPanel isViewingFamilyWide={false} />, { handlers: depositHandlers([], []) });
    expect(await screen.findByText('No Fixed Deposits added yet')).toBeInTheDocument();
    expect(screen.getByText('No Recurring Deposits added yet')).toBeInTheDocument();
  });

  it('offers Add FD / Add RD for one person, but not family-wide', async () => {
    const { unmount } = renderPage(<DepositsPanel isViewingFamilyWide />, { handlers: depositHandlers() });
    await screen.findByText('HDFC Bank');
    expect(screen.queryByRole('button', { name: /add fd/i })).toBeNull();
    unmount();
    renderPage(<DepositsPanel isViewingFamilyWide={false} />, { handlers: depositHandlers() });
    expect(await screen.findByRole('button', { name: /add fd/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add rd/i })).toBeInTheDocument();
  });

  it('creates an FD with the entered values, and refreshes the figures it feeds', async () => {
    const user = userEvent.setup();
    let body: any;
    const { queryClient } = renderPage(<DepositsPanel isViewingFamilyWide={false} />, {
      user: MEMBER_USER,
      handlers: [
        ...depositHandlers([]),
        http.post(url('/investments/fd'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...FD, id: 'fd-2' } });
        }),
      ],
    });
    await user.click(await screen.findByRole('button', { name: /add fd/i }));
    const dialog = screen.getByRole('dialog');
    const inputs = within(dialog).getAllByRole('textbox');
    await user.type(inputs[0], 'SBI');
    const numbers = within(dialog).getAllByRole('spinbutton');
    await user.type(numbers[0], '50000');
    await user.type(numbers[1], '7');
    await user.type(numbers[2], '12');
    const dates = dialog.querySelectorAll('input[type="date"]');
    await user.type(dates[0] as HTMLElement, '2026-01-01');
    await user.type(dates[1] as HTMLElement, '2027-01-01');
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(within(dialog).getByRole('button', { name: 'Add FD' }));
    await screen.findByRole('button', { name: /add fd/i });
    expect(body).toMatchObject({ bankName: 'SBI', principalAmount: 50000, interestRate: 7, tenureMonths: 12 });
    // A tax-saver FD counts toward 80C, and every deposit toward Home's net worth.
    const keys = invalidate.mock.calls.map(([f]) => f?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['fds'], ['tax-80c'], ['dashboard']]));
  });
});

describe('Accounts & deposits tabs', () => {
  const accountsHandlers = [http.get(url('/accounts'), () => HttpResponse.json({ data: [] })), ...depositHandlers()];

  it('is titled Accounts & deposits and opens on Accounts', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountsHandlers, user: MEMBER_USER });
    expect(await screen.findByRole('heading', { level: 1, name: 'Accounts & deposits' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Accounts' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('region', { name: 'Fixed deposits' })).toBeNull();
  });

  it('?tab=deposits opens Fixed & recurring deposits; switching back drops the param', async () => {
    const user = userEvent.setup();
    renderPage(<><AccountsPage /><SearchParamsProbe /></>, { route: '/accounts?tab=deposits', handlers: accountsHandlers, user: MEMBER_USER });
    expect(await screen.findByRole('region', { name: 'Fixed deposits' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Fixed & recurring deposits' })).toHaveAttribute('aria-selected', 'true');
    // The account actions belong to the Accounts tab.
    expect(screen.queryByRole('button', { name: /add bank account/i })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Accounts' }));
    expect(screen.getByTestId('search-params')).toHaveTextContent(/^$/);
    expect(screen.queryByRole('region', { name: 'Fixed deposits' })).toBeNull();
  });
});
