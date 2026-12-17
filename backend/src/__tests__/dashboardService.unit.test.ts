/**
 * Unit tests for dashboardService.ts
 *
 * dashboardService uses:
 * - default import `prisma from '../config/prisma'`
 * - named import from './recurringService' (generateDueRecurringTransactions)
 * - utils from financialYear (not mocked — run as real with fake system time)
 *
 * $queryRaw is included in the vi.mock factory via the prismaObj literal
 * (setting it inside the factory is required for ESM mock hoisting safety).
 *
 * Fake timers are used in getUpcomingAlerts tests, scoped to their own
 * describe block with beforeAll/afterAll to avoid leaking timer state.
 * Anchored at 2025-04-15T12:00:00.000Z (April 15, 2025, noon UTC).
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';

vi.mock('../config/prisma', () => {
  const prismaObj: Record<string, any> = {
    // raw SQL — must be in factory for ESM hoisting safety
    $queryRaw: vi.fn().mockResolvedValue([]),
    transaction: {
      aggregate: vi.fn(),
      groupBy: vi.fn(),
      findMany: vi.fn(),
    },
    bankAccount: { findMany: vi.fn() },
    fixedDeposit: { findMany: vi.fn() },
    recurringDeposit: { findMany: vi.fn() },
    investment: { findMany: vi.fn() },
    goldHolding: { findMany: vi.fn() },
    realEstate: { findMany: vi.fn() },
    exchangeRate: { findMany: vi.fn() },
    loan: { findMany: vi.fn(), aggregate: vi.fn(), groupBy: vi.fn() },
    netWorthSnapshot: { upsert: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
    user: { findMany: vi.fn() },
    category: { findMany: vi.fn() },
    sIP: { findMany: vi.fn() },
    sIPTransaction: { findMany: vi.fn() },
    insurancePolicy: { findMany: vi.fn() },
    advanceTaxEvent: { findMany: vi.fn() },
    taxProfile: { findUnique: vi.fn(), findMany: vi.fn() },
    capitalGainEntry: { findMany: vi.fn() },
    otherSourceIncome: { findMany: vi.fn() },
    housePropertyDetail: { findMany: vi.fn() },
    subscription: { findMany: vi.fn() },
    // Assets not already represented by a RealEstate or GoldHolding row.
    asset: { findMany: vi.fn() },
    budget: { findMany: vi.fn() },
    recurringRule: { findMany: vi.fn() },
  };
  return { default: prismaObj, prisma: prismaObj };
});

vi.mock('../services/recurringService', () => ({
  generateDueRecurringTransactions: vi.fn().mockResolvedValue({ created: 0, errors: [] }),
}));

import prisma from '../config/prisma';
import { generateDueRecurringTransactions } from '../services/recurringService';
import { getFYRange, getPreviousFY } from '../utils/financialYear';
import {
  getDashboardSummary,
  getCashflow,
  getUpcomingAlerts,
  computeNetWorthStatement,
  computeTotalLiabilities,
  upsertNetWorthSnapshot,
  getProfitAndLoss,
  getNetWorthHistory,
  getTrialBalance,
} from '../services/dashboardService';

const txMock = (prisma as any).transaction;
const bankMock = (prisma as any).bankAccount;
const fdMock = (prisma as any).fixedDeposit;
const rdMock = (prisma as any).recurringDeposit;
const invMock = (prisma as any).investment;
const goldMock = (prisma as any).goldHolding;
const reMock = (prisma as any).realEstate;
const fxMock = (prisma as any).exchangeRate;
const loanMock = (prisma as any).loan;
const snapshotMock = (prisma as any).netWorthSnapshot;
const userMock = (prisma as any).user;
const catMock = (prisma as any).category;
const sipMock = (prisma as any).sIP;
const insMock = (prisma as any).insurancePolicy;
const taxEventMock = (prisma as any).advanceTaxEvent;
const subscriptionMock = (prisma as any).subscription;
const assetMock = (prisma as any).asset;
const budgetMock = (prisma as any).budget;
const queryRawMock = (prisma as any).$queryRaw as ReturnType<typeof vi.fn>;
const generateRecurringMock = generateDueRecurringTransactions as ReturnType<typeof vi.fn>;

const ZERO_AGGREGATE = { _sum: { amount: null } };
const ZERO_LOAN_AGGREGATE = { _sum: { outstandingBalance: null } };

function resetAllMocks() {
  vi.clearAllMocks();
  queryRawMock.mockResolvedValue([]);
  txMock.aggregate.mockResolvedValue(ZERO_AGGREGATE);
  txMock.groupBy.mockResolvedValue([]);
  txMock.findMany.mockResolvedValue([]);
  bankMock.findMany.mockResolvedValue([]);
  fdMock.findMany.mockResolvedValue([]);
  rdMock.findMany.mockResolvedValue([]);
  invMock.findMany.mockResolvedValue([]);
  goldMock.findMany.mockResolvedValue([]);
  reMock.findMany.mockResolvedValue([]);
  fxMock.findMany.mockResolvedValue([]);
  loanMock.findMany.mockResolvedValue([]);
  loanMock.aggregate.mockResolvedValue(ZERO_LOAN_AGGREGATE);
  loanMock.groupBy.mockResolvedValue([]);
  loanMock.findMany.mockResolvedValue([]);
  snapshotMock.upsert.mockResolvedValue({});
  snapshotMock.findMany.mockResolvedValue([]);
  snapshotMock.findFirst.mockResolvedValue(null);
  userMock.findMany.mockResolvedValue([]);
  catMock.findMany.mockResolvedValue([]);
  sipMock.findMany.mockResolvedValue([]);
  insMock.findMany.mockResolvedValue([]);
  taxEventMock.findMany.mockResolvedValue([]);
  (prisma as any).taxProfile.findMany.mockResolvedValue([]);
  (prisma as any).taxProfile.findUnique.mockResolvedValue(null);
  (prisma as any).capitalGainEntry.findMany.mockResolvedValue([]);
  (prisma as any).otherSourceIncome.findMany.mockResolvedValue([]);
  (prisma as any).housePropertyDetail.findMany.mockResolvedValue([]);
  subscriptionMock.findMany.mockResolvedValue([]);
  assetMock.findMany.mockResolvedValue([]);
  budgetMock.findMany.mockResolvedValue([]);
  (prisma as any).recurringRule.findMany.mockResolvedValue([]);
  (prisma as any).sIPTransaction.findMany.mockResolvedValue([]);
}

beforeEach(resetAllMocks);

// ─────────────────────────────────────────────────────────────────────────────
// getDashboardSummary
// ─────────────────────────────────────────────────────────────────────────────

describe('getDashboardSummary', () => {
  it('MEMBER role: calls generateDueRecurringTransactions for that user', async () => {
    await getDashboardSummary('u1', 'MEMBER');
    expect(generateRecurringMock).toHaveBeenCalledWith('u1');
  });

  it('ADMIN role: does NOT call generateDueRecurringTransactions', async () => {
    await getDashboardSummary('admin-1', 'ADMIN');
    expect(generateRecurringMock).not.toHaveBeenCalled();
  });

  it('returns expected shape with fyYear, netWorth, totalIncome, totalExpense, savingsRate', async () => {
    txMock.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 100000 } }) // current income
      .mockResolvedValueOnce({ _sum: { amount: 60000 } })  // current expense
      .mockResolvedValueOnce({ _sum: { amount: 0 } });     // current refunds
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r.fyYear).toBe('2025-26');
    expect(r.totalIncome).toBe(100000);
    expect(r.totalExpense).toBe(60000);
    expect(r.savingsRate).toBe(40); // (100000-60000)/100000 * 100
  });

  it('ADMIN with targetUserId: scopes queries to targetUserId, no recurring generation', async () => {
    await getDashboardSummary('admin-1', 'ADMIN', undefined, 'u2');
    expect(generateRecurringMock).not.toHaveBeenCalled();
    // effectiveUserId = 'u2', transaction.aggregate should have been called
    expect(txMock.aggregate).toHaveBeenCalled();
  });

  it('ADMIN without targetUserId: effectiveUserId = undefined (family-wide queries)', async () => {
    // No error expected — family-wide means userFilter is empty
    await getDashboardSummary('admin-1', 'ADMIN');
    expect(generateRecurringMock).not.toHaveBeenCalled();
  });

  it('recurring generation failure is swallowed — summary still resolves', async () => {
    generateRecurringMock.mockRejectedValue(new Error('RD generation crashed'));
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r).toBeDefined(); // did not throw
    expect(r.fyYear).toBeDefined();
  });

  it('non-Error recurring failure is swallowed — raw value logged (line 12 instanceof false branch)', async () => {
    generateRecurringMock.mockRejectedValue('service unavailable'); // not an Error instance
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r).toBeDefined(); // still resolves
  });

  it('zero income → savingsRate = 0 (no division by zero)', async () => {
    // all aggregates return zero
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r.savingsRate).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getDashboardSummary — "vs last FY" via a real netWorthSnapshot anchor
// ─────────────────────────────────────────────────────────────────────────────

describe('getDashboardSummary — net worth vs last FY (anchor snapshot)', () => {
  it('MEMBER: uses the anchor snapshot found before FY start to compute netWorthChangePct', async () => {
    // totalAssets/totalLiabilities all default to 0 via resetAllMocks -> netWorth = 0.
    snapshotMock.findFirst.mockResolvedValue({ netWorth: 80 });
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r.netWorthChange).toBe(-80);
    expect(r.netWorthChangePct).toBe(-100);
  });

  it('ADMIN with targetUserId: queries the anchor scoped to that member, not the requester', async () => {
    snapshotMock.findFirst.mockResolvedValue({ netWorth: 50 });
    await getDashboardSummary('admin-1', 'ADMIN', '2025-26', 'u2');
    expect(snapshotMock.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'u2' }),
    }));
  });

  it('excludes a snapshot dated exactly at FY start — lt, not lte (the plan-challenger must_fix case), and bounds the lower end to the previous FY', async () => {
    await getDashboardSummary('u1', 'MEMBER', '2025-26');
    const call = snapshotMock.findFirst.mock.calls[0][0];
    const { start } = getFYRange('2025-26');
    const { start: prevStart } = getFYRange(getPreviousFY('2025-26'));
    expect(call.where.snapshotDate).toEqual({ gte: prevStart, lt: start });
    expect(call.where.snapshotDate).not.toHaveProperty('lte');
  });

  it('a snapshot older than the previous FY (a multi-year gap) is NOT used as the "vs last FY" anchor', async () => {
    // Prisma's `gte: previousRange.start` in the where clause is what excludes this
    // in production; mocked findFirst here just proves the summary doesn't fabricate
    // a comparison when the (mocked) lookup correctly finds nothing in-window.
    snapshotMock.findFirst.mockResolvedValue(null);
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r.netWorthChangePct).toBeUndefined();
  });

  it('orders by snapshotDate desc, so the CLOSEST prior snapshot wins', async () => {
    await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(snapshotMock.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { snapshotDate: 'desc' } }),
    );
  });

  it('no anchor snapshot (new user): netWorthChange/netWorthChangePct are undefined, not 0 or NaN', async () => {
    snapshotMock.findFirst.mockResolvedValue(null);
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r.netWorthChange).toBeUndefined();
    expect(r.netWorthChangePct).toBeUndefined();
  });

  it('anchor netWorth is exactly 0: undefined, not a false 0% "no change"', async () => {
    snapshotMock.findFirst.mockResolvedValue({ netWorth: 0 });
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r.netWorthChange).toBeUndefined();
    expect(r.netWorthChangePct).toBeUndefined();
  });

  it('anchor netWorth is null (nullable column): treated as no valid anchor', async () => {
    snapshotMock.findFirst.mockResolvedValue({ netWorth: null });
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r.netWorthChange).toBeUndefined();
    expect(r.netWorthChangePct).toBeUndefined();
  });

  it('family-wide ADMIN (no targetUserId): skips the anchor query entirely — no per-family snapshot concept', async () => {
    const r = await getDashboardSummary('admin-1', 'ADMIN');
    expect(snapshotMock.findFirst).not.toHaveBeenCalled();
    expect(r.netWorthChange).toBeUndefined();
    expect(r.netWorthChangePct).toBeUndefined();
  });

  it('anchor netWorth arrives as a Prisma Decimal-shaped string — coerced to Number', async () => {
    snapshotMock.findFirst.mockResolvedValue({ netWorth: '25' as any });
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r.netWorthChange).toBe(-25);
    expect(typeof r.netWorthChangePct).toBe('number');
  });

  it('a negative anchor (net worth was in debt) does not invert the trend sign', async () => {
    // netWorth is 0 by default (resetAllMocks zeroes every financial query) — going
    // from -100000 (net debt) to 0 is a genuine IMPROVEMENT and must read as
    // positive, not negative just because the anchor itself was negative (dividing
    // by the signed anchor instead of its magnitude would flip this to -100%).
    snapshotMock.findFirst.mockResolvedValue({ netWorth: -100000 });
    const r = await getDashboardSummary('u1', 'MEMBER', '2025-26');
    expect(r.netWorthChange).toBe(100000);
    expect(r.netWorthChangePct).toBe(100);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getCashflow
// ─────────────────────────────────────────────────────────────────────────────

// Transaction.date is `timestamp without time zone` holding UTC (a calendar date is
// stored at 00:00Z). `date AT TIME ZONE 'Asia/Kolkata'` reads that as IST wall time,
// i.e. 18:30Z the day before, which moved everything dated the 1st into the previous
// month (1 April salary landed in next March's bar). The value must be tagged UTC
// first, matching fyMonthIndex in utils/refundReporting.ts.
describe('monthly SQL buckets read the stored date as UTC, then convert to IST', () => {
  const sqlOf = (): string => queryRawMock.mock.calls
    .map((c) => (Array.isArray(c[0]) ? (c[0] as string[]).join('?') : String(c[0])))
    .join('\n');

  it.each([
    ['getCashflow', () => getCashflow('u1', 'MEMBER', '2025-26')],
    ['getProfitAndLoss', () => getProfitAndLoss('u1', 'MEMBER', '2025-26')],
  ])('%s', async (_name, run) => {
    queryRawMock.mockClear();
    await run();
    const sql = sqlOf();
    expect(sql).toMatch(/EXTRACT\(MONTH FROM \(date AT TIME ZONE 'UTC'\) AT TIME ZONE 'Asia\/Kolkata'\)/);
    expect(sql).not.toMatch(/FROM date AT TIME ZONE 'Asia\/Kolkata'/);
  });
});

describe('getCashflow', () => {
  it('returns 12-element array (one per month, Apr to Mar)', async () => {
    const r = await getCashflow('u1', 'MEMBER', '2025-26');
    expect(r).toHaveLength(12);
    expect(r[0].month).toBe('Apr');
    expect(r[11].month).toBe('Mar');
  });

  it('fills zeros for months with no data', async () => {
    queryRawMock.mockResolvedValue([]); // no rows
    const r = await getCashflow('u1', 'MEMBER', '2025-26');
    r.forEach((m) => {
      expect(m.income).toBe(0);
      expect(m.expense).toBe(0);
      expect(m.net).toBe(0);
    });
  });

  it('populates correct month when $queryRaw returns a row', async () => {
    // April 2025 = month 4, year 2025 (FY 2025-26 starts Apr)
    queryRawMock.mockResolvedValue([{ month: 4, year: 2025, income: 50000, expense: 30000 }]);
    const r = await getCashflow('u1', 'MEMBER', '2025-26');
    const april = r.find((m) => m.month === 'Apr')!;
    expect(april.income).toBe(50000);
    expect(april.expense).toBe(30000);
    expect(april.net).toBe(20000);
    // Other months stay zero
    const may = r.find((m) => m.month === 'May')!;
    expect(may.income).toBe(0);
  });

  it('resolves income category names, falling back to Uncategorized', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([]) // expense
      .mockResolvedValueOnce([
        { categoryId: 'cat-sal', _sum: { amount: 90000 } },
        { categoryId: 'cat-gone', _sum: { amount: 5000 } }, // id has no Category row
        { categoryId: null, _sum: { amount: 1000 } },
      ]);
    catMock.findMany.mockResolvedValue([{ id: 'cat-sal', name: 'Salary' }]);
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    const byName = Object.fromEntries(r.incomeCategories.map((c: any) => [c.categoryName, c.total]));
    expect(byName['Salary']).toBe(90000);
    // Both the dangling id and the null id collapse onto the Uncategorized label.
    expect(r.incomeCategories.filter((c: any) => c.categoryName === 'Uncategorized')).toHaveLength(2);
  });

  it('treats a null income _sum.amount as zero', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ categoryId: 'cat-sal', _sum: { amount: null } }]);
    catMock.findMany.mockResolvedValue([{ id: 'cat-sal', name: 'Salary' }]);
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.incomeCategories[0].total).toBe(0);
  });

  it('merges per-user rows that share a category into one total', async () => {
    // getNetExpenseByUserCategory keys its map by `userId:categoryId`, so the same
    // category spent on by two members arrives as two entries that must be summed.
    txMock.groupBy
      .mockResolvedValueOnce([
        { userId: 'u1', categoryId: 'cat-1', _sum: { amount: 5000 } },
        { userId: 'u2', categoryId: 'cat-1', _sum: { amount: 3000 } },
      ])
      .mockResolvedValueOnce([]);
    catMock.findMany.mockResolvedValue([{ id: 'cat-1', name: 'Food' }]);
    const r = await getProfitAndLoss('admin-1', 'ADMIN', '2025-26');
    const food = r.expenseCategories.filter((c: any) => c.categoryName === 'Food');
    expect(food).toHaveLength(1);
    expect(food[0].total).toBe(8000);
  });

  it('ADMIN with targetUserId does not throw', async () => {
    await expect(getCashflow('admin-1', 'ADMIN', undefined, 'u2')).resolves.toHaveLength(12);
  });

  it('ADMIN without targetUserId: effectiveUserId=undefined → Prisma.empty branch (line 78 false branch)', async () => {
    await expect(getCashflow('admin-1', 'ADMIN')).resolves.toHaveLength(12);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getNetWorthHistory
// ─────────────────────────────────────────────────────────────────────────────

describe('getNetWorthHistory', () => {
  it('queries netWorthSnapshot with userId, take 24, orderBy asc', async () => {
    await getNetWorthHistory('u1');
    expect(snapshotMock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1' },
        take: 24,
        orderBy: { snapshotDate: 'asc' },
      }),
    );
  });

  it('returns snapshot list', async () => {
    snapshotMock.findMany.mockResolvedValue([{ snapshotDate: new Date('2025-04-01'), netWorth: 1000000 }]);
    const r = await getNetWorthHistory('u1');
    expect(r).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// computeNetWorthStatement
// ─────────────────────────────────────────────────────────────────────────────

describe('computeNetWorthStatement', () => {
  it('returns zero netWorth when all assets and loans are zero', async () => {
    const r = await computeNetWorthStatement('u1');
    expect(r.netWorth).toBe(0);
    expect(r.totalAssets).toBe(0);
    expect(r.totalLiabilities).toBe(0);
  });

  // ── Sold assets ─────────────────────────────────────────────────────────────
  // Nothing filtered goldHolding/realEstate/asset by any status before this — the ONLY
  // removal mechanism was hard delete. A sold item is a PERMANENT record kept on the
  // row (recordRealEstateSale etc.), not a delete, so it would still count here unless
  // explicitly excluded. A mocked findMany does not actually filter, so these assert the
  // WHERE clause shape — the thing that makes the real exclusion happen.

  it('excludes sold rows from every asset-holding query — goldHolding, asset, realEstate', async () => {
    await computeNetWorthStatement('u1');
    expect(goldMock.findMany.mock.calls[0][0].where).toMatchObject({ soldAt: null });
    expect(assetMock.findMany.mock.calls[0][0].where).toMatchObject({ soldAt: null });
    expect(reMock.findMany.mock.calls[0][0].where).toMatchObject({ soldAt: null });
  });

  it('includes bank balance in totalAssets', async () => {
    bankMock.findMany.mockResolvedValue([{ bankName: 'HDFC', accountNumberLast4: '1234', accountType: 'SAVINGS', currentBalance: 100000 }]);
    const r = await computeNetWorthStatement('u1');
    expect(r.assets.bankBalances).toBe(100000);
    expect(r.totalAssets).toBe(100000);
    expect(r.netWorth).toBe(100000);
  });

  it('exposes bankAccounts as top-level array with individual account details', async () => {
    bankMock.findMany.mockResolvedValue([
      { bankName: 'HDFC', accountNumberLast4: '1234', accountType: 'SAVINGS', currentBalance: 60000 },
      { bankName: 'SBI', accountNumberLast4: null, accountType: 'CURRENT', currentBalance: 40000 },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.bankAccounts).toHaveLength(2);
    expect(r.bankAccounts[0]).toEqual({ bankName: 'HDFC', accountNumberLast4: '1234', accountType: 'SAVINGS', currentBalance: 60000 });
    expect(r.bankAccounts[1]).toEqual({ bankName: 'SBI', accountNumberLast4: null, accountType: 'CURRENT', currentBalance: 40000 });
    // bankBalances aggregate stays in assets for snapshot compatibility
    expect(r.assets.bankBalances).toBe(100000);
    // bankAccounts must NOT appear inside assets
    expect((r.assets as any).bankAccounts).toBeUndefined();
  });

  // ── Credit cards ────────────────────────────────────────────────────────────
  // Card balances were summed into `bankBalances` on the asset side, so a card you owed
  // on showed as a negative bank balance: the cash figure was understated by the debt and
  // the debt appeared under no liability line.

  it('reports what is owed on a card as a liability, not as negative cash', async () => {
    bankMock.findMany.mockResolvedValue([
      { bankName: 'HDFC', accountNumberLast4: '1234', accountType: 'SAVINGS', currentBalance: 100000 },
      { bankName: 'ICICI', accountNumberLast4: '7740', accountType: 'CREDIT_CARD', currentBalance: -6547 },
    ]);
    const r = await computeNetWorthStatement('u1');

    expect(r.assets.bankBalances).toBe(100000);   // cash, undiminished by card debt
    expect(r.creditCardDebt).toBe(6547);
    expect(r.totalAssets).toBe(100000);
    expect(r.totalLiabilities).toBe(6547);
  });

  it('leaves the net worth total unchanged by the split', async () => {
    // The whole point: a card at -6547 previously reduced assets by 6547, which nets the
    // same as raising liabilities by 6547. Only the breakdown should move.
    bankMock.findMany.mockResolvedValue([
      { bankName: 'HDFC', accountNumberLast4: '1234', accountType: 'SAVINGS', currentBalance: 100000 },
      { bankName: 'ICICI', accountNumberLast4: '7740', accountType: 'CREDIT_CARD', currentBalance: -6547 },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.netWorth).toBe(93453);
  });

  it('keeps cards out of the bank account list', async () => {
    bankMock.findMany.mockResolvedValue([
      { bankName: 'HDFC', accountNumberLast4: '1234', accountType: 'SAVINGS', currentBalance: 100000 },
      { bankName: 'ICICI', accountNumberLast4: '7740', accountType: 'CREDIT_CARD', currentBalance: -6547 },
    ]);
    const r = await computeNetWorthStatement('u1');

    expect(r.bankAccounts.map((a: any) => a.accountType)).toEqual(['SAVINGS']);
    expect(r.creditCardAccounts).toHaveLength(1);
    expect(r.creditCardAccounts[0].bankName).toBe('ICICI');
  });

  it('treats a positive card balance as a genuine credit, not a liability', async () => {
    // An overpaid card really is money owed TO you. It must not become a negative
    // liability, which would inflate net worth twice over.
    bankMock.findMany.mockResolvedValue([
      { bankName: 'HDFC', accountNumberLast4: '7740', accountType: 'CREDIT_CARD', currentBalance: 6547 },
    ]);
    const r = await computeNetWorthStatement('u1');

    expect(r.creditCardDebt).toBe(0);
    expect(r.totalAssets).toBe(6547);
    expect(r.netWorth).toBe(6547);
  });

  it('separates loans from card debt so the snapshot column keeps its meaning', async () => {
    bankMock.findMany.mockResolvedValue([
      { bankName: 'ICICI', accountNumberLast4: '7740', accountType: 'CREDIT_CARD', currentBalance: -5000 },
    ]);
    loanMock.findMany.mockResolvedValue([
      { loanType: 'HOME', outstandingBalance: 200000, userId: 'u1', owners: [] },
    ]);
    const r = await computeNetWorthStatement('u1');

    expect(r.totalLoans).toBe(200000);        // what the `loans` snapshot column stores
    expect(r.creditCardDebt).toBe(5000);
    expect(r.totalLiabilities).toBe(205000);
  });

  it('does not let one card\'s credit balance cancel another\'s debt', async () => {
    // Family-wide, a member sitting on a credit balance made another member's card debt
    // vanish: the signed sum netted to positive and reported nothing owed.
    bankMock.findMany.mockResolvedValue([
      { bankName: 'HDFC', accountNumberLast4: '7740', accountType: 'CREDIT_CARD', currentBalance: 6547 },
      { bankName: 'ICICI', accountNumberLast4: '2003', accountType: 'CREDIT_CARD', currentBalance: -299 },
    ]);
    const r = await computeNetWorthStatement();

    expect(r.creditCardDebt).toBe(299);
    expect(r.totalAssets).toBe(6547);
    expect(r.netWorth).toBe(6248);
  });

  it('includes loan outstanding balance in totalLiabilities', async () => {
    loanMock.findMany.mockResolvedValue([
      { loanType: 'HOME', outstandingBalance: 500000, userId: 'u1', owners: [] },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.totalLiabilities).toBe(500000);
    expect(r.netWorth).toBe(-500000);
  });

  it('breaks down liabilities by loanType', async () => {
    loanMock.findMany.mockResolvedValue([
      { loanType: 'HOME', outstandingBalance: 4000000, userId: 'u1', owners: [] },
      { loanType: 'AUTO', outstandingBalance: 200000, userId: 'u1', owners: [] },
      { loanType: 'PERSONAL', outstandingBalance: 100000, userId: 'u1', owners: [] },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.liabilities).toEqual({ HOME: 4000000, AUTO: 200000, PERSONAL: 100000 });
    expect(r.totalLiabilities).toBe(4300000);
  });

  it('excludes zero-balance loan types from liabilities', async () => {
    loanMock.findMany.mockResolvedValue([
      { loanType: 'HOME', outstandingBalance: 500000, userId: 'u1', owners: [] },
      { loanType: 'PERSONAL', outstandingBalance: 0, userId: 'u1', owners: [] },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.liabilities).toEqual({ HOME: 500000 });
    expect(r.totalLiabilities).toBe(500000);
  });

  it('returns empty liabilities object when no active loans', async () => {
    const r = await computeNetWorthStatement('u1');
    expect(r.liabilities).toEqual({});
    expect(r.totalLiabilities).toBe(0);
  });

  it('applies exchange rate for non-INR investments', async () => {
    invMock.findMany.mockResolvedValue([{ name: 'Apple', type: 'STOCKS_FOREIGN', unitsOrQuantity: 10, purchasePricePerUnit: 80, purchaseExchangeRate: 80, currentPricePerUnit: 100, currency: 'USD' }]);
    fxMock.findMany.mockResolvedValue([{ fromCurrency: 'USD', toCurrency: 'INR', rate: 84 }]);
    const r = await computeNetWorthStatement('u1');
    // currentValue aggregate: 10 * 100 * 84 = 84000
    expect(r.assets.investments).toBe(84000);
  });

  it('INR investment uses rate=1 (no FX lookup needed)', async () => {
    invMock.findMany.mockResolvedValue([{ name: 'Nifty 50', type: 'MUTUAL_FUND', unitsOrQuantity: 5, purchasePricePerUnit: 180, purchaseExchangeRate: null, currentPricePerUnit: 200, currency: 'INR' }]);
    const r = await computeNetWorthStatement('u1');
    expect(r.assets.investments).toBe(1000); // 5 * 200 * 1
  });

  it('values each FD at principal plus interest earned so far, and totals the lines', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T00:00:00Z'));
    try {
      fdMock.findMany.mockResolvedValue([
        // Cumulative, half way: grows (₹1,12,628.46, the figure both fdValueOn copies pin).
        { bankName: 'SBI', principalAmount: 100000, maturityAmount: 117166.59, interestRate: 8,
          interestPayoutType: 'CUMULATIVE', startDate: new Date('2025-04-01T00:00:00Z'), maturityDate: new Date('2027-04-01T00:00:00Z') },
        // Pays interest out: stays at principal, though its maturityAmount includes the interest.
        { bankName: 'HDFC', principalAmount: 140000, maturityAmount: 162400, interestRate: 8,
          interestPayoutType: 'QUARTERLY', startDate: new Date('2025-04-01T00:00:00Z'), maturityDate: new Date('2027-04-01T00:00:00Z') },
      ]);
      const r = await computeNetWorthStatement('u1');
      expect(r.fdItems).toEqual([
        { bankName: 'HDFC', amount: 140000 },
        { bankName: 'SBI', amount: 112628.46 },
      ]);
      // The lines add up to the total: no principal-vs-maturity mismatch.
      expect(r.assets.fixedDeposits).toBeCloseTo(252628.46, 2);
      expect((r.assets as any).fdItems).toBeUndefined();
      expect(fdMock.findMany).toHaveBeenCalledWith(expect.objectContaining({
        // Matured, broken and closed FDs are not part of net worth.
        where: expect.objectContaining({ status: 'ACTIVE' }),
        select: expect.objectContaining({
          interestRate: true, interestPayoutType: true, startDate: true, maturityDate: true, maturityAmount: true,
        }),
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('exposes rdItems as top-level array with totalDeposited as amount', async () => {
    rdMock.findMany.mockResolvedValue([{ bankName: 'Axis', totalDeposited: 60000 }]);
    const r = await computeNetWorthStatement('u1');
    expect(r.rdItems).toHaveLength(1);
    expect(r.rdItems[0]).toEqual({ bankName: 'Axis', amount: 60000 });
    expect(r.assets.recurringDeposits).toBe(60000);
    expect((r.assets as any).rdItems).toBeUndefined();
  });

  it('orders multiple RD, gold and real-estate lines by amount, largest first', async () => {
    rdMock.findMany.mockResolvedValue([
      { bankName: 'Axis', totalDeposited: 20000 },
      { bankName: 'ICICI', totalDeposited: 75000 },
      { bankName: 'SBI', totalDeposited: 40000 },
    ]);
    goldMock.findMany.mockResolvedValue([
      { type: 'SGB', description: null, quantityGrams: 5, purchasePricePerGram: 5000, currentPricePerGram: 6000 },        // 25000
      { type: 'PHYSICAL', description: 'Coins', quantityGrams: 20, purchasePricePerGram: 6000, currentPricePerGram: 7000 }, // 120000
    ]);
    reMock.findMany.mockResolvedValue([
      { propertyName: 'Plot', propertyType: 'LAND', purchasePrice: 1000000, currentValue: 1200000 },
      { propertyName: 'Flat', propertyType: 'RESIDENTIAL', purchasePrice: 4000000, currentValue: 5000000 },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.rdItems.map((x: any) => x.bankName)).toEqual(['ICICI', 'SBI', 'Axis']);
    expect(r.assets.recurringDeposits).toBe(135000);
    expect(r.goldItems.map((x: any) => x.amount)).toEqual([120000, 25000]);
    expect(r.assets.gold).toBe(170000); // 20*7000 + 5*6000
    expect(r.realEstateItems.map((x: any) => x.propertyName)).toEqual(['Flat', 'Plot']);
    expect(r.assets.realEstate).toBe(6200000);
  });

  it('exposes investmentItems as top-level array with invested amount (purchase cost)', async () => {
    invMock.findMany.mockResolvedValue([
      { name: 'HDFC Midcap', type: 'MUTUAL_FUND', unitsOrQuantity: 100, purchasePricePerUnit: 40, purchaseExchangeRate: null, currentPricePerUnit: 50, currency: 'INR' },
      { name: 'Reliance', type: 'STOCKS_INDIA', unitsOrQuantity: 10, purchasePricePerUnit: 200, purchaseExchangeRate: null, currentPricePerUnit: 300, currency: 'INR' },
    ]);
    const r = await computeNetWorthStatement('u1');
    // amount (cost): HDFC=100*40=4000, Reliance=10*200=2000 → sorted desc
    expect(r.investmentItems).toHaveLength(2);
    expect(r.investmentItems[0]).toMatchObject({ name: 'HDFC Midcap', type: 'MUTUAL_FUND', amount: 4000 });
    expect(r.investmentItems[1]).toMatchObject({ name: 'Reliance', type: 'STOCKS_INDIA', amount: 2000 });
    // currentValue aggregate: HDFC=100*50=5000, Reliance=10*300=3000 → total 8000
    expect(r.assets.investments).toBe(8000);
    expect((r.assets as any).investmentItems).toBeUndefined();
  });

  it('exposes goldItems as top-level array with purchase cost as amount', async () => {
    goldMock.findMany.mockResolvedValue([
      { type: 'PHYSICAL', description: 'Jewellery', quantityGrams: 10, purchasePricePerGram: 6000, currentPricePerGram: 7000 },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.goldItems).toHaveLength(1);
    // amount = grams * purchasePricePerGram = 10*6000 = 60000
    expect(r.goldItems[0]).toMatchObject({ type: 'PHYSICAL', description: 'Jewellery', amount: 60000 });
    // gold aggregate uses currentPricePerGram: 10*7000 = 70000
    expect(r.assets.gold).toBe(70000);
    expect((r.assets as any).goldItems).toBeUndefined();
  });

  it('exposes realEstateItems as top-level array with purchase price as amount', async () => {
    reMock.findMany.mockResolvedValue([
      { propertyName: 'Pune Flat', propertyType: 'RESIDENTIAL', purchasePrice: 3500000, currentValue: 5000000 },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.realEstateItems).toHaveLength(1);
    // amount = purchasePrice
    expect(r.realEstateItems[0]).toMatchObject({ propertyName: 'Pune Flat', propertyType: 'RESIDENTIAL', amount: 3500000 });
    // realEstate aggregate uses currentValue
    expect(r.assets.realEstate).toBe(5000000);
    expect((r.assets as any).realEstateItems).toBeUndefined();
  });

  it('scales a co-owned property to the viewing member\'s share', async () => {
    reMock.findMany.mockResolvedValue([
      {
        propertyName: 'Pune Flat', propertyType: 'RESIDENTIAL',
        purchasePrice: 4000000, currentValue: 6000000, userId: 'u9',
        owners: [
          { userId: 'u1', sharePercent: 25 },
          { userId: 'u2', sharePercent: 75 },
        ],
      },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.realEstateItems[0]).toMatchObject({ sharePercent: 25, amount: 1000000, currentValue: 1500000 });
    expect(r.assets.realEstate).toBe(1500000);
  });

  it('gives the record owner NO share when the owners list omits them', async () => {
    // This figure feeds net worth. Reporting 100% here while u2 also reported 60% meant
    // the family's combined net worth counted the same flat at 160% of its value.
    reMock.findMany.mockResolvedValue([
      {
        propertyName: 'Solo Flat', propertyType: 'RESIDENTIAL',
        purchasePrice: 1000000, currentValue: 2000000, userId: 'u1',
        owners: [{ userId: 'u2', sharePercent: 60 }],
      },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.realEstateItems[0].sharePercent).toBe(0);
    expect(r.assets.realEstate).toBe(0);
  });

  it('still gives a full share when there are no owner rows at all', async () => {
    // How properties created before co-ownership existed are represented — the only
    // remaining reason to fall back to 100%.
    reMock.findMany.mockResolvedValue([
      {
        propertyName: 'Legacy Flat', propertyType: 'RESIDENTIAL',
        purchasePrice: 1000000, currentValue: 2000000, userId: 'u1',
        owners: [],
      },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.realEstateItems[0].sharePercent).toBe(100);
    expect(r.assets.realEstate).toBe(2000000);
  });

  it('gives a non-owner viewer a zero share', async () => {
    reMock.findMany.mockResolvedValue([
      {
        propertyName: 'Other Flat', propertyType: 'RESIDENTIAL',
        purchasePrice: 1000000, currentValue: 2000000, userId: 'u9',
        owners: [{ userId: 'u2', sharePercent: 100 }],
      },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.realEstateItems[0].sharePercent).toBe(0);
    expect(r.assets.realEstate).toBe(0);
  });

  it('family-wide view (no userId) counts properties at full value and omits sharePercent', async () => {
    reMock.findMany.mockResolvedValue([
      {
        propertyName: 'Family Flat', propertyType: 'RESIDENTIAL',
        purchasePrice: 1000000, currentValue: 2000000, userId: 'u9',
        owners: [{ userId: 'u2', sharePercent: 40 }],
      },
    ]);
    const r = await computeNetWorthStatement();
    expect(r.realEstateItems[0].sharePercent).toBeUndefined();
    expect(r.assets.realEstate).toBe(2000000);
  });

  it('non-INR investment with missing rateMap entry falls back to FX=1 (line 426 ?? branch)', async () => {
    // currency=USD but no exchange rate loaded → rateMap['USD'] is undefined → ?? 1
    invMock.findMany.mockResolvedValue([
      { name: 'Apple', type: 'STOCKS_FOREIGN', unitsOrQuantity: 10, purchasePricePerUnit: 80, purchaseExchangeRate: 80, currentPricePerUnit: 100, currency: 'USD' },
    ]);
    fxMock.findMany.mockResolvedValue([]); // no rates in rateMap
    const r = await computeNetWorthStatement('u1');
    // currentValue: 10 * 100 * 1 (fallback) = 1000
    expect(r.assets.investments).toBe(1000);
  });

  it('gold with null description maps to description: null (line 440 ?? branch)', async () => {
    goldMock.findMany.mockResolvedValue([
      { type: 'DIGITAL', description: null, quantityGrams: 5, purchasePricePerGram: 6000, currentPricePerGram: 7500 },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.goldItems[0].description).toBeNull();
  });

  it('called without userId: family-wide query uses where={} (line 475 false branch)', async () => {
    bankMock.findMany.mockResolvedValue([
      { bankName: 'HDFC', accountNumberLast4: '1234', accountType: 'SAVINGS', currentBalance: 50000 },
    ]);
    const r = await computeNetWorthStatement(); // no userId
    expect(r.totalAssets).toBe(50000);
    expect(r.netWorth).toBe(50000);
  });

  it('null outstandingBalance in loanGroupBy treated as 0 and excluded (line 487 ?? branch)', async () => {
    loanMock.groupBy.mockResolvedValue([
      { loanType: 'PERSONAL', _sum: { outstandingBalance: null } },
    ]);
    const r = await computeNetWorthStatement('u1');
    // amt = Number(null ?? 0) = 0 → skipped since amt > 0 is false
    expect(r.totalLiabilities).toBe(0);
    expect(r.liabilities).toEqual({});
  });

  it('non-INR investment with no purchase rate costs at today\'s rate, as the Investments page does', async () => {
    invMock.findMany.mockResolvedValue([
      { id: 'i1', name: 'Apple', type: 'STOCKS_FOREIGN', unitsOrQuantity: 10, purchasePricePerUnit: 100, purchaseExchangeRate: null, currentPricePerUnit: 120, currency: 'USD' },
    ]);
    fxMock.findMany.mockResolvedValue([{ fromCurrency: 'USD', toCurrency: 'INR', rate: 84 }]);
    const r = await computeNetWorthStatement('u1');
    expect(r.investmentItems[0].amount).toBe(84000);
    expect(r.assets.investments).toBe(100800);
  });

  it('values a SIP-fed fund from its rows, and a fund with no price at nothing', async () => {
    invMock.findMany.mockResolvedValue([
      { id: 'i1', name: 'Index fund', type: 'MUTUAL_FUND', unitsOrQuantity: 0, purchasePricePerUnit: 0, currentPricePerUnit: 0, currency: 'INR',
        sipTransactions: [{ units: 10, nav: 55, amount: 500, type: 'BUY', date: new Date('2025-03-05') }] },
      { id: 'i2', name: 'New fund', type: 'MUTUAL_FUND', unitsOrQuantity: 0, purchasePricePerUnit: 0, currentPricePerUnit: 0, currency: 'INR', sipTransactions: [] },
    ]);
    // A debit on the new fund's SIP with no units yet.
    txMock.findMany.mockImplementation((args: any) => Promise.resolve(
      args?.where?.sip ? [{ amount: 1000, date: new Date('2025-04-05'), sip: { investmentId: 'i2' } }] : [],
    ));
    const r = await computeNetWorthStatement('u1');
    expect(r.assets.investments).toBe(550);
    const byName = Object.fromEntries(r.investmentItems.map((i: any) => [i.name, i]));
    expect(byName['Index fund']).toMatchObject({ amount: 500, currentValue: 550 });
    expect(byName['New fund']).toMatchObject({ amount: 1000, currentValue: 0 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// upsertNetWorthSnapshot
// ─────────────────────────────────────────────────────────────────────────────

describe('upsertNetWorthSnapshot', () => {
  it('calls netWorthSnapshot.upsert with correct shape', async () => {
    bankMock.findMany.mockResolvedValue([{ bankName: 'HDFC', accountNumberLast4: '5678', accountType: 'SAVINGS', currentBalance: 200000 }]);
    await upsertNetWorthSnapshot('u1');
    expect(snapshotMock.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId_snapshotDate: expect.objectContaining({ userId: 'u1' }) }),
        create: expect.objectContaining({ userId: 'u1', totalAssets: 200000, loans: 0 }),
        update: expect.objectContaining({ totalAssets: 200000, loans: 0 }),
      }),
    );
  });

  it('persists totalLiabilities as loans in snapshot', async () => {
    loanMock.findMany.mockResolvedValue([
      { loanType: 'HOME', outstandingBalance: 3000000, userId: 'u1', owners: [] },
      { loanType: 'AUTO', outstandingBalance: 150000, userId: 'u1', owners: [] },
    ]);
    await upsertNetWorthSnapshot('u1');
    expect(snapshotMock.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ loans: 3150000 }),
        update: expect.objectContaining({ loans: 3150000 }),
      }),
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getProfitAndLoss
// ─────────────────────────────────────────────────────────────────────────────

describe('getProfitAndLoss', () => {
  it('returns correct shape: fy, summary, monthly (12), expenseCategories, incomeCategories', async () => {
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.fy).toBe('2025-26');
    expect(r.summary).toBeDefined();
    expect(r.monthly).toHaveLength(12);
    expect(r.expenseCategories).toBeDefined();
    expect(r.incomeCategories).toBeDefined();
  });

  it('zero income → savingsRate = 0', async () => {
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.summary.savingsRate).toBe(0);
  });

  it('resolves category names from category.findMany', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: 'cat-1', _sum: { amount: 5000 } }]) // expense
      .mockResolvedValueOnce([]); // income
    catMock.findMany.mockResolvedValue([{ id: 'cat-1', name: 'Food' }]);
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.expenseCategories[0].categoryName).toBe('Food');
    expect(r.expenseCategories[0].total).toBe(5000);
  });

  it('keeps the 15 largest expense categories and lists them by name', async () => {
    // 16 categories: cat-1 (₹1,000) is the smallest and must be the one dropped.
    const rows = Array.from({ length: 16 }, (_, i) => ({
      categoryId: `cat-${i + 1}`, _sum: { amount: (i + 1) * 1000 },
    }));
    txMock.groupBy.mockResolvedValueOnce(rows).mockResolvedValueOnce([]);
    catMock.findMany.mockResolvedValue(
      rows.map((r, i) => ({ id: r.categoryId, name: `Category ${String.fromCharCode(80 - i)}` })), // P, O, … A
    );
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.expenseCategories).toHaveLength(15);
    expect(r.expenseCategories.some((c: any) => c.categoryId === 'cat-1')).toBe(false);
    // Sorted by name: 'Category A' (cat-16, ₹16,000) first … 'Category O' (cat-2) last.
    expect(r.expenseCategories[0]).toMatchObject({ categoryId: 'cat-16', categoryName: 'Category A', total: 16000 });
    expect(r.expenseCategories[14]).toMatchObject({ categoryId: 'cat-2', categoryName: 'Category O', total: 2000 });
  });

  it('null categoryId maps to "Uncategorized"', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: 3000 } }])
      .mockResolvedValueOnce([]);
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.expenseCategories[0].categoryName).toBe('Uncategorized');
  });

  it('an uncategorized EMI or premium maps to its own heading', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([
        { userId: 'u1', categoryId: null, loanId: 'loan-1', insurancePolicyId: null, _sum: { amount: 3000 } },
        { userId: 'u1', categoryId: null, loanId: null, insurancePolicyId: 'pol-1', _sum: { amount: 900 } },
      ])
      .mockResolvedValueOnce([]);
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.expenseCategories.map((c: any) => c.categoryName)).toEqual(['Insurance premiums', 'Loan payments']);
  });

  it('ADMIN with targetUserId does not throw', async () => {
    await expect(getProfitAndLoss('admin-1', 'ADMIN', '2025-26', 'u2')).resolves.toBeDefined();
  });

  it('populates monthly series with real income/expense values (lines 675-678)', async () => {
    // Make $queryRaw return monthly data so data is found in monthlyResults.find()
    queryRawMock.mockResolvedValue([{ month: 4, year: 2025, income: 50000, expense: 30000 }]);
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    // monthly array uses month name ('Apr'), not number; find by monthIndex
    const april = r.monthly.find((m: any) => m.monthIndex === 4);
    expect(april?.income).toBe(50000);
    expect(april?.expense).toBe(30000);
    expect(april?.net).toBe(20000);
  });

  it('treats unknown categoryId as "Uncategorized" (catMap miss, line 659)', async () => {
    // categoryId is non-null but NOT returned by category.findMany → catMap miss → ?? 'Uncategorized'
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: 'cat-unknown', _sum: { amount: 2000 } }])
      .mockResolvedValueOnce([]);
    catMock.findMany.mockResolvedValue([]); // empty catMap
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.expenseCategories[0].categoryName).toBe('Uncategorized');
  });

  it('treats null _sum.amount as 0 in category rows (line 660)', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: null } }])
      .mockResolvedValueOnce([]);
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.expenseCategories[0].total).toBe(0);
  });

  it('ADMIN without targetUserId — family-wide filter (line 606: effectiveUserId=undefined)', async () => {
    // ADMIN + no targetUserId → effectiveUserId=undefined → empty userFilter {} → Prisma.empty in SQL
    const r = await getProfitAndLoss('admin-1', 'ADMIN', '2025-26');
    expect(r.fy).toBe('2025-26');
  });

  it('fallback to current FY when fy is omitted (line 602: fy ?? getCurrentFY())', async () => {
    const r = await getProfitAndLoss('u1', 'MEMBER');
    expect(r.fy).toMatch(/^\d{4}-\d{2}$/);
  });

  it('savingsRate > 0 when totalIncome > 0 (line 682: Math.round branch)', async () => {
    // Mock aggregate to return non-zero income
    txMock.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 50000 } }) // income
      .mockResolvedValueOnce({ _sum: { amount: 30000 } }); // expense
    const r = await getProfitAndLoss('u1', 'MEMBER', '2025-26');
    expect(r.summary.savingsRate).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getTrialBalance
// ─────────────────────────────────────────────────────────────────────────────

describe('getTrialBalance', () => {
  it('returns correct shape: fy, entries, totals', async () => {
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    expect(r.fy).toBe('2025-26');
    expect(Array.isArray(r.entries)).toBe(true);
    expect(r.totals).toMatchObject({ totalDebits: expect.any(Number), totalCredits: expect.any(Number), netSavings: expect.any(Number) });
  });

  it('empty FY → entries is [] before balancing, totals all 0', async () => {
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    // With no transactions, netSavings = 0 → no balancing row added
    expect(r.entries).toHaveLength(0);
    expect(r.totals.totalDebits).toBe(0);
    expect(r.totals.totalCredits).toBe(0);
    expect(r.totals.netSavings).toBe(0);
  });

  it('EXPENSE row has debit > 0 and credit = 0', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: 'cat-1', _sum: { amount: 5000 } }]) // expense
      .mockResolvedValueOnce([]); // income
    catMock.findMany.mockResolvedValue([{ id: 'cat-1', name: 'Groceries' }]);
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    const expenseEntry = r.entries.find((e) => e.type === 'DEBIT' && e.accountName === 'Groceries');
    expect(expenseEntry).toBeDefined();
    expect(expenseEntry!.debit).toBe(5000);
    expect(expenseEntry!.credit).toBe(0);
  });

  it('INCOME row has credit > 0 and debit = 0', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([]) // expense
      .mockResolvedValueOnce([{ categoryId: 'cat-2', _sum: { amount: 80000 } }]); // income
    catMock.findMany.mockResolvedValue([{ id: 'cat-2', name: 'Salary' }]);
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    const incomeEntry = r.entries.find((e) => e.type === 'CREDIT' && e.accountName === 'Salary');
    expect(incomeEntry).toBeDefined();
    expect(incomeEntry!.credit).toBe(80000);
    expect(incomeEntry!.debit).toBe(0);
  });

  it('totalDebits equals sum of all debit entries', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([
        { categoryId: 'cat-1', _sum: { amount: 3000 } },
        { categoryId: 'cat-2', _sum: { amount: 7000 } },
      ])
      .mockResolvedValueOnce([{ categoryId: 'cat-3', _sum: { amount: 20000 } }]);
    catMock.findMany.mockResolvedValue([
      { id: 'cat-1', name: 'Rent' },
      { id: 'cat-2', name: 'Food' },
      { id: 'cat-3', name: 'Salary' },
    ]);
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    const debitSum = r.entries.filter((e) => e.type === 'DEBIT').reduce((s, e) => s + e.debit, 0);
    expect(r.totals.totalDebits).toBe(debitSum);
  });

  it('debits an uncategorized EMI or premium under its own account, not "Uncategorized"', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([
        { userId: 'u1', categoryId: null, loanId: 'loan-1', insurancePolicyId: null, _sum: { amount: 42000 } },
        { userId: 'u1', categoryId: null, loanId: null, insurancePolicyId: 'pol-1', _sum: { amount: 9000 } },
        { userId: 'u1', categoryId: null, loanId: null, insurancePolicyId: null, _sum: { amount: 100 } },
      ])
      .mockResolvedValueOnce([]);
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    expect(r.entries.filter((e) => e.type === 'DEBIT').map((e) => [e.accountName, e.debit])).toEqual(
      expect.arrayContaining([['Loan payments', 42000], ['Insurance premiums', 9000], ['Uncategorized', 100]]),
    );
  });

  it('merges per-user rows that share a category into one debit entry', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([
        { userId: 'u1', categoryId: 'cat-1', _sum: { amount: 4000 } },
        { userId: 'u2', categoryId: 'cat-1', _sum: { amount: 6000 } },
      ])
      .mockResolvedValueOnce([]);
    catMock.findMany.mockResolvedValue([{ id: 'cat-1', name: 'Rent' }]);
    const r = await getTrialBalance('admin-1', 'ADMIN', '2025-26');
    const rent = r.entries.filter((e: any) => e.accountName === 'Rent');
    expect(rent).toHaveLength(1);
    expect(rent[0].debit).toBe(10000);
  });

  it('netSavings = totalIncome - totalExpenses', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: 10000 } }]) // expense
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: 30000 } }]); // income
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    expect(r.totals.netSavings).toBe(20000);
  });

  it('totalDebits === totalCredits (balancing property holds)', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: 10000 } }]) // expense
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: 30000 } }]); // income
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    expect(r.totals.totalDebits).toBe(r.totals.totalCredits);
  });

  it('deficit case: expense > income — Net Loss entry added on credit side', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: 50000 } }]) // expense
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: 30000 } }]); // income
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    expect(r.totals.netSavings).toBe(-20000);
    expect(r.totals.totalDebits).toBe(r.totals.totalCredits);
    const deficitEntry = r.entries.find((e) => e.accountName === 'Net Loss (Deficit)');
    expect(deficitEntry).toBeDefined();
    expect(deficitEntry!.credit).toBe(20000);
  });

  it('resolves category names from category.findMany', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: 'cat-x', _sum: { amount: 1500 } }])
      .mockResolvedValueOnce([]);
    catMock.findMany.mockResolvedValue([{ id: 'cat-x', name: 'Utilities' }]);
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    expect(r.entries[0].accountName).toBe('Utilities');
  });

  it('null categoryId maps to "Uncategorized"', async () => {
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: 2000 } }])
      .mockResolvedValueOnce([]);
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    expect(r.entries[0].accountName).toBe('Uncategorized');
  });

  it('MEMBER role — groupBy called with userId filter', async () => {
    await getTrialBalance('u1', 'MEMBER', '2025-26');
    const firstCall = txMock.groupBy.mock.calls[0][0];
    expect(firstCall.where.userId).toBe('u1');
  });

  it('ADMIN without targetUserId — groupBy called without userId filter (family-wide)', async () => {
    await getTrialBalance('admin-1', 'ADMIN', '2025-26');
    const firstCall = txMock.groupBy.mock.calls[0][0];
    expect(firstCall.where.userId).toBeUndefined();
  });

  it('ADMIN with targetUserId — groupBy called with targetUserId', async () => {
    await getTrialBalance('admin-1', 'ADMIN', '2025-26', 'member-2');
    const firstCall = txMock.groupBy.mock.calls[0][0];
    expect(firstCall.where.userId).toBe('member-2');
  });

  it('more than 15 categories are all returned (no take limit)', async () => {
    const manyExpenses = Array.from({ length: 18 }, (_, i) => ({
      categoryId: `cat-${i}`,
      _sum: { amount: 100 * (i + 1) },
    }));
    txMock.groupBy
      .mockResolvedValueOnce(manyExpenses)
      .mockResolvedValueOnce([]);
    catMock.findMany.mockResolvedValue(manyExpenses.map((r) => ({ id: r.categoryId, name: `Cat ${r.categoryId}` })));
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    const debitEntries = r.entries.filter((e) => e.type === 'DEBIT');
    // 18 expense entries + 1 balancing row (all expenses, no income → Net Loss)
    expect(debitEntries.length + r.entries.filter((e) => e.type === 'CREDIT').length).toBeGreaterThanOrEqual(18);
  });

  it('TRANSFER transactions are excluded — only INCOME and EXPENSE are queried', async () => {
    await getTrialBalance('u1', 'MEMBER', '2025-26');
    const firstCall = txMock.groupBy.mock.calls[0][0];
    const secondCall = txMock.groupBy.mock.calls[1][0];
    expect(firstCall.where.type).toBe('EXPENSE');
    expect(secondCall.where.type).toBe('INCOME');
  });

  it('falls back to current FY when fy param is omitted', async () => {
    // No fy argument → line 699: `const currentFY = fy ?? getCurrentFY()`
    const r = await getTrialBalance('u1', 'MEMBER');
    expect(r.fy).toMatch(/^\d{4}-\d{2}$/); // e.g. '2025-26'
  });

  it('maps unknown categoryId to "Uncategorized" (catMap miss)', async () => {
    // categoryId is non-null but NOT in catMap → line 735: catMap[categoryId] ?? 'Uncategorized'
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: 'cat-missing', _sum: { amount: 1000 } }])
      .mockResolvedValueOnce([]);
    catMock.findMany.mockResolvedValue([]); // empty catMap
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    expect(r.entries[0].accountName).toBe('Uncategorized');
  });

  it('treats null _sum.amount as 0 for both DEBIT and CREDIT rows', async () => {
    // line 742: debit: Number(r._sum.amount ?? 0) and line 749: credit: Number(r._sum.amount ?? 0)
    txMock.groupBy
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: null } }]) // expense null
      .mockResolvedValueOnce([{ categoryId: null, _sum: { amount: null } }]); // income null
    const r = await getTrialBalance('u1', 'MEMBER', '2025-26');
    const debitEntry = r.entries.find((e) => e.type === 'DEBIT');
    const creditEntry = r.entries.find((e) => e.type === 'CREDIT');
    expect(debitEntry?.debit).toBe(0);
    expect(creditEntry?.credit).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getUpcomingAlerts — requires fake timers anchored at 2025-04-15 (April 15)
// today=15, thirtyDaysOut=May 15 2025
// ─────────────────────────────────────────────────────────────────────────────

describe('getUpcomingAlerts', () => {
  const PINNED_DATE = new Date('2025-04-15T12:00:00.000Z');

  beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(PINNED_DATE);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(resetAllMocks);

  it('returns empty array when no alerts pending', async () => {
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    expect(r).toEqual([]);
  });

  it('FD maturing in 5 days → FD_MATURITY alert', async () => {
    const maturityDate = new Date('2025-04-20T12:00:00.000Z'); // 5 days from pinned date
    fdMock.findMany.mockResolvedValue([{
      id: 'fd-1', bankName: 'SBI', maturityDate, maturityAmount: 200000,
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'FD_MATURITY');
    expect(alert).toBeDefined();
    expect(alert!.daysUntilDue).toBe(5);
    expect(alert!.amount).toBe(200000);
  });

  it('RD maturing soon → RD_MATURITY alert', async () => {
    const maturityDate = new Date('2025-04-20T12:00:00.000Z');
    rdMock.findMany.mockResolvedValue([{
      id: 'rd-1', bankName: 'HDFC', maturityDate, maturityAmount: 50000,
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'RD_MATURITY');
    expect(alert).toBeDefined();
  });

  it('SIP due today (sipDate=15) → included (daysUntil=0 ≤ 7)', async () => {
    sipMock.findMany.mockResolvedValue([{
      id: 'sip-1', fundName: 'HDFC Mid Cap', monthlyAmount: 5000, sipDate: 15,
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'SIP');
    expect(alert).toBeDefined();
    expect(alert!.daysUntilDue).toBe(0);
  });

  it('SIP with sipDate=22 (7 days away) → included (boundary)', async () => {
    sipMock.findMany.mockResolvedValue([{
      id: 'sip-2', fundName: 'Axis Bluechip', monthlyAmount: 3000, sipDate: 22,
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'SIP');
    expect(alert).toBeDefined();
    expect(alert!.daysUntilDue).toBe(7);
  });

  it('SIP with sipDate=23 (8 days away) → excluded from a 7-day window', async () => {
    sipMock.findMany.mockResolvedValue([{
      id: 'sip-3', fundName: 'ICICI Value', monthlyAmount: 2000, sipDate: 23,
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER', undefined, 7);
    const sipAlert = r.find((a: any) => a.type === 'SIP');
    expect(sipAlert).toBeUndefined();
  });

  it('Loan EMI on day 15 (today) → included', async () => {
    loanMock.findMany.mockResolvedValue([{
      id: 'loan-1', lenderName: 'HDFC Bank', emiAmount: 25000, emiDate: 15, loanType: 'HOME',
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'EMI');
    expect(alert).toBeDefined();
    expect(alert!.daysUntilDue).toBe(0);
  });

  it('Loan EMI on day 23 (8 days away) → excluded from a 7-day window', async () => {
    loanMock.findMany.mockResolvedValue([{
      id: 'loan-2', lenderName: 'SBI', emiAmount: 15000, emiDate: 23, loanType: 'PERSONAL',
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER', undefined, 7);
    const emiAlert = r.find((a: any) => a.type === 'EMI');
    expect(emiAlert).toBeUndefined();
  });

  it('Insurance with premiumDueDate=20 (within 30 days) → INSURANCE_PREMIUM alert', async () => {
    insMock.findMany.mockResolvedValue([{
      id: 'ins-1', policyName: 'Term Life', providerName: 'LIC',
      premiumAmount: 12000, premiumDueDate: 20, premiumFrequency: 'MONTHLY',
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'INSURANCE_PREMIUM');
    expect(alert).toBeDefined();
    expect(alert!.entityId).toBe('ins-1');
  });

  it('Insurance with linked payment in the current premium cycle → no premium alert', async () => {
    insMock.findMany.mockResolvedValue([{
      id: 'ins-paid', policyName: 'Health Plan', providerName: 'Star Health',
      premiumAmount: 8000, premiumDueDate: 20, premiumFrequency: 'MONTHLY',
      transactions: [{ id: 'tx-paid', date: new Date('2025-04-16T00:00:00.000Z') }],
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const insAlert = r.find((a: any) => a.type === 'INSURANCE_PREMIUM');
    expect(insAlert).toBeUndefined();
  });

  it('Insurance with premiumDueDate=null → skipped', async () => {
    insMock.findMany.mockResolvedValue([{
      id: 'ins-2', policyName: 'Health Plan', providerName: 'Star Health',
      premiumAmount: 8000, premiumDueDate: null, premiumFrequency: 'ANNUAL',
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const insAlert = r.find((a: any) => a.type === 'INSURANCE_PREMIUM');
    expect(insAlert).toBeUndefined();
  });

  it('Insurance with invalid premiumDueDate=0 → skipped', async () => {
    insMock.findMany.mockResolvedValue([{
      id: 'ins-3', policyName: 'Old Policy', providerName: 'HDFC',
      premiumAmount: 5000, premiumDueDate: 0, premiumFrequency: 'MONTHLY',
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const insAlert = r.find((a: any) => a.type === 'INSURANCE_PREMIUM');
    expect(insAlert).toBeUndefined();
  });

  it('AdvanceTax event due in 10 days → ADVANCE_TAX alert when no tax profile exists yet', async () => {
    const dueDate = new Date('2025-04-25T12:00:00.000Z'); // 10 days from pinned
    taxEventMock.findMany.mockResolvedValue([{
      id: 'tax-1', fyYear: '2025-26', percentageDue: 15, description: 'Q1 Advance Tax', dueDate,
    }]);
    (prisma as any).taxProfile.findMany.mockResolvedValue([]);
    txMock.groupBy.mockResolvedValue([]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'ADVANCE_TAX');
    expect(alert).toBeDefined();
    expect(alert!.daysUntilDue).toBe(10);
  });

  it('AdvanceTax event suppressed when every owing user has covered percentageDue, kept otherwise', async () => {
    const dueDate = new Date('2025-04-25T12:00:00.000Z');
    taxEventMock.findMany.mockResolvedValue([
      { id: 'tax-q1', fyYear: '2025-26', percentageDue: 15, description: 'Q1 Advance Tax', dueDate },
      { id: 'tax-q2', fyYear: '2025-26', percentageDue: 45, description: 'Q2 Advance Tax', dueDate },
    ]);
    // u1 owes 100k via estimatedTaxLiability (paid 20k linked -> covers Q1 15k, not Q2 45k)
    // u2 has salary only (no estimate) -> computes via getTaxSummary (OLD regime tax > 10k, TDS 0, manual 50k covers Q1 & Q2)
    // u3 has 0 salary and no estimate -> ignored (beyondTds = 0)
    (prisma as any).taxProfile.findMany.mockResolvedValue([
      { userId: 'u1', estimatedTaxLiability: '100000', grossSalary: null, taxPaidTds: '0', taxPaidAdvance: null },
      { userId: 'u2', estimatedTaxLiability: null, grossSalary: '1500000', taxPaidTds: '0', taxPaidAdvance: '200000' },
      { userId: 'u3', estimatedTaxLiability: null, grossSalary: null, taxPaidTds: null, taxPaidAdvance: null },
    ]);
    (prisma as any).taxProfile.findUnique.mockResolvedValue({
      userId: 'u2', fyYear: '2025-26', regime: 'NEW', grossSalary: '1500000', taxPaidTds: '0', taxPaidAdvance: '200000',
    });
    txMock.groupBy.mockResolvedValue([{ userId: 'u1', _sum: { amount: '20000' } }]);
    txMock.aggregate.mockResolvedValue({ _sum: { amount: null } });

    const r = await getUpcomingAlerts('admin-1', 'ADMIN');
    expect(r.find((a: any) => a.entityId === 'tax-q1')).toBeUndefined();
    expect(r.find((a: any) => a.entityId === 'tax-q2')).toBeDefined();

    // Also cover OLD regime branch + missing totalsByUser entry (paid defaults to 0)
    (prisma as any).taxProfile.findMany.mockResolvedValueOnce([
      { userId: 'u2', estimatedTaxLiability: null, grossSalary: '1500000', taxPaidTds: '0', taxPaidAdvance: null },
    ]).mockResolvedValueOnce([]);
    (prisma as any).taxProfile.findUnique.mockResolvedValueOnce({
      userId: 'u2', fyYear: '2025-26', regime: 'OLD', grossSalary: '1500000', taxPaidTds: '0', taxPaidAdvance: null,
    });
    txMock.groupBy.mockResolvedValueOnce([]);
    const r2 = await getUpcomingAlerts('u2', 'MEMBER');
    expect(r2.find((a: any) => a.entityId === 'tax-q1')).toBeDefined();

    // Unestimated non-salary ITR-2 income (e.g. capital gains without estimatedTaxLiability)
    // must NOT suppress the reminder even when salary-only advance tax is covered.
    (prisma as any).taxProfile.findMany.mockResolvedValue([
      { userId: 'u1', estimatedTaxLiability: '100000', grossSalary: null, taxPaidTds: '0', taxPaidAdvance: '100000' },
    ]);
    (prisma as any).capitalGainEntry.findMany.mockResolvedValueOnce([{ userId: 'u1' }, { userId: 'u2' }]);
    (prisma as any).otherSourceIncome.findMany.mockResolvedValueOnce([{ userId: 'u1' }]);
    (prisma as any).housePropertyDetail.findMany.mockResolvedValueOnce([{ userId: 'u1' }]);
    txMock.groupBy.mockResolvedValue([]);
    const r3 = await getUpcomingAlerts('admin-1', 'ADMIN');
    expect(r3.find((a: any) => a.entityId === 'tax-q1')).toBeDefined();

    // A member with linked advance tax but no salary/estimate also keeps the reminder visible.
    (prisma as any).taxProfile.findMany.mockResolvedValue([
      { userId: 'u1', estimatedTaxLiability: '100000', grossSalary: null, taxPaidTds: '0', taxPaidAdvance: '100000' },
    ]);
    txMock.groupBy.mockResolvedValue([{ userId: 'u4', _sum: { amount: '25000' } }]);
    const r4 = await getUpcomingAlerts('admin-1', 'ADMIN');
    expect(r4.find((a: any) => a.entityId === 'tax-q1')).toBeDefined();
  });

  it('ADMIN role: budget alerts section skipped entirely', async () => {
    // Even if budgets exist, ADMIN path skips budget alert computation
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-1', userId: 'u1', amount: 10000, period: 'MONTHLY', categoryId: 'cat-1',
      category: { name: 'Food' },
    }]);
    const r = await getUpcomingAlerts('admin-1', 'ADMIN');
    const budgetAlert = r.find((a: any) => a.type === 'BUDGET_ALERT');
    expect(budgetAlert).toBeUndefined();
  });

  it('MEMBER with budget ≥80% spent → BUDGET_ALERT', async () => {
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-1', userId: 'u1', amount: 10000, period: 'MONTHLY', categoryId: 'cat-1',
      category: { name: 'Food' },
    }]);
    // Actual spending = 9000 → 90% of 10000
    txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-1', _sum: { amount: 9000 } }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'BUDGET_ALERT');
    expect(alert).toBeDefined();
    expect(alert!.entityId).toBe('b-1');
  });

  it('MEMBER with budget <80% spent → no BUDGET_ALERT', async () => {
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-2', userId: 'u1', amount: 10000, period: 'MONTHLY', categoryId: 'cat-2',
      category: { name: 'Entertainment' },
    }]);
    // Actual spending = 7000 → 70% < 80%
    txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-2', _sum: { amount: 7000 } }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const budgetAlert = r.find((a: any) => a.type === 'BUDGET_ALERT');
    expect(budgetAlert).toBeUndefined();
  });

  it('alerts are sorted by daysUntilDue ascending', async () => {
    const date10 = new Date('2025-04-25T12:00:00.000Z'); // 10 days
    const date3 = new Date('2025-04-18T12:00:00.000Z');  // 3 days
    fdMock.findMany.mockResolvedValue([{ id: 'fd-1', bankName: 'SBI', maturityDate: date10, maturityAmount: 100000 }]);
    rdMock.findMany.mockResolvedValue([{ id: 'rd-1', bankName: 'HDFC', maturityDate: date3, maturityAmount: 50000 }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alertTypes = r.map((a: any) => a.type);
    // RD (3 days) should come before FD (10 days)
    expect(r[0].daysUntilDue).toBeLessThanOrEqual(r[1].daysUntilDue);
  });

  it('budget with no categoryId is skipped (null categoryId check)', async () => {
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-3', userId: 'u1', amount: 5000, period: 'MONTHLY', categoryId: null,
      category: null,
    }]);
    // Should not throw
    await expect(getUpcomingAlerts('u1', 'MEMBER')).resolves.toBeDefined();
  });

  it('budget with limit=0 is skipped (zero-amount check)', async () => {
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-4', userId: 'u1', amount: 0, period: 'MONTHLY', categoryId: 'cat-3',
      category: { name: 'Test' },
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    expect(r.find((a: any) => a.type === 'BUDGET_ALERT')).toBeUndefined();
  });

  it('QUARTERLY budget ≥80% spent → BUDGET_ALERT', async () => {
    // Fake timer: 2025-04-15 → month=April (0-idx=3) → Q1 FY2025-26 (Apr–Jun)
    // rangeFor('QUARTERLY') uses qStart/qEnd computed from that date
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-q', userId: 'u1', amount: 20000, period: 'QUARTERLY', categoryId: 'cat-q',
      category: { name: 'Utilities' },
    }]);
    txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-q', _sum: { amount: 17000 } }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'BUDGET_ALERT');
    expect(alert).toBeDefined();
    expect(alert!.entityId).toBe('b-q');
  });

  it('FY budget ≥80% spent → BUDGET_ALERT', async () => {
    // rangeFor('FY') uses fyRange.start/end for '2025-26'
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-fy', userId: 'u1', amount: 50000, period: 'FY', categoryId: 'cat-fy',
      category: { name: 'Investments' },
    }]);
    txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-fy', _sum: { amount: 42000 } }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'BUDGET_ALERT');
    expect(alert).toBeDefined();
    expect(alert!.entityId).toBe('b-fy');
  });

  it('unknown budget period → throws rather than guess its range', async () => {
    // Any period not in MONTHLY/QUARTERLY/FY/YEARLY triggers the throw
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-bad', userId: 'u1', amount: 10000, period: 'BIANNUAL', categoryId: 'cat-bad',
      category: { name: 'Other' },
    }]);
    await expect(getUpcomingAlerts('u1', 'MEMBER')).rejects.toThrow(/Unhandled budget period/);
  });

  // Jan-Mar quarter branch (line 274): else branch when currentMonth0 is 0, 1, or 2
  describe('QUARTERLY budget in January — triggers Jan-Mar qStart/qEnd branch', () => {
    const JAN_DATE = new Date('2025-01-15T12:00:00.000Z'); // month index = 0

    beforeAll(() => {
      vi.setSystemTime(JAN_DATE);
    });

    afterAll(() => {
      vi.setSystemTime(PINNED_DATE); // restore outer April pin
    });

    beforeEach(resetAllMocks);

    it('QUARTERLY budget ≥80% spent in January → BUDGET_ALERT (Jan-Mar qStart/qEnd used)', async () => {
      budgetMock.findMany.mockResolvedValue([{
        id: 'b-jan-q', userId: 'u1', amount: 20000, period: 'QUARTERLY', categoryId: 'cat-jan',
        category: { name: 'Groceries' },
      }]);
      txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-jan', _sum: { amount: 17000 } }]);
      const r = await getUpcomingAlerts('u1', 'MEMBER');
      // Line 274 else branch fires: qStart = Jan 1, qEnd = Mar 31 of current FY end year
      const alert = r.find((a: any) => a.type === 'BUDGET_ALERT');
      expect(alert).toBeDefined();
      expect(alert!.entityId).toBe('b-jan-q');
    });
  });

  // Jul-Sep quarter branch: currentMonth0 >= 6 && <= 8
  describe('QUARTERLY budget in August — triggers Jul-Sep qStart/qEnd branch', () => {
    const AUG_DATE = new Date('2025-08-15T12:00:00.000Z'); // month index = 7

    beforeAll(() => {
      vi.setSystemTime(AUG_DATE);
    });

    afterAll(() => {
      vi.setSystemTime(PINNED_DATE); // restore outer April pin
    });

    beforeEach(resetAllMocks);

    it('QUARTERLY budget ≥80% spent in August → BUDGET_ALERT (Jul-Sep branch)', async () => {
      budgetMock.findMany.mockResolvedValue([{
        id: 'b-aug-q', userId: 'u1', amount: 15000, period: 'QUARTERLY', categoryId: 'cat-aug',
        category: { name: 'Travel' },
      }]);
      txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-aug', _sum: { amount: 13000 } }]);
      const r = await getUpcomingAlerts('u1', 'MEMBER');
      const alert = r.find((a: any) => a.type === 'BUDGET_ALERT');
      expect(alert).toBeDefined();
      expect(alert!.entityId).toBe('b-aug-q');
    });
  });

  it('SIP with sipDate before today is due next month, on its real date', async () => {
    // Pinned date = 15 April. sipDate=5 has passed → 5 May, 20 days away.
    sipMock.findMany.mockResolvedValue([{
      id: 'sip-past', fundName: 'Old SIP', monthlyAmount: 5000, sipDate: 5,
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const sipAlert = r.find((a: any) => a.type === 'SIP')!;
    expect(sipAlert.daysUntilDue).toBe(20);
    expect(sipAlert.dueDate).toBe('2025-05-04T18:30:00.000Z'); // midnight 5 May IST
    expect((await getUpcomingAlerts('u1', 'MEMBER', undefined, 7)).find((a: any) => a.type === 'SIP')).toBeUndefined();
  });

  it('a month boundary: an EMI on the 31st is due on the last day of a shorter month', async () => {
    vi.setSystemTime(new Date('2025-06-25T06:00:00Z'));
    try {
      loanMock.findMany.mockResolvedValue([{
        id: 'loan-31', lenderName: 'HDFC', emiAmount: 1000, emiDate: 31, loanType: 'HOME',
      }]);
      const emi = (await getUpcomingAlerts('u1', 'MEMBER')).find((a: any) => a.type === 'EMI')!;
      expect(emi.dueDate).toBe('2025-06-29T18:30:00.000Z'); // 30 June IST
      expect(emi.daysUntilDue).toBe(5);
    } finally {
      vi.setSystemTime(PINNED_DATE);
    }
  });

  it('Insurance with premiumDueDate=32 (>31) → skipped (line 207 dayOfMonth>31 branch)', async () => {
    insMock.findMany.mockResolvedValue([{
      id: 'ins-invalid', policyName: 'Invalid Policy', providerName: 'XYZ',
      premiumAmount: 5000, premiumDueDate: 32, premiumFrequency: 'MONTHLY',
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    expect(r.find((a: any) => a.type === 'INSURANCE_PREMIUM')).toBeUndefined();
  });

  it('Insurance with past premiumDueDate → nextOccurrence bumped to next month (line 210 true branch)', async () => {
    // Pinned date = April 15. premiumDueDate=5 → April 5 < April 15 → bumped to May 5 (20 days away)
    insMock.findMany.mockResolvedValue([{
      id: 'ins-past', policyName: 'Health Cover', providerName: 'Star Health',
      premiumAmount: 10000, premiumDueDate: 5, premiumFrequency: 'ANNUAL',
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'INSURANCE_PREMIUM');
    expect(alert).toBeDefined(); // May 5 is within 30 days of April 15
    expect(alert!.daysUntilDue).toBe(20);
  });

  it('premiumDueDate=31 on Jan 31 → next occurrence lands past the 30-day window, no alert', async () => {
    // Jan 31 12:00 with dueDate=31: this month's occurrence (Jan 31 00:00) is already past,
    // so it bumps to "Feb 31" — which Date normalizes to Mar 3, beyond the Mar 2 cutoff.
    // Short months push the next occurrence outside the window. This branch was previously
    // marked `c8 ignore` as unreachable; it is reachable at the end of every short month.
    // (Midday matters: at exactly midnight the occurrence equals `now` and never bumps.)
    vi.setSystemTime(new Date(2026, 0, 31, 12));
    insMock.findMany.mockResolvedValue([{
      id: 'ins-eom', policyName: 'Term Life', providerName: 'LIC',
      premiumAmount: 15000, premiumDueDate: 31, premiumFrequency: 'MONTHLY',
    }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    expect(r.find((a: any) => a.type === 'INSURANCE_PREMIUM')).toBeUndefined();
    vi.setSystemTime(PINNED_DATE); // restore outer April pin
  });

  it('EMI with emiDate before today is due next month, on its real date', async () => {
    loanMock.findMany.mockResolvedValue([{
      id: 'loan-past', lenderName: 'ICICI', emiAmount: 20000, emiDate: 5, loanType: 'PERSONAL',
    }]);
    const emi = (await getUpcomingAlerts('u1', 'MEMBER')).find((a: any) => a.type === 'EMI')!;
    expect(emi.daysUntilDue).toBe(20);
    expect(emi.dueDate).toBe('2025-05-04T18:30:00.000Z');
    expect((await getUpcomingAlerts('u1', 'MEMBER', undefined, 7)).find((a: any) => a.type === 'EMI')).toBeUndefined();
  });

  describe('recurring rules', () => {
    const rrMock = () => (prisma as any).recurringRule.findMany;

    it('lists recurring income and expenses by their next run, in IST days', async () => {
      rrMock().mockResolvedValue([
        { id: 'r1', description: 'Salary', amount: '90000', type: 'INCOME', nextRunDate: new Date('2025-04-30T18:30:00Z') },
        { id: 'r2', description: 'Rent', amount: 25000, type: 'EXPENSE', nextRunDate: new Date('2025-04-14T18:30:00Z') },
      ]);
      const r = await getUpcomingAlerts('u1', 'MEMBER');
      expect(r.find((a: any) => a.entityId === 'r1')).toEqual({
        type: 'RECURRING_INCOME', title: 'Salary', amount: 90000,
        dueDate: '2025-04-30T18:30:00.000Z', daysUntilDue: 16, entityId: 'r1',
      });
      // Midnight 15 April IST is today, though it is hours before the pinned instant.
      expect(r.find((a: any) => a.entityId === 'r2')).toMatchObject({ type: 'RECURRING_EXPENSE', daysUntilDue: 0 });
    });

    it('leaves subscription-owned rules and transfers out, bounded to the window', async () => {
      await getUpcomingAlerts('u1', 'MEMBER', undefined, 90);
      const where = rrMock().mock.calls[0][0].where;
      expect(where).toMatchObject({
        userId: 'u1', isActive: true, subscriptionId: null, type: { in: ['INCOME', 'EXPENSE'] },
      });
      expect(where.nextRunDate.gte).toEqual(new Date('2025-04-14T18:30:00Z'));
      expect(where.nextRunDate.lte).toEqual(new Date(PINNED_DATE.getTime() + 90 * 86400000));
    });

    it('is family-wide for an admin with no member chosen', async () => {
      await getUpcomingAlerts('admin', 'ADMIN');
      expect(rrMock().mock.calls[0][0].where).not.toHaveProperty('userId');
    });

    it('labels holding-linked recurring rules with holding kind and name (including nullable Gold description)', async () => {
      const nextRunDate = new Date('2025-04-20T00:00:00Z');
      rrMock().mockResolvedValue([
        { id: 'r-inv', description: 'PPF deposit', amount: 5000, type: 'EXPENSE', nextRunDate, investmentId: 'inv-1', investment: { name: 'PPF' } },
        { id: 'r-fd', description: 'FD topup', amount: 10000, type: 'EXPENSE', nextRunDate, fixedDepositId: 'fd-1', fixedDeposit: { bankName: 'SBI' } },
        { id: 'r-rd', description: 'Monthly RD', amount: 5000, type: 'EXPENSE', nextRunDate, recurringDepositId: 'rd-1', recurringDeposit: { bankName: 'HDFC' } },
        { id: 'r-gold', description: 'Gold buy', amount: 2000, type: 'EXPENSE', nextRunDate, goldHoldingId: 'g-1', goldHolding: { type: 'DIGITAL', description: null } },
        { id: 'r-re', description: 'Flat instalment', amount: 20000, type: 'EXPENSE', nextRunDate, realEstateId: 're-1', realEstate: { propertyName: 'Greenview' } },
        { id: 'r-bare', description: 'Orphan', amount: 1000, type: 'EXPENSE', nextRunDate, investmentId: 'inv-2', investment: null },
      ]);
      const r = await getUpcomingAlerts('u1', 'MEMBER');
      expect(r.find((a: any) => a.entityId === 'r-inv')?.title).toBe('PPF deposit (Investment · PPF)');
      expect(r.find((a: any) => a.entityId === 'r-fd')?.title).toBe('FD topup (Fixed deposit · SBI)');
      expect(r.find((a: any) => a.entityId === 'r-rd')?.title).toBe('Monthly RD (Recurring deposit · HDFC)');
      expect(r.find((a: any) => a.entityId === 'r-gold')?.title).toBe('Gold buy (Gold holding · Digital gold)');
      expect(r.find((a: any) => a.entityId === 'r-re')?.title).toBe('Flat instalment (Property · Greenview)');
      expect(r.find((a: any) => a.entityId === 'r-bare')?.title).toBe('Orphan (Investment)');
    });
  });

  it('groupBy row with null categoryId is skipped in actualsMap (line 307 false branch)', async () => {
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-1', userId: 'u1', amount: 10000, period: 'MONTHLY', categoryId: 'cat-1',
      category: { name: 'Food' },
    }]);
    // groupBy returns a row with null categoryId — actualsMap update is skipped (if branch false)
    txMock.groupBy.mockResolvedValue([{ categoryId: null, _sum: { amount: 5000 } }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    // actualsMap['cat-1'] stays 0 → 0% of 10000 < 80% → no alert
    const alert = r.find((a: any) => a.type === 'BUDGET_ALERT');
    expect(alert).toBeUndefined();
  });

  it('groupBy row with null _sum.amount uses 0 fallback (line 307 amount ?? 0 true branch)', async () => {
    // _sum.amount is null → Number(null ?? 0) = 0 → actualsMap stays 0 → no alert
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-null-amt', userId: 'u1', amount: 10000, period: 'MONTHLY', categoryId: 'cat-na',
      category: { name: 'Transport' },
    }]);
    txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-na', _sum: { amount: null } }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    expect(r.find((a: any) => a.type === 'BUDGET_ALERT')).toBeUndefined();
  });

  it('a monthly and a quarterly budget on one category are each measured on their own spend', async () => {
    // Before, both periods' spend was added together under the category, so the monthly
    // budget read 180% while the Budgets page said 90%.
    budgetMock.findMany.mockResolvedValue([
      { id: 'b-m', userId: 'u1', amount: 10000, period: 'MONTHLY', categoryId: 'cat-shared', category: { name: 'Groceries' } },
      { id: 'b-q', userId: 'u1', amount: 30000, period: 'QUARTERLY', categoryId: 'cat-shared', category: { name: 'Groceries' } },
    ]);
    // Each period's query returns 9000: 90% of the month, 30% of the quarter.
    txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-shared', _sum: { amount: 9000 } }]);
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alerts = r.filter((a: any) => a.type === 'BUDGET_ALERT');
    expect(alerts.map((a: any) => [a.entityId, a.title])).toEqual([['b-m', 'Groceries at 90% of monthly budget']]);
  });

  it('measures a monthly budget over this IST month, as the Budgets page does', async () => {
    budgetMock.findMany.mockResolvedValue([
      { id: 'b-m', userId: 'u1', amount: 10000, period: 'MONTHLY', categoryId: 'cat-1', category: { name: 'Food' } },
    ]);
    txMock.groupBy.mockResolvedValue([]);
    await getUpcomingAlerts('u1', 'MEMBER');
    // Pinned to 15 April 2025: April in IST is [31 Mar 18:30Z, 30 Apr 18:30Z).
    const dates = txMock.groupBy.mock.calls.map((c: any[]) => c[0]?.where?.date).filter(Boolean);
    expect(dates).toContainEqual({ gte: new Date('2025-03-31T18:30:00.000Z'), lt: new Date('2025-04-30T18:30:00.000Z') });
  });

  it('budget with null category.name uses "Budget" fallback in alert title (line 321 ?? branch)', async () => {
    budgetMock.findMany.mockResolvedValue([{
      id: 'b-null-name', userId: 'u1', amount: 10000, period: 'MONTHLY', categoryId: 'cat-x',
      category: { name: null }, // null name → ?. returns null → ?? 'Budget' fallback
    }]);
    txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-x', _sum: { amount: 9000 } }]); // 90%
    const r = await getUpcomingAlerts('u1', 'MEMBER');
    const alert = r.find((a: any) => a.type === 'BUDGET_ALERT');
    expect(alert).toBeDefined();
    expect(alert!.title).toMatch(/^Budget at/);
  });

  // Oct-Dec quarter branch: currentMonth0 >= 9 && <= 11
  describe('QUARTERLY budget in October — triggers Oct-Dec qStart/qEnd branch', () => {
    const OCT_DATE = new Date('2025-10-15T12:00:00.000Z'); // month index = 9

    beforeAll(() => {
      vi.setSystemTime(OCT_DATE);
    });

    afterAll(() => {
      vi.setSystemTime(PINNED_DATE); // restore outer April pin
    });

    beforeEach(resetAllMocks);

    it('QUARTERLY budget ≥80% spent in October → BUDGET_ALERT (Oct-Dec branch)', async () => {
      budgetMock.findMany.mockResolvedValue([{
        id: 'b-oct-q', userId: 'u1', amount: 18000, period: 'QUARTERLY', categoryId: 'cat-oct',
        category: { name: 'Shopping' },
      }]);
      txMock.groupBy.mockResolvedValue([{ categoryId: 'cat-oct', _sum: { amount: 15500 } }]);
      const r = await getUpcomingAlerts('u1', 'MEMBER');
      const alert = r.find((a: any) => a.type === 'BUDGET_ALERT');
      expect(alert).toBeDefined();
      expect(alert!.entityId).toBe('b-oct-q');
    });
  });

  // ── Premium-cycle window per frequency ────────────────────────────────────
  // Clock is pinned to 2025-04-15; premiumDueDate 20 → next occurrence 2025-04-20.
  // A payment counts as "already paid" only if it lands inside the cycle window
  // (dueDate minus cycleMonths, dueDate]. Longer cycles accept older payments.
  describe('insurance premium cycle windows', () => {
    function policy(premiumFrequency: string | null, lastPaymentISO?: string) {
      return [{
        id: 'ins-cycle', policyName: 'Policy', providerName: 'Provider',
        premiumAmount: 10000, premiumDueDate: 20, premiumFrequency,
        ...(lastPaymentISO ? { transactions: [{ id: 'tx', date: new Date(lastPaymentISO) }] } : {}),
      }];
    }

    async function hasPremiumAlert() {
      const r = await getUpcomingAlerts('u1', 'MEMBER');
      return r.some((a: any) => a.type === 'INSURANCE_PREMIUM');
    }

    it.each([
      ['QUARTERLY', '2025-02-01T00:00:00.000Z'],   // window opens 2025-01-20
      ['HALF_YEARLY', '2024-11-01T00:00:00.000Z'], // window opens 2024-10-20
      ['ANNUALLY', '2024-06-01T00:00:00.000Z'],    // window opens 2024-04-20
    ])('%s: a payment inside the cycle window suppresses the alert', async (freq, paidAt) => {
      insMock.findMany.mockResolvedValue(policy(freq, paidAt));
      expect(await hasPremiumAlert()).toBe(false);
    });

    it.each([
      ['QUARTERLY', '2024-12-01T00:00:00.000Z'],   // before 2025-01-20
      ['HALF_YEARLY', '2024-09-01T00:00:00.000Z'], // before 2024-10-20
      ['ANNUALLY', '2024-03-01T00:00:00.000Z'],    // before 2024-04-20
    ])('%s: a payment older than the cycle window still raises the alert', async (freq, paidAt) => {
      insMock.findMany.mockResolvedValue(policy(freq, paidAt));
      expect(await hasPremiumAlert()).toBe(true);
    });

    it('SINGLE: any recorded payment settles the policy for good', async () => {
      // cycleMonths is null for single-premium policies — no recurring window applies.
      insMock.findMany.mockResolvedValue(policy('SINGLE', '2001-01-01T00:00:00.000Z'));
      expect(await hasPremiumAlert()).toBe(false);
    });

    it('SINGLE with no payment recorded still raises the alert', async () => {
      insMock.findMany.mockResolvedValue(policy('SINGLE'));
      expect(await hasPremiumAlert()).toBe(true);
    });

    it('an unrecognized frequency falls back to a 1-month cycle', async () => {
      insMock.findMany.mockResolvedValue(policy('FORTNIGHTLY', '2025-04-01T00:00:00.000Z'));
      expect(await hasPremiumAlert()).toBe(false); // inside the 2025-03-20 window
    });

    it('a null frequency also falls back to a 1-month cycle', async () => {
      insMock.findMany.mockResolvedValue(policy(null, '2025-01-01T00:00:00.000Z'));
      expect(await hasPremiumAlert()).toBe(true); // older than the 2025-03-20 window
    });
  });
});

// ─── Co-owned loans must not be counted twice ────────────────────────────────

describe('share-weighted liabilities', () => {
  const coOwned = {
    loanType: 'HOME',
    outstandingBalance: 5_000_000,
    userId: 'u1',
    owners: [
      { userId: 'u1', sharePercent: 60 },
      { userId: 'u2', sharePercent: 40 },
    ],
  };

  it('splits a co-owned loan by share instead of charging each owner the full amount', async () => {
    loanMock.findMany.mockResolvedValue([coOwned]);

    const forU1 = await computeNetWorthStatement('u1');
    const forU2 = await computeNetWorthStatement('u2');

    expect(forU1.totalLiabilities).toBe(3_000_000);
    expect(forU2.totalLiabilities).toBe(2_000_000);

    // The regression this guards: unweighted, both would read 5,000,000 and the family
    // would appear to owe 10,000,000 on a 5,000,000 loan.
    expect(forU1.totalLiabilities + forU2.totalLiabilities).toBe(5_000_000);
  });

  it('counts the whole loan once on the family-wide view', async () => {
    loanMock.findMany.mockResolvedValue([coOwned]);
    const familyWide = await computeNetWorthStatement();
    expect(familyWide.totalLiabilities).toBe(5_000_000);
  });

  it('gives a non-owner nothing, even though the query is owner-inclusive', async () => {
    loanMock.findMany.mockResolvedValue([coOwned]);
    const stranger = await computeNetWorthStatement('stranger');
    expect(stranger.totalLiabilities).toBe(0);
  });

  it('treats a legacy loan with no owner rows as fully the primary owner\'s', async () => {
    loanMock.findMany.mockResolvedValue([{ ...coOwned, owners: [] }]);
    const r = await computeNetWorthStatement('u1');
    expect(r.totalLiabilities).toBe(5_000_000);
  });

  it('weights the per-type breakdown too, not just the total', async () => {
    loanMock.findMany.mockResolvedValue([
      coOwned,
      { loanType: 'AUTO', outstandingBalance: 400_000, userId: 'u1', owners: [] },
    ]);
    const r = await computeNetWorthStatement('u1');
    expect(r.liabilities).toEqual({ HOME: 3_000_000, AUTO: 400_000 });
  });

  it('computeTotalLiabilities agrees with the statement', async () => {
    loanMock.findMany.mockResolvedValue([coOwned]);
    expect(await computeTotalLiabilities('u2')).toBe(2_000_000);
    expect(await computeTotalLiabilities()).toBe(5_000_000);
  });
});

// ─── Pre-EMI period changes what the alert says and how much it claims is due ─

describe('EMI alerts during a pre-EMI period', () => {
  const emiDay = new Date().getDate();

  function loanDue(over: Record<string, unknown> = {}) {
    return {
      id: 'loan-1', lenderName: 'HDFC', loanType: 'HOME', emiAmount: 50_000,
      emiDate: emiDay, userId: 'u1', owners: [], preEmiAmount: null, firstEmiDate: null,
      outstandingBalance: 5_000_000, interestRate: 9,
      ...over,
    };
  }

  it('alerts the full EMI once full repayment has started', async () => {
    loanMock.findMany.mockResolvedValue([loanDue()]);
    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    const emi = alerts.find((a: any) => a.type === 'EMI')!;
    expect(emi.title).toMatch(/^EMI:/);
    expect(emi.amount).toBe(50_000);
  });

  it('alerts ONE MONTH of pre-EMI interest, not the whole-period total', async () => {
    // `preEmiAmount` is the total across the entire gap (computePreEmi returns
    // monthly x months). This alert row is a single month's due, so using the stored
    // total overstated it by the length of the moratorium — a 6-month pre-EMI period
    // showed 6x the real outgo. 50L at 9% is 37,500/month regardless of the total.
    const future = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    loanMock.findMany.mockResolvedValue([
      loanDue({ firstEmiDate: future, preEmiAmount: 225_000 }),
    ]);
    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    const emi = alerts.find((a: any) => a.type === 'EMI')!;
    expect(emi.title).toMatch(/^Pre-EMI:/);
    expect(emi.amount).toBe(37_500);
  });

  it('still shows interest-only during the moratorium when nothing was recorded', async () => {
    // The alert no longer depends on the nullable stored total: during the moratorium
    // only interest is payable, so the full EMI is the wrong number whether or not a
    // pre-EMI figure was saved. Deriving it from balance and rate removes the
    // dependency entirely.
    const future = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    loanMock.findMany.mockResolvedValue([
      loanDue({ firstEmiDate: future, preEmiAmount: null }),
    ]);
    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    expect(alerts.find((a: any) => a.type === 'EMI')!.amount).toBe(37_500);
  });

  it('shows the full EMI once the moratorium has ended', async () => {
    const past = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    loanMock.findMany.mockResolvedValue([
      loanDue({ firstEmiDate: past, preEmiAmount: 225_000 }),
    ]);
    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    const emi = alerts.find((a: any) => a.type === 'EMI')!;
    expect(emi.title).toMatch(/^EMI:/);
    expect(emi.amount).toBe(50_000);
  });

  it('uses the full EMI once firstEmiDate has passed', async () => {
    const past = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    loanMock.findMany.mockResolvedValue([
      loanDue({ firstEmiDate: past, preEmiAmount: 12_000 }),
    ]);
    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    const emi = alerts.find((a: any) => a.type === 'EMI')!;
    expect(emi.title).toMatch(/^EMI:/);
    expect(emi.amount).toBe(50_000);
  });

  it('alerts a co-owner for their share of the payment, not the whole', async () => {
    loanMock.findMany.mockResolvedValue([
      loanDue({ owners: [{ userId: 'u1', sharePercent: 60 }, { userId: 'u2', sharePercent: 40 }] }),
    ]);
    const alerts = await getUpcomingAlerts('u2', 'MEMBER');
    expect(alerts.find((a: any) => a.type === 'EMI')!.amount).toBe(20_000);
  });
});

// ─── Subscription alerts ─────────────────────────────────────────────────────

describe('subscription alerts', () => {
  const PINNED = new Date('2025-04-15T12:00:00.000Z');

  beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(PINNED); });
  afterAll(() => { vi.useRealTimers(); });
  beforeEach(resetAllMocks);

  const sub = (over: Record<string, unknown> = {}) => ({
    id: 'sub-1',
    name: 'Netflix',
    status: 'ACTIVE',
    trialEndDate: null,
    // effectiveFrom matters now: the alert shows the price in effect on the date it will
    // actually be charged, not merely the newest row.
    prices: [{ amount: 649, effectiveFrom: new Date('2024-01-01') }],
    recurringRule: { nextRunDate: new Date('2025-04-18'), isActive: true, frequency: 'MONTHLY' },
    ...over,
  });

  it('warns before a trial converts — the point of tracking trials at all', async () => {
    subscriptionMock.findMany.mockResolvedValue([
      sub({ status: 'TRIALING', trialEndDate: new Date('2025-04-18') }),
    ]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    const trial = alerts.find((a: any) => a.type === 'SUBSCRIPTION_TRIAL')!;

    expect(trial.title).toMatch(/Trial ending: Netflix/);
    expect(trial.daysUntilDue).toBe(3);
    expect(trial.amount).toBe(649);
  });

  it('does not also raise a renewal alert for a converting trial', async () => {
    subscriptionMock.findMany.mockResolvedValue([
      sub({ status: 'TRIALING', trialEndDate: new Date('2025-04-18') }),
    ]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    expect(alerts.filter((a: any) => a.type === 'SUBSCRIPTION_RENEWAL')).toHaveLength(0);
  });

  it('alerts an upcoming renewal', async () => {
    subscriptionMock.findMany.mockResolvedValue([sub()]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    const renewal = alerts.find((a: any) => a.type === 'SUBSCRIPTION_RENEWAL')!;

    expect(renewal.title).toMatch(/Renews: Netflix/);
    expect(renewal.daysUntilDue).toBe(3);
  });

  it('ignores a renewal beyond the window', async () => {
    subscriptionMock.findMany.mockResolvedValue([
      sub({ recurringRule: { nextRunDate: new Date('2025-05-30'), isActive: true, frequency: 'MONTHLY' } }),
    ]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    expect(alerts.filter((a: any) => a.type === 'SUBSCRIPTION_RENEWAL')).toHaveLength(0);
  });

  it('says nothing about a subscription whose rule is inactive', async () => {
    // A cancelled subscription must not keep nagging about a renewal that will not happen.
    subscriptionMock.findMany.mockResolvedValue([
      sub({ recurringRule: { nextRunDate: new Date('2025-04-18'), isActive: false, frequency: 'MONTHLY' } }),
    ]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    expect(alerts.filter((a: any) => a.type === 'SUBSCRIPTION_RENEWAL')).toHaveLength(0);
  });

  it('handles a subscription with no rule and no price without throwing', async () => {
    subscriptionMock.findMany.mockResolvedValue([sub({ prices: [], recurringRule: null })]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    expect(alerts.filter((a: any) => String(a.type).startsWith('SUBSCRIPTION'))).toHaveLength(0);
  });

  it('treats TRIALING with no end date as an ordinary renewal', async () => {
    // Nothing to warn about converting, so it should behave like any active
    // subscription rather than falling silent.
    subscriptionMock.findMany.mockResolvedValue([
      sub({ status: 'TRIALING', trialEndDate: null }),
    ]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    expect(alerts.filter((a: any) => a.type === 'SUBSCRIPTION_TRIAL')).toHaveLength(0);
    expect(alerts.filter((a: any) => a.type === 'SUBSCRIPTION_RENEWAL')).toHaveLength(1);
  });

  it('omits the amount when no price is recorded', async () => {
    subscriptionMock.findMany.mockResolvedValue([sub({ prices: [] })]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    const renewal = alerts.find((a: any) => a.type === 'SUBSCRIPTION_RENEWAL')!;
    expect(renewal.amount).toBeUndefined();
  });

  it('omits the trial amount when no price covers the trial end date', async () => {
    subscriptionMock.findMany.mockResolvedValue([sub({
      status: 'TRIALING',
      trialEndDate: new Date('2025-04-18'),
      prices: [{ amount: 649, effectiveFrom: new Date('2030-01-01') }],
    })]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    expect(alerts.find((a: any) => a.type === 'SUBSCRIPTION_TRIAL')!.amount).toBeUndefined();
  });

  it('shows the price in effect on the RENEWAL date, not a future-dated one', async () => {
    // Recording "799 from 1 June" must not make the 18 April renewal claim 799.
    subscriptionMock.findMany.mockResolvedValue([sub({
      prices: [
        { amount: 649, effectiveFrom: new Date('2024-01-01') },
        { amount: 799, effectiveFrom: new Date('2025-06-01') },
      ],
    })]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    expect(alerts.find((a: any) => a.type === 'SUBSCRIPTION_RENEWAL')!.amount).toBe(649);
  });

  it('bounds the query to the alert window rather than loading everything', async () => {
    subscriptionMock.findMany.mockResolvedValue([]);
  assetMock.findMany.mockResolvedValue([]);

    await getUpcomingAlerts('u1', 'MEMBER');

    const where = subscriptionMock.findMany.mock.calls[0][0].where;
    expect(where.deletedAt).toBeNull();
    expect(where.userId).toBe('u1');
    expect(where.OR).toHaveLength(2);
  });

  it('ignores a trial that already ended', async () => {
    subscriptionMock.findMany.mockResolvedValue([
      sub({ status: 'TRIALING', trialEndDate: new Date('2025-04-01') }),
    ]);

    const alerts = await getUpcomingAlerts('u1', 'MEMBER');
    expect(alerts.filter((a: any) => a.type === 'SUBSCRIPTION_TRIAL')).toHaveLength(0);
  });
});

// ─── Other assets in net worth ───────────────────────────────────────────────

/**
 * An Asset records what secures a loan. RealEstate and GoldHolding are the detailed
 * trackers, and both are already counted, so an asset linked to one must not be counted
 * again — a flat would otherwise appear twice in net worth.
 */
