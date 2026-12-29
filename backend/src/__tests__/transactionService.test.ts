/**
 * Tests for transactionService.
 *
 * Covers: filter/WHERE construction, getTransactionById,
 * createTransaction (INCOME/EXPENSE + TRANSFER double-entry), updateTransaction
 * (balance recalc, loan recalc, TRANSFER rejection), softDeleteTransaction (paired
 * cascade), getAllTransactionsForExport, buildCsv.
 *
 * transactionService uses default import prisma.
 * $transaction passthrough: fn receives same mock object as ptx/tx.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const prisma = {
    transaction: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    bankAccount: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    loan: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
    // A prepayment's own payment row is locked (assertNotPrepaymentPayment).
    loanPrepayment: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    insurancePolicy: {
      findFirst: vi.fn(),
    },
    // softDeleteTransaction refuses to delete a recurring rule's template.
    recurringRule: {
      findFirst: vi.fn(),
    },
    subscription: {
      findFirst: vi.fn(),
    },
    sIP: {
      findFirst: vi.fn(),
    },
    // updateTransaction reads the current category's type to decide whether a type
    // change makes it stale.
    category: {
      findUnique: vi.fn(),
    },
    sIPTransaction: {
      create: vi.fn(),
      delete: vi.fn(),
    },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  };
  return { default: prisma, prisma };
});

// Auto-categorization is unit-tested in categoryRuleService.test.ts; here we only
// assert when createTransaction consults it and what it does with the answer.
vi.mock('../services/accountService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/accountService')>()),
  // Statement figures are tested in accountService.test; here only that each write calls it.
  reapplyStatementBalances: vi.fn().mockResolvedValue([]),
}));

vi.mock('../services/categoryRuleService', () => ({
  resolveCategoryForTransaction: vi.fn(),
}));
// The category ↔ type check itself is unit-tested in categoryService.test.ts; here we
// only assert when each path consults it and with what.
vi.mock('../services/categoryService', () => ({
  assertCategoryMatchesTransactionType: vi.fn(),
}));

import prisma from '../config/prisma';
import { resolveCategoryForTransaction } from '../services/categoryRuleService';
import { assertCategoryMatchesTransactionType } from '../services/categoryService';
import { AppError } from '../utils/AppError';
import { renderRawSql } from './helpers/rawSql';
import { reapplyStatementBalances } from '../services/accountService';
import {
  getTransactions,
  getTransactionById,
  getTransferCounterpartCandidates,
  createTransaction,
  prepareTransaction,
  writeTransactionTx,
  convertTransactionToTransfer,
  unmarkOneSidedTransfer,
  convertTransactionToSIP,
  updateTransactionSIPLink,
  removeTransactionSIPLink,
  updateTransactionInsurancePolicyLink,
  updateTransactionLoanLink,
  removeTransactionLoanLink,
  linkTransactionsToLoan,
  PREPAYMENT_PAYMENT_LOCKED,
  removeTransactionInsurancePolicyLink,
  updateTransactionRefundLink,
  removeTransactionRefundLink,
  updateTransaction,
  softDeleteTransaction,
  getAllTransactionsForExport,
  buildCsv,
} from '../services/transactionService';

/** Every `$queryRaw` call so far, rendered (helpers/rawSql). */
const rawSqls = () => (prisma as any).$queryRaw.mock.calls.map((call: unknown[]) => renderRawSql(call).sql);
const txMock = (prisma as any).transaction;
const acctMock = (prisma as any).bankAccount;
const loanMock = (prisma as any).loan;
const prepaymentMock = (prisma as any).loanPrepayment;
const policyMock = (prisma as any).insurancePolicy;
const sipMock = (prisma as any).sIP;
const sipTxMock = (prisma as any).sIPTransaction;

const MOCK_TX = {
  id: 'tx-1',
  userId: 'u1',
  type: 'EXPENSE',
  amount: 1000,
  description: 'Test expense',
  date: new Date('2025-01-15'),
  bankAccountId: 'acct-1',
  loanId: null,
  insurancePolicyId: null,
  refundForTransactionId: null,
  transferPairId: null,
  deletedAt: null,
  tags: [] as string[],
  paymentMode: 'UPI',
  categoryId: null,
};

const MOCK_ACCOUNT = { id: 'acct-1', userId: 'u1', currentBalance: 50000 };
const MOCK_SIP = { id: 'sip-1', userId: 'u1', investmentId: 'inv-1', bankAccountId: null };
const MOCK_POLICY = { id: 'pol-1', userId: 'u1', policyName: 'Health Plan' };

