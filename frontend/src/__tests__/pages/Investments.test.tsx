/**
 * Investments page — smoke.
 *
 * This page has NO loading state at all: every query defaults to `[]`/undefined and the
 * shell renders immediately. So there is no loading affordance to assert (leg 2 is
 * inapplicable and noted here rather than silently dropped), and the loaded sentinel
 * carries the whole transition assertion.
 *
 * `/investments` is fetched once, every row (pageSize 1000): the sort and the Total row
 * work across the whole portfolio.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Link, Route, Routes } from 'react-router-dom';
import InvestmentsPage from '@/pages/investments/Investments';
import { renderPage, failOnConsoleError, SearchParamsProbe } from '../support/renderPage';
import { MEMBER_USER } from '../support/fixtures';
import { url } from '../support/handlers';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';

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
  // Backend-derived fields, part of the Investment contract (api/investments.ts:22-25);
  // the fixture models the real payload.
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
  investments: unknown[]; sips: unknown[]; portfolio: unknown; trend: unknown[];
}> = {}) {
  const invs = over.investments ?? [INVESTMENT];
  return [
    http.get(url('/investments/invested-trend'), () => HttpResponse.json({ data: over.trend ?? [] })),
    http.get(url('/investments/portfolio-summary'), () =>
      HttpResponse.json({ data: over.portfolio ?? PORTFOLIO })),
    http.get(url('/investments/80c-summary'), () =>
      HttpResponse.json({ data: { total: 0, limit: 150000, items: [] } })),
    // Pages like the real route does (GET /investments clamps pageSize to 100).
    http.get(url('/investments'), ({ request }) => {
      const q = new URL(request.url).searchParams;
      const page = Number(q.get('page') ?? 1);
      const pageSize = Math.min(100, Number(q.get('pageSize') ?? 25));
      const data = invs.slice((page - 1) * pageSize, page * pageSize);
      return HttpResponse.json({
        data,
        pagination: { total: invs.length, page, pageSize, hasMore: page * pageSize < invs.length },
      });
    }),
    http.get(url('/investments/sip'), () => HttpResponse.json({ data: over.sips ?? [SIP] })),
  ];
}

/** The holdings table (phones get a list with the same names, hidden from md up). */
async function inTable() {
  return within(await screen.findByRole('table'));
}

describe('Investments page — smoke', () => {
  it('lists every holding, past the server\'s 100-a-page limit', async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({ ...INVESTMENT, id: `inv-${i}`, name: `Fund ${i + 1}` }));
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers({ investments: many }) });
    expect(await (await inTable()).findByText('Fund 101')).toBeInTheDocument();
    expect((await inTable()).getByText('Fund 1')).toBeInTheDocument();
  });

  it('renders holdings once data lands (the loading->loaded transition)', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });

    // No loading affordance exists on this page — queries default to [] and the shell
    // renders immediately, so the sentinel alone carries the transition.
    expect(await (await inTable()).findByText(/Axis Bluechip Fund/)).toBeInTheDocument();
  });

  it('renders the page heading', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /^investments$/i }),
    ).toBeInTheDocument();
  });

  it('renders the portfolio XIRR on its own tile', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });
    // xirr 0.1234 -> "XIRR 12.3% across all"
    const tiles = await screen.findByRole('region', { name: 'Portfolio summary' });
    const tile = (await within(tiles).findByText('XIRR')).closest('[data-card]') as HTMLElement;
    expect(within(tile).getByText('12.3%')).toBeInTheDocument();
    expect(within(tiles).getByText('+50.0% on cost')).toBeInTheDocument();
  });

  it('renders the empty state when there are no holdings', async () => {
    renderPage(<InvestmentsPage />, {
      route: '/investments', handlers: investmentHandlers({ investments: [] }),
    });
    expect(await screen.findByText(/No investments yet/i)).toBeInTheDocument();
  });

  it('has no tabs at all: FD and RD live under Accounts & deposits, SIPs open from Manage', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });
    await (await inTable()).findByText('Axis Bluechip Fund');
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('button', { name: /^(FD|RD) \(/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /add (fd|rd)/i })).toBeNull();
  });

  it('Manage opens SIP management at ?tab=sip, and closing it clears the address', async () => {
    const user = userEvent.setup();
    renderPage(<><InvestmentsPage /><SearchParamsProbe /><Link to="/investments">nav</Link></>, {
      route: '/investments', handlers: investmentHandlers(),
    });
    await (await inTable()).findByText('Axis Bluechip Fund');
    await user.click(screen.getByRole('button', { name: 'Manage' }));
    expect(screen.getByTestId('search-params')).toHaveTextContent(/^tab=sip$/);
    const dialog = await screen.findByRole('dialog', { name: 'SIP Mandates' });
    expect(within(dialog).getByText('Axis Bluechip SIP')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.getByTestId('search-params')).toHaveTextContent(/^$/);
    expect(screen.queryByRole('dialog', { name: 'SIP Mandates' })).toBeNull();
  });

  it('an old ?tab=sip link opens SIP management directly', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments?tab=sip', handlers: investmentHandlers() });
    expect(await screen.findByRole('dialog', { name: 'SIP Mandates' })).toBeInTheDocument();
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
    await (await inTable()).findByText('Axis Bluechip Fund');
    await (await inTable()).findByText('Bitcoin Holding');

    const mutualFundChip = (await inTable()).getByText('Mutual Fund');
    const cryptoChip = (await inTable()).getByText('Crypto');
    expect(mutualFundChip.className).toMatch(/bg-violet\/\[0\.12\] text-violet-ink/);
    expect(cryptoChip.className).toMatch(/bg-pink\/\[0\.12\] text-pink-ink/);
  });
});

