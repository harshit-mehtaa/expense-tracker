/**
 * Loans page — smoke. Full bar applies: "Loading loans…" is a real loading state,
 * distinct from the "No loans added yet" empty state.
 */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import LoansPage from '@/pages/loans/Loans';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

const LOAN = {
  id: 'l-1',
  userId: 'u-member',
  lenderName: 'HDFC Home Loan',
  loanType: 'HOME',
  loanAccountNumber: '1234567890',
  principalAmount: 5000000,
  outstandingBalance: 4000000,
  interestRate: 8.5,
  tenureMonths: 240,
  emiAmount: 125000, // -> ₹1,25,000.00
  emiDate: 5,
  disbursementDate: '2023-01-01T00:00:00.000Z',
  endDate: '2043-01-01T00:00:00.000Z',
  firstEmiDate: null,
  preEmiAmount: null,
  isTaxDeductible: true,
  section24bEligible: true,
  prepaymentChargesAmount: 25000,
  assetId: 'a-1',
  asset: { id: 'a-1', assetType: 'PROPERTY', name: 'Flat 3B', value: 8500000 },
  owners: [{ userId: 'u-member', sharePercent: 100, userName: 'Ravi' }],
  sharePercent: 100,
  outstandingBalanceShare: 4000000,
  emiAmountShare: 125000,
  userName: 'Asha',
};

const ASSETS = [
  { id: 'a-1', userId: 'u-member', assetType: 'PROPERTY', name: 'Flat 3B', value: 8500000 },
  { id: 'a-2', userId: 'u-member', assetType: 'VEHICLE', name: 'Swift Dzire', value: 600000 },
];

const DERIVED = {
  emiAmount: 43391.17,
  endDate: '2046-01-15T00:00:00.000Z',
  preEmiAmount: 67500,
  monthlyPreEmiAmount: 22500,
  outstandingBalance: 5000000,
};

/** The backend's schedule for LOAN, first three EMIs: what every card under the table reads. */
const SCHEDULE = {
  loan: LOAN,
  schedule: [
    { month: 1, date: '2026-12-11T00:00:00.000Z', openingBalance: 4000000, emi: 125000, principal: 96666.67, interest: 28333.33, closingBalance: 3903333.33, totalInterestPaid: 28333.33 },
    { month: 2, date: '2027-01-11T00:00:00.000Z', openingBalance: 3903333.33, emi: 125000, principal: 97351.39, interest: 27648.61, closingBalance: 3805981.94, totalInterestPaid: 55981.94 },
    { month: 3, date: '2027-02-11T00:00:00.000Z', openingBalance: 3805981.94, emi: 125000, principal: 98040.96, interest: 26959.04, closingBalance: 3707940.98, totalInterestPaid: 82940.98 },
  ],
  summary: { totalInterest: 1234567, remainingMonths: 3 },
};

/** This FY's interest so far, estimated by the backend from each loan's terms. */
const INTEREST_PAID = {
  fy: 2027, total: 245000, estimated: true,
  byLoan: [{ loanId: 'l-1', lenderName: 'HDFC Home Loan', loanType: 'HOME', interest: 245000, emis: 9 }],
};
const STATEMENT = { assets: {}, totalAssets: 20000000, totalLiabilities: 4000000, netWorth: 16000000 };

/** The table, not its phone list: TableWrap renders both in jsdom. */
const loansTable = () => within(within(screen.getByRole('region', { name: 'Loans' })).getByRole('table'));

const loanHandlers = (loans: unknown[] = [LOAN]) => [
  http.get(url('/loans'), () => HttpResponse.json({ data: loans })),
  http.get(url('/assets'), () => HttpResponse.json({ data: ASSETS })),
  http.post(url('/loans/derive'), () => HttpResponse.json({ data: DERIVED })),
  http.get(url('/loans/interest-paid'), () => HttpResponse.json({ data: INTEREST_PAID })),
  http.get(url('/reports/net-worth-statement'), () => HttpResponse.json({ data: STATEMENT })),
  http.get(url('/loans/:id/prepayments'), () => HttpResponse.json({ data: [] })),
  http.get(url('/loans/:id/amortization-schedule'), () => HttpResponse.json({ data: SCHEDULE })),
  http.get(url('/loans/:id/rate-changes'), () => HttpResponse.json({ data: [] })),
  http.get(url('/accounts'), () => HttpResponse.json({ data: [] })),
];

describe('Loans page — smoke', () => {
  it('shows loading, then renders loan data (the loading->loaded transition)', async () => {
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers() });

    // Leg 2: a genuine loading affordance.
    expect(screen.getByText(/Loading loans/i)).toBeInTheDocument();

    // Leg 3: sentinel appears only once data lands; loading is gone.
    expect((await screen.findAllByText('HDFC Home Loan')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Loading loans/i)).toBeNull();

    // Leg 4: the EMI renders with exact lakh grouping, in whole rupees with its day.
    expect(screen.getByText('on the 5th')).toBeInTheDocument();
    expect(screen.getAllByText('₹40,00,000').length).toBeGreaterThan(0);
  });

  it('renders the page heading', async () => {
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers() });
    expect(
      await screen.findByRole('heading', { level: 1, name: /^loans & EMIs$/i }),
    ).toBeInTheDocument();
  });

  it('renders the empty state when there are no loans', async () => {
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers([]) });
    expect(await screen.findByText(/No loans added yet/i)).toBeInTheDocument();
  });

  it('a MEMBER can open the add-loan form', async () => {
    // MEMBER: create controls are gated on !isViewingFamilyWide.
    const user = userEvent.setup();
    renderPage(<LoansPage />, {
      route: '/loans', handlers: loanHandlers(), user: MEMBER_USER,
    });
    await screen.findAllByText('HDFC Home Loan');

    await user.click(await screen.findByRole('button', { name: /add loan/i }));

    expect(await screen.findByRole('heading', { name: /^add loan$/i })).toBeInTheDocument();
  });

  it('reads the backend schedule for the selected loan, and opens every EMI on demand', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers() });
    await screen.findAllByText('HDFC Home Loan');

    // The cards under the table come from the backend's schedule, not a second formula.
    const next = await screen.findByRole('region', { name: /next 6 emis/i });
    expect(within(next).getByText('₹39,03,333')).toBeInTheDocument();
    expect(screen.getByText('₹12,34,567')).toBeInTheDocument(); // interest still to pay

    await user.click(screen.getByRole('button', { name: /^full schedule$/i }));
    const dialog = await screen.findByRole('dialog', { name: /full schedule/i });
    expect(within(dialog).getByText('₹39,03,333.33')).toBeInTheDocument();
  });

  it('surfaces an error toast when the loans request fails', async () => {
    renderPage(<LoansPage />, {
      route: '/loans',
      handlers: [
        http.get(url('/loans'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
        // The page also fetches assets; without a handler MSW hard-fails the test.
        http.get(url('/assets'), () => HttpResponse.json({ data: ASSETS })),
      ],
    });

    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });
});