beforeEach(() => {
  vi.clearAllMocks();
  prepaymentMock.findUnique.mockResolvedValue(null);
  prepaymentMock.findMany.mockResolvedValue([]);
  txMock.count.mockResolvedValue(0);
  txMock.findMany.mockResolvedValue([]);
  txMock.findUnique.mockResolvedValue(MOCK_TX);
  // updateTransaction re-reads fresh balance flags via findUniqueOrThrow after locking
  // (to guard against a stale read racing a concurrent applyAnchor) — delegate to
  // whatever findUnique currently resolves to, so every existing per-test override of
  // findUnique (which sets up `original`) applies to the re-read automatically too.
  txMock.findUniqueOrThrow.mockImplementation((...args: unknown[]) => txMock.findUnique(...args));
  txMock.findFirst.mockResolvedValue(null);
  // Default: the transaction is NOT a recurring template. Tests that exercise the guard
  // override this.
  (prisma as any).recurringRule.findFirst.mockResolvedValue(null);
  txMock.create.mockResolvedValue(MOCK_TX);
  txMock.update.mockResolvedValue({ ...MOCK_TX, deletedAt: new Date() });
  acctMock.findFirst.mockResolvedValue(MOCK_ACCOUNT);
  // Default: the linked account is a normal (non-cash) account, so updateTransaction's
  // paymentMode-away-from-CASH unlink check is a no-op unless a test overrides this.
  acctMock.findUnique.mockResolvedValue({ ...MOCK_ACCOUNT, isCashAccount: false });
  acctMock.update.mockResolvedValue(MOCK_ACCOUNT);
  loanMock.findFirst.mockResolvedValue(null);
  loanMock.update.mockResolvedValue({});
  policyMock.findFirst.mockResolvedValue(MOCK_POLICY);
  sipMock.findFirst.mockResolvedValue(MOCK_SIP);
  sipTxMock.create.mockResolvedValue({ id: 'sip-tx-1', investmentId: 'inv-1' });
  sipTxMock.delete.mockResolvedValue({ id: 'sip-tx-1' });
  (prisma as any).$transaction.mockImplementation(async (fn: any) => fn(prisma));
  (resolveCategoryForTransaction as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
  (assertCategoryMatchesTransactionType as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);
  (prisma as any).category.findUnique.mockResolvedValue(null);
});

// ─── Helper: capture WHERE from getTransactions ────────────────────────────────

async function getWhere(
  requesterId: string,
  role: string,
  filters: Parameters<typeof getTransactions>[2],
) {
  await getTransactions(requesterId, role, filters);
  const call = txMock.findMany.mock.calls[0]?.[0];
  return call?.where ?? {};
}

// ─────────────────────────────────────────────────────────────────────────────
// Role-based user scoping
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransactions — role scoping', () => {
  it('MEMBER: always scopes to requesterId regardless of filters.userId', async () => {
    const where = await getWhere('user-1', 'MEMBER', { userId: 'other-user' });
    expect(where.userId).toBe('user-1');
  });

  it('ADMIN with filters.userId: scopes to that specific user', async () => {
    const where = await getWhere('admin-1', 'ADMIN', { userId: 'user-2' });
    expect(where.userId).toBe('user-2');
  });

  it('ADMIN without filters.userId: no userId constraint (family-wide)', async () => {
    const where = await getWhere('admin-1', 'ADMIN', {});
    expect(where.userId).toBeUndefined();
  });

  it('always adds deletedAt: null to where clause', async () => {
    const where = await getWhere('user-1', 'MEMBER', {});
    expect(where.deletedAt).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Multi-value type filter
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransactions — type filter', () => {
  it('uses { in: [...] } when types array has multiple values', async () => {
    const where = await getWhere('user-1', 'MEMBER', { types: ['INCOME', 'EXPENSE'] });
    expect(where.type).toEqual({ in: ['INCOME', 'EXPENSE'] });
  });

  it('uses { in: [...] } even for a single-element types array', async () => {
    const where = await getWhere('user-1', 'MEMBER', { types: ['INCOME'] });
    expect(where.type).toEqual({ in: ['INCOME'] });
  });

  it('uses scalar string when only filters.type (singular) is provided', async () => {
    const where = await getWhere('user-1', 'MEMBER', { type: 'EXPENSE' });
    expect(where.type).toBe('EXPENSE');
  });

  it('types array takes precedence over singular type', async () => {
    const where = await getWhere('user-1', 'MEMBER', { types: ['INCOME'], type: 'EXPENSE' });
    expect(where.type).toEqual({ in: ['INCOME'] });
  });

  it('sets no type filter when neither types nor type is provided', async () => {
    const where = await getWhere('user-1', 'MEMBER', {});
    expect(where.type).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Multi-value category filter
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransactions — categoryId filter', () => {
  it('uses { in: [...] } for categoryIds array', async () => {
    const where = await getWhere('user-1', 'MEMBER', { categoryIds: ['cat-1', 'cat-2'] });
    expect(where.categoryId).toEqual({ in: ['cat-1', 'cat-2'] });
  });

  it('uses scalar string for singular categoryId', async () => {
    const where = await getWhere('user-1', 'MEMBER', { categoryId: 'cat-1' });
    expect(where.categoryId).toBe('cat-1');
  });

  it('categoryIds array takes precedence over singular categoryId', async () => {
    const where = await getWhere('user-1', 'MEMBER', { categoryIds: ['cat-1'], categoryId: 'cat-2' });
    expect(where.categoryId).toEqual({ in: ['cat-1'] });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Multi-value paymentMode filter
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransactions — paymentMode filter', () => {
  it('uses { in: [...] } for paymentModes array', async () => {
    const where = await getWhere('user-1', 'MEMBER', { paymentModes: ['UPI', 'CASH'] });
    expect(where.paymentMode).toEqual({ in: ['UPI', 'CASH'] });
  });

  it('uses scalar string for singular paymentMode', async () => {
    const where = await getWhere('user-1', 'MEMBER', { paymentMode: 'UPI' });
    expect(where.paymentMode).toBe('UPI');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// bankAccountId filter
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransactions — bankAccountId filter', () => {
  it('passes bankAccountId directly when provided', async () => {
    const where = await getWhere('user-1', 'MEMBER', { bankAccountId: 'acct-123' });
    expect(where.bankAccountId).toBe('acct-123');
  });

  it('does not set bankAccountId when not provided', async () => {
    const where = await getWhere('user-1', 'MEMBER', {});
    expect(where.bankAccountId).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Date / FY filter
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransactions — date filter', () => {
  it('FY filter sets date range (Apr 1 – Mar 31 in UTC+5:30)', async () => {
    const where = await getWhere('user-1', 'MEMBER', { fy: '2025-26' });
    expect(where.date).toEqual({
      gte: new Date('2025-03-31T18:30:00.000Z'),
      lte: new Date('2026-03-31T18:29:59.999Z'),
    });
  });

  it('explicit startDate/endDate narrow the FY date range when both are provided', async () => {
    const where = await getWhere('user-1', 'MEMBER', {
      fy: '2025-26',
      startDate: '2025-05-01',
      endDate: '2025-05-31',
    });
    expect((where.date as any).gte).toEqual(new Date('2025-04-30T18:30:00.000Z'));
    expect((where.date as any).lte).toEqual(new Date('2025-05-31T18:29:59.999Z'));
  });

  it('uses explicit startDate and endDate when no fy', async () => {
    const where = await getWhere('user-1', 'MEMBER', {
      startDate: '2025-01-01',
      endDate: '2025-06-30',
    });
    expect((where.date as any).gte).toEqual(new Date('2024-12-31T18:30:00.000Z'));
    expect((where.date as any).lte).toEqual(new Date('2025-06-30T18:29:59.999Z'));
  });

  it('keeps the FY lower bound when startDate falls before the FY start', async () => {
    // The bounds intersect (never widen): FY 2025-26 starts 2025-04-01 IST, so a
    // startDate of 2025-01-01 must NOT pull `gte` back outside the financial year.
    const where = await getWhere('user-1', 'MEMBER', { fy: '2025-26', startDate: '2025-01-01' });
    expect((where.date as any).gte).toEqual(new Date('2025-03-31T18:30:00.000Z'));
  });

  it('keeps the FY upper bound when endDate falls after the FY end', async () => {
    // Mirror of the above for the upper bound: an endDate past 2026-03-31 IST must
    // NOT push `lte` beyond the financial year.
    const where = await getWhere('user-1', 'MEMBER', { fy: '2025-26', endDate: '2026-12-31' });
    expect((where.date as any).lte).toEqual(new Date('2026-03-31T18:29:59.999Z'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Amount range filter
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransactions — amount filter', () => {
  it('applies minAmount and maxAmount as Prisma gte/lte', async () => {
    const where = await getWhere('user-1', 'MEMBER', { minAmount: 1000, maxAmount: 50000 });
    expect(where.amount).toEqual({ gte: 1000, lte: 50000 });
  });

  it('applies only minAmount when maxAmount is absent', async () => {
    const where = await getWhere('user-1', 'MEMBER', { minAmount: 5000 });
    expect((where.amount as any).gte).toBe(5000);
    expect((where.amount as any).lte).toBeUndefined();
  });
});

describe('getTransactions — amount filter (max only)', () => {
  it('applies only maxAmount when minAmount is absent', async () => {
    const where = await getWhere('user-1', 'MEMBER', { maxAmount: 2500 });
    expect(where.amount).toEqual({ lte: 2500 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Search filter
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransactions — uncategorized filter', () => {
  it('matches only rows that need a category: not transfers, SIP debits, loan EMIs or premiums', async () => {
    const where = await getWhere('user-1', 'MEMBER', { uncategorized: true });
    expect(where.categoryId).toBeNull();
    expect(where.transferPairId).toBeNull();
    expect(where.sipId).toBeNull();
    expect(where.loanId).toBeNull();
    expect(where.insurancePolicyId).toBeNull();
    expect(where.type).toEqual({ not: 'TRANSFER' });
  });

  it('combined with a link filter, both must hold (so it matches nothing), not one replacing the other', async () => {
    const where = await getWhere('user-1', 'MEMBER', { uncategorized: true, loanId: 'loan-1' });
    expect(where.loanId).toBeNull();
    expect(where.AND).toEqual([{ loanId: 'loan-1' }, { transferPairId: null }]);
  });

  it('advanceTaxFy filter matches both explicitly tagged and Advance Tax-categorized expenses for that FY', async () => {
    const where = await getWhere('user-1', 'MEMBER', { advanceTaxFy: '2026-27' });
    expect(where.AND).toEqual([
      expect.objectContaining({
        OR: [
          { advanceTaxFy: '2026-27' },
          expect.objectContaining({ advanceTaxFy: null, type: 'EXPENSE' }),
        ],
      }),
      { transferPairId: null },
    ]);
  });

  it('refundable=original keeps only expenses a refund may be tied to, alongside a search', async () => {
    const where = await getWhere('user-1', 'MEMBER', { refundable: 'original', search: 'flight' });
    expect(where.OR).toHaveLength(2);
    expect(where.AND).toEqual([{
      type: 'EXPENSE', transferPairId: null, sipTransactionId: null, advanceTaxFy: null,
      sipId: null, investmentId: null, fixedDepositId: null, recurringDepositId: null, goldHoldingId: null, realEstateId: null,
    }]);
  });

  it('refundable=refund keeps only unlinked credits, after any link filter', async () => {
    const where = await getWhere('user-1', 'MEMBER', { refundable: 'refund', loanId: 'loan-1' });
    expect(where.AND).toEqual([
      { loanId: 'loan-1' }, { transferPairId: null },
      {
        type: 'INCOME', transferPairId: null, sipId: null, sipTransactionId: null,
        insurancePolicyId: null, refundForTransactionId: null, advanceTaxFy: null,
        investmentId: null, fixedDepositId: null, recurringDepositId: null, goldHoldingId: null, realEstateId: null,
      },
    ]);
  });

  it('wins over a categoryIds filter rather than producing an impossible AND', async () => {
    const where = await getWhere('user-1', 'MEMBER', { uncategorized: true, categoryIds: ['cat-1'] });
    expect(where.categoryId).toBeNull();
  });

  it('adds nothing when absent', async () => {
    const where = await getWhere('user-1', 'MEMBER', {});
    expect(where).not.toHaveProperty('transferPairId');
  });
});

describe('getTransactions — link filters (Reports drill-down)', () => {
  it.each([
    ['loanId', 'loan-1'], ['sipId', 'sip-1'], ['insurancePolicyId', 'pol-1'], ['subscriptionId', 'sub-1'],
  ])('%s keeps the rows paying that item, never transfers', async (key, id) => {
    const where = await getWhere('user-1', 'MEMBER', { [key]: id });
    expect(where.AND).toEqual([{ [key]: id }, { transferPairId: null }]);
    expect(where.userId).toBe('user-1');
  });

  it('sits alongside a search (AND next to its OR)', async () => {
    const where = await getWhere('user-1', 'MEMBER', { sipId: 'sip-1', search: 'nav' });
    expect(where.OR).toHaveLength(2);
    expect(where.AND).toEqual([{ sipId: 'sip-1' }, { transferPairId: null }]);
  });

  it('adds nothing when absent', async () => {
    const where = await getWhere('user-1', 'MEMBER', {});
    expect(where).not.toHaveProperty('AND');
  });
});

describe('getTransactions — search filter', () => {
  it('applies case-insensitive contains on description and remark', async () => {
    const where = await getWhere('user-1', 'MEMBER', { search: 'coffee' });
    expect(where.OR).toEqual([
      { description: { contains: 'coffee', mode: 'insensitive' } },
      { remark: { contains: 'coffee', mode: 'insensitive' } },
    ]);
  });
});

describe('getTransactions — transfer metadata', () => {
  it('marks transfer pairs as credit-card bill payments when the incoming leg is a credit-card account', async () => {
    txMock.count.mockResolvedValue(1);
    txMock.findMany
      .mockResolvedValueOnce([{
        ...MOCK_TX,
        id: 'tx-bank-leg',
        type: 'EXPENSE',
        transferPairId: 'pair-cc',
        bankAccount: { bankName: 'HDFC Bank', accountNumberLast4: '1111', accountType: 'SAVINGS' },
      }])
      .mockResolvedValueOnce([
        {
          id: 'tx-bank-leg',
          type: 'EXPENSE',
          transferPairId: 'pair-cc',
          bankAccount: { bankName: 'HDFC Bank', accountNumberLast4: '1111', accountType: 'SAVINGS' },
        },
        {
          id: 'tx-card-leg',
          type: 'INCOME',
          transferPairId: 'pair-cc',
          bankAccount: { bankName: 'ICICI Bank', accountNumberLast4: '1234', accountType: 'CREDIT_CARD' },
        },
      ]);

    const result = await getTransactions('u1', 'MEMBER', {});

    expect(txMock.findMany.mock.calls[1][0]).toMatchObject({
      where: { transferPairId: { in: ['pair-cc'] }, deletedAt: null },
    });
    expect(result.items[0]).toMatchObject({
      isCreditCardBillPayment: true,
      creditCardAccount: { bankName: 'ICICI Bank', accountNumberLast4: '1234', accountType: 'CREDIT_CARD' },
      transferCounterpartyAccount: { bankName: 'ICICI Bank', accountNumberLast4: '1234', accountType: 'CREDIT_CARD' },
    });
  });

  it('short-circuits without a second query when no item is part of a transfer pair', async () => {
    txMock.count.mockResolvedValue(1);
    txMock.findMany.mockResolvedValueOnce([{ ...MOCK_TX, id: 'tx-plain', transferPairId: null }]);

    const result = await getTransactions('u1', 'MEMBER', {});

    // Only the page query ran — the transfer-legs lookup is skipped entirely.
    expect(txMock.findMany).toHaveBeenCalledTimes(1);
    expect(result.items[0]).toMatchObject({
      id: 'tx-plain',
      isCreditCardBillPayment: false,
      creditCardAccount: null,
      transferCounterpartyAccount: null,
    });
  });

  it('defaults to null metadata for unpaired items, orphaned pair ids, and legs with no pair id', async () => {
    txMock.count.mockResolvedValue(2);
    txMock.findMany
      .mockResolvedValueOnce([
        { ...MOCK_TX, id: 'tx-orphan', transferPairId: 'pair-missing' },
        { ...MOCK_TX, id: 'tx-unpaired', transferPairId: null },
      ])
      // The legs query returns a row whose transferPairId is null, so it is skipped
      // when building the pair map — leaving 'pair-missing' with no entry at all.
      .mockResolvedValueOnce([{ id: 'leg-no-pair', type: 'EXPENSE', transferPairId: null, bankAccount: null }]);

    const result = await getTransactions('u1', 'MEMBER', {});

    expect(result.items[0]).toMatchObject({
      id: 'tx-orphan',
      isCreditCardBillPayment: false,
      creditCardAccount: null,
      transferCounterpartyAccount: null,
    });
    expect(result.items[1]).toMatchObject({
      id: 'tx-unpaired',
      isCreditCardBillPayment: false,
      creditCardAccount: null,
      transferCounterpartyAccount: null,
    });
  });

  it('reports a transfer counterparty without flagging it as a credit-card bill payment', async () => {
    txMock.count.mockResolvedValue(1);
    txMock.findMany
      .mockResolvedValueOnce([{ ...MOCK_TX, id: 'tx-a', type: 'EXPENSE', transferPairId: 'pair-b2b' }])
      .mockResolvedValueOnce([
        { id: 'tx-a', type: 'EXPENSE', transferPairId: 'pair-b2b', bankAccount: { bankName: 'HDFC Bank', accountNumberLast4: '1111', accountType: 'SAVINGS' } },
        // Incoming leg is a SAVINGS account, not CREDIT_CARD → not a bill payment.
        { id: 'tx-b', type: 'INCOME', transferPairId: 'pair-b2b', bankAccount: { bankName: 'SBI', accountNumberLast4: '2222', accountType: 'SAVINGS' } },
      ]);

    const result = await getTransactions('u1', 'MEMBER', {});

    expect(result.items[0]).toMatchObject({
      isCreditCardBillPayment: false,
      creditCardAccount: null,
      transferCounterpartyAccount: { bankName: 'SBI', accountNumberLast4: '2222', accountType: 'SAVINGS' },
    });
  });

  it('falls back to a null counterparty when the paired leg has no bank account', async () => {
    txMock.count.mockResolvedValue(1);
    txMock.findMany
      .mockResolvedValueOnce([{ ...MOCK_TX, id: 'tx-a', type: 'EXPENSE', transferPairId: 'pair-null-acct' }])
      .mockResolvedValueOnce([
        { id: 'tx-a', type: 'EXPENSE', transferPairId: 'pair-null-acct', bankAccount: null },
        { id: 'tx-b', type: 'INCOME', transferPairId: 'pair-null-acct', bankAccount: null },
      ]);

    const result = await getTransactions('u1', 'MEMBER', {});

    expect(result.items[0]).toMatchObject({
      isCreditCardBillPayment: false,
      creditCardAccount: null,
      transferCounterpartyAccount: null,
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getTransactionById
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransactionById', () => {
  it('returns transaction when found and requester owns it', async () => {
    const result = await getTransactionById('tx-1', 'u1', 'MEMBER');
    expect(result).toBe(MOCK_TX);
  });

  it('throws NotFound when transaction does not exist', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(getTransactionById('tx-x', 'u1', 'MEMBER')).rejects.toThrow(/not found/i);
  });

  it('throws NotFound when transaction has deletedAt set (soft-deleted)', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, deletedAt: new Date() });
    await expect(getTransactionById('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/not found/i);
  });

  it('throws Forbidden when MEMBER requests another user\'s transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, userId: 'u2' });
    await expect(getTransactionById('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/forbidden|access denied/i);
  });

  it('ADMIN can access any user\'s transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, userId: 'u2' });
    const result = await getTransactionById('tx-1', 'admin-1', 'ADMIN');
    expect(result).toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getTransferCounterpartCandidates
// ─────────────────────────────────────────────────────────────────────────────

describe('getTransferCounterpartCandidates', () => {
  const CANDIDATE_SOURCE = {
    ...MOCK_TX,
    id: 'tx-debit',
    userId: 'u1',
    type: 'EXPENSE',
    amount: 350000,
    date: new Date('2026-04-15'),
    bankAccountId: 'acct-src',
    transferPairId: null,
  };

  it('queries for the opposite leg on the counterparty account, excluding already-linked rows', async () => {
    txMock.findUnique.mockResolvedValue(CANDIDATE_SOURCE);
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });
    txMock.findMany.mockResolvedValue([{ id: 'tx-credit-1' }]);

    const result = await getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-dest');

    expect(acctMock.findFirst).toHaveBeenCalledWith({ where: { id: 'acct-dest', userId: 'u1', isActive: true } });
    expect(txMock.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: { not: 'tx-debit' },
        userId: 'u1',
        deletedAt: null,
        transferPairId: null,
        bankAccountId: 'acct-dest',
        type: 'INCOME', // opposite of the EXPENSE source
        amount: 350000,
        date: new Date('2026-04-15'),
        sipId: null,
        sipTransactionId: null,
        insurancePolicyId: null,
        subscriptionId: null,
        refundForTransactionId: null,
        loanId: null,
        advanceTaxFy: null,
      }),
      orderBy: { createdAt: 'asc' },
    }));
    expect(result).toEqual([{ id: 'tx-credit-1' }]);
  });

  it('looks for an EXPENSE counterpart when the source transaction is INCOME', async () => {
    txMock.findUnique.mockResolvedValue({ ...CANDIDATE_SOURCE, type: 'INCOME', bankAccountId: 'acct-card' });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-bank', userId: 'u1' });

    await getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-bank');

    expect(txMock.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ type: 'EXPENSE', bankAccountId: 'acct-bank' }),
    }));
  });

  it('rejects an unknown transaction', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(getTransferCounterpartCandidates('tx-x', 'u1', 'MEMBER', 'acct-dest'))
      .rejects.toThrow(/Transaction not found/i);
  });

  it('rejects a soft-deleted transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...CANDIDATE_SOURCE, deletedAt: new Date() });
    await expect(getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-dest'))
      .rejects.toThrow(/Transaction not found/i);
  });

  it("forbids a MEMBER from reading another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...CANDIDATE_SOURCE, userId: 'other-user' });
    await expect(getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-dest'))
      .rejects.toThrow(/Forbidden/i);
  });

  it("allows an ADMIN to read another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...CANDIDATE_SOURCE, userId: 'other-user' });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'other-user' });

    await getTransferCounterpartCandidates('tx-debit', 'admin-1', 'ADMIN', 'acct-dest');

    // Candidates are scoped to the transaction OWNER, not the requesting admin.
    expect(txMock.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'other-user' }),
    }));
  });

  it('rejects a transaction that is already part of a transfer pair', async () => {
    txMock.findUnique.mockResolvedValue({ ...CANDIDATE_SOURCE, transferPairId: 'pair-1' });
    await expect(getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-dest'))
      .rejects.toThrow(/already marked as a transfer/i);
  });

  it('rejects a subscription-linked transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...CANDIDATE_SOURCE, subscriptionId: 'sub-1' });
    await expect(getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-dest'))
      .rejects.toThrow(/Subscription-linked transactions cannot be converted to transfers/i);
  });

  it('rejects a transaction that is neither INCOME nor EXPENSE', async () => {
    txMock.findUnique.mockResolvedValue({ ...CANDIDATE_SOURCE, type: 'TRANSFER' });
    await expect(getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-dest'))
      .rejects.toThrow(/Only income or expense/i);
  });

  it('rejects a transaction with no bank account', async () => {
    txMock.findUnique.mockResolvedValue({ ...CANDIDATE_SOURCE, bankAccountId: null });
    await expect(getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-dest'))
      .rejects.toThrow(/Bank account is required/i);
  });

  it('rejects a counterparty account identical to the source account', async () => {
    txMock.findUnique.mockResolvedValue(CANDIDATE_SOURCE);
    await expect(getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-src'))
      .rejects.toThrow(/must be different/i);
  });

  it('rejects a counterparty account that does not belong to the transaction owner', async () => {
    txMock.findUnique.mockResolvedValue(CANDIDATE_SOURCE);
    acctMock.findFirst.mockResolvedValue(null);
    await expect(getTransferCounterpartCandidates('tx-debit', 'u1', 'MEMBER', 'acct-dest'))
      .rejects.toThrow(/Counterparty bank account not found/i);
    // A deleted (inactive) account is not offered as a counterparty either.
    expect(acctMock.findFirst).toHaveBeenCalledWith({
      where: { id: 'acct-dest', userId: CANDIDATE_SOURCE.userId, isActive: true },
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// createTransaction — INCOME / EXPENSE
// ─────────────────────────────────────────────────────────────────────────────

describe('createTransaction — INCOME/EXPENSE', () => {
  const BASE_DATA = {
    amount: 5000,
    type: 'EXPENSE',
    description: 'Groceries',
    date: '2025-04-01',
    bankAccountId: 'acct-1',
  };

  it('throws NotFound when source bank account does not belong to user', async () => {
    acctMock.findFirst.mockResolvedValue(null);
    await expect(createTransaction('u1', BASE_DATA)).rejects.toThrow(/not found/i);
  });

  it('creates transaction and updates account balance for EXPENSE', async () => {
    await createTransaction('u1', BASE_DATA);
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: 'EXPENSE', amount: 5000, userId: 'u1' }),
      }),
    );
    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ currentBalance: { increment: -5000 } }),
      }),
    );
  });

  it('creates transaction and increments account balance for INCOME', async () => {
    await createTransaction('u1', { ...BASE_DATA, type: 'INCOME' });
    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ currentBalance: { increment: 5000 } }),
      }),
    );
  });

  it('throws NotFound when loanId references unknown loan', async () => {
    loanMock.findFirst.mockResolvedValue(null);
    await expect(
      createTransaction('u1', { ...BASE_DATA, loanId: 'loan-99' }),
    ).rejects.toThrow(/not found/i);
  });

  it('links an EXPENSE to a loan the user holds or co-owns, and leaves the loan balance alone', async () => {
    loanMock.findFirst.mockResolvedValue({ id: 'loan-1' });
    await createTransaction('u1', { ...BASE_DATA, amount: 2000, loanId: 'loan-1' });
    // Shared lock first, so an owners rewrite in flight can't leave a removed co-owner's EMI.
    expect(rawSqls()).toContain('SELECT id FROM "Loan" WHERE id = $1 FOR KEY SHARE');
    expect(loanMock.findFirst).toHaveBeenCalledWith({
      where: { id: 'loan-1', OR: [{ userId: 'u1' }, { owners: { some: { userId: 'u1' } } }] },
      select: { id: true },
    });
    expect(txMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ loanId: 'loan-1' }),
    }));
    expect(loanMock.update).not.toHaveBeenCalled();
  });

  it('links a payment larger than the stored balance (a closed loan\'s late EMI): the link only records', async () => {
    loanMock.findFirst.mockResolvedValue({ id: 'loan-1' });
    await createTransaction('u1', { ...BASE_DATA, amount: 50_000, loanId: 'loan-1' });
    expect(txMock.create).toHaveBeenCalled();
    expect(loanMock.update).not.toHaveBeenCalled();
  });

  it('does NOT link loan for INCOME type (loanId only valid for EXPENSE)', async () => {
    loanMock.findFirst.mockResolvedValue({ id: 'loan-1', outstandingBalance: 10000, userId: 'u1' });
    await createTransaction('u1', { ...BASE_DATA, type: 'INCOME', loanId: 'loan-1' });
    // loanMock.findFirst not called for INCOME
    expect(loanMock.findFirst).not.toHaveBeenCalled();
    expect(loanMock.update).not.toHaveBeenCalled();
  });

  it('links an expense transaction to an insurance policy', async () => {
    await createTransaction('u1', { ...BASE_DATA, insurancePolicyId: 'pol-1' });
    expect(policyMock.findFirst).toHaveBeenCalledWith({ where: { id: 'pol-1', userId: 'u1' } });
    expect(txMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ insurancePolicyId: 'pol-1' }),
    }));
  });

  it('throws NotFound when insurancePolicyId references an unknown policy', async () => {
    policyMock.findFirst.mockResolvedValue(null);
    await expect(
      createTransaction('u1', { ...BASE_DATA, insurancePolicyId: 'pol-x' }),
    ).rejects.toThrow(/not found/i);
  });

  it('rejects linking both loan and insurance policy on one transaction', async () => {
    loanMock.findFirst.mockResolvedValue({ id: 'loan-1', outstandingBalance: 10000, userId: 'u1' });
    await expect(
      createTransaction('u1', { ...BASE_DATA, loanId: 'loan-1', insurancePolicyId: 'pol-1' }),
    ).rejects.toThrow(/either a loan or an insurance policy/i);
  });

  it('rejects linking subscriptionId alongside loanId or insurancePolicyId', async () => {
    await expect(
      createTransaction('u1', { ...BASE_DATA, subscriptionId: 'sub-1', loanId: 'loan-1' }),
    ).rejects.toThrow(/Subscription-linked transactions cannot also be linked to a loan or an insurance policy/i);
    await expect(
      createTransaction('u1', { ...BASE_DATA, subscriptionId: 'sub-1', insurancePolicyId: 'pol-1' }),
    ).rejects.toThrow(/Subscription-linked transactions cannot also be linked to a loan or an insurance policy/i);
  });

  it('links an INCOME transaction to the expense it refunds', async () => {
    txMock.findFirst.mockResolvedValue({ id: 'expense-1', transferPairId: null });

    await createTransaction('u1', { ...BASE_DATA, type: 'INCOME', refundForTransactionId: 'expense-1' });

    expect(txMock.findFirst).toHaveBeenCalledWith({
      where: { id: 'expense-1', userId: 'u1', deletedAt: null, type: 'EXPENSE' },
      select: {
        id: true, transferPairId: true, sipId: true, sipTransactionId: true, advanceTaxFy: true, investmentId: true, fixedDepositId: true,
        recurringDepositId: true, goldHoldingId: true, realEstateId: true,
      },
    });
    expect(txMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ refundForTransactionId: 'expense-1' }),
    }));
  });

  it('rejects a refund link on a non-INCOME transaction', async () => {
    await expect(
      createTransaction('u1', { ...BASE_DATA, type: 'EXPENSE', refundForTransactionId: 'expense-1' }),
    ).rejects.toThrow(/Only incoming transactions can be linked as refunds/i);
    expect(txMock.create).not.toHaveBeenCalled();
  });

  it('throws NotFound when the refunded expense does not exist', async () => {
    txMock.findFirst.mockResolvedValue(null);
    await expect(
      createTransaction('u1', { ...BASE_DATA, type: 'INCOME', refundForTransactionId: 'expense-x' }),
    ).rejects.toThrow(/Original expense transaction not found/i);
  });

  it('rejects refunding a transfer leg', async () => {
    txMock.findFirst.mockResolvedValue({ id: 'expense-1', transferPairId: 'pair-1' });
    await expect(
      createTransaction('u1', { ...BASE_DATA, type: 'INCOME', refundForTransactionId: 'expense-1' }),
    ).rejects.toThrow(/Transfer transactions cannot be refunded/i);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// createTransaction — CASH paymentMode auto-resolve to the user's cash account
// ─────────────────────────────────────────────────────────────────────────────

describe('writeTransactionTx — inside a caller transaction', () => {
  it('writes the row and the account balance through the given client, opening no transaction of its own', async () => {
    loanMock.findFirst.mockResolvedValue({ id: 'loan-1' });
    txMock.create.mockResolvedValue({ id: 'tx-new' });
    const data = { bankAccountId: 'acct-1', amount: 5000, type: 'EXPENSE', description: 'EMI', date: '2026-12-01', loanId: 'loan-1' };
    const categoryId = await prepareTransaction('user-1', data);

    const result = await writeTransactionTx(prisma as any, 'user-1', data, categoryId);

    expect((prisma as any).$transaction).not.toHaveBeenCalled();
    expect(result).toMatchObject({ id: 'tx-new' });
    expect(acctMock.update).toHaveBeenCalledWith({ where: { id: 'acct-1' }, data: { currentBalance: { increment: -5000 } } });
    // The loan link only records; recordLoanPrepayment lowers the balance itself.
    expect(loanMock.update).not.toHaveBeenCalled();
  });

  it('prepareTransaction refuses a transfer with no destination before any write', async () => {
    await expect(prepareTransaction('user-1', { amount: 1, type: 'TRANSFER', description: 'x', date: '2026-12-01' }))
      .rejects.toThrow('transferToAccountId is required');
    expect(txMock.create).not.toHaveBeenCalled();
  });
});

describe('createTransaction — CASH auto-resolve', () => {
  const CASH_DATA = {
    amount: 300,
    type: 'EXPENSE',
    paymentMode: 'CASH',
    description: 'Street food',
    date: '2025-04-01',
  };
  const CASH_ACCOUNT = { id: 'cash-1', userId: 'u1', isCashAccount: true, currentBalance: 0 };

  it('auto-resolves to the cash account for a CASH EXPENSE with no bankAccountId', async () => {
    acctMock.findFirst.mockResolvedValue(CASH_ACCOUNT);

    await createTransaction('u1', CASH_DATA);

    expect(acctMock.findFirst).toHaveBeenCalledWith({ where: { userId: 'u1', isCashAccount: true } });
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: 'cash-1' }) }),
    );
    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cash-1' },
        data: { currentBalance: { increment: -300 } },
      }),
    );
  });

  it('auto-resolves to the cash account for a CASH INCOME with no bankAccountId', async () => {
    acctMock.findFirst.mockResolvedValue(CASH_ACCOUNT);

    await createTransaction('u1', { ...CASH_DATA, type: 'INCOME' });

    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: 'cash-1' }) }),
    );
    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'cash-1' },
        data: { currentBalance: { increment: 300 } },
      }),
    );
  });

  it('does not override an explicitly chosen bankAccountId even when paymentMode is CASH', async () => {
    acctMock.findFirst.mockResolvedValue({ id: 'acct-1', userId: 'u1' });

    await createTransaction('u1', { ...CASH_DATA, bankAccountId: 'acct-1' });

    // Only the ownership-validation lookup runs; the cash-account lookup is skipped
    // because bankAccountId was already supplied.
    expect(acctMock.findFirst).toHaveBeenCalledTimes(1);
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: 'acct-1' }) }),
    );
  });

  it('self-heals by provisioning a cash account when the user has none yet', async () => {
    acctMock.findFirst.mockResolvedValue(null);
    acctMock.create.mockResolvedValue({ id: 'cash-new', userId: 'u1', isCashAccount: true });

    await createTransaction('u1', CASH_DATA);

    expect(acctMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: 'u1', isCashAccount: true }) }),
    );
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: 'cash-new' }) }),
    );
  });

  it('does not auto-resolve for a non-CASH paymentMode with no bankAccountId', async () => {
    await createTransaction('u1', { ...CASH_DATA, paymentMode: 'UPI' });

    expect(acctMock.findFirst).not.toHaveBeenCalled();
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: undefined }) }),
    );
  });

  it('does not auto-resolve for a TRANSFER even with paymentMode CASH (source/dest are always explicit)', async () => {
    acctMock.findFirst
      .mockResolvedValueOnce({ id: 'acct-src', userId: 'u1' })
      .mockResolvedValueOnce({ id: 'acct-dest', userId: 'u1' });

    await createTransaction('u1', {
      amount: 500,
      type: 'TRANSFER',
      paymentMode: 'CASH',
      description: 'To savings',
      date: '2025-04-01',
      bankAccountId: 'acct-src',
      transferToAccountId: 'acct-dest',
    });

    // Only the two ownership-validation lookups (source, destination) — no cash-account lookup.
    expect(acctMock.findFirst).toHaveBeenCalledTimes(2);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// createTransaction — TRANSFER (double-entry)
// ─────────────────────────────────────────────────────────────────────────────

describe('createTransaction — rule-based auto-categorization', () => {
  const resolveMock = resolveCategoryForTransaction as ReturnType<typeof vi.fn>;
  const DATA = {
    amount: 250,
    type: 'EXPENSE',
    description: 'UPI/P2M/99/SWIGGY',
    date: '2025-04-01',
    bankAccountId: 'acct-1',
  };

  it('assigns the category resolved from the owner\'s rules when none is given', async () => {
    resolveMock.mockResolvedValue('cat-food');
    await createTransaction('u1', DATA);
    expect(resolveMock).toHaveBeenCalledWith('u1', { type: 'EXPENSE', description: 'UPI/P2M/99/SWIGGY' });
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ categoryId: 'cat-food' }) }),
    );
  });

  it('resolves before opening the DB transaction, so regex evaluation never holds row locks', async () => {
    const order: string[] = [];
    resolveMock.mockImplementation(async () => { order.push('resolve'); return 'cat-food'; });
    (prisma as any).$transaction.mockImplementation(async (fn: any) => { order.push('$transaction'); return fn(prisma); });
    await createTransaction('u1', DATA);
    expect(order).toEqual(['resolve', '$transaction']);
  });

  it('leaves categoryId unset when no rule matches', async () => {
    await createTransaction('u1', DATA);
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ categoryId: undefined }) }),
    );
  });

  it('never overrides an explicitly chosen category (and does not consult rules)', async () => {
    await createTransaction('u1', { ...DATA, categoryId: 'cat-explicit' });
    expect(resolveMock).not.toHaveBeenCalled();
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ categoryId: 'cat-explicit' }) }),
    );
  });

  it('does not consult rules for a TRANSFER', async () => {
    acctMock.findFirst.mockResolvedValue({ ...MOCK_ACCOUNT, id: 'acct-2' });
    txMock.create.mockResolvedValue({ ...MOCK_TX, id: 'debit-1' });
    await createTransaction('u1', { ...DATA, type: 'TRANSFER', transferToAccountId: 'acct-2' });
    expect(resolveMock).not.toHaveBeenCalled();
  });
});

