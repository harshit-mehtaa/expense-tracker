/**
 * Gold page (Assets › Gold).
 *
 * Bar deviation, documented: Gold has NO loading affordance. `gold` defaults to `[]`,
 * so while the query is in flight the page renders "No gold holdings added yet" —
 * byte-identical to a genuinely empty account, and identical again to a failed load.
 * Leg 2 therefore asserts that empty-looking first paint rather than a spinner, and
 * leg 3 waits on a data sentinel to prove the transition actually happened.
 * That indistinguishability is a real UX gap, flagged not fixed.
 *
 * The holdings render twice in the DOM — a table from md up and a list below it (jsdom
 * ignores CSS) — so row-level queries are scoped to the table.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import GoldPage from '@/pages/investments/Gold';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

const HOLDING = {
  id: 'g-1',
  userId: 'u-member',
  type: 'PHYSICAL',
  description: 'Wedding bangles',
  quantityGrams: '20', // Decimal strings, as the API sends them
  purchasePricePerGram: '5000',
  currentPricePerGram: '6250', // 20 * 6250 = ₹1,25,000
  purchaseDate: '2024-05-01T00:00:00.000Z',
  notes: 'Locker A',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

const SGB = {
  ...HOLDING,
  id: 'g-2',
  type: 'SGB',
  description: '2028 Series SGB',
  quantityGrams: '10',
  purchasePricePerGram: '4000', // issue value ₹40,000 -> 2.5% = ₹1,000 a year
  currentPricePerGram: '6250',
  notes: null,
  updatedAt: '2026-11-01T10:00:00.000Z',
};

const ETF = {
  ...HOLDING,
  id: 'g-3',
  type: 'GOLD_ETF',
  description: 'Gold BeES',
  quantityGrams: '82',
  purchasePricePerGram: '50',
  currentPricePerGram: '70',
  notes: null,
  updatedAt: '2026-12-05T10:00:00.000Z', // newest, but an ETF's price is per unit
};

const goldHandlers = (holdings: unknown[] = [HOLDING]) => [
  http.get(url('/investments/gold'), () => HttpResponse.json({ data: { holdings, summary: null } })),
];

const table = () => screen.getByRole('table');

describe('Gold page — smoke', () => {
  it('transitions from the empty first paint to rendered holdings', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers() });

    // Leg 2: no spinner exists; the in-flight paint is the empty state.
    expect(screen.getByText(/No gold holdings added yet/i)).toBeInTheDocument();

    // Leg 3: the sentinel only exists once data lands, and the empty state is gone.
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(within(table()).getByText('Wedding bangles')).toBeInTheDocument();
    expect(screen.queryByText(/No gold holdings added yet/i)).toBeNull();
  });

  it('renders under the one Assets title, saying how much gold is held', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers() });
    expect(await screen.findByText('Gold, 20 g held')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Assets' })).toBeInTheDocument();
  });

  it('renders the tabs it is given under the header', async () => {
    renderPage(<GoldPage tabs={<nav aria-label="Assets sections" />} />, { route: '/gold', handlers: goldHandlers() });
    expect(await screen.findByRole('navigation', { name: 'Assets sections' })).toBeInTheDocument();
  });

  it('works out By form and the holdings summary from the holdings, Decimal strings included', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([HOLDING, SGB]) });
    await screen.findByRole('table');

    // Value 1,25,000 + 62,500; paid 1,00,000 + 40,000.
    const byForm = screen.getByRole('region', { name: 'By form' });
    const tile = (label: string) => within(byForm).getByText(label).closest('li') as HTMLElement;
    expect(within(tile('Physical, jewellery and coins')).getByText('₹1,25,000')).toBeInTheDocument();
    expect(within(tile('Physical, jewellery and coins')).getByText('20 g, 1 holding')).toBeInTheDocument();
    expect(within(tile('Sovereign Gold Bonds')).getByText('₹62,500')).toBeInTheDocument();
    // SGB interest: 2.5% of the ₹40,000 issue value.
    expect(within(tile('Sovereign Gold Bonds')).getByText(/Interest at 2.5% of the issue price/)).toHaveTextContent('₹1,000 a year');
    expect(within(tile('Gold ETF')).getByText('0 units, 0 holdings')).toBeInTheDocument();
    expect(within(byForm).getByText('30 g', { exact: false })).toHaveTextContent('30 g, ₹1,87,500');

    const holdings = screen.getByRole('region', { name: 'Gold holdings' });
    expect(within(holdings).getByText(/^You paid/)).toHaveTextContent('You paid ₹1,40,000, gain +₹47,500 (+34%)');
  });

  it('shows no interest line on the SGB tile when no SGBs are held', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers() });
    await screen.findByRole('table');
    const byForm = screen.getByRole('region', { name: 'By form' });
    expect(within(byForm).queryByText(/Interest at/)).toBeNull();
    expect(within(byForm).getByText('Sovereign Gold Bonds').closest('li')).toHaveTextContent('0 g, 0 holdings');
  });

  it('keeps the empty state when the account genuinely has no gold', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([]) });
    await waitFor(() => {
      expect(screen.getByText(/No gold holdings added yet/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('Add gold opens Add asset on Gold, and closes it again', async () => {
    // MEMBER rather than ADMIN: create controls are gated on !isViewingFamilyWide, and an
    // ADMIN with no member selected IS family-wide. The dialog's own fields and payload
    // are covered in AddAssetDialog.test.
    const user = userEvent.setup();
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers(), user: MEMBER_USER });
    await screen.findByRole('table');

    await user.click(screen.getByRole('button', { name: /^add gold$/i }));

    const dialog = await screen.findByRole('dialog', { name: 'Add asset' });
    expect(within(dialog).getByRole('button', { name: 'Gold' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('surfaces an error toast when the gold request fails', async () => {
    renderPage(<GoldPage />, {
      route: '/gold',
      handlers: [
        http.get(url('/investments/gold'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
      ],
    });

    // The page renders the empty state on failure, indistinguishable from "no gold".
    // The toast is the only real signal, so that is what this asserts.
    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });
});

describe('Gold page — holdings table', () => {
  it('has a header for every column, and a Total row', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([HOLDING, ETF]) });
    await screen.findByRole('table');

    for (const name of ['Holding', 'Form', 'Owner', 'Weight', 'Cost', 'Value', 'Gain', 'Actions']) {
      expect(within(table()).getByRole('columnheader', { name })).toBeInTheDocument();
    }
    const total = within(table()).getByRole('rowheader', { name: 'Total' }).closest('tr')!;
    // Grams and ETF units are different things, so the total keeps them apart.
    expect(within(total).getByText('20 g + 82 units')).toBeInTheDocument();
  });

  it('shows an ETF in units and the others in grams, with the owner by first name', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([HOLDING, ETF]), user: MEMBER_USER });
    await screen.findByRole('table');

    expect(within(table()).getByText('82 units')).toBeInTheDocument();
    expect(within(table()).getByText('20 g')).toBeInTheDocument();
    expect(within(table()).getAllByText('Ravi').length).toBe(2);
  });

  it('renders different kinds with distinct pill colours, not one flat colour', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([HOLDING, SGB]) });
    await screen.findByRole('table');

    const physical = within(table()).getByText('Physical');
    const sgb = within(table()).getByText('SGB');
    expect(physical.className).toMatch(/bg-caution\/\[0\.12\] text-caution-ink/);
    expect(sgb.className).toMatch(/bg-info\/\[0\.12\] text-info-ink/);
  });

  it('points a seller at Tax Centre, since the gain is not added to capital gains for them', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers() });
    await screen.findByRole('table');
    const holdings = screen.getByRole('region', { name: 'Gold holdings' });
    expect(within(holdings).getByText(/Use Sell on a row to record a sale/)).toBeInTheDocument();
    expect(within(holdings).getByRole('link', { name: 'Tax Centre' })).toHaveAttribute('href', '/tax');
  });
});

describe('Gold page — price used for valuation', () => {
  it('shows the latest per-gram price, ignoring an ETF\'s per-unit price', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([HOLDING, SGB, ETF]) });
    await screen.findByRole('table');

    const card = screen.getByRole('region', { name: 'Price per gram' });
    expect(within(card).getByText('₹6,250')).toBeInTheDocument();
    expect(within(card).getByText(/updated 01\/12\/2026/)).toBeInTheDocument();
  });

  it('across the family, does not count another member\'s own price as stale', async () => {
    const THEIRS = { ...SGB, userId: 'u-other', currentPricePerGram: '6000' };
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([HOLDING, THEIRS]) });
    await screen.findByRole('table');
    expect(screen.getByText(/Latest price set in the family/)).toBeInTheDocument();
    expect(screen.queryByText(/still on another price/)).toBeNull();
  });

  it('flags holdings still on another price', async () => {
    const OLD = { ...SGB, currentPricePerGram: '6000' };
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([HOLDING, OLD]) });
    await screen.findByRole('table');
    expect(screen.getByText(/1 holding still on another price/)).toBeInTheDocument();
  });

  it('sends one price for the whole page, then says how many holdings took it', async () => {
    const user = userEvent.setup();
    let body: unknown;
    let query: string | null = null;
    renderPage(<GoldPage />, {
      route: '/gold',
      user: MEMBER_USER,
      handlers: [
        ...goldHandlers([HOLDING, SGB]),
        http.put(url('/investments/gold/price'), async ({ request }) => {
          body = await request.json();
          query = new URL(request.url).search;
          return HttpResponse.json({ data: { pricePerGram: 7000, updatedCount: 2, types: ['PHYSICAL', 'SGB', 'DIGITAL'] } });
        }),
      ],
    });
    await screen.findByRole('table');

    const update = screen.getByRole('button', { name: 'Update price' });
    expect(update).toBeDisabled();
    await user.type(screen.getByLabelText(/new price/i), '7000');
    await user.click(update);

    await waitFor(() => expect(body).toEqual({ pricePerGram: 7000 }));
    expect(query).toBe('');
    expect(await screen.findByText('Price updated on 2 holdings')).toBeInTheDocument();
  });

  it('an admin viewing one member sets that member\'s price', async () => {
    const user = userEvent.setup();
    let query = '';
    renderPage(<GoldPage viewUserId="u-member" />, {
      route: '/gold',
      handlers: [
        ...goldHandlers(),
        http.put(url('/investments/gold/price'), ({ request }) => {
          query = new URL(request.url).search;
          return HttpResponse.json({ data: { pricePerGram: 7000, updatedCount: 1, types: [] } });
        }),
      ],
    });
    await screen.findByRole('table');
    await user.type(screen.getByLabelText(/new price/i), '7000');
    await user.click(screen.getByRole('button', { name: 'Update price' }));
    await waitFor(() => expect(query).toBe('?targetUserId=u-member'));
  });

  it('family-wide, an admin is told to pick a member instead of getting the form', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers() });
    await screen.findByRole('table');
    expect(screen.queryByLabelText(/new price/i)).toBeNull();
    expect(screen.getByText(/select a member in the sidebar/i)).toBeInTheDocument();
  });

  it('has no price to show when only ETFs are held', async () => {
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([ETF]), user: MEMBER_USER });
    await screen.findByRole('table');
    expect(screen.getByText(/no per-gram gold holdings/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/new price/i)).toBeNull();
  });
});

// ─── Recording a sale ────────────────────────────────────────────────────────

/**
 * Kept alongside the EXISTING destructive delete button, deliberately — they mean
 * different things. Delete is "this shouldn't exist" (a mistake); Sell is "I actually
 * owned this and got rid of it" (a real event worth a permanent record).
 */
