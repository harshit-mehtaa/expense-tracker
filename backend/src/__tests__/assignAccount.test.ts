/**
 * assignAccountToTransactions: bulk "Set account" for rows that have none (statements
 * imported without linking an account). Moving money onto an account, so the balance
 * rules are the point: the account is locked before its opening-balance date is read,
 * rows on/before that date are superseded (no balance effect), the rest move the balance
 * by Decimal arithmetic, and a row that changed underneath aborts the whole batch.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

const calls: string[] = [];

vi.mock('../config/prisma', () => {
  const prisma = {
    transaction: { findMany: vi.fn(), updateMany: vi.fn() },
    bankAccount: { findFirst: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  };
  return { default: prisma, prisma };
});

vi.mock('../services/accountService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/accountService')>()),
  // Statement figures are tested in accountService.test; here only that each write calls it.
  reapplyStatementBalances: vi.fn().mockResolvedValue([]),
}));

import prisma from '../config/prisma';
import { AppError } from '../utils/AppError';
import { assignAccountToTransactions } from '../services/transactionService';
import { makeImportHash } from '../services/importService';
import { reapplyStatementBalances } from '../services/accountService';

const p = prisma as unknown as {
  transaction: { findMany: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> };
  bankAccount: { findFirst: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
  $transaction: ReturnType<typeof vi.fn>;
  $queryRaw: ReturnType<typeof vi.fn>;
};

const ACCOUNT = { id: 'acc1', userId: 'u1', isCashAccount: false, openingBalanceDate: null as Date | null };

function row(over: Record<string, unknown> = {}) {
  return {
    id: 'tx1',
    userId: 'u1',
    bankAccountId: null,
    transferPairId: null,
    sipId: null,
    sipTransactionId: null,
    type: 'EXPENSE',
    amount: new Prisma.Decimal('100.10'),
    date: new Date('2026-05-10T00:00:00.000Z'),
    description: 'SWIGGY ORDER',
    importHash: null,
    balanceImpactApplied: true,
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  p.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(prisma));
  p.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => {
    calls.push(sql.join('?').includes('"BankAccount"') ? 'lock account' : 'lock rows');
    return [];
  });
  p.bankAccount.findFirst.mockImplementation(async () => { calls.push('account'); return ACCOUNT; });
  p.transaction.findMany.mockImplementation(async () => { calls.push('rows'); return [row()]; });
  p.transaction.updateMany.mockResolvedValue({ count: 1 });
});

describe('assignAccountToTransactions — balance', () => {
  it('links the row and moves the balance by its Decimal amount (expense lowers it)', async () => {
    const result = await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');

    expect(result).toEqual({
      assigned: 1, supersededByAnchor: 0,
      skipped: { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 0, duplicate: 0 },
      statementBalancesKept: [],
    });
    expect(p.transaction.updateMany).toHaveBeenCalledTimes(1);
    expect(p.transaction.updateMany).toHaveBeenCalledWith({
      where: { id: 'tx1', bankAccountId: null, deletedAt: null },
      data: { bankAccountId: 'acc1', balanceSupersededByAnchor: false },
    });
    const increment = p.bankAccount.update.mock.calls[0][0].data.currentBalance.increment as Prisma.Decimal;
    expect(increment.toString()).toBe('-100.1');
    expect(p.bankAccount.update.mock.calls[0][0].where).toEqual({ id: 'acc1' });
  });

  it('sums income and expense exactly, with no float drift', async () => {
    p.transaction.findMany.mockResolvedValue([
      row({ id: 'a', type: 'INCOME', amount: new Prisma.Decimal('0.1') }),
      row({ id: 'b', type: 'INCOME', amount: new Prisma.Decimal('0.2') }),
      row({ id: 'c', type: 'EXPENSE', amount: new Prisma.Decimal('0.05') }),
    ]);
    await assignAccountToTransactions(['a', 'b', 'c'], 'acc1', 'u1', 'MEMBER');
    expect((p.bankAccount.update.mock.calls[0][0].data.currentBalance.increment as Prisma.Decimal).toString()).toBe('0.25');
  });

  it('treats a single-leg TRANSFER row as money out, like every other balance path', async () => {
    p.transaction.findMany.mockResolvedValue([row({ type: 'TRANSFER', amount: new Prisma.Decimal('40') })]);
    await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');
    expect((p.bankAccount.update.mock.calls[0][0].data.currentBalance.increment as Prisma.Decimal).toString()).toBe('-40');
  });

  it('does not count a row whose balance impact is pending', async () => {
    p.transaction.findMany.mockResolvedValue([
      row({ id: 'a', balanceImpactApplied: false }),
      row({ id: 'b', type: 'INCOME', amount: new Prisma.Decimal('5') }),
    ]);
    const result = await assignAccountToTransactions(['a', 'b'], 'acc1', 'u1', 'MEMBER');
    expect(result.assigned).toBe(2);
    expect((p.bankAccount.update.mock.calls[0][0].data.currentBalance.increment as Prisma.Decimal).toString()).toBe('5');
  });

  it('leaves the balance alone when the changes cancel out', async () => {
    p.transaction.findMany.mockResolvedValue([
      row({ id: 'a', type: 'INCOME', amount: new Prisma.Decimal('10') }),
      row({ id: 'b', type: 'EXPENSE', amount: new Prisma.Decimal('10') }),
    ]);
    await assignAccountToTransactions(['a', 'b'], 'acc1', 'u1', 'MEMBER');
    expect(p.bankAccount.update).not.toHaveBeenCalled();
  });
});

describe('assignAccountToTransactions — opening-balance date', () => {
  // 31 Mar 2026 in IST: the cutoff is the end of that IST day (18:29:59.999Z).
  const anchored = { ...ACCOUNT, openingBalanceDate: new Date('2026-03-30T18:30:00.000Z') };

  it('supersedes rows on or before the opening date (no balance effect) and counts the rest', async () => {
    p.bankAccount.findFirst.mockResolvedValue(anchored);
    p.transaction.findMany.mockResolvedValue([
      row({ id: 'on', date: new Date('2026-03-31T18:29:59.999Z') }),
      row({ id: 'before', date: new Date('2026-01-01T00:00:00.000Z') }),
      row({ id: 'after', date: new Date('2026-03-31T18:30:00.000Z'), amount: new Prisma.Decimal('7') }),
    ]);

    const result = await assignAccountToTransactions(['on', 'before', 'after'], 'acc1', 'u1', 'MEMBER');

    expect(result).toMatchObject({ assigned: 3, supersededByAnchor: 2 });
    for (const [id, superseded] of [['on', true], ['before', true], ['after', false]] as const) {
      expect(p.transaction.updateMany).toHaveBeenCalledWith({
        where: { id, bankAccountId: null, deletedAt: null },
        data: { bankAccountId: 'acc1', balanceSupersededByAnchor: superseded },
      });
    }
    expect((p.bankAccount.update.mock.calls[0][0].data.currentBalance.increment as Prisma.Decimal).toString()).toBe('-7');
  });

  it('re-derives a statement-figure account, whose rows then count rather than stay superseded', async () => {
    p.bankAccount.findFirst.mockResolvedValue(anchored);
    p.transaction.findMany.mockResolvedValue([
      row({ id: 'before', date: new Date('2026-01-01T00:00:00.000Z') }),
      row({ id: 'after', date: new Date('2026-05-01T00:00:00.000Z') }),
    ]);
    const kept = [{ accountId: 'acc1', bankName: 'ICICI' }];
    const reapply = reapplyStatementBalances as unknown as ReturnType<typeof vi.fn>;
    reapply.mockResolvedValueOnce(kept);

    const result = await assignAccountToTransactions(['before', 'after'], 'acc1', 'u1', 'MEMBER');

    expect(reapply.mock.calls[0][1]).toEqual([
      { accountId: 'acc1', date: new Date('2026-01-01T00:00:00.000Z') },
      { accountId: 'acc1', date: new Date('2026-05-01T00:00:00.000Z') },
    ]);
    expect(result).toMatchObject({ assigned: 2, supersededByAnchor: 0, statementBalancesKept: kept });
  });

  it('writes nothing to the balance when every row is before the opening date', async () => {
    p.bankAccount.findFirst.mockResolvedValue(anchored);
    p.transaction.findMany.mockResolvedValue([row({ date: new Date('2025-12-01T00:00:00.000Z') })]);
    await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');
    expect(p.transaction.updateMany).toHaveBeenCalledTimes(1);
    expect(p.bankAccount.update).not.toHaveBeenCalled();
  });

  it('locks the account before reading its opening date, and the rows before reading them', async () => {
    await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');
    expect(calls).toEqual(['lock account', 'account', 'lock rows', 'rows']);
  });
});

describe('assignAccountToTransactions — what it skips', () => {
  it('skips and counts rows already on an account, linked rows, another owner\'s rows, and unknown ids', async () => {
    p.transaction.findMany.mockResolvedValue([
      row({ id: 'ok' }),
      row({ id: 'has-acc', bankAccountId: 'acc9' }),
      row({ id: 'leg', transferPairId: 'pair' }),
      row({ id: 'sip', sipId: 'sip1' }),
      row({ id: 'sip-tx', sipTransactionId: 'st1' }),
      row({ id: 'member', userId: 'u2' }),
    ]);

    const result = await assignAccountToTransactions(
      ['ok', 'has-acc', 'leg', 'sip', 'sip-tx', 'member', 'gone'], 'acc1', 'admin', 'ADMIN',
    );

    expect(result).toEqual({
      assigned: 1, supersededByAnchor: 0,
      skipped: { alreadyLinked: 1, linked: 3, otherOwner: 1, notFound: 1, duplicate: 0 },
      statementBalancesKept: [],
    });
    expect(p.transaction.updateMany).toHaveBeenCalledTimes(1);
    expect(p.transaction.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'ok' }) }));
  });

  it('reports a member\'s view of someone else\'s row as not found, revealing nothing', async () => {
    p.transaction.findMany.mockResolvedValue([row({ id: 'theirs', userId: 'u2' })]);
    const result = await assignAccountToTransactions(['theirs'], 'acc1', 'u1', 'MEMBER');
    expect(result.skipped).toEqual({ alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 1, duplicate: 0 });
    expect(p.transaction.updateMany).not.toHaveBeenCalled();
    expect(p.bankAccount.update).not.toHaveBeenCalled();
  });

  it('counts a repeated id once', async () => {
    const result = await assignAccountToTransactions(['tx1', 'tx1'], 'acc1', 'u1', 'MEMBER');
    expect(p.transaction.findMany.mock.calls[0][0].where.id).toEqual({ in: ['tx1'] });
    expect(result.assigned).toBe(1);
  });

  it('reads only live rows', async () => {
    await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');
    expect(p.transaction.findMany.mock.calls[0][0].where.deletedAt).toBeNull();
  });
});

describe('assignAccountToTransactions — the account', () => {
  it('lets an admin put a member\'s rows in that member\'s account', async () => {
    p.bankAccount.findFirst.mockResolvedValue({ ...ACCOUNT, userId: 'u2' });
    p.transaction.findMany.mockResolvedValue([row({ userId: 'u2' })]);
    const result = await assignAccountToTransactions(['tx1'], 'acc1', 'admin', 'ADMIN');
    expect(result.assigned).toBe(1);
  });

  it('only accepts an active account', async () => {
    await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');
    expect(p.bankAccount.findFirst.mock.calls[0][0].where).toEqual({ id: 'acc1', isActive: true });
  });

  it('404s on a missing or deleted account, writing nothing', async () => {
    p.bankAccount.findFirst.mockResolvedValue(null);
    await expect(assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER')).rejects.toMatchObject({ statusCode: 404 });
    expect(p.transaction.updateMany).not.toHaveBeenCalled();
  });

  it('404s when a member names another member\'s account', async () => {
    p.bankAccount.findFirst.mockResolvedValue({ ...ACCOUNT, userId: 'u2' });
    const err = await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER').catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(404);
    expect(p.transaction.findMany).not.toHaveBeenCalled();
  });

  it('refuses the cash account: cash rows are linked by their payment mode', async () => {
    p.bankAccount.findFirst.mockResolvedValue({ ...ACCOUNT, isCashAccount: true });
    await expect(assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER'))
      .rejects.toMatchObject({ statusCode: 400, message: expect.stringMatching(/payment mode/i) });
    expect(p.transaction.updateMany).not.toHaveBeenCalled();
  });
});

describe('assignAccountToTransactions — a row changed underneath', () => {
  it('aborts the batch (409) when a row gained an account or was deleted after the read', async () => {
    p.transaction.findMany.mockResolvedValue([row({ id: 'a' }), row({ id: 'b' })]);
    p.transaction.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(assignAccountToTransactions(['a', 'b'], 'acc1', 'u1', 'MEMBER'))
      .rejects.toMatchObject({ statusCode: 409 });
    expect(p.bankAccount.update).not.toHaveBeenCalled();
  });

  it('checks the superseded batch the same way', async () => {
    p.bankAccount.findFirst.mockResolvedValue({ ...ACCOUNT, openingBalanceDate: new Date('2026-12-01T00:00:00.000Z') });
    p.transaction.updateMany.mockResolvedValue({ count: 0 });
    await expect(assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER')).rejects.toMatchObject({ statusCode: 409 });
  });

  it('does nothing at all when no row qualifies', async () => {
    p.transaction.findMany.mockResolvedValue([row({ bankAccountId: 'acc9' })]);
    const result = await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');
    expect(result.assigned).toBe(0);
    expect(p.transaction.updateMany).not.toHaveBeenCalled();
    expect(p.bankAccount.update).not.toHaveBeenCalled();
  });
});

describe('assignAccountToTransactions — the duplicate check follows the row', () => {
  const OLD = 'user-scoped-hash';

  it('re-keys an imported row\'s hash to the account, as if it had been imported there', async () => {
    const r = row({ importHash: OLD });
    p.transaction.findMany.mockResolvedValueOnce([r]).mockResolvedValueOnce([]);

    await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');

    const expected = makeImportHash(r.date, 100.1, 'EXPENSE', 'SWIGGY ORDER', 'acc1');
    expect(p.transaction.findMany.mock.calls[1][0]).toEqual({ where: { importHash: { in: [expected] } }, select: { importHash: true } });
    expect(p.transaction.updateMany).toHaveBeenCalledWith({
      where: { id: 'tx1', bankAccountId: null, deletedAt: null },
      data: { bankAccountId: 'acc1', balanceSupersededByAnchor: false, importHash: expected },
    });
  });

  it('leaves a row alone when the account already holds the same statement row', async () => {
    const dup = row({ id: 'dup', importHash: OLD });
    const fresh = row({ id: 'fresh', importHash: 'other', description: 'RENT', amount: new Prisma.Decimal('9') });
    const clash = makeImportHash(dup.date, 100.1, 'EXPENSE', 'SWIGGY ORDER', 'acc1');
    p.transaction.findMany.mockResolvedValueOnce([dup, fresh]).mockResolvedValueOnce([{ importHash: clash }]);

    const result = await assignAccountToTransactions(['dup', 'fresh'], 'acc1', 'u1', 'MEMBER');

    expect(result).toMatchObject({ assigned: 1, skipped: { duplicate: 1 } });
    expect(p.transaction.updateMany).toHaveBeenCalledTimes(1);
    expect(p.transaction.updateMany.mock.calls[0][0].where.id).toBe('fresh');
    expect((p.bankAccount.update.mock.calls[0][0].data.currentBalance.increment as Prisma.Decimal).toString()).toBe('-9');
  });

  it('does not look for clashes when no row was imported', async () => {
    await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');
    expect(p.transaction.findMany).toHaveBeenCalledTimes(1);
  });

  it('gives the batch the import\'s longer time budget', async () => {
    await assignAccountToTransactions(['tx1'], 'acc1', 'u1', 'MEMBER');
    expect(p.$transaction.mock.calls[0][1]).toEqual({ timeout: 30_000 });
  });
});