// ─── The reskinned layout ────────────────────────────────────────────────────

const ELSS = {
  ...INVESTMENT, id: 'inv-3', name: 'Tax Saver Fund', type: 'ELSS', isTaxSaving: true,
  isin: 'INF000TEST01', investedINR: 3000, currentValueINR: 2700, gainINR: -300, gainPct: -10, xirr: 0.084,
  updatedAt: '2026-12-01T06:30:00.000Z',
};
const STOCK = {
  ...INVESTMENT, id: 'inv-4', name: 'Sample Stock', type: 'STOCKS_INDIA', exchange: 'NSE',
  investedINR: 10000, currentValueINR: 12000, gainINR: 2000, gainPct: 20,
  updatedAt: '2026-11-20T06:30:00.000Z',
};

describe('Investments page — holdings table', () => {
  it('sorts by value, gain or XIRR, and totals every holding', async () => {
    const user = userEvent.setup();
    renderPage(<InvestmentsPage />, {
      route: '/investments', handlers: investmentHandlers({ investments: [INVESTMENT, ELSS, STOCK] }),
    });
    await (await inTable()).findByText('Sample Stock');
    const table = screen.getByRole('table');
    const names = () => within(table).getAllByRole('button', { name: /Fund|Stock/ })
      .filter((b) => !b.getAttribute('aria-label')).map((b) => b.textContent);

    // By value: 12,000, 7,500, 2,700.
    expect(names()).toEqual(['Sample Stock', 'Axis Bluechip Fund', 'Tax Saver Fund']);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort holdings' }), 'Sort by gain');
    expect(names()).toEqual(['Axis Bluechip Fund', 'Sample Stock', 'Tax Saver Fund']);
    // Only the ELSS has an XIRR; the rest follow it.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort holdings' }), 'Sort by XIRR');
    expect(names()[0]).toBe('Tax Saver Fund');

    const total = within(table).getByRole('rowheader', { name: 'Total' }).closest('tr')!;
    // 5,000 + 3,000 + 10,000 invested; the portfolio XIRR.
    expect(within(total).getByText('₹18,000')).toBeInTheDocument();
    expect(within(total).getByText('12.3%')).toBeInTheDocument();
  });

  it('the whole row opens the edit form, but the price and delete buttons keep their own click', async () => {
    const user = userEvent.setup();
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers(), user: MEMBER_USER });
    const row = (await (await inTable()).findByRole('button', { name: 'Axis Bluechip Fund' })).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Update price of Axis Bluechip Fund' }));
    expect(screen.queryByRole('heading', { name: 'Edit Investment' })).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Cancel price update' }));
    await user.click(row.cells[2]);
    expect(await screen.findByRole('heading', { name: 'Edit Investment' })).toBeInTheDocument();
  });

  it('shows holding XIRR where the API has one, else a dash, and a signed gain with its % on cost', async () => {
    renderPage(<InvestmentsPage />, {
      route: '/investments', handlers: investmentHandlers({ investments: [ELSS, STOCK] }),
    });
    const elssRow = (await (await inTable()).findByText('Tax Saver Fund')).closest('tr')!;
    expect(within(elssRow).getByText('8.4%')).toBeInTheDocument();
    expect(within(elssRow).getByText('−₹300')).toBeInTheDocument();
    expect(within(elssRow).getByText('−10.0%')).toBeInTheDocument();
    const stockRow = (await inTable()).getByText('Sample Stock').closest('tr')!;
    expect(within(stockRow).getByText('+20.0%')).toBeInTheDocument();
    expect(within(stockRow).getByText('+₹2,000')).toBeInTheDocument();
    // No XIRR from the server: the XIRR column says so with a dash.
    expect((stockRow as HTMLTableRowElement).cells[5]).toHaveTextContent(/^—$/);
  });

  it('says how many kinds it holds and when a price was last updated', async () => {
    renderPage(<InvestmentsPage />, {
      route: '/investments', handlers: investmentHandlers({ investments: [INVESTMENT, ELSS, STOCK] }),
    });
    expect(await screen.findByText(/3 kinds of investment · prices updated 1 Dec/)).toBeInTheDocument();
  });

  it('keeps the unit price out of the edit tooltip while amounts are hidden (units x price would give the value away)', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });
    await (await inTable()).findByText('Axis Bluechip Fund');
    const edit = screen.getByRole('button', { name: 'Update price of Axis Bluechip Fund' });
    expect(edit.getAttribute('title')).toContain('••••');
    expect(edit.getAttribute('title')).not.toMatch(/\b75\b/);
  });

  it('never shows ₹0 for a holding with no price: it asks for one, and the gain is blank', async () => {
    const user = userEvent.setup();
    const NEW_FUND = {
      ...INVESTMENT, id: 'inv-5', name: 'New Index Fund', currentPricePerUnit: '0',
      investedINR: 2000, currentValueINR: 0, gainINR: 0, gainPct: 0, priced: false, unitsHeld: 0, priceUsed: null,
    };
    renderPage(<InvestmentsPage />, {
      route: '/investments',
      handlers: investmentHandlers({
        investments: [NEW_FUND],
        portfolio: { ...PORTFOLIO, unpricedCount: 1, unpricedInvested: 2000 },
      }),
    });
    const row = (await (await inTable()).findByText('New Index Fund')).closest('tr')!;
    expect(within(row).queryByText('₹0')).toBeNull();
    // Gain and returns are blank, never +₹0 / +0.0%.
    expect(within(row).getAllByText('—').length).toBeGreaterThanOrEqual(2);
    expect(within(row).queryByText(/%/)).toBeNull();
    expect(within(row).queryByText('+₹0')).toBeNull();
    expect(screen.getByText('1 holding has no price yet')).toBeInTheDocument();

    await user.click(within(row).getByRole('button', { name: 'Add a price to see value' }));
    expect(within(row).getByRole('spinbutton', { name: /new price per unit for new index fund/i })).toHaveValue(null);
  });

  it('says how many holdings have no price when there are several', async () => {
    renderPage(<InvestmentsPage />, {
      route: '/investments',
      handlers: investmentHandlers({ portfolio: { ...PORTFOLIO, unpricedCount: 2, unpricedInvested: 2000 } }),
    });
    expect(await screen.findByText('2 holdings have no price yet')).toBeInTheDocument();
  });

  it('updates a price inline with a PUT of the new per-unit price', async () => {
    const user = userEvent.setup();
    let body: unknown;
    renderPage(<InvestmentsPage />, {
      route: '/investments',
      handlers: [
        http.put(url('/investments/inv-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: INVESTMENT });
        }),
        ...investmentHandlers(),
      ],
    });
    await (await inTable()).findByText('Axis Bluechip Fund');
    await user.click(screen.getByRole('button', { name: 'Update price of Axis Bluechip Fund' }));
    const field = screen.getByRole('spinbutton', { name: /new price per unit for axis bluechip fund/i });
    await user.clear(field);
    await user.type(field, '80{Enter}');
    await waitFor(() => expect(body).toEqual({ currentPricePerUnit: 80 }));
  });

  it('opens the edit dialog from the holding name', async () => {
    const user = userEvent.setup();
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers(), user: MEMBER_USER });
    await user.click(await (await inTable()).findByRole('button', { name: 'Axis Bluechip Fund' }));
    expect(await screen.findByRole('heading', { name: 'Edit Investment' })).toBeInTheDocument();
  });

  it('points gold to Assets › Gold from the mix', async () => {
    renderPage(<InvestmentsPage />, {
      route: '/investments',
      handlers: investmentHandlers({ portfolio: { ...PORTFOLIO, byType: { MUTUAL_FUND: { invested: 5000, current: 7500 } } } }),
    });
    expect(await screen.findByRole('link', { name: 'Open Gold' })).toHaveAttribute('href', '/assets?tab=gold');
  });

  it('family-wide, an admin is told to pick a member instead of an Add button', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers() });
    await (await inTable()).findByText('Axis Bluechip Fund');
    expect(screen.queryByRole('button', { name: /add investment/i })).toBeNull();
    expect(screen.getByText(/select a member in the sidebar/i)).toBeInTheDocument();
  });

  it('a member gets Add investment, which opens the dialog', async () => {
    const user = userEvent.setup();
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers(), user: MEMBER_USER });
    await user.click(await screen.findByRole('button', { name: /add investment/i }));
    expect(await screen.findByRole('dialog', { name: 'Add investment' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'What kind?' })).toBeInTheDocument();
  });

  it('draws the mix by type with each share', async () => {
    renderPage(<InvestmentsPage />, {
      route: '/investments',
      handlers: [
        http.get(url('/investments/portfolio-summary'), () => HttpResponse.json({
          data: { ...PORTFOLIO, totalCurrentValue: 10000, byType: { MUTUAL_FUND: { invested: 5000, current: 7500 }, STOCKS_INDIA: { invested: 2000, current: 2500 } } },
        })),
        ...investmentHandlers(),
      ],
    });
    const mix = await screen.findByRole('region', { name: 'Mix' });
    expect(await within(mix).findByText('Mutual funds')).toBeInTheDocument();
    expect(within(mix).getByText('75.0%')).toBeInTheDocument();
    expect(within(mix).getByText('Indian stocks')).toBeInTheDocument();
    expect(within(mix).getByText('25.0%')).toBeInTheDocument();
    // 7,500 + 2,500 of 10,000 are funds and stocks.
    expect(within(mix).getByText(/Mutual funds and stocks make up 100% of investments/)).toBeInTheDocument();
  });
});