describe('createTransaction — category ↔ type validation', () => {
  const assertMock = assertCategoryMatchesTransactionType as ReturnType<typeof vi.fn>;
  const DATA = { amount: 100, type: 'EXPENSE', description: 'Groceries', date: '2025-04-01', bankAccountId: 'acct-1' };

  it('validates a caller-chosen category against the transaction type, before any DB write', async () => {
    const order: string[] = [];
    assertMock.mockImplementation(async () => { order.push('assert'); });
    (prisma as any).$transaction.mockImplementation(async (fn: any) => { order.push('$transaction'); return fn(prisma); });

    await createTransaction('u1', { ...DATA, categoryId: 'cat-food' });

    expect(assertMock).toHaveBeenCalledWith('cat-food', 'EXPENSE');
    expect(order).toEqual(['assert', '$transaction']);
  });

  it('writes nothing when the category is rejected', async () => {
    assertMock.mockRejectedValue(AppError.badRequest('Category "Salary" is an income category'));
    await expect(createTransaction('u1', { ...DATA, categoryId: 'cat-sal' })).rejects.toMatchObject({ statusCode: 400 });
    expect((prisma as any).$transaction).not.toHaveBeenCalled();
    expect(txMock.create).not.toHaveBeenCalled();
  });

  it('does not re-validate a rule-derived category (rules are type-matched already)', async () => {
    (resolveCategoryForTransaction as ReturnType<typeof vi.fn>).mockResolvedValue('cat-food');
    await createTransaction('u1', DATA);
    expect(assertMock).not.toHaveBeenCalled();
  });

  it('rejects a category on a TRANSFER (the check refuses the TRANSFER type) with no legs written', async () => {
    assertMock.mockRejectedValue(AppError.badRequest('Transfers cannot be categorized'));
    await expect(createTransaction('u1', { ...DATA, type: 'TRANSFER', transferToAccountId: 'acct-2', categoryId: 'cat-food' }))
      .rejects.toThrow('Transfers cannot be categorized');
    expect(assertMock).toHaveBeenCalledWith('cat-food', 'TRANSFER');
    expect(txMock.create).not.toHaveBeenCalled();
  });

  it('never writes a category onto transfer legs', async () => {
    acctMock.findFirst.mockResolvedValue({ ...MOCK_ACCOUNT, id: 'acct-2' });
    txMock.create.mockResolvedValue({ ...MOCK_TX, id: 'debit-1' });
    await createTransaction('u1', { ...DATA, type: 'TRANSFER', transferToAccountId: 'acct-2' });
    expect(txMock.create).toHaveBeenCalledTimes(2);
    for (const [call] of txMock.create.mock.calls) {
      expect(call.data).not.toHaveProperty('categoryId');
    }
  });
});

describe('updateTransaction — category ↔ type validation', () => {
  const assertMock = assertCategoryMatchesTransactionType as ReturnType<typeof vi.fn>;
  const catFindMock = () => (prisma as any).category.findUnique as ReturnType<typeof vi.fn>;
  const CATEGORIZED = { ...MOCK_TX, type: 'EXPENSE', categoryId: 'cat-food' };
  const updateData = () => txMock.update.mock.calls[0][0].data;

  it('validates a category change against the row\'s own type (e.g. a bulk re-categorize)', async () => {
    txMock.findUnique.mockResolvedValue(CATEGORIZED);
    await updateTransaction('tx-1', 'u1', 'MEMBER', { categoryId: 'cat-rent' });
    expect(assertMock).toHaveBeenCalledWith('cat-rent', 'EXPENSE', prisma);
  });

  it('rolls back (no update) when the new category is rejected', async () => {
    txMock.findUnique.mockResolvedValue(CATEGORIZED);
    assertMock.mockRejectedValue(AppError.badRequest('mismatch'));
    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { categoryId: 'cat-sal' })).rejects.toMatchObject({ statusCode: 400 });
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('does not validate an unchanged category the edit form merely resends', async () => {
    txMock.findUnique.mockResolvedValue(CATEGORIZED);
    await updateTransaction('tx-1', 'u1', 'MEMBER', { description: 'Renamed', categoryId: 'cat-food', type: 'EXPENSE' });
    expect(assertMock).not.toHaveBeenCalled();
  });

  it('does not validate clearing the category', async () => {
    txMock.findUnique.mockResolvedValue(CATEGORIZED);
    await updateTransaction('tx-1', 'u1', 'MEMBER', { categoryId: null });
    expect(assertMock).not.toHaveBeenCalled();
    expect(updateData().categoryId).toBeNull();
  });

  it('clears a category that a type change makes stale, when no new one is given', async () => {
    txMock.findUnique.mockResolvedValue(CATEGORIZED);
    catFindMock().mockResolvedValue({ type: 'EXPENSE' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME' });
    expect(catFindMock()).toHaveBeenCalledWith({ where: { id: 'cat-food' }, select: { type: true } });
    expect(updateData().categoryId).toBeNull();
    expect(assertMock).not.toHaveBeenCalled();
  });

  it('keeps a category that already fits the new type, without a second lookup (single-leg TRANSFER row edited to EXPENSE)', async () => {
    txMock.findUnique.mockResolvedValue({ ...CATEGORIZED, type: 'TRANSFER' });
    catFindMock().mockResolvedValue({ type: 'EXPENSE' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'EXPENSE' });
    expect(updateData().categoryId).toBeUndefined();
    expect(assertMock).not.toHaveBeenCalled();
  });

  it('validates a new category chosen alongside a type change against the NEW type', async () => {
    txMock.findUnique.mockResolvedValue(CATEGORIZED);
    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME', categoryId: 'cat-sal' });
    expect(assertMock).toHaveBeenCalledWith('cat-sal', 'INCOME', prisma);
    expect(catFindMock()).not.toHaveBeenCalled();
  });

  it('treats a type change that merely RESENDS the old category like one that omits it — clears it if stale', async () => {
    // The edit form forces a legacy single-leg TRANSFER row to EXPENSE and resends its
    // stored category; that save must not fail on a category the user didn't touch.
    txMock.findUnique.mockResolvedValue(CATEGORIZED);
    catFindMock().mockResolvedValue({ type: 'EXPENSE' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME', categoryId: 'cat-food' });
    expect(updateData().categoryId).toBeNull();
    expect(assertMock).not.toHaveBeenCalled();
  });

  it('a type change with an explicit null needs no lookup at all', async () => {
    txMock.findUnique.mockResolvedValue(CATEGORIZED);
    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME', categoryId: null });
    expect(catFindMock()).not.toHaveBeenCalled();
    expect(assertMock).not.toHaveBeenCalled();
    expect(updateData().categoryId).toBeNull();
  });

  it('leaves an uncategorized row uncategorized on a type change, with no lookup', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, categoryId: null });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME' });
    expect(catFindMock()).not.toHaveBeenCalled();
    expect(updateData().categoryId).toBeUndefined();
  });

  it('rejects categorizing a transfer-paired leg', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, transferPairId: 'pair-1' });
    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { categoryId: 'cat-food' }))
      .rejects.toThrow('Transfers cannot be categorized');
    expect(assertMock).not.toHaveBeenCalled();
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('still lets a transfer-paired leg be un-categorized', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, transferPairId: 'pair-1', categoryId: 'cat-food' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { categoryId: null });
    expect(updateData().categoryId).toBeNull();
  });
});

describe('createTransaction — TRANSFER', () => {
  const TRANSFER_DATA = {
    amount: 10000,
    type: 'TRANSFER',
    description: 'Between accounts',
    date: '2025-04-01',
    bankAccountId: 'acct-src',
    transferToAccountId: 'acct-dest',
  };

  it('throws BadRequest when transferToAccountId is missing', async () => {
    // Construct without transferToAccountId key (not via spread+undefined override which is brittle)
    const { transferToAccountId: _omit, ...dataWithoutDest } = TRANSFER_DATA;
    await expect(
      createTransaction('u1', dataWithoutDest as any),
    ).rejects.toThrow(/transferToAccountId.*required/i);
  });

  it('throws NotFound when destination account not found', async () => {
    // source account found, dest account not found
    acctMock.findFirst
      .mockResolvedValueOnce({ id: 'acct-src', userId: 'u1' })
      .mockResolvedValueOnce(null);
    await expect(createTransaction('u1', TRANSFER_DATA)).rejects.toThrow(/not found/i);
  });

  it('refuses a deleted (inactive) source account the same way', async () => {
    acctMock.findFirst.mockResolvedValueOnce(null);
    await expect(createTransaction('u1', TRANSFER_DATA)).rejects.toThrow(/^Bank account not found/i);
    expect(acctMock.findFirst).toHaveBeenCalledWith({ where: { id: 'acct-src', userId: 'u1', isActive: true } });
  });

  it('refuses a deleted (inactive) destination account: it is looked up among active accounts only', async () => {
    acctMock.findFirst
      .mockResolvedValueOnce({ id: 'acct-src', userId: 'u1' })
      .mockResolvedValueOnce(null);
    await expect(createTransaction('u1', TRANSFER_DATA)).rejects.toThrow(/Destination bank account not found/i);
    expect(acctMock.findFirst).toHaveBeenLastCalledWith({ where: { id: 'acct-dest', userId: 'u1', isActive: true } });
  });

  it('creates debit and credit legs with shared transferPairId', async () => {
    acctMock.findFirst
      .mockResolvedValueOnce({ id: 'acct-src', userId: 'u1' })
      .mockResolvedValueOnce({ id: 'acct-dest', userId: 'u1' });
    txMock.create.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', transferPairId: 'pair-abc' });

    await createTransaction('u1', TRANSFER_DATA);

    // Two transaction.create calls: debit (EXPENSE) + credit (INCOME)
    expect(txMock.create).toHaveBeenCalledTimes(2);
    const [debitCall, creditCall] = txMock.create.mock.calls;
    expect(debitCall[0].data.type).toBe('EXPENSE');
    expect(creditCall[0].data.type).toBe('INCOME');
    // Both share same transferPairId
    expect(debitCall[0].data.transferPairId).toBe(creditCall[0].data.transferPairId);
  });

  it('a transfer with no source account only credits the destination', async () => {
    const { bankAccountId: _omit, ...inbound } = TRANSFER_DATA;
    acctMock.findFirst.mockResolvedValueOnce({ id: 'acct-dest', userId: 'u1' });
    txMock.create.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE' });

    await createTransaction('u1', inbound as any);

    // Only the destination is looked up — there is no source to validate.
    expect(acctMock.findFirst).toHaveBeenCalledTimes(1);
    expect(acctMock.findFirst).toHaveBeenCalledWith({ where: { id: 'acct-dest', userId: 'u1', isActive: true } });
    expect(acctMock.update).toHaveBeenCalledTimes(1);
    expect(acctMock.update).toHaveBeenCalledWith({
      where: { id: 'acct-dest' },
      data: { currentBalance: { increment: 10000 } },
    });
  });

  it('decrements source and increments destination balances', async () => {
    acctMock.findFirst
      .mockResolvedValueOnce({ id: 'acct-src', userId: 'u1' })
      .mockResolvedValueOnce({ id: 'acct-dest', userId: 'u1' });
    txMock.create.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE' });

    await createTransaction('u1', TRANSFER_DATA);

    const updateCalls = acctMock.update.mock.calls;
    const srcUpdate = updateCalls.find((c: any) => c[0].where?.id === 'acct-src');
    const destUpdate = updateCalls.find((c: any) => c[0].where?.id === 'acct-dest');
    expect(srcUpdate[0].data.currentBalance).toEqual({ decrement: 10000 });
    expect(destUpdate[0].data.currentBalance).toEqual({ increment: 10000 });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// convertTransactionToTransfer
// ─────────────────────────────────────────────────────────────────────────────

describe('convertTransactionToTransfer', () => {
  it('links existing expense to a destination transfer leg without adjusting destination balance by default', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      id: 'tx-import',
      userId: 'u1',
      type: 'EXPENSE',
      amount: 350000,
      bankAccountId: 'acct-src',
      transferPairId: null,
      balanceImpactApplied: true,
    });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, id: 'tx-import', transferPairId: 'pair-1' });

    await convertTransactionToTransfer('tx-import', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-dest',
      adjustDestinationBalance: false,
    });

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-import' },
      data: expect.objectContaining({ transferPairId: expect.any(String), categoryId: null, loanId: null }),
    }));
    expect(txMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        bankAccountId: 'acct-dest',
        type: 'INCOME',
        amount: 350000,
        balanceImpactApplied: false,
      }),
    }));
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('uses an existing matching destination credit instead of creating a duplicate transfer leg', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      id: 'tx-debit',
      userId: 'u1',
      type: 'EXPENSE',
      amount: 350000,
      date: new Date('2026-04-15'),
      bankAccountId: 'acct-src',
      transferPairId: null,
      balanceImpactApplied: true,
    });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });
    txMock.findMany.mockResolvedValueOnce([{ id: 'tx-existing-credit', balanceImpactApplied: true }]);
    txMock.update.mockResolvedValue({ ...MOCK_TX, id: 'tx-debit', transferPairId: 'pair-1' });

    await convertTransactionToTransfer('tx-debit', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-dest',
      adjustDestinationBalance: false,
    });

    expect(txMock.create).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-existing-credit' },
      data: expect.objectContaining({
        transferPairId: expect.any(String),
        categoryId: null,
        loanId: null,
        insurancePolicyId: null,
        refundForTransactionId: null,
      }),
    }));
  });

  it('requires explicit counterpart selection when multiple destination credits match', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      id: 'tx-debit',
      userId: 'u1',
      type: 'EXPENSE',
      amount: 350000,
      date: new Date('2026-04-15'),
      bankAccountId: 'acct-src',
      transferPairId: null,
      balanceImpactApplied: true,
    });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });
    txMock.findMany.mockResolvedValueOnce([
      { id: 'tx-credit-1', balanceImpactApplied: true },
      { id: 'tx-credit-2', balanceImpactApplied: true },
    ]);

    await expect(convertTransactionToTransfer('tx-debit', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-dest',
      adjustDestinationBalance: false,
    })).rejects.toThrow(/Multiple matching counterparty/i);

    expect(txMock.create).not.toHaveBeenCalled();
  });

  it('links the selected counterpart when multiple destination credits match', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      id: 'tx-debit',
      userId: 'u1',
      type: 'EXPENSE',
      amount: 350000,
      date: new Date('2026-04-15'),
      bankAccountId: 'acct-src',
      transferPairId: null,
      balanceImpactApplied: true,
    });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });
    txMock.findMany.mockResolvedValueOnce([
      { id: 'tx-credit-1', balanceImpactApplied: true },
      { id: 'tx-credit-2', balanceImpactApplied: true },
    ]);

    await convertTransactionToTransfer('tx-debit', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-dest',
      counterpartTransactionId: 'tx-credit-2',
      adjustDestinationBalance: false,
    });

    expect(txMock.create).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-credit-2' },
      data: expect.objectContaining({ transferPairId: expect.any(String) }),
    }));
  });

  it('increments destination balance when requested', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      type: 'EXPENSE',
      amount: 5000,
      bankAccountId: 'acct-src',
      transferPairId: null,
    });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });

    await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-dest',
      adjustDestinationBalance: true,
    });

    expect(acctMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'acct-dest' },
      data: { currentBalance: { increment: 5000 } },
    }));
  });

  it('links existing credit-card payment income to a generated source transfer leg', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      id: 'tx-card-payment',
      userId: 'u1',
      type: 'INCOME',
      amount: 12000,
      bankAccountId: 'acct-card',
      transferPairId: null,
      refundForTransactionId: null,
      balanceImpactApplied: true,
    });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-bank', userId: 'u1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, id: 'tx-card-payment', type: 'INCOME', transferPairId: 'pair-1' });

    await convertTransactionToTransfer('tx-card-payment', 'u1', 'MEMBER', {
      transferFromAccountId: 'acct-bank',
      adjustSourceBalance: false,
    });

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-card-payment' },
      data: expect.objectContaining({ transferPairId: expect.any(String), categoryId: null }),
    }));
    expect(txMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        bankAccountId: 'acct-bank',
        type: 'EXPENSE',
        amount: 12000,
        balanceImpactApplied: false,
      }),
    }));
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('decrements source balance for incoming payment conversion when requested', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      type: 'INCOME',
      amount: 7500,
      bankAccountId: 'acct-card',
      transferPairId: null,
      refundForTransactionId: null,
    });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-bank', userId: 'u1' });

    await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      transferFromAccountId: 'acct-bank',
      adjustSourceBalance: true,
    });

    expect(acctMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'acct-bank' },
      data: { currentBalance: { decrement: 7500 } },
    }));
  });

  it('rejects same source and destination account', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      type: 'EXPENSE',
      bankAccountId: 'acct-src',
      transferPairId: null,
    });

    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-src',
      adjustDestinationBalance: false,
    })).rejects.toThrow(/different from source/i);
  });

  it('rejects already transfer-paired transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, transferPairId: 'pair-1' });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-dest',
      adjustDestinationBalance: false,
    })).rejects.toThrow(/already.*transfer/i);
  });

  // ── Eligibility guards ──────────────────────────────────────────────────────

  const TO_DEST = { transferToAccountId: 'acct-dest', adjustDestinationBalance: false };

  it('rejects an unknown transaction', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(convertTransactionToTransfer('tx-x', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Transaction not found/i);
  });

  it('rejects a soft-deleted transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, deletedAt: new Date() });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Transaction not found/i);
  });

  it("forbids a MEMBER from converting another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, userId: 'other-user' });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Forbidden/i);
  });

  it("allows an ADMIN to convert another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, userId: 'other-user', type: 'EXPENSE', bankAccountId: 'acct-src', transferPairId: null });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'other-user' });

    await convertTransactionToTransfer('tx-1', 'admin-1', 'ADMIN', TO_DEST);

    // The generated counter-leg belongs to the transaction OWNER, not the admin.
    expect(txMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ userId: 'other-user' }),
    }));
  });

  it.each([
    ['sipId', { sipId: 'sip-1' }],
    ['sipTransactionId', { sipTransactionId: 'st-1' }],
  ])('rejects SIP-linked transactions (%s)', async (_name, link) => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, ...link });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/SIP transactions cannot be converted/i);
  });

  it('rejects policy-linked transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, insurancePolicyId: 'pol-1' });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Policy-linked transactions cannot be converted/i);
  });

  it('rejects subscription-linked transactions for both tracked and untracked transfers', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, subscriptionId: 'sub-1' });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Subscription-linked transactions cannot be converted/i);
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { untrackedAccount: true }))
      .rejects.toThrow(/Subscription-linked transactions cannot be converted/i);
  });

  it('rejects refund transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, refundForTransactionId: 'expense-1' });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Refund transactions cannot be converted/i);
  });

  it('rejects a transaction that is neither INCOME nor EXPENSE', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'TRANSFER' });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Only income or expense/i);
  });

  it('rejects a transaction that has refunds attached to it', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', transferPairId: null });
    txMock.count.mockResolvedValue(1);
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Transactions with refunds cannot be converted/i);
  });

  it('rejects an explicit counterpart id that is not among the valid matches', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', bankAccountId: 'acct-src', transferPairId: null });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });
    txMock.findMany.mockResolvedValueOnce([{ id: 'tx-credit-1', balanceImpactApplied: true }]);

    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      ...TO_DEST,
      counterpartTransactionId: 'tx-not-a-match',
    })).rejects.toThrow(/not a valid match/i);
  });

  // ── EXPENSE → destination-leg branch ────────────────────────────────────────

  it('requires a destination account for an EXPENSE conversion', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', transferPairId: null });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { adjustDestinationBalance: false }))
      .rejects.toThrow(/Destination account is required/i);
  });

  it('requires the source transaction to have a bank account', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', bankAccountId: null, transferPairId: null });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Source bank account is required/i);
  });

  it('rejects a destination account that does not belong to the owner', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', bankAccountId: 'acct-src', transferPairId: null });
    acctMock.findFirst.mockResolvedValue(null);
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', TO_DEST))
      .rejects.toThrow(/Destination bank account not found/i);
    // Deleted (inactive) accounts are refused too: they are looked up among active ones only.
    expect(acctMock.findFirst).toHaveBeenCalledWith({
      where: { id: TO_DEST.transferToAccountId, userId: MOCK_TX.userId, isActive: true },
    });
  });

  it('defaults the generated destination leg to no balance impact when the flag is omitted', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 900, bankAccountId: 'acct-src', transferPairId: null });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });

    await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferToAccountId: 'acct-dest' });

    expect(txMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ balanceImpactApplied: false }),
    }));
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('marks an existing destination leg as balance-applied and credits the account when requested', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 4200, bankAccountId: 'acct-src', transferPairId: null });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });
    txMock.findMany.mockResolvedValueOnce([{ id: 'tx-existing-credit', balanceImpactApplied: false }]);

    await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-dest',
      adjustDestinationBalance: true,
    });

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-existing-credit' },
      data: expect.objectContaining({ balanceImpactApplied: true }),
    }));
    expect(acctMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'acct-dest' },
      data: { currentBalance: { increment: 4200 } },
    }));
  });

  it('does not double-credit a destination leg whose balance impact was already applied', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 4200, bankAccountId: 'acct-src', transferPairId: null });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });
    txMock.findMany.mockResolvedValueOnce([{ id: 'tx-existing-credit', balanceImpactApplied: true }]);

    await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-dest',
      adjustDestinationBalance: true,
    });

    expect(acctMock.update).not.toHaveBeenCalled();
  });

  // ── INCOME → source-leg branch ──────────────────────────────────────────────

  it('requires a source account for an INCOME conversion', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', transferPairId: null });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { adjustSourceBalance: false }))
      .rejects.toThrow(/Source account is required/i);
  });

  it('requires the incoming transaction to have a bank account', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', bankAccountId: null, transferPairId: null });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferFromAccountId: 'acct-bank' }))
      .rejects.toThrow(/Destination bank account is required/i);
  });

  it('rejects a source account identical to the destination account', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', bankAccountId: 'acct-card', transferPairId: null });
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferFromAccountId: 'acct-card' }))
      .rejects.toThrow(/Source account must be different/i);
  });

  it('rejects a source account that does not belong to the owner', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', bankAccountId: 'acct-card', transferPairId: null });
    acctMock.findFirst.mockResolvedValue(null);
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferFromAccountId: 'acct-bank' }))
      .rejects.toThrow(/Source bank account not found/i);
    expect(acctMock.findFirst).toHaveBeenCalledWith({
      where: { id: 'acct-bank', userId: MOCK_TX.userId, isActive: true },
    });
  });

  it('defaults the generated source leg to no balance impact when the flag is omitted', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', amount: 800, bankAccountId: 'acct-card', transferPairId: null });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-bank', userId: 'u1' });

    await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferFromAccountId: 'acct-bank' });

    expect(txMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ type: 'EXPENSE', balanceImpactApplied: false }),
    }));
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('links an existing source leg, marks it balance-applied, and debits the account when requested', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', amount: 6100, bankAccountId: 'acct-card', transferPairId: null });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-bank', userId: 'u1' });
    txMock.findMany.mockResolvedValueOnce([{ id: 'tx-existing-debit', balanceImpactApplied: false }]);

    await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      transferFromAccountId: 'acct-bank',
      adjustSourceBalance: true,
    });

    expect(txMock.create).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-existing-debit' },
      data: expect.objectContaining({ balanceImpactApplied: true, refundForTransactionId: null }),
    }));
    expect(acctMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'acct-bank' },
      data: { currentBalance: { decrement: 6100 } },
    }));
  });

  it('does not double-debit a source leg whose balance impact was already applied', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', amount: 6100, bankAccountId: 'acct-card', transferPairId: null });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-bank', userId: 'u1' });
    txMock.findMany.mockResolvedValueOnce([{ id: 'tx-existing-debit', balanceImpactApplied: true }]);

    await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      transferFromAccountId: 'acct-bank',
      adjustSourceBalance: true,
    });

    expect(acctMock.update).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// convertTransactionToSIP
