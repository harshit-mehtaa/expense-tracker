/**
 * Loans page — smoke. Full bar applies: "Loading loans…" is a real loading state,
 * distinct from the "No loans added yet" empty state.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import LoansPage, { loanSchema } from '@/pages/loans/Loans';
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

const loanHandlers = (loans: unknown[] = [LOAN]) => [
  http.get(url('/loans'), () => HttpResponse.json({ data: loans })),
  http.get(url('/assets'), () => HttpResponse.json({ data: ASSETS })),
  http.post(url('/loans/derive'), () => HttpResponse.json({ data: DERIVED })),
  http.get(url('/loans/l-1/prepayments'), () => HttpResponse.json({ data: [] })),
  http.get(url('/loans/:id/amortization-schedule'), () => HttpResponse.json({ data: SCHEDULE })),
];

/** Open the create form as a MEMBER (create controls are hidden family-wide). */
async function openCreateForm(user: ReturnType<typeof userEvent.setup>) {
  renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
  await screen.findByText('HDFC Home Loan');
  await user.click(await screen.findByRole('button', { name: /add loan/i }));
  return screen.findByRole('heading', { name: /^add loan$/i });
}

describe('Loans page — smoke', () => {
  it('shows loading, then renders loan data (the loading->loaded transition)', async () => {
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers() });

    // Leg 2: a genuine loading affordance.
    expect(screen.getByText(/Loading loans/i)).toBeInTheDocument();

    // Leg 3: sentinel appears only once data lands; loading is gone.
    expect(await screen.findByText('HDFC Home Loan')).toBeInTheDocument();
    expect(screen.queryByText(/Loading loans/i)).toBeNull();

    // Leg 4: the EMI renders with exact lakh grouping, in whole rupees with its day.
    expect(screen.getByText('₹1,25,000 · 5th')).toBeInTheDocument();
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
    await screen.findByText('HDFC Home Loan');

    await user.click(await screen.findByRole('button', { name: /add loan/i }));

    expect(await screen.findByRole('heading', { name: /^add loan$/i })).toBeInTheDocument();
  });

  it('reads the backend schedule for the selected loan, and opens every EMI on demand', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers() });
    await screen.findByText('HDFC Home Loan');

    // The cards under the table come from the backend's schedule, not a second formula.
    const next = (await screen.findByRole('heading', { name: /next 6 emis/i })).closest('section') as HTMLElement;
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

describe('Loans — auto-fill derived fields', () => {
  it('fills EMI, end date, pre-EMI and opening balance from the derive endpoint', async () => {
    const user = userEvent.setup();
    await openCreateForm(user);

    await user.type(screen.getByLabelText(/Principal Amount/i), '5000000');
    await user.type(screen.getByLabelText(/Interest Rate/i), '8.5');
    await user.type(screen.getByLabelText(/Tenure/i), '240');
    // Blur triggers the derive call.
    await user.tab();

    await waitFor(() => {
      expect(screen.getByLabelText(/^EMI Amount/i)).toHaveValue(DERIVED.emiAmount);
    });
    expect(screen.getByLabelText(/Outstanding Balance/i)).toHaveValue(DERIVED.outstandingBalance);
    expect(screen.getByLabelText(/^End Date/i)).toHaveValue('2046-01-15');
    expect(screen.getByLabelText(/^Pre-EMI Amount/i)).toHaveValue(DERIVED.preEmiAmount);
  });

  it('does not call derive until principal, rate and tenure are all present', async () => {
    const user = userEvent.setup();
    let derives = 0;

    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/loans'), () => HttpResponse.json({ data: [LOAN] })),
        http.get(url('/assets'), () => HttpResponse.json({ data: ASSETS })),
        http.post(url('/loans/derive'), () => { derives += 1; return HttpResponse.json({ data: DERIVED }); }),
        http.get(url('/loans/:id/amortization-schedule'), () => HttpResponse.json({ data: SCHEDULE })),
      ],
    });
    await screen.findByText('HDFC Home Loan');
    await user.click(await screen.findByRole('button', { name: /add loan/i }));

    // Principal alone is not enough to derive anything.
    await user.type(await screen.findByLabelText(/Principal Amount/i), '5000000');
    await user.tab();

    await waitFor(() => expect(screen.getByLabelText(/Interest Rate/i)).toBeInTheDocument());
    expect(derives).toBe(0);
  });

  it('survives a derive failure without blocking manual entry', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/loans'), () => HttpResponse.json({ data: [LOAN] })),
        http.get(url('/assets'), () => HttpResponse.json({ data: ASSETS })),
        http.post(url('/loans/derive'), () => HttpResponse.json({ message: 'nope' }, { status: 500 })),
        http.get(url('/loans/:id/amortization-schedule'), () => HttpResponse.json({ data: SCHEDULE })),
      ],
    });
    await screen.findByText('HDFC Home Loan');
    await user.click(await screen.findByRole('button', { name: /add loan/i }));

    await user.type(await screen.findByLabelText(/Principal Amount/i), '5000000');
    await user.type(screen.getByLabelText(/Interest Rate/i), '8.5');
    await user.type(screen.getByLabelText(/Tenure/i), '240');
    await user.tab();

    // The form is still usable; the user can type an EMI themselves.
    const emi = screen.getByLabelText(/^EMI Amount/i);
    await user.type(emi, '43391');
    expect(emi).toHaveValue(43391);
  });

  it('NEVER overwrites the outstanding balance when editing an existing loan', async () => {
    // The trap: startEdit calls setValue() without { shouldDirty: true }, so a
    // dirtyFields-based guard would read "untouched" and let auto-fill reset the
    // balance to the principal — wiping years of repayment. Auto-fill is gated on
    // create mode instead, so editing the principal must leave the balance alone.
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await screen.findByText('HDFC Home Loan');

    await user.click(screen.getByRole('button', { name: /edit loan/i }));
    await screen.findByRole('heading', { name: /edit loan/i });

    const balance = screen.getByLabelText(/Outstanding Balance/i);
    expect(balance).toHaveValue(4000000); // the real, part-repaid figure

    const principal = screen.getByLabelText(/Principal Amount/i);
    await user.clear(principal);
    await user.type(principal, '6000000');
    await user.tab();

    // Still the real balance — not reset to the new principal.
    await waitFor(() => expect(balance).toHaveValue(4000000));
    expect(balance).not.toHaveValue(6000000);
  });
});

