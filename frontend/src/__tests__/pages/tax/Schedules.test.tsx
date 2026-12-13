/**
 * The Schedule OS / HP / FA editors. They used to be Tax Centre tabs of their own; the
 * reskin opens them in a dialog from the ITR-2 summary's cards, so that is how these
 * tests reach them. Each one renders an existing row, then edits, deletes and adds,
 * asserting the request each action sends. Signed in as a member: their own return.
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, type RequestHandler } from 'msw';
import TaxCentrePage from '@/pages/tax/TaxCentre';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';
import { MEMBER_USER } from '../../support/fixtures';

failOnConsoleError();

const FY = '2026-27';
const REGIME = { tax: 40000, taxableIncome: 900000, taxAfterPaid: 0, refund: 0 };
const SUMMARY = {
  grossSalary: 1000000, electedRegime: 'OLD', recommendedRegime: 'OLD', savings: 0, taxPaid: 40000,
  oldRegime: REGIME, newRegime: REGIME,
  deductions: { standardDeduction: 50000, hraExempt: 0, s80C: 0, s80D: 0, s80E: 0, s80G: 0, section24B: 0, nps80Ccd1b: 0, other: 0 },
};
const CG_SUMMARY = {
  totalTaxableGain: 0, entries: [],
  stcg: { equity15Pct: 0, other: 0, total: 0 },
  ltcg: { equity10Pct: 0, withIndexation: 0, debtMFSlab: 0, foreign20Pct: 0, total: 0 },
};
const OS_SUMMARY = {
  breakdown: { fdInterest: 50000, rdInterest: 0, savingsInterest: 0, dividend: 0, gift: 0, other: 0 },
  foreignDividend: 0, totalForeignWithholdingTax: 0, grossTotal: 50000, deduction80TTA: 0, taxableTotal: 50000, totalTdsDeducted: 5000,
};
const HP_PROPERTY = {
  id: 'hp-1', propertyName: 'Flat in Pune', usage: 'LET_OUT', grossAnnualValue: 240000, municipalTaxes: 10000,
  netAnnualValue: 230000, standardDeduction30Pct: 69000, interestOnLoan: 0, incomeFromHP: 161000,
};
const HP_SUMMARY = { properties: [HP_PROPERTY], totalHPIncome: 161000, hpLossSetOff: 0, taxableHPIncome: 161000 };
const ITR2 = {
  fy: FY, regime: 'OLD',
  scheduleCG: { ...CG_SUMMARY, entryCount: 0 },
  scheduleOS: OS_SUMMARY,
  scheduleHP: HP_SUMMARY,
};

const OS_ROW = {
  id: 'os-1', userId: 'u-member', fyYear: FY, sourceType: 'FD_INTEREST', description: 'Bank FD',
  amount: 50000, tdsDeducted: 5000, notes: null, createdAt: '2026-05-01', updatedAt: '2026-05-01',
};
const HP_ROW = {
  id: 'hp-1', userId: 'u-member', fyYear: FY, propertyName: 'Flat in Pune', usage: 'LET_OUT',
  grossAnnualRent: 240000, municipalTaxesPaid: 10000, homeLoanInterest: null, isPreConstruction: false,
  notes: null, createdAt: '2026-05-01', updatedAt: '2026-05-01',
};
const FA_ROW = {
  id: 'fa-1', userId: 'u-member', fyYear: FY, category: 'EQUITY_AND_MF', country: 'US', assetDescription: 'Brokerage',
  acquisitionCostINR: 300000, peakValueINR: 500000, closingValueINR: 450000, incomeAccruedINR: 6000,
  notes: null, createdAt: '2026-05-01', updatedAt: '2026-05-01',
};
const FA_SUMMARY = { count: 1, totalClosingValueINR: 450000, totalIncomeAccruedINR: 6000, byCategory: { EQUITY_AND_MF: { count: 1, closingValueINR: 450000 } } };

type Call = { method: string; path: string; body?: unknown };

/** The ITR-2 tab's reads, plus create/update/delete for one schedule that record what they're sent. */
function handlers(resource: string, calls: Call[]): RequestHandler[] {
  const record = async ({ request }: { request: Request }) => {
    const path = new URL(request.url).pathname.replace(/^.*\/tax\//, '');
    calls.push({ method: request.method, path, body: request.method === 'DELETE' ? undefined : await request.json() });
    return HttpResponse.json({ data: { id: 'saved' } });
  };
  return [
    http.post(url(`/tax/${resource}`), record),
    http.put(url(`/tax/${resource}/:id`), record),
    http.delete(url(`/tax/${resource}/:id`), record),
    http.get(url('/tax/summary'), () => HttpResponse.json({ data: SUMMARY })),
    http.get(url('/tax/profile'), () => HttpResponse.json({ data: { taxPaidTds: '40000.00' } })),
    http.get(url('/tax/itr2-summary'), () => HttpResponse.json({ data: ITR2 })),
    http.get(url('/tax/capital-gains/summary'), () => HttpResponse.json({ data: CG_SUMMARY })),
    http.get(url('/tax/capital-gains'), () => HttpResponse.json({ data: [] })),
    http.get(url('/tax/other-income/summary'), () => HttpResponse.json({ data: OS_SUMMARY })),
    http.get(url('/tax/other-income'), () => HttpResponse.json({ data: [OS_ROW] })),
    http.get(url('/tax/house-property/summary'), () => HttpResponse.json({ data: HP_SUMMARY })),
    http.get(url('/tax/house-property'), () => HttpResponse.json({ data: [HP_ROW] })),
    http.get(url('/tax/foreign-assets/summary'), () => HttpResponse.json({ data: FA_SUMMARY })),
    http.get(url('/tax/foreign-assets'), () => HttpResponse.json({ data: [FA_ROW] })),
  ];
}

/** Open one schedule's editor from its ITR-2 card. */
async function open(resource: string, card: string, dialogName: string) {
  const user = userEvent.setup();
  const calls: Call[] = [];
  const view = renderPage(<TaxCentrePage />, { route: '/tax?tab=itr2', user: MEMBER_USER, handlers: handlers(resource, calls) });
  await user.click(await screen.findByRole('button', { name: `Edit ${card}` }));
  const dialog = await screen.findByRole('dialog', { name: dialogName });
  return { user, calls, dialog, view };
}

/** Form fields have no label association, so reach them by their registered name. */
const field = (dialog: HTMLElement, name: string) => {
  const el = dialog.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`);
  if (!el) throw new Error(`No field named ${name}`);
  return el;
};


describe('Schedule OS editor', () => {
  it('lists, adds, edits and deletes other-source income', async () => {
    const { user, calls, dialog } = await open('other-income', 'Schedule OS', 'Schedule OS · other sources');
    expect(await within(dialog).findByText('Bank FD')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: '+ Add Entry' }));
    // Empty submit: the schema refuses it and nothing is sent.
    await user.click(within(dialog).getByRole('button', { name: 'Add Entry' }));
    expect(await within(dialog).findAllByText(/Required|Must be positive/)).not.toHaveLength(0);
    expect(calls).toHaveLength(0);

    await user.selectOptions(field(dialog, 'sourceType'), 'DIVIDEND');
    await user.type(field(dialog, 'description'), 'Index fund dividend');
    await user.type(field(dialog, 'amount'), '1200');
    await user.type(field(dialog, 'tdsDeducted'), '120');
    await user.click(within(dialog).getByRole('button', { name: 'Add Entry' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      method: 'POST', path: 'other-income',
      body: { fyYear: FY, sourceType: 'DIVIDEND', description: 'Index fund dividend', amount: 1200, tdsDeducted: 120 },
    });

    await user.click(within(dialog).getByRole('button', { name: 'Edit' }));
    expect(field(dialog, 'description')).toHaveValue('Bank FD');
    await user.clear(field(dialog, 'amount'));
    await user.type(field(dialog, 'amount'), '52000');
    await user.click(within(dialog).getByRole('button', { name: 'Update' }));
    // A saved edit closes the form, so a following Add can't resubmit the edited row.
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull());
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ method: 'PUT', path: 'other-income/os-1', body: { amount: 52000, description: 'Bank FD', tdsDeducted: 5000 } });

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]).toEqual({ method: 'DELETE', path: 'other-income/os-1' });
  });
});

describe('Schedule HP editor', () => {
  it('lists, adds, edits and deletes a property', async () => {
    const { user, calls, dialog } = await open('house-property', 'Schedule HP', 'Schedule HP · house property');
    expect(await within(dialog).findByText('Flat in Pune')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: '+ Add Property' }));
    await user.type(field(dialog, 'propertyName'), 'Home in Nashik');
    await user.selectOptions(field(dialog, 'usage'), 'SELF_OCCUPIED');
    await user.type(field(dialog, 'homeLoanInterest'), '150000');
    await user.click(within(dialog).getByRole('button', { name: 'Add Property' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      method: 'POST', path: 'house-property',
      body: { fyYear: FY, propertyName: 'Home in Nashik', usage: 'SELF_OCCUPIED', homeLoanInterest: 150000 },
    });

    await user.click(within(dialog).getByRole('button', { name: 'Edit' }));
    expect(field(dialog, 'propertyName')).toHaveValue('Flat in Pune');
    await user.clear(field(dialog, 'grossAnnualRent'));
    await user.type(field(dialog, 'grossAnnualRent'), '260000');
    await user.click(within(dialog).getByRole('button', { name: 'Update' }));
    // A saved edit closes the form, so a following Add can't resubmit the edited row.
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull());
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ method: 'PUT', path: 'house-property/hp-1', body: { grossAnnualRent: 260000, usage: 'LET_OUT' } });

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]).toEqual({ method: 'DELETE', path: 'house-property/hp-1' });
  });
});

describe('Schedule FA editor', () => {
  it('lists, adds, edits and deletes a foreign asset', async () => {
    const { user, calls, dialog } = await open('foreign-assets', 'Schedule FA', 'Schedule FA · foreign assets');
    expect(await within(dialog).findByText('Brokerage')).toBeInTheDocument();
    expect(within(dialog).getByText('Total Income Accrued')).toBeInTheDocument();

    // Cancel closes the form without sending anything.
    await user.click(within(dialog).getByRole('button', { name: '+ Add Asset' }));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).queryByRole('button', { name: 'Add Asset' })).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: '+ Add Asset' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add Asset' }));
    expect(await within(dialog).findAllByText('Required')).not.toHaveLength(0);
    expect(calls).toHaveLength(0);

    await user.selectOptions(field(dialog, 'category'), 'BANK_ACCOUNT');
    await user.type(field(dialog, 'country'), 'United Kingdom');
    await user.type(field(dialog, 'assetDescription'), 'Savings account');
    await user.type(field(dialog, 'acquisitionCostINR'), '100000');
    await user.type(field(dialog, 'peakValueINR'), '120000');
    await user.type(field(dialog, 'closingValueINR'), '110000');
    await user.click(within(dialog).getByRole('button', { name: 'Add Asset' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      method: 'POST', path: 'foreign-assets',
      body: { fyYear: FY, category: 'BANK_ACCOUNT', country: 'United Kingdom', assetDescription: 'Savings account', closingValueINR: 110000 },
    });

    await user.click(within(dialog).getByRole('button', { name: 'Edit' }));
    expect(field(dialog, 'country')).toHaveValue('US');
    await user.clear(field(dialog, 'closingValueINR'));
    await user.type(field(dialog, 'closingValueINR'), '470000');
    await user.click(within(dialog).getByRole('button', { name: 'Update' }));
    // A saved edit closes the form, so a following Add can't resubmit the edited row.
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull());
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ method: 'PUT', path: 'foreign-assets/fa-1', body: { closingValueINR: 470000, category: 'EQUITY_AND_MF', incomeAccruedINR: 6000 } });

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]).toEqual({ method: 'DELETE', path: 'foreign-assets/fa-1' });
  });
});

describe('Schedule CG editor', () => {
  const CG_ROW = {
    id: 'cg-1', userId: 'u-member', fyYear: FY, assetName: 'Infosys', assetType: 'EQUITY_LISTED',
    purchaseDate: '2024-04-10T00:00:00.000Z', saleDate: '2026-06-15T00:00:00.000Z',
    purchasePrice: 100000, salePrice: 180000, indexedCost: null, isSection112AEligible: true,
    isPreApril2023Purchase: false, foreignTaxPaid: null, exchangeRateAtSale: null, notes: null,
  };
  const CG_WITH_ENTRIES = {
    ...CG_SUMMARY,
    totalTaxableGain: -5000,
    ltcg: { ...CG_SUMMARY.ltcg, debtMFSlab: 12000, foreign20Pct: 30000 },
    entries: [
      { id: 'cg-1', assetName: 'Infosys', assetType: 'EQUITY_LISTED', gain: 80000, taxRate: '12.5% LTCG' },
      // A summary row whose raw entry isn't in the list (e.g. still loading): no Edit/Delete.
      { id: 'cg-2', assetName: 'Old bond', assetType: 'BONDS', gain: -5000, taxRate: 'Slab' },
    ],
  };

  it('lists, adds, edits and deletes a capital gain, showing the fields each asset type needs', async () => {
    const user = userEvent.setup();
    const calls: Call[] = [];
    renderPage(<TaxCentrePage />, {
      route: '/tax?tab=itr2', user: MEMBER_USER,
      handlers: [
        http.get(url('/tax/capital-gains/summary'), () => HttpResponse.json({ data: CG_WITH_ENTRIES })),
        http.get(url('/tax/capital-gains'), () => HttpResponse.json({ data: [CG_ROW] })),
        ...handlers('capital-gains', calls),
      ],
    });
    await user.click(await screen.findByRole('button', { name: 'Edit Schedule CG' }));
    const dialog = await screen.findByRole('dialog', { name: 'Schedule CG · capital gains' });

    // Summary cards, including the conditional ones and a net loss.
    expect(await within(dialog).findByText('Debt MF (Slab)')).toBeInTheDocument();
    expect(within(dialog).getByText('Foreign Equity LTCG (20%)')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/\(loss\)/)).not.toHaveLength(0);
    expect(within(dialog).getByText('Infosys')).toBeInTheDocument();
    expect(within(dialog).getByText('Old bond')).toBeInTheDocument();
    expect(within(dialog).getAllByRole('button', { name: 'Edit' })).toHaveLength(1);

    // Empty submit: refused, nothing sent.
    await user.click(within(dialog).getByRole('button', { name: '+ Add Entry' }));
    await user.click(within(dialog).getByRole('button', { name: 'Add Entry' }));
    expect(await within(dialog).findAllByText(/Required|Must be positive/)).not.toHaveLength(0);
    expect(calls).toHaveLength(0);

    // Each asset type shows only its own extra fields.
    await user.selectOptions(field(dialog, 'assetType'), 'DEBT_MUTUAL_FUND');
    expect(field(dialog, 'isPreApril2023Purchase')).toBeInTheDocument();
    await user.selectOptions(field(dialog, 'assetType'), 'PROPERTY');
    expect(field(dialog, 'indexedCost')).toBeInTheDocument();
    expect(dialog.querySelector('[name="foreignTaxPaid"]')).toBeNull();
    await user.selectOptions(field(dialog, 'assetType'), 'FOREIGN_EQUITY');
    expect(dialog.querySelector('[name="indexedCost"]')).toBeNull();

    await user.type(field(dialog, 'assetName'), 'Apple RSU');
    await user.type(field(dialog, 'purchaseDate'), '2023-01-05');
    await user.type(field(dialog, 'saleDate'), '2026-05-20');
    await user.type(field(dialog, 'purchasePrice'), '50000');
    await user.type(field(dialog, 'salePrice'), '90000');
    await user.type(field(dialog, 'foreignTaxPaid'), '2500');
    await user.click(within(dialog).getByRole('button', { name: 'Add Entry' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      method: 'POST', path: 'capital-gains',
      body: { fyYear: FY, assetName: 'Apple RSU', assetType: 'FOREIGN_EQUITY', purchasePrice: 50000, salePrice: 90000, foreignTaxPaid: 2500 },
    });
    // Blank optional numbers are left out, not sent as ''.
    expect(calls[0].body).not.toHaveProperty('exchangeRateAtSale');

    // Edit fills the form from the stored row; Update sends a PUT.
    await user.click(within(dialog).getByRole('button', { name: 'Edit' }));
    expect(field(dialog, 'assetName')).toHaveValue('Infosys');
    expect(field(dialog, 'saleDate')).toHaveValue('2026-06-15');
    expect(field(dialog, 'isSection112AEligible')).toBeChecked();
    await user.clear(field(dialog, 'salePrice'));
    await user.type(field(dialog, 'salePrice'), '190000');
    await user.click(within(dialog).getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toMatchObject({ method: 'PUT', path: 'capital-gains/cg-1', body: { assetName: 'Infosys', salePrice: 190000 } });

    // Cancel closes an open form without sending anything.
    await user.click(within(dialog).getByRole('button', { name: '+ Add Entry' }));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).queryByRole('button', { name: 'Add Entry' })).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[2]).toEqual({ method: 'DELETE', path: 'capital-gains/cg-1' });
  });
});