// ─── Auto-fill: create mode only ─────────────────────────────────────────────

// ─── startEdit populates the form correctly ──────────────────────────────────

// ─── Owners editor ───────────────────────────────────────────────────────────

// ─── Secured loans require an asset ──────────────────────────────────────────

// ─── Share-weighted display ──────────────────────────────────────────────────

describe('Loans — co-ownership display', () => {
  const coOwned = {
    ...LOAN,
    owners: [
      { userId: 'u-member', sharePercent: 60, userName: 'Ravi' },
      { userId: 'u-admin', sharePercent: 40, userName: 'Asha' },
    ],
    sharePercent: 60,
    outstandingBalanceShare: 2400000,
    emiAmountShare: 75000,
  };

  it('lists every owner with their share', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', handlers: loanHandlers([coOwned]), user: MEMBER_USER,
    });
    await screen.findAllByText('HDFC Home Loan');

    expect(screen.getByText(/Ravi 60%/)).toBeInTheDocument();
    expect(screen.getByText(/Asha 40%/)).toBeInTheDocument();
  });

  it('discloses that the view counts only the user\'s share', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', handlers: loanHandlers([coOwned]), user: MEMBER_USER,
    });
    await screen.findAllByText('HDFC Home Loan');

    expect(await screen.findByText(/This view counts 60% of this loan/i)).toBeInTheDocument();
  });

  it('header totals use the share, so they agree with the dashboard', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', handlers: loanHandlers([coOwned]), user: MEMBER_USER,
    });
    await screen.findAllByText('HDFC Home Loan');

    // The header and the table's total count the SHARE (₹75,000), not the full
    // ₹1,25,000: an unweighted sum would contradict the share-weighted dashboard.
    expect(screen.getByText('1 active loan, ₹75,000 a month in EMIs')).toBeInTheDocument();
    const total = loansTable().getByText('Total · your share').closest('tr') as HTMLElement;
    expect(total).toHaveTextContent('₹75,000');
    expect(within(screen.getByRole('region', { name: 'Loan summary' })).getByText('₹75,000')).toBeInTheDocument();
  });

  it('omits the disclosure for a solely-owned loan', async () => {
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await screen.findAllByText('HDFC Home Loan');
    expect(screen.queryByText(/This view counts/i)).toBeNull();
  });
});

// ─── Pre-EMI display ─────────────────────────────────────────────────────────

describe('Loans — pre-EMI', () => {
  // Not on the page any more: the full schedule carries the loan's finer details.
  const openSchedule = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: /^full schedule$/i }));
    return screen.findByRole('dialog', { name: /full schedule/i });
  };

  it('shows the pre-EMI interest when the loan has a moratorium', async () => {
    const user = userEvent.setup();
    const withPreEmi = { ...LOAN, firstEmiDate: '2023-04-01T00:00:00.000Z', preEmiAmount: 67500 };
    renderPage(<LoansPage />, {
      route: '/loans', handlers: loanHandlers([withPreEmi]), user: MEMBER_USER,
    });
    await screen.findAllByText('HDFC Home Loan');

    const dialog = await openSchedule(user);
    expect(within(dialog).getByText(/Pre-EMI interest/i)).toBeInTheDocument();
    expect(within(dialog).getByText('₹67,500.00')).toBeInTheDocument();
  });

  it('hides the pre-EMI row when there is no moratorium', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await screen.findAllByText('HDFC Home Loan');
    const dialog = await openSchedule(user);
    expect(within(dialog).queryByText(/Pre-EMI interest/i)).toBeNull();
  });

  it('names the asset the loan is secured against', async () => {
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await screen.findAllByText('HDFC Home Loan');
    // In the table row's subline and the detail card's.
    expect(screen.getAllByText(/^Flat 3B · Ravi/)).toHaveLength(2);
  });
});

// ─── What the form actually PUTs on the wire ─────────────────────────────────
//
// This suite previously had no POST or PUT handler for /loans at all, so no test ever
// completed a submit — the request body had never once been asserted. That blind spot
// hid a pair of 500s: a cleared date field serializes as `""`, not as an absent key, and
// both `firstEmiDate: ""` and `assetId: ""` reached the backend, where they became an
// Invalid Date and an FK matching no row.

// ─── Date presentation ───────────────────────────────────────────────────────

/**
 * `toLocaleDateString('en-IN')` renders 1 January 2043 as "1/1/2043", not "01/01/2043".
 * Nothing asserted on rendered dates before, so a silent revert to the locale formatter
 * would have gone unnoticed everywhere outside Subscriptions.
 */