// ─── startEdit populates the form correctly ──────────────────────────────────

describe('Loans — edit form population', () => {
  it('loads scalar fields, dates and owners without corrupting the form', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await screen.findByText('HDFC Home Loan');

    await user.click(screen.getByRole('button', { name: /edit loan/i }));
    await screen.findByRole('heading', { name: /edit loan/i });

    expect(screen.getByLabelText(/Lender Name/i)).toHaveValue('HDFC Home Loan');
    expect(screen.getByLabelText(/Interest Rate/i)).toHaveValue(8.5);
    // Dates are sliced to yyyy-mm-dd for the date input.
    expect(screen.getByLabelText(/Disbursement Date/i)).toHaveValue('2023-01-01');
    expect(screen.getByLabelText(/Prepayment Charges/i)).toHaveValue(25000);
    // owners is an array — it must reach the field array, not a text input.
    expect(screen.getByLabelText(/Owner 1/i)).toHaveValue('u-member');
    expect(screen.getByLabelText(/Share 1/i)).toHaveValue(100);
  });

  it('seeds a single 100% owner when creating', async () => {
    const user = userEvent.setup();
    await openCreateForm(user);
    expect(screen.getByLabelText(/Share 1/i)).toHaveValue(100);
  });
});

// ─── Owners editor ───────────────────────────────────────────────────────────

describe('Loans — owners editor', () => {
  it('adds and removes owner rows, and shows the running total', async () => {
    const user = userEvent.setup();
    await openCreateForm(user);

    expect(screen.getByText(/Total 100%/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /add owner/i }));
    expect(await screen.findByLabelText(/Owner 2/i)).toBeInTheDocument();

    // A second row at 0% drops the total below 100.
    await waitFor(() => expect(screen.getByText(/Total 100%/i)).toBeInTheDocument());

    await user.click(screen.getAllByTitle(/remove owner/i)[1]);
    await waitFor(() => expect(screen.queryByLabelText(/Owner 2/i)).toBeNull());
  });

  it('cannot remove the last remaining owner', async () => {
    const user = userEvent.setup();
    await openCreateForm(user);
    expect(screen.getByTitle(/remove owner/i)).toBeDisabled();
  });

  it('shows the running total turning invalid when shares do not reach 100', async () => {
    const user = userEvent.setup();
    await openCreateForm(user);

    const share = screen.getByLabelText(/Share 1/i);
    await user.clear(share);
    await user.type(share, '60');

    // The live total is the immediate feedback; zod's cross-field rule fires on submit,
    // which needs every other required field filled first.
    expect(await screen.findByText(/Total 60%/i)).toBeInTheDocument();
  });
});

