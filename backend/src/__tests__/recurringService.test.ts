/**
 * Unit tests for recurringService.ts.
 *
 * Key test focus: generateDueRecurringTransactions race-condition guard
 * (updateMany with nextRunDate pin prevents duplicate generation on concurrent calls)
 * and advanceDate frequency arithmetic (tested indirectly via updateMany args).
 *
 * createRecurringRule and deleteRecurringRule use $transaction — mocked via passthrough.
 * generateDueRecurringTransactions does NOT use $transaction — uses direct prisma calls.
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';
import dayjs from 'dayjs';

// recurringService uses default import of prisma
vi.mock('../config/prisma', () => {
  const mockPrisma = {
    recurringRule: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    transaction: {
      create: vi.fn(),
      update: vi.fn(),
    },
    bankAccount: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
    subscription: {
      update: vi.fn(),
    },
    investment: { findFirst: vi.fn() },
    fixedDeposit: { findFirst: vi.fn() },
    recurringDeposit: { findFirst: vi.fn() },
    goldHolding: { findFirst: vi.fn() },
    realEstate: { findFirst: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([]),
    $transaction: vi.fn(),
  };
  return { default: mockPrisma, prisma: mockPrisma };
});

vi.mock('../services/accountService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/accountService')>()),
  lockAccountsForBalanceWrite: vi.fn().mockResolvedValue(undefined),
  // Statement figures are tested in accountService.test; here only that generation calls it.
  reapplyStatementBalances: vi.fn().mockResolvedValue([]),
}));

vi.mock('../services/categoryRuleService', () => ({
  resolveCategoryForTransaction: vi.fn(),
}));

vi.mock('../services/categoryService', () => ({
  assertCategoryMatchesTransactionType: vi.fn(),
}));

import prisma from '../config/prisma';
import { lockAccountsForBalanceWrite, reapplyStatementBalances } from '../services/accountService';
import { resolveCategoryForTransaction } from '../services/categoryRuleService';
import { assertCategoryMatchesTransactionType } from '../services/categoryService';
import { AppError } from '../utils/AppError';
import {
  createRecurringRule,
  listRecurringRules,
  updateRecurringRule,
  deleteRecurringRule,
  generateDueRecurringTransactions,
  generateDueRecurringTransactionsForAllUsers,
} from '../services/recurringService';

const ruleMock = (prisma as any).recurringRule;
const txMock = (prisma as any).transaction;
const acctMock = (prisma as any).bankAccount;

// Pin system time for deterministic date assertions
beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2024-01-01'));
});

afterAll(() => {
  vi.useRealTimers();
});

// $transaction passthrough: inner fn receives the same prisma mock as `tx`
beforeEach(() => {
  vi.clearAllMocks();
  (prisma as any).$transaction.mockImplementation(async (fn: any) => fn(prisma));
  // No opening-balance anchor by default — matches every rule's account pre-feature.
  (prisma as any).bankAccount.findUnique.mockResolvedValue({ openingBalanceDate: null });
});

const MOCK_RULE = {
  id: 'rule-1',
  userId: 'u1',
  frequency: 'MONTHLY' as const,
  nextRunDate: new Date('2024-03-01'),
  isActive: true,
  subscriptionId: null,
  // The specification lives on the rule itself — it is not a Transaction, so it never
  // appears in the ledger or in any aggregate built on it.
  amount: 5000,
  type: 'EXPENSE',
  description: 'Rent',
  bankAccountId: 'acct-1',
  categoryId: 'cat-1',
  paymentMode: 'BANK_TRANSFER',
  tags: [],
  gstAmount: null,
};

// ─────────────────────────────────────────────────────────────────────────────
// listRecurringRules
// ─────────────────────────────────────────────────────────────────────────────

describe('listRecurringRules', () => {
  it('queries by userId with include and orderBy nextRunDate', async () => {
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]);
    const result = await listRecurringRules('u1', 'MEMBER');
    expect(ruleMock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1' },
        orderBy: { nextRunDate: 'asc' },
      }),
    );
    expect(result).toHaveLength(1);
  });

  it('lists every active family member\'s rules for an admin with no member chosen', async () => {
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]);
    await listRecurringRules(undefined, 'ADMIN');
    expect(ruleMock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { user: { isActive: true, deletedAt: null } } }),
    );
  });

  it('refuses a non-admin with no member instead of listing everyone', async () => {
    ruleMock.findMany.mockClear();
    await expect(listRecurringRules(undefined, 'MEMBER')).rejects.toBeInstanceOf(AppError);
    expect(ruleMock.findMany).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// createRecurringRule
// ─────────────────────────────────────────────────────────────────────────────

describe('createRecurringRule', () => {
  const assertMock = assertCategoryMatchesTransactionType as ReturnType<typeof vi.fn>;
  const BASE = { amount: 5000, type: 'EXPENSE', description: 'Rent', frequency: 'MONTHLY' as const };

  // A rule's type and category can't be edited later (routes/recurring.ts updateRuleSchema),
  // so checking at creation covers every transaction catch-up will ever generate from it.
  it('validates a chosen category against the rule\'s type before creating it', async () => {
    assertMock.mockResolvedValue(undefined);
    ruleMock.create.mockResolvedValue({ id: 'rule-new' });
    await createRecurringRule('u1', { ...BASE, categoryId: 'cat-rent' });
    expect(assertMock).toHaveBeenCalledWith('cat-rent', 'EXPENSE');
    expect(ruleMock.create).toHaveBeenCalled();
  });

  it('creates nothing when the category is rejected', async () => {
    assertMock.mockRejectedValue(AppError.badRequest('mismatch'));
    await expect(createRecurringRule('u1', { ...BASE, type: 'INCOME', categoryId: 'cat-rent' }))
      .rejects.toMatchObject({ statusCode: 400 });
    expect(ruleMock.create).not.toHaveBeenCalled();
  });

  it('does not look anything up for a rule without a category', async () => {
    ruleMock.create.mockResolvedValue({ id: 'rule-new' });
    await createRecurringRule('u1', BASE);
    expect(assertMock).not.toHaveBeenCalled();
  });

  it('creates the rule as a single row, with no ledger-visible template', async () => {
    // The spec used to be written as a Transaction as well, putting a charge that never
    // happened into the ledger and every aggregate built on it.
    const rule = { id: 'rule-new', userId: 'u1' };
    ruleMock.create.mockResolvedValue(rule);

    const result = await createRecurringRule('u1', {
      amount: 5000,
      type: 'EXPENSE',
      description: 'Rent',
      frequency: 'MONTHLY',
      nextRunDate: '2024-04-01',
    });

    expect(txMock.create).not.toHaveBeenCalled();
    expect(ruleMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: 'u1', frequency: 'MONTHLY', amount: 5000,
        type: 'EXPENSE', description: 'Rent',
      }),
    }));
    expect(result).toBe(rule);
  });

  it('defaults nextRunDate to today when not provided', async () => {
    txMock.create.mockResolvedValue({ id: 'tmpl-new', userId: 'u1' });
    ruleMock.create.mockResolvedValue({ id: 'rule-new' });

    await createRecurringRule('u1', {
      amount: 1000,
      type: 'EXPENSE',
      description: 'Sub',
      frequency: 'MONTHLY',
    });

    // System time is pinned to 2024-01-01 via beforeAll → exact match. The date lives on
    // the rule now; there is no template transaction to carry it.
    const createCall = ruleMock.create.mock.calls[0][0];
    expect(createCall.data.nextRunDate).toEqual(new Date('2024-01-01'));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// updateRecurringRule
// ─────────────────────────────────────────────────────────────────────────────

describe('updateRecurringRule', () => {
  it('throws NotFound when rule does not exist', async () => {
    ruleMock.findFirst.mockResolvedValue(null);
    await expect(updateRecurringRule('rule-x', 'u1', { isActive: false })).rejects.toThrow(/not found/i);
  });

  it('updates only provided fields', async () => {
    ruleMock.findFirst.mockResolvedValue(MOCK_RULE);
    ruleMock.update.mockResolvedValue({ ...MOCK_RULE, isActive: false });

    await updateRecurringRule('rule-1', 'u1', { isActive: false });
    expect(ruleMock.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'rule-1' },
        data: { isActive: false },
      }),
    );
  });

  it('converts nextRunDate string to Date', async () => {
    ruleMock.findFirst.mockResolvedValue(MOCK_RULE);
    ruleMock.update.mockResolvedValue(MOCK_RULE);

    await updateRecurringRule('rule-1', 'u1', { nextRunDate: '2024-05-01' });
    const updateCall = ruleMock.update.mock.calls[0][0];
    expect(updateCall.data.nextRunDate).toBeInstanceOf(Date);
  });

  it('includes frequency in update data when explicitly provided (covers frequency !== undefined branch)', async () => {
    ruleMock.findFirst.mockResolvedValue(MOCK_RULE);
    ruleMock.update.mockResolvedValue(MOCK_RULE);

    await updateRecurringRule('rule-1', 'u1', { frequency: 'WEEKLY' });
    const updateCall = ruleMock.update.mock.calls[0][0];
    expect(updateCall.data.frequency).toBe('WEEKLY');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// deleteRecurringRule
// ─────────────────────────────────────────────────────────────────────────────

describe('deleteRecurringRule', () => {
  it('throws NotFound when rule does not exist', async () => {
    ruleMock.findFirst.mockResolvedValue(null);
    await expect(deleteRecurringRule('rule-x', 'u1')).rejects.toThrow(/not found/i);
  });

  it('deletes the rule outright — there is no template to clean up', async () => {
    ruleMock.findFirst.mockResolvedValue(MOCK_RULE);
    ruleMock.delete.mockResolvedValue(MOCK_RULE);

    await deleteRecurringRule('rule-1', 'u1');

    expect(ruleMock.delete).toHaveBeenCalledWith({ where: { id: 'rule-1' } });
    // No second write, and so no transaction needed to keep two rows consistent.
    expect(txMock.update).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// generateDueRecurringTransactions
// ─────────────────────────────────────────────────────────────────────────────

describe('generateDueRecurringTransactions', () => {
  it('returns generated: 0 when no due rules exist', async () => {
    ruleMock.findMany.mockResolvedValue([]);
    const result = await generateDueRecurringTransactions('u1');
    expect(result).toEqual({ generated: 0 });
    expect(txMock.create).not.toHaveBeenCalled();
  });

  it('skips rule whose template has deletedAt set', async () => {
    const deletedTemplate = { ...MOCK_RULE.templateTransaction, deletedAt: new Date() };
    ruleMock.findMany.mockResolvedValue([{ ...MOCK_RULE, templateTransaction: deletedTemplate }]);
    const result = await generateDueRecurringTransactions('u1');
    expect(result).toEqual({ generated: 0 });
    expect(ruleMock.updateMany).not.toHaveBeenCalled();
  });

  it('race guard: skips when updateMany returns count=0 (another request ran first)', async () => {
    // System time MUST be at/after nextRunDate or the catch-up `while` loop never
    // runs and this test passes vacuously without ever reaching the race guard.
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]);
    ruleMock.updateMany.mockResolvedValue({ count: 0 }); // another request already advanced
    const result = await generateDueRecurringTransactions('u1');
    expect(result).toEqual({ generated: 0 });
    expect(ruleMock.updateMany).toHaveBeenCalledTimes(1); // guard was actually exercised
    expect(txMock.create).not.toHaveBeenCalled();
  });

  it('INCOME spec credits the linked account (positive balance delta)', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const incomeRule = {
      ...MOCK_RULE,
      type: 'INCOME', amount: 5000,
    };
    ruleMock.findMany.mockResolvedValue([incomeRule]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    (prisma as any).bankAccount.update.mockResolvedValue({});

    await generateDueRecurringTransactions('u1');
    expect((prisma as any).bankAccount.update).toHaveBeenCalledWith({
      where: { id: 'acct-1' },
      data: { currentBalance: { increment: 5000 } },
    });
  });

  it('EXPENSE spec debits the linked account (negative balance delta)', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]); // type: 'EXPENSE'
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    (prisma as any).bankAccount.update.mockResolvedValue({});

    await generateDueRecurringTransactions('u1');
    expect((prisma as any).bankAccount.update).toHaveBeenCalledWith({
      where: { id: 'acct-1' },
      data: { currentBalance: { increment: -5000 } },
    });
  });

  it('happy path: updateMany returns count=1 → creates transaction, returns generated: 1', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});

    const result = await generateDueRecurringTransactions('u1');
    expect(result).toEqual({ generated: 1 });
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'u1',
          amount: 5000,
          type: 'EXPENSE',
          isRecurring: false, // generated copy is NOT a template
        }),
      }),
    );
  });

  it('processes multiple due rules independently', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const rule2 = { ...MOCK_RULE, id: 'rule-2' };
    ruleMock.findMany.mockResolvedValue([MOCK_RULE, rule2]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});

    const result = await generateDueRecurringTransactions('u1');
    expect(result).toEqual({ generated: 2 });
    expect(ruleMock.updateMany).toHaveBeenCalledTimes(2);
    expect(txMock.create).toHaveBeenCalledTimes(2);
  });

  it('CASH paymentMode with no linked account: resolves to the cash account and debits it', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const cashRule = { ...MOCK_RULE, bankAccountId: null, paymentMode: 'CASH' };
    ruleMock.findMany.mockResolvedValue([cashRule]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    (prisma as any).bankAccount.findFirst.mockResolvedValue({ id: 'cash-1', userId: 'u1', isCashAccount: true });
    (prisma as any).bankAccount.update.mockResolvedValue({});

    const result = await generateDueRecurringTransactions('u1');

    expect(result).toEqual({ generated: 1 });
    expect((prisma as any).bankAccount.findFirst).toHaveBeenCalledWith({ where: { userId: 'u1', isCashAccount: true } });
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: 'cash-1' }) }),
    );
    expect((prisma as any).bankAccount.update).toHaveBeenCalledWith({
      where: { id: 'cash-1' },
      data: { currentBalance: { increment: -5000 } },
    });
  });

  it('CASH paymentMode, cash account not yet provisioned: self-heals by creating it, then proceeds', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const cashRule = { ...MOCK_RULE, bankAccountId: null, paymentMode: 'CASH' };
    ruleMock.findMany.mockResolvedValue([cashRule]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    (prisma as any).bankAccount.findFirst.mockResolvedValue(null);
    (prisma as any).bankAccount.create.mockResolvedValue({ id: 'cash-new', userId: 'u1', isCashAccount: true });
    (prisma as any).bankAccount.update.mockResolvedValue({});

    const result = await generateDueRecurringTransactions('u1');

    expect(result).toEqual({ generated: 1 });
    expect((prisma as any).bankAccount.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: 'u1', isCashAccount: true }) }),
    );
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: 'cash-new' }) }),
    );
  });

  it('CASH paymentMode, cash-account resolution fails (e.g. a provisioning race): logs and stops generating for this rule, without throwing', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const cashRule = { ...MOCK_RULE, bankAccountId: null, paymentMode: 'CASH' };
    ruleMock.findMany.mockResolvedValue([cashRule]);
    (prisma as any).bankAccount.findFirst.mockResolvedValue(null);
    (prisma as any).bankAccount.create.mockRejectedValue(new Error('conflict'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const result = await generateDueRecurringTransactions('u1');

    expect(result).toEqual({ generated: 0 });
    expect(txMock.create).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('failed to resolve a cash account'),
      expect.objectContaining({ ruleId: 'rule-1', userId: 'u1' }),
    );
    consoleError.mockRestore();
  });

  it('logs a non-Error thrown value from cash-account resolution as-is', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const cashRule = { ...MOCK_RULE, bankAccountId: null, paymentMode: 'CASH' };
    ruleMock.findMany.mockResolvedValue([cashRule]);
    (prisma as any).bankAccount.findFirst.mockResolvedValue(null);
    (prisma as any).bankAccount.create.mockRejectedValue('raw failure string');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    await generateDueRecurringTransactions('u1');

    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('failed to resolve a cash account'),
      expect.objectContaining({ error: 'raw failure string' }),
    );
    consoleError.mockRestore();
  });

  it('does not look up a cash account when bankAccountId is already set, even with paymentMode CASH', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const rule = { ...MOCK_RULE, bankAccountId: 'acct-1', paymentMode: 'CASH' };
    ruleMock.findMany.mockResolvedValue([rule]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    (prisma as any).bankAccount.update.mockResolvedValue({});

    await generateDueRecurringTransactions('u1');

    expect((prisma as any).bankAccount.findFirst).not.toHaveBeenCalled();
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: 'acct-1' }) }),
    );
  });

  // ─── advanceDate frequency tests (tested indirectly via updateMany nextRunDate arg) ───

  it('MONTHLY: advances nextRunDate by 1 month', async () => {
    const base = new Date('2024-03-01');
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([{ ...MOCK_RULE, frequency: 'MONTHLY', nextRunDate: base }]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});

    await generateDueRecurringTransactions('u1');
    const updateCall = ruleMock.updateMany.mock.calls[0][0];
    const advanced: Date = updateCall.data.nextRunDate;
    expect(dayjs(advanced).format('YYYY-MM-DD')).toBe('2024-04-01');
  });

  it('DAILY: advances nextRunDate by 1 day', async () => {
    const base = new Date('2024-03-15');
    vi.setSystemTime(new Date('2024-03-15T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([{ ...MOCK_RULE, frequency: 'DAILY', nextRunDate: base }]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});

    await generateDueRecurringTransactions('u1');
    const updateCall = ruleMock.updateMany.mock.calls[0][0];
    const advanced: Date = updateCall.data.nextRunDate;
    expect(dayjs(advanced).format('YYYY-MM-DD')).toBe('2024-03-16');
  });

  it('WEEKLY: advances nextRunDate by 7 days', async () => {
    const base = new Date('2024-03-01');
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([{ ...MOCK_RULE, frequency: 'WEEKLY', nextRunDate: base }]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});

    await generateDueRecurringTransactions('u1');
    const updateCall = ruleMock.updateMany.mock.calls[0][0];
    const advanced: Date = updateCall.data.nextRunDate;
    expect(dayjs(advanced).format('YYYY-MM-DD')).toBe('2024-03-08');
  });

  it('QUARTERLY: advances nextRunDate by 3 months', async () => {
    const base = new Date('2024-01-01');
    vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([{ ...MOCK_RULE, frequency: 'QUARTERLY', nextRunDate: base }]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});

    await generateDueRecurringTransactions('u1');
    const updateCall = ruleMock.updateMany.mock.calls[0][0];
    const advanced: Date = updateCall.data.nextRunDate;
    expect(dayjs(advanced).format('YYYY-MM-DD')).toBe('2024-04-01');
  });

  it('YEARLY: advances nextRunDate by 1 year', async () => {
    const base = new Date('2024-03-01');
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([{ ...MOCK_RULE, frequency: 'YEARLY', nextRunDate: base }]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});

    await generateDueRecurringTransactions('u1');
    const updateCall = ruleMock.updateMany.mock.calls[0][0];
    const advanced: Date = updateCall.data.nextRunDate;
    expect(dayjs(advanced).format('YYYY-MM-DD')).toBe('2025-03-01');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// generateDueRecurringTransactionsForAllUsers
//
// Cron entry point — invoked from src/index.ts, not from any route. Fans out
// over every active, non-deleted user and sums their per-user generation counts.
// ─────────────────────────────────────────────────────────────────────────────

describe('generateDueRecurringTransactionsForAllUsers', () => {
  const userMock = () => (prisma as any).user;

  it('queries only active, non-soft-deleted users and selects just the id', async () => {
    userMock().findMany.mockResolvedValue([]);
    await generateDueRecurringTransactionsForAllUsers();
    expect(userMock().findMany).toHaveBeenCalledWith({
      where: { isActive: true, deletedAt: null },
      select: { id: true },
    });
  });

  it('returns zeros when there are no active users', async () => {
    userMock().findMany.mockResolvedValue([]);
    const result = await generateDueRecurringTransactionsForAllUsers();
    expect(result).toEqual({ generated: 0, usersProcessed: 0, byUser: [] });
    expect(ruleMock.findMany).not.toHaveBeenCalled();
  });

  it('counts users processed even when none of them have due rules', async () => {
    userMock().findMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
    ruleMock.findMany.mockResolvedValue([]);
    const result = await generateDueRecurringTransactionsForAllUsers();
    expect(result).toEqual({ generated: 0, usersProcessed: 2, byUser: [] });
    expect(ruleMock.findMany).toHaveBeenCalledTimes(2);
  });

  it('scopes the due-rule lookup to each user in turn', async () => {
    userMock().findMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
    ruleMock.findMany.mockResolvedValue([]);
    await generateDueRecurringTransactionsForAllUsers();
    expect(ruleMock.findMany.mock.calls[0][0].where.userId).toBe('u1');
    expect(ruleMock.findMany.mock.calls[1][0].where.userId).toBe('u2');
  });

  it('sums generated counts across users', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    userMock().findMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
    // u1 has one due rule, u2 has none
    ruleMock.findMany
      .mockResolvedValueOnce([MOCK_RULE])
      .mockResolvedValueOnce([]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    (prisma as any).bankAccount.update.mockResolvedValue({});

    const result = await generateDueRecurringTransactionsForAllUsers();
    // Only users with something generated, for the scheduler's one Activity entry each.
    expect(result).toEqual({ generated: 1, usersProcessed: 2, byUser: [{ userId: 'u1', generated: 1 }] });
  });
});


// ─── Subscription-owned rules ────────────────────────────────────────────────

/**
 * A subscription is billed at the price in effect on each DUE DATE. Reading one fixed
 * amount meant a price rise recorded today would retroactively reprice every backfilled
 * month, so a container that had been down across a rise would post a ledger of charges
 * that never happened.
 */