// ─────────────────────────────────────────────────────────────────────────────

describe('convertTransactionToSIP', () => {
  it('marks an outgoing transaction as SIP without creating a unit transaction when units/nav are omitted', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      id: 'tx-sip',
      userId: 'u1',
      type: 'EXPENSE',
      bankAccountId: 'acct-1',
      transferPairId: null,
      sipId: null,
      sipTransactionId: null,
    });
    sipMock.findFirst.mockResolvedValue({ ...MOCK_SIP, bankAccountId: 'acct-1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, id: 'tx-sip', sipId: 'sip-1' });

    await convertTransactionToSIP('tx-sip', 'u1', 'MEMBER', { sipId: 'sip-1' });

    expect(sipTxMock.create).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-sip' },
      data: expect.objectContaining({
        sipId: 'sip-1',
        sipTransactionId: null,
        categoryId: null,
        loanId: null,
      }),
    }));
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('creates and links a SIP transaction when units and nav are provided', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      id: 'tx-sip',
      type: 'EXPENSE',
      amount: 1000,
      bankAccountId: 'acct-1',
      sipId: null,
      sipTransactionId: null,
    });
    sipMock.findFirst.mockResolvedValue({ ...MOCK_SIP, investmentId: 'inv-1', bankAccountId: null });
    sipTxMock.create.mockResolvedValue({ id: 'sip-tx-1' });

    await convertTransactionToSIP('tx-sip', 'u1', 'MEMBER', { sipId: 'sip-1', units: 12.3456, nav: 81 });

    expect(sipTxMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        investmentId: 'inv-1',
        units: 12.3456,
        nav: 81,
        amount: 1000,
        type: 'BUY',
      }),
    }));
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ sipId: 'sip-1', sipTransactionId: 'sip-tx-1' }),
    }));
  });

  it('rejects already transfer-paired transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, transferPairId: 'pair-1', sipId: null, sipTransactionId: null });
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' })).rejects.toThrow(/transfer/i);
  });

  it('rejects already SIP-linked transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, transferPairId: null, sipId: 'sip-1', sipTransactionId: null });
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-2' })).rejects.toThrow(/already.*SIP/i);
  });

  it('rejects non-expense transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', transferPairId: null, sipId: null, sipTransactionId: null });
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' })).rejects.toThrow(/outgoing expense/i);
  });

  it('rejects SIPs linked to a different bank account', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      type: 'EXPENSE',
      bankAccountId: 'acct-src',
      transferPairId: null,
      sipId: null,
      sipTransactionId: null,
    });
    sipMock.findFirst.mockResolvedValue({ ...MOCK_SIP, bankAccountId: 'acct-other' });

    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' })).rejects.toThrow(/different bank account/i);
  });

  const ELIGIBLE_EXPENSE = { ...MOCK_TX, type: 'EXPENSE', transferPairId: null, sipId: null, sipTransactionId: null };

  it('rejects an unknown transaction', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(convertTransactionToSIP('tx-x', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Transaction not found/i);
  });

  it('rejects a soft-deleted transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...ELIGIBLE_EXPENSE, deletedAt: new Date() });
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Transaction not found/i);
  });

  it("forbids a MEMBER from marking another member's transaction as SIP", async () => {
    txMock.findUnique.mockResolvedValue({ ...ELIGIBLE_EXPENSE, userId: 'other-user' });
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Forbidden/i);
  });

  it("allows an ADMIN to mark another member's transaction as SIP", async () => {
    txMock.findUnique.mockResolvedValue({ ...ELIGIBLE_EXPENSE, userId: 'other-user' });
    sipMock.findFirst.mockResolvedValue({ ...MOCK_SIP, userId: 'other-user' });

    await convertTransactionToSIP('tx-1', 'admin-1', 'ADMIN', { sipId: 'sip-1' });

    // The SIP is looked up against the transaction OWNER, not the admin.
    expect(sipMock.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sip-1', userId: 'other-user' },
    }));
  });

  it('rejects policy-linked transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...ELIGIBLE_EXPENSE, insurancePolicyId: 'pol-1' });
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Policy-linked transactions cannot be marked as SIP/i);
  });

  it('rejects subscription-linked transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...ELIGIBLE_EXPENSE, subscriptionId: 'sub-1' });
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Subscription-linked transactions cannot be marked as SIP/i);
  });

  it('rejects refund transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...ELIGIBLE_EXPENSE, refundForTransactionId: 'expense-1' });
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Refund transactions cannot be marked as SIP/i);
  });

  it('rejects a transaction that has refunds attached to it', async () => {
    txMock.findUnique.mockResolvedValue(ELIGIBLE_EXPENSE);
    txMock.count.mockResolvedValue(1);
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Transactions with refunds cannot be marked as SIP/i);
  });

  it('rejects an unknown SIP', async () => {
    txMock.findUnique.mockResolvedValue(ELIGIBLE_EXPENSE);
    sipMock.findFirst.mockResolvedValue(null);
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-x' }))
      .rejects.toThrow(/SIP not found/i);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// update/remove SIP link
// ─────────────────────────────────────────────────────────────────────────────

describe('updateTransactionSIPLink', () => {
  it('changes SIP link and replaces the generated SIP transaction', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      id: 'tx-sip',
      type: 'EXPENSE',
      amount: 1000,
      bankAccountId: 'acct-1',
      transferPairId: null,
      sipId: 'sip-old',
      sipTransactionId: 'sip-tx-old',
    });
    sipMock.findFirst.mockResolvedValue({ ...MOCK_SIP, id: 'sip-new', investmentId: 'inv-new', bankAccountId: null });
    sipTxMock.create.mockResolvedValue({ id: 'sip-tx-new' });

    await updateTransactionSIPLink('tx-sip', 'u1', 'MEMBER', { sipId: 'sip-new', units: 10, nav: 100 });

    expect(sipTxMock.delete).toHaveBeenCalledWith({ where: { id: 'sip-tx-old' } });
    expect(sipTxMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ investmentId: 'inv-new', units: 10, nav: 100, amount: 1000 }),
    }));
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-sip' },
      data: expect.objectContaining({ sipId: 'sip-new', sipTransactionId: 'sip-tx-new' }),
    }));
  });

  it('changes SIP link and removes the generated SIP transaction when units/nav are omitted', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      type: 'EXPENSE',
      transferPairId: null,
      sipId: 'sip-old',
      sipTransactionId: 'sip-tx-old',
    });
    sipMock.findFirst.mockResolvedValue({ ...MOCK_SIP, id: 'sip-new', investmentId: 'inv-new' });

    await updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-new' });

    expect(sipTxMock.delete).toHaveBeenCalledWith({ where: { id: 'sip-tx-old' } });
    expect(sipTxMock.create).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ sipId: 'sip-new', sipTransactionId: null }),
    }));
  });

  it('repairs a link when the transaction only has sipTransactionId', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      type: 'EXPENSE',
      transferPairId: null,
      sipId: null,
      sipTransactionId: 'sip-tx-old',
    });
    sipMock.findFirst.mockResolvedValue({ ...MOCK_SIP, id: 'sip-new', investmentId: 'inv-new' });

    await updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-new' });

    expect(sipTxMock.delete).toHaveBeenCalledWith({ where: { id: 'sip-tx-old' } });
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ sipId: 'sip-new', sipTransactionId: null }),
    }));
  });

  it('rejects transactions that are not marked as SIP', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      transferPairId: null,
      sipId: null,
      sipTransactionId: null,
    });

    await expect(updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' })).rejects.toThrow(/not marked as SIP/i);
  });

  it('rejects subscription-linked transactions', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      transferPairId: null,
      sipId: 'sip-old',
      sipTransactionId: null,
      subscriptionId: 'sub-1',
    });

    await expect(updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Subscription-linked transactions cannot be linked to SIP/i);
  });

  const SIP_LINKED = { ...MOCK_TX, type: 'EXPENSE', transferPairId: null, sipId: 'sip-old', sipTransactionId: null };

  it('rejects an unknown transaction', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(updateTransactionSIPLink('tx-x', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Transaction not found/i);
  });

  it('rejects a soft-deleted transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...SIP_LINKED, deletedAt: new Date() });
    await expect(updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Transaction not found/i);
  });

  it("forbids a MEMBER from relinking another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...SIP_LINKED, userId: 'other-user' });
    await expect(updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Forbidden/i);
  });

  it("allows an ADMIN to relink another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...SIP_LINKED, userId: 'other-user' });
    sipMock.findFirst.mockResolvedValue({ ...MOCK_SIP, userId: 'other-user' });

    await updateTransactionSIPLink('tx-1', 'admin-1', 'ADMIN', { sipId: 'sip-1' });

    expect(sipMock.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sip-1', userId: 'other-user' },
    }));
  });

  it('rejects transfer transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...SIP_LINKED, transferPairId: 'pair-1' });
    await expect(updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Transfer transactions cannot be linked to SIP/i);
  });

  it('rejects refund transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...SIP_LINKED, refundForTransactionId: 'expense-1' });
    await expect(updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Refund transactions cannot be linked to SIP/i);
  });

  it('rejects non-expense transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...SIP_LINKED, type: 'INCOME' });
    await expect(updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/outgoing expense/i);
  });

  it('rejects an unknown SIP', async () => {
    txMock.findUnique.mockResolvedValue(SIP_LINKED);
    sipMock.findFirst.mockResolvedValue(null);
    await expect(updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-x' }))
      .rejects.toThrow(/SIP not found/i);
  });

  it('rejects a SIP bound to a different bank account', async () => {
    txMock.findUnique.mockResolvedValue({ ...SIP_LINKED, bankAccountId: 'acct-1' });
    sipMock.findFirst.mockResolvedValue({ ...MOCK_SIP, bankAccountId: 'acct-other' });
    await expect(updateTransactionSIPLink('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/different bank account/i);
  });
});

describe('removeTransactionSIPLink', () => {
  it('removes SIP link and deletes generated SIP transaction', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      sipId: 'sip-1',
      sipTransactionId: 'sip-tx-1',
    });

    await removeTransactionSIPLink('tx-1', 'u1', 'MEMBER');

    expect(sipTxMock.delete).toHaveBeenCalledWith({ where: { id: 'sip-tx-1' } });
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-1' },
      data: expect.objectContaining({ sipId: null, sipTransactionId: null }),
    }));
  });

  it('rejects transactions without a SIP link', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, sipId: null, sipTransactionId: null });
    await expect(removeTransactionSIPLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/not marked as SIP/i);
  });

  it('rejects an unknown transaction', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(removeTransactionSIPLink('tx-x', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/i);
  });

  it('rejects a soft-deleted transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, sipId: 'sip-1', deletedAt: new Date() });
    await expect(removeTransactionSIPLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/i);
  });

  it("forbids a MEMBER from unlinking another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, userId: 'other-user', sipId: 'sip-1' });
    await expect(removeTransactionSIPLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Forbidden/i);
  });

  it("allows an ADMIN to unlink another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, id: 'tx-1', userId: 'other-user', sipId: 'sip-1', sipTransactionId: null });

    await removeTransactionSIPLink('tx-1', 'admin-1', 'ADMIN');

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-1' },
      data: expect.objectContaining({ sipId: null, sipTransactionId: null }),
    }));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// update/remove insurance policy link
// ─────────────────────────────────────────────────────────────────────────────

describe('updateTransactionInsurancePolicyLink', () => {
  it('links an outgoing transaction to an insurance policy and clears loan link', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      type: 'EXPENSE',
      transferPairId: null,
      sipId: null,
      sipTransactionId: null,
      loanId: 'loan-1',
    });
    policyMock.findFirst.mockResolvedValue({ id: 'pol-1' });

    await updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' });

    expect(policyMock.findFirst).toHaveBeenCalledWith({
      where: { id: 'pol-1', userId: 'u1' },
      select: { id: true },
    });
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-1' },
      data: expect.objectContaining({ insurancePolicyId: 'pol-1', loanId: null }),
    }));
  });

  it('rejects SIP-linked transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, sipId: 'sip-1', sipTransactionId: null });
    await expect(
      updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }),
    ).rejects.toThrow(/SIP transactions/i);
  });

  it('rejects non-expense transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME' });
    await expect(
      updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }),
    ).rejects.toThrow(/outgoing expense/i);
  });

  const POLICY_ELIGIBLE = { ...MOCK_TX, type: 'EXPENSE', transferPairId: null, sipId: null, sipTransactionId: null };

  it('rejects an unknown transaction', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(updateTransactionInsurancePolicyLink('tx-x', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(/Transaction not found/i);
  });

  it('rejects a soft-deleted transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...POLICY_ELIGIBLE, deletedAt: new Date() });
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(/Transaction not found/i);
  });

  it("forbids a MEMBER from linking another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...POLICY_ELIGIBLE, userId: 'other-user' });
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(/Forbidden/i);
  });

  it("allows an ADMIN to link another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...POLICY_ELIGIBLE, userId: 'other-user' });
    policyMock.findFirst.mockResolvedValue({ id: 'pol-1' });

    await updateTransactionInsurancePolicyLink('tx-1', 'admin-1', 'ADMIN', { insurancePolicyId: 'pol-1' });

    // The policy is looked up against the transaction OWNER, not the admin.
    expect(policyMock.findFirst).toHaveBeenCalledWith({
      where: { id: 'pol-1', userId: 'other-user' },
      select: { id: true },
    });
  });

  it('rejects transfer transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...POLICY_ELIGIBLE, transferPairId: 'pair-1' });
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(/Transfer transactions cannot be linked to an insurance policy/i);
  });

  it('rejects refund transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...POLICY_ELIGIBLE, refundForTransactionId: 'expense-1' });
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(/Refund transactions cannot be linked to an insurance policy/i);
  });

  it('rejects a transaction that has refunds attached to it', async () => {
    txMock.findUnique.mockResolvedValue(POLICY_ELIGIBLE);
    txMock.count.mockResolvedValue(1);
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(/Transactions with refunds cannot be linked to an insurance policy/i);
  });

  it('rejects subscription-linked transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...POLICY_ELIGIBLE, subscriptionId: 'sub-1' });
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(/Subscription-linked transactions cannot be linked to an insurance policy/i);
  });

  it('rejects an unknown policy', async () => {
    txMock.findUnique.mockResolvedValue(POLICY_ELIGIBLE);
    policyMock.findFirst.mockResolvedValue(null);
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-x' }))
      .rejects.toThrow(/Insurance policy not found/i);
  });
});

describe('removeTransactionInsurancePolicyLink', () => {
  it('removes policy link', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, insurancePolicyId: 'pol-1' });

    await removeTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER');

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-1' },
      data: expect.objectContaining({ insurancePolicyId: null }),
    }));
  });

  it('rejects transactions without a policy link', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, insurancePolicyId: null });
    await expect(removeTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/not linked/i);
  });

  it('rejects an unknown transaction', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(removeTransactionInsurancePolicyLink('tx-x', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/i);
  });

  it('rejects a soft-deleted transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, insurancePolicyId: 'pol-1', deletedAt: new Date() });
    await expect(removeTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/i);
  });

  it("forbids a MEMBER from unlinking another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, userId: 'other-user', insurancePolicyId: 'pol-1' });
    await expect(removeTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Forbidden/i);
  });

  it("allows an ADMIN to unlink another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, id: 'tx-1', userId: 'other-user', insurancePolicyId: 'pol-1' });

    await removeTransactionInsurancePolicyLink('tx-1', 'admin-1', 'ADMIN');

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-1' },
      data: expect.objectContaining({ insurancePolicyId: null }),
    }));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// update/remove refund link
// ─────────────────────────────────────────────────────────────────────────────

describe('updateTransactionRefundLink', () => {
  it('links an incoming transaction to the original expense', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, id: 'refund-1', type: 'INCOME', transferPairId: null });
    txMock.findFirst.mockResolvedValue({ id: 'expense-1', transferPairId: null });

    await updateTransactionRefundLink('refund-1', 'u1', 'MEMBER', { refundForTransactionId: 'expense-1' });

    expect(txMock.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'expense-1', userId: 'u1', deletedAt: null, type: 'EXPENSE' }),
      select: {
        id: true, transferPairId: true, sipId: true, sipTransactionId: true, advanceTaxFy: true, investmentId: true, fixedDepositId: true,
        recurringDepositId: true, goldHoldingId: true, realEstateId: true,
      },
    }));
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'refund-1' },
      data: expect.objectContaining({ refundForTransactionId: 'expense-1' }),
    }));
  });

  it('rejects non-income transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE' });
    await expect(
      updateTransactionRefundLink('tx-1', 'u1', 'MEMBER', { refundForTransactionId: 'expense-1' }),
    ).rejects.toThrow(/incoming transactions/i);
  });

  it('rejects unknown original expense', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME' });
    txMock.findFirst.mockResolvedValue(null);
    await expect(
      updateTransactionRefundLink('tx-1', 'u1', 'MEMBER', { refundForTransactionId: 'expense-x' }),
    ).rejects.toThrow(/original expense/i);
  });

  const REFUND_ELIGIBLE = {
    ...MOCK_TX, id: 'refund-1', type: 'INCOME', transferPairId: null,
    sipId: null, sipTransactionId: null, insurancePolicyId: null,
  };

  it('rejects an unknown transaction', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(updateTransactionRefundLink('tx-x', 'u1', 'MEMBER', { refundForTransactionId: 'expense-1' }))
      .rejects.toThrow(/Transaction not found/i);
  });

  it('rejects a soft-deleted transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...REFUND_ELIGIBLE, deletedAt: new Date() });
    await expect(updateTransactionRefundLink('refund-1', 'u1', 'MEMBER', { refundForTransactionId: 'expense-1' }))
      .rejects.toThrow(/Transaction not found/i);
  });

  it("forbids a MEMBER from linking another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...REFUND_ELIGIBLE, userId: 'other-user' });
    await expect(updateTransactionRefundLink('refund-1', 'u1', 'MEMBER', { refundForTransactionId: 'expense-1' }))
      .rejects.toThrow(/Forbidden/i);
  });

  it("allows an ADMIN to link another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...REFUND_ELIGIBLE, userId: 'other-user' });
    txMock.findFirst.mockResolvedValue({ id: 'expense-1', transferPairId: null });

    await updateTransactionRefundLink('refund-1', 'admin-1', 'ADMIN', { refundForTransactionId: 'expense-1' });

    // The refunded expense is looked up against the transaction OWNER, not the admin.
    expect(txMock.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ userId: 'other-user' }),
    }));
  });

  it('rejects transfer transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...REFUND_ELIGIBLE, transferPairId: 'pair-1' });
    await expect(updateTransactionRefundLink('refund-1', 'u1', 'MEMBER', { refundForTransactionId: 'expense-1' }))
      .rejects.toThrow(/Transfer transactions cannot be linked as refunds/i);
  });

  it('rejects SIP transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...REFUND_ELIGIBLE, sipId: 'sip-1' });
    await expect(updateTransactionRefundLink('refund-1', 'u1', 'MEMBER', { refundForTransactionId: 'expense-1' }))
      .rejects.toThrow(/SIP transactions cannot be linked as refunds/i);
  });

  it('rejects policy-linked transactions', async () => {
    txMock.findUnique.mockResolvedValue({ ...REFUND_ELIGIBLE, insurancePolicyId: 'pol-1' });
    await expect(updateTransactionRefundLink('refund-1', 'u1', 'MEMBER', { refundForTransactionId: 'expense-1' }))
      .rejects.toThrow(/Policy-linked transactions cannot be linked as refunds/i);
  });

  it('rejects a transaction refunding itself', async () => {
    txMock.findUnique.mockResolvedValue(REFUND_ELIGIBLE);
    await expect(updateTransactionRefundLink('refund-1', 'u1', 'MEMBER', { refundForTransactionId: 'refund-1' }))
      .rejects.toThrow(/cannot refund itself/i);
  });

  it('rejects refunding a transfer leg', async () => {
    txMock.findUnique.mockResolvedValue(REFUND_ELIGIBLE);
    txMock.findFirst.mockResolvedValue({ id: 'expense-1', transferPairId: 'pair-1' });
    await expect(updateTransactionRefundLink('refund-1', 'u1', 'MEMBER', { refundForTransactionId: 'expense-1' }))
      .rejects.toThrow(/Transfer transactions cannot be refunded/i);
  });
});

