import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mockPrisma = {
    transaction: { findMany: vi.fn() },
    bankAccount: { findFirst: vi.fn() },
    sIP: { findFirst: vi.fn() },
    insurancePolicy: { findFirst: vi.fn() },
  };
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
import { MAX_TAG_LENGTH, MAX_TAGS } from '../constants/tags';
import {
  learnMerchantHabits, suggestForNewTransaction, applyMerchantTags, suggestLinksForTransaction, MIN_HABIT_COUNT,
  type LinkableTransaction,
} from '../services/merchantHabitsService';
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
    id: `t${n}`, description: SWIGGY, paymentMode: null, tags: [], learnedTags: [], transferPairId: null,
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
  const hist = (description: string, tags: string[], type = 'EXPENSE', learnedTags: string[] = []) =>
    ({ description, type, tags, learnedTags });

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

describe('suggestLinksForTransaction', () => {
  const accountFind = prisma.bankAccount.findFirst as unknown as ReturnType<typeof vi.fn>;
  const sipFind = prisma.sIP.findFirst as unknown as ReturnType<typeof vi.fn>;
  const policyFind = prisma.insurancePolicy.findFirst as unknown as ReturnType<typeof vi.fn>;
  const NONE = { transfer: null, sip: null, policy: null };
  const row = (over: Partial<LinkableTransaction> = {}): LinkableTransaction => ({
    id: 'tx-now', userId: 'u1', date: new Date('2026-12-01T10:00:00Z'), type: 'EXPENSE', description: SWIGGY,
    bankAccountId: 'acc-1', transferPairId: null, sipId: null, sipTransactionId: null, insurancePolicyId: null,
    loanId: null, subscriptionId: null, refundForTransactionId: null, refunds: [], ...over,
  });
  /** History where the merchant went to acc-2 twice, SIP s1 twice and policy p1 twice (of 2 rows). */
  function historyWith(links: Record<string, unknown>) {
    findMany.mockResolvedValueOnce([past(links), past(links)]);
  }

  it.each([
    ['a transfer row', { type: 'TRANSFER' }],
    ['a refund', { refundForTransactionId: 'orig' }],
    ['a refunded row', { refunds: [{ id: 'r1' }] }],
    ['an existing transfer', { transferPairId: 'p' }],
    ['an existing SIP', { sipId: 's' }],
    ['an existing SIP purchase', { sipTransactionId: 'st' }],
    ['an existing policy link', { insurancePolicyId: 'pol' }],
    ['a loan payment', { loanId: 'loan' }],
    ['a subscription charge', { subscriptionId: 'sub' }],
  ])('offers nothing for %s, without reading history', async (_l, over) => {
    expect(await suggestLinksForTransaction(row(over as Partial<LinkableTransaction>))).toEqual(NONE);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('offers nothing for a merchant with no history', async () => {
    findMany.mockResolvedValueOnce([]);
    expect(await suggestLinksForTransaction(row())).toEqual(NONE);
  });

  it('offers the usual transfer account, read from the other legs, when it is active and the owner\'s', async () => {
    findMany
      .mockResolvedValueOnce([past({ transferPairId: 'p1' }), past({ transferPairId: 'p2' }), past()])
      .mockResolvedValueOnce([{ transferPairId: 'p1', bankAccountId: 'acc-2' }, { transferPairId: 'p2', bankAccountId: 'acc-2' }]);
    accountFind.mockResolvedValueOnce({ id: 'acc-2', openingBalanceDate: null });
    expect(await suggestLinksForTransaction(row({ type: 'INCOME' }))).toEqual({
      transfer: { accountId: 'acc-2', count: 2, total: 3 }, sip: null, policy: null,
    });
    expect(findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: { userId: 'u1', deletedAt: null, type: 'INCOME', id: { not: 'tx-now' } }, // this row does not count itself
    }));
    expect(accountFind).toHaveBeenCalledWith({
      where: { id: 'acc-2', userId: 'u1', isActive: true }, select: { id: true, openingBalanceDate: true },
    });
  });

  it('drops a transfer account whose opening balance is dated on or after the row (the save would refuse)', async () => {
    const twoLegs = [{ transferPairId: 'p1', bankAccountId: 'acc-2' }, { transferPairId: 'p2', bankAccountId: 'acc-2' }];
    const hist = () => [past({ transferPairId: 'p1' }), past({ transferPairId: 'p2' })];
    // Row at 2026-12-01 15:30 IST; an opening balance that same IST day covers it.
    findMany.mockResolvedValueOnce(hist()).mockResolvedValueOnce(twoLegs);
    accountFind.mockResolvedValueOnce({ id: 'acc-2', openingBalanceDate: new Date('2026-12-01T00:00:00Z') });
    expect((await suggestLinksForTransaction(row())).transfer).toBeNull();

    findMany.mockResolvedValueOnce(hist()).mockResolvedValueOnce(twoLegs);
    accountFind.mockResolvedValueOnce({ id: 'acc-2', openingBalanceDate: new Date('2026-11-30T00:00:00Z') });
    expect((await suggestLinksForTransaction(row())).transfer).toEqual({ accountId: 'acc-2', count: 2, total: 2 });
  });

  it('drops a transfer account that is closed, someone else\'s, or the row\'s own account; or when the row has no account', async () => {
    const twoLegs = [{ transferPairId: 'p1', bankAccountId: 'acc-2' }, { transferPairId: 'p2', bankAccountId: 'acc-2' }];
    const hist = () => [past({ transferPairId: 'p1' }), past({ transferPairId: 'p2' })];
    findMany.mockResolvedValueOnce(hist()).mockResolvedValueOnce(twoLegs);
    accountFind.mockResolvedValueOnce(null);
    expect((await suggestLinksForTransaction(row())).transfer).toBeNull();

    findMany.mockResolvedValueOnce(hist()).mockResolvedValueOnce(twoLegs);
    expect((await suggestLinksForTransaction(row({ bankAccountId: 'acc-2' }))).transfer).toBeNull();
    findMany.mockResolvedValueOnce(hist()).mockResolvedValueOnce(twoLegs);
    expect((await suggestLinksForTransaction(row({ bankAccountId: null }))).transfer).toBeNull();
    expect(accountFind).toHaveBeenCalledTimes(1);
  });

  it('offers the usual SIP and policy for an expense when they are the owner\'s and the SIP fits the account', async () => {
    historyWith({ sipId: 's1', insurancePolicyId: 'p1' });
    sipFind.mockResolvedValueOnce({ id: 's1', bankAccountId: 'acc-1' });
    policyFind.mockResolvedValueOnce({ id: 'p1' });
    expect(await suggestLinksForTransaction(row())).toEqual({
      transfer: null, sip: { sipId: 's1', count: 2, total: 2 }, policy: { insurancePolicyId: 'p1', count: 2, total: 2 },
    });
    // Only a live target: an ACTIVE SIP, a policy not ended by the row's date.
    expect(sipFind).toHaveBeenCalledWith({
      where: { id: 's1', userId: 'u1', status: 'ACTIVE' }, select: { id: true, bankAccountId: true },
    });
    expect(policyFind).toHaveBeenCalledWith({
      where: { id: 'p1', userId: 'u1', OR: [{ endDate: null }, { endDate: { gte: new Date('2026-12-01T10:00:00Z') } }] },
      select: { id: true },
    });

    historyWith({ sipId: 's1' });
    sipFind.mockResolvedValueOnce({ id: 's1', bankAccountId: null }); // a SIP with no account fits any
    expect((await suggestLinksForTransaction(row())).sip).toEqual({ sipId: 's1', count: 2, total: 2 });
  });

  it('drops a SIP on another account, a missing SIP or policy, and offers neither on income', async () => {
    historyWith({ sipId: 's1', insurancePolicyId: 'p1' });
    sipFind.mockResolvedValueOnce({ id: 's1', bankAccountId: 'acc-9' });
    policyFind.mockResolvedValueOnce(null);
    expect(await suggestLinksForTransaction(row())).toEqual(NONE);

    historyWith({ sipId: 's1' });
    sipFind.mockResolvedValueOnce(null);
    expect((await suggestLinksForTransaction(row())).sip).toBeNull();

    historyWith({ sipId: 's1', insurancePolicyId: 'p1' });
    expect(await suggestLinksForTransaction(row({ type: 'INCOME' }))).toEqual(NONE);
    expect(sipFind).toHaveBeenCalledTimes(2);
    expect(policyFind).toHaveBeenCalledTimes(1);
  });
});

