import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

vi.mock('../config/prisma', () => {
  const mockPrisma = {
    transaction: { findMany: vi.fn() },
    bankAccount: { findMany: vi.fn() },
    sIP: { findMany: vi.fn() },
    insurancePolicy: { findMany: vi.fn() },
    investment: { findMany: vi.fn() },
    fixedDeposit: { findMany: vi.fn() },
    recurringDeposit: { findMany: vi.fn() },
    goldHolding: { findMany: vi.fn() },
    realEstate: { findMany: vi.fn() },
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
/** Before the row suggestions are made for (2026-12-01), unless a test says otherwise. */
const PAST_DATE = new Date('2026-06-01T00:00:00Z');
const v = (value: string, date = PAST_DATE) => ({ value, date });
/** A past row as the learner reads it (newest first in the arrays below). */
function past(over: Record<string, unknown> = {}) {
  n += 1;
  return {
    id: `t${n}`, date: PAST_DATE, description: SWIGGY, paymentMode: null, tags: [], learnedTags: [], transferPairId: null,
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

  it('suggests the transfer account when it is clear, and keeps every link as a vote, newest first', async () => {
    findMany
      .mockResolvedValueOnce([
        past({ transferPairId: 'p1', sipId: 's2' }), past({ transferPairId: 'p2', insurancePolicyId: 'pol-1' }), past({ sipId: 's1' }),
      ])
      .mockResolvedValueOnce([
        { transferPairId: 'p2', bankAccountId: 'acc-hdfc' }, { transferPairId: 'p1', bankAccountId: 'acc-hdfc' },
      ]);
    const h = await learnMerchantHabits('u1', 'EXPENSE', SWIGGY);
    expect(h!.transferAccountId).toEqual({ value: 'acc-hdfc', count: 2, total: 3 });
    expect(h!.total).toBe(3);
    expect(h!.votes).toEqual({
      transfer: [v('acc-hdfc'), v('acc-hdfc')], sip: [v('s2'), v('s1')], policy: [v('pol-1')], asset: [],
    });
  });

  it('reads the other leg of even a single earlier transfer (one is enough when the card number matches)', async () => {
    findMany
      .mockResolvedValueOnce([past({ transferPairId: 'p9' }), past()])
      .mockResolvedValueOnce([{ transferPairId: 'p9', bankAccountId: 'card-a' }]);
    const h = await learnMerchantHabits('u1', 'EXPENSE', SWIGGY);
    expect(h!.transferAccountId).toBeNull(); // one row is no habit
    expect(h!.votes.transfer).toEqual([v('card-a')]);

    // A leg whose partner is gone casts no vote.
    findMany.mockResolvedValueOnce([past({ transferPairId: 'p8' })]).mockResolvedValueOnce([]);
    expect((await learnMerchantHabits('u1', 'EXPENSE', SWIGGY))!.votes.transfer).toEqual([]);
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

  it('gives no remembered category to a merchant that is usually a SIP, transfer, premium or holding payment', async () => {
    findMany.mockResolvedValueOnce([past({ sipId: 'sip-1' }), past({ sipId: 'sip-1' })]);
    learned.mockResolvedValue(new Map([['EXPENSE|swiggy yesb ybl', { categoryId: 'cat-food' }]]));
    expect((await suggestForNewTransaction('u1', { type: 'EXPENSE', description: SWIGGY })).categoryId).toBeNull();
    expect(learned).not.toHaveBeenCalled();

    findMany.mockResolvedValueOnce([past({ recurringDepositId: 'rd-1' }), past({ recurringDepositId: 'rd-1' })]);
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
  const accountFind = prisma.bankAccount.findMany as unknown as ReturnType<typeof vi.fn>;
  const sipFind = prisma.sIP.findMany as unknown as ReturnType<typeof vi.fn>;
  const policyFind = prisma.insurancePolicy.findMany as unknown as ReturnType<typeof vi.fn>;
  const invFind = prisma.investment.findMany as unknown as ReturnType<typeof vi.fn>;
  const fdFind = prisma.fixedDeposit.findMany as unknown as ReturnType<typeof vi.fn>;
  const rdFind = prisma.recurringDeposit.findMany as unknown as ReturnType<typeof vi.fn>;
  const goldFind = prisma.goldHolding.findMany as unknown as ReturnType<typeof vi.fn>;
  const propFind = prisma.realEstate.findMany as unknown as ReturnType<typeof vi.fn>;
  const NO_ALTERNATIVES = { transfer: [], sip: [], policy: [], asset: [] };
  const NONE = { transfer: null, sip: null, policy: null, asset: null, alternatives: NO_ALTERNATIVES };
  const row = (over: Partial<LinkableTransaction> = {}): LinkableTransaction => ({
    id: 'tx-now', userId: 'u1', date: new Date('2026-12-01T10:00:00Z'), type: 'EXPENSE', description: SWIGGY,
    amount: new Prisma.Decimal('500.00'),
    bankAccountId: 'acc-1', transferPairId: null, sipId: null, sipTransactionId: null, insurancePolicyId: null,
    loanId: null, subscriptionId: null, refundForTransactionId: null, refunds: [], ...over,
  });
  /** History rows (newest first), each linked as given. */
  function historyOf(...links: Array<Record<string, unknown>>) {
    findMany.mockResolvedValueOnce(links.map((l) => past(l)));
  }
  /** History of transfers to these accounts, newest first (null: an unlinked row). */
  function transfersTo(...accounts: Array<string | null>) {
    const rows = accounts.map((a, i) => past(a ? { transferPairId: `p${i}` } : {}));
    findMany
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce(accounts.flatMap((a, i) => (a ? [{ transferPairId: `p${i}`, bankAccountId: a }] : [])));
  }
  const acct = (id: string, accountNumberLast4: string | null = null, openingBalanceDate: Date | null = null) =>
    ({ id, accountNumberLast4, openingBalanceDate });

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
    ['an advance tax payment', { advanceTaxFy: '2026-27' }],
    ['a payment into a holding', { fixedDepositId: 'fd' }],
  ])('offers nothing for %s, without reading history', async (_l, over) => {
    expect(await suggestLinksForTransaction(row(over as Partial<LinkableTransaction>))).toEqual(NONE);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('offers nothing for a merchant with no history, and looks nothing up when it has no links', async () => {
    findMany.mockResolvedValueOnce([]);
    expect(await suggestLinksForTransaction(row())).toEqual(NONE);
    historyOf({}, {});
    expect(await suggestLinksForTransaction(row())).toEqual(NONE);
    expect(accountFind).not.toHaveBeenCalled();
    expect(sipFind).not.toHaveBeenCalled();
    expect(policyFind).not.toHaveBeenCalled();
  });

  describe('transfers', () => {
    it('offers the usual account, read from the other legs, when it is active and the owner\'s', async () => {
      transfersTo('acc-2', 'acc-2', null);
      accountFind.mockResolvedValueOnce([acct('acc-2')]);
      expect(await suggestLinksForTransaction(row({ type: 'INCOME' }))).toEqual({
        ...NONE, transfer: { accountId: 'acc-2', count: 2, total: 3, reason: 'usual' },
      });
      expect(findMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
        where: { userId: 'u1', deletedAt: null, type: 'INCOME', id: { not: 'tx-now' } }, // this row does not count itself
      }));
      expect(accountFind).toHaveBeenCalledWith({
        where: { id: { in: ['acc-2'] }, userId: 'u1', isActive: true },
        select: { id: true, openingBalanceDate: true, accountNumberLast4: true },
      });
    });

    it('drops an account whose opening balance is dated on or after the row (the save would refuse)', async () => {
      // Row at 2026-12-01 15:30 IST; an opening balance that same IST day covers it.
      transfersTo('acc-2', 'acc-2');
      accountFind.mockResolvedValueOnce([acct('acc-2', null, new Date('2026-12-01T00:00:00Z'))]);
      expect((await suggestLinksForTransaction(row())).transfer).toBeNull();

      transfersTo('acc-2', 'acc-2');
      accountFind.mockResolvedValueOnce([acct('acc-2', null, new Date('2026-11-30T00:00:00Z'))]);
      expect((await suggestLinksForTransaction(row())).transfer).toEqual({ accountId: 'acc-2', count: 2, total: 2, reason: 'usual' });
    });

    it('drops an account that is closed or someone else\'s, never offers the row\'s own, and needs the row to have one', async () => {
      transfersTo('acc-2', 'acc-2');
      accountFind.mockResolvedValueOnce([]);
      expect((await suggestLinksForTransaction(row())).transfer).toBeNull();

      transfersTo('acc-2', 'acc-2');
      expect((await suggestLinksForTransaction(row({ bankAccountId: 'acc-2' }))).transfer).toBeNull();
      transfersTo('acc-2', 'acc-2');
      expect((await suggestLinksForTransaction(row({ bankAccountId: null }))).transfer).toBeNull();
      expect(accountFind).toHaveBeenCalledTimes(1);
    });

    it('two cards paid from one merchant: the card number in the description decides, even with one earlier payment', async () => {
      const desc = 'CC PAYMENT 4375XXXXXXXX1234 THANK YOU';
      findMany
        .mockResolvedValueOnce([
          past({ description: desc, transferPairId: 'p1' }), past({ description: desc, transferPairId: 'p2' }),
          past({ description: desc, transferPairId: 'p3' }),
        ])
        .mockResolvedValueOnce([
          { transferPairId: 'p1', bankAccountId: 'card-a' }, { transferPairId: 'p2', bankAccountId: 'card-a' },
          { transferPairId: 'p3', bankAccountId: 'card-b' },
        ]);
      accountFind.mockResolvedValueOnce([acct('card-a', '9876'), acct('card-b', '1234')]);
      expect((await suggestLinksForTransaction(row({ description: desc }))).transfer)
        .toEqual({ accountId: 'card-b', count: 1, total: 3, reason: 'evidence' });
    });

    it('a date in the narration is not an account number', async () => {
      const desc = 'CC PAYMENT 05-06-2025 REF 778812';
      findMany
        .mockResolvedValueOnce([past({ description: desc, transferPairId: 'p1' }), past({ description: desc, transferPairId: 'p2' })])
        .mockResolvedValueOnce([
          { transferPairId: 'p1', bankAccountId: 'card-a' }, { transferPairId: 'p2', bankAccountId: 'card-b' },
        ]);
      accountFind.mockResolvedValueOnce([acct('card-a', '2025'), acct('card-b', '1234')]);
      expect((await suggestLinksForTransaction(row({ description: desc }))).transfer).toBeNull();

      // Nor are the 4 digits inside a longer number, nor an account number that is not 4 digits.
      findMany
        .mockResolvedValueOnce([past({ transferPairId: 'p1' })])
        .mockResolvedValueOnce([{ transferPairId: 'p1', bankAccountId: 'card-a' }]);
      accountFind.mockResolvedValueOnce([acct('card-a', '7788')]);
      expect((await suggestLinksForTransaction(row({ description: 'CC PAYMENT REF 778812 05 JUN 2025' }))).transfer).toBeNull();
      findMany
        .mockResolvedValueOnce([past({ transferPairId: 'p1' })])
        .mockResolvedValueOnce([{ transferPairId: 'p1', bankAccountId: 'card-a' }]);
      accountFind.mockResolvedValueOnce([acct('card-a', '12')]);
      expect((await suggestLinksForTransaction(row({ description: 'CC PAYMENT 12' }))).transfer).toBeNull();
    });

    it('two accounts both named in the description is no evidence', async () => {
      const desc = 'TRANSFER A/C XX1111 TO A/C XX2222';
      findMany
        .mockResolvedValueOnce([past({ description: desc, transferPairId: 'p1' }), past({ description: desc, transferPairId: 'p2' })])
        .mockResolvedValueOnce([
          { transferPairId: 'p1', bankAccountId: 'acc-a' }, { transferPairId: 'p2', bankAccountId: 'acc-b' },
        ]);
      accountFind.mockResolvedValueOnce([acct('acc-a', '1111'), acct('acc-b', '2222')]);
      expect((await suggestLinksForTransaction(row({ description: desc }))).transfer).toBeNull();
    });

    it.each([
      ['an amount', 'ATM WDL 1234.00 05JUN25'],
      ['a UPI handle', 'UPI-AMAZON PAY-1234@APL'],
      ['a reference number', 'UPI/512345678912/MERCHANT/1234'],
      ['a bare number', 'HDFCBANK CC PAYMENT 1234'],
    ])('four digits in %s are not an account number: only a masked or labelled one is', async (_l, desc) => {
      // card-b was used once; savings is the clear habit. Evidence must not override it.
      findMany
        .mockResolvedValueOnce([
          past({ description: desc, transferPairId: 'p1' }), past({ description: desc, transferPairId: 'p2' }),
          past({ description: desc, transferPairId: 'p3' }), past({ description: desc, transferPairId: 'p4' }),
        ])
        .mockResolvedValueOnce([
          { transferPairId: 'p1', bankAccountId: 'savings' }, { transferPairId: 'p2', bankAccountId: 'savings' },
          { transferPairId: 'p3', bankAccountId: 'savings' }, { transferPairId: 'p4', bankAccountId: 'card-b' },
        ]);
      accountFind.mockResolvedValueOnce([acct('savings', '5555'), acct('card-b', '1234')]);
      expect((await suggestLinksForTransaction(row({ description: desc }))).transfer)
        .toEqual({ accountId: 'savings', count: 3, total: 4, reason: 'usual' });
    });

    it.each([
      ['XX1234 JAN25', 'CC PAYMENT XX1234 JAN25'],
      ['a mask before a merchant word', 'POS 3 DECATHLON XX1234'],
      ['A/C with a date after it', 'HDFCBANK A/C XX1234/12.06.2025'],
      ['A/C NO.', 'NEFT TO A/C NO. 1234 HDFC'],
      ['a spaced card mask', 'HDFCBANK CARD NO 4375 XXXX XXXX 1234'],
      ['CARD', 'BILLPAY CARD 1234'],
      ['ENDING', 'CREDIT CARD ENDING 1234'],
    ])('a masked or labelled account number counts: %s', async (_l, desc) => {
      findMany
        .mockResolvedValueOnce([past({ description: desc, transferPairId: 'p1' }), past({ description: desc, transferPairId: 'p2' })])
        .mockResolvedValueOnce([
          { transferPairId: 'p1', bankAccountId: 'savings' }, { transferPairId: 'p2', bankAccountId: 'card-b' },
        ]);
      accountFind.mockResolvedValueOnce([acct('savings', '5555'), acct('card-b', '1234')]);
      expect((await suggestLinksForTransaction(row({ description: desc }))).transfer?.reason).toBe('evidence');
    });

    it('recency only looks at links made up to the row\'s own date', async () => {
      // Reconciling an old row: the three newest links (to a card opened since) came after it.
      const later = new Date('2027-02-01T00:00:00Z');
      findMany
        .mockResolvedValueOnce([
          past({ transferPairId: 'p0', date: later }), past({ transferPairId: 'p1', date: later }),
          past({ transferPairId: 'p2', date: later }), past({ transferPairId: 'p3' }),
          past({ transferPairId: 'p4' }), past({ transferPairId: 'p5' }),
        ])
        .mockResolvedValueOnce([
          { transferPairId: 'p0', bankAccountId: 'card-new' }, { transferPairId: 'p1', bankAccountId: 'card-new' },
          { transferPairId: 'p2', bankAccountId: 'card-new' }, { transferPairId: 'p3', bankAccountId: 'card-old' },
          { transferPairId: 'p4', bankAccountId: 'card-old' }, { transferPairId: 'p5', bankAccountId: 'card-old' },
        ]);
      accountFind.mockResolvedValueOnce([acct('card-new'), acct('card-old')]);
      expect((await suggestLinksForTransaction(row())).transfer)
        .toEqual({ accountId: 'card-old', count: 3, total: 6, reason: 'recent' });
    });

    it('after a switch to a new card, the last three payments decide', async () => {
      transfersTo('card-new', 'card-new', 'card-new', 'card-old', 'card-old', 'card-old', 'card-old');
      accountFind.mockResolvedValueOnce([acct('card-new'), acct('card-old')]);
      expect((await suggestLinksForTransaction(row())).transfer)
        .toEqual({ accountId: 'card-new', count: 3, total: 7, reason: 'recent' });
    });

    it('a closed old card does not stand in the way of the one still in use', async () => {
      transfersTo('card-new', 'card-new', 'card-old', 'card-old', 'card-old');
      accountFind.mockResolvedValueOnce([acct('card-new')]); // card-old is closed
      // card-new: 2 of 5 is no habit; the last three are not all card-new; card-old is not
      // offered. So nothing, and no pair of alternatives either.
      expect(await suggestLinksForTransaction(row())).toEqual(NONE);
    });

    it('a merchant split between two accounts gets no pick, but both are named', async () => {
      transfersTo('acc-a', 'acc-b', 'acc-a', 'acc-b', 'acc-b');
      accountFind.mockResolvedValueOnce([acct('acc-a'), acct('acc-b')]);
      expect(await suggestLinksForTransaction(row())).toEqual({
        ...NONE, alternatives: { ...NO_ALTERNATIVES, transfer: ['acc-b', 'acc-a'] },
      });
    });

    it('a clear leader still needs no runner-up that is a habit of its own', async () => {
      transfersTo('acc-a', 'acc-a', 'acc-b', 'acc-a', 'acc-a', 'acc-b');
      accountFind.mockResolvedValueOnce([acct('acc-a'), acct('acc-b')]);
      // 4 of 6 is a clear share, but acc-b's 2 are a habit too; the last three disagree.
      expect(await suggestLinksForTransaction(row())).toEqual({
        ...NONE, alternatives: { ...NO_ALTERNATIVES, transfer: ['acc-a', 'acc-b'] },
      });
    });

    it('a shop only sometimes paid by transfer gets neither a recent pick nor alternatives', async () => {
      transfersTo('acc-a', 'acc-a', 'acc-a', null, null, null, null, null, 'acc-b', 'acc-b');
      accountFind.mockResolvedValueOnce([acct('acc-a'), acct('acc-b')]);
      expect(await suggestLinksForTransaction(row())).toEqual(NONE);
    });
  });

  describe('SIPs and policies', () => {
    const sipRow = (id: string, monthlyAmount: string, bankAccountId: string | null = 'acc-1') =>
      ({ id, bankAccountId, monthlyAmount: new Prisma.Decimal(monthlyAmount) });
    const policyRow = (id: string, premiumAmount: string) => ({ id, premiumAmount: new Prisma.Decimal(premiumAmount) });

    it('offers the usual SIP and policy for an expense when they are the owner\'s and live', async () => {
      historyOf({ sipId: 's1', insurancePolicyId: 'p1' }, { sipId: 's1', insurancePolicyId: 'p1' });
      sipFind.mockResolvedValueOnce([sipRow('s1', '1000')]);
      policyFind.mockResolvedValueOnce([policyRow('p1', '9000')]);
      expect(await suggestLinksForTransaction(row())).toEqual({
        ...NONE,
        sip: { sipId: 's1', count: 2, total: 2, reason: 'usual' },
        policy: { insurancePolicyId: 'p1', count: 2, total: 2, reason: 'usual' },
      });
      // Only a live target: an ACTIVE SIP, a policy not ended by the row's date.
      expect(sipFind).toHaveBeenCalledWith({
        where: { id: { in: ['s1'] }, userId: 'u1', status: 'ACTIVE' },
        select: { id: true, bankAccountId: true, monthlyAmount: true },
      });
      expect(policyFind).toHaveBeenCalledWith({
        where: { id: { in: ['p1'] }, userId: 'u1', OR: [{ endDate: null }, { endDate: { gte: new Date('2026-12-01T10:00:00Z') } }] },
        select: { id: true, premiumAmount: true },
      });

      historyOf({ sipId: 's1' }, { sipId: 's1' });
      sipFind.mockResolvedValueOnce([sipRow('s1', '1000', null)]); // a SIP with no account fits any
      expect((await suggestLinksForTransaction(row())).sip).toEqual({ sipId: 's1', count: 2, total: 2, reason: 'usual' });
    });

    it('drops a SIP on another account, a missing SIP or policy, and offers neither on income', async () => {
      historyOf({ sipId: 's1', insurancePolicyId: 'p1' }, { sipId: 's1', insurancePolicyId: 'p1' });
      sipFind.mockResolvedValueOnce([sipRow('s1', '1000', 'acc-9')]);
      policyFind.mockResolvedValueOnce([]);
      expect(await suggestLinksForTransaction(row())).toEqual(NONE);

      historyOf({ sipId: 's1', insurancePolicyId: 'p1' }, { sipId: 's1', insurancePolicyId: 'p1' });
      expect(await suggestLinksForTransaction(row({ type: 'INCOME' }))).toEqual(NONE);
      expect(sipFind).toHaveBeenCalledTimes(1);
      expect(policyFind).toHaveBeenCalledTimes(1);
    });

    it('two SIPs on one platform: the instalment amount decides', async () => {
      historyOf({ sipId: 's1' }, { sipId: 's2' }, { sipId: 's1' }, { sipId: 's2' });
      sipFind.mockResolvedValueOnce([sipRow('s1', '500.00'), sipRow('s2', '2500.00')]);
      expect((await suggestLinksForTransaction(row({ amount: new Prisma.Decimal('500') }))).sip)
        .toEqual({ sipId: 's1', count: 2, total: 4, reason: 'evidence' });
    });

    it('two SIPs with the same instalment are no evidence; nor is a clubbed debit of both', async () => {
      historyOf({ sipId: 's1' }, { sipId: 's2' }, { sipId: 's1' }, { sipId: 's2' });
      sipFind.mockResolvedValueOnce([sipRow('s1', '500'), sipRow('s2', '500')]);
      expect(await suggestLinksForTransaction(row())).toEqual({
        ...NONE, alternatives: { ...NO_ALTERNATIVES, sip: ['s1', 's2'] },
      });

      // One BSE debit for both SIPs: 1,000 matches neither instalment.
      historyOf({ sipId: 's1' }, { sipId: 's2' }, { sipId: 's1' }, { sipId: 's2' });
      sipFind.mockResolvedValueOnce([sipRow('s1', '500'), sipRow('s2', '500')]);
      expect((await suggestLinksForTransaction(row({ amount: '1000' }))).sip).toBeNull();
    });

    it('a premium charged with GST matches no premium amount, and the usual policy still applies', async () => {
      historyOf({ insurancePolicyId: 'p1' }, { insurancePolicyId: 'p1' }, { insurancePolicyId: 'p2' });
      policyFind.mockResolvedValueOnce([policyRow('p1', '10000'), policyRow('p2', '25000')]);
      expect((await suggestLinksForTransaction(row({ amount: 11800 }))).policy)
        .toEqual({ insurancePolicyId: 'p1', count: 2, total: 3, reason: 'usual' });

      historyOf({ insurancePolicyId: 'p1' }, { insurancePolicyId: 'p1' }, { insurancePolicyId: 'p2' });
      policyFind.mockResolvedValueOnce([policyRow('p1', '10000'), policyRow('p2', '25000')]);
      expect((await suggestLinksForTransaction(row({ amount: '25000.00' }))).policy)
        .toEqual({ insurancePolicyId: 'p2', count: 1, total: 3, reason: 'evidence' });
    });
  });

  describe('holding links', () => {
    it('suggests the usual holding across all 5 kinds with live + ownership filters, and skips INCOME', async () => {
      // Investment
      historyOf({ investmentId: 'inv-1' }, { investmentId: 'inv-1' });
      invFind.mockResolvedValueOnce([{ id: 'inv-1' }]);
      expect(await suggestLinksForTransaction(row())).toEqual({
        ...NONE, asset: { kind: 'INVESTMENT', id: 'inv-1', count: 2, total: 2, reason: 'usual' },
      });
      expect(invFind).toHaveBeenCalledWith({ where: { id: { in: ['inv-1'] }, userId: 'u1' }, select: { id: true } });

      // Gold (soldAt: null)
      historyOf({ goldHoldingId: 'g-1' }, { goldHoldingId: 'g-1' });
      goldFind.mockResolvedValueOnce([{ id: 'g-1' }]);
      expect((await suggestLinksForTransaction(row())).asset).toEqual({
        kind: 'GOLD', id: 'g-1', count: 2, total: 2, reason: 'usual',
      });
      expect(goldFind).toHaveBeenCalledWith({ where: { id: { in: ['g-1'] }, userId: 'u1', soldAt: null }, select: { id: true } });

      // RealEstate (soldAt: null + owner/co-owner OR)
      historyOf({ realEstateId: 're-1' }, { realEstateId: 're-1' });
      propFind.mockResolvedValueOnce([{ id: 're-1' }]);
      expect((await suggestLinksForTransaction(row())).asset).toEqual({
        kind: 'REAL_ESTATE', id: 're-1', count: 2, total: 2, reason: 'usual',
      });
      expect(propFind).toHaveBeenCalledWith({
        where: { id: { in: ['re-1'] }, soldAt: null, OR: [{ userId: 'u1' }, { owners: { some: { userId: 'u1' } } }] },
        select: { id: true },
      });

      // Closed/matured/sold holding returns empty from DB -> dropped
      historyOf({ fixedDepositId: 'fd-old' }, { fixedDepositId: 'fd-old' });
      fdFind.mockResolvedValueOnce([]);
      expect(await suggestLinksForTransaction(row())).toEqual(NONE);

      // INCOME also receives holding suggestions (for repeated redemptions/maturities),
      // while principal/instalment amount evidence stays EXPENSE-only.
      historyOf({ investmentId: 'inv-1' }, { investmentId: 'inv-1' });
      invFind.mockResolvedValueOnce([{ id: 'inv-1' }]);
      expect((await suggestLinksForTransaction(row({ type: 'INCOME' }))).asset).toEqual({
        kind: 'INVESTMENT', id: 'inv-1', count: 2, total: 2, reason: 'usual',
      });
      expect(invFind).toHaveBeenCalledTimes(2);

      // INCOME amount matching FD principal does not trigger evidence
      historyOf({ fixedDepositId: 'fd-1' }, { fixedDepositId: 'fd-2' });
      fdFind.mockResolvedValueOnce([
        { id: 'fd-1', principalAmount: new Prisma.Decimal('100000') },
        { id: 'fd-2', principalAmount: new Prisma.Decimal('250000') },
      ]);
      expect((await suggestLinksForTransaction(row({ type: 'INCOME', amount: 250000 }))).asset).toBeNull();
    });

    it('uses RD monthlyInstallment and FD principalAmount as evidence, rejecting ties', async () => {
      // RD instalment evidence decides among two active RDs
      historyOf({ recurringDepositId: 'rd-1' }, { recurringDepositId: 'rd-2' }, { recurringDepositId: 'rd-1' }, { recurringDepositId: 'rd-2' });
      rdFind.mockResolvedValueOnce([
        { id: 'rd-1', monthlyInstallment: new Prisma.Decimal('5000.00') },
        { id: 'rd-2', monthlyInstallment: new Prisma.Decimal('10000.00') },
      ]);
      expect((await suggestLinksForTransaction(row({ amount: '5000' }))).asset).toEqual({
        kind: 'RECURRING_DEPOSIT', id: 'rd-1', count: 2, total: 4, reason: 'evidence',
      });
      expect(rdFind).toHaveBeenCalledWith({
        where: { id: { in: ['rd-1', 'rd-2'] }, userId: 'u1', status: 'ACTIVE' },
        select: { id: true, monthlyInstallment: true },
      });

      // FD principal evidence picks the matching FD even with a single vote
      historyOf({ fixedDepositId: 'fd-1' }, { fixedDepositId: 'fd-1' }, { fixedDepositId: 'fd-2' });
      fdFind.mockResolvedValueOnce([
        { id: 'fd-1', principalAmount: new Prisma.Decimal('100000') },
        { id: 'fd-2', principalAmount: new Prisma.Decimal('250000') },
      ]);
      expect((await suggestLinksForTransaction(row({ amount: 250000 }))).asset).toEqual({
        kind: 'FIXED_DEPOSIT', id: 'fd-2', count: 1, total: 3, reason: 'evidence',
      });
      expect(fdFind).toHaveBeenCalledWith({
        where: { id: { in: ['fd-1', 'fd-2'] }, userId: 'u1', status: 'ACTIVE' },
        select: { id: true, principalAmount: true },
      });

      // Equal-amount RD + FD tie is no evidence -> returns both in alternatives.asset
      historyOf({ recurringDepositId: 'rd-1' }, { fixedDepositId: 'fd-1' }, { recurringDepositId: 'rd-1' }, { fixedDepositId: 'fd-1' });
      rdFind.mockResolvedValueOnce([{ id: 'rd-1', monthlyInstallment: new Prisma.Decimal('10000') }]);
      fdFind.mockResolvedValueOnce([{ id: 'fd-1', principalAmount: new Prisma.Decimal('10000') }]);
      expect(await suggestLinksForTransaction(row({ amount: '10000' }))).toEqual({
        ...NONE,
        alternatives: {
          ...NO_ALTERNATIVES,
          asset: [{ kind: 'RECURRING_DEPOSIT', id: 'rd-1' }, { kind: 'FIXED_DEPOSIT', id: 'fd-1' }],
        },
      });
    });

    it('supports recent-run holding suggestions', async () => {
      const older = new Date('2026-01-01T00:00:00Z');
      const newer = new Date('2026-05-01T00:00:00Z');
      historyOf(
        { goldHoldingId: 'g-2', date: newer },
        { goldHoldingId: 'g-2', date: newer },
        { goldHoldingId: 'g-2', date: newer },
        { investmentId: 'inv-1', date: older },
        { investmentId: 'inv-1', date: older },
      );
      goldFind.mockResolvedValueOnce([{ id: 'g-2' }]);
      invFind.mockResolvedValueOnce([{ id: 'inv-1' }]);
      expect((await suggestLinksForTransaction(row())).asset).toEqual({
        kind: 'GOLD', id: 'g-2', count: 3, total: 5, reason: 'recent',
      });
    });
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

describe('one-sided transfer merchant habit suppresses stale category memory', () => {
  it('sets hasTransferHabit when a merchant is predominantly one-sided transfers and skips category memory', async () => {
    findMany
      .mockResolvedValueOnce([
        past({ id: 't1', transferPairId: 'p1' }),
        past({ id: 't2', transferPairId: 'p2' }),
        past({ id: 't3', transferPairId: 'p3' }),
      ])
      .mockResolvedValueOnce([]); // 0 sibling legs (one-sided transfers)

    const out = await suggestForNewTransaction('u1', { type: 'EXPENSE', description: SWIGGY });
    expect(out.categoryId).toBeNull();
    expect(out.categorySource).toBeNull();
    expect(learnMerchantCategories).not.toHaveBeenCalled();
  });
});