describe('Loans page — dates', () => {
  it('zero-pads a single-digit day and month in the full schedule', async () => {
    // LOAN.endDate is 2043-01-01 — the case en-IN got wrong.
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await user.click(await screen.findByRole('button', { name: /^full schedule$/i }));
    const dialog = await screen.findByRole('dialog', { name: /full schedule/i });
    expect(within(dialog).getByText('01/01/2043')).toBeInTheDocument();
  });

  it('shows the end as month and year on the page, as the design does', async () => {
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await screen.findAllByText('HDFC Home Loan');
    expect(loansTable().getByText('Jan 2043')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Home loan · HDFC Home Loan' })).getByText('Jan 2043')).toBeInTheDocument();
  });

  it('names the EMI day with a correct ordinal, not "1th" or "21th"', async () => {
    // emiDate is a day-of-month Int. A hardcoded "th" once rendered day 1 as "1th".
    renderPage(<LoansPage />, {
      route: '/loans', handlers: loanHandlers([{ ...LOAN, emiDate: 21 }]), user: MEMBER_USER,
    });
    expect(await screen.findByText('On the 21st')).toBeInTheDocument();
    expect(loansTable().getByText('on the 21st')).toBeInTheDocument();
  });
});

// ─── The five terms drive the rest ───────────────────────────────────────────

/**
 * The 1-28 rule tested against the schema directly rather than through the DOM.
 *
 * It is a validation rule, not a rendering concern, and asserting it here means it cannot
 * be masked by form plumbing — react-hook-form's submit path swallowed it entirely in an
 * earlier version of this test while the rule itself was working correctly.
 */

// ─── Linking a new asset to the record that already tracks it ────────────────

/**
 * An asset with no link counts toward net worth on its own. If the same flat or gold is
 * also tracked as a property or a holding, it is counted twice — so the inline creator
 * has to be able to say which record it stands for.
 */
describe('Loans page — inline asset creation can defer to an existing record', () => {
  const REAL_ESTATE = [{ id: 're-1', propertyName: 'Flat 3B', currentValue: 8500000 }];
  const GOLD = [{ id: 'g-1', description: 'Chain', quantityGrams: 50 }];
  const VEHICLE_POLICY = {
    id: 'ip-1', userId: 'u-member', policyType: 'VEHICLE', providerName: 'HDFC Ergo', policyName: 'Two Wheeler Cover',
  };

  const withInvestments = () => [
    http.get(url('/investments/real-estate'), () => HttpResponse.json({ data: { properties: REAL_ESTATE } })),
    http.get(url('/investments/gold'), () => HttpResponse.json({ data: { holdings: GOLD, summary: {} } })),
    http.get(url('/insurance'), () => HttpResponse.json({ data: [VEHICLE_POLICY] })),
    ...loanHandlers([]),
  ];

  async function openAssetCreator(user: ReturnType<typeof userEvent.setup>, type: string) {
    await user.click(await screen.findByRole('button', { name: /add loan/i }));
    await screen.findByRole('heading', { name: /^add loan$/i });
    await user.click(screen.getByRole('button', { name: /add a new asset/i }));
    await user.selectOptions(await screen.findByLabelText(/^type$/i), type);
  }

  // createRealEstate now auto-links its own collateral Asset — every property already
  // has one the moment it's added on the RealEstate page. Picking one to relink here
  // would always fail (the realEstateId is already claimed), so the picker is gone for
  // PROPERTY specifically. GOLD retains it below — auto-linking wasn't extended there.
  it('offers no relink picker for PROPERTY — every property already auto-links its own asset', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: withInvestments() });

    await openAssetCreator(user, 'PROPERTY');
    expect(screen.queryByLabelText(/already tracked/i)).not.toBeInTheDocument();
    // The picker's replacement: a hint pointing at the already-auto-linked collateral
    // dropdown, so a user doesn't silently duplicate a property that's already listed.
    expect(screen.getByText(/double-counting in net worth/i)).toBeInTheDocument();
  });

  it('PROPERTY still creates a plain, unlinked asset for a property never entered as RealEstate', async () => {
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/assets'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { id: 'a-new' } }, { status: 201 });
        }),
        ...withInvestments(),
      ],
    });

    await openAssetCreator(user, 'PROPERTY');
    await user.type(screen.getByLabelText(/asset name/i), 'Plot behind the school');
    await user.click(screen.getByRole('button', { name: /save asset/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body.realEstateId).toBeUndefined();
    expect(body.goldHoldingId).toBeUndefined();
  });

  // A create here can change what a linked policy's "Covers:" list shows on the
  // Insurance page — without this, that page would stay stale for up to the
  // 5-minute staleTime.
  it('invalidates the insurance cache after creating an inline asset', async () => {
    const user = userEvent.setup();

    const { queryClient } = renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/assets'), () => HttpResponse.json({ data: { id: 'a-new' } }, { status: 201 })),
        ...withInvestments(),
      ],
    });

    await openAssetCreator(user, 'PROPERTY');
    await user.type(screen.getByLabelText(/asset name/i), 'Plot behind the school');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(screen.getByRole('button', { name: /save asset/i }));

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['insurance'] });
    });
  });

  it('sends goldHoldingId when the gold is already tracked', async () => {
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/assets'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { id: 'a-new' } }, { status: 201 });
        }),
        ...withInvestments(),
      ],
    });

    await openAssetCreator(user, 'GOLD');
    await user.type(screen.getByLabelText(/asset name/i), 'Chain');
    await user.selectOptions(await screen.findByLabelText(/already tracked as a gold holding/i), 'g-1');
    await user.click(screen.getByRole('button', { name: /save asset/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body.goldHoldingId).toBe('g-1');
  });

  it('sends no link when the asset is genuinely new, so it counts on its own', async () => {
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/assets'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { id: 'a-new' } }, { status: 201 });
        }),
        ...withInvestments(),
      ],
    });

    await openAssetCreator(user, 'VEHICLE');
    await user.type(screen.getByLabelText(/asset name/i), 'Swift Dzire');
    await user.selectOptions(await screen.findByLabelText(/vehicle type/i), 'FOUR_WHEELER');
    await user.click(screen.getByRole('button', { name: /save asset/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body.realEstateId).toBeUndefined();
    expect(body.goldHoldingId).toBeUndefined();
  });

  it('a VEHICLE requires a vehicle type before it can be saved, and sends purchaseDate/vehicleType', async () => {
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/assets'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { id: 'a-new' } }, { status: 201 });
        }),
        ...withInvestments(),
      ],
    });

    await openAssetCreator(user, 'VEHICLE');
    await user.type(screen.getByLabelText(/asset name/i), 'Honda Activa');
    expect(screen.getByRole('button', { name: /save asset/i })).toBeDisabled();

    await user.type(screen.getByLabelText(/purchase date/i), '2022-05-01');
    await user.selectOptions(await screen.findByLabelText(/vehicle type/i), 'TWO_WHEELER');
    await user.click(screen.getByRole('button', { name: /save asset/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({ vehicleType: 'TWO_WHEELER', purchaseDate: '2022-05-01' });
  });

  it('offers no link picker for a vehicle, which nothing else tracks', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: withInvestments() });

    await openAssetCreator(user, 'VEHICLE');
    expect(screen.queryByLabelText(/already tracked/i)).not.toBeInTheDocument();
  });

  it('sends make/model/registration/fuelType/insurancePolicyId for a new vehicle', async () => {
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/assets'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { id: 'a-new' } }, { status: 201 });
        }),
        ...withInvestments(),
      ],
    });

    await openAssetCreator(user, 'VEHICLE');
    await user.type(screen.getByLabelText(/asset name/i), 'Honda Activa');
    await user.selectOptions(await screen.findByLabelText(/vehicle type/i), 'TWO_WHEELER');
    await user.type(screen.getByLabelText(/^make/i), 'Honda');
    await user.type(screen.getByLabelText(/^model/i), 'Activa');
    await user.type(screen.getByLabelText(/registration number/i), 'KA01AB1234');
    await user.selectOptions(screen.getByLabelText(/fuel type/i), 'PETROL');
    await user.selectOptions(await screen.findByLabelText(/insurance policy/i), 'ip-1');
    await user.click(screen.getByRole('button', { name: /save asset/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      make: 'Honda', model: 'Activa', registrationNumber: 'KA01AB1234',
      fuelType: 'PETROL', insurancePolicyId: 'ip-1',
    });
  });
});