describe('removeTransactionRefundLink', () => {
  it('removes refund link', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, id: 'refund-1', type: 'INCOME', refundForTransactionId: 'expense-1' });

    await removeTransactionRefundLink('refund-1', 'u1', 'MEMBER');

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'refund-1' },
      data: expect.objectContaining({ refundForTransactionId: null }),
    }));
  });

  it('rejects transactions without a refund link', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', refundForTransactionId: null });
    await expect(removeTransactionRefundLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/not linked as a refund/i);
  });

  it('rejects an unknown transaction', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(removeTransactionRefundLink('tx-x', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/i);
  });

  it('rejects a soft-deleted transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, refundForTransactionId: 'expense-1', deletedAt: new Date() });
    await expect(removeTransactionRefundLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/i);
  });

  it("forbids a MEMBER from unlinking another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, userId: 'other-user', refundForTransactionId: 'expense-1' });
    await expect(removeTransactionRefundLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Forbidden/i);
  });

  it("allows an ADMIN to unlink another member's transaction", async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, id: 'tx-1', userId: 'other-user', refundForTransactionId: 'expense-1' });

    await removeTransactionRefundLink('tx-1', 'admin-1', 'ADMIN');

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-1' },
      data: expect.objectContaining({ refundForTransactionId: null }),
    }));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// updateTransaction
// ─────────────────────────────────────────────────────────────────────────────

describe('updateTransaction', () => {
  it('throws NotFound when transaction does not exist', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(updateTransaction('tx-x', 'u1', 'MEMBER', {})).rejects.toThrow(/not found/i);
  });

  it('throws NotFound when transaction is soft-deleted', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, deletedAt: new Date() });
    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', {})).rejects.toThrow(/not found/i);
  });

  // Transfer legs are always persisted as type EXPENSE/INCOME, never 'TRANSFER' — the
  // real signal that a row is one leg of a double-entry pair is transferPairId, not
  // type. (The previous guard checked type === 'TRANSFER', which never fired.)
  it('rejects an amount change on a transfer-paired transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, transferPairId: 'pair-1' });
    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 500 }))
      .rejects.toThrow(/transfer-paired.*cannot have amount or type changed/i);
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('rejects a type change on a transfer-paired transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, transferPairId: 'pair-1' });
    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME' }))
      .rejects.toThrow(/transfer-paired.*cannot have amount or type changed/i);
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('allows a non-money field edit (description) on a transfer-paired transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, transferPairId: 'pair-1' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { description: 'Relabeled' });
    expect(txMock.update).toHaveBeenCalled();
  });

  // A single-leg type:'TRANSFER' row (recurringService.ts can generate one from a rule
  // with type 'TRANSFER', no transferPairId) is NOT a paired double-entry record, so
  // it's intentionally not covered by the transferPairId guard above — confirming this
  // is deliberate, not the same gap the old `type === 'TRANSFER'` guard failed to close.
  it('allows an amount change on a single-leg type:TRANSFER row (no transferPairId — not a paired record)', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'TRANSFER', transferPairId: null, bankAccountId: null });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 500 });
    expect(txMock.update).toHaveBeenCalled();
  });

  it('throws Forbidden when MEMBER tries to edit another user\'s transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, userId: 'u2' });
    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', {})).rejects.toThrow(/forbidden|access denied/i);
  });

  it('rejects a type change on a transaction that has active refunds', async () => {
    // Changing EXPENSE → INCOME would orphan the refund rows pointing at it.
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE' });
    txMock.count.mockResolvedValue(2);

    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME' }))
      .rejects.toThrow(/Transactions with refunds cannot change type/i);

    expect(txMock.count).toHaveBeenCalledWith({
      where: { refundForTransactionId: 'tx-1', deletedAt: null },
    });
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('recalculates account balance when amount changes', async () => {
    // original: EXPENSE 1000 on acct-1 → oldDelta = -1000
    // update to amount 1500 → newDelta = -1500, netChange = -1500 - (-1000) = -500
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: 'acct-1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, amount: 1500 });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 1500 });

    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'acct-1' },
        data: { currentBalance: { increment: -500 } },
      }),
    );
  });

  it('recalculates account balance when type changes (EXPENSE → INCOME)', async () => {
    // original: EXPENSE 1000 → oldDelta = -1000
    // new type INCOME 1000 → newDelta = +1000, netChange = +2000
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: 'acct-1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, type: 'INCOME' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME' });

    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { currentBalance: { increment: 2000 } },
      }),
    );
  });

  it('does NOT update account balance when neither amount nor type changed', async () => {
    txMock.update.mockResolvedValue({ ...MOCK_TX, description: 'Updated desc' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { description: 'Updated desc' });
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  // ─── paymentMode-away-from-CASH unlink (symmetric with the existing auto-link) ────

  it('unlinks bankAccountId and reverses the balance when paymentMode moves away from CASH on a cash-linked row', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: 'cash-1', paymentMode: 'CASH',
    });
    acctMock.findUnique.mockResolvedValue({ id: 'cash-1', isCashAccount: true });
    txMock.update.mockResolvedValue({ ...MOCK_TX, paymentMode: 'UPI', bankAccountId: null });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'UPI' });

    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: null }) }),
    );
    // EXPENSE 1000 on the cash account had delta -1000; unlinking reverses it: +1000.
    expect(acctMock.update).toHaveBeenCalledTimes(1);
    expect(acctMock.update).toHaveBeenCalledWith({
      where: { id: 'cash-1' },
      data: { currentBalance: { increment: 1000 } },
    });
  });

  it('unlinks a zero-amount cash row without writing a no-op balance update', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'EXPENSE', amount: 0, bankAccountId: 'cash-1', paymentMode: 'CASH',
    });
    acctMock.findUnique.mockResolvedValue({ id: 'cash-1', isCashAccount: true });
    txMock.update.mockResolvedValue({ ...MOCK_TX, paymentMode: 'UPI', amount: 0, bankAccountId: null });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'UPI' });

    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: null }) }),
    );
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('does not double-apply balance changes when paymentMode-away-from-CASH and amount both change in one request', async () => {
    // original: EXPENSE 1000 on the cash account. Edit: paymentMode -> UPI AND amount -> 2000.
    // Correct: reverse the OLD delta only (+1000). The NEW amount (2000) must have zero
    // balance effect anywhere — nothing is linked to receive it after unlink.
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: 'cash-1', paymentMode: 'CASH',
    });
    acctMock.findUnique.mockResolvedValue({ id: 'cash-1', isCashAccount: true });
    txMock.update.mockResolvedValue({ ...MOCK_TX, paymentMode: 'UPI', amount: 2000, bankAccountId: null });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'UPI', amount: 2000 });

    // Exactly one bankAccount.update call — proves the unlink branch and the existing
    // netChange branch are mutually exclusive, not both firing.
    expect(acctMock.update).toHaveBeenCalledTimes(1);
    expect(acctMock.update).toHaveBeenCalledWith({
      where: { id: 'cash-1' },
      data: { currentBalance: { increment: 1000 } },
    });
  });

  it('unlinks a DELIBERATELY cash-linked row too (not just auto-resolved ones) — the account picker allows choosing the cash account regardless of paymentMode', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'INCOME', amount: 500, bankAccountId: 'cash-1', paymentMode: 'UPI',
    });
    acctMock.findUnique.mockResolvedValue({ id: 'cash-1', isCashAccount: true });
    txMock.update.mockResolvedValue({ ...MOCK_TX, paymentMode: 'NEQR', bankAccountId: null });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'NEQR' });

    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: null }) }),
    );
    expect(acctMock.update).toHaveBeenCalledWith({
      where: { id: 'cash-1' },
      data: { currentBalance: { increment: -500 } },
    });
  });

  it('does NOT unlink when the linked account is a real (non-cash) account', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: 'acct-1', paymentMode: 'CASH',
    });
    acctMock.findUnique.mockResolvedValue({ id: 'acct-1', isCashAccount: false });
    txMock.update.mockResolvedValue({ ...MOCK_TX, paymentMode: 'UPI' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'UPI' });

    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: undefined }) }),
    );
  });

  it('does NOT look up the linked account when paymentMode stays CASH or the row is unlinked', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, bankAccountId: null, paymentMode: 'UPI' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'CARD' });
    expect(acctMock.findUnique).not.toHaveBeenCalled();
  });

  // Review-found regression: the unlink guard must require an ACTUAL paymentMode edit
  // (`paymentModeChanged`, a value comparison), not just "effectivePaymentMode !== CASH"
  // — the latter is also true whenever a cash-linked row's stored paymentMode is
  // already non-CASH/null, which would otherwise unlink+reverse balance on ANY
  // unrelated field edit (e.g. the frontend's category-only bulk-edit PUT).
  it('does NOT unlink or touch balance on a category-only edit of a cash-linked row (paymentMode not in the request)', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: 'cash-1', paymentMode: 'UPI',
    });
    acctMock.findUnique.mockResolvedValue({ id: 'cash-1', isCashAccount: true });
    txMock.update.mockResolvedValue({ ...MOCK_TX, categoryId: 'cat-1' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { categoryId: 'cat-1' });

    expect(acctMock.findUnique).not.toHaveBeenCalled();
    expect(acctMock.update).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: undefined }) }),
    );
  });

  // The same bug, but via the actual payload shape EditTransactionModal sends: the
  // frontend form ALWAYS resends paymentMode (prefilled from the row) on every edit, so
  // a presence check (`data.paymentMode !== undefined`) — not a value-change check —
  // would have fired on every single edit of a cash-linked row, not just a real change.
  it('does NOT unlink or touch balance when paymentMode is resent UNCHANGED alongside other edited fields (the real EditTransactionModal payload shape)', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: 'cash-1', paymentMode: 'UPI',
    });
    acctMock.findUnique.mockResolvedValue({ id: 'cash-1', isCashAccount: true });
    txMock.update.mockResolvedValue({ ...MOCK_TX, description: 'Relabeled' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', {
      description: 'Relabeled', amount: 1000, type: 'EXPENSE', paymentMode: 'UPI',
    });

    expect(acctMock.findUnique).not.toHaveBeenCalled();
    expect(acctMock.update).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: undefined }) }),
    );
  });

  // Review-found regression: a transfer-paired leg's account linkage must never be
  // mutated by the unlink branch — unlinking one leg (and reversing only its own
  // balance impact) would silently desync the double-entry pair, exactly what the
  // sibling item-2 fix exists to prevent for amount/type.
  it('does NOT unlink a transfer-paired leg even when paymentMode moves away from CASH', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'INCOME', amount: 500, bankAccountId: 'cash-1', paymentMode: 'CASH', transferPairId: 'pair-1',
    });
    txMock.update.mockResolvedValue({ ...MOCK_TX, paymentMode: 'UPI' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'UPI' });

    expect(acctMock.findUnique).not.toHaveBeenCalled();
    expect(acctMock.update).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: undefined }) }),
    );
  });

  // Review-found regression: unlinking a row whose balance impact was never applied
  // (e.g. an unconfirmed transfer counterpart, balanceImpactApplied: false) must not
  // reverse a delta that was never applied in the first place — mirrors
  // softDeleteTransaction's own `balanceImpactApplied !== false` reversal guard.
  it('does NOT reverse balance when unlinking a row whose balanceImpactApplied is false', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: 'cash-1', paymentMode: 'CASH', balanceImpactApplied: false,
    });
    acctMock.findUnique.mockResolvedValue({ id: 'cash-1', isCashAccount: true });
    txMock.update.mockResolvedValue({ ...MOCK_TX, paymentMode: 'UPI' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'UPI' });

    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: null }) }),
    );
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  // Review-found regression: the transferPairId guard must compare VALUES, not merely
  // check field presence — editTxSchema always sends amount+type on every edit (they're
  // required form fields), so a presence check would 400 every edit of a transfer leg,
  // including a full-payload resend where amount/type happen to be unchanged.
  it('allows a full-payload PUT on a transfer-paired leg when amount/type are resent UNCHANGED', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, type: 'EXPENSE', amount: 1000, transferPairId: 'pair-1',
    });
    txMock.update.mockResolvedValue({ ...MOCK_TX, description: 'Relabeled' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 1000, type: 'EXPENSE', description: 'Relabeled' });

    expect(txMock.update).toHaveBeenCalled();
  });

  it('leaves the loan balance alone when a linked EMI\'s amount is edited: the link only records', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: null, loanId: 'loan-1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, amount: 700, loanId: 'loan-1' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 700 });

    expect(prepaymentMock.findUnique).toHaveBeenCalledWith({ where: { transactionId: 'tx-1' }, select: { id: true } });
    expect(loanMock.update).not.toHaveBeenCalled();
  });

  it('drops the loan link when a linked row stops being an expense', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: null, loanId: 'loan-1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, type: 'INCOME' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME' });

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        type: 'INCOME', loanId: null, insurancePolicyId: null, subscriptionId: null, advanceTaxFy: null,
      }),
    }));
    expect(loanMock.update).not.toHaveBeenCalled();
  });

  it('keeps the loan link on an edit that leaves the row an expense', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: null, loanId: 'loan-1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, loanId: 'loan-1' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'EXPENSE', description: 'EMI' });

    expect(txMock.update.mock.calls[0][0].data.loanId).toBeUndefined();
    expect(txMock.update.mock.calls[0][0].data.investmentId).toBeUndefined();
  });

  it('keeps an INCOME row\'s refund link when the edit resends its unchanged type', async () => {
    // The edit form resends the type on every save: only a real change drops a link.
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', amount: 1000, bankAccountId: null, refundForTransactionId: 'orig-1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, type: 'INCOME' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME', description: 'Refund' });

    const data = txMock.update.mock.calls[0][0].data;
    expect(data.refundForTransactionId).toBeUndefined();
    expect(data.loanId).toBeUndefined();
    expect(data.investmentId).toBeUndefined();
  });

  it.each([
    ['sipId', { sipId: 'sip-1' }],
    ['sipTransactionId', { sipTransactionId: 'st-1' }],
  ])('refuses to change the type of a SIP instalment (%s), before any write', async (_name, link) => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: null, ...link });

    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME' }))
      .rejects.toThrow('A SIP instalment cannot change type. Remove its SIP link first.');
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('takes other edits of a SIP instalment, its unchanged type resent', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: null, sipId: 'sip-1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, sipId: 'sip-1' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'EXPENSE', description: 'SIP Jan' });

    expect(txMock.update).toHaveBeenCalled();
  });

  it('refuses a category on a payment into a holding, but takes other edits', async () => {
    const INVESTED = { ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: null, categoryId: null, fixedDepositId: 'fd-1' };
    txMock.findUnique.mockResolvedValue(INVESTED);
    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { categoryId: 'cat-1' })).rejects.toThrow(/takes no category/);
    expect(txMock.update).not.toHaveBeenCalled();

    // The edit form resends the (empty) category with every save: not a change.
    txMock.update.mockResolvedValue(INVESTED);
    await updateTransaction('tx-1', 'u1', 'MEMBER', { categoryId: null, description: 'FD top-up' });
    expect(txMock.update).toHaveBeenCalled();
  });

  it('preserves a holding link across EXPENSE <-> INCOME edits and still refuses a category, while TRANSFER clears it', async () => {
    const linked = { ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: null, categoryId: null, goldHoldingId: 'g-1' };
    txMock.findUnique.mockResolvedValue(linked);

    // Flipping EXPENSE -> INCOME keeps the holding link, so setting a category is still refused
    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME', categoryId: 'cat-income' }))
      .rejects.toThrow(/takes no category/);

    // Flipping EXPENSE -> INCOME without category preserves the holding link
    txMock.update.mockResolvedValue({ ...linked, type: 'INCOME' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME', categoryId: null });
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ type: 'INCOME' }),
    }));
    expect(txMock.update.mock.calls[0][0].data).not.toHaveProperty('goldHoldingId');

    // Flipping to TRANSFER clears the holding link
    txMock.update.mockClear();
    txMock.update.mockResolvedValue({ ...MOCK_TX, type: 'TRANSFER' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'TRANSFER', categoryId: null });
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ type: 'TRANSFER', categoryId: null, goldHoldingId: null }),
    }));
  });

  it('refuses to re-amount or retype a loan prepayment\'s own payment', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, loanId: 'loan-1' });
    prepaymentMock.findUnique.mockResolvedValue({ id: 'prepay-1' });

    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 700 })).rejects.toThrow(/loan prepayment/);
    await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME' })).rejects.toThrow(/loan prepayment/);
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('lets a prepayment\'s payment take a description-only edit', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, loanId: 'loan-1' });
    prepaymentMock.findUnique.mockResolvedValue({ id: 'prepay-1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, description: 'Prepaid' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 1000, description: 'Prepaid' });

    expect(txMock.update).toHaveBeenCalled();
    expect(prepaymentMock.findUnique).not.toHaveBeenCalled();
  });

  // ─── CASH auto-resolve on edit ───────────────────────────────────────────────

  it('resolves to the cash account when paymentMode is edited to CASH on an unlinked transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, bankAccountId: null, paymentMode: 'UPI', type: 'EXPENSE', amount: 400 });
    acctMock.findFirst.mockResolvedValue({ id: 'cash-1', userId: 'u1', isCashAccount: true });
    txMock.update.mockResolvedValue({ ...MOCK_TX, paymentMode: 'CASH' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'CASH' });

    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: 'cash-1' }) }),
    );
    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'cash-1' }, data: { currentBalance: { increment: -400 } } }),
    );
  });

  it('provisions the cash account when the user has none yet (self-healing)', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, bankAccountId: null, paymentMode: 'UPI', type: 'EXPENSE', amount: 400 });
    acctMock.findFirst.mockResolvedValue(null);
    acctMock.create.mockResolvedValue({ id: 'cash-new', userId: 'u1', isCashAccount: true });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'CASH' });

    expect(acctMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: 'u1', isCashAccount: true }) }),
    );
  });

  it('applies the full new delta (not a netChange against a nonexistent prior state) when CASH resolution and an amount change happen together', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, bankAccountId: null, paymentMode: 'UPI', type: 'EXPENSE', amount: 100 });
    acctMock.findFirst.mockResolvedValue({ id: 'cash-1', userId: 'u1', isCashAccount: true });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'CASH', amount: 250 });

    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'cash-1' }, data: { currentBalance: { increment: -250 } } }),
    );
  });

  it('resolves to the cash account when only the amount changes on an already-CASH, unlinked transaction', async () => {
    // Covers the `effectivePaymentMode = data.paymentMode ?? original.paymentMode` branch
    // where data.paymentMode is undefined but the original row is already paymentMode:CASH.
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, bankAccountId: null, paymentMode: 'CASH', type: 'EXPENSE', amount: 100 });
    acctMock.findFirst.mockResolvedValue({ id: 'cash-1', userId: 'u1', isCashAccount: true });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 300 });

    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'cash-1' }, data: { currentBalance: { increment: -300 } } }),
    );
  });

  it('does not resolve to any account when an unlinked transaction is edited without involving CASH', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, bankAccountId: null, paymentMode: 'UPI', type: 'EXPENSE', amount: 100 });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 200 });

    expect(acctMock.findFirst).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: undefined }) }),
    );
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('does not auto-resolve — and stays a cosmetic no-op — for a paymentMode edit on an already-linked transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, bankAccountId: 'acct-1', paymentMode: 'UPI' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, paymentMode: 'CASH' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'CASH' });

    expect(acctMock.findFirst).not.toHaveBeenCalled();
    expect(acctMock.update).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: undefined }) }),
    );
  });

  it('does not auto-resolve when the effective type would be TRANSFER (defensive)', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, bankAccountId: null, paymentMode: 'CASH', type: 'EXPENSE' });

    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'TRANSFER' as any });

    expect(acctMock.findFirst).not.toHaveBeenCalled();
  });

  it('ADMIN editing a MEMBER\'s unlinked transaction to CASH resolves the MEMBER\'s cash account, not the ADMIN\'s', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, userId: 'member-1', bankAccountId: null, paymentMode: 'UPI', type: 'EXPENSE', amount: 400,
    });
    acctMock.findFirst.mockResolvedValue({ id: 'member-cash-1', userId: 'member-1', isCashAccount: true });

    await updateTransaction('tx-1', 'admin-1', 'ADMIN', { paymentMode: 'CASH' });

    expect(acctMock.findFirst).toHaveBeenCalledWith({ where: { userId: 'member-1', isCashAccount: true } });
    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'member-cash-1' } }),
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// softDeleteTransaction
// ─────────────────────────────────────────────────────────────────────────────