describe('computeNetWorthStatement — other assets', () => {
  beforeEach(resetAllMocks);

  it('counts an asset that nothing else represents', async () => {
    // The gap this fixes: a car loan is a liability with no offsetting asset.
    assetMock.findMany.mockResolvedValue([
      { name: 'Swift Dzire', assetType: 'VEHICLE', value: 1200000 },
    ]);

    const r = await computeNetWorthStatement('u1');

    expect(r.assets.otherAssets).toBe(1200000);
    expect(r.otherAssetItems).toEqual([
      { name: 'Swift Dzire', assetType: 'VEHICLE', currentValue: 1200000 },
    ]);
  });

  it('adds them to the asset total', async () => {
    assetMock.findMany.mockResolvedValue([
      { name: 'Swift Dzire', assetType: 'VEHICLE', value: 1200000 },
    ]);

    const r = await computeNetWorthStatement('u1');
    expect(r.totalAssets).toBe(1200000);
  });

  it('EXCLUDES an asset already tracked as real estate or gold', async () => {
    // The query filters on both links, so a linked asset never reaches the sum. Asserting
    // the filter itself: counting a linked property would report the same flat twice.
    await computeNetWorthStatement('u1');

    expect(assetMock.findMany.mock.calls[0][0].where).toMatchObject({
      realEstateId: null,
      goldHoldingId: null,
    });
  });

  it('scopes to the requesting user, since an asset has a single owner', async () => {
    await computeNetWorthStatement('u1');
    expect(assetMock.findMany.mock.calls[0][0].where.userId).toBe('u1');
  });

  it('is family-wide when no user is given', async () => {
    await computeNetWorthStatement();
    expect(assetMock.findMany.mock.calls[0][0].where.userId).toBeUndefined();
  });

  it('reports zero when there are none, rather than undefined', async () => {
    const r = await computeNetWorthStatement('u1');
    expect(r.assets.otherAssets).toBe(0);
    expect(r.otherAssetItems).toEqual([]);
  });

  it('sums several assets', async () => {
    assetMock.findMany.mockResolvedValue([
      { name: 'Car', assetType: 'VEHICLE', value: 1200000 },
      { name: 'Watch', assetType: 'OTHER', value: 300000 },
    ]);

    const r = await computeNetWorthStatement('u1');
    expect(r.assets.otherAssets).toBe(1500000);
  });

  it('offsets a loan secured against it, instead of dropping net worth by the whole loan', async () => {
    // The point of the change, stated as an outcome rather than a field.
    // Liabilities are share-weighted in JS from findMany, not groupBy.
    loanMock.findMany.mockResolvedValue([
      { loanType: 'AUTO', outstandingBalance: 800000, userId: 'u1', owners: [] },
    ]);
    assetMock.findMany.mockResolvedValue([
      { name: 'Swift Dzire', assetType: 'VEHICLE', value: 1200000 },
    ]);

    const r = await computeNetWorthStatement('u1');
    expect(r.netWorth).toBe(1200000 - 800000);
  });
});