describe('learned tags stay within what a client may write', () => {
  it('passes on no over-long tag and at most MAX_TAGS', async () => {
    const many = Array.from({ length: MAX_TAGS + 5 }, (_, i) => `t${i}`);
    const long = 'x'.repeat(MAX_TAG_LENGTH + 1);
    findMany.mockResolvedValueOnce([past({ tags: [...many, long] }), past({ tags: [...many, long] })]);
    const h = await learnMerchantHabits('u1', 'EXPENSE', SWIGGY);
    expect(h!.tags).toHaveLength(MAX_TAGS);
    expect(h!.tags.map((t) => t.value)).not.toContain(long);
  });
});

describe('learned tags abstain from the vote', () => {
  it('a tag the app filled in neither votes for itself nor dilutes the user\'s own habit', async () => {
    // 3 rows the user tagged "food", then 10 imported rows where the app added it.
    const learnedRows = Array.from({ length: 10 }, () => past({ tags: ['food'], learnedTags: ['food'] }));
    findMany.mockResolvedValueOnce([...learnedRows, past({ tags: ['Food'] }), past({ tags: ['food'] }), past({ tags: ['food'] })]);
    const h = await learnMerchantHabits('u1', 'EXPENSE', SWIGGY);
    expect(h!.tags).toEqual([{ value: 'Food', count: 3, total: 3 }]);
  });

  it('learned copies alone are no habit', async () => {
    findMany.mockResolvedValueOnce([past({ tags: ['food'], learnedTags: ['FOOD'] }), past({ tags: ['food'], learnedTags: ['food'] })]);
    expect((await learnMerchantHabits('u1', 'EXPENSE', SWIGGY))!.tags).toEqual([]);
  });

  it('a re-import keeps applying the user\'s tag, and marks it learned', async () => {
    const learned = Array.from({ length: 10 }, () => ({ description: SWIGGY, type: 'EXPENSE', tags: ['food'], learnedTags: ['food'] }));
    findMany.mockResolvedValueOnce([
      ...learned,
      { description: SWIGGY, type: 'EXPENSE', tags: ['food'], learnedTags: [] },
      { description: SWIGGY, type: 'EXPENSE', tags: ['food'], learnedTags: [] },
    ]);
    const row = { date: new Date('2026-12-01'), description: SWIGGY, amount: 100, type: 'EXPENSE' as const };
    const out = await applyMerchantTags('u1', [row]);
    expect(out.transactions[0]).toMatchObject({ tags: ['food'], learnedTags: ['food'] });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      select: { description: true, type: true, tags: true, learnedTags: true },
    }));
  });
});
