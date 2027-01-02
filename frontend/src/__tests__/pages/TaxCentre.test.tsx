/**
 * Tax Centre — page tests.
 *
 * The reskin folded 13 tabs into 7 (Overview, Deductions, Tax calendar, Insights,
 * ITR-2 summary, FY history, HRA calculator), each a separate component reached by
 * ?tab=. With MSW in onUnhandledRequest:'error' mode every endpoint a tab touches needs
 * a handler, which is the point — a forgotten endpoint fails loudly instead of
 * rendering an empty state that looks like success.
 *
 * The default user is an admin with nobody picked, so the Overview fetches every
 * member's summary (Asha's without a target, Ravi's with targetUserId=u-member).
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import TaxCentrePage, { resolveTaxTab } from '@/pages/tax/TaxCentre';
import { TaxProfileForm } from '@/components/tax/TaxProfileForm';
import { MemberSwitch } from '@/components/layout/MemberSwitch';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { saveBlob } from '@/lib/download';
import { renderPage, failOnConsoleError, pickMember, SearchParamsProbe } from '../support/renderPage';
import { url } from '../support/handlers';
import { MONEY, MEMBER_USER } from '../support/fixtures';

vi.mock('@/lib/download', () => ({ saveBlob: vi.fn() }));

failOnConsoleError();

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(saveBlob).mockClear();
});

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const REGIME = { tax: 40000, taxableIncome: 100000, taxAfterPaid: 5000, refund: 0 };

const TAX_SUMMARY = {
  grossSalary: MONEY,
  electedRegime: 'OLD',
  recommendedRegime: 'OLD',
  savings: 5000,
  taxPaid: 35000,
  oldRegime: REGIME,
  newRegime: { ...REGIME, tax: 45000 },
  deductions: {
    standardDeduction: 50000, hraExempt: 0, s80C: 100000, s80D: 25000, s80E: 0, s80G: 0,
    section24B: 0, nps80Ccd1b: 0, other: 0,
  },
};

const TRACKER_80C = { limit: 150000, total: 100000, utilized: 100000, remaining: 50000, pctUtilized: 66.7, breakdown: { EPF: 60000, ELSS: 40000 } };

const CG_SUMMARY = {
  totalTaxableGain: 0,
  stcg: { equity15Pct: 0, other: 0, total: 0 },
  ltcg: { equity10Pct: 0, debtMFSlab: 0, foreign20Pct: 0, withIndexation: 0, total: 0 },
  entryCount: 0,
  entries: [],
};
const OS_SUMMARY = {
  grossTotal: 0, taxableTotal: 0, deduction80TTA: 0, foreignDividend: 0, totalTdsDeducted: 0, totalForeignWithholdingTax: 0,
  breakdown: { fdInterest: 0, rdInterest: 0, savingsInterest: 0, dividend: 0, gift: 0, other: 0 },
};
const HP_SUMMARY = { taxableHPIncome: 0, totalHPIncome: 0, hpLossSetOff: 0, properties: [] };
const FA_SUMMARY = { count: 0, totalClosingValueINR: 0, totalIncomeAccruedINR: 0, byCategory: {} };
const ITR2 = { regime: 'OLD', scheduleCG: CG_SUMMARY, scheduleOS: OS_SUMMARY, scheduleHP: HP_SUMMARY };
const TRACKER_80D = { selfFamily: 0, parents: 0, total: 0, policies: [] };
const TAX_PROFILE = { id: 'prof-1', regime: 'OLD', grossSalary: MONEY, hraReceived: 0, rentPaidMonthly: 0, cityType: 'METRO' };

/** Every endpoint the Tax Centre's tabs can touch, as one bundle. */
const taxHandlers = () => [
  http.get(url('/tax/summary'), () => HttpResponse.json({ data: TAX_SUMMARY })),
  http.get(url('/tax/80c-tracker'), () => HttpResponse.json({ data: TRACKER_80C })),
  // Empty: the plan falls back to the statutory dates (15 Jun/Sep/Dec, 15 Mar).
  http.get(url('/tax/advance-tax-calendar'), () => HttpResponse.json({ data: [] })),
  http.get(url('/tax/profile'), () => HttpResponse.json({ data: TAX_PROFILE })),
  http.get(url('/loans'), () => HttpResponse.json({ data: [] })),
  http.get(url('/tax/capital-gains/summary'), () => HttpResponse.json({ data: CG_SUMMARY })),
  http.get(url('/tax/other-income/summary'), () => HttpResponse.json({ data: OS_SUMMARY })),
  http.get(url('/tax/house-property/summary'), () => HttpResponse.json({ data: HP_SUMMARY })),
  http.get(url('/tax/capital-gains'), () => HttpResponse.json({ data: [] })),
  http.get(url('/tax/other-income'), () => HttpResponse.json({ data: [] })),
  http.get(url('/tax/house-property'), () => HttpResponse.json({ data: [] })),
  http.get(url('/tax/foreign-assets'), () => HttpResponse.json({ data: [] })),
  http.get(url('/tax/foreign-assets/summary'), () => HttpResponse.json({ data: FA_SUMMARY })),
  http.get(url('/tax/itr2-summary'), () => HttpResponse.json({ data: ITR2 })),
  http.get(url('/insurance/80d-summary'), () => HttpResponse.json({ data: TRACKER_80D })),
  http.get(url('/investments'), () => HttpResponse.json({ data: [], pagination: { hasMore: false } })),
  http.get(url('/investments/gold'), () => HttpResponse.json({ data: { holdings: [], summary: {} } })),
];

