/**
 * Unit tests for refundReporting.ts
 *
 * Refunds are stored as INCOME transactions that point back at the original
 * expense via refundForTransactionId. Reporting must therefore subtract them
 * from the expense side rather than counting them as income — and it must
 * attribute the subtraction to the ORIGINAL expense's owner and category, not
 * to whoever recorded the refund.
 *
 * Uses default import `prisma` in the source — dual-export mock required.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mock = {
    transaction: {
      aggregate: vi.fn(),
      groupBy: vi.fn(),
      findMany: vi.fn(),
    },
  };
  return { default: mock, prisma: mock };
});

import prisma from '../config/prisma';
import {
  reportingTransactionWhere,
  reportingIncomeWhere,
  reportingExpenseWhere,
  reportingRefundWhere,
  getNetExpenseTotal,
  getNetExpenseByUserCategory,
  netExpenseByCategory,
  parseNetExpenseKey,
  SPENDING_LINK_NAMES,
  getNetExpenseByUserCategoryMonth,
  getNetExpenseByUserCategoryDay,
  fyMonthIndex,
  istDateKey,
  istDayIndex,
  roundPaise,
} from '../utils/refundReporting';

const txMock = (prisma as any).transaction;

const USER_FILTER = { userId: 'u1' };
const DATE_FILTER = { gte: new Date('2024-04-01'), lte: new Date('2025-03-31') };

beforeEach(() => {
  vi.clearAllMocks();
  txMock.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
  txMock.groupBy.mockResolvedValue([]);
  txMock.findMany.mockResolvedValue([]);
});

// ─── where-builders ───────────────────────────────────────────────────────────

describe('reportingTransactionWhere', () => {
  it('always excludes soft-deleted rows, transfer legs, and invested rows (SIP debits, payments into a holding)', () => {
    expect(reportingTransactionWhere()).toEqual({
      deletedAt: null,
      transferPairId: null,
      sipId: null,
      investmentId: null,
      fixedDepositId: null,
      recurringDepositId: null,
      goldHoldingId: null,
      realEstateId: null,
    });
  });

  it('merges the caller\'s user filter', () => {
    expect(reportingTransactionWhere(USER_FILTER)).toMatchObject({ userId: 'u1', deletedAt: null });
  });

  it('includes the date filter when one is supplied', () => {
    expect(reportingTransactionWhere(USER_FILTER, DATE_FILTER)).toMatchObject({ date: DATE_FILTER });
  });

  it('omits the date key entirely when no date is supplied', () => {
    expect(reportingTransactionWhere(USER_FILTER)).not.toHaveProperty('date');
  });
});

describe('reportingIncomeWhere', () => {
  it('selects INCOME rows that are NOT refunds', () => {
    expect(reportingIncomeWhere(USER_FILTER, DATE_FILTER)).toEqual({
      userId: 'u1',
      deletedAt: null,
      transferPairId: null,
      sipId: null,
      investmentId: null,
      fixedDepositId: null,
      recurringDepositId: null,
      goldHoldingId: null,
      realEstateId: null,
      date: DATE_FILTER,
      type: 'INCOME',
      refundForTransactionId: null,
    });
  });

  it('works with no arguments at all', () => {
    expect(reportingIncomeWhere()).toMatchObject({ type: 'INCOME', refundForTransactionId: null });
  });
});

describe('reportingExpenseWhere', () => {
  it('selects EXPENSE rows without any refund constraint', () => {
    const where = reportingExpenseWhere(USER_FILTER, DATE_FILTER);
    expect(where).toMatchObject({ type: 'EXPENSE', userId: 'u1', date: DATE_FILTER });
    expect(where).not.toHaveProperty('refundForTransactionId');
  });
});

describe('reportingRefundWhere', () => {
  it('selects only INCOME rows that DO point at an original transaction, and not one that was invested', () => {
    expect(reportingRefundWhere(USER_FILTER, DATE_FILTER)).toEqual({
      userId: 'u1',
      deletedAt: null,
      transferPairId: null,
      sipId: null,
      investmentId: null,
      fixedDepositId: null,
      recurringDepositId: null,
      goldHoldingId: null,
      realEstateId: null,
      date: DATE_FILTER,
      type: 'INCOME',
      refundForTransactionId: { not: null },
      AND: [{
        refundFor: {
          is: {
            sipId: null,
            investmentId: null,
            fixedDepositId: null,
            recurringDepositId: null,
            goldHoldingId: null,
            realEstateId: null,
          },
        },
      }],
    });
  });

  it('is the exact complement of reportingIncomeWhere on refundForTransactionId', () => {
    expect(reportingIncomeWhere(USER_FILTER).refundForTransactionId).toBeNull();
    expect(reportingRefundWhere(USER_FILTER).refundForTransactionId).toEqual({ not: null });
  });
});

// ─── getNetExpenseTotal ───────────────────────────────────────────────────────

describe('getNetExpenseTotal', () => {
  it('subtracts refunds from expenses', async () => {
    txMock.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 10_000 } }) // expenses
      .mockResolvedValueOnce({ _sum: { amount: 2_500 } }); // refunds
    expect(await getNetExpenseTotal(USER_FILTER, DATE_FILTER)).toBe(7_500);
  });

  it('treats a null expense sum as 0 (no matching rows)', async () => {
    txMock.aggregate
      .mockResolvedValueOnce({ _sum: { amount: null } })
      .mockResolvedValueOnce({ _sum: { amount: 400 } });
    expect(await getNetExpenseTotal(USER_FILTER, DATE_FILTER)).toBe(-400);
  });

  it('treats a null refund sum as 0', async () => {
    txMock.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 900 } })
      .mockResolvedValueOnce({ _sum: { amount: null } });
    expect(await getNetExpenseTotal(USER_FILTER, DATE_FILTER)).toBe(900);
  });

  it('converts Prisma Decimal-like values via Number()', async () => {
    // Prisma returns Decimal objects, not JS numbers — the helper must coerce.
    const decimal = (v: string) => ({ toString: () => v, valueOf: () => Number(v) });
    txMock.aggregate
      .mockResolvedValueOnce({ _sum: { amount: decimal('1250.50') } })
      .mockResolvedValueOnce({ _sum: { amount: decimal('250.25') } });
    expect(await getNetExpenseTotal(USER_FILTER, DATE_FILTER)).toBe(1000.25);
  });

  it('queries expenses and refunds with the matching where-clauses', async () => {
    await getNetExpenseTotal(USER_FILTER, DATE_FILTER);
    expect(txMock.aggregate).toHaveBeenCalledTimes(2);
    expect(txMock.aggregate.mock.calls[0][0].where).toMatchObject({ type: 'EXPENSE' });
    expect(txMock.aggregate.mock.calls[1][0].where).toMatchObject({
      type: 'INCOME',
      refundForTransactionId: { not: null },
    });
  });

  it('can go negative when refunds exceed expenses in the period', async () => {
    txMock.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 100 } })
      .mockResolvedValueOnce({ _sum: { amount: 750 } });
    expect(await getNetExpenseTotal(USER_FILTER, DATE_FILTER)).toBe(-650);
  });
});

// ─── getNetExpenseByUserCategory ──────────────────────────────────────────────

describe('getNetExpenseByUserCategory', () => {
  it('returns an empty map when there are no expenses and no refunds', async () => {
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.size).toBe(0);
  });

  it('keys expense totals by `userId:categoryId`', async () => {
    txMock.groupBy.mockResolvedValue([
      { userId: 'u1', categoryId: 'c1', _sum: { amount: 5_000 } },
      { userId: 'u2', categoryId: 'c2', _sum: { amount: 3_000 } },
    ]);
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.get('u1:c1')).toBe(5_000);
    expect(totals.get('u2:c2')).toBe(3_000);
  });

  it('uses an empty string for a null expense categoryId', async () => {
    txMock.groupBy.mockResolvedValue([{ userId: 'u1', categoryId: null, _sum: { amount: 700 } }]);
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.get('u1:')).toBe(700);
  });

  it('treats a null expense sum as 0', async () => {
    txMock.groupBy.mockResolvedValue([{ userId: 'u1', categoryId: 'c1', _sum: { amount: null } }]);
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.get('u1:c1')).toBe(0);
  });

  it('subtracts a refund from the ORIGINAL expense\'s user and category, not the refund row\'s own', async () => {
    txMock.groupBy.mockResolvedValue([{ userId: 'u1', categoryId: 'c1', _sum: { amount: 5_000 } }]);
    txMock.findMany.mockResolvedValue([
      // Recorded against u2, but refunds u1's c1 expense — must debit u1:c1.
      { amount: 1_200, userId: 'u2', refundFor: { userId: 'u1', categoryId: 'c1' } },
    ]);
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.get('u1:c1')).toBe(3_800);
    expect(totals.has('u2:c1')).toBe(false);
  });

  it('falls back to the refund row\'s own userId when refundFor is null (orphaned refund)', async () => {
    txMock.findMany.mockResolvedValue([{ amount: 300, userId: 'u9', refundFor: null }]);
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.get('u9:')).toBe(-300);
  });

  it('falls back to an empty category key when the original expense had no category', async () => {
    txMock.findMany.mockResolvedValue([
      { amount: 150, userId: 'u1', refundFor: { userId: 'u1', categoryId: null } },
    ]);
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.get('u1:')).toBe(-150);
  });

  it('creates a negative entry when a refund has no matching expense in the period', async () => {
    txMock.groupBy.mockResolvedValue([]);
    txMock.findMany.mockResolvedValue([
      { amount: 900, userId: 'u1', refundFor: { userId: 'u1', categoryId: 'c1' } },
    ]);
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.get('u1:c1')).toBe(-900);
  });

  it('accumulates multiple refunds against the same key', async () => {
    txMock.groupBy.mockResolvedValue([{ userId: 'u1', categoryId: 'c1', _sum: { amount: 10_000 } }]);
    txMock.findMany.mockResolvedValue([
      { amount: 1_000, userId: 'u1', refundFor: { userId: 'u1', categoryId: 'c1' } },
      { amount: 2_500, userId: 'u1', refundFor: { userId: 'u1', categoryId: 'c1' } },
    ]);
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.get('u1:c1')).toBe(6_500);
  });

  it('converts Prisma Decimal-like refund amounts via Number()', async () => {
    txMock.groupBy.mockResolvedValue([{ userId: 'u1', categoryId: 'c1', _sum: { amount: 1_000 } }]);
    txMock.findMany.mockResolvedValue([
      { amount: { valueOf: () => 249.75 }, userId: 'u1', refundFor: { userId: 'u1', categoryId: 'c1' } },
    ]);
    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(totals.get('u1:c1')).toBe(750.25);
  });

  it('applies a categoryId filter to both the expense and the refund query', async () => {
    await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER, ['c1', 'c2']);
    expect(txMock.groupBy.mock.calls[0][0].where).toMatchObject({ categoryId: { in: ['c1', 'c2'] } });
    expect(txMock.findMany.mock.calls[0][0].where).toMatchObject({
      refundFor: { is: { categoryId: { in: ['c1', 'c2'] } } },
    });
  });

  it('applies no category filter when categoryIds is undefined', async () => {
    await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(txMock.groupBy.mock.calls[0][0].where).not.toHaveProperty('categoryId');
    expect(txMock.findMany.mock.calls[0][0].where).not.toHaveProperty('refundFor');
  });

  it('applies no category filter when categoryIds is an empty array', async () => {
    await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER, []);
    expect(txMock.groupBy.mock.calls[0][0].where).not.toHaveProperty('categoryId');
    expect(txMock.findMany.mock.calls[0][0].where).not.toHaveProperty('refundFor');
  });

  it('groups expenses by userId and categoryId, and by the loan or policy an uncategorized row pays', async () => {
    await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);
    expect(txMock.groupBy.mock.calls[0][0].by).toEqual(['userId', 'categoryId', 'loanId', 'insurancePolicyId', 'advanceTaxFy']);
  });

  it('keys an uncategorized EMI or premium (and its refund) by its link; a categorized one keeps its category', async () => {
    txMock.groupBy.mockResolvedValueOnce([
      { userId: 'u1', categoryId: null, loanId: 'loan-1', insurancePolicyId: null, _sum: { amount: 30000 } },
      { userId: 'u1', categoryId: null, loanId: 'loan-2', insurancePolicyId: null, _sum: { amount: 10000 } },
      { userId: 'u1', categoryId: null, loanId: null, insurancePolicyId: 'pol-1', advanceTaxFy: null, _sum: { amount: 12000 } },
      { userId: 'u1', categoryId: null, loanId: null, insurancePolicyId: null, advanceTaxFy: '2026-27', _sum: { amount: 24000 } },
      { userId: 'u1', categoryId: null, loanId: null, insurancePolicyId: null, advanceTaxFy: null, _sum: { amount: 500 } },
      { userId: 'u1', categoryId: 'housing', loanId: 'loan-1', insurancePolicyId: null, advanceTaxFy: null, _sum: { amount: 900 } },
    ]);
    txMock.findMany.mockResolvedValueOnce([
      { amount: 1000, userId: 'u1', refundFor: { userId: 'u1', categoryId: null, loanId: 'loan-1', insurancePolicyId: null, advanceTaxFy: null } },
    ]);

    const totals = await getNetExpenseByUserCategory(USER_FILTER, DATE_FILTER);

    expect(Object.fromEntries(totals)).toEqual({
      'u1::LOAN': 39000,
      'u1::INSURANCE': 12000,
      'u1::ADVANCE_TAX': 24000,
      'u1:': 500,
      'u1:housing': 900,
    });
    expect(txMock.findMany.mock.calls[0][0].select.refundFor).toEqual({
      select: { userId: true, categoryId: true, loanId: true, insurancePolicyId: true, advanceTaxFy: true },
    });
  });
});

describe('parseNetExpenseKey / netExpenseByCategory', () => {
  it('reads a key back', () => {
    expect(parseNetExpenseKey('u1:food')).toEqual({ userId: 'u1', categoryId: 'food' });
    expect(parseNetExpenseKey('u1:')).toEqual({ userId: 'u1', categoryId: null });
    expect(parseNetExpenseKey('u1::LOAN')).toEqual({ userId: 'u1', categoryId: null, link: 'LOAN' });
  });

  it('sums members into one row per category and link heading, largest first', () => {
    const rows = netExpenseByCategory(new Map([
      ['u1:food', 100],
      ['u2:food', 50],
      ['u1:', 20],
      ['u1::LOAN', 300],
      ['u2::LOAN', 200],
      ['u2::INSURANCE', 70],
    ]));
    expect(rows).toEqual([
      { categoryId: null, link: 'LOAN', total: 500 },
      { categoryId: 'food', total: 150 },
      { categoryId: null, link: 'INSURANCE', total: 70 },
      { categoryId: null, total: 20 },
    ]);
    expect(SPENDING_LINK_NAMES).toEqual({ LOAN: 'Loan payments', INSURANCE: 'Insurance premiums', ADVANCE_TAX: 'Advance tax' });
  });
});

// ─── fyMonthIndex / getNetExpenseByUserCategoryMonth ───────────────────────────

describe('fyMonthIndex', () => {
  it('counts from April and reads the month in IST, not UTC', () => {
    expect(fyMonthIndex(new Date('2026-04-15T06:00:00Z'))).toBe(0);
    expect(fyMonthIndex(new Date('2027-03-10T06:00:00Z'))).toBe(11);
    // 31 Mar 19:00 UTC is already 1 April in India.
    expect(fyMonthIndex(new Date('2026-03-31T19:00:00Z'))).toBe(0);
    // 30 Nov 18:29 UTC is still November in India; a minute later it is December.
    expect(fyMonthIndex(new Date('2026-11-30T18:29:00Z'))).toBe(7);
    expect(fyMonthIndex(new Date('2026-11-30T18:30:00Z'))).toBe(8);
  });
});

describe('getNetExpenseByUserCategoryMonth', () => {
  it('buckets expenses by member, category and FY month, netting refunds against the original', async () => {
    txMock.findMany
      .mockResolvedValueOnce([
        { amount: '1000.10', userId: 'u1', categoryId: 'food', date: new Date('2026-04-02T06:00:00Z') },
        { amount: '500.20', userId: 'u1', categoryId: 'food', date: new Date('2026-04-20T06:00:00Z') },
        { amount: 300, userId: 'u2', categoryId: null, date: new Date('2026-12-05T06:00:00Z') },
      ])
      .mockResolvedValueOnce([
        // Recorded by u2 against u1's food expense: counts against u1/food, in May.
        { amount: 100, userId: 'u2', date: new Date('2026-05-03T06:00:00Z'), refundFor: { userId: 'u1', categoryId: 'food' } },
        // An orphaned refund falls back to its own owner and no category.
        { amount: 50, userId: 'u2', date: new Date('2026-12-06T06:00:00Z'), refundFor: null },
      ]);

    const rows = await getNetExpenseByUserCategoryMonth(USER_FILTER, DATE_FILTER);

    const food = rows.find((r) => r.userId === 'u1' && r.categoryId === 'food')!;
    expect(food.months[0]).toBe(1500.3);
    expect(food.months[1]).toBe(-100);
    expect(food.months.slice(2).every((v) => v === 0)).toBe(true);
    const none = rows.find((r) => r.userId === 'u2' && r.categoryId === null)!;
    expect(none.months[8]).toBe(250);
    expect(rows).toHaveLength(2);
  });

  it('files uncategorized loan EMIs and premiums (and their refunds) under their own heading', async () => {
    const d = new Date('2026-06-10T06:00:00Z');
    txMock.findMany
      .mockResolvedValueOnce([
        { amount: 30000, userId: 'u1', categoryId: null, loanId: 'loan-1', insurancePolicyId: null, date: d },
        { amount: 12000, userId: 'u1', categoryId: null, loanId: null, insurancePolicyId: 'pol-1', date: d },
        { amount: 500, userId: 'u1', categoryId: null, loanId: null, insurancePolicyId: null, date: d },
        // Categorized by the user: stays in that category.
        { amount: 900, userId: 'u1', categoryId: 'housing', loanId: 'loan-1', insurancePolicyId: null, date: d },
      ])
      .mockResolvedValueOnce([
        { amount: 2000, userId: 'u1', date: d, refundFor: { userId: 'u1', categoryId: null, loanId: null, insurancePolicyId: 'pol-1' } },
      ]);

    const rows = await getNetExpenseByUserCategoryMonth(USER_FILTER, DATE_FILTER);

    const month = (pred: (r: any) => boolean) => rows.find(pred)!.months[2];
    expect(month((r) => r.link === 'LOAN')).toBe(30000);
    expect(month((r) => r.link === 'INSURANCE')).toBe(10000);
    expect(month((r) => r.categoryId === null && !r.link)).toBe(500);
    expect(month((r) => r.categoryId === 'housing')).toBe(900);
    expect(rows.find((r) => r.categoryId === 'housing')).not.toHaveProperty('link');
    expect(rows).toHaveLength(4);
  });

  it('filters both queries with the reporting where-clauses', async () => {
    txMock.findMany.mockResolvedValue([]);
    expect(await getNetExpenseByUserCategoryMonth(USER_FILTER, DATE_FILTER)).toEqual([]);
    expect(txMock.findMany.mock.calls[0][0].where).toEqual(reportingExpenseWhere(USER_FILTER, DATE_FILTER));
    expect(txMock.findMany.mock.calls[1][0].where).toEqual(reportingRefundWhere(USER_FILTER, DATE_FILTER));
  });
});

// ─── IST day helpers / getNetExpenseByUserCategoryDay ─────────────────────────

describe('IST day helpers', () => {
  it('read the calendar day in IST, not UTC', () => {
    // 30 Nov 19:00 UTC is already 1 December in India.
    expect(istDateKey(new Date('2026-11-30T19:00:00Z'))).toBe('2026-12-01');
    expect(istDayIndex(new Date('2026-11-30T19:00:00Z'))).toBe(0);
    expect(istDateKey(new Date('2026-12-31T18:29:00Z'))).toBe('2026-12-31');
    expect(istDayIndex(new Date('2026-12-31T18:29:00Z'))).toBe(30);
  });

  it('roundPaise drops float noise', () => {
    expect(roundPaise(0.1 + 0.2)).toBe(0.3);
  });
});

describe('getNetExpenseByUserCategoryDay', () => {
  it('buckets by IST day, netting a refund on the day it landed', async () => {
    txMock.findMany
      .mockResolvedValueOnce([
        // 1 Dec in IST, though 30 Nov in UTC.
        { amount: 200, userId: 'u1', categoryId: 'food', date: new Date('2026-11-30T19:00:00Z') },
        { amount: '99.90', userId: 'u1', categoryId: 'food', date: new Date('2026-12-05T06:00:00Z') },
      ])
      .mockResolvedValueOnce([
        { amount: 50, userId: 'u1', date: new Date('2026-12-09T06:00:00Z'), refundFor: { userId: 'u1', categoryId: 'food' } },
      ]);

    const rows = await getNetExpenseByUserCategoryDay(USER_FILTER, DATE_FILTER);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: 'u1', categoryId: 'food' });
    expect(rows[0].days).toHaveLength(31);
    expect(rows[0].days[0]).toBe(200);
    expect(rows[0].days[4]).toBe(99.9);
    expect(rows[0].days[8]).toBe(-50);
  });
});
