/**
 * Investments page — smoke.
 *
 * This page has NO loading state at all: every query defaults to `[]`/undefined and the
 * shell renders immediately. So there is no loading affordance to assert (leg 2 is
 * inapplicable and noted here rather than silently dropped), and the loaded sentinel
 * carries the whole transition assertion.
 *
 * Handler count: 6 page-specific + 5 base = 11. `/investments` is requested twice with
 * different pagination params (paged list and the all-rows aggregate), so one handler
 * serves both.
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Link, Route, Routes } from 'react-router-dom';
import InvestmentsPage from '@/pages/investments/Investments';
import { renderPage, failOnConsoleError, SearchParamsProbe } from '../support/renderPage';
import { url } from '../support/handlers';

failOnConsoleError();

const INVESTMENT = {
  id: 'inv-1',
  name: 'Axis Bluechip Fund',
  type: 'MUTUAL_FUND',
  currency: 'INR',
  unitsOrQuantity: '100',
  purchasePricePerUnit: '50',
  currentPricePerUnit: '75',
  purchaseDate: '2024-04-01',
  isTaxSaving: false,
  // Backend-derived fields, part of the Investment contract (api/investments.ts:22-25).
  // renderHoldingRow calls inv.gainPct.toFixed(2) with no null guard, so omitting them
  // crashes the row rather than degrading — the fixture must model the real payload.
  investedINR: 5000,
  currentValueINR: 7500,
  gainINR: 2500,
  gainPct: 50,
};

const SIP = {
  id: 'sip-1',
  fundName: 'Axis Bluechip SIP',
  monthlyAmount: '5000',
  sipDate: 5,
  startDate: '2025-01-01',
  status: 'ACTIVE',
  investment: INVESTMENT,
};

const PORTFOLIO = {
  totalInvested: 5000,
  totalCurrentValue: 7500,
  absoluteGain: 2500,
  absoluteReturnPct: 50,
  xirr: 0.1234,
  byType: {},
};

function investmentHandlers(over: Partial<{
  investments: unknown[]; sips: unknown[];
}> = {}) {
  const invs = over.investments ?? [INVESTMENT];
  return [
    http.get(url('/investments/portfolio-summary'), () =>
      HttpResponse.json({ data: PORTFOLIO })),
    http.get(url('/investments/80c-summary'), () =>
      HttpResponse.json({ data: { total: 0, limit: 150000, items: [] } })),
    // Serves both the paged list and the all-rows aggregate.
    http.get(url('/investments'), () =>
      HttpResponse.json({
        data: invs,
        pagination: { total: invs.length, page: 1, pageSize: 25, hasMore: false },
      })),
    http.get(url('/investments/sip'), () => HttpResponse.json({ data: over.sips ?? [SIP] })),
  ];
}

/** Mirrors the literal `tabs` array in Investments.tsx. FD and RD moved to Accounts & deposits. */
const TABS = [
  { id: 'portfolio', name: /^Portfolio$/ },
  { id: 'sip', name: /^SIP Mandates \(\d+\)$/ },
] as const;

describe('Investments page — smoke', () => {
  it('renders holdings once data lands (the loading->loaded transition)', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });

    // No loading affordance exists on this page — queries default to [] and the shell
    // renders immediately, so the sentinel alone carries the transition.
    expect(await screen.findByText(/Axis Bluechip Fund/)).toBeInTheDocument();
  });

  it('renders the page heading', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /^investments$/i }),
    ).toBeInTheDocument();
  });

  it('renders the XIRR derived from the portfolio summary', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });
    // xirr 0.1234 -> "XIRR 12.34%"
    expect(await screen.findByText(/XIRR 12\.34%/)).toBeInTheDocument();
  });

  it('renders the empty state when there are no holdings', async () => {
    renderPage(<InvestmentsPage />, {
      route: '/investments', handlers: investmentHandlers({ investments: [] }),
    });
    expect(await screen.findByText(/No investments yet/i)).toBeInTheDocument();
  });

  it.each(TABS)('mounts the $id tab body without crashing', async ({ name }) => {
    const user = userEvent.setup();
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });
    await screen.findByText(/Axis Bluechip Fund/);

    await user.click(await screen.findByRole('tab', { name }));

    await waitFor(() => {
      expect(screen.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true');
    });
    expect(screen.getByRole('tabpanel')).toBeInTheDocument();
  });

  it('has no FD or RD tabs: deposits live under Accounts & deposits', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });
    expect(await screen.findByRole('tab', { name: 'SIP Mandates (1)' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Portfolio', 'SIP Mandates (1)']);
    expect(screen.queryByRole('tab', { name: /^(FD|RD) \(/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^(FD|RD) \(/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /add (fd|rd)/i })).toBeNull();
  });

  it('keeps the tab in the URL, so a later link to /investments shows Portfolio again', async () => {
    const user = userEvent.setup();
    renderPage(<><InvestmentsPage /><SearchParamsProbe /><Link to="/investments">nav</Link></>, {
      route: '/investments', handlers: investmentHandlers(),
    });
    await user.click(await screen.findByRole('tab', { name: /^SIP Mandates/ }));
    expect(screen.getByTestId('search-params')).toHaveTextContent(/^tab=sip$/);
    expect(await screen.findByRole('heading', { name: 'SIP Mandates' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'nav' }));
    expect(screen.getByTestId('search-params')).toHaveTextContent(/^$/);
    expect(screen.queryByRole('heading', { name: 'SIP Mandates' })).toBeNull();
  });

  it.each(['fd', 'rd'])('the old ?tab=%s link goes to Accounts & deposits', async (tab) => {
    renderPage(
      <Routes>
        <Route path="/investments" element={<InvestmentsPage />} />
        <Route path="/accounts" element={<h1>Accounts stand-in</h1>} />
      </Routes>,
      { route: `/investments?tab=${tab}`, handlers: investmentHandlers() },
    );
    expect(await screen.findByRole('heading', { name: 'Accounts stand-in' })).toBeInTheDocument();
  });

  it('surfaces an error toast when the portfolio request fails', async () => {
    renderPage(<InvestmentsPage />, {
      route: '/investments',
      handlers: [
        http.get(url('/investments/portfolio-summary'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
        ...investmentHandlers(),
      ],
    });

    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });
});

describe('Investments page — investment-type chip color', () => {
  it('renders different investment types with distinct colors, incl. CRYPTO not falling back to the default', async () => {
    const CRYPTO_INV = { ...INVESTMENT, id: 'inv-2', name: 'Bitcoin Holding', type: 'CRYPTO' };
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers({ investments: [INVESTMENT, CRYPTO_INV] }) });
    await screen.findByText('Axis Bluechip Fund');
    await screen.findByText('Bitcoin Holding');

    const mutualFundChip = screen.getByText('Mutual Fund');
    const cryptoChip = screen.getByText('Crypto');
    expect(mutualFundChip.className).toMatch(/bg-violet\/\[0\.12\] text-violet-ink/);
    expect(cryptoChip.className).toMatch(/bg-pink\/\[0\.12\] text-pink-ink/);
  });
});