/** Capital gains on record: what the salary-only summary tax leaves out. */
const ITR2_WITH_GAINS = { ...ITR2, scheduleCG: { ...CG_SUMMARY, totalTaxableGain: 300000, entryCount: 2 } };

const mount = (route = '/tax', extra: ReturnType<typeof taxHandlers> = []) =>
  renderPage(<><TaxCentrePage /><SearchParamsProbe /></>, { route, handlers: [...extra, ...taxHandlers()] });

/** 1 Dec 2026, in IST: FY 2026–27, with the 15 Dec instalment the next one due. Only Date is faked. */
const atDecFirst = () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T10:00:00+05:30'));
};

// ─── Routing ──────────────────────────────────────────────────────────────────

describe('resolveTaxTab', () => {
  it('maps the old tab ids to where their content lives now', () => {
    expect(resolveTaxTab(null, null)).toEqual({ tab: 'overview' });
    expect(resolveTaxTab('summary', null)).toEqual({ tab: 'overview' });
    expect(resolveTaxTab('80c', null)).toEqual({ tab: 'deductions' });
    expect(resolveTaxTab('80dtracker', null)).toEqual({ tab: 'deductions' });
    expect(resolveTaxTab('taxcalendar', null)).toEqual({ tab: 'calendar' });
    expect(resolveTaxTab('fyhistory', null)).toEqual({ tab: 'history' });
    expect(resolveTaxTab('cg', null)).toEqual({ tab: 'itr2', schedule: 'cg' });
    expect(resolveTaxTab('fa', null)).toEqual({ tab: 'itr2', schedule: 'fa' });
    expect(resolveTaxTab('hra', null)).toEqual({ tab: 'hra', schedule: undefined });
    expect(resolveTaxTab('itr2', 'os')).toEqual({ tab: 'itr2', schedule: 'os' });
    expect(resolveTaxTab('nonsense', null)).toEqual({ tab: 'overview' });
  });
});

// ─── Smoke ────────────────────────────────────────────────────────────────────

