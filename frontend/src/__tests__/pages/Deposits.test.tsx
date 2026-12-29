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


describe('Deposits panel — your deposits', () => {
  it('lists each deposit with its amount, rate, maturity, today’s value and what it pays', async () => {
    renderPage(panel(), { handlers: depositHandlers() });
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
      ['Deposit', 'Amount', 'Rate', 'Matures', 'Today', 'At maturity', 'Actions'],
    );
    const fd = (await within(table).findByText('HDFC Bank FD')).closest('tr') as HTMLElement;
    expect(fd).toHaveTextContent('HDFC Bank FD1 year₹1,00,0007.10%01/01/2026');
    expect(fd).toHaveTextContent(rupees(fdValueOn(heldFD(FD as any), NOW)));
    expect(fd).toHaveTextContent('₹1,10,000');
    const rd = within(table).getByText('ICICI Bank RD').closest('tr') as HTMLElement;
    expect(rd).toHaveTextContent('₹5,000a month, 6 paid6.50%01/06/2026');
    // An RD is worth what has gone in so far.
    expect(rd).toHaveTextContent('₹30,000₹62,000');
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
    expect(rows[0]).toHaveTextContent('11/07/2025In 10 days');
    expect(rows[0]).toHaveTextContent('1 year, tax saver (80C), quarterly payout');
    expect(rows[1]).toHaveTextContent('SBI FD');
    expect(rows[1]).toHaveTextContent('01/03/2025Matured—');
  });

  it('shows the owner column, and each owner in the ladder, when the whole family shows', async () => {
    renderPage(panel({ isViewingFamilyWide: true }), {
      handlers: depositHandlers([{ ...FD, userId: 'u-admin', userName: 'Asha' }], [{ ...RD, userId: 'u-member', userName: 'Ravi' }]),
    });
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toContain('Owner');
    expect((await within(table).findByText('HDFC Bank FD')).closest('tr')).toHaveTextContent('Asha');
    const ladder = screen.getByRole('region', { name: 'When deposits mature' });
    expect(ladder).toHaveTextContent('Maturity value by year, stacked by owner');
    expect(ladder).toHaveTextContent('AshaRavi');
  });

  it('shows an empty state that opens the add form', async () => {
    const onAddingChange = vi.fn();
    const user = userEvent.setup();
    renderPage(panel({ onAddingChange }), { handlers: depositHandlers([], []) });
    expect(await screen.findByText('No deposits yet')).toBeInTheDocument();
    // The section's button and the empty state's both open the form.
    const buttons = screen.getAllByRole('button', { name: 'Add deposit' });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[1]);
    expect(onAddingChange).toHaveBeenCalledWith(true);
  });

  it('deletes a deposit from its row menu', async () => {
    const user = userEvent.setup();
    let deleted = '';
    renderPage(panel(), {
      handlers: [
        ...depositHandlers(),
        http.get(url('/transactions/asset-link-count'), () => HttpResponse.json({ data: { count: 0 } })),
        http.delete(url('/investments/rd/rd-1'), () => { deleted = 'rd-1'; return HttpResponse.json({ data: null }); }),
      ],
    });
    // Two menus per row (phone and desktop layouts); either one works.
    const [trigger] = await screen.findAllByRole('button', { name: 'Actions for ICICI Bank RD' });
    await user.click(trigger);
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Delete' }));
    // No payments are linked to it: nothing to warn about, so it goes straight away.
    await waitFor(() => expect(deleted).toBe('rd-1'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('warns that linked payments count as spending again before deleting a deposit they pay into', async () => {
    const user = userEvent.setup();
    let deleted = '';
    let asked = '';
    renderPage(panel(), {
      handlers: [
        ...depositHandlers(),
        http.get(url('/transactions/asset-link-count'), ({ request }) => {
          asked = new URL(request.url).search;
          return HttpResponse.json({ data: { count: 3 } });
        }),
        http.delete(url('/investments/fd/fd-1'), () => { deleted = 'fd-1'; return HttpResponse.json({ data: null }); }),
      ],
    });
    const [trigger] = await screen.findAllByRole('button', { name: 'Actions for HDFC Bank FD' });
    await user.click(trigger);
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete HDFC Bank FD?' });
    expect(asked).toBe('?kind=FIXED_DEPOSIT&id=fd-1');
    expect(dialog).toHaveTextContent('3 linked transactions will count as spending or income again');
    expect(deleted).toBe('');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted).toBe('fd-1'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('Deposits panel — the section line and the ladder', () => {
  it('says how many are running, what they pay, the interest this FY and the weighted rate', async () => {
    renderPage(panel(), {
      handlers: depositHandlers([FD, { ...FD, id: 'fd-3', status: 'MATURED', maturityDate: '2025-05-01' }]),
    });
    await screen.findAllByText('HDFC Bank FD');
    const fdNow = fdValueOn(heldFD(FD as any), NOW);
    const fy = fyStart('2025-26');
    const interest = fdInterestBetween(heldFD(FD as any), fy, NOW)
      + fdInterestBetween(heldFD({ ...FD, maturityDate: '2025-05-01' } as any), fy, NOW)
      + rdInterestBetween(heldRD(RD as any), fy, NOW);
    expect(interest).toBeGreaterThan(0);
    const average = (7.1 * fdNow + 6.5 * 30000) / (fdNow + 30000);
    const section = screen.getByRole('region', { name: 'Fixed and recurring deposits' });
    expect(section).toHaveTextContent(
      `2 running, ₹1,72,000 at maturity, interest this FY ${rupees(interest)}, average rate ${average.toFixed(2)}%`,
    );

    // Both running deposits mature in 2026; 2027 is a gap.
    const ladder = screen.getByRole('region', { name: 'When deposits mature' });
    expect(within(ladder).getByRole('img', { name: '2026: 2 deposits, ₹1,72,000' })).toBeInTheDocument();
    expect(within(ladder).getByRole('img', { name: '2027: nothing matures' })).toBeInTheDocument();
    expect(screen.getByTestId('ladder-next')).toHaveTextContent(
      /^Next: HDFC Bank FD, pays ₹1,10,000 on 01\/01\/2026 \(in \d+ days\)\. Nothing matures in 2027\.$/,
    );
  });

  it('has no ladder or average when nothing is running', async () => {
    renderPage(panel(), { handlers: depositHandlers([{ ...FD, status: 'MATURED' }], []) });
    await screen.findAllByText('HDFC Bank FD');
    const section = screen.getByRole('region', { name: 'Fixed and recurring deposits' });
    expect(section).toHaveTextContent('0 running, interest this FY');
    expect(section).not.toHaveTextContent('average rate');
    expect(screen.queryByRole('region', { name: 'When deposits mature' })).toBeNull();
  });
});

describe('Deposits panel — maturity calculator', () => {
  it('quotes an FD, then an RD, from the sliders and the rate', async () => {
    const user = userEvent.setup();
    renderPage(panel(), { handlers: depositHandlers() });
    const result = await screen.findByTestId('calculator-maturity');
    const panelOf = () => result.closest('[aria-live]') as HTMLElement;
    // Defaults: ₹5,00,000 for 2 years at 7.10%.
    expect(result).toHaveTextContent(rupees(quoteMaturity('FD', 500000, 7.1, 24).maturity));
    expect(panelOf()).toHaveTextContent('Maturity value on 01/07/2027');

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Interest rate, % a year' }), { target: { value: '8' } });
    fireEvent.change(screen.getByRole('slider', { name: 'Tenure' }), { target: { value: '36' } });
    expect(result).toHaveTextContent(rupees(quoteMaturity('FD', 500000, 8, 36).maturity));
    expect(panelOf()).toHaveTextContent('Rate used8.00%');

    const kinds = screen.getByRole('group', { name: 'Deposit type' });
    await user.click(within(kinds).getByRole('button', { name: 'Recurring deposit' }));
    expect(within(kinds).getByRole('button', { name: 'Recurring deposit' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(kinds).getByRole('button', { name: 'Fixed deposit' })).toHaveAttribute('aria-pressed', 'false');
    fireEvent.change(screen.getByRole('slider', { name: 'Every month' }), { target: { value: '10000' } });
    const quote = quoteMaturity('RD', 10000, 8, 36);
    expect(result).toHaveTextContent(rupees(quote.maturity));
    expect(panelOf()).toHaveTextContent(`You deposit over 36 months${rupees(quote.invested)}`);
    expect(panelOf()).toHaveTextContent(`Interest earned${rupees(quote.interest)}`);
    // An RD's effective yield is its rate.
    expect(panelOf()).toHaveTextContent('Effective yield8.00% a year');
  });

  it('adds the senior rate, and says when the interest crosses the TDS line', async () => {
    const user = userEvent.setup();
    renderPage(panel(), { handlers: depositHandlers() });
    const result = await screen.findByTestId('calculator-maturity');
    const panelOf = () => result.closest('[aria-live]') as HTMLElement;
    // ₹5,00,000 at 7.10% earns about ₹38,000 a year: under ₹50,000.
    expect(panelOf()).toHaveTextContent("Interest stays under ₹50,000 a year, so the bank won't deduct TDS.");

    fireEvent.change(screen.getByRole('slider', { name: 'Deposit amount' }), { target: { value: '2000000' } });
    expect(panelOf()).toHaveTextContent(/above ₹50,000, so the bank deducts 10% TDS unless you are eligible to submit Form 15G\./);

    await user.click(screen.getByRole('switch', { name: 'Senior citizen, +0.50%' }));
    expect(result).toHaveTextContent(rupees(quoteMaturity('FD', 2000000, 7.6, 24).maturity));
    expect(panelOf()).toHaveTextContent('Rate used7.60%');
    // ₹20,00,000 at 7.60% earns about ₹1,60,000 a year: above a senior's ₹1,00,000 too.
    expect(panelOf()).toHaveTextContent(/above ₹1,00,000, .*Form 15H\./);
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
  it('adding opens the Add deposit dialog, and closing it tells the page', async () => {
    const user = userEvent.setup();
    const onAddingChange = vi.fn();
    renderPage(panel({ adding: true, onAddingChange }), { user: MEMBER_USER, handlers: [...depositHandlers([]), http.get(url('/accounts'), () => HttpResponse.json({ data: [] }))] });
    const dialog = await screen.findByRole('dialog', { name: 'Add deposit' });
    expect(within(dialog).getByRole('status', { name: 'At maturity' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onAddingChange).toHaveBeenCalledWith(false);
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
});

describe('Accounts & deposits, one page', () => {
  const accountsHandlers = [http.get(url('/accounts'), () => HttpResponse.json({ data: [] })), ...depositHandlers()];

  it('is titled Accounts & deposits, has no tabs, and shows the deposits under the accounts', async () => {
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountsHandlers, user: MEMBER_USER });
    expect(await screen.findByRole('heading', { level: 1, name: 'Accounts & deposits' })).toBeInTheDocument();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(await screen.findByRole('region', { name: 'Fixed and recurring deposits' })).toBeInTheDocument();
    // No account section, so no balances toggle: the deposits show their figures.
    expect(await screen.findByText('HDFC Bank FD', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show balances' })).toBeNull();
    expect(screen.getByRole('region', { name: 'When deposits mature' })).toBeInTheDocument();
  });

  it('?tab=deposits scrolls down to the deposits', async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      renderPage(<><AccountsPage /><SearchParamsProbe /></>, { route: '/accounts?tab=deposits', handlers: accountsHandlers, user: MEMBER_USER });
      await screen.findByRole('region', { name: 'Fixed and recurring deposits' });
      await waitFor(() => expect(scroll).toHaveBeenCalled());
      expect(scroll.mock.contexts[0]).toHaveAttribute('id', 'deposits');
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('the section’s Add deposit opens the deposit form', async () => {
    const user = userEvent.setup();
    renderPage(<AccountsPage />, { route: '/accounts', handlers: accountsHandlers, user: MEMBER_USER });
    const section = await screen.findByRole('region', { name: 'Fixed and recurring deposits' });
    await user.click(within(section).getAllByRole('button', { name: 'Add deposit' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Add deposit' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Add deposit' })).toBeNull();
  });
});
