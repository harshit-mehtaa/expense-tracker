/**
 * Reports' "Linked payments": per loan, SIP, holding, policy and subscription, the FY's payments,
 * each row a way into Transactions filtered to exactly those rows.
 */
import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Routes, Route, useLocation } from 'react-router-dom';
import { LinkedPayments } from '@/components/reports/LinkedPayments';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';

failOnConsoleError();

const ITEMS = [
  { kind: 'LOAN', id: 'loan-1', name: 'HDFC Bank', detail: 'HOME', count: 4, total: '160000', prepaid: '100000' },
  { kind: 'LOAN', id: 'loan-2', name: 'SBI', detail: 'CAR', count: 1, total: 30000, prepaid: 0 },
  { kind: 'SIP', id: 'sip-1', name: 'Parag Parikh Flexi Cap', detail: null, count: 12, total: 60000, prepaid: null },
  { kind: 'FIXED_DEPOSIT', id: 'fd-1', name: 'HDFC Bank', detail: '₹1,00,000 deposit', count: 1, total: 100000, prepaid: null },
  { kind: 'GOLD', id: 'gold-1', name: 'Sovereign gold bond', detail: null, count: 2, total: 12000, prepaid: null },
  { kind: 'INSURANCE', id: 'pol-1', name: 'Term plan', detail: 'LIC', count: 1, total: 25000, prepaid: null },
  { kind: 'SUBSCRIPTION', id: 'sub-1', name: 'Netflix', detail: null, count: 12, total: 7788, prepaid: null },
];

function Landing() {
  const location = useLocation();
  return <p data-testid="landed">{`${location.pathname}${location.search} ${JSON.stringify(location.state)}`}</p>;
}

function setup(respond: () => Response, seen: URLSearchParams[] = []) {
  return renderPage(
    <Routes>
      <Route path="/" element={<LinkedPayments fy="2026-27" fyLabel="FY 26-27" targetUserId="m-2" viewUserId="m-2" />} />
      <Route path="/transactions" element={<Landing />} />
    </Routes>,
    {
      handlers: [http.get(url('/dashboard/linked-payments'), ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return respond();
      })],
    },
  );
}