describe('Investments page — invested vs current', () => {
  it('draws the trend from /investments/invested-trend for the member in view', async () => {
    let asked: string | null = 'unset';
    renderPage(<InvestmentsPage />, {
      route: '/investments',
      handlers: [
        http.get(url('/investments/invested-trend'), ({ request }) => {
          asked = new URL(request.url).searchParams.get('userId');
          return HttpResponse.json({ data: [
            { month: '2026-11', invested: 4000, current: 5000, complete: true },
            { month: '2026-12', invested: 5000, current: 7500, complete: false },
          ] });
        }),
        ...investmentHandlers(),
      ],
      user: MEMBER_USER,
    });
    expect(await screen.findByRole('region', { name: 'Invested vs current value' })).toBeInTheDocument();
    expect(asked).toBeNull();
  });
});

describe('Investments page — SIPs card', () => {
  afterEach(() => vi.useRealTimers());

  it('marks each SIP done, coming or paused against today, gives the next debit, and sums the month', async () => {
    // Only Date is faked, so timers (and user-event, MSW) run as normal.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00+05:30'));
    const sips = [
      { ...SIP, id: 's1', fundName: 'Today SIP', sipDate: 10 },
      { ...SIP, id: 's2', fundName: 'Later SIP', sipDate: 15, monthlyAmount: '2500' },
      { ...SIP, id: 's3', fundName: 'Paused SIP', sipDate: 3, status: 'PAUSED' },
    ];
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers({ sips }) });
    const card = await screen.findByRole('region', { name: 'SIPs' });
    expect(await within(card).findByText('Done today')).toBeInTheDocument();
    expect(within(card).getByText('In 5 days')).toBeInTheDocument();
    expect(within(card).getAllByText('Paused').length).toBe(2);
    // Debited today, so the next one is next month; the 15th is still to come.
    expect(within(card).getByText('next on 10/01/2027')).toBeInTheDocument();
    expect(within(card).getByText('next on 15/12/2026')).toBeInTheDocument();
    // Active SIPs only: 5,000 + 2,500, and a 10% step-up on that for a year.
    expect(within(card).getByText(/2 running/).textContent).toBe('2 running, ₹7,500 a month');
    expect(within(card).getByText('₹9,000')).toBeInTheDocument();
  });

  it('with no SIPs says so and points to Manage', async () => {
    renderPage(<InvestmentsPage />, { route: '/investments', handlers: investmentHandlers({ sips: [] }) });
    const card = await screen.findByRole('region', { name: 'SIPs' });
    expect(await within(card).findByText(/No SIPs yet/)).toBeInTheDocument();
    expect(within(card).getByText('No active SIPs')).toBeInTheDocument();
  });
});

