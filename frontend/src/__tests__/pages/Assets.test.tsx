/**
 * Assets page: the All assets overview, the Vehicles tab, and the tab shell that hosts
 * Gold and Real estate.
 *
 * Vehicles and other unsecured items could once only be created inline from the Loans
 * page's collateral picker; this page is where `assetsApi`'s CRUD is reached standalone.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import AssetsPage from '@/pages/investments/Assets';
import { renderPage, failOnConsoleError, SearchParamsProbe, pickMember } from '../support/renderPage';
import { url } from '../support/handlers';
import { server } from '../mswServer';
import { MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

// Every tab pill shows its count, so the page asks all three trackers on every tab. A
// test's own handlers win (renderPage puts them first); these answer anything it leaves out.
beforeEach(() => {
  server.use(
    http.get(url('/assets'), () => HttpResponse.json({ data: [] })),
    http.get(url('/investments/gold'), () => HttpResponse.json({ data: { holdings: [] } })),
    http.get(url('/investments/real-estate'), () => HttpResponse.json({ data: { properties: [] } })),
    http.get(url('/tax/house-property'), () => HttpResponse.json({ data: [] })),
    http.get(url('/documents'), () => HttpResponse.json({ data: [] })),
  );
});

const VEHICLE = {
  id: 'a-1',
  userId: 'u-member',
  assetType: 'VEHICLE',
  name: 'Honda City',
  value: 800000,
  realEstateId: null,
  goldHoldingId: null,
  notes: 'Reg: KA-01-AB-1234',
  loans: [],
};

// Represents a property tracked via RealEstate — must NOT appear on this page, or the
// same property would show twice with two different edit forms.
const LINKED_PROPERTY_ASSET = {
  id: 'a-2',
  userId: 'u-member',
  assetType: 'PROPERTY',
  name: 'Flat 3B',
  value: 8500000,
  realEstateId: 're-1',
  goldHoldingId: null,
  loans: [],
};

const assetHandlers = (assets: unknown[] = [VEHICLE, LINKED_PROPERTY_ASSET], captured?: (string | null)[]) => [
  http.get(url('/assets'), ({ request }) => {
    captured?.push(new URL(request.url).searchParams.get('targetUserId'));
    return HttpResponse.json({ data: assets });
  }),
];

const VEHICLE_POLICY = {
  id: 'ip-1', userId: 'u-member', policyType: 'VEHICLE',
  providerName: 'HDFC Ergo', policyName: 'Honda City Cover', endDate: '2027-05-01T00:00:00.000Z',
};
const HEALTH_POLICY = { id: 'ip-2', userId: 'u-member', policyType: 'HEALTH', providerName: 'Star Health', policyName: 'Family Floater' };

const insuranceHandlers = (policies: unknown[] = [VEHICLE_POLICY, HEALTH_POLICY]) => [
  http.get(url('/insurance'), () => HttpResponse.json({ data: policies })),
];

// Legitimately exists: created via the Loans page's inline collateral creator without
// linking it to a real GoldHolding (Loans.tsx's picker is optional). Renders on this
// page because Assets.tsx:70 only filters out goldHoldingId-LINKED rows.
const UNLINKED_GOLD_ASSET = {
  id: 'a-3',
  userId: 'u-member',
  assetType: 'GOLD',
  name: 'Loose gold coins',
  value: 150000,
  realEstateId: null,
  goldHoldingId: null,
  loans: [],
};

const HOLDING = {
  id: 'g-1',
  type: 'PHYSICAL',
  description: 'Wedding bangles',
  quantityGrams: 20,
  purchasePricePerGram: 5000,
  currentPricePerGram: 6250,
  purchaseDate: '2024-05-01T00:00:00.000Z',
  notes: 'Locker A',
};

// `userId`, not `targetUserId` — investmentsApi.getGold sends a differently-named param
// than assetsApi.getAll/create; the persistence tests below rely on this being right.
const goldHandlers = (holdings: unknown[] = [HOLDING], captured?: (string | null)[]) => [
  http.get(url('/investments/gold'), ({ request }) => {
    captured?.push(new URL(request.url).searchParams.get('userId'));
    return HttpResponse.json({
      data: { holdings, summary: { totalGrams: 20, totalCurrentValue: 125000, totalPurchaseValue: 100000, gain: 25000, gainPct: 25 } },
    });
  }),
];

const PROPERTY = {
  id: 're-1',
  propertyName: 'Koramangala Flat',
  location: 'Bengaluru',
  propertyType: 'RESIDENTIAL',
  purchasePrice: 5000000,
  currentValue: 8000000,
  purchaseDate: '2020-06-01T00:00:00.000Z',
  currentValueShare: 8000000,
  owners: [{ userId: 'u-member', userName: 'Member', sharePercent: 100 }],
};

// The Real estate tab also reads this FY's Schedule HP entries and the selected
// property's documents, so both are served (empty) alongside the property list.
const reHandlers = (properties: unknown[] = [PROPERTY], captured?: (string | null)[]) => [
  http.get(url('/investments/real-estate'), ({ request }) => {
    captured?.push(new URL(request.url).searchParams.get('userId'));
    return HttpResponse.json({
      data: { properties, summary: { totalCurrent: 8000000, totalPurchase: 5000000, unrealisedGain: 3000000, totalMonthlyRental: 0 } },
    });
  }),
  http.get(url('/tax/house-property'), () => HttpResponse.json({ data: [] })),
  http.get(url('/documents'), () => HttpResponse.json({ data: [] })),
];

const netWorthHandlers = (totalAssets = 17850000) => [
  http.get(url('/reports/net-worth-statement'), () => HttpResponse.json({ data: { totalAssets, totalLiabilities: 0, netWorth: totalAssets } })),
];

/** Everything the All assets overview reads: assets, gold, real estate and net worth. */
const overviewHandlers = (assets?: unknown[], opts: { gold?: unknown[]; properties?: unknown[]; totalAssets?: number } = {}) => [
  ...assetHandlers(assets),
  ...goldHandlers(opts.gold),
  ...reHandlers(opts.properties),
  ...netWorthHandlers(opts.totalAssets),
];

