import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mockPrisma = { transaction: { findMany: vi.fn() } };
  return { default: mockPrisma, prisma: mockPrisma };
});
vi.mock('../services/categoryRuleService', () => ({ resolveCategoryForTransaction: vi.fn() }));
vi.mock('../services/merchantMemoryService', async (orig) => ({
  ...(await orig<typeof import('../services/merchantMemoryService')>()),
  learnMerchantCategories: vi.fn(),
}));

import { prisma } from '../config/prisma';
import { resolveCategoryForTransaction } from '../services/categoryRuleService';
import { learnMerchantCategories, HISTORY_LIMIT } from '../services/merchantMemoryService';
import { learnMerchantHabits, suggestForNewTransaction, applyMerchantTags, MIN_HABIT_COUNT } from '../services/merchantHabitsService';
import type { ParsedTransaction } from '../services/importService';

const findMany = prisma.transaction.findMany as unknown as ReturnType<typeof vi.fn>;
const rule = resolveCategoryForTransaction as unknown as ReturnType<typeof vi.fn>;
const learned = learnMerchantCategories as unknown as ReturnType<typeof vi.fn>;

const SWIGGY = 'UPI/DR/1/SWIGGY/YESB/swiggy@ybl';
let n = 0;
/** A past row as the learner reads it (newest first in the arrays below). */
function past(over: Record<string, unknown> = {}) {
  n += 1;
  return {
    id: `t${n}`, description: SWIGGY, paymentMode: null, tags: [], transferPairId: null,
    sipId: null, insurancePolicyId: null, bankAccount: { isCashAccount: false }, ...over,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  n = 0;
});