// ─── A MEMBER can share a loan ───────────────────────────────────────────────

/**
 * The member list used to come from /admin/users with the query disabled for non-admins,
 * so a MEMBER's owner dropdown held only themselves. "Add Owner" produced a duplicate row
 * the schema rejects, which made co-ownership unusable for the two-person household it
 * exists to serve.
 */
describe('Loans page — a MEMBER can add a co-owner', () => {
  const FAMILY = [
    { id: 'u-member', name: 'Sneha', colorTag: '#ec4899' },
    { id: 'u-other', name: 'Harshit', colorTag: '#3b82f6' },
  ];

  const withFamily = () => [
    http.get(url('/users/members'), () => HttpResponse.json({ data: FAMILY })),
    ...loanHandlers(),
  ];

  it('gets no member switcher — the list is for co-owners, not for viewing', async () => {
    // Populating the list must not become a way to read another member's data. The
    // switcher is gated on isAdmin here, and the server refuses a targetUserId from a
    // non-admin regardless.
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: withFamily() });

    await screen.findAllByText('HDFC Home Loan');
    expect(screen.queryByLabelText(/viewing|member/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /all family/i })).not.toBeInTheDocument();
  });
});

// ─── Recording a real prepayment ───────────────────────────────────────────────

/**
 * The schema and the "Prepayment Simulator" existed since the first migration; nothing
 * ever wrote a LoanPrepayment row or touched outstandingBalance. This is the missing
 * write path, plus the read path (history) it would otherwise lack — a write with no
 * reader is the same defect in miniature.
 */
describe('Loans — recording a prepayment', () => {
  it('offers only loans that can still be prepaid, starting from the one shown', async () => {
    const user = userEvent.setup();
    const CLOSED = { ...LOAN, id: 'l-9', lenderName: 'Old Bank', outstandingBalance: 0, outstandingBalanceShare: 0, closedAt: '2026-01-01T00:00:00.000Z' };
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([LOAN, CLOSED]) });
    await screen.findAllByText('HDFC Home Loan');
    await user.click(screen.getByRole('button', { name: /^record prepayment$/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Record prepayment' });
    const options = within(within(dialog).getByLabelText(/^Loan/)).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['HDFC Home Loan · ₹40,00,000 left']);
  });

  it('shows prepayment history in the full schedule, with the right strategy label', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        // First match wins in MSW — this must precede the spread below, which also
        // defines /loans/l-1/prepayments (returning an empty list).
        http.get(url('/loans/l-1/prepayments'), () => HttpResponse.json({
          data: [
            { id: 'p1', amount: 500000, date: '2026-06-01T00:00:00.000Z', notes: 'Bonus', reducedEmi: null, tenureReduced: 8 },
          ],
        })),
        ...loanHandlers(),
      ],
    });
    await screen.findAllByText('HDFC Home Loan');
    await user.click(await screen.findByRole('button', { name: /^full schedule$/i }));

    expect(await screen.findByText(/prepayment history/i)).toBeInTheDocument();
    expect(screen.getByText('Bonus')).toBeInTheDocument();
    expect(screen.getByText(/8 months saved/i)).toBeInTheDocument();
  });

  it('omits the history section entirely when nothing has been recorded', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers() });
    await screen.findAllByText('HDFC Home Loan');
    await user.click(await screen.findByRole('button', { name: /^full schedule$/i }));

    const dialog = await screen.findByRole('dialog', { name: /full schedule/i });
    await within(dialog).findByText(/full schedule \(\d+ months\)/i);
    expect(within(dialog).queryByText(/prepayment history/i)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/rate history/i)).not.toBeInTheDocument();
  });
});