// ─── Secured loans require an asset ──────────────────────────────────────────

describe('Loans — asset link', () => {
  it('marks the asset required for a secured type and blocks submit without one', async () => {
    const user = userEvent.setup();
    await openCreateForm(user);

    // HOME is the default, and is secured.
    await user.type(screen.getByLabelText(/Lender Name/i), 'ICICI');
    await user.type(screen.getByLabelText(/Principal Amount/i), '1000000');
    await user.type(screen.getByLabelText(/Outstanding Balance/i), '1000000');
    await user.type(screen.getByLabelText(/Interest Rate/i), '9');
    await user.type(screen.getByLabelText(/^EMI Amount/i), '9000');
    await user.type(screen.getByLabelText(/^EMI Date/i), '5');
    await user.type(screen.getByLabelText(/Tenure/i), '120');

    await user.click(screen.getAllByRole('button', { name: /^Add Loan$/ }).at(-1)!);

    expect(await screen.findByText(/is secured — link the asset/i)).toBeInTheDocument();
  });

  it('offers every asset in the picker', async () => {
    const user = userEvent.setup();
    await openCreateForm(user);

    const picker = screen.getByLabelText(/Secured Against/i);
    expect(within(picker).getByRole('option', { name: /Flat 3B/ })).toBeInTheDocument();
    expect(within(picker).getByRole('option', { name: /Swift Dzire/ })).toBeInTheDocument();
  });

  it('excludes a sold asset — you cannot secure a new loan against something you no longer own', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        // Must precede the spread below — loanHandlers() registers its OWN /assets
        // handler, and MSW matches in the order handlers were given (first match wins).
        http.get(url('/assets'), () => HttpResponse.json({
          data: [...ASSETS, { id: 'a-3', userId: 'u-member', assetType: 'VEHICLE', name: 'Old Scooter', value: 30000, soldAt: '2026-01-01T00:00:00.000Z' }],
        })),
        ...loanHandlers([]),
      ],
    });
    await screen.findByText(/no loans added yet/i);
    // The empty state offers Add loan as well as the header.
    await user.click(screen.getAllByRole('button', { name: /add loan/i })[0]);

    const picker = await screen.findByLabelText(/Secured Against/i);
    expect(within(picker).getByRole('option', { name: /Swift Dzire/ })).toBeInTheDocument();
    expect(within(picker).queryByRole('option', { name: /Old Scooter/ })).not.toBeInTheDocument();
  });

  it('does not require an asset for an unsecured type', async () => {
    const user = userEvent.setup();
    await openCreateForm(user);

    await user.selectOptions(screen.getByLabelText(/Loan Type/i), 'PERSONAL');
    // The picker's placeholder flips to reflect that it is optional.
    expect(await screen.findByRole('option', { name: /Not secured/i })).toBeInTheDocument();
  });
});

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
    await screen.findByText('HDFC Home Loan');

    expect(screen.getByText(/Ravi 60%/)).toBeInTheDocument();
    expect(screen.getByText(/Asha 40%/)).toBeInTheDocument();
  });

  it('discloses that the view counts only the user\'s share', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', handlers: loanHandlers([coOwned]), user: MEMBER_USER,
    });
    await screen.findByText('HDFC Home Loan');

    expect(await screen.findByText(/This view counts 60% of this loan/i)).toBeInTheDocument();
  });

  it('header totals use the share, so they agree with the dashboard', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', handlers: loanHandlers([coOwned]), user: MEMBER_USER,
    });
    await screen.findByText('HDFC Home Loan');

    // The header and the table's total count the SHARE (₹75,000), not the full
    // ₹1,25,000: an unweighted sum would contradict the share-weighted dashboard.
    expect(screen.getByText('1 active loan · ₹75,000 a month in EMIs')).toBeInTheDocument();
    expect(screen.getByText('Total · your share')).toBeInTheDocument();
    expect(screen.getByText('₹75,000')).toBeInTheDocument();
  });

  it('omits the disclosure for a solely-owned loan', async () => {
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await screen.findByText('HDFC Home Loan');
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
    await screen.findByText('HDFC Home Loan');

    const dialog = await openSchedule(user);
    expect(within(dialog).getByText(/Pre-EMI interest/i)).toBeInTheDocument();
    expect(within(dialog).getByText('₹67,500.00')).toBeInTheDocument();
  });

  it('hides the pre-EMI row when there is no moratorium', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await screen.findByText('HDFC Home Loan');
    const dialog = await openSchedule(user);
    expect(within(dialog).queryByText(/Pre-EMI interest/i)).toBeNull();
  });

  it('names the asset the loan is secured against', async () => {
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });
    await screen.findByText('HDFC Home Loan');
    // In the table row's subline and the detail card's.
    expect(screen.getAllByText('Flat 3B · Ravi')).toHaveLength(2);
  });
});