describe('TaxCentre — Overview', () => {
  it('compares the regimes for each earner, in Indian rupees', async () => {
    mount();
    // Both members earn the same, so the headline speaks for the family.
    expect(await screen.findByRole('heading', { level: 1, name: /old regime saves your family ₹10,000/i })).toBeInTheDocument();
    expect(screen.getAllByText('Asha').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ravi').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹40,000').length).toBeGreaterThan(0);
    const ravi = screen.getByRole('region', { name: 'Ravi: old and new regime' });
    expect(within(ravi).getByText('Still to pay this FY')).toBeInTheDocument();
    expect(within(ravi).getAllByText('Old regime')).toHaveLength(2);
  });

  it('owes by the regime the person files under, not the cheaper one', async () => {
    // Filing on the new regime (₹45,000) though the old (₹40,000) is cheaper; ₹6,000 paid.
    mount('/tax', [
      http.get(url('/tax/summary'), () => HttpResponse.json({ data: { ...TAX_SUMMARY, electedRegime: 'NEW' } })),
      http.get(url('/tax/profile'), () => HttpResponse.json({ data: { ...TAX_PROFILE, taxPaidAdvance: '6000' } })),
    ]);
    const ravi = await screen.findByRole('region', { name: 'Ravi: old and new regime' });
    expect(within(ravi).getByText('Still to pay this FY').nextElementSibling).toHaveTextContent('₹39,000');
  });

  it('shows an error, not "no salary on record", when the summary fails', async () => {
    mount('/tax', [
      http.get(url('/tax/summary'), () => HttpResponse.json({ message: 'Tax service exploded' }, { status: 500 })),
    ]);
    expect(await screen.findByText(/Could not load tax figures/)).toBeInTheDocument();
    expect(screen.queryByText(/No salary on record/)).toBeNull();
  });

  it('offers to add a profile when nobody has a salary', async () => {
    mount('/tax', [http.get(url('/tax/summary'), () => HttpResponse.json({ data: { ...TAX_SUMMARY, grossSalary: 0 } }))]);
    await waitFor(() => expect(screen.queryByText('Loading tax figures…')).toBeNull());
    expect(await screen.findByText(/No salary on record for FY/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add tax profile' })).toBeInTheDocument();
  });

  it('Mark paid asks what was paid, prefilled with the plan, and adds it to what is on record', async () => {
    atDecFirst();
    const user = userEvent.setup();
    const calls: { target: string | null; body: any }[] = [];
    mount('/tax', [
      http.get(url('/tax/profile'), () => HttpResponse.json({ data: { ...TAX_PROFILE, taxPaidAdvance: '6000' } })),
      http.post(url('/tax/profile'), async ({ request }) => {
        calls.push({ target: new URL(request.url).searchParams.get('targetUserId'), body: await request.json() });
        return HttpResponse.json({ data: TAX_PROFILE });
      }),
    ]);
    // ₹40,000 beyond TDS: 75% by 15 Dec is ₹30,000, of which ₹6,000 is already recorded.
    // Both Asha and Ravi have advance tax cards in Everyone view, so each button names its owner.
    await user.click(await screen.findByRole('button', { name: "Mark Asha's 15 Dec instalment paid" }));
    const dialog = await screen.findByRole('dialog', { name: /record advance tax paid/i });
    expect(within(dialog).getByText(/adds to the ₹6,000 already on record/i)).toBeInTheDocument();
    const amount = within(dialog).getByLabelText(/amount paid/i);
    expect(amount).toHaveValue(24000);
    await user.clear(amount);
    await user.type(amount, '20000');
    await user.click(within(dialog).getByRole('button', { name: /save payment/i }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ target: null, body: { taxPaidAdvance: 26000 } });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Everyone view renders an advance tax card for each member and marks the chosen member paid', async () => {
    atDecFirst();
    const user = userEvent.setup();
    const calls: { target: string | null; body: any }[] = [];
    mount('/tax', [
      http.get(url('/tax/summary'), () => HttpResponse.json({
        data: { ...TAX_SUMMARY, advanceTax: { manual: 0, linked: 24000, effective: 24000 } },
      })),
      http.post(url('/tax/profile'), async ({ request }) => {
        calls.push({ target: new URL(request.url).searchParams.get('targetUserId'), body: await request.json() });
        return HttpResponse.json({ data: TAX_PROFILE });
      }),
    ]);
    expect(await screen.findByRole('heading', { name: "Asha's advance tax" })).toBeInTheDocument();
    const raviCard = (await screen.findByRole('heading', { name: "Ravi's advance tax" })).closest('section')!;
    expect(within(raviCard).getByText(/₹24,000 linked from bank transactions for FY/i)).toBeInTheDocument();
    expect(within(raviCard).getByRole('link', { name: 'View linked transactions' })).toHaveAttribute('href', '/transactions?advanceTaxFy=2026-27');
    await user.click(within(raviCard).getByRole('button', { name: "Mark Ravi's 15 Dec instalment paid" }));
    const dialog = await screen.findByRole('dialog', { name: /record advance tax paid/i });
    expect(within(dialog).getByText(/Includes ₹24,000 from linked bank transactions/i)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: /save payment/i }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ target: 'u-member', body: { taxPaidAdvance: 30000 } });
  });

  it('Mark paid refuses a blank or zero amount', async () => {
    atDecFirst();
    const user = userEvent.setup();
    mount('/tax');
    await user.click(await screen.findByRole('button', { name: "Mark Asha's 15 Dec instalment paid" }));
    const dialog = await screen.findByRole('dialog', { name: /record advance tax paid/i });
    await user.clear(within(dialog).getByLabelText(/amount paid/i));
    expect(within(dialog).getByRole('button', { name: /save payment/i })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Mark paid shows an error toast and keeps the dialog when the save fails', async () => {
    atDecFirst();
    const user = userEvent.setup();
    mount('/tax', [
      http.post(url('/tax/profile'), () => HttpResponse.json({ message: 'Database unavailable' }, { status: 500 })),
    ]);
    await user.click(await screen.findByRole('button', { name: "Mark Asha's 15 Dec instalment paid" }));
    const dialog = await screen.findByRole('dialog', { name: /record advance tax paid/i });
    await user.click(within(dialog).getByRole('button', { name: /save payment/i }));
    expect(await screen.findByText('Advance tax payment not saved')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: /record advance tax paid/i })).toBeInTheDocument();
  });

  it('plans from the expected total tax once it is entered, and saves it to the profile', async () => {
    atDecFirst();
    const user = userEvent.setup();
    const calls: any[] = [];
    mount('/tax', [
      http.get(url('/tax/profile'), () => HttpResponse.json({ data: { ...TAX_PROFILE, estimatedTaxLiability: '250000' } })),
      http.post(url('/tax/profile'), async ({ request }) => {
        calls.push(await request.json());
        return HttpResponse.json({ data: TAX_PROFILE });
      }),
    ]);
    const card = (await screen.findByRole('heading', { name: "Asha's advance tax" })).closest('section')!;
    expect(within(card).getByText(/planned from the ₹2,50,000 expected total tax/i)).toBeInTheDocument();
    const input = within(card).getByLabelText(/expected total tax this year/i);
    await waitFor(() => expect(input).toHaveValue(250000));
    await user.clear(input);
    await user.type(input, '120000');
    await user.click(within(card).getByRole('button', { name: /save expected tax/i }));
    await waitFor(() => expect(calls).toEqual([{ estimatedTaxLiability: 120000 }]));
    // Blank clears it, and the plan goes back to salary.
    await user.clear(input);
    await user.click(within(card).getByRole('button', { name: /save expected tax/i }));
    await waitFor(() => expect(calls[1]).toEqual({ estimatedTaxLiability: null }));
  });

  it('never says advance tax is not needed when capital gains or rent are not in the plan', async () => {
    atDecFirst();
    mount('/tax', [
      // ₹5,000 on salary alone: under the ₹10,000 line, but gains are on record too.
      http.get(url('/tax/summary'), () => HttpResponse.json({ data: { ...TAX_SUMMARY, oldRegime: { ...REGIME, tax: 5000 }, newRegime: { ...REGIME, tax: 5000 } } })),
      http.get(url('/tax/itr2-summary'), () => HttpResponse.json({ data: ITR2_WITH_GAINS })),
    ]);
    const card = (await screen.findByRole('heading', { name: "Asha's advance tax" })).closest('section')!;
    expect(await within(card).findByText(/covers salary only/i)).toBeInTheDocument();
    expect(within(card).getByText(/has capital gains this year|have capital gains this year/i)).toBeInTheDocument();
    expect(within(card).queryByText(/not needed|no advance tax is due/i)).toBeNull();
    expect(within(card).getAllByText('Enter the expected tax to plan this')).toHaveLength(4);
  });

  it('plans advance tax for someone with no salary but other income', async () => {
    atDecFirst();
    mount('/tax', [
      http.get(url('/tax/summary'), () => HttpResponse.json({ data: { ...TAX_SUMMARY, grossSalary: 0 } })),
      http.get(url('/tax/itr2-summary'), ({ request }) =>
        HttpResponse.json({ data: new URL(request.url).searchParams.get('targetUserId') === 'u-member' ? ITR2_WITH_GAINS : ITR2 })),
    ]);
    const card = (await screen.findByRole('heading', { name: "Ravi's advance tax" })).closest('section')!;
    expect(screen.getByText(/No salary on record for FY/)).toBeInTheDocument();
    expect(within(card).getByText(/Ravi has capital gains this year/)).toBeInTheDocument();
  });

  it('counts only what the app tracks in the filing pack', async () => {
    mount('/tax');
    const pack = (await screen.findByRole('heading', { name: /Filing pack for your CA/ })).closest('section')!;
    // Salary is on record but no TDS, interest is missing; no sales means capital gains
    // doesn't apply, and Form 16 / AIS live outside the app.
    await waitFor(() => expect(within(pack).getByText('0 of 2 ready')).toBeInTheDocument());
    expect(within(pack).getByText(': not applicable')).toBeInTheDocument();
    expect(within(pack).getAllByText(': tracked outside the app')).toHaveLength(2);
    expect(within(pack).getAllByText(': not ready')).toHaveLength(2);
  });

  it('edits a profile in a dialog, for the right person', async () => {
    const user = userEvent.setup();
    const calls: (string | null)[] = [];
    mount('/tax', [
      http.post(url('/tax/profile'), ({ request }) => {
        calls.push(new URL(request.url).searchParams.get('targetUserId'));
        return HttpResponse.json({ data: TAX_PROFILE });
      }),
    ]);
    await user.click(await screen.findByRole('button', { name: "Edit Ravi's tax profile" }));
    const dialog = await screen.findByRole('dialog', { name: /Ravi's income & tax profile/ });
    await waitFor(() => expect(within(dialog).getByLabelText(/gross salary/i)).toHaveValue(MONEY));
    await user.click(within(dialog).getByRole('button', { name: /calculate & save/i }));
    await waitFor(() => expect(calls).toEqual(['u-member']));
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('TaxCentre — ITR-2 summary', () => {
  it('tells an ADMIN with nobody chosen that it shows their own data, until a member is picked', async () => {
    const user = userEvent.setup();
    const seen: (string | null)[] = [];
    renderPage(<TaxCentrePage />, {
      route: '/tax?tab=itr2',
      memberSwitch: true,
      handlers: [
        http.get(url('/tax/itr2-summary'), ({ request }) => {
          seen.push(new URL(request.url).searchParams.get('targetUserId'));
          return HttpResponse.json({ data: ITR2 });
        }),
        ...taxHandlers(),
      ],
    });
    expect(await screen.findByText(/Showing your data only \(a tax return is per person\)\./)).toBeInTheDocument();

    // The header's own select drives the same app-wide switch.
    await user.selectOptions(screen.getByLabelText('Whose tax to show'), 'u-member');
    expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Ravi/);
    await waitFor(() => expect(screen.queryByText(/Showing your data only/)).toBeNull());
    await waitFor(() => expect(seen).toContain('u-member'));
  });

  it('a MEMBER gets no own-data note (their view is always their own)', async () => {
    renderPage(<TaxCentrePage />, { route: '/tax?tab=itr2', user: MEMBER_USER, handlers: taxHandlers() });
    await screen.findByRole('heading', { name: 'Schedule CG · capital gains' });
    expect(screen.queryByText(/Showing your data only/)).toBeNull();
  });

  it('opens the schedule editor from a card', async () => {
    const user = userEvent.setup();
    mount('/tax?tab=cg');
    await user.click(await screen.findByRole('button', { name: 'Edit Schedule CG' }));
    expect(await screen.findByRole('dialog', { name: 'Schedule CG · capital gains' })).toBeInTheDocument();
  });
});

describe('TaxCentre — Deductions', () => {
  it('lists each section with its room left, and what counts on the elected regime', async () => {
    renderPage(<TaxCentrePage />, {
      route: '/tax?tab=deductions',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/tax/summary'), () => HttpResponse.json({ data: { ...TAX_SUMMARY, electedRegime: 'NEW' } })),
        ...taxHandlers(),
      ],
    });
    const table = await screen.findByRole('table', { name: /^Deductions for FY .*, by person$/ });
    expect(within(table).getByRole('columnheader', { name: /Ravi/ })).toHaveTextContent('New regime');
    const row80c = within(table).getByRole('rowheader', { name: /^80C ·/ }).closest('tr')!;
    expect(row80c).toHaveTextContent('₹1,50,000');
    expect(row80c).toHaveTextContent('₹1,00,000');
    // On the new regime 80C doesn't count.
    expect(row80c).toHaveTextContent('No · new regime');
    expect(within(table).getByRole('rowheader', { name: 'Counting this year' })).toBeInTheDocument();
  });
});

describe('TaxCentre — Insights', () => {
  it('turns the data into cards, each with an action', async () => {
    const user = userEvent.setup();
    // Taxable ₹12 lakh on the old regime: a 31.2% top rate, so unused room is worth something.
    const summary = { ...TAX_SUMMARY, oldRegime: { ...REGIME, taxableIncome: 1200000 } };
    renderPage(<><TaxCentrePage /><SearchParamsProbe /></>, {
      route: '/tax?tab=insights',
      user: MEMBER_USER,
      handlers: [http.get(url('/tax/summary'), () => HttpResponse.json({ data: summary })), ...taxHandlers()],
    });
    // OLD is elected and cheaper by ₹5,000: praise, not a nudge to switch.
    expect(await screen.findByText(/Saves ₹5,000/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: "You're on the better regime" })).toBeInTheDocument();
    const roomCard = screen.getByRole('heading', { name: 'Room left in your deductions' }).closest('li')!;
    await user.click(within(roomCard).getByRole('button'));
    expect(screen.getByTestId('search-params')).toHaveTextContent('tab=deductions');
  });
});

describe('TaxCentre — Insights data', () => {
  it('counts gold bonds held on the Gold page, and a parents’ policy opens their 80D room', async () => {
    const holding = { id: 'g1', type: 'SGB', quantityGrams: 10, purchasePricePerGram: 6000, currentPricePerGram: 7000, purchaseDate: '2024-01-01' };
    renderPage(<><TaxCentrePage /><SearchParamsProbe /></>, {
      route: '/tax?tab=insights',
      user: MEMBER_USER,
      handlers: [
        http.get(url('/investments/gold'), () => HttpResponse.json({ data: { holdings: [
          holding,
          { ...holding, id: 'g2', soldAt: '2026-05-01' },
          { ...holding, id: 'g3', type: 'PHYSICAL' },
        ], summary: {} } })),
        http.get(url('/insurance/80d-summary'), () => HttpResponse.json({ data: {
          ...TRACKER_80D,
          policies: [{ id: 'p1', isForParents: true, annualPremium: 30000, premiumAmount: 30000, premiumFrequency: 'ANNUAL', is80dEligible: true }],
        } })),
        http.get(url('/tax/summary'), () => HttpResponse.json({ data: { ...TAX_SUMMARY, oldRegime: { ...REGIME, taxableIncome: 1200000 } } })),
        ...taxHandlers(),
      ],
    });
    // Only the unsold SGB counts: 10 g × ₹6,000 = ₹60,000, so about ₹1,500 a year.
    const gold = (await screen.findByText('Taxable about ₹1,500')).closest('li')!;
    expect(within(gold).getByRole('button', { name: 'Open Gold' })).toBeInTheDocument();
    // 80D is ₹25,000 of ₹50,000 with a parents' policy on record.
    expect(await screen.findByText(/80D ₹25,000/)).toBeInTheDocument();
  });
});

describe('TaxCentre — Tax calendar', () => {
  it('downloads the deadlines still ahead as an .ics file', async () => {
    atDecFirst();
    const user = userEvent.setup();
    mount('/tax?tab=calendar');
    // One flat list, each date with its weekday.
    const list = await screen.findByRole('list', { name: /Tax deadlines for FY/ });
    expect(within(list).getAllByRole('listitem').length).toBeGreaterThan(4);
    expect(screen.getByRole('heading', { name: 'Tax calendar' })).toBeInTheDocument();
    expect(screen.getByText(/and filing for AY 2027–28/)).toBeInTheDocument();
    const add = await screen.findByRole('button', { name: /add to my calendar/i });
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    expect(saveBlob).toHaveBeenCalledTimes(1);
    const [blob, filename] = vi.mocked(saveBlob).mock.calls[0];
    expect(filename).toBe('tax-calendar-2026-27.ics');
    expect(blob.type).toMatch(/^text\/calendar/);
    // Per-person rows are keyed on the year and the person's id, never a date or a name.
    const ics = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob as Blob);
    });
    expect(ics).toContain('UID:2026-27-advance-Q3-u-admin@family-finance');
    expect(ics).not.toMatch(/UID:\d{8}-/);
  });
});

