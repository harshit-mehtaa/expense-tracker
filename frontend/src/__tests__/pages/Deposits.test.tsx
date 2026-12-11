/**
 * Accounts & deposits › Fixed & recurring deposits (DepositsPanel). FD and RD used to be
 * tabs on Investments; the reskin files them under Accounts & deposits.
 *
 * The clock is pinned (Date only, so MSW and user-event keep real timers) because the
 * tiles and progress column depend on today's date.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import AccountsPage from '@/pages/accounts/Accounts';
import { DepositsPanel, heldFD, heldRD } from '@/pages/accounts/Deposits';
import { fdInterestBetween, fdValueOn, fyStart, quoteMaturity, rdInterestBetween } from '@/lib/depositMaths';
import { rupees } from '@/pages/accounts/display';
import { unmasked } from '@/lib/indianFormat';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';
import { renderPage, failOnConsoleError, SearchParamsProbe } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

const NOW = new Date('2025-07-01T12:00:00+05:30');

const FD = {
  id: 'fd-1', bankName: 'HDFC Bank', principalAmount: '100000', maturityAmount: '110000',
  interestRate: '7.1', tenureMonths: 12, startDate: '2025-01-01', maturityDate: '2026-01-01',
  status: 'ACTIVE', interestPayoutType: 'CUMULATIVE', isTaxSaver: false,
};
const RD = {
  id: 'rd-1', bankName: 'ICICI Bank', monthlyInstallment: '5000', maturityAmount: '62000',
  totalDeposited: '30000', interestRate: '6.5', tenureMonths: 12, startDate: '2025-01-01',
  maturityDate: '2026-06-01', status: 'ACTIVE', installmentsPaid: 6,
};

const depositHandlers = (fds: unknown[] = [FD], rds: unknown[] = [RD]) => [
  http.get(url('/investments/fd'), () => HttpResponse.json({ data: fds })),
  http.get(url('/investments/rd'), () => HttpResponse.json({ data: rds })),
];

const panel = (props: Partial<Parameters<typeof DepositsPanel>[0]> = {}) => (
  <DepositsPanel isViewingFamilyWide={false} adding={false} onAddingChange={() => {}} {...props} />
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });

const tile = (label: string) => screen.getByText(label).closest('[data-card]') as HTMLElement;

describe('Deposits panel — your deposits', () => {
  it('lists each deposit with its amount, rate, progress and maturity', async () => {
    renderPage(panel(), { handlers: depositHandlers() });
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
      ['Deposit', 'Amount', 'Rate', 'Progress', 'At maturity', 'Actions'],
    );
    const fd = (await within(table).findByText('HDFC Bank FD')).closest('tr') as HTMLElement;
    expect(fd).toHaveTextContent('₹1,00,000');
    expect(fd).toHaveTextContent('7.10% · quarterly');
    expect(fd).toHaveTextContent('6 months in');
    expect(fd).toHaveTextContent('₹1,10,000');
    expect(fd).toHaveTextContent('1 Jan 2026');
    const rd = within(table).getByText('ICICI Bank RD').closest('tr') as HTMLElement;
    expect(rd).toHaveTextContent('₹5,000 / month');
    expect(rd).toHaveTextContent('6.50% · quarterly');
    expect(rd).toHaveTextContent('6 of 12 paid · next 1 Jul');
  });

  it('counts days down near the end, names a payout FD, and lists matured ones last', async () => {
    renderPage(panel(), {
      handlers: depositHandlers([
        { ...FD, id: 'fd-old', bankName: 'SBI', status: 'MATURED', maturityDate: '2025-03-01' },
        { ...FD, id: 'fd-soon', bankName: 'Axis Bank', maturityDate: '2025-07-11', interestPayoutType: 'QUARTERLY', isTaxSaver: true },
      ], []),
    });
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('Axis Bank FD');
    expect(rows[0]).toHaveTextContent('10 days left');
    expect(rows[0]).toHaveTextContent('7.10% · quarterly payout');
    expect(rows[0]).toHaveTextContent('Tax saver (80C)');
    expect(rows[1]).toHaveTextContent('SBI FD');
    expect(rows[1]).toHaveTextContent('Matured');
  });

  it('shows an empty state that opens the add form', async () => {
    const onAddingChange = vi.fn();
    const user = userEvent.setup();
    renderPage(panel({ onAddingChange }), { handlers: depositHandlers([], []) });
    expect(await screen.findByText('No deposits yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add deposit' }));
    expect(onAddingChange).toHaveBeenCalledWith(true);
  });

  it('deletes a deposit from its row menu', async () => {
    const user = userEvent.setup();
    let deleted = '';
    renderPage(panel(), {
      handlers: [
        ...depositHandlers(),
        http.delete(url('/investments/rd/rd-1'), () => { deleted = 'rd-1'; return HttpResponse.json({ data: null }); }),
      ],
    });
    // Two menus per row (phone and desktop layouts); either one works.
    const [trigger] = await screen.findAllByRole('button', { name: 'Actions for ICICI Bank RD' });
    await user.click(trigger);
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Delete' }));
    await waitFor(() => expect(deleted).toBe('rd-1'));
  });
});

describe('Deposits panel — the four figures', () => {
  it('totals what sits in deposits now, the interest this FY, the next maturity and the weighted rate', async () => {
    renderPage(panel(), {
      handlers: depositHandlers([FD, { ...FD, id: 'fd-3', status: 'MATURED', maturityDate: '2025-05-01' }]),
    });
    await screen.findAllByText('HDFC Bank FD');
    const fdNow = fdValueOn(heldFD(FD as any), NOW);
    expect(tile('In deposits now')).toHaveTextContent(rupees(fdNow + 30000));
    expect(tile('In deposits now')).toHaveTextContent(`FDs ${rupees(fdNow)} · RD ₹30,000`);

    const fy = fyStart('2025-26');
    const interest = fdInterestBetween(heldFD(FD as any), fy, NOW)
      + fdInterestBetween(heldFD({ ...FD, maturityDate: '2025-05-01' } as any), fy, NOW)
      + rdInterestBetween(heldRD(RD as any), fy, NOW);
    expect(interest).toBeGreaterThan(0);
    expect(tile('Interest this FY')).toHaveTextContent(rupees(interest));

    expect(tile('Next maturity')).toHaveTextContent('1 Jan 2026');
    expect(tile('Next maturity')).toHaveTextContent('HDFC Bank FD · ₹1,10,000');

    const average = (7.1 * fdNow + 6.5 * 30000) / (fdNow + 30000);
    expect(tile('Average rate')).toHaveTextContent(`${average.toFixed(2)}%`);
  });

  it('shows dashes when nothing is running', async () => {
    renderPage(panel(), { handlers: depositHandlers([{ ...FD, status: 'MATURED' }], []) });
    await screen.findByText('HDFC Bank FD');
    expect(tile('Next maturity')).toHaveTextContent('Nothing running');
    expect(tile('Average rate')).toHaveTextContent('—');
  });
});

describe('Deposits panel — maturity calculator', () => {
  it('quotes an FD, then an RD, from the three sliders', async () => {
    const user = userEvent.setup();
    renderPage(panel(), { handlers: depositHandlers() });
    const result = await screen.findByTestId('calculator-maturity');
    // Defaults: ₹5,00,000 for 2 years at 7.10%.
    expect(result).toHaveTextContent(rupees(quoteMaturity('FD', 500000, 7.1, 24).maturity));

    fireEvent.change(screen.getByRole('slider', { name: 'Interest rate' }), { target: { value: '8' } });
    fireEvent.change(screen.getByRole('slider', { name: 'Tenure' }), { target: { value: '36' } });
    expect(result).toHaveTextContent(rupees(quoteMaturity('FD', 500000, 8, 36).maturity));

    const kinds = screen.getByRole('group', { name: 'Deposit type' });
    await user.click(within(kinds).getByRole('button', { name: 'Recurring deposit' }));
    expect(within(kinds).getByRole('button', { name: 'Recurring deposit' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(kinds).getByRole('button', { name: 'Fixed deposit' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.change(screen.getByRole('slider', { name: 'Every month' }), { target: { value: '10000' } });
    const quote = quoteMaturity('RD', 10000, 8, 36);
    expect(result).toHaveTextContent(rupees(quote.maturity));
    const youGet = screen.getByRole('region', { name: 'You’ll get' });
    expect(youGet).toHaveTextContent(`You put in${rupees(quote.invested)}`);
    expect(youGet).toHaveTextContent(`Interest earned${rupees(quote.interest)}`);
  });

  it('keeps showing its figures while amounts are hidden: they are a what-if, not your money', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    renderPage(panel(), { handlers: depositHandlers() });
    const result = await screen.findByTestId('calculator-maturity');
    expect(result).toHaveTextContent(unmasked.formatINRWhole(quoteMaturity('FD', 500000, 7.1, 24).maturity));
    expect(screen.getByRole('slider', { name: 'Deposit amount' })).toHaveAttribute('aria-valuetext', '₹5,00,000');
  });
});

describe('Deposits panel — add and edit', () => {
  it('creates an FD with the entered values, and refreshes the figures it feeds', async () => {
    const user = userEvent.setup();
    let body: any;
    const onAddingChange = vi.fn();
    const { queryClient } = renderPage(panel({ adding: true, onAddingChange }), {
      user: MEMBER_USER,
      handlers: [
        ...depositHandlers([]),
        http.post(url('/investments/fd'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...FD, id: 'fd-2' } });
        }),
      ],
    });
    const dialog = await screen.findByRole('dialog', { name: 'Add deposit' });
    expect(within(dialog).queryByLabelText('Belongs to')).toBeNull();
    await user.type(within(dialog).getByLabelText(/^Bank/), 'SBI');
    await user.type(within(dialog).getByLabelText(/^Principal/), '50000');
    await user.type(within(dialog).getByLabelText(/^Rate/), '7');
    await user.type(within(dialog).getByLabelText(/^Tenure/), '12');
    await user.type(within(dialog).getByLabelText(/^Start date/), '2026-01-01');
    await user.type(within(dialog).getByLabelText(/^Maturity date/), '2027-01-01');
    await user.click(within(dialog).getByLabelText('Tax saver FD (80C)'));
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(within(dialog).getByRole('button', { name: 'Add fixed deposit' }));
    await waitFor(() => expect(onAddingChange).toHaveBeenCalledWith(false));
    expect(body).toMatchObject({ bankName: 'SBI', principalAmount: 50000, interestRate: 7, tenureMonths: 12, isTaxSaver: true });
    // A tax-saver FD counts toward 80C, and every deposit toward Home's net worth.
    const keys = invalidate.mock.calls.map(([f]) => f?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([['fds'], ['tax-80c'], ['dashboard'], ['report-networth'], ['net-worth-history']]));
  });

  it('lets an admin add an RD for another member', async () => {
    const user = userEvent.setup();
    let posted: { body: any; target: string | null } | undefined;
    renderPage(panel({ adding: true, isViewingFamilyWide: true }), {
      handlers: [
        ...depositHandlers([]),
        http.post(url('/investments/rd'), async ({ request }) => {
          posted = { body: await request.json(), target: new URL(request.url).searchParams.get('targetUserId') };
          return HttpResponse.json({ data: { ...RD, id: 'rd-2' } });
        }),
      ],
    });
    const dialog = await screen.findByRole('dialog', { name: 'Add deposit' });
    await user.click(within(within(dialog).getByRole('group', { name: 'Deposit type' })).getByRole('button', { name: 'Recurring deposit' }));
    await user.selectOptions(await within(dialog).findByLabelText('Belongs to'), 'u-member');
    await user.type(within(dialog).getByLabelText(/^Bank/), 'ICICI Bank');
    await user.type(within(dialog).getByLabelText(/^Every month/), '5000');
    await user.type(within(dialog).getByLabelText(/^Rate/), '6.5');
    await user.type(within(dialog).getByLabelText(/^Tenure/), '12');
    await user.type(within(dialog).getByLabelText(/^Start date/), '2026-01-01');
    await user.type(within(dialog).getByLabelText(/^Maturity date/), '2027-01-01');
    await user.click(within(dialog).getByRole('button', { name: 'Add recurring deposit' }));
    await waitFor(() => expect(posted).toBeDefined());
    expect(posted!.target).toBe('u-member');
    expect(posted!.body).toMatchObject({ bankName: 'ICICI Bank', monthlyInstallment: 5000, interestRate: 6.5 });
  });

  it('edits an FD from its row menu, prefilled', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(panel(), {
      user: MEMBER_USER,
      handlers: [
        ...depositHandlers(),
        http.put(url('/investments/fd/fd-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: FD });
        }),
      ],
    });
    const [trigger] = await screen.findAllByRole('button', { name: 'Actions for HDFC Bank FD' });
    await user.click(trigger);
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit fixed deposit' });
    expect(within(dialog).getByLabelText(/^Principal/)).toHaveValue(100000);
    await user.selectOptions(within(dialog).getByLabelText(/^Status/), 'BROKEN');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(body).toMatchObject({ principalAmount: 100000, status: 'BROKEN' }));
  });

  it('keeps the form open and says why when the save is refused', async () => {
    const user = userEvent.setup();
    renderPage(panel({ adding: true }), {
      user: MEMBER_USER,
      handlers: [
        ...depositHandlers([]),
        http.post(url('/investments/fd'), () => HttpResponse.json({ message: 'Maturity date must be after the start date' }, { status: 400 })),
      ],
    });
    const dialog = await screen.findByRole('dialog', { name: 'Add deposit' });
    await user.type(within(dialog).getByLabelText(/^Bank/), 'SBI');
    await user.type(within(dialog).getByLabelText(/^Principal/), '50000');
    await user.type(within(dialog).getByLabelText(/^Rate/), '7');
    await user.type(within(dialog).getByLabelText(/^Tenure/), '12');
    await user.type(within(dialog).getByLabelText(/^Start date/), '2027-01-01');
    await user.type(within(dialog).getByLabelText(/^Maturity date/), '2026-01-01');
    await user.click(within(dialog).getByRole('button', { name: 'Add fixed deposit' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Maturity date must be after the start date');
  });
});

describe('Accounts & deposits tabs', () => {
  const accountsHandlers = [http.get(url('/accounts'), () => HttpResponse.json({ data: [] })), ...depositHandlers()];

  it('is titled Accounts & deposits and opens on Accounts', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountsHandlers, user: MEMBER_USER });
    expect(await screen.findByRole('heading', { level: 1, name: 'Accounts & deposits' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Accounts' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('region', { name: 'Your deposits' })).toBeNull();
  });

  it('?tab=deposits opens Fixed & recurring deposits; switching back drops the param', async () => {
    const user = userEvent.setup();
    renderPage(<><AccountsPage /><SearchParamsProbe /></>, { route: '/accounts?tab=deposits', handlers: accountsHandlers, user: MEMBER_USER });
    expect(await screen.findByRole('region', { name: 'Your deposits' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Fixed & recurring deposits' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('1 fixed deposit · 1 recurring deposit')).toBeInTheDocument();
    // The account actions belong to the Accounts tab.
    expect(screen.queryByRole('button', { name: 'Add account' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Accounts' }));
    expect(screen.getByTestId('search-params')).toHaveTextContent(/^$/);
    expect(screen.queryByRole('region', { name: 'Your deposits' })).toBeNull();
  });

  it('the header Add deposit opens the deposit form', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts?tab=deposits', handlers: accountsHandlers, user: MEMBER_USER });
    await user.click(await screen.findByRole('button', { name: 'Add deposit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add deposit' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Add deposit' })).toBeNull();
  });
});