// ─── Rate changes ───────────────────────────────────────────────────────────

describe('Loans — rate terms and rate changes', () => {
  const PENDING = {
    id: 'rc-1', loanId: 'l-1', effectiveFrom: '2027-01-01T00:00:00.000Z', reason: 'BENCHMARK_CHANGED', adjust: 'KEEP_EMI',
    newRate: '8.75', oldRate: null, oldEmi: null, newEmi: null, oldTenureMonths: null, newTenureMonths: null,
    oldEndDate: null, newEndDate: null, feeAmount: null, appliedAt: null, failedReason: null, createdAt: '2026-12-01T00:00:00.000Z',
  };
  const FLOATING = { ...LOAN, rateType: 'FLOATING', rateBenchmark: 'REPO', rateSpread: '2.75', rateChanges: [PENDING] };

  it('shows the rate, its terms, and a change waiting to take effect', async () => {
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([FLOATING]) });
    const card = within(await screen.findByRole('region', { name: 'Home loan · HDFC Home Loan' }));
    expect(card.getByText('8.50%')).toBeInTheDocument();
    expect(card.getByText('Floating · repo-linked')).toBeInTheDocument();
    const rate = within(card.getByRole('list', { name: 'Rate' }));
    expect(rate.getByText('Repo + 2.75%')).toBeInTheDocument();
    expect(rate.getByText(/New rate 8\.75% from 01\/01\/2027/)).toBeInTheDocument();
  });

  it('cancels a waiting change', async () => {
    const user = userEvent.setup();
    let deleted = '';
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.delete(url('/loans/:id/rate-changes/:changeId'), ({ params }) => {
          deleted = `${params.id}/${params.changeId}`;
          return new HttpResponse(null, { status: 204 });
        }),
        ...loanHandlers([FLOATING]),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Cancel the new rate of 8.75%' }));
    await waitFor(() => expect(deleted).toBe('l-1/rc-1'));
    expect((await screen.findAllByText('Rate change cancelled')).length).toBeGreaterThan(0);
  });

  it('says why a change could not be applied, until it is dismissed', async () => {
    const user = userEvent.setup();
    let deleted = false;
    const FAILED = { ...PENDING, failedReason: 'At this rate the EMI no longer covers the interest.' };
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.delete(url('/loans/:id/rate-changes/:changeId'), () => { deleted = true; return new HttpResponse(null, { status: 204 }); }),
        ...loanHandlers([{ ...FLOATING, rateChanges: [FAILED] }]),
      ],
    });
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('The rate change to 8.75% from 01/01/2027 could not be applied. At this rate the EMI no longer covers the interest.');
    expect(screen.queryByText(/New rate 8\.75%/)).not.toBeInTheDocument();
    await user.click(within(notice).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(deleted).toBe(true));
    expect((await screen.findAllByText('Dismissed')).length).toBeGreaterThan(0);
  });

  it('reports a cancel the server refused', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.delete(url('/loans/:id/rate-changes/:changeId'), () => HttpResponse.json({ message: 'This rate change has already taken effect' }, { status: 409 })),
        ...loanHandlers([FLOATING]),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Cancel the new rate of 8.75%' }));
    expect((await screen.findAllByText('This rate change has already taken effect')).length).toBeGreaterThan(0);
  });

  it('"Record rate change" opens on the loan shown', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([FLOATING]) });
    await user.click(await screen.findByRole('button', { name: 'Record rate change' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record rate change' });
    expect((within(dialog).getByLabelText(/^Loan/) as HTMLSelectElement).value).toBe('l-1');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lists the rate history in the full schedule', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/loans/:id/rate-changes'), () => HttpResponse.json({
          data: [
            PENDING,
            { ...PENDING, id: 'rc-0', effectiveFrom: '2025-06-01T00:00:00.000Z', oldRate: '9.00', newRate: '8.50', appliedAt: '2025-06-01T00:00:00.000Z', oldEmi: '45000', newEmi: '43000', reason: 'SPREAD_CHANGED' },
            { ...PENDING, id: 'rc-a', effectiveFrom: '2024-06-01T00:00:00.000Z', oldRate: '8.75', newRate: '9.00', appliedAt: '2024-06-01T00:00:00.000Z', oldEmi: '45000', newEmi: '45000', newEndDate: '2044-03-05T00:00:00.000Z' },
            { ...PENDING, id: 'rc-b', effectiveFrom: '2023-06-01T00:00:00.000Z', newRate: '8.75', failedReason: 'Nothing is owed on this loan' },
            { ...PENDING, id: 'rc-c', effectiveFrom: '2023-01-01T00:00:00.000Z', newRate: '8.70', appliedAt: '2023-01-01T00:00:00.000Z' },
          ],
        })),
        ...loanHandlers([FLOATING]),
      ],
    });
    await user.click(await screen.findByRole('button', { name: /^full schedule$/i }));
    const dialog = within(await screen.findByRole('dialog', { name: /full schedule/i }));
    const history = within(dialog.getByRole('region', { name: 'Rate history' }));
    expect(history.getByText('Rate history (5)')).toBeInTheDocument();
    expect(history.getByText('Waiting to take effect')).toBeInTheDocument();
    expect(history.getByText('9.00% → 8.50%')).toBeInTheDocument();
    expect(history.getByText('Bank changed its margin')).toBeInTheDocument();
    expect(history.getByText(/EMI now/)).toHaveTextContent('EMI now ₹43,000');
    expect(history.getByText('Now ends Mar 2044')).toBeInTheDocument();
    expect(history.getByText('Could not be applied')).toBeInTheDocument();
  });

  it('opens Edit loan with the rate locked', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([FLOATING]) });
    await user.click(await screen.findByRole('button', { name: 'Edit loan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit loan' });
    expect(within(dialog).getByLabelText(/^Rate today/)).toHaveAttribute('readonly');
    expect(within(dialog).getByText('Use Record rate change on the loan to update')).toBeInTheDocument();
  });

  it('hides the rate-change button when no loan is still running', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', user: MEMBER_USER,
      handlers: loanHandlers([{ ...LOAN, outstandingBalance: 0, outstandingBalanceShare: 0, closedAt: '2026-06-01T00:00:00.000Z' }]),
    });
    await screen.findAllByText('HDFC Home Loan');
    expect(screen.queryByRole('button', { name: 'Record rate change' })).not.toBeInTheDocument();
  });
});

