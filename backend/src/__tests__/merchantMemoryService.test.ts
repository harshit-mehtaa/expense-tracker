import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mockPrisma = { transaction: { findMany: vi.fn() } };
  return { default: mockPrisma, prisma: mockPrisma };
});

import { prisma } from '../config/prisma';
import { merchantKey, applyMerchantMemory, HISTORY_LIMIT } from '../services/merchantMemoryService';

const findMany = prisma.transaction.findMany as unknown as ReturnType<typeof vi.fn>;
const D = new Date('2026-11-14');
const row = (description: string, type: 'INCOME' | 'EXPENSE' = 'EXPENSE', categoryId?: string) =>
  ({ date: D, description, amount: 100, type, ...(categoryId ? { categoryId } : {}) });
const past = (description: string, categoryId: string, type = 'EXPENSE', catType = type) =>
  ({ description, type, categoryId, category: { type: catType } });

beforeEach(() => vi.clearAllMocks());

describe('merchantKey', () => {
  it('drops reference numbers and channel words', () => {
    expect(merchantKey('UPI/DR/634512123/SWIGGY/YESB/swiggy@ybl/Payment')).toBe('swiggy yesb ybl');
    expect(merchantKey('UPI/DR/998877/SWIGGY/YESB/swiggy@ybl/Payment')).toBe('swiggy yesb ybl');
    expect(merchantKey('POS 4021XXXX AVENUE SUPERMARTS')).toBe('avenue supermarts');
  });
  it('is null when too little identity is left', () => {
    expect(merchantKey('UPI/DR/123456')).toBeNull();
    expect(merchantKey('NEFT CR 99 abc')).toBeNull();
    expect(merchantKey('')).toBeNull();
  });
});

describe('applyMerchantMemory', () => {
  it('categorizes an uncategorized row from a clear history, leaving rule-set rows alone', async () => {
    findMany.mockResolvedValue([
      past('UPI/DR/1/SWIGGY/YESB/swiggy@ybl', 'cat-dining'),
      past('UPI/DR/2/SWIGGY/YESB/swiggy@ybl', 'cat-dining'),
      past('UPI/DR/3/SWIGGY/YESB/swiggy@ybl', 'cat-groceries'),
    ]);
    const res = await applyMerchantMemory('u1', [
      row('UPI/DR/77/SWIGGY/YESB/swiggy@ybl'),
      row('UPI/DR/78/SWIGGY/YESB/swiggy@ybl', 'EXPENSE', 'cat-by-rule'),
    ]);
    expect(res.appliedCount).toBe(1);
    expect(res.transactions[0].categoryId).toBe('cat-dining');
    expect(res.transactions[1].categoryId).toBe('cat-by-rule');
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'u1', deletedAt: null, categoryId: { not: null } }),
      take: HISTORY_LIMIT,
    }));
  });

  it('does not guess when the history is split', async () => {
    findMany.mockResolvedValue([
      past('AMAZON PAY INDIA', 'cat-shopping'),
      past('AMAZON PAY INDIA', 'cat-groceries'),
    ]);
    const res = await applyMerchantMemory('u1', [row('AMAZON PAY INDIA')]);
    expect(res.appliedCount).toBe(0);
    expect(res.transactions[0].categoryId).toBeUndefined();
  });

  it('only learns within a type, and ignores a category whose type no longer matches', async () => {
    findMany.mockResolvedValue([
      past('ACME CONSULTING', 'cat-salary', 'INCOME'),
      past('ACME CONSULTING', 'cat-odd', 'EXPENSE', 'INCOME'),
      { description: 'ACME CONSULTING', type: 'EXPENSE', categoryId: null, category: null },
    ]);
    const res = await applyMerchantMemory('u1', [row('ACME CONSULTING', 'EXPENSE'), row('ACME CONSULTING', 'INCOME')]);
    expect(res.transactions[0].categoryId).toBeUndefined();
    expect(res.transactions[1].categoryId).toBe('cat-salary');
    expect(res.appliedCount).toBe(1);
  });

  it('skips past rows with no usable key and reuses a decision across rows', async () => {
    findMany.mockResolvedValue([past('UPI/DR/1', 'cat-x'), past('ZOMATO ORDER', 'cat-dining')]);
    const res = await applyMerchantMemory('u1', [row('ZOMATO ORDER'), row('ZOMATO ORDER'), row('NETFLIX')]);
    expect(res.transactions.map((t) => t.categoryId)).toEqual(['cat-dining', 'cat-dining', undefined]);
    expect(res.appliedCount).toBe(2);
  });

  it('does not query history when nothing needs it', async () => {
    const rows = [row('ZOMATO ORDER', 'EXPENSE', 'cat-set'), row('UPI/DR/12')];
    const res = await applyMerchantMemory('u1', rows);
    expect(findMany).not.toHaveBeenCalled();
    expect(res).toEqual({ transactions: rows, appliedCount: 0 });
  });
});