describe('learnMerchantHabits', () => {
  it('is null for a description with no merchant identity, without reading history', async () => {
    expect(await learnMerchantHabits('u1', 'EXPENSE', 'UPI/DR/123')).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('is null for a merchant never seen before', async () => {
    findMany.mockResolvedValueOnce([past({ description: 'AMAZON PAY INDIA' })]);
    expect(await learnMerchantHabits('u1', 'EXPENSE', SWIGGY)).toBeNull();
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'u1', deletedAt: null, type: 'EXPENSE' }, take: HISTORY_LIMIT, orderBy: { date: 'desc' },
    }));
  });

  it('learns a clear payment mode and clear tags, matching tags whatever their case', async () => {
    findMany.mockResolvedValueOnce([
      past({ paymentMode: 'UPI', tags: ['Food', 'work'] }),
      past({ paymentMode: 'UPI', tags: [' food '] }),
      past({ paymentMode: 'CARD', tags: ['food', 'Food'] }),
      past({ description: 'UPI/DR/9/SWIGGY/YESB/swiggy@ybl', paymentMode: 'UPI', tags: [] }),
    ]);
    const h = await learnMerchantHabits('u1', 'EXPENSE', SWIGGY);
    expect(h!.paymentMode).toEqual({ value: 'UPI', count: 3, total: 4 });
    // "food" is on 3 of 4 rows (counted once per row), shown as most recently written;
    // "work" is on one row only.
    expect(h!.tags).toEqual([{ value: 'Food', count: 3, total: 4 }]);
    expect(h!.transferAccountId).toBeNull();
  });

  it('never learns cash, and a cash-mostly merchant does not yield its minority mode', async () => {
    findMany.mockResolvedValueOnce([
      past({ paymentMode: 'CASH' }), past({ paymentMode: 'CASH' }), past({ paymentMode: 'UPI' }),
    ]);
    expect((await learnMerchantHabits('u1', 'EXPENSE', SWIGGY))!.paymentMode).toBeNull();
  });

  it('needs at least two rows and a clear share', async () => {
    expect(MIN_HABIT_COUNT).toBe(2);
    findMany.mockResolvedValueOnce([past({ paymentMode: 'UPI', sipId: 'sip-1' })]);
    const once = await learnMerchantHabits('u1', 'EXPENSE', SWIGGY);
    expect(once!.paymentMode).toBeNull();
    expect(once!.sipId).toBeNull();

    findMany.mockResolvedValueOnce([
      past({ paymentMode: 'UPI' }), past({ paymentMode: 'UPI' }), past({ paymentMode: 'CARD' }),
      past({ paymentMode: 'CARD' }),
    ]);
    // 2 of 4 is a split, not a habit.
    expect((await learnMerchantHabits('u1', 'EXPENSE', SWIGGY))!.paymentMode).toBeNull();
  });

  it('learns SIP and policy links', async () => {
    findMany.mockResolvedValueOnce([
      past({ sipId: 'sip-1', insurancePolicyId: 'pol-1' }), past({ sipId: 'sip-1', insurancePolicyId: 'pol-1' }),
      past({ sipId: 'sip-2' }),
    ]);
    const h = await learnMerchantHabits('u1', 'EXPENSE', SWIGGY);
    expect(h!.sipId).toEqual({ value: 'sip-1', count: 2, total: 3 });
    expect(h!.insurancePolicyId).toEqual({ value: 'pol-1', count: 2, total: 3 });
  });

  it("learns the other account of the merchant's transfers, ignoring cash-account legs", async () => {
    findMany
      .mockResolvedValueOnce([
        past({ transferPairId: 'p1' }), past({ transferPairId: 'p2' }), past({ transferPairId: 'p3' }),
        past({ transferPairId: 'p4', bankAccount: { isCashAccount: true } }),
      ])
      .mockResolvedValueOnce([
        { transferPairId: 'p1', bankAccountId: 'acc-hdfc' },
        { transferPairId: 'p2', bankAccountId: 'acc-hdfc' },
        { transferPairId: 'p3', bankAccountId: 'acc-card' },
      ]);
    const h = await learnMerchantHabits('u1', 'EXPENSE', SWIGGY);
    expect(findMany.mock.calls[1][0].where).toEqual({
      transferPairId: { in: ['p1', 'p2', 'p3'] }, id: { notIn: ['t1', 't2', 't3'] }, deletedAt: null,
    });
    // 2 of 4 rows go to HDFC: 50%, not clear.
    expect(h!.transferAccountId).toBeNull();
  });

  it('suggests the transfer account when it is clear, and skips the leg lookup when too few', async () => {
    findMany
      .mockResolvedValueOnce([past({ transferPairId: 'p1' }), past({ transferPairId: 'p2' }), past()])
      .mockResolvedValueOnce([
        { transferPairId: 'p1', bankAccountId: 'acc-hdfc' }, { transferPairId: 'p2', bankAccountId: 'acc-hdfc' },
      ]);
    expect((await learnMerchantHabits('u1', 'EXPENSE', SWIGGY))!.transferAccountId)
      .toEqual({ value: 'acc-hdfc', count: 2, total: 3 });

    findMany.mockResolvedValueOnce([past({ transferPairId: 'p9' }), past()]);
    expect((await learnMerchantHabits('u1', 'EXPENSE', SWIGGY))!.transferAccountId).toBeNull();
    expect(findMany).toHaveBeenCalledTimes(3);
  });
});