describe('generation for a subscription-owned rule', () => {
  const SUBSCRIPTION_RULE = {
    ...MOCK_RULE,
    id: 'rule-sub',
    subscriptionId: 'sub-1',
    nextRunDate: new Date('2024-01-01'),
    amount: 649,
    description: 'Netflix',
    subscription: {
      id: 'sub-1',
      status: 'ACTIVE',
      prices: [
        { amount: 499, effectiveFrom: new Date('2023-01-01') },
        { amount: 649, effectiveFrom: new Date('2024-03-01') },
      ],
    },
  };

  beforeEach(() => {
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({ id: 'gen-1' });
    (prisma as any).bankAccount.update.mockResolvedValue({});
    (prisma as any).subscription.update.mockResolvedValue({});
  });

  it('bills each backfilled month at the price in effect THEN, not today', async () => {
    // Catching up Jan..May 2024 across a 1 Mar rise from 499 to 649.
    ruleMock.findMany.mockResolvedValue([SUBSCRIPTION_RULE]);

    await generateDueRecurringTransactions('u1');

    const amounts = txMock.create.mock.calls.map((c: any) => Number(c[0].data.amount));
    // Jan, Feb at 499; Mar onward at 649. The old code produced 649 for all of them.
    expect(amounts.slice(0, 2)).toEqual([499, 499]);
    expect(amounts[2]).toBe(649);
    expect(new Set(amounts)).toEqual(new Set([499, 649]));
  });

  it('attributes every generated charge to its subscription', async () => {
    ruleMock.findMany.mockResolvedValue([SUBSCRIPTION_RULE]);

    await generateDueRecurringTransactions('u1');

    for (const call of txMock.create.mock.calls) {
      expect(call[0].data.subscriptionId).toBe('sub-1');
    }
  });

  it('adjusts the account balance by the resolved price, not the stored amount', async () => {
    ruleMock.findMany.mockResolvedValue([SUBSCRIPTION_RULE]);

    await generateDueRecurringTransactions('u1');

    const firstDelta = (prisma as any).bankAccount.update.mock.calls[0][0].data.currentBalance.increment;
    // EXPENSE at the Jan price of 499 -> -499, not -649.
    expect(firstDelta).toBe(-499);
  });

  it('does not bill a cancelled subscription even if its rule reaches the generator', async () => {
    // Pre-mortem #3 named exactly this failure: a cancelled subscription that keeps
    // billing. cancelSubscription sets isActive:false, and there are TWO independent
    // barriers — the due-rule query, and the atomic updateMany guard inside the
    // transaction. This forces the rule past the first barrier to prove the second one
    // is real, which a test that only checks the query filter would not.
    ruleMock.findMany.mockResolvedValue([{ ...SUBSCRIPTION_RULE, isActive: false }]);
    ruleMock.updateMany.mockResolvedValue({ count: 0 }); // guard rejects an inactive rule

    const result = await generateDueRecurringTransactions('u1');

    expect(result.generated).toBe(0);
    expect(txMock.create).not.toHaveBeenCalled();
    // The guard pins isActive, so a deactivated rule can never win the race.
    expect(ruleMock.updateMany.mock.calls[0][0].where.isActive).toBe(true);
  });

  it('stops rather than inventing an amount when no price covers the date', async () => {
    // Bad data: the rule is due before any recorded price exists.
    ruleMock.findMany.mockResolvedValue([{
      ...SUBSCRIPTION_RULE,
      nextRunDate: new Date('2022-01-01'),
      subscription: {
        ...SUBSCRIPTION_RULE.subscription,
        prices: [{ amount: 499, effectiveFrom: new Date('2023-01-01') }],
      },
    }]);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await generateDueRecurringTransactions('u1');

    expect(result.generated).toBe(0);
    expect(txMock.create).not.toHaveBeenCalled();
    // Silence here is the real danger: a subscription that stops billing looks exactly
    // like one that is not due, so the stop has to be announced.
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('no price covering its due date'),
      expect.objectContaining({ subscriptionId: 'sub-1' }),
    );
    errorSpy.mockRestore();
  });

  it('converts a trial to ACTIVE on the first real charge', async () => {
    ruleMock.findMany.mockResolvedValue([{
      ...SUBSCRIPTION_RULE,
      nextRunDate: new Date('2024-03-01'),
      subscription: { ...SUBSCRIPTION_RULE.subscription, status: 'TRIALING' },
    }]);

    await generateDueRecurringTransactions('u1');

    expect((prisma as any).subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'sub-1' }, data: { status: 'ACTIVE' } }),
    );
  });

  it('leaves a plain recurring rule on its own amount', async () => {
    // The regression guard for every non-subscription rule in the system.
    ruleMock.findMany.mockResolvedValue([{ ...MOCK_RULE, subscriptionId: null, subscription: null }]);

    await generateDueRecurringTransactions('u1');

    const amounts = txMock.create.mock.calls.map((c: any) => Number(c[0].data.amount));
    expect(new Set(amounts)).toEqual(new Set([5000]));
    expect(txMock.create.mock.calls[0][0].data.subscriptionId).toBeNull();
  });
});