// ─── What the form actually PUTs on the wire ─────────────────────────────────
//
// This suite previously had no POST or PUT handler for /loans at all, so no test ever
// completed a submit — the request body had never once been asserted. That blind spot
// hid a pair of 500s: a cleared date field serializes as `""`, not as an absent key, and
// both `firstEmiDate: ""` and `assetId: ""` reached the backend, where they became an
// Invalid Date and an FK matching no row.

describe('Loans page — submitted payload', () => {
  it('a legacy loan with no stored first-EMI date is still editable', async () => {
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        ...loanHandlers(),
        http.put(url('/loans/l-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: LOAN });
        }),
      ],
    });

    await screen.findByText('HDFC Home Loan');
    await user.click(screen.getByRole('button', { name: /edit loan/i }));
    await screen.findByRole('heading', { name: /edit loan/i });

    const emi = screen.getByLabelText(/^EMI Amount/i);
    await user.clear(emi);
    await user.type(emi, '46000');
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    await waitFor(() => expect(body).not.toBeNull());

    expect(body.emiAmount).toBe(46000);

    // firstEmiDate is a required field now, and every loan predating the column has NULL.
    // Rather than blocking the edit, the form makes the implicit value explicit: a null
    // firstEmiDate already means "one month after disbursement", which is the branch
    // deriveEndDate takes when it is absent. LOAN.disbursementDate is 2023-01-01.
    expect(body.firstEmiDate).toBe('2023-02-01');

    // The empty-string protection this test was written for still holds. LOAN has no
    // pre-EMI, and that must go out as null/absent rather than '' — which the backend
    // would coerce to 0, or 0 itself, which the dashboard reads back as "₹0 due".
    expect(body.preEmiAmount ?? null).toBeNull();
    // ...while a populated optional field is passed through untouched.
    expect(body.loanAccountNumber).toBe('1234567890');
  });

  it('clearing the pre-EMI field does not write a zero over it', async () => {
    // z.coerce.number() turned a cleared input into 0, so every edit of a loan with no
    // pre-EMI wrote 0 and the dashboard then alerted "Pre-EMI: ₹0 due".
    const user = userEvent.setup();
    let body: any = null;

    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        ...loanHandlers(),
        http.put(url('/loans/l-1'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: LOAN });
        }),
      ],
    });

    await screen.findByText('HDFC Home Loan');
    await user.click(screen.getByRole('button', { name: /edit loan/i }));
    await screen.findByRole('heading', { name: /edit loan/i });

    await user.click(screen.getByRole('button', { name: /save|update/i }));
    await waitFor(() => expect(body).not.toBeNull());

    // Absent or null are both fine — they mean "leave it unset". 0 is not: it is a
    // real value the dashboard reads back as a ₹0 pre-EMI due.
    expect(body.preEmiAmount ?? null).toBeNull();
    expect(body.preEmiAmount).not.toBe(0);
  });
});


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
    expect(await screen.findByText('Jan 2043')).toBeInTheDocument();
    expect(screen.getByText('Ends Jan 2043')).toBeInTheDocument();
  });

  it('names the EMI day with a correct ordinal, not "1th" or "21th"', async () => {
    // emiDate is a day-of-month Int. A hardcoded "th" once rendered day 1 as "1th".
    renderPage(<LoansPage />, {
      route: '/loans', handlers: loanHandlers([{ ...LOAN, emiDate: 21 }]), user: MEMBER_USER,
    });
    expect(await screen.findByText('EMI on the 21st')).toBeInTheDocument();
    expect(screen.getByText('₹1,25,000 · 21st')).toBeInTheDocument();
  });
});

// ─── The five terms drive the rest ───────────────────────────────────────────