describe('Gold page — recording a sale', () => {
  it('opens a sale confirmation from the row, and delete still works alongside it', async () => {
    const user = userEvent.setup();
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers(), user: MEMBER_USER });
    await screen.findByRole('table');

    expect(within(table()).getByRole('button', { name: 'Delete Wedding bangles' })).toBeInTheDocument();

    await user.click(within(table()).getByRole('button', { name: 'Sell Wedding bangles' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a sale' });
    expect(within(dialog).getByLabelText(/what did you sell/i)).toHaveDisplayValue('Wedding bangles · Ravi · 20 g');
  });

  it('a row\'s Sell offers only that holding, and a sold one has no Sell', async () => {
    const user = userEvent.setup();
    const SOLD = { ...SGB, soldAt: '2026-06-01T00:00:00.000Z', salePrice: '70000' };
    renderPage(<GoldPage />, { route: '/gold', handlers: goldHandlers([HOLDING, ETF, SOLD]), user: MEMBER_USER });
    await screen.findByRole('table');

    expect(screen.queryByRole('button', { name: 'Record a sale' })).toBeNull();
    expect(within(table()).queryByRole('button', { name: 'Sell 2028 Series SGB' })).toBeNull();
    await user.click(within(table()).getByRole('button', { name: 'Sell Gold BeES' }));
    const picker = await screen.findByLabelText(/what did you sell/i);
    const options = within(picker).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Gold BeES · Ravi · 82 units']);
  });

  it('sends the sale price and date, and confirms with a success toast', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<GoldPage />, {
      route: '/gold',
      user: MEMBER_USER,
      handlers: [
        ...goldHandlers(),
        http.post(url('/investments/gold/g-1/sell'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...HOLDING, soldAt: '2026-06-01T00:00:00.000Z', salePrice: 130000 } });
        }),
      ],
    });
    await screen.findByRole('table');
    await user.click(within(table()).getByRole('button', { name: 'Sell Wedding bangles' }));

    const priceInput = await screen.findByLabelText(/sale amount/i);
    expect(priceInput).toHaveValue('1,25,000'); // starts at today's value
    await user.clear(priceInput);
    await user.type(priceInput, '130000');
    await user.click(screen.getByRole('button', { name: 'Record sale' }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ salePrice: 130000 });
    await waitFor(() => {
      expect(screen.getByText(/sale recorded/i)).toBeInTheDocument();
    });
  });

  it('invalidates the assets cache after a sale, so a linked holding stops looking like available collateral', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<GoldPage />, {
      route: '/gold',
      user: MEMBER_USER,
      handlers: [
        ...goldHandlers(),
        http.post(url('/investments/gold/g-1/sell'), () => HttpResponse.json({
          data: { ...HOLDING, soldAt: '2026-06-01T00:00:00.000Z', salePrice: 130000 },
        })),
      ],
    });
    await screen.findByRole('table');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(within(table()).getByRole('button', { name: 'Sell Wedding bangles' }));
    await user.click(await screen.findByRole('button', { name: 'Record sale' }));

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['assets'] });
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['report-networth'] });
  });

  it('surfaces the loan-collateral guard as a toast — gold DOES secure loans', async () => {
    const user = userEvent.setup();
    renderPage(<GoldPage />, {
      route: '/gold',
      user: MEMBER_USER,
      handlers: [
        ...goldHandlers(),
        http.post(url('/investments/gold/g-1/sell'), () => HttpResponse.json(
          { message: 'This still secures an active loan (Muthoot Finance).' },
          { status: 409 },
        )),
      ],
    });
    await screen.findByRole('table');
    await user.click(within(table()).getByRole('button', { name: 'Sell Wedding bangles' }));
    await user.click(await screen.findByRole('button', { name: 'Record sale' }));

    await waitFor(() => {
      expect(screen.getAllByText(/active loan/i).length).toBeGreaterThan(0);
    });
  });

  it('once sold: no Sell, the sale price stands in for value, and totals leave it out', async () => {
    const SOLD = { ...HOLDING, soldAt: '2026-06-01T00:00:00.000Z', salePrice: '130000' };
    renderPage(<GoldPage />, { route: '/gold', user: MEMBER_USER, handlers: goldHandlers([SOLD, SGB]) });
    await screen.findByRole('table');

    expect(within(table()).queryByRole('button', { name: 'Sell Wedding bangles' })).toBeNull();
    expect(within(table()).getByText(/^Sold /)).toBeInTheDocument();
    expect(within(table()).getByText('Sale price')).toBeInTheDocument();
    expect(within(table()).getByText('₹1,30,000')).toBeInTheDocument();
    // The total is the SGB alone.
    const total = within(table()).getByRole('rowheader', { name: 'Total' }).closest('tr')!;
    expect(within(total).getByText('₹62,500')).toBeInTheDocument();
    // Delete remains available even once sold — a data-entry mistake can still be undone.
    expect(within(table()).getByRole('button', { name: 'Delete Wedding bangles' })).toBeInTheDocument();
  });
});