/**
 * The rule a subscription owns must only change through subscriptionService. Editing it
 * directly would move money without touching the price history, so the recorded price
 * and the amount actually charged would silently diverge.
 */
describe('subscription-owned rules are not directly editable', () => {
  it('refuses to update a rule owned by a subscription', async () => {
    ruleMock.findFirst.mockResolvedValue({ ...MOCK_RULE, subscriptionId: 'sub-1' });

    await expect(updateRecurringRule('rule-1', 'u1', { isActive: false }))
      .rejects.toThrow(/belongs to a subscription/i);

    expect(ruleMock.update).not.toHaveBeenCalled();
  });

  it('refuses to delete a rule owned by a subscription', async () => {
    ruleMock.findFirst.mockResolvedValue({ ...MOCK_RULE, subscriptionId: 'sub-1' });

    await expect(deleteRecurringRule('rule-1', 'u1'))
      .rejects.toThrow(/belongs to a subscription/i);

    expect(ruleMock.delete).not.toHaveBeenCalled();
  });

  it('still allows editing an ordinary rule', async () => {
    ruleMock.findFirst.mockResolvedValue({ ...MOCK_RULE, subscriptionId: null });
    ruleMock.update.mockResolvedValue(MOCK_RULE);

    await updateRecurringRule('rule-1', 'u1', { isActive: false });

    expect(ruleMock.update).toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// generateDueRecurringTransactions — opening-balance anchor (log-and-break, S5)
// ─────────────────────────────────────────────────────────────────────────────

describe('generateDueRecurringTransactions — opening-balance anchor', () => {
  it('stops catch-up (log-and-break) when the due date is on/before the account\'s anchor', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]); // nextRunDate: 2024-03-01
    acctMock.findUnique.mockResolvedValue({ openingBalanceDate: new Date('2024-06-01') });

    const result = await generateDueRecurringTransactions('u1');

    expect(result).toEqual({ generated: 0 });
    expect(ruleMock.updateMany).not.toHaveBeenCalled();
    expect(txMock.create).not.toHaveBeenCalled();
  });

  it('generates a charge dated before a statement-figure account\'s opening date, under the lock, and re-derives', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]); // nextRunDate: 2024-03-01
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    acctMock.findUnique.mockResolvedValue({
      openingBalanceDate: new Date('2024-06-01'), statementBalanceDate: new Date('2024-06-30'),
    });

    const result = await generateDueRecurringTransactions('u1');

    expect(result).toEqual({ generated: 1 });
    const lock = lockAccountsForBalanceWrite as unknown as ReturnType<typeof vi.fn>;
    const reapply = reapplyStatementBalances as unknown as ReturnType<typeof vi.fn>;
    expect(lock).toHaveBeenCalledWith(prisma, [MOCK_RULE.bankAccountId]);
    expect(reapply).toHaveBeenCalledWith(prisma, [{ accountId: MOCK_RULE.bankAccountId, date: MOCK_RULE.nextRunDate }]);
    expect(lock.mock.invocationCallOrder[0]).toBeLessThan(txMock.create.mock.invocationCallOrder[0]);
    expect(reapply.mock.invocationCallOrder[0]).toBeGreaterThan(txMock.create.mock.invocationCallOrder[0]);
  });

  it('generates normally when the account has no anchor', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    acctMock.findUnique.mockResolvedValue({ openingBalanceDate: null });

    const result = await generateDueRecurringTransactions('u1');
    expect(result).toEqual({ generated: 1 });
  });

  it('generates normally when the due date is strictly after the anchor', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]); // nextRunDate: 2024-03-01
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    acctMock.findUnique.mockResolvedValue({ openingBalanceDate: new Date('2024-01-01') });

    const result = await generateDueRecurringTransactions('u1');
    expect(result).toEqual({ generated: 1 });
  });

  it('generates an unlinked non-CASH rule without any account lookup or balance write', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const unlinkedRule = { ...MOCK_RULE, bankAccountId: null, paymentMode: 'UPI' };
    ruleMock.findMany.mockResolvedValue([unlinkedRule]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});

    const result = await generateDueRecurringTransactions('u1');
    expect(result).toEqual({ generated: 1 });
    expect(txMock.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ bankAccountId: null, amount: 5000 }) }),
    );
    // No cash-account resolution (not CASH), no anchor read and no balance move (no account).
    expect(acctMock.findFirst).not.toHaveBeenCalled();
    expect(acctMock.findUnique).not.toHaveBeenCalled();
    expect(acctMock.update).not.toHaveBeenCalled();
  });

  it('does not check an anchor at all for a CASH rule that never resolves a bank account', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const cashRule = { ...MOCK_RULE, bankAccountId: null, paymentMode: 'CASH' };
    ruleMock.findMany.mockResolvedValue([cashRule]);
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    // ensureCashAccount fails to resolve (existing break path) — no bank account id at
    // all, so the anchor check must never even attempt a query.
    (prisma as any).bankAccount.findFirst.mockRejectedValue(new Error('cash provisioning failed'));

    const result = await generateDueRecurringTransactions('u1');
    expect(result).toEqual({ generated: 0 });
    expect(acctMock.findUnique).not.toHaveBeenCalled();
  });
});