describe('softDeleteTransaction', () => {
  it('throws NotFound when transaction does not exist', async () => {
    txMock.findUnique.mockResolvedValue(null);
    await expect(softDeleteTransaction('tx-x', 'u1', 'MEMBER')).rejects.toThrow(/not found/i);
  });

  it('throws Forbidden when MEMBER tries to delete another user\'s transaction', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, userId: 'u2' });
    await expect(softDeleteTransaction('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/forbidden|access denied/i);
  });

  it('refuses to delete an expense that still has refunds linked to it', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE' });
    txMock.count.mockResolvedValue(1);

    await expect(softDeleteTransaction('tx-1', 'u1', 'MEMBER'))
      .rejects.toThrow(/Remove refund links before deleting the original expense/i);

    expect(txMock.count).toHaveBeenCalledWith({
      where: { refundForTransactionId: 'tx-1', deletedAt: null },
    });
    // Nothing is mutated — neither the soft-delete nor the balance reversal.
    expect(txMock.update).not.toHaveBeenCalled();
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('sets deletedAt and reverses account balance for EXPENSE', async () => {
    // original EXPENSE 1000 → reversal = +1000
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', amount: 1000, bankAccountId: 'acct-1' });

    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');

    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ deletedAt: expect.any(Date) }) }),
    );
    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'acct-1' },
        data: { currentBalance: { increment: 1000 } }, // reversal of -1000 EXPENSE
      }),
    );
  });

  // @@unique([importHash]) is enforced even for soft-deleted rows (Postgres only treats
  // NULL as non-conflicting) — without nulling it here, re-importing the same statement
  // after deleting an imported row would hard-fail on the unique constraint instead of
  // recreating it.
  it('nulls importHash on soft-delete when the row was import-linked', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, importHash: 'hash-abc' });
    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ importHash: null }) }),
    );
  });

  it('leaves importHash untouched (undefined in the update) for a manually-created row', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, importHash: null });
    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ importHash: undefined }) }),
    );
  });

  it('also nulls the paired leg\'s importHash on cascade delete', async () => {
    const pairedTx = {
      ...MOCK_TX, id: 'tx-2', type: 'INCOME', amount: 10000,
      bankAccountId: 'acct-dest', transferPairId: 'pair-1', deletedAt: null, importHash: 'hash-synthetic',
    };
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, id: 'tx-1', type: 'EXPENSE', amount: 10000,
      bankAccountId: 'acct-src', transferPairId: 'pair-1', importHash: 'hash-original',
    });
    txMock.findFirst.mockResolvedValue(pairedTx);

    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');

    expect(txMock.update).toHaveBeenCalledWith({
      where: { id: 'tx-2' },
      data: { deletedAt: expect.any(Date), importHash: null },
    });
  });

  it('reverses INCOME as negative on soft-delete', async () => {
    // original INCOME 500 → reversal = -500
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', amount: 500, bankAccountId: 'acct-1' });

    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');

    expect(acctMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { currentBalance: { increment: -500 } },
      }),
    );
  });

  it('does not reverse account balance when balance impact was not applied', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      type: 'INCOME',
      amount: 5000,
      bankAccountId: 'acct-dest',
      balanceImpactApplied: false,
    });

    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');

    expect(txMock.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ deletedAt: expect.any(Date) }) }),
    );
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('cascades soft-delete to paired TRANSFER leg', async () => {
    const pairedTx = {
      ...MOCK_TX,
      id: 'tx-2',
      type: 'INCOME',
      amount: 10000,
      bankAccountId: 'acct-dest',
      transferPairId: 'pair-1',
      deletedAt: null,
    };
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      id: 'tx-1',
      type: 'EXPENSE',
      amount: 10000,
      bankAccountId: 'acct-src',
      transferPairId: 'pair-1',
    });
    txMock.findFirst.mockResolvedValue(pairedTx);
    txMock.update.mockResolvedValue({ ...MOCK_TX, deletedAt: new Date() });

    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');

    // Should have called update twice: once for original, once for paired leg
    expect(txMock.update).toHaveBeenCalledTimes(2);
    // Should have updated both account balances
    expect(acctMock.update).toHaveBeenCalledTimes(2);
  });

  it('cascades to an unconfirmed paired leg without reversing a balance it never moved', async () => {
    // The counterpart leg was never applied to its account (balanceImpactApplied: false),
    // so deleting the pair reverses only the original leg's account.
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, id: 'tx-1', type: 'EXPENSE', amount: 10000, bankAccountId: 'acct-src', transferPairId: 'pair-1',
    });
    txMock.findFirst.mockResolvedValue({
      ...MOCK_TX, id: 'tx-2', type: 'INCOME', amount: 10000, bankAccountId: 'acct-dest', transferPairId: 'pair-1',
      balanceImpactApplied: false,
    });
    txMock.update.mockResolvedValue({ ...MOCK_TX, deletedAt: new Date() });

    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');

    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'tx-2' } }));
    expect(acctMock.update).toHaveBeenCalledTimes(1);
    expect(acctMock.update).toHaveBeenCalledWith({
      where: { id: 'acct-src' },
      data: { currentBalance: { increment: 10000 } },
    });
  });

  it('skips balance reversal when transaction has no bankAccountId', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, bankAccountId: null });
    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('deletes the generated SIP transaction when a SIP-linked bank transaction is deleted', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX,
      sipId: 'sip-1',
      sipTransactionId: 'sip-tx-1',
      bankAccountId: null,
    });

    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');

    expect(sipTxMock.delete).toHaveBeenCalledWith({ where: { id: 'sip-tx-1' } });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getAllTransactionsForExport
// ─────────────────────────────────────────────────────────────────────────────

describe('getAllTransactionsForExport', () => {
  it('MEMBER: scoped to requesterId', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', {});
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.userId).toBe('u1');
  });

  it('ADMIN: no userId constraint (family-wide)', async () => {
    await getAllTransactionsForExport('admin-1', 'ADMIN', {});
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.userId).toBeUndefined();
  });

  it('applies fy date range filter', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { fy: '2025-26' });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.date).toBeDefined();
    expect(call.where.date.gte).toBeInstanceOf(Date);
  });

  it('applies categoryIds filter', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { categoryIds: ['cat-1', 'cat-2'] });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.categoryId).toEqual({ in: ['cat-1', 'cat-2'] });
  });

  it('applies singular categoryId filter (else-if branch, lines 481-482)', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { categoryId: 'cat-1' });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.categoryId).toBe('cat-1');
  });

  it('applies bankAccountId filter (line 477)', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { bankAccountId: 'acct-99' });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.bankAccountId).toBe('acct-99');
  });

  it('applies types filter', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { types: ['INCOME', 'EXPENSE'] });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.type).toEqual({ in: ['INCOME', 'EXPENSE'] });
  });

  it('applies singular type filter (not array form)', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { type: 'INCOME' });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.type).toBe('INCOME');
  });

  it('applies paymentModes array filter', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { paymentModes: ['CASH', 'UPI'] });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.paymentMode).toEqual({ in: ['CASH', 'UPI'] });
  });

  it('applies singular paymentMode filter (not array form)', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { paymentMode: 'UPI' });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.paymentMode).toBe('UPI');
  });

  it('applies startDate filter as date range lower bound', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { startDate: '2025-04-01' });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.date).toBeDefined();
    expect(call.where.date.gte).toEqual(new Date('2025-03-31T18:30:00.000Z'));
  });

  it('applies endDate filter as date range upper bound', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', { endDate: '2025-06-30' });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.date).toBeDefined();
    expect(call.where.date.lte).toEqual(new Date('2025-06-30T18:29:59.999Z'));
  });

  it('applies startDate/endDate as a narrower range when fy is also provided', async () => {
    await getAllTransactionsForExport('u1', 'MEMBER', {
      fy: '2025-26',
      startDate: '2025-07-01',
      endDate: '2025-07-31',
    });
    const call = txMock.findMany.mock.calls[0][0];
    expect(call.where.date.gte).toEqual(new Date('2025-06-30T18:30:00.000Z'));
    expect(call.where.date.lte).toEqual(new Date('2025-07-31T18:29:59.999Z'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// buildCsv
// ─────────────────────────────────────────────────────────────────────────────

describe('buildCsv', () => {
  const makeRow = (overrides: Partial<Record<string, any>> = {}) => ({
    date: new Date('2025-04-01'),
    description: 'Test transaction',
    remark: 'Bank remark',
    type: 'EXPENSE',
    amount: 1500,
    category: { name: 'Food' },
    bankAccount: { bankName: 'HDFC', accountNumberLast4: '1234' },
    paymentMode: 'UPI',
    tags: [] as string[],
    ...overrides,
  });

  it('produces CSV with correct header row', () => {
    const csv = buildCsv([makeRow()]);
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe('Date,Description,Remark,Type,Amount,Category,SIP,Policy,RefundFor,Account,PaymentMode,Tags,LinkedTo,Subscription');
  });

  // The two new columns, by name (their position is the end of the row).
  const linkCells = (row: Record<string, unknown>) => {
    const cols = buildCsv([makeRow(row) as any]).split('\r\n')[1].split(',');
    return cols.slice(-2);
  };

  it.each([
    ['nothing', {}, '""'],
    ['a loan', { loanId: 'l-1', loan: { lenderName: 'HDFC Bank' } }, '"Loan · HDFC Bank"'],
    ['a SIP', { sipId: 's-1', sip: { fundName: 'Flexi Cap' } }, '"SIP · Flexi Cap"'],
    ['a policy', { insurancePolicy: { providerName: 'LIC', policyName: 'Jeevan Anand' } }, '"Policy · LIC · Jeevan Anand"'],
    ['an investment', { investmentId: 'i-1', investment: { name: 'Nifty ETF', type: 'MUTUAL_FUND' } }, '"Investment · Nifty ETF"'],
    ['an FD', { fixedDepositId: 'f-1', fixedDeposit: { bankName: 'SBI', principalAmount: 100000 } }, '"Fixed deposit · SBI"'],
    ['an RD', { recurringDepositId: 'r-1', recurringDeposit: { bankName: 'ICICI', monthlyInstallment: 5000 } }, '"Recurring deposit · ICICI"'],
    ['gold', { goldHoldingId: 'g-1', goldHolding: { type: 'SGB', description: null } }, '"Gold holding · Sovereign gold bond"'],
    ['a property', { realEstateId: 'p-1', realEstate: { propertyName: 'Flat 3B', location: 'Pune' } }, '"Property · Flat 3B"'],
  ])('LinkedTo names what the row pays: %s', (_name, row, cell) => {
    expect(linkCells(row)[0]).toBe(cell);
  });

  it('puts a subscription in its own column, beside any loan link', () => {
    expect(linkCells({ loanId: 'l-1', loan: { lenderName: 'HDFC Bank' }, subscription: { name: 'Netflix' } }))
      .toEqual(['"Loan · HDFC Bank"', '"Netflix"']);
  });

  it('defuses text that would run as a spreadsheet formula', () => {
    const csv = buildCsv([makeRow({ description: '=HYPERLINK("http://x","Refund")', remark: '@SUM(A1)' }) as any]);
    const row = csv.split('\r\n')[1];
    expect(row).toContain(`"'=HYPERLINK(""http://x"",""Refund"")"`);
    expect(row).toContain(`"'@SUM(A1)"`);
  });

  it('uses CRLF line endings', () => {
    const csv = buildCsv([makeRow(), makeRow()]);
    expect(csv).toContain('\r\n');
  });

  it('formats date as YYYY-MM-DD', () => {
    const csv = buildCsv([makeRow()]);
    const lines = csv.split('\r\n');
    expect(lines[1]).toContain('2025-04-01');
  });

  it('escapes double-quotes in description', () => {
    const csv = buildCsv([makeRow({ description: 'It\'s a "test"' })]);
    expect(csv).toContain('"It\'s a ""test"""');
  });

  it('escapes double-quotes in remark', () => {
    const csv = buildCsv([makeRow({ remark: 'Bank "remark"' })]);
    expect(csv).toContain('"Bank ""remark"""');
  });

  it('renders an empty quoted field for a null remark', () => {
    const csv = buildCsv([makeRow({ remark: null })]);
    const cols = csv.split('\r\n')[1].split(',');
    expect(cols[2]).toBe('""'); // Remark is the 3rd column
    expect(csv).not.toContain('null');
  });

  it('formats amount with 2 decimal places', () => {
    const csv = buildCsv([makeRow({ amount: 1500 })]);
    expect(csv).toContain('1500.00');
  });

  it('handles null category gracefully', () => {
    const csv = buildCsv([makeRow({ category: null })]);
    expect(csv).toBeDefined();
    expect(csv).not.toContain('undefined');
  });

  it('handles null bankAccount gracefully', () => {
    const csv = buildCsv([makeRow({ bankAccount: null })]);
    expect(csv).toBeDefined();
    expect(csv).not.toContain('undefined');
  });

  it('handles null accountNumberLast4 — falls back to empty string suffix', () => {
    // line 525: accountNumberLast4 ?? '' when bankAccount exists but last4 is null
    const csv = buildCsv([makeRow({ bankAccount: { bankName: 'SBI', accountNumberLast4: null } })]);
    expect(csv).toContain('SBI ····');
    expect(csv).not.toContain('null');
  });

  it('renders empty string for null paymentMode via ?? operator (line 526)', () => {
    const csv = buildCsv([makeRow({ paymentMode: null })]);
    // paymentMode is column 11 (0-indexed 10): null → escape('') → ""
    expect(csv).not.toContain('null');
    expect(csv).not.toContain('undefined');
    // The paymentMode column renders as an empty quoted field
    const dataLine = csv.split('\r\n')[1];
    const cols = dataLine.split(',');
    expect(cols[10]).toBe('""'); // paymentMode column is empty quoted string
  });

  it('exports SIP fund name when present', () => {
    const csv = buildCsv([makeRow({ sip: { fundName: 'Mirae SIP' } })]);
    expect(csv).toContain('"Mirae SIP"');
  });

  it('exports insurance policy name when present', () => {
    const csv = buildCsv([makeRow({ insurancePolicy: { providerName: 'LIC', policyName: 'Term Plan', policyNumber: 'P1' } })]);
    expect(csv).toContain('"LIC · Term Plan"');
  });

  it('exports linked original expense for refunds when present', () => {
    const csv = buildCsv([
      makeRow({
        type: 'INCOME',
        refundFor: {
          description: 'Flight ticket',
          amount: 4500,
          date: new Date('2025-04-03'),
        },
      }),
    ]);
    expect(csv).toContain('"Flight ticket (2025-04-03, ₹4500.00)"');
  });

  it('joins multiple tags with semicolons', () => {
    const csv = buildCsv([makeRow({ tags: ['food', 'lunch', 'work'] })]);
    expect(csv).toContain('food;lunch;work');
  });

  it('returns only header for empty rows array', () => {
    const csv = buildCsv([]);
    expect(csv).toBe('Date,Description,Remark,Type,Amount,Category,SIP,Policy,RefundFor,Account,PaymentMode,Tags,LinkedTo,Subscription');
  });
});

/**
 * The template delete-guard that used to live here is gone: a recurring rule carries its
 * own specification now, so there is no template Transaction to protect. The guard was a
 * workaround for templates being in the ledger at all.
 */
describe('softDeleteTransaction — ordinary transactions', () => {
  it('deletes an ordinary transaction', async () => {
    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
    expect(txMock.update).toHaveBeenCalled();
  });
});

/**
 * Attributing a REAL charge to a subscription is what makes "charged more than expected"
 * mean anything: without it the only rows carrying a subscriptionId are ones generation
 * created at exactly the recorded price, so the check could never fire on the vendor
 * behaviour it claims to detect.
 */
describe('createTransaction — subscription attribution', () => {
  const base = {
    amount: 649, type: 'EXPENSE', description: 'Netflix', date: '2026-08-01',
  };

  it('links an expense to a subscription the user owns', async () => {
    (prisma as any).subscription.findFirst.mockResolvedValue({ id: 'sub-1' });

    await createTransaction('u1', { ...base, subscriptionId: 'sub-1' } as never);

    expect(txMock.create.mock.calls[0][0].data.subscriptionId).toBe('sub-1');
  });

  it('refuses a subscription belonging to someone else', async () => {
    (prisma as any).subscription.findFirst.mockResolvedValue(null);

    await expect(createTransaction('u1', { ...base, subscriptionId: 'sub-of-u2' } as never))
      .rejects.toThrow(/subscription/i);

    expect(txMock.create).not.toHaveBeenCalled();
  });

  it('ignores the link on a non-EXPENSE transaction', async () => {
    // A subscription charge is money going out; attributing income to one is meaningless.
    await createTransaction('u1', { ...base, type: 'INCOME', subscriptionId: 'sub-1' } as never);

    expect(txMock.create.mock.calls[0][0].data.subscriptionId).toBeUndefined();
    expect((prisma as any).subscription.findFirst).not.toHaveBeenCalled();
  });
});

/**
 * Opening-balance anchor guards: assertNotBeforeAnchor (creation/date-change paths) and
 * contributesToBalance (reversal/net-change sites). Default mocks carry no
 * openingBalanceDate anywhere, so every existing test above is unaffected; these tests
 * override acctMock.findUnique per-case to exercise the guard.
 */
describe('opening-balance anchor guards', () => {
  const ANCHORED_ACCOUNT = { ...MOCK_ACCOUNT, isCashAccount: false, openingBalanceDate: new Date('2026-01-01') };

  describe('createTransaction — pre-anchor date rejection (S1)', () => {
    it('rejects a single-leg transaction dated on or before the anchor', async () => {
      acctMock.findFirst.mockResolvedValue(MOCK_ACCOUNT);
      acctMock.findUnique.mockResolvedValue(ANCHORED_ACCOUNT);
      await expect(createTransaction('u1', {
        bankAccountId: 'acct-1', amount: 500, type: 'EXPENSE', description: 'old', date: '2025-12-15',
      } as never)).rejects.toThrow(/opening-balance date/i);
      expect(txMock.create).not.toHaveBeenCalled();
    });

    it('allows a single-leg transaction dated strictly after the anchor', async () => {
      acctMock.findFirst.mockResolvedValue(MOCK_ACCOUNT);
      acctMock.findUnique.mockResolvedValue(ANCHORED_ACCOUNT);
      await createTransaction('u1', {
        bankAccountId: 'acct-1', amount: 500, type: 'EXPENSE', description: 'new', date: '2026-02-01',
      } as never);
      expect(txMock.create).toHaveBeenCalled();
    });

    it('a transaction dated exactly on the anchor date is rejected (E1: anchor is that day\'s closing balance)', async () => {
      acctMock.findFirst.mockResolvedValue(MOCK_ACCOUNT);
      acctMock.findUnique.mockResolvedValue(ANCHORED_ACCOUNT);
      await expect(createTransaction('u1', {
        bankAccountId: 'acct-1', amount: 500, type: 'EXPENSE', description: 'same-day', date: '2026-01-01',
      } as never)).rejects.toThrow(/opening-balance date/i);
    });
  });

  describe('createTransaction — TRANSFER pre-anchor rejection (S2/S3)', () => {
    it('rejects when the SOURCE account is anchored after the transaction date', async () => {
      acctMock.findFirst.mockImplementation(async ({ where }: any) =>
        (where.id === 'acct-1' ? MOCK_ACCOUNT : { id: 'acct-2', userId: 'u1' }));
      acctMock.findUnique.mockResolvedValue(ANCHORED_ACCOUNT);
      await expect(createTransaction('u1', {
        bankAccountId: 'acct-1', transferToAccountId: 'acct-2', amount: 500, type: 'TRANSFER',
        description: 'xfer', date: '2025-12-15',
      } as never)).rejects.toThrow(/opening-balance date/i);
      expect(txMock.create).not.toHaveBeenCalled();
    });

    it('rejects when the DESTINATION account is anchored after the transaction date, even if source is not', async () => {
      acctMock.findFirst.mockImplementation(async ({ where }: any) =>
        (where.id === 'acct-1' ? MOCK_ACCOUNT : { id: 'acct-2', userId: 'u1' }));
      acctMock.findUnique.mockImplementation(async ({ where }: any) =>
        (where.id === 'acct-2' ? ANCHORED_ACCOUNT : { ...MOCK_ACCOUNT, openingBalanceDate: null }));
      await expect(createTransaction('u1', {
        bankAccountId: 'acct-1', transferToAccountId: 'acct-2', amount: 500, type: 'TRANSFER',
        description: 'xfer', date: '2025-12-15',
      } as never)).rejects.toThrow(/opening-balance date/i);
      expect(txMock.create).not.toHaveBeenCalled();
    });
  });

  describe('updateTransaction — date-cross guard (E7) and superseded-row edit (should_fix)', () => {
    it('rejects a date edit that would move a transaction across the anchor boundary', async () => {
      txMock.findUnique.mockResolvedValue({ ...MOCK_TX, balanceSupersededByAnchor: false });
      acctMock.findUnique.mockResolvedValue(ANCHORED_ACCOUNT);
      await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { date: '2025-12-01' }))
        .rejects.toThrow(/crosses this account's opening-balance date/i);
      expect(txMock.update).not.toHaveBeenCalled();
    });

    it('allows a date edit that stays on the same side of the anchor', async () => {
      txMock.findUnique.mockResolvedValue({ ...MOCK_TX, date: new Date('2026-02-01'), balanceSupersededByAnchor: false });
      acctMock.findUnique.mockResolvedValue(ANCHORED_ACCOUNT);
      await updateTransaction('tx-1', 'u1', 'MEMBER', { date: '2026-03-01' });
      expect(txMock.update).toHaveBeenCalled();
    });

    it('does not reverse or re-apply a delta when editing the amount of an already-superseded (pre-anchor) row', async () => {
      // Superseded row: never contributed to currentBalance. Editing its amount (not
      // date) must have zero balance effect — the should_fix case the plan-challenger
      // flagged (oldDelta/newDelta must both zero out, not just oldDelta).
      txMock.findUnique.mockResolvedValue({
        ...MOCK_TX, date: new Date('2025-12-01'), balanceSupersededByAnchor: true, amount: 1000,
      });
      acctMock.findUnique.mockResolvedValue(ANCHORED_ACCOUNT);
      await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 5000 });
      expect(acctMock.update).not.toHaveBeenCalled();
    });

    it('locks the account before trusting the pre-lock read, and uses the FRESH re-read for the reversal decision (concurrency fix)', async () => {
      // Simulate a concurrent applyAnchor committing between the initial read and the
      // lock: the first findUnique call returns a STALE flag=false, but the re-read
      // after the lock (findUniqueOrThrow) returns the up-to-date flag=true. If the
      // stale value were used, this would incorrectly reverse a delta that was already
      // excluded by the concurrent anchor.
      txMock.findUnique.mockResolvedValueOnce({ ...MOCK_TX, balanceSupersededByAnchor: false });
      txMock.findUniqueOrThrow.mockResolvedValueOnce({ ...MOCK_TX, balanceSupersededByAnchor: true });
      await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 5000 });
      expect((prisma as any).$queryRaw).toHaveBeenCalled();
      expect(acctMock.update).not.toHaveBeenCalled();
    });

    it('rejects newly linking (via a paymentMode edit) a pre-anchor-dated transaction to an anchored cash account', async () => {
      txMock.findUnique.mockResolvedValue({
        ...MOCK_TX, bankAccountId: null, date: new Date('2025-12-01'), paymentMode: 'UPI',
      });
      acctMock.findUnique.mockResolvedValue({ ...ANCHORED_ACCOUNT, isCashAccount: true, id: 'cash-1' });
      acctMock.create.mockResolvedValue({ ...ANCHORED_ACCOUNT, isCashAccount: true, id: 'cash-1' });
      await expect(updateTransaction('tx-1', 'u1', 'MEMBER', { paymentMode: 'CASH' }))
        .rejects.toThrow(/opening-balance date|crosses/i);
    });
  });

  describe('convertTransactionToTransfer — pre-anchor rejection (S6)', () => {
    it('rejects converting to a transfer whose destination account is anchored after the original date', async () => {
      txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', transferPairId: null, date: new Date('2025-12-01') });
      acctMock.findFirst.mockResolvedValue({ id: 'acct-2', userId: 'u1' });
      acctMock.findUnique.mockResolvedValue(ANCHORED_ACCOUNT);
      await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferToAccountId: 'acct-2' }))
        .rejects.toThrow(/opening-balance date/i);
      expect(txMock.update).not.toHaveBeenCalled();
    });
  });

  describe('softDeleteTransaction — superseded rows are not reversed (E5)', () => {
    it('does not reverse currentBalance when deleting a pre-anchor-superseded transaction', async () => {
      txMock.findUnique.mockResolvedValue({ ...MOCK_TX, balanceSupersededByAnchor: true });
      await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
      expect(acctMock.update).not.toHaveBeenCalled();
    });

    it('still reverses currentBalance for a non-superseded transaction (regression guard)', async () => {
      txMock.findUnique.mockResolvedValue({ ...MOCK_TX, balanceSupersededByAnchor: false });
      await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
      expect(acctMock.update).toHaveBeenCalled();
    });

    it('locks the account and uses the FRESH re-read for the reversal decision, not the pre-lock read (concurrency fix)', async () => {
      // The pre-lock read says non-superseded (would reverse); the post-lock re-read —
      // reflecting a concurrent applyAnchor that committed in between — says superseded.
      // Using the stale value would wrongly reverse an already-excluded delta.
      txMock.findUnique.mockResolvedValueOnce({ ...MOCK_TX, balanceSupersededByAnchor: false });
      txMock.findUniqueOrThrow.mockResolvedValueOnce({ ...MOCK_TX, balanceSupersededByAnchor: true });
      await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
      expect((prisma as any).$queryRaw).toHaveBeenCalled();
      expect(acctMock.update).not.toHaveBeenCalled();
    });

    it('cascades correctly when only ONE leg of a transfer pair is superseded (E6)', async () => {
      txMock.findUnique.mockResolvedValue({
        ...MOCK_TX, transferPairId: 'pair-1', balanceSupersededByAnchor: true, bankAccountId: 'acct-1',
      });
      txMock.findFirst.mockResolvedValue({
        id: 'tx-2', bankAccountId: 'acct-2', amount: 1000, type: 'INCOME', balanceSupersededByAnchor: false, importHash: null,
      });
      await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
      // Only the paired (non-superseded) leg's account balance is reversed.
      expect(acctMock.update).toHaveBeenCalledTimes(1);
      expect(acctMock.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'acct-2' } }));
    });
  });
});

