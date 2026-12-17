/**
 * Unit tests for transactionInsightsService.ts: the list's summary strip and the
 * slide-over's payee history.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mock = {
    transaction: { count: vi.fn(), findMany: vi.fn(), aggregate: vi.fn(), findUnique: vi.fn() },
  };
  return { default: mock, prisma: mock };
});

import prisma from '../config/prisma';
import { getTransactionSummary, getPayeeHistory, PAYEE_HISTORY_LIMIT } from '../services/transactionInsightsService';
import { buildTransactionWhere } from '../services/transactionService';
import { reportingExpenseWhere, reportingIncomeWhere, reportingRefundWhere } from '../utils/refundReporting';

const tx = (prisma as any).transaction;

beforeEach(() => {
  vi.clearAllMocks();
  tx.count.mockResolvedValue(0);
  tx.findMany.mockResolvedValue([]);
  tx.aggregate.mockResolvedValue({ _sum: { amount: null } });
});

describe('getTransactionSummary', () => {
  it('nets refunds out of spending per IST day and totals income without them', async () => {
    tx.count.mockResolvedValue(7);
    tx.findMany
      .mockResolvedValueOnce([
        { amount: 200, date: new Date('2026-11-30T19:00:00Z') }, // 1 Dec in IST
        { amount: '0.1', date: new Date('2026-12-01T06:00:00Z') },
        { amount: '0.2', date: new Date('2026-12-01T07:00:00Z') },
        { amount: 80, date: new Date('2026-12-03T06:00:00Z') },
      ])
      .mockResolvedValueOnce([
        { amount: 30, date: new Date('2026-12-05T06:00:00Z') }, // a refund on another day
        { amount: 80, date: new Date('2026-12-03T09:00:00Z') }, // cancels the 3rd entirely
      ]);
    tx.aggregate.mockResolvedValue({ _sum: { amount: '5000' } });

    const out = await getTransactionSummary('m1', 'MEMBER', {});

    expect(out).toEqual({
      count: 7,
      spent: 170.3,
      received: 5000,
      paid: null,
      returned: null,
      byDay: [
        { date: '2026-12-01', spent: 200.3 },
        { date: '2026-12-05', spent: -30 },
      ],
    });
  });

  it('under a link filter, says what was paid and returned: gross expenses and income, no transfers', async () => {
    tx.count.mockResolvedValue(3);
    tx.findMany.mockResolvedValue([]);
    tx.aggregate
      .mockResolvedValueOnce({ _sum: { amount: null } }) // received
      .mockResolvedValueOnce({ _sum: { amount: '20000.004' } }) // paid
      .mockResolvedValueOnce({ _sum: { amount: '22500.50' } }); // returned
    const filters = { fixedDepositId: 'fd-1' };

    const out = await getTransactionSummary('m1', 'MEMBER', filters);

    const where = buildTransactionWhere('m1', 'MEMBER', filters);
    expect(tx.aggregate.mock.calls[1][0].where).toEqual({ AND: [where, { type: 'EXPENSE', transferPairId: null }] });
    expect(tx.aggregate.mock.calls[2][0].where).toEqual({ AND: [where, { type: 'INCOME', transferPairId: null }] });
    expect(out).toMatchObject({ count: 3, spent: 0, paid: 20000, returned: 22500.5 });
  });

  it.each([['loanId'], ['insurancePolicyId'], ['subscriptionId']])('computes paid and returned under %s too', async (key) => {
    tx.findMany.mockResolvedValue([]);
    tx.aggregate.mockResolvedValue({ _sum: { amount: null } });
    const out = await getTransactionSummary('m1', 'MEMBER', { [key]: 'id-1' });
    expect(out.paid).toBe(0);
    expect(out.returned).toBe(0);
  });

  it('reads the list\'s own where-clause, intersected with the reporting rules', async () => {
    const filters = { userId: 'other', search: 'swiggy', startDate: '2026-12-01' };
    await getTransactionSummary('m1', 'MEMBER', filters);
    const where = buildTransactionWhere('m1', 'MEMBER', filters);
    expect(where.userId).toBe('m1');
    expect(tx.count).toHaveBeenCalledWith({ where });
    expect(tx.findMany.mock.calls[0][0].where).toEqual({ AND: [where, reportingExpenseWhere()] });
    expect(tx.findMany.mock.calls[1][0].where).toEqual({ AND: [where, reportingRefundWhere()] });
    expect(tx.aggregate.mock.calls[0][0].where).toEqual({ AND: [where, reportingIncomeWhere()] });
  });

  it('nets refunds only when the list shows spending: none under INCOME, lifted type under EXPENSE', async () => {
    tx.findMany.mockResolvedValue([]);
    await getTransactionSummary('m1', 'MEMBER', { type: 'INCOME' });
    expect(tx.findMany).toHaveBeenCalledTimes(1); // the expenses only

    tx.findMany.mockClear();
    await getTransactionSummary('m1', 'MEMBER', { types: ['EXPENSE', 'TRANSFER'] });
    const refundWhere = tx.findMany.mock.calls[1][0].where.AND[0];
    expect(refundWhere).not.toHaveProperty('type');
    expect(refundWhere.userId).toBe('m1');
  });

  it('under a category filter, matches refunds on the refunded expense\'s category', async () => {
    await getTransactionSummary('admin', 'ADMIN', { categoryIds: ['food'] });
    const refundWhere = tx.findMany.mock.calls[1][0].where.AND[0];
    expect(refundWhere).not.toHaveProperty('categoryId');
    expect(refundWhere.refundFor).toEqual({ is: { categoryId: { in: ['food'] } } });
    expect(refundWhere).not.toHaveProperty('userId'); // family-wide admin
  });

  it('uncategorized: refunds of uncategorized expenses, not of linked EMIs, premiums or SIP debits (the list leaves those out)', async () => {
    await getTransactionSummary('admin', 'ADMIN', { uncategorized: true });
    expect(tx.findMany.mock.calls[1][0].where.AND[0].refundFor).toEqual({
      is: {
        categoryId: null, loanId: null, insurancePolicyId: null, sipId: null, advanceTaxFy: null,
        investmentId: null, fixedDepositId: null, recurringDepositId: null, goldHoldingId: null, realEstateId: null,
      },
    });
  });
});

describe('getPayeeHistory', () => {
  const NOW = new Date('2026-12-13T06:00:00Z');
  const row = (id: string, description: string, amount: number | string, date: string) =>
    ({ id, description, amount, date: new Date(date) });
  const own = { id: 't0', userId: 'm1', type: 'EXPENSE', description: 'UPI/DR/111/SWIGGY', deletedAt: null, transferPairId: null };

  it('totals this merchant\'s rows for the same owner and type', async () => {
    tx.findUnique.mockResolvedValue(own);
    tx.findMany.mockResolvedValue([
      row('t0', 'UPI/DR/111/SWIGGY', 300, '2026-12-12T06:00:00Z'),
      row('t1', 'UPI/DR/222/SWIGGY', '250.5', '2026-12-02T06:00:00Z'),
      row('x1', 'UPI/DR/333/ZOMATO', 999, '2026-12-01T06:00:00Z'),
      row('t2', 'UPI/DR/444/SWIGGY', 100, '2026-10-31T19:00:00Z'), // 1 Nov in IST
      row('t3', 'UPI/DR/555/SWIGGY', 50, '2026-06-01T06:00:00Z'),
      row('t4', 'UPI/DR/666/SWIGGY', 70, '2026-03-15T06:00:00Z'), // last FY, outside the 6 months
      row('t5', 'UPI/DR/777/SWIGGY', 10, '2026-02-15T06:00:00Z'),
      row('t6', 'UPI/DR/888/SWIGGY', 20, '2026-01-15T06:00:00Z'),
    ]);

    const out = await getPayeeHistory('t0', 'm1', 'MEMBER', NOW);

    expect(out.merchant).toBe('swiggy');
    expect(out.thisFY).toBe(700.5);
    expect(out.last6Months).toEqual([
      { month: '2026-07', total: 0 },
      { month: '2026-08', total: 0 },
      { month: '2026-09', total: 0 },
      { month: '2026-10', total: 0 },
      { month: '2026-11', total: 100 },
      { month: '2026-12', total: 550.5 },
    ]);
    expect(out.monthsSeen).toBe(6);
    // The transaction itself is left out; at most five, newest first.
    expect(out.recent.map((r) => r.id)).toEqual(['t1', 't2', 't3', 't4', 't5']);
    expect(out.recent[0]).toEqual({ id: 't1', date: new Date('2026-12-02T06:00:00Z'), amount: 250.5, description: 'UPI/DR/222/SWIGGY' });

    expect(tx.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'm1',
        type: 'EXPENSE',
        deletedAt: null,
        transferPairId: null,
        // Twelve IST months: January 2026 onwards.
        date: { gte: new Date('2025-12-31T18:30:00Z') },
      },
      select: { id: true, description: true, amount: true, date: true },
      orderBy: { date: 'desc' },
      take: PAYEE_HISTORY_LIMIT,
    });
  });

  it('crosses a year boundary when listing the last six months', async () => {
    tx.findUnique.mockResolvedValue(own);
    const out = await getPayeeHistory('t0', 'admin', 'ADMIN', new Date('2027-02-10T06:00:00Z'));
    expect(out.last6Months.map((m) => m.month)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12', '2027-01', '2027-02']);
    expect(out.monthsSeen).toBe(0);
  });

  it.each([
    ['a vague narration', { ...own, description: 'UPI/DR/123' }],
    ['a transfer leg', { ...own, transferPairId: 'p1' }],
    ['a transfer', { ...own, type: 'TRANSFER' }],
  ])('has no history for %s', async (_label, found) => {
    tx.findUnique.mockResolvedValue(found);
    const out = await getPayeeHistory('t0', 'm1', 'MEMBER', NOW);
    expect(out.thisFY).toBe(0);
    expect(out.recent).toEqual([]);
    expect(out.last6Months).toHaveLength(6);
    expect(tx.findMany).not.toHaveBeenCalled();
  });

  it('defaults the clock to now', async () => {
    tx.findUnique.mockResolvedValue({ ...own, description: '123' });
    const out = await getPayeeHistory('t0', 'm1', 'MEMBER');
    expect(out.merchant).toBeNull();
  });

  it('404s for a missing or deleted transaction, 403s for another member\'s', async () => {
    tx.findUnique.mockResolvedValueOnce(null);
    await expect(getPayeeHistory('t0', 'm1', 'MEMBER', NOW)).rejects.toMatchObject({ statusCode: 404 });
    tx.findUnique.mockResolvedValueOnce({ ...own, deletedAt: new Date() });
    await expect(getPayeeHistory('t0', 'm1', 'MEMBER', NOW)).rejects.toMatchObject({ statusCode: 404 });
    tx.findUnique.mockResolvedValueOnce(own);
    await expect(getPayeeHistory('t0', 'm2', 'MEMBER', NOW)).rejects.toMatchObject({ statusCode: 403 });
  });
});