describe('Gold page — deleting a holding', () => {
  it('goes straight away when no payment is linked to it, and warns first when some are', async () => {
    const user = userEvent.setup();
    const deleted: string[] = [];
    let count = 0;
    let recurringRuleCount = 0;
    renderPage(<GoldPage />, {
      route: '/gold',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/transactions/asset-link-count'), () => HttpResponse.json({ data: { count, recurringRuleCount } })),
        http.delete(url('/investments/gold/g-1'), () => { deleted.push('g-1'); return HttpResponse.json({ data: null }); }),
        ...goldHandlers(),
      ],
    });
    await screen.findByRole('table');
    await user.click(within(table()).getByRole('button', { name: 'Delete Wedding bangles' }));
    await waitFor(() => expect(deleted).toEqual(['g-1']));
    expect(screen.queryByRole('dialog')).toBeNull();

    count = 4;
    recurringRuleCount = 2;
    await user.click(within(table()).getByRole('button', { name: 'Delete Wedding bangles' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete Wedding bangles?' });
    expect(dialog).toHaveTextContent('4 linked transactions will count as spending or income again');
    expect(dialog).toHaveTextContent('2 recurring rules will be unlinked from this holding');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted).toEqual(['g-1', 'g-1']));

    count = 0;
    recurringRuleCount = 1;
    await user.click(within(table()).getByRole('button', { name: 'Delete Wedding bangles' }));
    const ruleOnlyDialog = await screen.findByRole('dialog', { name: 'Delete Wedding bangles?' });
    expect(ruleOnlyDialog).toHaveTextContent('1 recurring rule will be unlinked from this holding');
    expect(ruleOnlyDialog).not.toHaveTextContent('linked payment');
    await user.click(within(ruleOnlyDialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleted).toEqual(['g-1', 'g-1', 'g-1']));
  });
});