describe('an account whose balance follows a statement figure', () => {
  // Derived opening date 1 Jan; the statement says ₹X at the end of 30 Nov.
  const STATEMENT_ACCOUNT = {
    ...MOCK_ACCOUNT, isCashAccount: false, openingBalanceDate: new Date('2026-01-01'),
    statementBalance: 900, statementBalanceDate: new Date('2026-11-29T18:30:00.000Z'),
  };
  const reapply = reapplyStatementBalances as unknown as ReturnType<typeof vi.fn>;
  const KEPT = [{ accountId: 'acct-1', bankName: 'ICICI' }];
  /** The rows the write handed over, as [accountId, ISO date] pairs. */
  const touched = () => {
    expect(reapply).toHaveBeenCalledTimes(1);
    expect(reapply.mock.calls[0][0]).toBe(prisma);
    return reapply.mock.calls[0][1].map((t: any) => [t.accountId ?? null, t.date.toISOString()]);
  };

  beforeEach(() => {
    acctMock.findUnique.mockResolvedValue(STATEMENT_ACCOUNT);
  });

  it('takes a manual row dated before its opening date, and re-derives around it', async () => {
    reapply.mockResolvedValueOnce(KEPT);
    const out = await createTransaction('u1', {
      bankAccountId: 'acct-1', amount: 500, type: 'EXPENSE', description: 'missed', date: '2025-12-15T00:00:00.000Z',
    } as never);
    expect(txMock.create).toHaveBeenCalled();
    expect(touched()).toEqual([['acct-1', '2025-12-15T00:00:00.000Z']]);
    expect((out as any).statementBalancesKept).toEqual(KEPT);
    // After the row and its balance update, so the re-derive sees both.
    expect(reapply.mock.invocationCallOrder[0]).toBeGreaterThan(acctMock.update.mock.invocationCallOrder[0]);
  });

  it('re-derives both sides of a new transfer', async () => {
    acctMock.findFirst.mockImplementation(async ({ where }: any) => ({ ...MOCK_ACCOUNT, id: where.id }));
    const out = await createTransaction('u1', {
      bankAccountId: 'acct-1', transferToAccountId: 'acct-2', amount: 500, type: 'TRANSFER',
      description: 'xfer', date: '2025-12-15T00:00:00.000Z',
    } as never);
    expect(touched()).toEqual([['acct-1', '2025-12-15T00:00:00.000Z'], ['acct-2', '2025-12-15T00:00:00.000Z']]);
    expect((out as any).statementBalancesKept).toEqual([]);
  });

  it('lets an edit move a row across the opening date, and re-derives for both dates', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, date: new Date('2026-02-01T00:00:00.000Z'), balanceSupersededByAnchor: false });
    txMock.update.mockResolvedValue({ ...MOCK_TX, date: new Date('2025-12-01T00:00:00.000Z') });
    reapply.mockResolvedValueOnce(KEPT);
    const out = await updateTransaction('tx-1', 'u1', 'MEMBER', { date: '2025-12-01T00:00:00.000Z' });
    expect(touched()).toEqual([['acct-1', '2026-02-01T00:00:00.000Z'], ['acct-1', '2025-12-01T00:00:00.000Z']]);
    expect((out as any).statementBalancesKept).toEqual(KEPT);
  });

  it('re-derives after an amount edit', async () => {
    txMock.update.mockResolvedValue(MOCK_TX);
    await updateTransaction('tx-1', 'u1', 'MEMBER', { amount: 5000 });
    expect(touched()).toHaveLength(2);
  });

  it('leaves balances alone for an edit that cannot move one', async () => {
    const out = await updateTransaction('tx-1', 'u1', 'MEMBER', {
      description: 'renamed', date: MOCK_TX.date.toISOString(), amount: MOCK_TX.amount, type: MOCK_TX.type,
    });
    expect(reapply).not.toHaveBeenCalled();
    expect((out as any).statementBalancesKept).toEqual([]);
  });

  it('re-derives both accounts of a deleted transfer', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, transferPairId: 'pair-1' });
    txMock.findFirst.mockResolvedValue({ ...MOCK_TX, id: 'tx-2', bankAccountId: 'acct-2', type: 'INCOME', balanceSupersededByAnchor: false, importHash: null });
    reapply.mockResolvedValueOnce(KEPT);
    const out = await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
    expect(touched()).toEqual([['acct-1', '2025-01-15T00:00:00.000Z'], ['acct-2', '2025-01-15T00:00:00.000Z']]);
    expect((out as any).statementBalancesKept).toEqual(KEPT);
  });

  it('re-derives a deleted single row on its own account', async () => {
    await softDeleteTransaction('tx-1', 'u1', 'MEMBER');
    expect(touched()).toEqual([['acct-1', '2025-01-15T00:00:00.000Z'], [null, '2025-01-15T00:00:00.000Z']]);
  });

  it('converts an expense dated before the destination\'s opening date into a transfer, re-deriving both', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE', transferPairId: null, date: new Date('2025-12-01T00:00:00.000Z') });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-2', userId: 'u1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, transferPairId: 'p' });
    const out = await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferToAccountId: 'acct-2' });
    expect(touched()).toEqual([['acct-1', '2025-12-01T00:00:00.000Z'], ['acct-2', '2025-12-01T00:00:00.000Z']]);
    expect((out as any).statementBalancesKept).toEqual([]);
  });

  it('converts an income into a transfer from another account, re-deriving both', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'INCOME', transferPairId: null, date: new Date('2025-12-01T00:00:00.000Z') });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-2', userId: 'u1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, transferPairId: 'p' });
    await convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferFromAccountId: 'acct-2' });
    expect(touched()).toEqual([['acct-1', '2025-12-01T00:00:00.000Z'], ['acct-2', '2025-12-01T00:00:00.000Z']]);
  });
});