describe('generateDueRecurringTransactions — rule-based auto-categorization', () => {
  const resolveMock = resolveCategoryForTransaction as ReturnType<typeof vi.fn>;
  const UNCATEGORIZED = { ...MOCK_RULE, categoryId: null, description: 'UPI/SWIGGY' };

  beforeEach(() => {
    ruleMock.updateMany.mockResolvedValue({ count: 1 });
    txMock.create.mockResolvedValue({});
    acctMock.update.mockResolvedValue({});
  });

  it('assigns the owner\'s rule-matched category to a template with no category, resolving once per catch-up', async () => {
    // Three occurrences due (Mar, Apr, May) — the lookup must not repeat per occurrence.
    vi.setSystemTime(new Date('2024-05-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([UNCATEGORIZED]);
    resolveMock.mockResolvedValue('cat-food');

    const result = await generateDueRecurringTransactions('u1');

    expect(result).toEqual({ generated: 3 });
    expect(resolveMock).toHaveBeenCalledTimes(1);
    expect(resolveMock).toHaveBeenCalledWith('u1', { type: 'EXPENSE', description: 'UPI/SWIGGY' });
    for (const [call] of txMock.create.mock.calls) {
      expect(call.data.categoryId).toBe('cat-food');
    }
  });

  it('keeps the template\'s own category and never consults rules', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([MOCK_RULE]);

    await generateDueRecurringTransactions('u1');

    expect(resolveMock).not.toHaveBeenCalled();
    expect(txMock.create.mock.calls[0][0].data.categoryId).toBe('cat-1');
  });

  it('does not consult rules when nothing is due', async () => {
    vi.setSystemTime(new Date('2024-01-01'));
    ruleMock.findMany.mockResolvedValue([UNCATEGORIZED]);

    await generateDueRecurringTransactions('u1');

    expect(resolveMock).not.toHaveBeenCalled();
  });

  it('generates uncategorized (null, not undefined) when no rule matches', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    ruleMock.findMany.mockResolvedValue([UNCATEGORIZED]);
    resolveMock.mockResolvedValue(undefined);

    await generateDueRecurringTransactions('u1');

    expect(txMock.create.mock.calls[0][0].data.categoryId).toBeNull();
  });

  it('logs a non-Error rejection value as-is', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    ruleMock.findMany.mockResolvedValue([UNCATEGORIZED]);
    resolveMock.mockRejectedValue('boom');

    await generateDueRecurringTransactions('u1');

    expect(errorSpy).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ error: 'boom' }));
    errorSpy.mockRestore();
  });

  it('a failed lookup logs and generates uncategorized rather than aborting the run', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    ruleMock.findMany.mockResolvedValue([UNCATEGORIZED]);
    resolveMock.mockRejectedValue(new Error('db down'));

    const result = await generateDueRecurringTransactions('u1');

    expect(result).toEqual({ generated: 1 });
    expect(txMock.create.mock.calls[0][0].data.categoryId).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('[recurring]'),
      expect.objectContaining({ ruleId: MOCK_RULE.id, userId: 'u1', error: 'db down' }),
    );
    errorSpy.mockRestore();
  });
});

