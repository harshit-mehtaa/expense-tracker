/**
 * Real Estate page — smoke.
 *
 * Bar deviation, documented: like Gold, this page has NO loading affordance.
 * `properties` defaults to `[]`, so the in-flight paint is "No properties added yet",
 * identical to a genuinely empty portfolio and identical again to a failed load.
 * Leg 2 asserts that empty-looking first paint; leg 3 proves the transition with a
 * data sentinel. The indistinguishability is a real UX gap, flagged not fixed.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import RealEstatePage from '@/pages/investments/RealEstate';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

const PROPERTY = {
  id: 're-1',
  propertyName: 'Koramangala Flat',
  location: 'Bengaluru',
  propertyType: 'RESIDENTIAL',
  purchasePrice: 5000000,
  currentValue: 8000000,
  purchaseDate: '2020-06-01T00:00:00.000Z',
  rentalIncomeMonthly: 125000, // -> ₹1,25,000.00
  currentValueShare: 8000000,
  userName: 'Asha',
  owners: [{ userId: 'u-admin', userName: 'Asha', sharePercent: 100 }],
};

const SUMMARY = {
  totalCurrent: 8000000,
  totalPurchase: 5000000,
  unrealisedGain: 3000000,
  totalMonthlyRental: 125000,
};

// The page also reads the FY's Schedule HP entries and the selected property's
// documents; both default to none so each test opts in to what it is about.
const reHandlers = (
  properties: unknown[] = [PROPERTY],
  summary: unknown = SUMMARY,
  { hp = [], documents = [] }: { hp?: unknown[]; documents?: unknown[] } = {},
) => [
  http.get(url('/investments/real-estate'), () =>
    HttpResponse.json({ data: { properties, summary } })),
  http.get(url('/tax/house-property'), () => HttpResponse.json({ data: hp })),
  http.get(url('/documents'), () => HttpResponse.json({ data: documents })),
];

describe('Real Estate page — smoke', () => {
  it('transitions from the empty first paint to rendered properties', async () => {
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers() });

    // Leg 2: no spinner exists; the in-flight paint is the empty state.
    expect(screen.getByText(/No properties added yet/i)).toBeInTheDocument();

    // Leg 3: sentinel appears only once data lands; empty state is gone.
    expect(await screen.findByText('Koramangala Flat')).toBeInTheDocument();
    expect(screen.queryByText(/No properties added yet/i)).toBeNull();

    // Leg 4: monthly rental renders as whole rupees with exact lakh grouping.
    expect(screen.getAllByText('₹1,25,000').length).toBeGreaterThan(0);
  });

  it('renders the page heading', async () => {
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /real estate/i }),
    ).toBeInTheDocument();
  });

  it('renders the property location and count', async () => {
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers() });
    await screen.findByText('Koramangala Flat');

    expect(screen.getAllByText(/Bengaluru/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Assets › Real estate · 1 property$/)).toBeInTheDocument();
  });

  it('renders the owner split', async () => {
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers() });
    await screen.findByText('Koramangala Flat');
    // getAllBy: "Owners" appears both as the card's section label and in the add-property
    // form's field label, so an exact-one query is wrong here.
    expect(screen.getAllByText(/Owners/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/100%/)).toBeInTheDocument();
  });

  it('keeps the empty state when there are genuinely no properties', async () => {
    renderPage(<RealEstatePage />, {
      route: '/real-estate',
      handlers: reHandlers([], { totalCurrent: 0, totalPurchase: 0, unrealisedGain: 0, totalMonthlyRental: 0 }),
    });
    await waitFor(() => {
      expect(screen.getByText(/No properties added yet/i)).toBeInTheDocument();
    });
    expect(screen.queryByText('Koramangala Flat')).toBeNull();
  });

  it('Add property opens Add asset on Real estate', async () => {
    const user = userEvent.setup();
    renderPage(<RealEstatePage />, {
      route: '/real-estate', handlers: reHandlers(), user: MEMBER_USER,
    });
    await screen.findByText('Koramangala Flat');

    await user.click(await screen.findByRole('button', { name: /add property/i }));

    const dialog = await screen.findByRole('dialog', { name: 'Add asset' });
    expect(within(dialog).getByRole('button', { name: 'Real estate' })).toHaveAttribute('aria-pressed', 'true');
  });

  // The property auto-links its own collateral Asset on creation (createRealEstate) —
  // without invalidating ['assets'] too, Loans.tsx's picker would stay stale until an
  // unrelated refetch.
  it('invalidates the assets cache after creating a property, so Loans.tsx sees the auto-linked asset', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<RealEstatePage />, {
      route: '/real-estate',
      user: MEMBER_USER,
      handlers: [
        ...reHandlers(),
        http.post(url('/investments/real-estate'), () => HttpResponse.json({ data: { id: 're-new', owners: [] } }, { status: 201 })),
      ],
    });
    await screen.findByText('Koramangala Flat');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(await screen.findByRole('button', { name: /add property/i }));
    await screen.findByRole('dialog', { name: 'Add asset' });
    await user.type(screen.getByLabelText(/^Name/), 'New Flat');
    await user.type(screen.getByLabelText(/^City/), 'Pune');
    await user.type(screen.getByLabelText(/^Bought for/), '5000000');
    await user.type(screen.getByLabelText(/^Bought on/), '2024-01-01');
    await user.type(screen.getByLabelText(/^Value today/), '5500000');
    await user.click(screen.getByRole('button', { name: 'Add real estate' }));

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['assets'] });
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['realestate'] });
  });

  // The form sends the full property object on every save, so `null` is the only way to
  // signal "the user cleared this" — omitting the key (or sending '') is indistinguishable
  // from "not touched", and would silently revert an intentional clear.
  it('blanking rental income and notes on an existing property sends explicit null for both', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<RealEstatePage />, {
      route: '/real-estate',
      user: MEMBER_USER,
      handlers: [
        ...reHandlers([{ ...PROPERTY, notes: 'Rented to tenant' }]),
        http.put(url('/investments/real-estate/re-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: PROPERTY });
        }),
      ],
    });
    await screen.findByText('Koramangala Flat');

    await user.click(screen.getByRole('button', { name: /^edit$/i }));
    await screen.findByRole('heading', { name: /edit property/i });

    const rentalInput = screen.getByPlaceholderText(/0 if not rented/i);
    await user.clear(rentalInput);
    const notesInput = screen.getByPlaceholderText(/^Optional$/i);
    await user.clear(notesInput);

    await user.click(screen.getByRole('button', { name: /save property/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body.rentalIncomeMonthly).toBeNull();
    expect(body.notes).toBeNull();
  });

  it('surfaces an error toast when the real-estate request fails', async () => {
    renderPage(<RealEstatePage />, {
      route: '/real-estate',
      handlers: [
        http.get(url('/investments/real-estate'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
        http.get(url('/tax/house-property'), () => HttpResponse.json({ data: [] })),
      ],
    });

    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });
});

// ─── Recording a sale ────────────────────────────────────────────────────────

/**
 * There was no delete action on this page at all before this — "Sell" is the property's
 * first and only lifecycle action.
 */