describe('TaxCentre — HRA calculator', () => {
  it('starts from the profile and shows the lowest limb as the exemption', async () => {
    const user = userEvent.setup();
    mount('/tax?tab=hra', [
      http.get(url('/tax/profile'), () => HttpResponse.json({
        // Basic is taken as half of gross: ₹6,00,000.
        data: { ...TAX_PROFILE, grossSalary: 1200000, hraReceived: 240000, rentPaidMonthly: 20000, cityType: 'NON_METRO' },
      })),
    ]);
    // Limbs: received 2,40,000; rent 2,40,000 − 60,000 = 1,80,000; 40% of basic 2,40,000.
    await waitFor(() => expect(screen.getByText('Lowest (exempt)').closest('li')).toHaveTextContent('₹1,80,000'));
    expect(screen.getByRole('button', { name: /Non-metro/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/landlord's PAN/)).toBeInTheDocument();
    // Monthly boxes: half of ₹12 lakh gross, a twelfth of it.
    expect(screen.getByLabelText('Basic salary plus DA, a month')).toHaveValue('50,000');
    await user.clear(screen.getByLabelText('Rent paid, a month'));
    await user.type(screen.getByLabelText('Rent paid, a month'), '30000');
    // Rent 3,60,000 − 60,000 = 3,00,000 now beats HRA received (2,40,000) and 40% of basic.
    await waitFor(() => expect(screen.getByText('Lowest (exempt)').closest('li')).toHaveTextContent('₹2,40,000'));

    await user.click(screen.getByRole('button', { name: /Back to Tax Centre/ }));
    expect(await screen.findByTestId('search-params')).toHaveTextContent(/^$/);
  });
});

// ─── Profile form ─────────────────────────────────────────────────────────────

/**
 * Regression suite for a real, reachable bug: a profile whose `cityType` is `null`
 * (legitimate — the DB column is nullable with no default, and the <select> that sets
 * it only renders under the OLD regime, so a first save under NEW regime omits it)
 * permanently locked the ENTIRE form from saving, with zero visible feedback. Fixed by
 * hydrating via a null-coalescing mapper plus a form-level error banner. The form moved
 * into TaxProfileForm (opened in a dialog) with the reskin; these drive it directly.
 */
const FY = '2026-27';
const mountForm = (extra: ReturnType<typeof taxHandlers> = []) =>
  renderPage(<TaxProfileForm fy={FY} />, { handlers: [...extra, ...taxHandlers()] });

const capturePost = (calls: any[], data: object = TAX_PROFILE) =>
  http.post(url('/tax/profile'), async ({ request }) => {
    calls.push(await request.json());
    return HttpResponse.json({ data });
  });

describe('TaxProfileForm — profile editing', () => {
  it('round-trips a real cityType value in the save payload (the positive path)', async () => {
    const user = userEvent.setup();
    const calls: any[] = [];
    mountForm([capturePost(calls)]);
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(MONEY));

    await user.selectOptions(screen.getByLabelText(/city type/i), 'NON_METRO');
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].cityType).toBe('NON_METRO');
  });

  it('saves a profile whose cityType is null from the server (the core lockout bug)', async () => {
    const user = userEvent.setup();
    const calls: any[] = [];
    mountForm([
      http.get(url('/tax/profile'), () => HttpResponse.json({ data: { ...TAX_PROFILE, cityType: null } })),
      capturePost(calls, { ...TAX_PROFILE, cityType: null }),
    ]);
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(MONEY));

    await user.clear(screen.getByLabelText(/gross salary/i));
    await user.type(screen.getByLabelText(/gross salary/i), '600000');
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).not.toHaveProperty('cityType');
    expect(calls[0]).toMatchObject({ grossSalary: 600000 });
  });

  it('still rejects a corrupted enum value from the server, and shows the error banner', async () => {
    const user = userEvent.setup();
    const calls: any[] = [];
    mountForm([
      http.get(url('/tax/profile'), () => HttpResponse.json({ data: { ...TAX_PROFILE, cityType: 'PLUTO' } })),
      capturePost(calls),
    ]);
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(MONEY));

    await user.click(screen.getByRole('button', { name: /calculate & save/i }));

    await screen.findByText(/fix the following before saving/i);
    expect(calls).toHaveLength(0);
  });

  it('blocks save when HRA is claimed under OLD regime with no city type selected', async () => {
    const user = userEvent.setup();
    const calls: any[] = [];
    mountForm([
      http.get(url('/tax/profile'), () => HttpResponse.json({ data: null })),
      capturePost(calls),
    ]);
    await screen.findByLabelText(/hra received/i);

    await user.type(screen.getByLabelText(/hra received/i), '20000');
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/required to compute the hra exemption/i).length).toBeGreaterThan(0);
    });
    expect(calls).toHaveLength(0);
  });

  it('rejects a negative gross salary — the reachable case for the error banner', async () => {
    const user = userEvent.setup();
    const calls: any[] = [];
    mountForm([capturePost(calls)]);
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(MONEY));

    await user.clear(screen.getByLabelText(/gross salary/i));
    await user.type(screen.getByLabelText(/gross salary/i), '-5');
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));

    await screen.findByText(/fix the following before saving/i);
    expect(calls).toHaveLength(0);
  });

  it('first save under NEW regime omits cityType, and the resulting profile stays editable', async () => {
    const user = userEvent.setup();
    const calls: any[] = [];
    const saved = { id: 'prof-new', regime: 'NEW', cityType: null };
    const first = mountForm([
      http.get(url('/tax/profile'), () => HttpResponse.json({ data: null })),
      capturePost(calls, saved),
    ]);
    await screen.findByLabelText(/tax regime/i);

    await user.selectOptions(screen.getByLabelText(/tax regime/i), 'NEW');
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).not.toHaveProperty('cityType');
    first.unmount();

    const calls2: any[] = [];
    mountForm([
      http.get(url('/tax/profile'), () => HttpResponse.json({ data: saved })),
      capturePost(calls2, saved),
    ]);
    await waitFor(() => expect(screen.getByLabelText(/tax regime/i)).toHaveValue('NEW'));
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));
    await waitFor(() => expect(calls2).toHaveLength(1));
  });

  it('blanking a previously-set gross salary sends explicit null, not 0', async () => {
    const user = userEvent.setup();
    const calls: any[] = [];
    mountForm([capturePost(calls)]);
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(MONEY));

    await user.clear(screen.getByLabelText(/gross salary/i));
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].grossSalary).toBeNull();
  });

  it('re-blanking a previously-set city type (no HRA claimed) sends explicit null', async () => {
    const user = userEvent.setup();
    const calls: any[] = [];
    mountForm([capturePost(calls)]);
    await waitFor(() => expect(screen.getByLabelText(/city type/i)).toHaveValue('METRO'));

    await user.selectOptions(screen.getByLabelText(/city type/i), '');
    await user.click(screen.getByRole('button', { name: /calculate & save/i }));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].cityType).toBeNull();
  });

  it('does not leak an unsaved edit onto a different member after switching the selector', async () => {
    // Regression: `resetOptions:{keepDirtyValues:true}` preserved dirty state by FIELD
    // NAME, so an unsaved edit for one person was shown and POSTed for another — but only
    // with both profiles already cached, hence the production-like gcTime/staleTime.
    function Harness() {
      const { viewUserId } = useMemberSelector();
      return <><MemberSwitch /><TaxProfileForm fy={FY} target={viewUserId} /></>;
    }
    const user = userEvent.setup();
    const calls: any[] = [];
    const SELF = { ...TAX_PROFILE, grossSalary: 111111 };
    const OTHER = { ...TAX_PROFILE, id: 'prof-other', grossSalary: 222222 };
    renderPage(<Harness />, {
      memberSwitch: true,
      gcTime: 10 * 60 * 1000,
      staleTime: 5 * 60 * 1000,
      handlers: [
        http.get(url('/tax/profile'), ({ request }) => {
          const target = new URL(request.url).searchParams.get('targetUserId');
          return HttpResponse.json({ data: target === 'u-member' ? OTHER : SELF });
        }),
        http.post(url('/tax/profile'), async ({ request }) => {
          const target = new URL(request.url).searchParams.get('targetUserId');
          calls.push({ target, body: await request.json() });
          return HttpResponse.json({ data: SELF });
        }),
        ...taxHandlers(),
      ],
    });
    await screen.findByRole('button', { name: 'Whose money to show' });

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(222222));
    await pickMember(user, 'Everyone');
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(111111));

    const salaryInput = screen.getByLabelText(/gross salary/i) as HTMLInputElement;
    await user.clear(salaryInput);
    await user.type(salaryInput, '999999');

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByLabelText(/gross salary/i)).toHaveValue(222222));

    await user.click(screen.getByRole('button', { name: /calculate & save/i }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].target).toBe('u-member');
    expect(calls[0].body.grossSalary).toBe(222222);
  });
});