describe('Investments page — deleting a holding payments are linked to', () => {
  function setup(count: () => Response) {
    let deleted = '';
    renderPage(<InvestmentsPage />, {
      route: '/investments',
      handlers: [
        http.get(url('/transactions/asset-link-count'), count),
        http.delete(url('/investments/inv-1'), () => { deleted = 'inv-1'; return HttpResponse.json({ data: null }); }),
        ...investmentHandlers(),
      ],
    });
    return () => deleted;
  }

  it('warns that the one linked payment counts as spending again; Cancel keeps the holding', async () => {
    const user = userEvent.setup();
    const deleted = setup(() => HttpResponse.json({ data: { count: 1 } }));
    await user.click((await screen.findAllByRole('button', { name: 'Delete Axis Bluechip Fund' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Delete Axis Bluechip Fund?' });
    expect(dialog).toHaveTextContent('1 linked transaction will count as spending or income again');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(deleted()).toBe('');
  });

  it('a second click while it is still checking does nothing', async () => {
    const user = userEvent.setup();
    let asked = 0;
    let answer: () => void = () => {};
    const deleted = setup(() => {
      asked += 1;
      return new Promise<Response>((resolve) => { answer = () => resolve(HttpResponse.json({ data: { count: 0 } })); }) as any;
    });
    const [button] = await screen.findAllByRole('button', { name: 'Delete Axis Bluechip Fund' });
    await user.click(button);
    await user.click(button);
    await waitFor(() => expect(asked).toBe(1));
    answer();
    await waitFor(() => expect(deleted()).toBe('inv-1'));
    expect(asked).toBe(1);
  });

  it('deletes once confirmed', async () => {
    const user = userEvent.setup();
    const deleted = setup(() => HttpResponse.json({ data: { count: 2 } }));
    await user.click((await screen.findAllByRole('button', { name: 'Delete Axis Bluechip Fund' }))[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Delete Axis Bluechip Fund?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted()).toBe('inv-1'));
  });

  it('deletes nothing when it cannot check for linked payments, and says so', async () => {
    const user = userEvent.setup();
    const deleted = setup(() => HttpResponse.json({ message: 'Investment not found' }, { status: 404 }));
    await user.click((await screen.findAllByRole('button', { name: 'Delete Axis Bluechip Fund' }))[0]);
    expect(await screen.findByText('Could not check linked payments and rules')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(deleted()).toBe('');
  });

  it('invalidates dashboard, net-worth-history and transaction/report caches on SIP delete', async () => {
    const user = userEvent.setup();
    let sipDeleted = false;
    const { queryClient } = renderPage(<InvestmentsPage />, {
      route: '/investments?tab=sip',
      handlers: [
        http.delete(url('/investments/sip/:id'), () => { sipDeleted = true; return new HttpResponse(null, { status: 204 }); }),
        ...investmentHandlers(),
      ],
    });
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    const delBtn = await screen.findByRole('button', { name: /^Delete SIP /i });
    await user.click(delBtn);
    await waitFor(() => expect(sipDeleted).toBe(true));
    const keys = spy.mock.calls.map(([f]) => (f as { queryKey?: readonly unknown[] })?.queryKey);
    expect(keys).toEqual(expect.arrayContaining([
      ['sips'], ['dashboard'], ['report-networth'], ['net-worth-history'],
      ['transactions'], ['profit-and-loss'], ['report-spending'], ['trial-balance'],
    ]));
  });
});
