/**
 * Unit tests for moneyFlowService.ts: Home's daily-spend strip and money-flow card.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mock = {
    transaction: { aggregate: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    budget: { findMany: vi.fn() },
    loanPrepayment: { aggregate: vi.fn(), groupBy: vi.fn() },
    loan: { findMany: vi.fn() },
    sIP: { findMany: vi.fn() },
    insurancePolicy: { findMany: vi.fn() },
    subscription: { findMany: vi.fn() },
    investment: { findMany: vi.fn() },
    fixedDeposit: { findMany: vi.fn() },
    recurringDeposit: { findMany: vi.fn() },
    goldHolding: { findMany: vi.fn() },
    realEstate: { findMany: vi.fn() },
    taxProfile: { aggregate: vi.fn(), findMany: vi.fn() },
  };
  return { default: mock, prisma: mock };
});

import prisma from '../config/prisma';
import { getDailySpend, getFlowBreakdown, getLinkedPayments } from '../services/moneyFlowService';
import { getFYRange } from '../utils/financialYear';

const db = prisma as any;

beforeEach(() => {
  vi.clearAllMocks();
  db.transaction.findMany.mockResolvedValue([]);
  db.transaction.aggregate.mockResolvedValue({ _sum: { amount: null }, _count: { _all: 0 } });
  db.budget.findMany.mockResolvedValue([]);
  db.loanPrepayment.aggregate.mockResolvedValue({ _sum: { amount: null } });
  db.taxProfile.aggregate.mockResolvedValue({ _sum: { taxPaidAdvance: null } });
  db.taxProfile.findMany.mockResolvedValue([]);
  db.transaction.groupBy.mockResolvedValue([]);
});

// The first findMany is expenses, the second refunds (refundReporting's order).
function rows(expenses: unknown[], refunds: unknown[] = []) {
  db.transaction.findMany.mockResolvedValueOnce(expenses).mockResolvedValueOnce(refunds);
}

describe('getDailySpend', () => {
  it('sums every member and category per IST day over the month', async () => {
    rows([
      { amount: 200, userId: 'u1', categoryId: 'food', date: new Date('2026-11-30T19:00:00Z') }, // 1 Dec IST
      { amount: 100, userId: 'u2', categoryId: 'fuel', date: new Date('2026-12-01T06:00:00Z') },
      { amount: '0.1', userId: 'u2', categoryId: 'fuel', date: new Date('2026-12-02T06:00:00Z') },
      { amount: '0.2', userId: 'u2', categoryId: 'fuel', date: new Date('2026-12-02T07:00:00Z') },
    ]);
    const out = await getDailySpend('admin', 'ADMIN', '2026-12', false);
    expect(out.month).toBe('2026-12');
    expect(out.days).toHaveLength(31);
    expect(out.days[0]).toBe(300);
    expect(out.days[1]).toBe(0.3);
    expect(out.total).toBe(300.3);
    // Family-wide for an admin with no target; the month is half-open in IST.
    const where = db.transaction.findMany.mock.calls[0][0].where;
    expect(where).not.toHaveProperty('userId');
    expect(where.date).toEqual({ gte: new Date('2026-11-30T18:30:00Z'), lt: new Date('2026-12-31T18:30:00Z') });
    expect(db.budget.findMany).not.toHaveBeenCalled();
  });

  it('scopes a member to their own rows, whatever target they pass', async () => {
    await getDailySpend('m1', 'MEMBER', '2026-12', false, 'someone-else');
    expect(db.transaction.findMany.mock.calls[0][0].where.userId).toBe('m1');
  });

  it('scopes an admin to the chosen member', async () => {
    await getDailySpend('admin', 'ADMIN', '2026-12', true, 'u2');
    expect(db.transaction.findMany.mock.calls[0][0].where.userId).toBe('u2');
    expect(db.budget.findMany).toHaveBeenCalledWith({
      where: { userId: 'u2', period: 'MONTHLY' },
      select: { userId: true, categoryId: true },
    });
  });

  it('with budgeted, keeps only member+category pairs that have a monthly budget', async () => {
    rows(
      [
        { amount: 500, userId: 'u1', categoryId: 'food', date: new Date('2026-12-03T06:00:00Z') },
        // Same category, but another member: u2 has no food budget.
        { amount: 70, userId: 'u2', categoryId: 'food', date: new Date('2026-12-03T06:00:00Z') },
        { amount: 900, userId: 'u1', categoryId: null, date: new Date('2026-12-03T06:00:00Z') },
      ],
      [{ amount: 40, userId: 'u1', date: new Date('2026-12-04T06:00:00Z'), refundFor: { userId: 'u1', categoryId: 'food' } }],
    );
    db.budget.findMany.mockResolvedValue([{ userId: 'u1', categoryId: 'food' }]);
    const out = await getDailySpend('admin', 'ADMIN', '2026-12', true);
    expect(out.days[2]).toBe(500);
    expect(out.days[3]).toBe(-40);
    expect(out.total).toBe(460);
  });

  it('rejects a month that is not YYYY-MM', async () => {
    await expect(getDailySpend('m1', 'MEMBER', '2026-13', false)).rejects.toThrow('Invalid month');
  });
});

describe('getFlowBreakdown', () => {
  const sumFor = (key: string, value: number | null) => (args: any) =>
    Promise.resolve({ _sum: { amount: args.where[key] ? value : null } });

  it('splits committed outflows over the FY, EMIs apart from prepayments, with advance tax', async () => {
    db.transaction.aggregate.mockImplementation((args: any) => {
      const w = args.where;
      let amount = 0;
      if (w.loanId) amount = 30000;
      else if (w.insurancePolicyId) amount = 12000.5;
      else if (w.transferPairId?.not === null) amount = 8000;
      else if (w.sipId) amount = 5000;
      else if (w.OR && w.type === 'EXPENSE') amount = 7000;
      else if (w.OR && w.type === 'INCOME') amount = 9500;
      return Promise.resolve({ _sum: { amount } });
    });
    // ₹10,000 of prepayments, ₹4,000 of it recorded before payments were paired.
    db.loanPrepayment.aggregate.mockImplementation((args: any) =>
      Promise.resolve({ _sum: { amount: args.where.transactionId === null ? 4000 : 10000 } }));
    db.taxProfile.findMany.mockResolvedValue([{ userId: 'm1', taxPaidAdvance: '45000' }]);
    db.transaction.groupBy.mockResolvedValue([{ userId: 'm1', _sum: { amount: '20000' } }]);

    const out = await getFlowBreakdown('m1', 'MEMBER', '2026-27', undefined);

    expect(out).toEqual({
      fy: '2026-27',
      month: null,
      // Loan-linked rows that are not a paired prepayment's payment, less the unpaired ones.
      emi: 26000,
      prepayments: 10000,
      premiums: 12000.5,
      advanceTax: 45000,
      transfersOut: 8000,
      sipInvested: 5000,
      assetInvested: 7000,
      assetReturned: 9500,
    });
    const { start, end } = getFYRange('2026-27');
    for (const [args] of db.transaction.aggregate.mock.calls) {
      expect(args.where).toMatchObject({ userId: 'm1', deletedAt: null, date: { gte: start, lte: end } });
    }
    // Loan-linked, premium, SIP and holding (EXPENSE + INCOME) sums leave transfer legs out.
    const wheres = db.transaction.aggregate.mock.calls.map(([a]: any[]) => a.where);
    expect(wheres.filter((w: any) => w.transferPairId === null)).toHaveLength(5);
    // Invested in a holding: any one of the five holding links.
    expect(wheres.find((w: any) => w.OR)?.OR).toEqual([
      { investmentId: { not: null } }, { fixedDepositId: { not: null } }, { recurringDepositId: { not: null } },
      { goldHoldingId: { not: null } }, { realEstateId: { not: null } },
    ]);
    expect(wheres.find((w: any) => w.loanId)).toMatchObject({ loanId: { not: null }, prepaymentPayment: null });
    expect(db.loanPrepayment.aggregate.mock.calls[0][0].where).toEqual({ date: { gte: start, lte: end }, loan: { userId: 'm1' } });
    expect(db.loanPrepayment.aggregate.mock.calls[1][0].where).toEqual({ date: { gte: start, lte: end }, loan: { userId: 'm1' }, transactionId: null });
    expect(db.taxProfile.findMany.mock.calls[0][0].where).toEqual({ userId: 'm1', fyYear: '2026-27' });
  });

  it('for one month uses the IST month range and reports no advance tax', async () => {
    const out = await getFlowBreakdown('admin', 'ADMIN', '2026-27', '2026-12');
    expect(out.month).toBe('2026-12');
    expect(out.advanceTax).toBeNull();
    expect(db.taxProfile.findMany).not.toHaveBeenCalled();
    const where = db.transaction.aggregate.mock.calls[0][0].where;
    expect(where.date).toEqual({ gte: new Date('2026-11-30T18:30:00Z'), lt: new Date('2026-12-31T18:30:00Z') });
    // Family-wide: no user filter on transactions or prepayments.
    expect(where).not.toHaveProperty('userId');
    expect(db.loanPrepayment.aggregate.mock.calls[0][0].where).not.toHaveProperty('loan');
  });

  it('never reports negative EMIs when unpaired prepayments outweigh loan-linked expenses', async () => {
    db.transaction.aggregate.mockImplementation(sumFor('loanId', 1000));
    db.loanPrepayment.aggregate.mockResolvedValue({ _sum: { amount: 5000 } });
    const out = await getFlowBreakdown('admin', 'ADMIN', '2026-27', undefined, 'u2');
    expect(out.emi).toBe(0);
    expect(out.prepayments).toBe(5000);
    expect(out.advanceTax).toBe(0);
    expect(db.transaction.aggregate.mock.calls[0][0].where.userId).toBe('u2');
  });
});

describe('getLinkedPayments', () => {
  const NO_RET = { returned: null, lifetimePaid: null, lifetimeReturned: null, lifetimeNet: null };
  const g = (key: string, id: string, amount: number | null, count = 1, type: 'EXPENSE' | 'INCOME' = 'EXPENSE') =>
    ({ [key]: id, type, _sum: { amount }, _count: { _all: count } });
  /** groupBy answered by which link it groups on (and period vs undated lifetime query for holdings). */
  function setup(rows: {
    loans?: any[]; paired?: any[]; unpaired?: any[]; sips?: any[]; policies?: any[]; advanceTax?: any[]; subs?: any[];
    holdings?: Record<string, any[]>; lifetimeHoldings?: Record<string, any[]>;
  }) {
    db.transaction.groupBy.mockImplementation((args: any) => {
      const [by] = args.by;
      if (by === 'loanId') return Promise.resolve(args.where.prepaymentPayment ? rows.paired ?? [] : rows.loans ?? []);
      if (by === 'sipId') return Promise.resolve(rows.sips ?? []);
      if (by === 'insurancePolicyId') return Promise.resolve(rows.policies ?? []);
      if (by === 'advanceTaxFy') return Promise.resolve(rows.advanceTax ?? []);
      if (by === 'subscriptionId') return Promise.resolve(rows.subs ?? []);
      // Holding lifetime query has no `date` filter
      if (!args.where.date) return Promise.resolve(rows.lifetimeHoldings?.[by] ?? rows.holdings?.[by] ?? []);
      return Promise.resolve(rows.holdings?.[by] ?? []);
    });
    db.investment.findMany.mockResolvedValue([{ id: 'inv-1', name: 'PPF account', type: 'PPF' }, { id: 'inv-2', name: 'Odd', type: 'NEW_TYPE' }]);
    db.fixedDeposit.findMany.mockResolvedValue([{ id: 'fd-1', bankName: 'HDFC Bank', principalAmount: '500000' }]);
    db.recurringDeposit.findMany.mockResolvedValue([{ id: 'rd-1', bankName: 'SBI', monthlyInstallment: '5000' }]);
    db.goldHolding.findMany.mockResolvedValue([
      { id: 'gold-1', type: 'PHYSICAL', description: 'Wedding necklace' }, { id: 'gold-2', type: 'DIGITAL', description: null },
    ]);
    db.realEstate.findMany.mockResolvedValue([
      { id: 're-1', propertyName: 'Pune flat', location: 'Baner' }, { id: 're-2', propertyName: 'Plot', location: '' },
    ]);
    db.loanPrepayment.groupBy.mockResolvedValue(rows.unpaired ?? []);
    db.loan.findMany.mockResolvedValue([
      { id: 'loan-1', lenderName: 'HDFC Bank', loanType: 'HOME' },
      { id: 'loan-2', lenderName: 'SBI', loanType: 'CAR' },
    ]);
    db.sIP.findMany.mockResolvedValue([{ id: 'sip-1', fundName: 'Parag Parikh Flexi Cap' }, { id: 'sip-2', fundName: 'Nifty 50' }]);
    db.insurancePolicy.findMany.mockResolvedValue([{ id: 'pol-1', policyName: 'Term plan', providerName: 'LIC' }]);
    db.subscription.findMany.mockResolvedValue([{ id: 'sub-1', name: 'Netflix' }]);
  }

  it('lists each linked item with its count and total, loans first, largest first within a kind', async () => {
    setup({
      loans: [g('loanId', 'loan-2', 30000, 3), g('loanId', 'loan-1', 160000, 3)],
      paired: [g('loanId', 'loan-1', 100000)],
      sips: [g('sipId', 'sip-2', 5000, 1), g('sipId', 'sip-1', 60000, 12)],
      policies: [g('insurancePolicyId', 'pol-1', 25000.004)],
      subs: [g('subscriptionId', 'sub-1', 7788, 12)],
    });

    const out = await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined);

    expect(out.fy).toBe('2026-27');
    expect(out.month).toBeNull();
    expect(out.items).toEqual([
      { kind: 'LOAN', id: 'loan-1', name: 'HDFC Bank', detail: 'HOME', count: 3, total: 160000, prepaid: 100000, ...NO_RET },
      { kind: 'LOAN', id: 'loan-2', name: 'SBI', detail: 'CAR', count: 3, total: 30000, prepaid: 0, ...NO_RET },
      { kind: 'SIP', id: 'sip-1', name: 'Parag Parikh Flexi Cap', detail: null, count: 12, total: 60000, prepaid: null, ...NO_RET },
      { kind: 'SIP', id: 'sip-2', name: 'Nifty 50', detail: null, count: 1, total: 5000, prepaid: null, ...NO_RET },
      { kind: 'INSURANCE', id: 'pol-1', name: 'Term plan', detail: 'LIC', count: 1, total: 25000, prepaid: null, ...NO_RET },
      { kind: 'SUBSCRIPTION', id: 'sub-1', name: 'Netflix', detail: null, count: 12, total: 7788, prepaid: null, ...NO_RET },
    ]);
  });

  it('scopes and dates every query like getFlowBreakdown: a member\'s own expenses, no transfers', async () => {
    setup({});
    await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined, 'someone-else');
    const { start, end } = getFYRange('2026-27');
    const date = { gte: start, lte: end };
    expect(db.transaction.groupBy.mock.calls[0][0].where).toEqual({
      userId: 'm1', deletedAt: null, type: 'EXPENSE', date, transferPairId: null, loanId: { not: null },
    });
    expect(db.transaction.groupBy.mock.calls[1][0].where).toMatchObject({ loanId: { not: null }, prepaymentPayment: { isNot: null } });
    expect(db.loanPrepayment.groupBy.mock.calls[0][0].where).toEqual({ date, transactionId: null, loan: { userId: 'm1' } });
  });

  it('for an admin\'s family view and a month, reads every member\'s rows in that month', async () => {
    setup({});
    const out = await getLinkedPayments('admin', 'ADMIN', '2026-27', '2026-12');
    expect(out.month).toBe('2026-12');
    expect(db.transaction.groupBy.mock.calls[0][0].where).not.toHaveProperty('userId');
    expect(db.loanPrepayment.groupBy.mock.calls[0][0].where).not.toHaveProperty('loan');
    expect(db.transaction.groupBy.mock.calls[0][0].where.date).toHaveProperty('lt');
  });

  it('counts an unpaired prepayment as prepaid, listing its loan even with no payments of its own', async () => {
    setup({
      loans: [g('loanId', 'loan-1', 40000, 2)],
      unpaired: [{ loanId: 'loan-1', _sum: { amount: 10000 } }, { loanId: 'loan-2', _sum: { amount: 50000 } }],
    });
    const out = await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined);
    expect(out.items).toEqual([
      { kind: 'LOAN', id: 'loan-1', name: 'HDFC Bank', detail: 'HOME', count: 2, total: 40000, prepaid: 10000, ...NO_RET },
      { kind: 'LOAN', id: 'loan-2', name: 'SBI', detail: 'CAR', count: 0, total: 0, prepaid: 50000, ...NO_RET },
    ]);
  });

  it('reconciles with the flow tiles: max(Σ loans (total − prepaid), 0) = emi; Σ SIPs = sipInvested; Σ policies = premiums', async () => {
    // loan-1: 2 EMIs of 30000 + a paired 100000 prepayment; plus a 20000 prepayment never paired.
    setup({
      loans: [g('loanId', 'loan-1', 160000, 3)],
      paired: [g('loanId', 'loan-1', 100000)],
      unpaired: [{ loanId: 'loan-1', _sum: { amount: 20000 } }],
      sips: [g('sipId', 'sip-1', 60000, 12)],
      policies: [g('insurancePolicyId', 'pol-1', 25000)],
    });
    const linked = await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined);
    // The same data as getFlowBreakdown sees it: linked rows that are not a prepayment's payment = 60000.
    db.transaction.aggregate.mockImplementation((args: any) => {
      const w = args.where;
      if (w.loanId) return Promise.resolve({ _sum: { amount: 60000 } });
      if (w.insurancePolicyId) return Promise.resolve({ _sum: { amount: 25000 } });
      if (w.sipId) return Promise.resolve({ _sum: { amount: 60000 } });
      return Promise.resolve({ _sum: { amount: null } });
    });
    db.loanPrepayment.aggregate.mockImplementation((args: any) =>
      Promise.resolve({ _sum: { amount: args.where.transactionId === null ? 20000 : 120000 } }));
    const flow = await getFlowBreakdown('m1', 'MEMBER', '2026-27', undefined);

    const of = (kind: string) => linked.items.filter((i) => i.kind === kind);
    const loanNet = of('LOAN').reduce((s, i) => s + i.total - (i.prepaid ?? 0), 0);
    expect(Math.max(loanNet, 0)).toBe(flow.emi);
    expect(of('SIP').reduce((s, i) => s + i.total, 0)).toBe(flow.sipInvested);
    expect(of('INSURANCE').reduce((s, i) => s + i.total, 0)).toBe(flow.premiums);
  });

  it('names an item whose parent vanished mid-request rather than failing', async () => {
    setup({
      loans: [g('loanId', 'gone-loan', 100, 1)],
      sips: [g('sipId', 'gone-sip', null, 1)],
      policies: [g('insurancePolicyId', 'gone-pol', 1)],
      subs: [g('subscriptionId', 'gone-sub', 1)],
    });
    const out = await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined);
    expect(out.items.map((i) => [i.name, i.detail, i.total])).toEqual([
      ['Deleted loan', null, 100], ['Deleted SIP', null, 0], ['Deleted policy', null, 1], ['Deleted subscription', null, 1],
    ]);
  });

  it('lists payments into each holding by kind, named and ordered after SIPs, and Σ them = assetInvested', async () => {
    setup({
      sips: [g('sipId', 'sip-1', 1000, 1)],
      policies: [g('insurancePolicyId', 'pol-1', 2000)],
      holdings: {
        investmentId: [g('investmentId', 'inv-1', 150000, 1), g('investmentId', 'inv-2', 10, 1)],
        fixedDepositId: [g('fixedDepositId', 'fd-1', 500000, 1)],
        recurringDepositId: [g('recurringDepositId', 'rd-1', 60000, 12)],
        goldHoldingId: [g('goldHoldingId', 'gold-1', 90000, 1), g('goldHoldingId', 'gold-2', 5000, 2)],
        realEstateId: [g('realEstateId', 're-1', 2500000, 2), g('realEstateId', 're-2', 100, 1), g('realEstateId', 'gone', null, 1)],
      },
    });

    const out = await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined);

    expect(out.items.map((i) => [i.kind, i.name, i.detail, i.count, i.total, i.prepaid])).toEqual([
      ['SIP', 'Parag Parikh Flexi Cap', null, 1, 1000, null],
      ['INVESTMENT', 'PPF account', 'PPF', 1, 150000, null],
      ['INVESTMENT', 'Odd', 'NEW_TYPE', 1, 10, null],
      ['FIXED_DEPOSIT', 'HDFC Bank', '₹5,00,000.00 deposit', 1, 500000, null],
      ['RECURRING_DEPOSIT', 'SBI', '₹5,000.00 a month', 12, 60000, null],
      ['GOLD', 'Wedding necklace', 'Physical gold', 1, 90000, null],
      ['GOLD', 'Digital gold', null, 2, 5000, null],
      ['REAL_ESTATE', 'Pune flat', 'Baner', 2, 2500000, null],
      ['REAL_ESTATE', 'Plot', null, 1, 100, null],
      ['REAL_ESTATE', 'Deleted property', null, 1, 0, null],
      ['INSURANCE', 'Term plan', 'LIC', 1, 2000, null],
    ]);
    // Each holding kind is grouped on its own column + type, scoped by userId for both period and lifetime.
    const holdingCall = db.transaction.groupBy.mock.calls.find(([a]: any[]) => a.by[0] === 'fixedDepositId' && a.where.date)[0];
    expect(holdingCall.where).toMatchObject({ userId: 'm1', type: { in: ['EXPENSE', 'INCOME'] }, transferPairId: null, fixedDepositId: { not: null } });
    const lifetimeCall = db.transaction.groupBy.mock.calls.find(([a]: any[]) => a.by[0] === 'fixedDepositId' && !a.where.date)[0];
    expect(lifetimeCall.where).toMatchObject({ userId: 'm1', deletedAt: null, transferPairId: null, fixedDepositId: { in: ['fd-1'] } });
    expect(db.fixedDeposit.findMany.mock.calls[0][0].where).toEqual({ id: { in: ['fd-1'] } });

    db.transaction.aggregate.mockImplementation((args: any) =>
      Promise.resolve({ _sum: { amount: args.where.OR && args.where.type === 'EXPENSE' ? 3305110 : null } }));
    const flow = await getFlowBreakdown('m1', 'MEMBER', '2026-27', undefined);
    const holdingTotal = out.items.filter((i) => !['LOAN', 'SIP', 'INSURANCE', 'SUBSCRIPTION'].includes(i.kind))
      .reduce((s, i) => s + i.total, 0);
    expect(holdingTotal).toBe(flow.assetInvested);
  });

  it('tracks holding capital returned, INCOME-only holdings, and caller-scoped lifetime paid/returned/net', async () => {
    setup({
      sips: [g('sipId', 'sip-1', 5000, 1), g('sipId', 'sip-2', 5000, 1)],
      holdings: {
        fixedDepositId: [g('fixedDepositId', 'fd-1', 550000, 1, 'INCOME')],
        investmentId: [
          g('investmentId', 'inv-2', 20000, 1, 'INCOME'),
          g('investmentId', 'inv-1', 50000, 1, 'INCOME'),
        ],
      },
      lifetimeHoldings: {
        fixedDepositId: [
          g('fixedDepositId', 'fd-1', 500000, 1, 'EXPENSE'),
          g('fixedDepositId', 'fd-1', 550000, 1, 'INCOME'),
        ],
        // Empty lifetime for inv-2 covers fallback to period totals
        investmentId: [
          g('investmentId', 'inv-1', 30000, 1, 'EXPENSE'),
          g('investmentId', 'inv-1', null, 1, 'INCOME'),
        ],
      },
    });
    const out = await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined);
    expect(out.items).toEqual([
      { kind: 'SIP', id: 'sip-1', name: 'Parag Parikh Flexi Cap', detail: null, count: 1, total: 5000, prepaid: null, ...NO_RET },
      { kind: 'SIP', id: 'sip-2', name: 'Nifty 50', detail: null, count: 1, total: 5000, prepaid: null, ...NO_RET },
      {
        kind: 'INVESTMENT', id: 'inv-1', name: 'PPF account', detail: 'PPF',
        count: 1, total: 0, prepaid: null, returned: 50000,
        lifetimePaid: 30000, lifetimeReturned: 0, lifetimeNet: -30000,
      },
      {
        kind: 'INVESTMENT', id: 'inv-2', name: 'Odd', detail: 'NEW_TYPE',
        count: 1, total: 0, prepaid: null, returned: 20000,
        lifetimePaid: 0, lifetimeReturned: 20000, lifetimeNet: 20000,
      },
      {
        kind: 'FIXED_DEPOSIT', id: 'fd-1', name: 'HDFC Bank', detail: '₹5,00,000.00 deposit',
        count: 1, total: 0, prepaid: null, returned: 550000,
        lifetimePaid: 500000, lifetimeReturned: 550000, lifetimeNet: 50000,
      },
    ]);
  });

  it('skips the name lookup for a holding kind with no payments', async () => {
    setup({ holdings: { goldHoldingId: [g('goldHoldingId', 'gold-1', 1, 1)] } });
    await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined);
    expect(db.goldHolding.findMany).toHaveBeenCalledTimes(1);
    expect(db.fixedDeposit.findMany).not.toHaveBeenCalled();
    expect(db.realEstate.findMany).not.toHaveBeenCalled();
  });

  it('includes ADVANCE_TAX linked payments grouped by advanceTaxFy and merges categorized Advance Tax rows', async () => {
    setup({ advanceTax: [g('advanceTaxFy', '2026-27', 72000, 2)] });
    db.transaction.aggregate.mockResolvedValueOnce({ _sum: { amount: 24000 }, _count: { _all: 1 } });
    const out = await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined);
    expect(out.items).toEqual([
      { kind: 'ADVANCE_TAX', id: '2026-27', name: 'FY 2026-27', detail: null, count: 3, total: 96000, prepaid: null, ...NO_RET },
    ]);

    // Categorized Advance Tax rows alone (no explicit advanceTaxFy rows) also show up for the FY
    setup({});
    db.transaction.aggregate.mockResolvedValueOnce({ _sum: { amount: null }, _count: { _all: 1 } });
    const catOnly = await getLinkedPayments('m1', 'MEMBER', '2026-27', undefined);
    expect(catOnly.items).toEqual([
      { kind: 'ADVANCE_TAX', id: '2026-27', name: 'FY 2026-27', detail: null, count: 1, total: 0, prepaid: null, ...NO_RET },
    ]);
  });
});