const tab = (name: RegExp) => screen.getByRole('tab', { name });

describe('Assets page — tabs', () => {
  it('defaults to All: one list of property, gold and vehicles, with All selected and a count on each tab', async () => {
    renderPage(<AssetsPage />, { route: '/assets', handlers: overviewHandlers() });
    expect(await screen.findByText('Koramangala Flat')).toBeInTheDocument();
    expect(await screen.findByText('Honda City')).toBeInTheDocument();
    expect(await screen.findByText('Wedding bangles')).toBeInTheDocument();
    expect(tab(/^all\b/i)).toHaveTextContent('All3');
    expect(tab(/^gold\b/i)).toHaveTextContent('Gold1');
    expect(tab(/vehicles/i)).toHaveTextContent('Vehicles1');
    expect(tab(/^all\b/i)).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('heading', { level: 1, name: 'Assets' })).toBeInTheDocument();
  });

  it('?tab=gold mounts the Gold page under the same tab bar', async () => {
    renderPage(<AssetsPage />, { route: '/assets?tab=gold', handlers: [...assetHandlers(), ...goldHandlers()] });
    expect(await screen.findAllByText('Wedding bangles')).not.toHaveLength(0);
    expect(tab(/^gold\b/i)).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: /add asset/i })).not.toBeInTheDocument();
  });

  it('clicking the Gold tab swaps the content and the URL', async () => {
    const user = userEvent.setup();
    renderPage(<><AssetsPage /><SearchParamsProbe /></>, { route: '/assets', handlers: overviewHandlers() });
    await screen.findByText('Honda City');
    expect(screen.getByTestId('search-params')).toHaveTextContent('');

    await user.click(tab(/^gold\b/i));

    expect(await screen.findAllByText('Wedding bangles')).not.toHaveLength(0);
    expect(screen.queryByText('Honda City')).not.toBeInTheDocument();
    expect(screen.getByTestId('search-params')).toHaveTextContent('tab=gold');
  });

  it('a gold or property name in the All list opens the tab that tracks it', async () => {
    const user = userEvent.setup();
    renderPage(<><AssetsPage /><SearchParamsProbe /></>, { route: '/assets', handlers: overviewHandlers() });

    await user.click(await screen.findByRole('button', { name: 'Wedding bangles' }));
    expect(screen.getByTestId('search-params')).toHaveTextContent('tab=gold');

    await user.click(tab(/^all\b/i));
    await user.click(await screen.findByRole('button', { name: 'Koramangala Flat' }));
    expect(screen.getByTestId('search-params')).toHaveTextContent('tab=real-estate');
  });

  it('?tab=vehicles shows the Vehicles tab under the one Assets title', async () => {
    renderPage(<AssetsPage />, { route: '/assets?tab=vehicles', handlers: assetHandlers() });
    expect(await screen.findByRole('article', { name: 'Honda City' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Assets' })).toBeInTheDocument();
    expect(tab(/vehicles/i)).toHaveAttribute('aria-selected', 'true');
  });

  it('Add asset on the overview opens Add asset on Gold, which has its own tracker', async () => {
    const user = userEvent.setup();
    renderPage(<AssetsPage />, {
      route: '/assets', user: MEMBER_USER, handlers: [...overviewHandlers(), ...insuranceHandlers()],
    });
    await screen.findByText('Honda City');
    await user.click(screen.getByRole('button', { name: /add asset/i }));

    const dialog = await screen.findByRole('dialog', { name: 'Add asset' });
    expect(within(dialog).getByRole('button', { name: 'Gold' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('editing an existing unlinked GOLD asset keeps GOLD selected, not silently rewritten', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AssetsPage />, {
      route: '/assets',
      user: MEMBER_USER,
      handlers: [
        ...overviewHandlers([VEHICLE, UNLINKED_GOLD_ASSET]),
        ...insuranceHandlers(),
        http.put(url('/assets/a-3'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...UNLINKED_GOLD_ASSET, ...body } });
        }),
      ],
    });
    await screen.findByText('Loose gold coins');
    await user.click(screen.getByRole('button', { name: 'Edit Loose gold coins' }));

    const typeSelect = (await screen.findByLabelText(/^type/i)) as HTMLSelectElement;
    expect(typeSelect.value).toBe('GOLD');

    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(body).toBeDefined());
    // Must round-trip unchanged — the regression this guards is a silent fallback to
    // the dropdown's first option (PROPERTY) when GOLD isn't among its <option>s.
    expect(body.assetType).toBe('GOLD');
  });

  it('resets modal state on tab switch — does not silently reappear on return', async () => {
    const user = userEvent.setup();
    renderPage(<AssetsPage />, {
      route: '/assets', user: MEMBER_USER, handlers: [...overviewHandlers(), ...insuranceHandlers()],
    });
    await screen.findByText('Honda City');
    await user.click(screen.getByRole('button', { name: /add asset/i }));
    await screen.findByRole('heading', { name: /^add asset$/i });

    await user.click(tab(/^gold\b/i));
    await screen.findAllByText('Wedding bangles');
    expect(screen.queryByRole('heading', { name: /^add asset$/i })).not.toBeInTheDocument();

    // The round trip is the actual test: unmounting the body would already hide the
    // modal on the gold tab, but only the reset effect prevents it reappearing here.
    await user.click(tab(/^all\b/i));
    await screen.findByText('Honda City');
    expect(screen.queryByRole('heading', { name: /^add asset$/i })).not.toBeInTheDocument();
  });

  it('?tab=real-estate mounts the property page', async () => {
    renderPage(<AssetsPage />, { route: '/assets?tab=real-estate', handlers: [...assetHandlers(), ...reHandlers()] });
    expect(await screen.findAllByText('Koramangala Flat')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: /add asset/i })).not.toBeInTheDocument();
  });

  it('does not fetch /assets while landing directly on the real-estate tab', async () => {
    // Deliberately NO assetHandlers() — under MSW onUnhandledRequest:'error', a stray
    // GET /assets while landing directly on the real-estate tab would fail the test.
    renderPage(<><AssetsPage /><SearchParamsProbe /></>, { route: '/assets?tab=real-estate', handlers: reHandlers() });

    expect(await screen.findAllByText('Koramangala Flat')).not.toHaveLength(0);
    expect(screen.getByTestId('search-params')).toHaveTextContent('tab=real-estate');
  });

  it('from the Gold tab, clicking Real estate swaps the URL param rather than appending it', async () => {
    const user = userEvent.setup();
    renderPage(<><AssetsPage /><SearchParamsProbe /></>, {
      route: '/assets?tab=gold', handlers: [...assetHandlers(), ...goldHandlers(), ...reHandlers()],
    });
    await screen.findAllByText('Wedding bangles');

    await user.click(tab(/real estate/i));

    expect(await screen.findAllByText('Koramangala Flat')).not.toHaveLength(0);
    expect(screen.queryByText('Wedding bangles')).not.toBeInTheDocument();
    expect(screen.getByTestId('search-params')).toHaveTextContent('tab=real-estate');
    // The bug this catches: appending instead of replacing would leave the stale
    // tab=gold param alongside the new one.
    expect(screen.getByTestId('search-params').textContent).not.toContain('gold');
  });

  it('an unknown ?tab value falls back to All assets, never a blank page', async () => {
    renderPage(<AssetsPage />, { route: '/assets?tab=bogus', handlers: overviewHandlers() });
    await screen.findByText('Honda City');
    expect(tab(/^all\b/i)).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('region', { name: 'Everything you own outside the bank' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Price per gram' })).not.toBeInTheDocument();
  });

  it('?tab=constructor also falls back — an object-key lookup would wrongly accept it', async () => {
    // The reason the tab guard is TABS.includes(v), not TAB_META[v]: a plain object's
    // inherited keys (constructor, toString, __proto__, ...) are truthy lookups too.
    renderPage(<AssetsPage />, { route: '/assets?tab=constructor', handlers: overviewHandlers() });
    await screen.findByText('Honda City');
    expect(tab(/^all\b/i)).toHaveAttribute('aria-selected', 'true');
  });

  it('discards RealEstatePage modal state on tab switch — unmount, not a reset effect', async () => {
    const user = userEvent.setup();
    renderPage(<AssetsPage />, {
      route: '/assets?tab=real-estate', user: MEMBER_USER, handlers: [...assetHandlers(), ...reHandlers()],
    });
    await screen.findAllByText('Koramangala Flat');
    await user.click(screen.getByRole('button', { name: /add property/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Add asset' });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(tab(/vehicles/i));
    await screen.findByText('Honda City');

    await user.click(tab(/real estate/i));
    await screen.findAllByText('Koramangala Flat');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('Assets page — member filter persists across tabs', () => {
  it('a selection made on Vehicles survives Gold -> Real estate -> back to Vehicles, sent as the real outgoing param on each', async () => {
    const user = userEvent.setup();
    const assetRequests: (string | null)[] = [];
    const goldRequests: (string | null)[] = [];
    const reRequests: (string | null)[] = [];
    renderPage(<AssetsPage />, {
      memberSwitch: true,
      route: '/assets?tab=vehicles',
      handlers: [
        ...assetHandlers(undefined, assetRequests),
        ...goldHandlers(undefined, goldRequests),
        ...reHandlers(undefined, reRequests),
      ],
    });
    await screen.findByText('Honda City');

    // Initial mount fetches family-wide (targetUserId absent, captured as null) before
    // any selection is made.
    await waitFor(() => expect(assetRequests).toEqual([null]));
    await pickMember(user, 'Ravi');
    await waitFor(() => expect(assetRequests).toEqual([null, 'u-member']));

    await user.click(tab(/^gold\b/i));
    await screen.findAllByText('Wedding bangles');
    // The tab counts fetch every tracker from the first render, so the one unscoped
    // fetch is the initial family-wide one; every fetch after the pick must be scoped.
    expect(goldRequests[0]).toBeNull();
    expect(goldRequests.slice(1)).not.toHaveLength(0);
    expect(goldRequests.slice(1).every((r) => r === 'u-member')).toBe(true);
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/);

    await user.click(tab(/real estate/i));
    await screen.findAllByText('Koramangala Flat');
    expect(reRequests[0]).toBeNull();
    expect(reRequests.slice(1)).not.toHaveLength(0);
    expect(reRequests.slice(1).every((r) => r === 'u-member')).toBe(true);
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/);

    await user.click(tab(/vehicles/i));
    await screen.findByText('Honda City');
    // The assets query feeds the tab counts, so it stays scoped to the pick throughout:
    // no unscoped fetch ever follows the selection.
    expect(assetRequests[0]).toBeNull();
    expect(assetRequests.slice(1).every((r) => r === 'u-member')).toBe(true);
    expect(screen.getByRole('article', { name: 'Honda City' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/);
  });

  it('changing the member while on the Gold tab immediately re-scopes it, not just the tab switched from', async () => {
    const user = userEvent.setup();
    const goldRequests: (string | null)[] = [];
    renderPage(<AssetsPage />, {
      memberSwitch: true,
      route: '/assets?tab=gold',
      handlers: [...assetHandlers(), ...goldHandlers(undefined, goldRequests)],
    });
    await screen.findAllByText('Wedding bangles');
    await waitFor(() => expect(goldRequests).toEqual([null]));

    await pickMember(user, 'Ravi');

    await waitFor(() => expect(goldRequests).toEqual([null, 'u-member']));
  });

  it('the selector is absent for a MEMBER role on every tab', async () => {
    renderPage(<AssetsPage />, {
      route: '/assets', user: MEMBER_USER, handlers: overviewHandlers(), memberSwitch: true,
    });
    await screen.findByText('Honda City');
    // A member's "Showing" is a fixed label, never a control.
    expect(await screen.findByText('Mine + shared')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Whose money to show' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(tab(/^gold\b/i));
    await screen.findAllByText('Wedding bangles');
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();

    await user.click(tab(/real estate/i));
    await screen.findAllByText('Koramangala Flat');
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });
});

describe('Assets page — All assets overview', () => {
  it('works out the summary tiles from the trackers, each class as a share of physical assets', async () => {
    renderPage(<AssetsPage />, { route: '/assets', handlers: overviewHandlers() });
    const tiles = await screen.findByRole('region', { name: 'Asset summary' });
    // 80,00,000 property + 20 g × 6,250 gold + 8,00,000 car = 89,25,000.
    expect(await within(tiles).findByText('₹89,25,000')).toBeInTheDocument();
    expect(within(tiles).getByText('3 things you own')).toBeInTheDocument();
    expect(within(tiles).getByText('₹80,00,000')).toBeInTheDocument();
    expect(within(tiles).getByText('90% of physical assets')).toBeInTheDocument();
    expect(within(tiles).getByText('₹1,25,000')).toBeInTheDocument();
    expect(within(tiles).getByText('1% of physical assets')).toBeInTheDocument();
    expect(within(tiles).getByText('9% of physical assets')).toBeInTheDocument();
    // No class tile for one with nothing in it.
    expect(within(tiles).queryByText('Other')).not.toBeInTheDocument();
  });

  it('counts Decimal-string money from the API as numbers, and leaves sold things out of the totals', async () => {
    const soldCar = { ...VEHICLE, id: 'a-9', name: 'Old Alto', value: '200000', soldAt: '2026-01-01T00:00:00.000Z', salePrice: '150000' };
    renderPage(<AssetsPage />, {
      route: '/assets',
      handlers: overviewHandlers([{ ...VEHICLE, value: '800000' }, soldCar], {
        properties: [{ ...PROPERTY, currentValue: '8000000', currentValueShare: '8000000', purchasePrice: '5000000' }],
        gold: [{ ...HOLDING, quantityGrams: '20', currentPricePerGram: '6250', purchasePricePerGram: '5000' }],
      }),
    });
    await screen.findByText('Wedding bangles');
    const tiles = screen.getByRole('region', { name: 'Asset summary' });
    expect(within(tiles).getByText('₹89,25,000')).toBeInTheDocument();
    expect(within(tiles).getByText('3 things you own')).toBeInTheDocument();
    // The sold car is history, not a vehicle you still own.
    expect(screen.queryByText('Old Alto')).not.toBeInTheDocument();
  });

  it('describes each line by kind and detail, and only claims a use the data supports', async () => {
    const letOut = { ...PROPERTY, rentalIncomeMonthly: 25000 };
    const plain = { ...PROPERTY, id: 're-2', propertyName: 'Whitefield Flat', location: 'Whitefield, Bengaluru' };
    renderPage(<AssetsPage />, { route: '/assets', handlers: overviewHandlers(undefined, { properties: [letOut, plain] }) });
    const list = await screen.findByRole('region', { name: 'Everything you own outside the bank' });
    expect(await within(list).findByText('Real estate, Let out, Bengaluru')).toBeInTheDocument();
    const plainLine = within(list).getByRole('button', { name: 'Whitefield Flat' }).closest('li') as HTMLElement;
    expect(within(plainLine).queryByText(/Let out/)).not.toBeInTheDocument();
    expect(within(plainLine).getByText(/^Real estate, .*Whitefield$/)).toBeInTheDocument();
    expect(within(list).getByText('Gold, 20 g, Physical')).toBeInTheDocument();
  });

  it('lists unlinked property and gold assets and anything OTHER alongside the rest, never a linked property', async () => {
    const unlinkedProperty = { ...LINKED_PROPERTY_ASSET, id: 'a-6', name: 'Farmhouse', realEstateId: null };
    const otherItem = { id: 'a-4', userId: 'u-member', assetType: 'OTHER', name: 'Antique Clock', value: 50000, realEstateId: null, goldHoldingId: null, loans: [] };
    renderPage(<AssetsPage />, {
      route: '/assets', handlers: overviewHandlers([VEHICLE, LINKED_PROPERTY_ASSET, unlinkedProperty, otherItem, UNLINKED_GOLD_ASSET]),
    });
    const list = await screen.findByRole('region', { name: 'Everything you own outside the bank' });
    expect(await within(list).findByText('Farmhouse')).toBeInTheDocument();
    expect(within(list).getByText('Antique Clock')).toBeInTheDocument();
    expect(within(list).getByText('Loose gold coins')).toBeInTheDocument();
    expect(within(list).getByText('Honda City')).toBeInTheDocument();
    // Tracked on the Real estate tab, so never listed twice with two edit forms.
    expect(screen.queryByText('Flat 3B')).not.toBeInTheDocument();
  });

  it('"Add other asset" opens Add asset on Other', async () => {
    const user = userEvent.setup();
    renderPage(<AssetsPage />, { route: '/assets', user: MEMBER_USER, handlers: overviewHandlers() });
    await screen.findByText('Honda City');
    await user.click(screen.getByRole('button', { name: /add other asset/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Add asset' });
    expect(within(dialog).getByRole('button', { name: 'Other' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).queryByLabelText(/^Make and model/)).not.toBeInTheDocument();
  });

  it('hides Add asset for an admin viewing the whole family', async () => {
    renderPage(<AssetsPage />, { route: '/assets', handlers: overviewHandlers() });
    await screen.findByText('Honda City');
    expect(screen.queryByRole('button', { name: /add asset/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /add other asset/i })).not.toBeInTheDocument();
  });

  it('a row\'s Sell records that one sale and posts to the tracker that owns it', async () => {
    const user = userEvent.setup();
    let soldId: string | undefined;
    let body: any;
    const { queryClient } = renderPage(<AssetsPage />, {
      route: '/assets',
      user: MEMBER_USER,
      handlers: [
        ...overviewHandlers([VEHICLE, { ...VEHICLE, id: 'a-8', name: 'Sold Alto', soldAt: '2025-01-01T00:00:00.000Z' }]),
        http.post(url('/investments/real-estate/:id/sell'), async ({ request, params }) => {
          soldId = params.id as string;
          body = await request.json();
          return HttpResponse.json({ data: { ...PROPERTY, soldAt: body.date, salePrice: body.salePrice } });
        }),
      ],
    });
    await screen.findByText('Wedding bangles');
    expect(screen.queryByText('Sold Alto')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /record a sale/i })).not.toBeInTheDocument();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('button', { name: 'Sell Koramangala Flat' }));
    const picker = await screen.findByLabelText(/what did you sell/i);
    const labels = Array.from(picker.querySelectorAll('option')).map((o) => o.textContent);
    expect(labels).toEqual(['Koramangala Flat · Bengaluru']);

    await user.click(screen.getByRole('button', { name: 'Record sale' }));

    await waitFor(() => expect(soldId).toBe('re-1'));
    expect(body).toMatchObject({ salePrice: 8000000 });
    expect(await screen.findByText(/sale recorded/i)).toBeInTheDocument();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['realestate'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['report-networth'] });
  });
});

describe('Assets page — Vehicles tab', () => {
  const VEHICLES = '/assets?tab=vehicles';

  it('shows an unsecured vehicle but NOT a property already tracked via Real estate', async () => {
    renderPage(<AssetsPage />, { route: VEHICLES, handlers: assetHandlers() });
    await screen.findByText('Honda City');
    expect(screen.queryByText('Flat 3B')).not.toBeInTheDocument();
  });

  it('shows the empty state when there are no vehicles', async () => {
    renderPage(<AssetsPage />, { route: VEHICLES, user: MEMBER_USER, handlers: assetHandlers([LINKED_PROPERTY_ASSET]) });
    expect(await screen.findByText(/no vehicles yet/i)).toBeInTheDocument();
  });

  // Regression guard: the VEHICLE branch of this form adds ~6 extra fields
  // (vehicleType/make/model/registration/fuelType/insurance), so without a height cap
  // and scroll, the form can grow past the viewport with no way to reach Add/Cancel.
  it('caps the Edit asset modal height and makes it scrollable', async () => {
    const user = userEvent.setup();
    renderPage(<AssetsPage />, { route: VEHICLES, user: MEMBER_USER, handlers: [...assetHandlers(), ...insuranceHandlers()] });
    await screen.findByText('Honda City');

    await user.click(screen.getByRole('button', { name: 'Edit Honda City' }));
    const heading = await screen.findByRole('heading', { name: /^edit asset$/i });
    expect(heading.parentElement?.className).toMatch(/max-h-\[90vh\]/);
    expect(heading.parentElement?.className).toMatch(/overflow-y-auto/);
  });

  it('a MEMBER can add a vehicle from the Vehicles tab', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AssetsPage />, {
      route: VEHICLES,
      user: MEMBER_USER,
      handlers: [
        ...assetHandlers(),
        ...insuranceHandlers(),
        http.post(url('/assets'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...VEHICLE, id: 'a-new', name: body.name } }, { status: 201 });
        }),
      ],
    });
    await screen.findByText('Honda City');

    await user.click(screen.getByRole('button', { name: /add vehicle/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Add asset' });
    await user.click(within(dialog).getByRole('button', { name: 'Two-wheeler' }));
    await user.type(within(dialog).getByLabelText(/^Make and model/), 'Royal Enfield');
    await user.type(within(dialog).getByLabelText(/^Value today/), '250000');
    await user.click(within(dialog).getByRole('button', { name: 'Add vehicle' }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ name: 'Royal Enfield', value: 250000, vehicleType: 'TWO_WHEELER' });
  });

  it('invalidates the insurance cache after editing an asset, so a newly-linked policy shows it', async () => {
    const user = userEvent.setup();
    let body: any;
    const { queryClient } = renderPage(<AssetsPage />, {
      route: VEHICLES,
      user: MEMBER_USER,
      handlers: [
        ...assetHandlers(),
        ...insuranceHandlers(),
        http.put(url('/assets/:id'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...VEHICLE, ...body } });
        }),
      ],
    });
    await screen.findByText('Honda City');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('button', { name: 'Edit Honda City' }));
    await user.selectOptions(await screen.findByLabelText(/vehicle type/i), 'TWO_WHEELER');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['insurance'] });
    });
    expect(body).toBeDefined();
  });

  it('the insurance picker lists only VEHICLE-type policies, and posts the selected one', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AssetsPage />, {
      route: VEHICLES,
      user: MEMBER_USER,
      handlers: [
        ...assetHandlers(),
        ...insuranceHandlers(),
        http.put(url('/assets/:id'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...VEHICLE, ...body } });
        }),
      ],
    });
    await screen.findByText('Honda City');

    await user.click(screen.getByRole('button', { name: 'Edit Honda City' }));
    await user.selectOptions(await screen.findByLabelText(/vehicle type/i), 'TWO_WHEELER');

    const insuranceSelect = await screen.findByLabelText(/insurance policy/i);
    expect(await screen.findByText(/HDFC Ergo/i)).toBeInTheDocument();
    expect(screen.queryByText(/Star Health/i)).not.toBeInTheDocument();
    await user.selectOptions(insuranceSelect, 'ip-1');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ insurancePolicyId: 'ip-1' });
  });

  it('cannot save a VEHICLE without a vehicle type', async () => {
    const user = userEvent.setup();
    renderPage(<AssetsPage />, {
      route: VEHICLES, user: MEMBER_USER, handlers: [...assetHandlers(), ...insuranceHandlers()],
    });
    await screen.findByText('Honda City');

    await user.click(screen.getByRole('button', { name: 'Edit Honda City' }));
    await screen.findByRole('heading', { name: /^edit asset$/i });
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => {
      expect(screen.getByText(/required for a vehicle/i)).toBeInTheDocument();
    });
  });

  it('shows purchase date and vehicle type on the card', async () => {
    const vehicleWithDetail = { ...VEHICLE, purchaseDate: '2022-05-01T00:00:00.000Z', vehicleType: 'FOUR_WHEELER' };
    renderPage(<AssetsPage />, { route: VEHICLES, handlers: assetHandlers([vehicleWithDetail]) });
    await screen.findByText('Honda City');

    const card = screen.getByRole('article', { name: 'Honda City' });
    expect(within(card).getByText(/4-wheeler/i)).toBeInTheDocument();
    expect(within(card).getByText('2022')).toBeInTheDocument();
    expect(within(card).getByText('01/05/2022')).toBeInTheDocument();
  });

  it('a vehicle card shows a masked plate, the policy renewal, and the loan it secures', async () => {
    const car = {
      ...VEHICLE, registrationNumber: 'KA01AB1234', purchaseDate: '2022-05-01T00:00:00.000Z',
      insurancePolicy: { id: 'ip-1', policyType: 'VEHICLE', providerName: 'HDFC Ergo', policyName: 'Honda City Cover', endDate: '2027-05-01T00:00:00.000Z' },
      loans: [{ id: 'loan-1', lenderName: 'HDFC Bank', loanType: 'AUTO', outstandingBalance: '300000' }],
    };
    const scooter = { ...VEHICLE, id: 'a-5', name: 'Ather 450X', value: 120000, fuelType: 'ELECTRIC' };
    renderPage(<AssetsPage />, { route: VEHICLES, handlers: assetHandlers([car, scooter]) });
    const carCard = await screen.findByRole('article', { name: 'Honda City' });
    expect(within(carCard).getByText('2022, KA 01 ··· 1234')).toBeInTheDocument();
    expect(within(carCard).getByText('HDFC Ergo, renews 01/05/2027')).toBeInTheDocument();
    expect(within(carCard).getByRole('link', { name: /HDFC Bank car loan, ₹3,00,000 left/ })).toHaveAttribute('href', '/loans');
    const scooterCard = screen.getByRole('article', { name: 'Ather 450X' });
    expect(within(scooterCard).getByRole('button', { name: 'Link a policy' })).toBeInTheDocument();
    expect(within(scooterCard).getByText('None')).toBeInTheDocument();
  });

  it('gives the asset-type, vehicle-type, and fuel-type chips on one card three distinct colors, not one collapsed color (Q5)', async () => {
    const vehicleWithDetail = { ...VEHICLE, vehicleType: 'FOUR_WHEELER', fuelType: 'ELECTRIC' };
    renderPage(<AssetsPage />, { route: VEHICLES, handlers: assetHandlers([vehicleWithDetail]) });
    await screen.findByText('Honda City');

    const assetTypeChip = screen.getAllByText('Vehicle').find((el) => el.tagName === 'SPAN')!;
    const vehicleTypeChip = screen.getByText('4-Wheeler');
    const fuelTypeChip = screen.getAllByText('Electric').find((el) => el.tagName === 'SPAN')!;
    expect(assetTypeChip.className).toMatch(/bg-muted text-subtle/);
    expect(vehicleTypeChip.className).toMatch(/bg-pink\/\[0\.12\] text-pink-ink/);
    expect(fuelTypeChip.className).toMatch(/bg-success\/\[0\.12\] text-success-ink/);
    const classNames = [assetTypeChip.className, vehicleTypeChip.className, fuelTypeChip.className];
    expect(new Set(classNames).size).toBe(3);
  });

  it('edit form repopulates purchase date and vehicle type, and saves changes to both', async () => {
    const user = userEvent.setup();
    const vehicleWithDetail = { ...VEHICLE, purchaseDate: '2022-05-01T00:00:00.000Z', vehicleType: 'FOUR_WHEELER' };
    let body: any;
    renderPage(<AssetsPage />, {
      route: VEHICLES,
      user: MEMBER_USER,
      handlers: [
        ...assetHandlers([vehicleWithDetail]),
        ...insuranceHandlers(),
        http.put(url('/assets/a-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...vehicleWithDetail, ...body } });
        }),
      ],
    });
    await screen.findByText('Honda City');

    await user.click(screen.getByRole('button', { name: 'Edit Honda City' }));

    const dateInput = (await screen.findByLabelText(/purchase date/i)) as HTMLInputElement;
    expect(dateInput.value).toBe('2022-05-01');
    const vehicleTypeSelect = screen.getByLabelText(/vehicle type/i) as HTMLSelectElement;
    expect(vehicleTypeSelect.value).toBe('FOUR_WHEELER');

    await user.selectOptions(vehicleTypeSelect, 'TWO_WHEELER');
    await user.clear(dateInput);
    await user.type(dateInput, '2023-08-15');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ vehicleType: 'TWO_WHEELER', purchaseDate: '2023-08-15' });
  });

  it('edit form pre-selects an already-linked insurance policy once the async picker loads, not "Not linked"', async () => {
    const user = userEvent.setup();
    const linkedVehicle = {
      ...VEHICLE, vehicleType: 'FOUR_WHEELER', insurancePolicyId: 'ip-1',
      insurancePolicy: { id: 'ip-1', policyType: 'VEHICLE', providerName: 'HDFC Ergo', policyName: 'Honda City Cover' },
    };
    let body: any;
    renderPage(<AssetsPage />, {
      route: VEHICLES,
      user: MEMBER_USER,
      handlers: [
        ...assetHandlers([linkedVehicle]),
        ...insuranceHandlers(),
        http.put(url('/assets/a-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...linkedVehicle, ...body } });
        }),
      ],
    });
    await screen.findByText('Honda City');
    await user.click(screen.getByRole('button', { name: 'Edit Honda City' }));

    const insuranceSelect = (await screen.findByLabelText(/insurance policy/i)) as HTMLSelectElement;
    // The regression this guards: the picker's options arrive from an async query gated
    // on the form being open, so an uncontrolled select applies the reset value before
    // the matching <option> exists and silently settles on "Not linked" once it does.
    await waitFor(() => expect(insuranceSelect.value).toBe('ip-1'));

    await user.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ insurancePolicyId: 'ip-1' });
  });

  it('clearing the purchase date on edit actually clears it, not silently ignored', async () => {
    const user = userEvent.setup();
    const vehicleWithDetail = { ...VEHICLE, purchaseDate: '2022-05-01T00:00:00.000Z', vehicleType: 'FOUR_WHEELER' };
    let body: any;
    renderPage(<AssetsPage />, {
      route: VEHICLES,
      user: MEMBER_USER,
      handlers: [
        ...assetHandlers([vehicleWithDetail]),
        ...insuranceHandlers(),
        http.put(url('/assets/a-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...vehicleWithDetail, ...body } });
        }),
      ],
    });
    await screen.findByText('Honda City');
    await user.click(screen.getByRole('button', { name: 'Edit Honda City' }));

    const dateInput = (await screen.findByLabelText(/purchase date/i)) as HTMLInputElement;
    await user.clear(dateInput);
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.purchaseDate).toBe('');
  });

  it('records a sale — stops counting toward net worth, stays on the record', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<AssetsPage />, {
      route: VEHICLES,
      user: MEMBER_USER,
      handlers: [
        ...assetHandlers(),
        http.post(url('/assets/a-1/sell'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ...VEHICLE, soldAt: '2026-06-01T00:00:00.000Z', salePrice: 600000 } });
        }),
      ],
    });
    await screen.findByText('Honda City');
    await user.click(screen.getByRole('button', { name: 'Sell Honda City' }));

    const priceInput = await screen.findByLabelText(/sale amount/i);
    await user.clear(priceInput);
    await user.type(priceInput, '600000');
    await user.click(screen.getByRole('button', { name: 'Record sale' }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ salePrice: 600000 });
    await waitFor(() => {
      expect(screen.getByText(/sale recorded/i)).toBeInTheDocument();
    });
  });

  it('surfaces the loan-collateral guard as a toast when the vehicle secures a loan', async () => {
    const user = userEvent.setup();
    const SECURED = { ...VEHICLE, loans: [{ id: 'loan-1', lenderName: 'HDFC Bank', loanType: 'AUTO', outstandingBalance: 300000 }] };
    renderPage(<AssetsPage />, {
      route: VEHICLES,
      user: MEMBER_USER,
      handlers: [
        ...assetHandlers([SECURED]),
        http.post(url('/assets/a-1/sell'), () => HttpResponse.json(
          { message: 'This still secures an active loan (HDFC Bank). Close or pay off the loan before recording a sale.' },
          { status: 409 },
        )),
      ],
    });
    await screen.findByText('Honda City');
    expect(screen.getByRole('link', { name: /HDFC Bank car loan/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sell Honda City' }));
    await user.click(await screen.findByRole('button', { name: 'Record sale' }));

    await waitFor(() => {
      expect(screen.getAllByText(/active loan/i).length).toBeGreaterThan(0);
    });
  });

  it('deletes an asset, and surfaces the loan-collateral 409 when blocked', async () => {
    const user = userEvent.setup();
    renderPage(<AssetsPage />, {
      route: VEHICLES,
      user: MEMBER_USER,
      handlers: [
        ...assetHandlers(),
        http.delete(url('/assets/a-1'), () => HttpResponse.json(
          { message: 'This asset secures 1 loan(s). Unlink or delete them first.' },
          { status: 409 },
        )),
      ],
    });
    await screen.findByText('Honda City');
    await user.click(screen.getByRole('button', { name: 'Delete Honda City' }));

    await waitFor(() => {
      expect(screen.getAllByText(/secures 1 loan/i).length).toBeGreaterThan(0);
    });
  });

  it('surfaces an error toast when the assets request fails', async () => {
    renderPage(<AssetsPage />, {
      route: VEHICLES,
      handlers: [
        http.get(url('/assets'), () => HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
      ],
    });
    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });
});