describe('Real Estate page — recording a sale', () => {
  it('opens a sale confirmation with the property\'s current value prefilled', async () => {
    const user = userEvent.setup();
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers(), user: MEMBER_USER });
    await screen.findByText('Koramangala Flat');

    await user.click(screen.getByRole('button', { name: /^sell$/i }));

    expect(await screen.findByRole('dialog', { name: 'Record a sale' })).toBeInTheDocument();
    expect(screen.getByLabelText(/what did you sell/i)).toHaveDisplayValue('Koramangala Flat · Bengaluru');
    expect(screen.getByLabelText(/sale amount/i)).toHaveValue('80,00,000');
  });

  it('sends the sale price and date, and confirms with a success toast', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<RealEstatePage />, {
      route: '/real-estate',
      user: MEMBER_USER,
      handlers: [
        ...reHandlers(),
        http.post(url('/investments/real-estate/re-1/sell'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({
            data: { ...PROPERTY, soldAt: '2026-06-01T00:00:00.000Z', salePrice: 9500000 },
          });
        }),
      ],
    });
    await screen.findByText('Koramangala Flat');
    await user.click(screen.getByRole('button', { name: /^sell$/i }));

    const priceInput = await screen.findByLabelText(/sale amount/i);
    await user.clear(priceInput);
    await user.type(priceInput, '9500000');
    await user.click(screen.getByRole('button', { name: 'Record sale' }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({ salePrice: 9500000 });
    await waitFor(() => {
      expect(screen.getByText(/sale recorded/i)).toBeInTheDocument();
    });
  });

  it('invalidates the assets cache after a sale, so the sold property stops looking like available collateral', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<RealEstatePage />, {
      route: '/real-estate',
      user: MEMBER_USER,
      handlers: [
        ...reHandlers(),
        http.post(url('/investments/real-estate/re-1/sell'), () => HttpResponse.json({
          data: { ...PROPERTY, soldAt: '2026-06-01T00:00:00.000Z', salePrice: 9500000 },
        })),
      ],
    });
    await screen.findByText('Koramangala Flat');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(screen.getByRole('button', { name: /^sell$/i }));
    const priceInput = await screen.findByLabelText(/sale amount/i);
    await user.clear(priceInput);
    await user.type(priceInput, '9500000');
    await user.click(screen.getByRole('button', { name: 'Record sale' }));

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['assets'] });
    });
  });

  it('surfaces the loan-collateral guard as a toast, not a silent no-op', async () => {
    const user = userEvent.setup();
    renderPage(<RealEstatePage />, {
      route: '/real-estate',
      user: MEMBER_USER,
      handlers: [
        ...reHandlers(),
        http.post(url('/investments/real-estate/re-1/sell'), () => HttpResponse.json(
          { message: 'This still secures an active loan (HDFC Bank). Close or pay off the loan before recording a sale.' },
          { status: 409 },
        )),
      ],
    });
    await screen.findByText('Koramangala Flat');
    await user.click(screen.getByRole('button', { name: /^sell$/i }));
    await user.click(screen.getByRole('button', { name: 'Record sale' }));

    await waitFor(() => {
      expect(screen.getAllByText(/active loan/i).length).toBeGreaterThan(0);
    });
  });

  it('hides the Sell button and shows the sale price instead of the value once sold', async () => {
    const SOLD = { ...PROPERTY, soldAt: '2026-06-01T00:00:00.000Z', salePrice: 9500000 };
    renderPage(<RealEstatePage />, { route: '/real-estate', user: MEMBER_USER, handlers: reHandlers([SOLD]) });
    await screen.findByText('Koramangala Flat');

    expect(screen.queryByRole('button', { name: /^sell$/i })).not.toBeInTheDocument();
    expect(screen.getByText(/sold for/i)).toBeInTheDocument();
    // A sold property has left the totals: nothing is valued today.
    expect(screen.getByText(/Assets › Real estate · 0 properties/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /update value/i })).not.toBeInTheDocument();
  });
});