// ─── Tab loop ─────────────────────────────────────────────────────────────────

/** All 7 tabs, each with a marker that only appears once that tab's body has mounted. */
const TABS: Array<{ label: string; marker: RegExp }> = [
  { label: 'Overview', marker: /Tracked deductions/i },
  { label: 'Deductions', marker: /80D tracker · premiums and check-ups/i },
  { label: 'Tax calendar', marker: /Add to my calendar/i },
  { label: 'ITR-2 summary', marker: /Schedule FA · foreign assets/i },
  { label: 'HRA calculator', marker: /Exempt HRA a year/i },
  { label: 'Insights', marker: /Estimates based on recorded data/i },
  { label: 'FY history', marker: /Tax for each year/i },
];

describe('TaxCentre — every tab mounts', () => {
  it('has exactly the seven tabs: the mock’s five, then the app’s own two', async () => {
    mount();
    const tablist = await screen.findByRole('tablist', { name: 'Tax Centre sections' });
    expect(within(tablist).getAllByRole('tab').map((t) => t.textContent)).toEqual(TABS.map((t) => t.label));
  });

  it.each(TABS)('$label tab renders its body and is kept in the URL', async ({ label, marker }) => {
    const user = userEvent.setup();
    mount('/tax?tab=insights');
    await screen.findByText(/Estimates based on recorded data/i);

    await user.click(screen.getByRole('tab', { name: label }));

    await waitFor(() => expect(screen.getAllByText(marker).length).toBeGreaterThan(0));
    expect(screen.getByRole('tab', { name: label })).toHaveAttribute('aria-selected', 'true');
    if (label === 'Overview') expect(screen.getByTestId('search-params')).toHaveTextContent(/^$/);
    else expect(screen.getByTestId('search-params').textContent).toMatch(/^tab=/);
  });
});