describe('LinkedPayments', () => {
  it('groups the items by kind with their count, total and prepaid part, for the FY and member in view', async () => {
    const seen: URLSearchParams[] = [];
    setup(() => HttpResponse.json({ data: { fy: '2026-27', month: null, items: ITEMS } }), seen);

    const loans = await screen.findByRole('region', { name: 'Loans' });
    expect(within(loans).getByText('HDFC Bank')).toBeInTheDocument();
    expect(within(loans).getByText('HOME · 4 payments · ₹1,00,000 prepaid')).toBeInTheDocument();
    // No prepaid note when nothing was prepaid; "1 payment", singular.
    expect(within(loans).getByText('CAR · 1 payment')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'SIPs' })).getByText('Parag Parikh Flexi Cap')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Insurance' })).getByText('LIC · 1 payment')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Subscriptions' })).getByText('Netflix')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Fixed deposits' })).getByText('₹1,00,000 deposit · 1 payment')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Gold' })).getByText('2 payments')).toBeInTheDocument();
    // Paid off, then invested (SIPs before holdings), then paid for.
    const card = screen.getByRole('region', { name: 'Linked payments' });
    expect(within(card).getAllByRole('region').map((r) => r.getAttribute('aria-label')))
      .toEqual(['Loans', 'SIPs', 'Fixed deposits', 'Gold', 'Insurance', 'Subscriptions']);
    expect(seen[0].get('fy')).toBe('2026-27');
    expect(seen[0].get('targetUserId')).toBe('m-2');
  });

  it('a loan with only a prepayment and no linked payment is listed, but leads nowhere', async () => {
    setup(() => HttpResponse.json({ data: { fy: '2026-27', month: null, items: [
      { kind: 'LOAN', id: 'loan-3', name: 'Axis Bank', detail: 'PERSONAL', count: 0, total: 0, prepaid: 50000 },
    ] } }));
    const loans = await screen.findByRole('region', { name: 'Loans' });
    expect(within(loans).getByText('PERSONAL · No payments linked · ₹50,000 prepaid')).toBeInTheDocument();
    expect(within(loans).queryByRole('button')).toBeNull();
  });

  it('opens Transactions on the row\'s payments, carrying its name for the filter chip', async () => {
    setup(() => HttpResponse.json({ data: { fy: '2026-27', month: null, items: ITEMS } }));
    await userEvent.click(await screen.findByRole('button', { name: /^Parag Parikh Flexi Cap: 12 payments/ }));
    expect(screen.getByTestId('landed')).toHaveTextContent('/transactions?sipId=sip-1 {"linkLabel":"SIP · Parag Parikh Flexi Cap"}');
  });

  it.each([
    ['loan-1', 'loanId', 'Loan · HDFC Bank', /^HDFC Bank: 4 payments/],
    ['pol-1', 'insurancePolicyId', 'Policy · Term plan', /^Term plan/],
    ['sub-1', 'subscriptionId', 'Subscription · Netflix', /^Netflix/],
    ['fd-1', 'fixedDepositId', 'Fixed deposit · HDFC Bank', /^HDFC Bank: 1 payment/],
    ['gold-1', 'goldHoldingId', 'Gold · Sovereign gold bond', /^Sovereign gold bond/],
  ])('links %s by %s', async (id, param, label, name) => {
    setup(() => HttpResponse.json({ data: { fy: '2026-27', month: null, items: ITEMS } }));
    await userEvent.click(await screen.findByRole('button', { name }));
    expect(screen.getByTestId('landed')).toHaveTextContent(`/transactions?${param}=${id} {"linkLabel":"${label}"}`);
  });

  it('says so when nothing was linked in the year', async () => {
    setup(() => HttpResponse.json({ data: { fy: '2026-27', month: null, items: [] } }));
    expect(await screen.findByText('No payments linked to a loan, SIP, investment, policy or subscription in FY 26-27')).toBeInTheDocument();
  });

  it('says it could not load, rather than claiming there is nothing', async () => {
    setup(() => HttpResponse.json({ message: 'boom' }, { status: 500 }));
    expect(await screen.findByText('Could not load linked payments.')).toBeInTheDocument();
    expect(screen.queryByText(/No payments linked/)).toBeNull();
  });

  it('shows capital returned as primary figure on INCOME-only holdings, both figures on mixed holdings, and lifetime net', async () => {
    setup(() => HttpResponse.json({
      data: {
        fy: '2026-27',
        month: null,
        items: [
          {
            kind: 'FIXED_DEPOSIT', id: 'fd-1', name: 'HDFC Matured FD', detail: '₹5,00,000 deposit',
            count: 1, total: 0, prepaid: null, returned: 550000,
            lifetimePaid: 500000, lifetimeReturned: 550000, lifetimeNet: 50000,
          },
          {
            kind: 'INVESTMENT', id: 'inv-1', name: 'Nifty 50 ETF', detail: 'Mutual fund',
            count: 3, total: 100000, prepaid: null, returned: 40000,
            lifetimePaid: 100000, lifetimeReturned: 40000, lifetimeNet: -60000,
          },
          {
            kind: 'GOLD', id: 'g-1', name: 'Gold coins', detail: null,
            count: 2, total: 50000, prepaid: null, returned: 50000,
            lifetimePaid: 50000, lifetimeReturned: 50000, lifetimeNet: 0,
          },
        ],
      },
    }));

    const fdRegion = await screen.findByRole('region', { name: 'Fixed deposits' });
    expect(within(fdRegion).getByText('₹5,00,000 deposit · 1 transaction · Lifetime net +₹50,000')).toBeInTheDocument();
    expect(within(fdRegion).getByText('+₹5,50,000')).toBeInTheDocument();
    expect(within(fdRegion).queryByText('₹0')).toBeNull();
    expect(within(fdRegion).getByRole('button', { name: /^HDFC Matured FD: 1 transaction/ })).toBeInTheDocument();

    const invRegion = screen.getByRole('region', { name: 'Investments' });
    expect(within(invRegion).getByText('Mutual fund · 3 transactions · Lifetime net −₹60,000')).toBeInTheDocument();
    expect(within(invRegion).getByText('₹1,00,000')).toBeInTheDocument();
    expect(within(invRegion).getByText('+₹40,000')).toBeInTheDocument();

    const goldRegion = screen.getByRole('region', { name: 'Gold' });
    expect(within(goldRegion).getByText('2 transactions · Lifetime net ₹0')).toBeInTheDocument();
  });
});