describe('holding-linked recurring rules (F3)', () => {
  it('createRecurringRule links EXPENSE rules inside $transaction, locks RealEstate FOR KEY SHARE, and clears category', async () => {
    const { renderRawSql } = await import('./helpers/rawSql');
    (prisma as any).realEstate.findFirst.mockResolvedValueOnce({ id: 're-1' });
    ruleMock.create.mockResolvedValueOnce({ id: 'rule-re', realEstateId: 're-1', categoryId: null });

    await createRecurringRule('u1', {
      amount: 20000,
      type: 'EXPENSE',
      description: 'Flat maintenance',
      frequency: 'MONTHLY',
      categoryId: 'cat-1',
      assetLink: { kind: 'REAL_ESTATE', id: 're-1' },
    });

    expect((prisma as any).$transaction).toHaveBeenCalled();
    expect(renderRawSql((prisma as any).$queryRaw.mock.calls[0]).sql)
      .toBe('SELECT id FROM "RealEstate" WHERE id = $1 FOR KEY SHARE');
    expect(assertCategoryMatchesTransactionType).not.toHaveBeenCalled();
    expect(ruleMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ realEstateId: 're-1', categoryId: null }),
    }));
  });

  it('createRecurringRule refuses non-EXPENSE holding links and unowned holdings', async () => {
    await expect(createRecurringRule('u1', {
      amount: 5000, type: 'INCOME', description: 'Bad', frequency: 'MONTHLY',
      assetLink: { kind: 'INVESTMENT', id: 'inv-1' },
    })).rejects.toThrow(/Only outgoing expense rules/);

    (prisma as any).fixedDeposit.findFirst.mockResolvedValueOnce(null);
    await expect(createRecurringRule('u1', {
      amount: 5000, type: 'EXPENSE', description: 'FD', frequency: 'MONTHLY',
      assetLink: { kind: 'FIXED_DEPOSIT', id: 'fd-x' },
    })).rejects.toThrow(/Fixed deposit not found/);
  });

  it('catch-up links generated transactions, skips category rules, and locks RealEstate before BankAccount', async () => {
    vi.setSystemTime(new Date('2024-03-01T12:00:00Z'));
    const order: string[] = [];
    (prisma as any).$queryRaw.mockImplementationOnce(async () => { order.push('realEstate-lock'); return []; });
    (lockAccountsForBalanceWrite as any).mockImplementationOnce(async () => { order.push('account-lock'); });
    ruleMock.updateMany.mockImplementationOnce(async () => { order.push('rule-update'); return { count: 1 }; });
    (prisma as any).realEstate.findFirst.mockResolvedValueOnce({ id: 're-1' });
    ruleMock.findMany.mockResolvedValue([{
      ...MOCK_RULE,
      categoryId: null,
      realEstateId: 're-1',
      nextRunDate: new Date('2024-03-01T00:00:00Z'),
    }]);

    const res = await generateDueRecurringTransactions('u1');
    expect(res).toEqual({ generated: 1 });
    expect(order).toEqual(['realEstate-lock', 'account-lock', 'rule-update']);
    expect(resolveCategoryForTransaction).not.toHaveBeenCalled();
    expect(txMock.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ realEstateId: 're-1', categoryId: null }),
    }));
  });

  it('catch-up degrades cleanly (warns once, generates unlinked) across multi-month runs when holding is no longer owned', async () => {
    vi.setSystemTime(new Date('2024-05-05T12:00:00Z'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    (prisma as any).recurringDeposit.findFirst.mockResolvedValueOnce(null);
    ruleMock.findMany.mockResolvedValue([{
      ...MOCK_RULE,
      categoryId: null,
      recurringDepositId: 'rd-gone',
      nextRunDate: new Date('2024-04-01T00:00:00Z'),
    }]);

    const res = await generateDueRecurringTransactions('u1');
    expect(res).toEqual({ generated: 2 });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('[recurring]'),
      expect.objectContaining({ ruleId: MOCK_RULE.id, kind: 'RECURRING_DEPOSIT', holdingId: 'rd-gone' }),
    );
    expect((prisma as any).recurringDeposit.findFirst).toHaveBeenCalledTimes(1);
    expect(txMock.create).toHaveBeenCalledTimes(2);
    expect(txMock.create.mock.calls[0][0].data.recurringDepositId).toBeUndefined();
    expect(txMock.create.mock.calls[0][0].data.categoryId).toBeNull();
    warnSpy.mockRestore();
  });
});