// ─── Closed loans ───────────────────────────────────────────────────────────

/**
 * Nothing distinguished a fully paid-off loan from an active one before this — same
 * card, same "Next: <EMI date>" line implying a payment still due, same Prepayment
 * Simulator offering to prepay a loan with nothing left to prepay.
 */
describe('Loans — a closed loan', () => {
  const CLOSED_LOAN = {
    ...LOAN,
    outstandingBalance: 0,
    outstandingBalanceShare: 0,
    closedAt: '2026-06-01T00:00:00.000Z', // endDate is 2043-01-01 — years early
  };

  it('shows a Closed badge with how many months early', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CLOSED_LOAN]),
    });
    await screen.findAllByText('HDFC Home Loan');
    // In the table's Ends column and on the detail card, its badge and its progress line.
    expect(screen.getAllByText(/^closed · \d+ months early$/i).length).toBeGreaterThan(0);
    expect(screen.getByText('0 active loans, ₹0 a month in EMIs')).toBeInTheDocument();
  });

  it('says just "Closed", with no early/late claim, when it ran its full course', async () => {
    // closedAt === endDate: not early, and also not later than scheduled (cannot exceed
    // its own maturity through this feature) — the honest label is just "Closed".
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: loanHandlers([{ ...CLOSED_LOAN, closedAt: CLOSED_LOAN.endDate }]),
    });
    await screen.findAllByText('HDFC Home Loan');
    expect(screen.getAllByText(/^closed$/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/months early/i)).not.toBeInTheDocument();
  });

  it('hides the Prepayment planner and Record prepayment — nothing left to prepay', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CLOSED_LOAN]),
    });
    await screen.findAllByText('HDFC Home Loan');
    expect(screen.queryByText(/prepayment planner/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /interest and principal by year/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^record prepayment$/i })).not.toBeInTheDocument();
  });

  it('shows no upcoming EMIs — implying a payment is still due would be wrong', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CLOSED_LOAN]),
    });
    await screen.findAllByText('HDFC Home Loan');
    expect(screen.queryByText(/next 6 emis/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^ends /i)).not.toBeInTheDocument();
  });

  it('an active loan (closedAt absent) shows none of the above', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', user: MEMBER_USER, handlers: loanHandlers([LOAN]),
    });
    await screen.findAllByText('HDFC Home Loan');
    expect(screen.queryByText(/^closed$/i)).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: /prepayment planner/i })).toBeInTheDocument();
    expect(await screen.findByText(/next 6 emis/i)).toBeInTheDocument();
  });
});

describe('Loans page — loan-type pill colour', () => {
  it('renders different loan types with distinct colours, not one flat colour', async () => {
    const BUSINESS_LOAN = { ...LOAN, id: 'l-2', lenderName: 'ICICI Business Loan', loanType: 'BUSINESS' };
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers([LOAN, BUSINESS_LOAN]) });
    await screen.findAllByText('HDFC Home Loan');
    await screen.findAllByText('ICICI Business Loan');

    // The icon tile beside each loan's name carries its type's hue.
    const tileOf = (name: string) => loansTable().getByRole('button', { name }).closest('td')!.querySelector('span[aria-hidden="true"]') as HTMLElement;
    // Assert the exact hue, not just "different" — a swap between two colours would
    // still pass a mere inequality check.
    expect(tileOf('HDFC Home Loan').className).toMatch(/bg-info\/\[0\.12\] text-info-ink/);
    expect(tileOf('ICICI Business Loan').className).toMatch(/bg-danger\/\[0\.11\] text-danger-ink/);
  });
});