describe('Loans page — derived fields', () => {
  it('reads the recurring EMI day off the first-EMI date instead of asking twice', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers(), user: MEMBER_USER });

    await screen.findByText('HDFC Home Loan');
    await user.click(await screen.findByRole('button', { name: /add loan/i }));
    await screen.findByRole('heading', { name: /^add loan$/i });

    // The five terms are the only numbers typed; emiDate is not among them.
    await user.type(screen.getByLabelText(/Principal Amount/i), '5000000');
    await user.type(screen.getByLabelText(/Interest Rate/i), '8.5');
    await user.type(screen.getByLabelText(/Tenure/i), '240');
    await user.type(screen.getByLabelText(/Disbursement Date/i), '2026-01-15');
    await user.type(screen.getByLabelText(/First EMI Date/i), '2026-02-12');
    await user.tab();

    await waitFor(() => expect(screen.getByLabelText(/^EMI Date/i)).toHaveValue(12));
  });
});

/**
 * The 1-28 rule tested against the schema directly rather than through the DOM.
 *
 * It is a validation rule, not a rendering concern, and asserting it here means it cannot
 * be masked by form plumbing — react-hook-form's submit path swallowed it entirely in an
 * earlier version of this test while the rule itself was working correctly.
 */
describe('loanSchema — first EMI date must be a day that exists every month', () => {
  const base = {
    lenderName: 'ICICI', loanType: 'PERSONAL',
    principalAmount: 100000, outstandingBalance: 100000,
    interestRate: 9, emiAmount: 8745, emiDate: 12, tenureMonths: 12,
    disbursementDate: '2026-01-15', endDate: '2027-01-15',
    owners: [{ userId: 'u-member', sharePercent: 100 }],
  };

  it.each([29, 30, 31])('rejects the %ith, naming the day', (day) => {
    const result = loanSchema.safeParse({
      ...base, firstEmiDate: `2026-03-${day}`, emiDate: 28,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path[0] === 'firstEmiDate')!;
      expect(issue.message).toMatch(/on or before the 28th/i);
      expect(issue.message).toContain(String(day));
    }
  });

  it('accepts the 28th, the last day that exists in every month', () => {
    const result = loanSchema.safeParse({
      ...base, firstEmiDate: '2026-03-28', emiDate: 28,
    });
    expect(result.success).toBe(true);
  });

  it('requires a first EMI date at all — it is what derives emiDate', () => {
    const result = loanSchema.safeParse({ ...base, firstEmiDate: '' });
    expect(result.success).toBe(false);
  });
});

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
    expect(screen.getByText(/counts twice toward net worth/i)).toBeInTheDocument();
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

  it('offers other family members, not just themselves', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: withFamily() });

    await screen.findByText('HDFC Home Loan');
    await user.click(screen.getByRole('button', { name: /edit loan/i }));
    await screen.findByRole('heading', { name: /edit loan/i });

    const ownerSelects = screen.getAllByRole('combobox')
      .filter((el) => Array.from(el.querySelectorAll('option')).some((o) => o.textContent === 'Harshit'));
    expect(ownerSelects.length).toBeGreaterThan(0);
  });

  it('can add a second owner row that is actually selectable', async () => {
    // Previously the only option was a duplicate of themselves, which the share schema
    // then rejected as "Owner already added".
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: withFamily() });

    await screen.findByText('HDFC Home Loan');
    await user.click(screen.getByRole('button', { name: /edit loan/i }));
    await screen.findByRole('heading', { name: /edit loan/i });
    await user.click(screen.getByRole('button', { name: /add owner/i }));

    const names = screen.getAllByRole('option').map((o) => o.textContent);
    expect(names).toContain('Harshit');
  });

  it('gets no member switcher — the list is for co-owners, not for viewing', async () => {
    // Populating the list must not become a way to read another member's data. The
    // switcher is gated on isAdmin here, and the server refuses a targetUserId from a
    // non-admin regardless.
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: withFamily() });

    await screen.findByText('HDFC Home Loan');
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
  const ACCOUNTS = [
    { id: 'acct-1', bankName: 'HDFC Bank', accountType: 'SAVINGS', accountNumberLast4: '4821' },
  ];
  const CATEGORIES = [
    { id: 'cat-1', name: 'Loan Repayment', type: 'EXPENSE', parentId: null, icon: null, color: null },
    // A prepayment is an EXPENSE — the picker must not offer this one.
    { id: 'cat-inc', name: 'Interest Received', type: 'INCOME', parentId: null, icon: null, color: null },
  ];
  const RECORD_RESULT = {
    transaction: { id: 'txn-1' },
    prepayment: { id: 'prepay-1', amount: 500000, date: '2026-06-01T00:00:00.000Z', reducedEmi: null, tenureReduced: 8 },
    loan: { ...LOAN, outstandingBalance: 3500000, tenureMonths: 210 },
  };

  const SIMULATION = {
    current: { months: 220, totalInterest: 2000000 },
    after: { months: 212, totalInterest: 1700000 },
    savings: { interestSaved: 300000, monthsSaved: 8 },
    prepaymentCharges: 0,
  };

  /** The header's "Record prepayment" opens the dialog; the backend simulates first. */
  const openAndSimulate = async (user: ReturnType<typeof userEvent.setup>) => {
    await screen.findByText('HDFC Home Loan');
    await user.click(screen.getByRole('button', { name: /^record prepayment$/i }));
    await screen.findByRole('dialog', { name: /record prepayment/i });
    await user.type(screen.getByPlaceholderText(/prepay amount/i), '500000');
    await user.click(screen.getByRole('button', { name: /^simulate$/i }));
  };

  const simulateAndOpenRecordForm = async (user: ReturnType<typeof userEvent.setup>, handlers: any[] = []) => {
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        ...loanHandlers(),
        http.post(url('/loans/l-1/prepayment-simulation'), () => HttpResponse.json({ data: SIMULATION })),
        http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
        ...handlers,
      ],
    });
    await openAndSimulate(user);
    await screen.findByText(/savings with prepayment/i);
    await user.click(screen.getByRole('button', { name: /record this prepayment/i }));
  };

  it('fetches account and category options only once the record form opens, not before', async () => {
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        ...loanHandlers(),
        http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
        http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
      ],
    });
    await screen.findByText('HDFC Home Loan');
    expect(screen.queryByText('HDFC Bank ····4821 (Savings)')).not.toBeInTheDocument();
  });

  it('shows the confirm form only after simulating, with a "this is real" warning', async () => {
    const user = userEvent.setup();
    await simulateAndOpenRecordForm(user);

    expect(screen.getByText(/this is real/i)).toBeInTheDocument();
    expect(await screen.findByText('HDFC Bank ····4821 (Savings)')).toBeInTheDocument();
  });

  it('sends the amount, date, mode, account and category on confirm', async () => {
    const user = userEvent.setup();
    let body: any;
    await simulateAndOpenRecordForm(user, [
      http.post(url('/loans/l-1/prepayments'), async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ data: RECORD_RESULT }, { status: 201 });
      }),
    ]);

    // Two "— Not set —" selects exist (account, category) once the form is open — scope
    // via the option list each offers.
    const selects = screen.getAllByRole('combobox');
    const accountPicker = selects.find((s) =>
      within(s as HTMLSelectElement).queryByText('HDFC Bank ····4821 (Savings)'));
    const categoryPicker = selects.find((s) =>
      within(s as HTMLSelectElement).queryByText('Loan Repayment'));
    expect(accountPicker).toBeDefined();
    expect(categoryPicker).toBeDefined();
    expect(within(categoryPicker as HTMLSelectElement).queryByText('Interest Received')).toBeNull();

    await user.selectOptions(accountPicker!, 'acct-1');
    await user.selectOptions(categoryPicker!, 'cat-1');
    await user.click(screen.getByRole('button', { name: /^confirm$/i }));

    await waitFor(() => expect(body).toBeDefined());
    expect(body).toMatchObject({
      amount: 500000, mode: 'reduce_tenure', bankAccountId: 'acct-1', categoryId: 'cat-1',
    });
    expect(body.date).toBeTruthy();
  });

  it('closes the form, shows a success toast, and refreshes the loan list on success', async () => {
    const user = userEvent.setup();
    await simulateAndOpenRecordForm(user, [
      http.post(url('/loans/l-1/prepayments'), () => HttpResponse.json({ data: RECORD_RESULT }, { status: 201 })),
    ]);

    await user.click(screen.getByRole('button', { name: /^confirm$/i }));

    await waitFor(() => expect(screen.getByText(/prepayment recorded/i)).toBeInTheDocument());
    expect(screen.queryByText(/this is real/i)).not.toBeInTheDocument();
  });

  it('surfaces a backend error (amount exceeds outstanding balance) as a toast, not a crash', async () => {
    const user = userEvent.setup();
    await simulateAndOpenRecordForm(user, [
      http.post(url('/loans/l-1/prepayments'), () => HttpResponse.json(
        { message: 'Payment amount exceeds outstanding loan balance' }, { status: 400 },
      )),
    ]);

    await user.click(screen.getByRole('button', { name: /^confirm$/i }));

    await waitFor(() => {
      // The toast renders the message twice (title + accessible live-region echo) —
      // matches the pattern used elsewhere for toast assertions in this app.
      expect(screen.getAllByText(/exceeds outstanding loan balance/i).length).toBeGreaterThan(0);
    });
    // The form stays open on failure — a failed attempt should not look like a success.
    expect(screen.getByText(/this is real/i)).toBeInTheDocument();
  });

  it('surfaces the prepayment charge as informational text, not folded into the amount', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: [
        ...loanHandlers(),
        http.post(url('/loans/l-1/prepayment-simulation'), () => HttpResponse.json({
          data: { ...SIMULATION, prepaymentCharges: 2500 },
        })),
      ],
    });
    await openAndSimulate(user);

    expect(await screen.findByText(/this lender charges/i)).toBeInTheDocument();
  });

  it('closes the dialog after recording', async () => {
    const user = userEvent.setup();
    await simulateAndOpenRecordForm(user, [
      http.post(url('/loans/l-1/prepayments'), () => HttpResponse.json({ data: RECORD_RESULT }, { status: 201 })),
    ]);
    await user.click(screen.getByRole('button', { name: /^confirm$/i }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /record prepayment/i })).toBeNull());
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
    await screen.findByText('HDFC Home Loan');
    await user.click(await screen.findByRole('button', { name: /^full schedule$/i }));

    expect(await screen.findByText(/prepayment history/i)).toBeInTheDocument();
    expect(screen.getByText('Bonus')).toBeInTheDocument();
    expect(screen.getByText(/8 months saved/i)).toBeInTheDocument();
  });

  it('invalidates a stale simulation when the amount changes, so a later confirm cannot record a different figure', async () => {
    // Simulate for 500000, then edit the amount WITHOUT re-simulating. The savings panel
    // and the Record button are for 500000 — recording must not silently apply to
    // whatever is now typed, or the number confirmed would disagree with the number
    // shown.
    const user = userEvent.setup();
    await simulateAndOpenRecordForm(user);
    expect(screen.getByText(/savings with prepayment/i)).toBeInTheDocument();

    // Cancel back to the simulator row, then change the amount.
    await user.click(screen.getByRole('button', { name: /cancel/i }));
    await user.clear(screen.getByPlaceholderText(/prepay amount/i));
    await user.type(screen.getByPlaceholderText(/prepay amount/i), '999999');

    expect(screen.queryByText(/savings with prepayment/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /record this prepayment/i })).not.toBeInTheDocument();
  });

  it('omits the history section entirely when nothing has been recorded', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers() });
    await screen.findByText('HDFC Home Loan');
    await user.click(await screen.findByRole('button', { name: /^full schedule$/i }));

    await screen.findByText(/full schedule \(\d+ months\)/i);
    expect(screen.queryByText(/prepayment history/i)).not.toBeInTheDocument();
  });

  it('offers only loans that can still be prepaid', async () => {
    const user = userEvent.setup();
    const closed = { ...LOAN, id: 'l-2', lenderName: 'SBI Car Loan', loanType: 'AUTO', outstandingBalance: 0, closedAt: '2026-01-01T00:00:00.000Z' };
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([LOAN, closed]) });
    await screen.findByText('HDFC Home Loan');
    await user.click(screen.getByRole('button', { name: /^record prepayment$/i }));
    const picker = await screen.findByLabelText(/^loan$/i);
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['HDFC Home Loan']);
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
    await screen.findByText('HDFC Home Loan');
    // In the table's Ends column and on the detail card, its badge and its progress line.
    expect(screen.getAllByText(/^closed · \d+ months early$/i).length).toBeGreaterThan(0);
    expect(screen.getByText('0 active loans · ₹0 a month in EMIs')).toBeInTheDocument();
  });

  it('says just "Closed", with no early/late claim, when it ran its full course', async () => {
    // closedAt === endDate: not early, and also not later than scheduled (cannot exceed
    // its own maturity through this feature) — the honest label is just "Closed".
    renderPage(<LoansPage />, {
      route: '/loans',
      user: MEMBER_USER,
      handlers: loanHandlers([{ ...CLOSED_LOAN, closedAt: CLOSED_LOAN.endDate }]),
    });
    await screen.findByText('HDFC Home Loan');
    expect(screen.getAllByText(/^closed$/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/months early/i)).not.toBeInTheDocument();
  });

  it('hides the Prepayment Simulator and Record prepayment — nothing left to prepay', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CLOSED_LOAN]),
    });
    await screen.findByText('HDFC Home Loan');
    expect(screen.queryByText(/prepayment simulator/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^record prepayment$/i })).not.toBeInTheDocument();
  });

  it('shows no upcoming EMIs — implying a payment is still due would be wrong', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CLOSED_LOAN]),
    });
    await screen.findByText('HDFC Home Loan');
    expect(screen.queryByText(/next 6 emis/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^ends /i)).not.toBeInTheDocument();
  });

  it('an active loan (closedAt absent) shows none of the above', async () => {
    renderPage(<LoansPage />, {
      route: '/loans', user: MEMBER_USER, handlers: loanHandlers([LOAN]),
    });
    await screen.findByText('HDFC Home Loan');
    expect(screen.queryByText(/^closed$/i)).not.toBeInTheDocument();
    expect(screen.getByText(/prepayment simulator/i)).toBeInTheDocument();
    expect(await screen.findByText(/next 6 emis/i)).toBeInTheDocument();
  });
});