describe('Real Estate page — property-type chip color', () => {
  it('renders different property types with distinct colors, not one flat color', async () => {
    const COMMERCIAL = { ...PROPERTY, id: 're-2', propertyName: 'MG Road Office', propertyType: 'COMMERCIAL' };
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers([PROPERTY, COMMERCIAL]) });
    await screen.findByText('Koramangala Flat');
    await screen.findByText('MG Road Office');

    const residentialChip = screen.getByText('Residential');
    const commercialChip = screen.getByText('Commercial');
    expect(residentialChip.className).toMatch(/bg-info\/\[0\.12\] text-info-ink/);
    expect(commercialChip.className).toMatch(/bg-violet\/\[0\.12\] text-violet-ink/);
  });
});

// ─── The reskinned layout ────────────────────────────────────────────────────

const FLAT = {
  ...PROPERTY,
  id: 're-2',
  propertyName: 'Indiranagar Flat',
  location: 'Bengaluru',
  purchasePrice: 2000000,
  currentValue: 2500000,
  rentalIncomeMonthly: null,
  currentValueShare: 2500000,
  purchasePriceShare: 2000000,
  rentalIncomeMonthlyShare: 0,
  loan: { lenderName: 'SBI home loan', outstandingBalance: '1200000' },
  owners: [
    { userId: 'u-a', name: 'Asha Rao', sharePercent: 50 },
    { userId: 'u-b', name: 'Ravi Rao', sharePercent: 50 },
  ],
};