describe('Loans page — the table drives the cards', () => {
  const CAR = {
    ...LOAN, id: 'l-2', lenderName: 'Axis', loanType: 'AUTO', principalAmount: 800000,
    outstandingBalance: 300000, outstandingBalanceShare: 300000, emiAmount: 16000, emiAmountShare: 16000,
    asset: { id: 'a-2', assetType: 'VEHICLE', name: 'Swift Dzire', value: 600000 },
  };

  it('opens on the largest loan, and a row button switches the cards to that loan', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CAR, LOAN]) });

    // Biggest outstanding first, and selected by default.
    await screen.findAllByText('HDFC Home Loan');
    const home = loansTable().getByRole('button', { name: 'HDFC Home Loan' });
    expect(home).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Home loan · HDFC Home Loan' })).toBeInTheDocument();

    // A lender name without "loan" in it gets the type added.
    const car = loansTable().getByRole('button', { name: 'Axis car loan' });
    expect(car).toHaveAttribute('aria-pressed', 'false');
    await user.click(car);
    expect(car).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Car loan · Axis' })).toBeInTheDocument();
  });

  it('totals the outstanding and the EMIs', async () => {
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CAR, LOAN]) });
    await screen.findAllByText('HDFC Home Loan');
    const total = loansTable().getByText('Total').closest('tr') as HTMLElement;
    expect(total).toHaveTextContent('₹43,00,000');
    expect(total).toHaveTextContent('₹1,41,000');
    expect(screen.getByText('2 active loans, ₹1,41,000 a month in EMIs')).toBeInTheDocument();
    const summary = within(screen.getByRole('region', { name: 'Loan summary' }));
    expect(summary.getByText('₹43,00,000')).toBeInTheDocument();
    expect(summary.getByText('₹2,45,000')).toBeInTheDocument(); // interest paid this FY
    expect(summary.getByText('20.0%')).toBeInTheDocument(); // ₹40L of debt against ₹2 Cr of assets
  });

  it('shows how much of the loan is repaid, in EMIs and principal', async () => {
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([LOAN]) });
    await screen.findAllByText('HDFC Home Loan');
    // ₹10L of ₹50L repaid.
    expect(loansTable().getByText('20% of ₹50.0L')).toBeInTheDocument();
    // No EMI payment is stored, so the count is of EMIs fallen due, and says so.
    expect(screen.getByText(/^\d+ of 240 EMIs due so far$/)).toBeInTheDocument();
    expect(screen.getByText('of ₹50,00,000 borrowed in Jan 2023')).toBeInTheDocument();
  });

  it('plans a prepayment, and the year chart follows the same plan', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([LOAN]) });
    const planner = within(await screen.findByRole('region', { name: /prepayment planner/i }));
    const chart = within(screen.getByRole('region', { name: /interest and principal by year/i }));

    // Starts at ₹2 lakh, keeping the EMI.
    const slider = planner.getByRole('slider', { name: 'Prepayment amount' });
    expect(slider).toHaveValue('200000');
    expect(planner.getByText(/^\d+ months sooner$/)).toBeInTheDocument();
    expect(chart.getByText(/after a ₹2.0L prepayment/)).toBeInTheDocument();

    fireEvent.change(slider, { target: { value: '500000' } });
    expect(chart.getByText(/after a ₹5.0L prepayment/)).toBeInTheDocument();

    await user.click(planner.getByRole('button', { name: 'Keep end date, lower EMI' }));
    expect(planner.getByText('New EMI')).toBeInTheDocument();
    expect(planner.getByText(/^₹[\d,]+ less a month$/)).toBeInTheDocument();

    // Back to nothing: the chart shows the loan as it stands.
    fireEvent.change(slider, { target: { value: '0' } });
    expect(chart.getByText(/as it stands/)).toBeInTheDocument();
  });

  it('simulates a rate change (EMI vs tenure), updates the year chart, and pre-fills Record rate change', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/loans/:id/rate-changes/preview'), () => HttpResponse.json({
          data: {
            ok: true, waits: false, currentEndDate: '2043-01-01T00:00:00.000Z',
            newEmi: 126500, newTenureMonths: 240, newEndDate: '2043-01-01T00:00:00.000Z',
            remainingBefore: 37, remainingAfter: 37, interestBefore: 560000, interestAfter: 630000,
          },
        })),
        ...loanHandlers([LOAN]),
      ],
    });
    const plannerRegion = await screen.findByRole('region', { name: /prepayment planner/i });
    await user.click(within(plannerRegion).getByRole('button', { name: 'Rate change' }));

    const sim = within(screen.getByRole('region', { name: /rate change simulator/i }));
    const chart = within(screen.getByRole('region', { name: /interest and principal by year/i }));
    // Starts at +0.50% (9.00% on an 8.50% loan) and updates the year chart.
    expect(sim.getByRole('slider', { name: 'Simulated interest rate' })).toHaveValue('9');
    expect(chart.getByText(/at 9\.00% \(keep EMI\)/)).toBeInTheDocument();

    // Switching to Keep tenure · change EMI updates the year chart to keep tenure.
    await user.click(sim.getByRole('button', { name: /keep tenure · change emi/i }));
    expect(chart.getByText(/at 9\.00% \(keep tenure\)/)).toBeInTheDocument();

    // Clicking "Record this rate change" opens RecordRateChangeDialog pre-filled with 9.00% & KEEP_TENURE.
    await user.click(sim.getByRole('button', { name: 'Record this rate change' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record rate change' });
    expect(within(dialog).getByLabelText('New rate')).toHaveValue('9');
    expect(within(dialog).getByRole('button', { name: 'Keep end date, change EMI' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('resets rate-change simulator state cleanly on A -> B -> A loan switches and after saving a rate change', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.post(url('/loans/:id/rate-changes/preview'), () => HttpResponse.json({
          data: {
            ok: true, waits: true, currentEndDate: '2043-01-01T00:00:00.000Z',
            newEmi: 126500, newTenureMonths: 240, newEndDate: '2043-01-01T00:00:00.000Z',
            remainingBefore: 37, remainingAfter: 37, interestBefore: 560000, interestAfter: 630000,
          },
        })),
        http.post(url('/loans/:id/rate-changes'), () => HttpResponse.json({
          data: { change: { id: 'rc-1', newRate: 9.5 }, loan: LOAN },
        }, { status: 201 })),
        ...loanHandlers([{ ...CAR, interestRate: 9.5 }, LOAN]),
      ],
    });
    const plannerRegion = await screen.findByRole('region', { name: /prepayment planner/i });
    await user.click(within(plannerRegion).getByRole('button', { name: 'Rate change' }));

    // Drag Loan A to +1.00% (9.50%), then switch A -> B -> A: Loan A must start fresh at +0.50% (9.00%).
    await user.click(screen.getByRole('button', { name: '+1.00%' }));
    expect(screen.getByRole('slider', { name: 'Simulated interest rate' })).toHaveValue('9.5');

    await user.click(within(screen.getByRole('article', { name: 'Axis car loan' })).getByRole('button', { name: 'Show details of Axis car loan' }));
    expect(screen.getByRole('slider', { name: 'Simulated interest rate' })).toHaveValue('10');

    await user.click(within(screen.getByRole('article', { name: 'HDFC Home Loan' })).getByRole('button', { name: 'Show details of HDFC Home Loan' }));
    expect(screen.getByRole('slider', { name: 'Simulated interest rate' })).toHaveValue('9');

    // Saving a pending rate change (interestRate unchanged on LOAN) still resets the simulator to default 9.00%.
    await user.click(screen.getByRole('button', { name: '+1.00%' }));
    expect(screen.getByRole('slider', { name: 'Simulated interest rate' })).toHaveValue('9.5');
    await user.click(screen.getByRole('button', { name: 'Record this rate change' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record rate change' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Save new rate' })).toBeEnabled());
    await user.click(within(dialog).getByRole('button', { name: 'Save new rate' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Record rate change' })).toBeNull());
    expect(screen.getByRole('slider', { name: 'Simulated interest rate' })).toHaveValue('9');
  });

  it('starts afresh on another loan, and lists the others below', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CAR, LOAN]) });
    const planner = within(await screen.findByRole('region', { name: /prepayment planner/i }));
    fireEvent.change(planner.getByRole('slider', { name: 'Prepayment amount' }), { target: { value: '500000' } });

    // The car loan is the other one running.
    const other = within(screen.getByRole('article', { name: 'Axis car loan' }));
    expect(screen.getByRole('article', { name: 'Axis car loan' })).toHaveTextContent(/Closing today saves roughly ₹[\d,]+ in interest/);

    await user.click(other.getByRole('button', { name: 'Show details of Axis car loan' }));
    expect(screen.getByRole('region', { name: 'Car loan · Axis' })).toBeInTheDocument();
    // ₹3L outstanding: half of it on a ₹10,000 step, under the ₹2L cap.
    expect(within(screen.getByRole('region', { name: /prepayment planner/i })).getByRole('slider')).toHaveValue('150000');
    expect(screen.getByRole('article', { name: 'HDFC Home Loan' })).toBeInTheDocument();
  });

  it('records a prepayment on another loan from its card', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CAR, LOAN]) });
    await user.click(await screen.findByRole('button', { name: 'Record prepayment on Axis car loan' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record prepayment' });
    expect((within(dialog).getByLabelText(/^Loan/) as HTMLSelectElement).value).toBe('l-2');
  });

  it('says the interest this FY is unknown for a loan missing its start details', async () => {
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/loans/interest-paid'), () => HttpResponse.json({
          data: { ...INTEREST_PAID, byLoan: [...INTEREST_PAID.byLoan, { loanId: 'l-2', lenderName: 'Axis', loanType: 'AUTO', interest: null, emis: 0 }] },
        })),
        ...loanHandlers([CAR, LOAN]),
      ],
    });
    expect(await screen.findByText(/1 loan missing start details/)).toBeInTheDocument();
  });
});

