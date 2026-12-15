/**
 * Unit tests for moneyFlowService.ts: Home's daily-spend strip and money-flow card.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mock = {
    transaction: { aggregate: vi.fn(), findMany: vi.fn() },
    budget: { findMany: vi.fn() },
    loanPrepayment: { aggregate: vi.fn() },
    taxProfile: { aggregate: vi.fn() },
  };
  return { default: mock, prisma: mock };
});

import prisma from '../config/prisma';
import { getDailySpend, getFlowBreakdown } from '../services/moneyFlowService';
import { getFYRange } from '../utils/financialYear';

const db = prisma as any;

beforeEach(() => {
  vi.clearAllMocks();
  db.transaction.findMany.mockResolvedValue([]);
  db.transaction.aggregate.mockResolvedValue({ _sum: { amount: null } });
  db.budget.findMany.mockResolvedValue([]);
  db.loanPrepayment.aggregate.mockResolvedValue({ _sum: { amount: null } });
  db.taxProfile.aggregate.mockResolvedValue({ _sum: { taxPaidAdvance: null } });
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
      return Promise.resolve({ _sum: { amount } });
    });
    // ₹10,000 of prepayments, ₹4,000 of it recorded before payments were paired.
    db.loanPrepayment.aggregate.mockImplementation((args: any) =>
      Promise.resolve({ _sum: { amount: args.where.transactionId === null ? 4000 : 10000 } }));
    db.taxProfile.aggregate.mockResolvedValue({ _sum: { taxPaidAdvance: '45000' } });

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
    });
    const { start, end } = getFYRange('2026-27');
    for (const [args] of db.transaction.aggregate.mock.calls) {
      expect(args.where).toMatchObject({ userId: 'm1', deletedAt: null, type: 'EXPENSE', date: { gte: start, lte: end } });
    }
    // Loan-linked, premium and SIP sums leave transfer legs out; the transfer sum is only them.
    const wheres = db.transaction.aggregate.mock.calls.map(([a]: any[]) => a.where);
    expect(wheres.filter((w: any) => w.transferPairId === null)).toHaveLength(3);
    expect(wheres.find((w: any) => w.loanId)).toMatchObject({ loanId: { not: null }, prepaymentPayment: null });
    expect(db.loanPrepayment.aggregate.mock.calls[0][0].where).toEqual({ date: { gte: start, lte: end }, loan: { userId: 'm1' } });
    expect(db.loanPrepayment.aggregate.mock.calls[1][0].where).toEqual({ date: { gte: start, lte: end }, loan: { userId: 'm1' }, transactionId: null });
    expect(db.taxProfile.aggregate.mock.calls[0][0].where).toEqual({ userId: 'm1', fyYear: '2026-27' });
  });

  it('for one month uses the IST month range and reports no advance tax', async () => {
    const out = await getFlowBreakdown('admin', 'ADMIN', '2026-27', '2026-12');
    expect(out.month).toBe('2026-12');
    expect(out.advanceTax).toBeNull();
    expect(db.taxProfile.aggregate).not.toHaveBeenCalled();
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