const HP_LET_OUT = {
  id: 'hp-1', userId: 'u-admin', fyYear: '2026-27', realEstateId: 're-1', propertyName: 'Koramangala Flat',
  usage: 'LET_OUT', grossAnnualRent: '1500000', municipalTaxesPaid: '50000', isPreConstruction: false,
  createdAt: '2026-04-01T00:00:00.000Z', updatedAt: '2026-04-01T00:00:00.000Z',
};

describe('Real Estate page — reskinned layout', () => {
  it('sums the tiles and the Total row from the properties still owned', async () => {
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers([PROPERTY, FLAT]) });
    await screen.findByText('Koramangala Flat');

    // 80L + 25L today, 50L + 20L paid.
    expect(screen.getAllByText('₹1,05,00,000').length).toBe(2); // tile + Total row
    expect(screen.getAllByText('₹70,00,000').length).toBe(2);
    expect(screen.getByText('+₹35,00,000')).toBeInTheDocument();
    expect(screen.getByText('+50%')).toBeInTheDocument();
    // Rent received is not tracked; the tile says expected, from the monthly rent.
    expect(screen.getByText('Rent expected this FY')).toBeInTheDocument();
    expect(screen.getAllByText('₹15,00,000').length).toBeGreaterThan(0);
    expect(screen.getByText(/1 let out/)).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Total' })).toBeInTheDocument();
  });

  it('lists owners with their shares', async () => {
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers([FLAT]) });
    expect(await screen.findByText('Asha Rao 50% · Ravi Rao 50%')).toBeInTheDocument();
  });

  it('selecting a row drives the property card, which shows purchase-to-today, not a fake history', async () => {
    const user = userEvent.setup();
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers([PROPERTY, FLAT]) });
    const first = await screen.findByRole('button', { name: 'Koramangala Flat' });
    const second = screen.getByRole('button', { name: 'Indiranagar Flat' });
    expect(first).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'Koramangala Flat · Bengaluru' })).toBeInTheDocument();

    await user.click(second);

    expect(second).toHaveAttribute('aria-pressed', 'true');
    expect(first).toHaveAttribute('aria-pressed', 'false');
    const card = screen.getByRole('region', { name: 'Indiranagar Flat · Bengaluru' });
    expect(within(card).getByText(/since purchase/)).toHaveTextContent('+₹5,00,000 since purchase');
    expect(within(card).getByText('Value today')).toBeInTheDocument();
    expect(within(card).getByText(/^Paid ·/)).toBeInTheDocument();
  });

  it('links the loan, and says so when nothing is linked', async () => {
    const user = userEvent.setup();
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers([PROPERTY, FLAT]) });
    await screen.findByText('Koramangala Flat');
    const linked = () => screen.getByRole('region', { name: 'Linked records' });
    expect(within(linked()).getByText(/No loan, Schedule HP entry or document/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Indiranagar Flat' }));

    expect(within(linked()).getByText('SBI home loan')).toBeInTheDocument();
    expect(within(linked()).getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/loans');
  });

  it('shows the Schedule HP entry and documents as linked records', async () => {
    renderPage(<RealEstatePage />, {
      route: '/real-estate',
      handlers: reHandlers([PROPERTY], SUMMARY, {
        hp: [HP_LET_OUT],
        documents: [{ id: 'doc-1', fileName: 'sale-deed.pdf' }],
      }),
    });
    const linked = await screen.findByRole('region', { name: 'Linked records' });
    expect(await within(linked).findByText('Schedule HP · FY 2026-27')).toBeInTheDocument();
    expect(await within(linked).findByText('sale-deed.pdf')).toBeInTheDocument();
    expect(within(linked).getByRole('button', { name: 'Open sale-deed.pdf' })).toBeInTheDocument();
  });

  it('works the rental card from the Schedule HP entry when there is one', async () => {
    renderPage(<RealEstatePage />, {
      route: '/real-estate',
      handlers: reHandlers([PROPERTY], SUMMARY, { hp: [HP_LET_OUT] }),
    });
    const rental = await screen.findByRole('region', { name: 'Rental · Koramangala Flat' });
    // 15L rent − 50k municipal tax = 14.5L; 30% of that = 4.35L; taxable 10.15L.
    expect(await within(rental).findByText('−₹50,000')).toBeInTheDocument();
    expect(within(rental).getByText('−₹4,35,000')).toBeInTheDocument();
    expect(within(rental).getByText('₹10,15,000')).toBeInTheDocument();
    expect(within(rental).getByText(/Schedule HP entry for FY 2026-27/)).toBeInTheDocument();
  });

  it('estimates the rental card from the monthly rent, and says it is an estimate', async () => {
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers() });
    const rental = await screen.findByRole('region', { name: 'Rental · Koramangala Flat' });
    // 1.25L × 12 = 15L; 30% = 4.5L; taxable 10.5L.
    expect(within(rental).getByText('₹15,00,000')).toBeInTheDocument();
    expect(within(rental).getByText('₹10,50,000')).toBeInTheDocument();
    expect(within(rental).getByText(/Estimated from the monthly rent/)).toBeInTheDocument();
  });

  it('has no rental card when nothing is let out', async () => {
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers([FLAT]) });
    await screen.findByText('Indiranagar Flat');
    expect(screen.queryByRole('region', { name: /^Rental/ })).toBeNull();
  });

  it('renders the tabs it is given under its header', async () => {
    renderPage(<RealEstatePage tabs={<div role="tablist" aria-label="Assets sections" />} />, {
      route: '/real-estate', handlers: reHandlers(),
    });
    expect(await screen.findByRole('tablist', { name: 'Assets sections' })).toBeInTheDocument();
  });

  it('the header\'s Record a sale asks which property, then sells that one', async () => {
    const user = userEvent.setup();
    let soldPath = '';
    renderPage(<RealEstatePage />, {
      route: '/real-estate',
      user: MEMBER_USER,
      handlers: [
        ...reHandlers([PROPERTY, FLAT]),
        http.post(url('/investments/real-estate/:id/sell'), ({ params }) => {
          soldPath = String(params.id);
          return HttpResponse.json({ data: { ...FLAT, soldAt: '2026-06-01T00:00:00.000Z', salePrice: 2600000 } });
        }),
      ],
    });
    await screen.findByText('Koramangala Flat');

    await user.click(screen.getByRole('button', { name: /record a sale/i }));
    await user.selectOptions(screen.getByLabelText(/what did you sell/i), 're-2');
    expect(screen.getByLabelText(/sale amount/i)).toHaveValue('25,00,000');
    await user.click(screen.getByRole('button', { name: 'Record sale' }));

    await waitFor(() => expect(soldPath).toBe('re-2'));
  });

  it('updates a value inline from the row', async () => {
    const user = userEvent.setup();
    let body: any;
    renderPage(<RealEstatePage />, {
      route: '/real-estate',
      user: MEMBER_USER,
      handlers: [
        ...reHandlers(),
        http.put(url('/investments/real-estate/re-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: PROPERTY });
        }),
      ],
    });
    await screen.findByText('Koramangala Flat');

    await user.click(screen.getByRole('button', { name: /update value/i }));
    const input = screen.getByLabelText(/new value for koramangala flat/i);
    await user.clear(input);
    await user.type(input, '8500000{Enter}');

    await waitFor(() => expect(body).toEqual({ currentValue: 8500000 }));
  });

  it('hides Add property for an admin viewing the whole family', async () => {
    renderPage(<RealEstatePage />, { route: '/real-estate', handlers: reHandlers() });
    await screen.findByText('Koramangala Flat');
    expect(screen.queryByRole('button', { name: /add property/i })).toBeNull();
    expect(screen.getByRole('button', { name: /record a sale/i })).toBeInTheDocument();
  });
});