describe('Loans — the balance the schedule expects today', () => {
  const DRIFTED = { ...LOAN, scheduledBalance: 3812345.4 };

  function setup(loan: unknown, put = () => HttpResponse.json({ data: { ...LOAN, outstandingBalance: 3812345.4 } })) {
    const sent: unknown[] = [];
    renderPage(<LoansPage />, {
      route: '/loans', user: MEMBER_USER,
      handlers: [
        http.put(url('/loans/:id'), async ({ request }) => { sent.push(await request.json()); return put(); }),
        ...loanHandlers([loan]),
      ],
    });
    return sent;
  }

  it('offers to update the stored balance to the schedule\'s figure, and saves just that', async () => {
    const user = userEvent.setup();
    const sent = setup(DRIFTED);
    expect(await screen.findByText(/Estimated balance from schedule:/)).toBeInTheDocument();
    expect(screen.getByText(/Linked EMIs do not automatically update the outstanding balance/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Update to ₹38,12,345' }));
    expect(await screen.findByText('Outstanding balance updated')).toBeInTheDocument();
    expect(sent).toEqual([{ outstandingBalance: 3812345.4 }]);
  });

  it('says why an update failed', async () => {
    const user = userEvent.setup();
    setup(DRIFTED, () => HttpResponse.json({ message: 'Loan not found' }, { status: 404 }));
    await user.click(await screen.findByRole('button', { name: 'Update to ₹38,12,345' }));
    expect((await screen.findAllByText('Loan not found')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Outstanding balance updated')).toBeNull();
  });

  it.each([
    ['the figures agree to the rupee', { ...LOAN, scheduledBalance: 4000000.6 }],
    // A tenth of the ₹1,25,000 EMI is the noise between a monthly-rest schedule and a bank's daily rest.
    ['the gap is under a tenth of an EMI', { ...LOAN, scheduledBalance: 4012499 }],
    ['the schedule has no figure', { ...LOAN, scheduledBalance: null }],
    ['the loan is closed', { ...LOAN, outstandingBalance: 0, scheduledBalance: 12000, closedAt: '2026-06-01T00:00:00.000Z' }],
  ])('says nothing when %s', async (_label, loan) => {
    setup(loan);
    await screen.findAllByText('HDFC Home Loan');
    expect(screen.queryByText(/Estimated balance from schedule:/)).toBeNull();
  });

  it('invalidates dashboard, report-networth and net-worth-history when deleting a loan', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.delete(url('/loans/l-1'), () => new HttpResponse(null, { status: 204 })),
        ...loanHandlers([LOAN]),
      ],
    });
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    await screen.findAllByText('HDFC Home Loan');
    await user.click(screen.getByRole('button', { name: 'Delete loan' }));
    await waitFor(() => {
      const keys = spy.mock.calls.map(([f]) => (f as { queryKey?: readonly unknown[] })?.queryKey);
      expect(keys).toEqual(expect.arrayContaining([
        ['loans'], ['assets'], ['dashboard'], ['report-networth'], ['net-worth-history'],
        ['transactions'], ['profit-and-loss'], ['report-spending'], ['trial-balance'],
      ]));
    });
  });
});