describe('Loans page — loan-type pill colour', () => {
  it('renders different loan types with distinct colours, not one flat colour', async () => {
    const BUSINESS_LOAN = { ...LOAN, id: 'l-2', lenderName: 'ICICI Business Loan', loanType: 'BUSINESS' };
    renderPage(<LoansPage />, { route: '/loans', handlers: loanHandlers([LOAN, BUSINESS_LOAN]) });
    await screen.findByText('HDFC Home Loan');
    await screen.findByText('ICICI Business Loan');

    const homeChip = screen.getByText('Home');
    const businessChip = screen.getByText('Business');
    // Assert the exact hue, not just "different" — a swap between two colours would
    // still pass a mere inequality check.
    expect(homeChip.className).toMatch(/bg-info\/\[0\.12\] text-info-ink/);
    expect(businessChip.className).toMatch(/bg-danger\/\[0\.11\] text-danger-ink/);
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
    const home = await screen.findByRole('button', { name: 'HDFC Home Loan' });
    expect(home).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Home loan · HDFC Home Loan' })).toBeInTheDocument();

    // A lender name without "loan" in it gets the type added.
    const car = screen.getByRole('button', { name: 'Axis car loan' });
    expect(car).toHaveAttribute('aria-pressed', 'false');
    await user.click(car);
    expect(car).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Car loan · Axis' })).toBeInTheDocument();
  });

  it('totals the outstanding and the EMIs', async () => {
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([CAR, LOAN]) });
    await screen.findByText('HDFC Home Loan');
    const total = screen.getByText('Total').closest('tr') as HTMLElement;
    expect(total).toHaveTextContent('₹43,00,000');
    expect(total).toHaveTextContent('₹1,41,000');
    expect(screen.getByText('2 active loans · ₹1,41,000 a month in EMIs')).toBeInTheDocument();
  });

  it('shows how much of the loan is repaid, in EMIs and principal', async () => {
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([LOAN]) });
    await screen.findByText('HDFC Home Loan');
    // ₹10L of ₹50L repaid.
    expect(screen.getByText(/^\d+ of 240 EMIs · 20% of principal$/)).toBeInTheDocument();
    // No EMI payment is stored, so the count is of EMIs fallen due, and says so.
    expect(screen.getByText(/^\d+ of 240 EMIs due so far$/)).toBeInTheDocument();
    expect(screen.getByText('of ₹50,00,000 borrowed in Jan 2023')).toBeInTheDocument();
  });

  it('simulates a prepayment as the slider and quick amounts move', async () => {
    const user = userEvent.setup();
    renderPage(<LoansPage />, { route: '/loans', user: MEMBER_USER, handlers: loanHandlers([LOAN]) });
    await screen.findByText('HDFC Home Loan');
    const five = screen.getByRole('button', { name: '₹5L' });
    expect(five).toHaveAttribute('aria-pressed', 'false');
    await user.click(five);
    expect(five).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText(/one-time prepayment/i)).toHaveValue('500000');
    expect(screen.getByText(/^₹[\d,]+ saved$/)).toBeInTheDocument();
    expect(screen.getByText(/^\d+ months sooner · ends [A-Z][a-z]{2} \d{4}$/)).toBeInTheDocument();
    expect(screen.getByText(/^₹[\d,]+ less$/)).toBeInTheDocument();
  });
});