describe('learned values: marked when the app filled them, confirmed when the user changes them', () => {
  const createData = () => txMock.create.mock.calls[0][0].data;
  const updateData = () => txMock.update.mock.calls[0][0].data;
  const BASE = { amount: 450, type: 'EXPENSE', description: 'Swiggy', date: '2025-04-01', bankAccountId: 'acct-1' };

  it('create: keeps only the learned tags actually saved, and marks a category filled from memory', async () => {
    await createTransaction('u1', {
      ...BASE, categoryId: 'cat-food', categoryLearned: true,
      tags: ['Food', 'late night'], learnedTags: ['food', 'work'],
    });
    expect(createData()).toMatchObject({ tags: ['Food', 'late night'], learnedTags: ['Food'], categoryLearned: true });
  });

  it('create: nothing learned by default, and no learned category without a chosen one', async () => {
    await createTransaction('u1', { ...BASE, tags: ['food'], categoryLearned: true });
    expect(createData()).toMatchObject({ learnedTags: [], categoryLearned: false });
  });

  it('update: a description-only edit that resends the same category and tags confirms nothing', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, categoryId: 'cat-food', tags: ['Food'] });
    await updateTransaction('tx-1', 'u1', 'MEMBER', {
      description: 'Swiggy order', categoryId: 'cat-food', tags: [' food '], type: 'EXPENSE',
    });
    expect(updateData().categoryLearned).toBeUndefined();
    expect(updateData().learnedTags).toBeUndefined();
  });

  it('update: changing the category or the tags makes them the user\'s own', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, categoryId: 'cat-food', tags: ['food'] });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { categoryId: 'cat-rent', tags: ['food', 'work'] });
    expect(updateData()).toMatchObject({ categoryLearned: false, learnedTags: [] });
  });

  it('update: saving the edit dialog (confirmLearned) makes the row\'s values the user\'s own, even unchanged', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, categoryId: 'cat-food', tags: ['food'], learnedTags: ['food'], categoryLearned: true });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { description: 'Swiggy order', categoryId: 'cat-food', confirmLearned: true });
    expect(updateData()).toMatchObject({ categoryLearned: false, learnedTags: [] });
    expect(updateData()).not.toHaveProperty('confirmLearned'); // not a column: Prisma would reject it
  });

  it('update: without confirmLearned (other callers), an unchanged value stays learned', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, categoryId: 'cat-food', categoryLearned: true });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { description: 'Swiggy order', confirmLearned: false });
    expect(updateData().categoryLearned).toBeUndefined();
    expect(updateData().learnedTags).toBeUndefined();
  });

  it('update: a type change that clears a stale category also clears the flag', async () => {
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, categoryId: 'cat-food' });
    ((prisma as any).category.findUnique as ReturnType<typeof vi.fn>).mockResolvedValue({ type: 'EXPENSE' });
    await updateTransaction('tx-1', 'u1', 'MEMBER', { type: 'INCOME' });
    expect(updateData()).toMatchObject({ categoryId: null, categoryLearned: false });
  });

  it('convert to transfer: the new leg keeps which tags were learned, the source loses its learned category', async () => {
    txMock.findUnique.mockResolvedValue({
      ...MOCK_TX, id: 'tx-l', type: 'EXPENSE', bankAccountId: 'acct-src', tags: ['food'], learnedTags: ['food'],
    });
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1' });
    txMock.update.mockResolvedValue({ ...MOCK_TX, id: 'tx-l', transferPairId: 'pair-1' });
    await convertTransactionToTransfer('tx-l', 'u1', 'MEMBER', { transferToAccountId: 'acct-dest' });
    expect(updateData()).toMatchObject({ categoryId: null, categoryLearned: false });
    expect(createData()).toMatchObject({ tags: ['food'], learnedTags: ['food'] });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Loan links on existing rows — record-only; a prepayment's own payment is locked
// ─────────────────────────────────────────────────────────────────────────────

const EMI_ROW = {
  ...MOCK_TX, type: 'EXPENSE', amount: 42_000, transferPairId: null, sipId: null, sipTransactionId: null,
  insurancePolicyId: null, refundForTransactionId: null, loanId: null,
};

describe('updateTransactionLoanLink', () => {
  it('links an expense to a loan its owner holds or co-owns, leaving the balance alone', async () => {
    txMock.findUnique.mockResolvedValue(EMI_ROW);
    loanMock.findFirst.mockResolvedValue({ id: 'loan-1' });
    txMock.update.mockResolvedValue({ ...EMI_ROW, loanId: 'loan-1' });

    const result = await updateTransactionLoanLink('tx-1', 'u1', 'MEMBER', { loanId: 'loan-1' });

    expect(loanMock.findFirst).toHaveBeenCalledWith({
      where: { id: 'loan-1', OR: [{ userId: 'u1' }, { owners: { some: { userId: 'u1' } } }] },
      select: { id: true },
    });
    expect(txMock.update).toHaveBeenCalledWith({
      where: { id: 'tx-1' },
      data: { loanId: 'loan-1', updatedAt: expect.any(Date) },
    });
    expect(loanMock.update).not.toHaveBeenCalled();
    expect(result.loanId).toBe('loan-1');
    // The loan (shared) and then the row: the order an owners rewrite takes, so no deadlock.
    expect(rawSqls().slice(0, 2)).toEqual([
      'SELECT id FROM "Loan" WHERE id = $1 FOR KEY SHARE',
      'SELECT id FROM "Transaction" WHERE id = $1 FOR UPDATE',
    ]);
  });

  it('checks the loan against the ROW owner when an admin links a member\'s row', async () => {
    txMock.findUnique.mockResolvedValue({ ...EMI_ROW, userId: 'member-1' });
    loanMock.findFirst.mockResolvedValue(null);

    await expect(updateTransactionLoanLink('tx-1', 'admin-1', 'ADMIN', { loanId: 'loan-admin' }))
      .rejects.toThrow(/Loan not found/);
    expect(loanMock.findFirst.mock.calls[0][0].where.OR).toEqual([
      { userId: 'member-1' }, { owners: { some: { userId: 'member-1' } } },
    ]);
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('rejects a missing or deleted row, and another member\'s row', async () => {
    txMock.findUnique.mockResolvedValueOnce(null);
    await expect(updateTransactionLoanLink('tx-x', 'u1', 'MEMBER', { loanId: 'loan-1' })).rejects.toThrow(/Transaction not found/);
    txMock.findUnique.mockResolvedValueOnce({ ...EMI_ROW, deletedAt: new Date() });
    await expect(updateTransactionLoanLink('tx-1', 'u1', 'MEMBER', { loanId: 'loan-1' })).rejects.toThrow(/Transaction not found/);
    txMock.findUnique.mockResolvedValueOnce({ ...EMI_ROW, userId: 'u2' });
    await expect(updateTransactionLoanLink('tx-1', 'u1', 'MEMBER', { loanId: 'loan-1' })).rejects.toThrow(/forbidden|access denied/i);
  });

  it.each([
    ['a transfer leg', { transferPairId: 'pair-1' }, /Transfer transactions/],
    ['a SIP debit', { sipId: 'sip-1' }, /SIP transactions/],
    ['a SIP allocation', { sipTransactionId: 'st-1' }, /SIP transactions/],
    ['a premium', { insurancePolicyId: 'pol-1' }, /Policy-linked/],
    ['a subscription charge', { subscriptionId: 'sub-1' }, /Subscription-linked/],
    ['a refund', { refundForTransactionId: 'tx-0', type: 'INCOME' }, /Refund transactions/],
    ['income', { type: 'INCOME' }, /Only outgoing expense/],
  ])('refuses %s', async (_label, patch, message) => {
    txMock.findUnique.mockResolvedValue({ ...EMI_ROW, ...patch });
    await expect(updateTransactionLoanLink('tx-1', 'u1', 'MEMBER', { loanId: 'loan-1' })).rejects.toThrow(message);
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('refuses an expense that has refunds against it', async () => {
    txMock.findUnique.mockResolvedValue(EMI_ROW);
    txMock.count.mockResolvedValue(1);
    await expect(updateTransactionLoanLink('tx-1', 'u1', 'MEMBER', { loanId: 'loan-1' })).rejects.toThrow(/with refunds/);
  });

  it('refuses to move a prepayment\'s payment to another loan, but re-saving the same loan is a no-op', async () => {
    txMock.findUnique.mockResolvedValue({ ...EMI_ROW, loanId: 'loan-1' });
    prepaymentMock.findUnique.mockResolvedValue({ id: 'prepay-1' });
    await expect(updateTransactionLoanLink('tx-1', 'u1', 'MEMBER', { loanId: 'loan-2' })).rejects.toThrow(PREPAYMENT_PAYMENT_LOCKED);

    loanMock.findFirst.mockResolvedValue({ id: 'loan-1' });
    await updateTransactionLoanLink('tx-1', 'u1', 'MEMBER', { loanId: 'loan-1' });
    expect(txMock.update).toHaveBeenCalledTimes(1);
  });
});

describe('removeTransactionLoanLink', () => {
  it('unlinks, leaving the balance alone', async () => {
    txMock.findUnique.mockResolvedValue({ ...EMI_ROW, loanId: 'loan-1' });
    await removeTransactionLoanLink('tx-1', 'u1', 'MEMBER');
    expect(txMock.update).toHaveBeenCalledWith({ where: { id: 'tx-1' }, data: { loanId: null, updatedAt: expect.any(Date) } });
    expect(loanMock.update).not.toHaveBeenCalled();
  });

  it('refuses a row with no loan link, a missing row and another member\'s row', async () => {
    txMock.findUnique.mockResolvedValueOnce(EMI_ROW);
    await expect(removeTransactionLoanLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/not linked to a loan/);
    txMock.findUnique.mockResolvedValueOnce(null);
    await expect(removeTransactionLoanLink('tx-x', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);
    txMock.findUnique.mockResolvedValueOnce({ ...EMI_ROW, deletedAt: new Date() });
    await expect(removeTransactionLoanLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);
    txMock.findUnique.mockResolvedValueOnce({ ...EMI_ROW, loanId: 'loan-1', userId: 'u2' });
    await expect(removeTransactionLoanLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/forbidden|access denied/i);
  });

  it('refuses to unlink a prepayment\'s payment', async () => {
    txMock.findUnique.mockResolvedValue({ ...EMI_ROW, loanId: 'loan-1' });
    prepaymentMock.findUnique.mockResolvedValue({ id: 'prepay-1' });
    await expect(removeTransactionLoanLink('tx-1', 'admin-1', 'ADMIN')).rejects.toThrow(PREPAYMENT_PAYMENT_LOCKED);
    expect(txMock.update).not.toHaveBeenCalled();
  });
});

describe('linkTransactionsToLoan (bulk)', () => {
  const LOAN = { id: 'loan-1', userId: 'u1', owners: [{ userId: 'u3' }] };
  const row = (id: string, patch: Record<string, unknown> = {}) => ({ ...EMI_ROW, id, ...patch });

  beforeEach(() => {
    loanMock.findFirst.mockResolvedValue(LOAN);
    (prisma as any).$queryRaw.mockResolvedValue([]);
    txMock.updateMany.mockResolvedValue({ count: 0 });
  });

  it('links every eligible row in one write, deduped, and counts each skip by reason', async () => {
    txMock.findMany
      .mockResolvedValueOnce([
        row('a'), row('b'),
        row('on-loan', { loanId: 'loan-1' }),
        row('income', { type: 'INCOME' }),
        row('refunded'),
        row('prepaid', { loanId: 'loan-2' }),
        row('co-owner', { userId: 'u3' }),
        row('elsewhere', { loanId: 'loan-3' }),
      ])
      .mockResolvedValueOnce([{ refundForTransactionId: 'refunded' }]);
    prepaymentMock.findMany.mockResolvedValue([{ transactionId: 'prepaid' }]);

    const result = await linkTransactionsToLoan(
      ['a', 'a', 'b', 'on-loan', 'income', 'refunded', 'prepaid', 'co-owner', 'elsewhere', 'gone'], 'loan-1', 'admin-1', 'ADMIN',
    );

    expect(result).toEqual({
      linked: 3,
      // A row on another loan is never moved in bulk: that is a per-row choice.
      skipped: { notFound: 1, alreadyLinked: 1, notEligible: 2, prepayment: 1, linkedElsewhere: 1, loanNotOwned: 0 },
    });
    expect(rawSqls()[0]).toBe('SELECT id FROM "Loan" WHERE id = $1 FOR KEY SHARE');
    expect(rawSqls()[1]).toContain('FOR UPDATE');
    expect(txMock.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b', 'co-owner'] } },
      data: { loanId: 'loan-1', updatedAt: expect.any(Date) },
    });
    expect(loanMock.update).not.toHaveBeenCalled();
  });

  it('skips rows whose owner neither holds nor co-owns the loan', async () => {
    txMock.findMany.mockResolvedValueOnce([row('mine'), row('theirs', { userId: 'u2' })]).mockResolvedValueOnce([]);
    const result = await linkTransactionsToLoan(['mine', 'theirs'], 'loan-1', 'admin-1', 'ADMIN');
    expect(result.linked).toBe(1);
    expect(result.skipped.loanNotOwned).toBe(1);
  });

  it('to a member, another member\'s rows read as missing', async () => {
    txMock.findMany.mockResolvedValueOnce([row('mine'), row('theirs', { userId: 'u2' })]).mockResolvedValueOnce([]);
    const result = await linkTransactionsToLoan(['mine', 'theirs'], 'loan-1', 'u1', 'MEMBER');
    expect(result).toEqual({ linked: 1, skipped: { notFound: 1, alreadyLinked: 0, notEligible: 0, prepayment: 0, linkedElsewhere: 0, loanNotOwned: 0 } });
  });

  it('writes nothing when no row is eligible', async () => {
    txMock.findMany.mockResolvedValueOnce([
      row('income', { type: 'INCOME' }),
      row('sub-charge', { subscriptionId: 'sub-1' }),
    ]).mockResolvedValueOnce([]);
    const result = await linkTransactionsToLoan(['income', 'sub-charge'], 'loan-1', 'u1', 'MEMBER');
    expect(result.linked).toBe(0);
    expect(result.skipped.notEligible).toBe(2);
    expect(txMock.findMany.mock.calls[0][0].select).toMatchObject({ subscriptionId: true });
    expect(txMock.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a loan that does not exist, or that a member does not hold', async () => {
    loanMock.findFirst.mockResolvedValueOnce(null);
    await expect(linkTransactionsToLoan(['a'], 'loan-x', 'admin-1', 'ADMIN')).rejects.toThrow(/Loan not found/);
    await expect(linkTransactionsToLoan(['a'], 'loan-1', 'u2', 'MEMBER')).rejects.toThrow(/Loan not found/);
    expect(txMock.updateMany).not.toHaveBeenCalled();
  });
});

describe('a loan prepayment\'s own payment is locked', () => {
  beforeEach(() => {
    txMock.findUnique.mockResolvedValue({ ...EMI_ROW, loanId: 'loan-1' });
    prepaymentMock.findUnique.mockResolvedValue({ id: 'prepay-1' });
  });

  it('can\'t be deleted', async () => {
    await expect(softDeleteTransaction('tx-1', 'u1', 'MEMBER')).rejects.toThrow(PREPAYMENT_PAYMENT_LOCKED);
  });

  it('can\'t be converted to a transfer', async () => {
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferToAccountId: 'acct-2' }))
      .rejects.toThrow(PREPAYMENT_PAYMENT_LOCKED);
  });

  it('can\'t be marked as a SIP', async () => {
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' })).rejects.toThrow(PREPAYMENT_PAYMENT_LOCKED);
  });

  it('can\'t be moved to an insurance policy', async () => {
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(PREPAYMENT_PAYMENT_LOCKED);
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('an ordinary EMI on the same loan can still be deleted', async () => {
    prepaymentMock.findUnique.mockResolvedValue(null);
    await expect(softDeleteTransaction('tx-1', 'u1', 'MEMBER')).resolves.toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// One-sided transfers (to/from an untracked external account)
// ─────────────────────────────────────────────────────────────────────────────

describe('one-sided transfers (untrackedAccount)', () => {
  beforeEach(() => {
    (prisma as any).$queryRaw.mockResolvedValue([]);
    acctMock.findFirst.mockResolvedValue({ id: 'acct-1', userId: 'u1', isActive: true });
    acctMock.findUnique.mockResolvedValue({ openingBalanceDate: null, statementBalanceDate: null });
    acctMock.update.mockResolvedValue({});
    txMock.create.mockImplementation(async ({ data }: any) => ({ id: 'tx-created', ...data }));
    txMock.update.mockImplementation(async ({ where, data }: any) => ({ id: where.id, ...data }));
  });

  it('attachTransferMetadata sets isOneSidedTransfer true only when transferPairId has no live sibling leg', async () => {
    txMock.count.mockResolvedValue(3);
    txMock.findMany
      .mockResolvedValueOnce([
        { ...MOCK_TX, id: 'tx-onesided', type: 'EXPENSE', transferPairId: 'pair-ext', transferExternalAccount: 'Zerodha' },
        { ...MOCK_TX, id: 'tx-paired', type: 'EXPENSE', transferPairId: 'pair-two' },
        { ...MOCK_TX, id: 'tx-plain', type: 'EXPENSE', transferPairId: null },
      ])
      .mockResolvedValueOnce([
        { id: 'tx-onesided', type: 'EXPENSE', transferPairId: 'pair-ext', bankAccount: { bankName: 'HDFC', accountNumberLast4: '1111', accountType: 'SAVINGS' } },
        { id: 'tx-paired', type: 'EXPENSE', transferPairId: 'pair-two', bankAccount: { bankName: 'HDFC', accountNumberLast4: '1111', accountType: 'SAVINGS' } },
        { id: 'tx-paired-2', type: 'INCOME', transferPairId: 'pair-two', bankAccount: { bankName: 'SBI', accountNumberLast4: '2222', accountType: 'SAVINGS' } },
      ]);

    const result = await getTransactions('u1', 'MEMBER', {});
    expect(result.items[0].isOneSidedTransfer).toBe(true);
    expect(result.items[1].isOneSidedTransfer).toBe(false);
    expect(result.items[2].isOneSidedTransfer).toBe(false);
  });

  it('attachTransferMetadata does not mark an incoming one-sided transfer into a credit card as a paired CC bill payment', async () => {
    txMock.count.mockResolvedValue(1);
    txMock.findMany
      .mockResolvedValueOnce([{
        ...MOCK_TX,
        id: 'tx-ext-cc',
        type: 'INCOME',
        transferPairId: 'pair-ext-cc',
        transferExternalAccount: 'Spouse HDFC',
        bankAccount: { bankName: 'HDFC Regalia', accountNumberLast4: '4417', accountType: 'CREDIT_CARD' },
      }])
      .mockResolvedValueOnce([{
        id: 'tx-ext-cc',
        type: 'INCOME',
        transferPairId: 'pair-ext-cc',
        bankAccount: { bankName: 'HDFC Regalia', accountNumberLast4: '4417', accountType: 'CREDIT_CARD' },
      }]);

    const result = await getTransactions('u1', 'MEMBER', {});
    expect(result.items[0]).toMatchObject({
      isOneSidedTransfer: true,
      isCreditCardBillPayment: false,
      creditCardAccount: null,
      transferCounterpartyAccount: null,
    });
  });

  it('updateTransaction does not auto-link an unlinked one-sided transfer to Cash when paymentMode becomes CASH', async () => {
    txMock.findUnique.mockResolvedValueOnce({
      ...MOCK_TX,
      id: 'tx-unlinked-ext',
      bankAccountId: null,
      transferPairId: 'pair-ext',
      transferExternalAccount: 'External',
      paymentMode: 'UPI',
      balanceSupersededByAnchor: false,
      balanceImpactApplied: true,
    });
    txMock.findUniqueOrThrow.mockResolvedValueOnce({ balanceSupersededByAnchor: false, balanceImpactApplied: true });

    await updateTransaction('tx-unlinked-ext', 'u1', 'MEMBER', { paymentMode: 'CASH' });
    expect(acctMock.create).not.toHaveBeenCalled();
    expect(acctMock.update).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-unlinked-ext' },
      data: expect.objectContaining({ bankAccountId: undefined }),
    }));
  });

  it('rejects transferExternalAccount longer than 120 characters in service', async () => {
    await expect(createTransaction('u1', {
      type: 'TRANSFER',
      untrackedAccount: true,
      bankAccountId: 'acct-1',
      transferExternalAccount: 'x'.repeat(121),
      amount: 1000,
      description: 'Too long',
      date: '2026-06-15',
    })).rejects.toThrow(/120 characters or fewer/);
  });

  it('createTransaction creates an outgoing one-sided EXPENSE leg, saves paymentMode, decrements balance, and reapplies statement balances', async () => {
    const res = await createTransaction('u1', {
      type: 'TRANSFER',
      untrackedAccount: true,
      bankAccountId: 'acct-1',
      transferExternalAccount: '  Zerodha Demat  ',
      amount: 25000,
      paymentMode: 'IMPS',
      description: 'Fund trading account',
      date: '2026-06-15',
    });

    expect(txMock.create).toHaveBeenCalledTimes(1);
    const createdData = txMock.create.mock.calls[0][0].data;
    expect(createdData).toMatchObject({
      userId: 'u1',
      bankAccountId: 'acct-1',
      type: 'EXPENSE',
      amount: 25000,
      paymentMode: 'IMPS',
      transferExternalAccount: 'Zerodha Demat',
      balanceImpactApplied: true,
    });
    expect(createdData.transferPairId).toBeTruthy();
    expect(acctMock.update).toHaveBeenCalledWith({
      where: { id: 'acct-1' },
      data: { currentBalance: { increment: -25000 } },
    });
    expect(reapplyStatementBalances).toHaveBeenCalledWith(expect.anything(), [
      { accountId: 'acct-1', date: new Date('2026-06-15') },
    ]);
    expect(res.transferExternalAccount).toBe('Zerodha Demat');
  });

  it('createTransaction creates an incoming one-sided INCOME leg, trims blank external label to null, and increments destination balance', async () => {
    acctMock.findFirst.mockResolvedValue({ id: 'acct-dest', userId: 'u1', isActive: true });

    const res = await createTransaction('u1', {
      type: 'TRANSFER',
      untrackedAccount: true,
      transferToAccountId: 'acct-dest',
      transferExternalAccount: '   ',
      amount: 15000,
      paymentMode: 'NEFT',
      description: 'Received from external account',
      date: '2026-06-20',
    });

    expect(txMock.create).toHaveBeenCalledTimes(1);
    expect(txMock.create.mock.calls[0][0].data).toMatchObject({
      bankAccountId: 'acct-dest',
      type: 'INCOME',
      amount: 15000,
      paymentMode: 'NEFT',
      transferExternalAccount: null,
    });
    expect(acctMock.update).toHaveBeenCalledWith({
      where: { id: 'acct-dest' },
      data: { currentBalance: { increment: 15000 } },
    });
    expect(res.type).toBe('INCOME');
  });

  it('createTransaction rejects missing destination account or pre-anchor date on incoming one-sided transfer', async () => {
    acctMock.findFirst.mockResolvedValueOnce(null);
    await expect(createTransaction('u1', {
      type: 'TRANSFER',
      untrackedAccount: true,
      transferToAccountId: 'acct-missing',
      amount: 5000,
      description: 'Incoming',
      date: '2026-06-20',
    })).rejects.toThrow(/Destination bank account not found/);

    acctMock.findFirst.mockResolvedValueOnce({ id: 'acct-dest', userId: 'u1', isActive: true });
    acctMock.findUnique.mockResolvedValueOnce({ openingBalanceDate: new Date('2026-06-30'), statementBalanceDate: null });
    await expect(createTransaction('u1', {
      type: 'TRANSFER',
      untrackedAccount: true,
      transferToAccountId: 'acct-dest',
      amount: 5000,
      description: 'Pre-anchor incoming',
      date: '2026-06-20',
    })).rejects.toThrow(/opening-balance date/);
  });

  it('prepareTransaction rejects invalid untracked transfer combinations', async () => {
    await expect(prepareTransaction('u1', {
      type: 'TRANSFER', untrackedAccount: true, amount: 100, description: 'Neither', date: '2026-06-15',
    })).rejects.toThrow(/exactly one tracked account/);

    await expect(prepareTransaction('u1', {
      type: 'TRANSFER', untrackedAccount: true, bankAccountId: 'acct-1', transferToAccountId: 'acct-2', amount: 100, description: 'Both', date: '2026-06-15',
    })).rejects.toThrow(/exactly one tracked account/);

    await expect(prepareTransaction('u1', {
      type: 'TRANSFER', transferToAccountId: 'acct-2', transferExternalAccount: 'Ext', amount: 100, description: 'Tracked with ext', date: '2026-06-15',
    })).rejects.toThrow(/untrackedAccount: true/);

    await expect(prepareTransaction('u1', {
      type: 'EXPENSE', untrackedAccount: true, amount: 100, description: 'Non-transfer', date: '2026-06-15',
    })).rejects.toThrow(/only valid for TRANSFER/);

    await expect(prepareTransaction('u1', {
      type: 'INCOME', transferExternalAccount: 'Ext', amount: 100, description: 'Non-transfer ext', date: '2026-06-15',
    })).rejects.toThrow(/only valid for TRANSFER/);
  });

  it('convertTransactionToTransfer converts EXPENSE (even with bankAccountId: null) and INCOME to one-sided transfer without touching balances', async () => {
    txMock.count.mockResolvedValue(0);
    txMock.findUnique.mockResolvedValueOnce({ ...MOCK_TX, id: 'tx-null-acct', bankAccountId: null, type: 'EXPENSE', categoryId: 'cat-1' });
    const out = await convertTransactionToTransfer('tx-null-acct', 'u1', 'MEMBER', {
      untrackedAccount: true,
      transferExternalAccount: '  ICICI External  ',
    });
    expect(out.transferPairId).toBeTruthy();
    expect(out.transferExternalAccount).toBe('ICICI External');
    expect(out.statementBalancesKept).toEqual([]);
    expect(txMock.create).not.toHaveBeenCalled();
    expect(acctMock.update).not.toHaveBeenCalled();
    expect(txMock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'tx-null-acct' },
      data: expect.objectContaining({
        transferExternalAccount: 'ICICI External',
        categoryId: null,
        categoryLearned: false,
        loanId: null,
        insurancePolicyId: null,
        refundForTransactionId: null,
      }),
    }));

    txMock.findUnique.mockResolvedValueOnce({ ...MOCK_TX, id: 'tx-in', type: 'INCOME' });
    const inc = await convertTransactionToTransfer('tx-in', 'u1', 'MEMBER', {
      untrackedAccount: true,
      transferExternalAccount: '   ',
    });
    expect(inc.transferExternalAccount).toBeNull();
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('convertTransactionToTransfer rejects mutually exclusive tracked/adjust flags with untrackedAccount or stray transferExternalAccount', async () => {
    txMock.count.mockResolvedValue(0);
    txMock.findUnique.mockResolvedValue({ ...MOCK_TX, type: 'EXPENSE' });

    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      untrackedAccount: true, transferToAccountId: 'acct-2',
    })).rejects.toThrow(/cannot specify a tracked counterparty/);

    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      untrackedAccount: true, adjustDestinationBalance: true,
    })).rejects.toThrow(/cannot specify a tracked counterparty/);

    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', {
      transferToAccountId: 'acct-2', transferExternalAccount: 'Stray',
    })).rejects.toThrow(/untrackedAccount: true/);
  });

  it('unmarkOneSidedTransfer locks FOR UPDATE, verifies 0 siblings, and clears transferPairId + transferExternalAccount without moving balances', async () => {
    txMock.findUnique.mockResolvedValueOnce({
      ...MOCK_TX,
      id: 'tx-one',
      transferPairId: 'pair-one',
      transferExternalAccount: 'Zerodha',
    });
    txMock.count.mockResolvedValueOnce(0);

    const unmarked = await unmarkOneSidedTransfer('tx-one', 'u1', 'MEMBER');
    expect(rawSqls()[0]).toBe('SELECT id FROM "Transaction" WHERE id = $1 FOR UPDATE');
    expect(txMock.count).toHaveBeenCalledWith({
      where: { transferPairId: 'pair-one', id: { not: 'tx-one' }, deletedAt: null },
    });
    expect(txMock.update).toHaveBeenCalledWith({
      where: { id: 'tx-one' },
      data: { transferPairId: null, transferExternalAccount: null, updatedAt: expect.any(Date) },
    });
    expect(unmarked.transferPairId).toBeNull();
    expect(unmarked.transferExternalAccount).toBeNull();
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('unmarkOneSidedTransfer rejects missing, deleted, forbidden, non-transfer, and paired transfers', async () => {
    txMock.findUnique.mockResolvedValueOnce(null);
    await expect(unmarkOneSidedTransfer('tx-x', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);

    txMock.findUnique.mockResolvedValueOnce({ ...MOCK_TX, deletedAt: new Date(), transferPairId: 'p1' });
    await expect(unmarkOneSidedTransfer('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);

    txMock.findUnique.mockResolvedValueOnce({ ...MOCK_TX, userId: 'u2', transferPairId: 'p1' });
    await expect(unmarkOneSidedTransfer('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/forbidden|access denied/i);

    txMock.findUnique.mockResolvedValueOnce({ ...MOCK_TX, transferPairId: null });
    await expect(unmarkOneSidedTransfer('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/not marked as a transfer/);

    txMock.findUnique.mockResolvedValueOnce({ ...MOCK_TX, transferPairId: 'p-paired' });
    txMock.count.mockResolvedValueOnce(1);
    await expect(unmarkOneSidedTransfer('tx-1', 'admin-1', 'ADMIN')).rejects.toThrow(/Paired transfers cannot be unmarked/);
    expect(txMock.update).not.toHaveBeenCalled();
  });

  it('buildCsv outputs "Transfer · <externalAccount>" in LinkedTo when transferExternalAccount is set', () => {
    const csv = buildCsv([
      {
        date: new Date('2026-06-15T00:00:00.000Z'),
        description: 'To external brokerage',
        remark: null,
        type: 'EXPENSE',
        amount: 50000 as any,
        category: null,
        sip: null,
        insurancePolicy: null,
        refundFor: null,
        bankAccount: { bankName: 'HDFC Bank', accountNumberLast4: '1234' },
        paymentMode: 'IMPS',
        tags: [],
        loan: null,
        subscription: null,
        investment: null,
        fixedDeposit: null,
        recurringDeposit: null,
        goldHolding: null,
        realEstate: null,
        advanceTaxFy: null,
        transferExternalAccount: 'Zerodha',
      } as any,
    ]);
    expect(csv).toContain('Transfer · Zerodha');
  });
});