describe('suggestForNewTransaction', () => {
  it('lets a matching rule decide the category, never memory', async () => {
    rule.mockResolvedValue('cat-rule');
    findMany.mockResolvedValueOnce([past({ paymentMode: 'UPI', tags: ['food'] }), past({ paymentMode: 'UPI', tags: ['food'] })]);
    expect(await suggestForNewTransaction('u1', { type: 'EXPENSE', description: SWIGGY })).toEqual({
      categoryId: 'cat-rule', categorySource: 'rule', paymentMode: 'UPI', tags: ['food'],
    });
    expect(rule).toHaveBeenCalledWith('u1', { type: 'EXPENSE', description: SWIGGY });
    expect(learned).not.toHaveBeenCalled();
  });

  it('falls back to the learned category when no rule matches', async () => {
    findMany.mockResolvedValueOnce([past()]);
    learned.mockResolvedValue(new Map([['EXPENSE|swiggy yesb ybl', { categoryId: 'cat-food' }]]));
    expect(await suggestForNewTransaction('u1', { type: 'EXPENSE', description: SWIGGY })).toEqual({
      categoryId: 'cat-food', categorySource: 'memory', paymentMode: null, tags: [],
    });
  });

  it('gives no remembered category to a merchant that is usually a SIP, transfer or premium', async () => {
    findMany.mockResolvedValueOnce([past({ sipId: 'sip-1' }), past({ sipId: 'sip-1' })]);
    learned.mockResolvedValue(new Map([['EXPENSE|swiggy yesb ybl', { categoryId: 'cat-food' }]]));
    expect((await suggestForNewTransaction('u1', { type: 'EXPENSE', description: SWIGGY })).categoryId).toBeNull();
    expect(learned).not.toHaveBeenCalled();
  });

  it('suggests nothing for an unknown merchant, or a description with no identity', async () => {
    findMany.mockResolvedValueOnce([]);
    learned.mockResolvedValue(new Map());
    expect(await suggestForNewTransaction('u1', { type: 'INCOME', description: SWIGGY })).toEqual({
      categoryId: null, categorySource: null, paymentMode: null, tags: [],
    });
    expect(await suggestForNewTransaction('u1', { type: 'INCOME', description: 'UPI/123' })).toEqual({
      categoryId: null, categorySource: null, paymentMode: null, tags: [],
    });
  });
});

describe('applyMerchantTags', () => {
  const row = (description: string, type: 'INCOME' | 'EXPENSE' = 'EXPENSE', over: Partial<ParsedTransaction> = {}) =>
    ({ date: new Date('2026-12-01'), description, amount: '100', type, ...over }) as unknown as ParsedTransaction;
  const hist = (description: string, tags: string[], type = 'EXPENSE') => ({ description, type, tags });

  it('reads no history when no row has a merchant identity', async () => {
    const rows = [row('UPI/DR/123')];
    expect(await applyMerchantTags('u1', rows)).toEqual({ transactions: rows, appliedCount: 0 });
    expect(findMany).not.toHaveBeenCalled();
  });

  it('scans the history once and tags each row with its merchant\'s clear tags, per type', async () => {
    findMany.mockResolvedValueOnce([
      hist(SWIGGY, ['Food']),
      hist('UPI/DR/2/SWIGGY/YESB/swiggy@ybl', ['food', 'late']),
      hist('UPI/DR/3/SWIGGY/YESB/swiggy@ybl', ['FOOD']),
      hist(SWIGGY, ['refund'], 'INCOME'),
      hist(SWIGGY, ['refund'], 'INCOME'),
      hist('UPI/DR/9', ['noise']),
      hist('AMAZON PAY INDIA', ['shopping']),
    ]);
    const rows = [
      row(SWIGGY),
      row('UPI/DR/77/SWIGGY/YESB/swiggy@ybl', 'INCOME'),
      row('AMAZON PAY INDIA'),
      row('UPI/DR/55'),
      row('ZOMATO LTD'),
    ];
    const out = await applyMerchantTags('u1', rows);

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'u1', deletedAt: null, type: { in: ['INCOME', 'EXPENSE'] } }, take: HISTORY_LIMIT, orderBy: { date: 'desc' },
    }));
    expect(out.appliedCount).toBe(2);
    expect(out.transactions[0].tags).toEqual(['Food']); // most recent spelling; 'late' is 1 of 3
    expect(out.transactions[1].tags).toEqual(['refund']);
    expect(out.transactions[2]).toBe(rows[2]); // one row is not a habit
    expect(out.transactions[3]).toBe(rows[3]);
    expect(out.transactions[4]).toBe(rows[4]);
    expect(rows[0].tags).toBeUndefined(); // input untouched
  });
});
