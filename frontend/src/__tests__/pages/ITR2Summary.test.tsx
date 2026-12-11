/**
 * ITR-2 summary tab: four totals, then a card per schedule. Rendered through the Tax
 * Centre at ?tab=itr2 as a member (their own return, no member select).
 */
import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, type RequestHandler } from 'msw';
import TaxCentrePage from '@/pages/tax/TaxCentre';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER } from '../support/fixtures';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';

failOnConsoleError();

const ELECTED = { tax: 120000, taxableIncome: 1150000, taxAfterPaid: 0, refund: 8000 };
const SUMMARY = {
  grossSalary: 1200000,
  electedRegime: 'NEW',
  recommendedRegime: 'NEW',
  savings: 0,
  taxPaid: 128000,
  oldRegime: { ...ELECTED, tax: 150000 },
  newRegime: { ...ELECTED, taxableIncome: 1125000 },
  deductions: { standardDeduction: 50000, hraExempt: 0, s80C: 0, s80D: 0, s80E: 0, s80G: 0, section24B: 0, nps80Ccd1b: 0, other: 0 },
};
const CG_SUMMARY = {
  totalTaxableGain: 30000,
  stcg: { equity15Pct: 20000, other: 0, total: 20000 },
  ltcg: { equity10Pct: 135000, debtMFSlab: 0, foreign20Pct: 0, withIndexation: 0, total: 135000 },
  entries: [
    { id: 'cg-1', assetName: 'Index fund', assetType: 'EQUITY_MF', holdingDays: 900, isLongTerm: true, gain: 135000, taxRate: '12.5%', taxBucket: 'LTCG' },
    { id: 'cg-2', assetName: 'Bank shares', assetType: 'EQUITY', holdingDays: 100, isLongTerm: false, gain: 20000, taxRate: '20%', taxBucket: 'STCG' },
  ],
};
const ITR2 = {
  regime: 'NEW',
  scheduleCG: { ...CG_SUMMARY, entryCount: 2 },
  scheduleOS: { grossTotal: 42000, taxableTotal: 42000, deduction80TTA: 0, foreignDividend: 0, totalTdsDeducted: 3000, totalForeignWithholdingTax: 0, breakdown: {} },
  scheduleHP: { taxableHPIncome: 0, totalHPIncome: 0, hpLossSetOff: 0, properties: [] },
};

const handlers = (extra: RequestHandler[] = []) => [
  ...extra,
  http.get(url('/tax/summary'), () => HttpResponse.json({ data: SUMMARY })),
  http.get(url('/tax/profile'), () => HttpResponse.json({ data: { taxPaidTds: '100000.00', taxPaidAdvance: '28000.00' } })),
  http.get(url('/tax/itr2-summary'), () => HttpResponse.json({ data: ITR2 })),
  http.get(url('/tax/capital-gains'), () => HttpResponse.json({
    data: [{ id: 'cg-1', salePrice: 600000 }, { id: 'cg-2', salePrice: 120000 }],
  })),
  http.get(url('/tax/capital-gains/summary'), () => HttpResponse.json({ data: CG_SUMMARY })),
  http.get(url('/tax/other-income'), () => HttpResponse.json({
    data: [
      { id: 'os-1', sourceType: 'FD_INTEREST', description: 'Bank FD', amount: 30000, tdsDeducted: 3000 },
      { id: 'os-2', sourceType: 'DIVIDEND', description: '', amount: 12000 },
    ],
  })),
  http.get(url('/tax/foreign-assets'), () => HttpResponse.json({ data: [] })),
];

const mount = (extra?: RequestHandler[]) =>
  renderPage(<TaxCentrePage />, { route: '/tax?tab=itr2', user: MEMBER_USER, handlers: handlers(extra) });

describe('ITR2Summary', () => {
  it('will not print a page of dots for the CA while amounts are hidden, and says why', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    mount();
    const print = await screen.findByRole('button', { name: /print for ca/i });
    expect(print).toBeDisabled();
    expect(print).toHaveAccessibleDescription('Amounts are hidden. Show them to print.');
    expect(screen.getByText('Amounts are hidden. Show them to print.')).toBeInTheDocument();
  });

  it('prints for the CA while amounts show', async () => {
    mount();
    expect(await screen.findByRole('button', { name: /print for ca/i })).toBeEnabled();
    expect(screen.queryByText('Amounts are hidden. Show them to print.')).not.toBeInTheDocument();
  });

  it('sums the year into four tiles, the tax labelled as tax on salary', async () => {
    mount();
    // Salary 12,00,000 + OS 42,000 + gains 30,000.
    expect(await screen.findByText('₹12,72,000')).toBeInTheDocument();
    expect(screen.getByText('Tax on salary')).toBeInTheDocument();
    expect(screen.getByText('TDS ₹1,00,000 + advance ₹28,000')).toBeInTheDocument();
    expect(screen.getByText('Refund due')).toBeInTheDocument();
  });

  it('lists each sale with a total, and each other-source income with a total', async () => {
    mount();
    const cg = await screen.findByRole('table', { name: 'Ravi’s capital gains' });
    const total = within(cg).getByRole('rowheader', { name: 'Total' }).closest('tr')!;
    expect(total).toHaveTextContent('₹7,20,000');
    expect(total).toHaveTextContent('₹1,55,000');
    expect(within(cg).getByRole('rowheader', { name: 'Index fund' }).closest('tr')).toHaveTextContent('Long term');

    const os = screen.getByRole('table', { name: 'Ravi’s income from other sources' });
    expect(within(os).getByRole('rowheader', { name: 'FD interest · Bank FD' })).toBeInTheDocument();
    expect(within(os).getByRole('rowheader', { name: 'Total' }).closest('tr')).toHaveTextContent('₹42,000');
  });

  it('marks Schedule FA as a must-file once a foreign asset is recorded', async () => {
    mount([
      http.get(url('/tax/foreign-assets'), () => HttpResponse.json({
        data: [{ id: 'fa-1', category: 'EQUITY_AND_MF', country: 'US', assetDescription: 'Brokerage', peakValueINR: 500000, closingValueINR: 450000, acquisitionCostINR: 300000 }],
      })),
    ]);
    expect(await screen.findByText('Must file')).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: 'Brokerage · US' })).toBeInTheDocument();
  });

  it('opens the salary editor (the tax profile form) in a dialog', async () => {
    const user = userEvent.setup();
    mount([http.get(url('/loans'), () => HttpResponse.json({ data: [] })), http.get(url('/tax/80c-tracker'), () => HttpResponse.json({ data: null }))]);
    await user.click(await screen.findByRole('button', { name: 'Edit salary' }));
    const dialog = await screen.findByRole('dialog', { name: 'Salary and tax paid' });
    expect(within(dialog).getByLabelText(/gross salary/i)).toBeInTheDocument();
  });
});
