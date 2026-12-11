/**
 * Undo a statement import, and the "Recent imports" list behind it
 * (transactionService.undoStatementImport / listRecentImports).
 *
 * Undo must have exactly the effects of deleting each row by hand
 * (softDeleteTransaction): reverse the balance it moved, take a transfer partner with
 * it, free the import hash, delete a SIP allocation, and refuse while a refund is linked.
 * On top of that it claims the import first (one undo at a time), locks before it reads,
 * and never deletes another statement's row through a transfer pairing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

vi.mock('../config/prisma', () => {
  const prisma = {
    transaction: {
      count: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      groupBy: vi.fn(),
    },
    bankAccount: { update: vi.fn() },
    bankStatementImport: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    sIPTransaction: { deleteMany: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  };
  return { default: prisma, prisma };
});
vi.mock('../services/accountService', () => ({
  ensureCashAccount: vi.fn(),
  lockAccountsForBalanceWrite: vi.fn(),
  reapplyStatementBalances: vi.fn(),
}));
vi.mock('../services/categoryRuleService', () => ({ resolveCategoryForTransaction: vi.fn() }));
vi.mock('../services/categoryService', () => ({ assertCategoryMatchesTransactionType: vi.fn() }));

import prisma from '../config/prisma';
import { lockAccountsForBalanceWrite, reapplyStatementBalances } from '../services/accountService';
import { listRecentImports, undoStatementImport, RECENT_IMPORTS_LIMIT } from '../services/transactionService';

const db = prisma as any;
const lock = lockAccountsForBalanceWrite as unknown as ReturnType<typeof vi.fn>;
const reapply = reapplyStatementBalances as unknown as ReturnType<typeof vi.fn>;
const IMPORT = { id: 'imp-1', userId: 'u1', importedCount: 3, undoneAt: null };

/** A row as undo reads it. */
function row(over: Record<string, unknown> = {}) {
  return {
    id: 'r1', bankAccountId: 'acc-1', type: 'EXPENSE', amount: new Prisma.Decimal('100.00'),
    date: new Date('2026-11-15T00:00:00.000Z'), balanceImpactApplied: true, balanceSupersededByAnchor: false, sipTransactionId: null,
    ...over,
  };
}
/** A transfer partner from outside the import, created by hand unless said otherwise. */
function partner(over: Record<string, unknown> = {}) {
  return { ...row({ id: 'p1', bankAccountId: 'acc-2', type: 'INCOME' }), importId: null, importHash: null, ...over };
}

/** The import's live rows and outside partners, as every read returns them. */
let state: { rows: any[]; partners: any[] };

beforeEach(() => {
  vi.resetAllMocks();
  state = { rows: [row()], partners: [] };
  db.$transaction.mockImplementation(async (cb: any) => cb(db));
  db.bankStatementImport.findUnique.mockResolvedValue(IMPORT);
  db.bankStatementImport.updateMany.mockResolvedValue({ count: 1 });
  db.transaction.findMany.mockImplementation(async () => state.rows);
  db.$queryRaw.mockImplementation(async () => state.partners);
  db.transaction.count.mockResolvedValue(0);
  reapply.mockResolvedValue([]);
});

const increments = () => Object.fromEntries(
  db.bankAccount.update.mock.calls.map(([a]: any) => [a.where.id, a.data.currentBalance.increment.toString()]),
);

describe('undoStatementImport — who and when', () => {
  it('404s an unknown import', async () => {
    db.bankStatementImport.findUnique.mockResolvedValue(null);
    await expect(undoStatementImport('imp-x', 'u1', 'MEMBER')).rejects.toThrow(/not found/i);
  });

  it("refuses a member undoing someone else's import, before claiming it", async () => {
    db.bankStatementImport.findUnique.mockResolvedValue({ ...IMPORT, userId: 'u2' });
    await expect(undoStatementImport('imp-1', 'u1', 'MEMBER')).rejects.toMatchObject({ statusCode: 403 });
    expect(db.bankStatementImport.updateMany).not.toHaveBeenCalled();
    expect(db.transaction.updateMany).not.toHaveBeenCalled();
  });

  it("lets an admin undo a family member's import", async () => {
    db.bankStatementImport.findUnique.mockResolvedValue({ ...IMPORT, userId: 'u2' });
    // The owner comes back for the audit row, so the owner's Activity shows the undo too.
    expect(await undoStatementImport('imp-1', 'admin', 'ADMIN')).toMatchObject({ removed: 1, userId: 'u2' });
  });

  it('claims the import first, so a second (or concurrent) undo is refused', async () => {
    db.bankStatementImport.updateMany.mockResolvedValue({ count: 0 });
    await expect(undoStatementImport('imp-1', 'u1', 'MEMBER'))
      .rejects.toMatchObject({ statusCode: 409, code: 'IMPORT_ALREADY_UNDONE' });
    expect(db.bankStatementImport.updateMany).toHaveBeenCalledWith({
      where: { id: 'imp-1', undoneAt: null }, data: { undoneAt: expect.any(Date) },
    });
    expect(db.transaction.findMany).not.toHaveBeenCalled();
  });

  it('says nothing was imported when every row was a duplicate', async () => {
    db.bankStatementImport.findUnique.mockResolvedValue({ ...IMPORT, importedCount: 0 });
    await expect(undoStatementImport('imp-1', 'u1', 'MEMBER'))
      .rejects.toThrow(/Nothing was imported from this statement/);
    expect(db.bankStatementImport.updateMany).not.toHaveBeenCalled();
  });

  it('explains an import made before undo existed', async () => {
    state.rows = [];
    db.transaction.count.mockResolvedValueOnce(0);
    await expect(undoStatementImport('imp-1', 'u1', 'MEMBER'))
      .rejects.toThrow(/made before undo was available/);
  });

  it('explains an import whose rows were all deleted already', async () => {
    state.rows = [];
    db.transaction.count.mockResolvedValueOnce(3);
    await expect(undoStatementImport('imp-1', 'u1', 'MEMBER'))
      .rejects.toMatchObject({ code: 'IMPORT_NOTHING_TO_UNDO', message: expect.stringMatching(/already been deleted/) });
  });
});

describe('undoStatementImport — effects', () => {
  it('deletes the live rows by importId, frees their hashes and reverses each account in one exact sum', async () => {
    state.rows = [
      row({ id: 'r1', amount: new Prisma.Decimal('0.10') }),
      row({ id: 'r2', amount: new Prisma.Decimal('0.20') }),
      row({ id: 'r3', type: 'INCOME', amount: new Prisma.Decimal('50.00') }),
    ];

    const out = await undoStatementImport('imp-1', 'u1', 'MEMBER');

    // Filtered by importId, never by an id list: an import of any size stays undoable.
    expect(db.transaction.updateMany).toHaveBeenCalledWith({
      where: { deletedAt: null, OR: [{ importId: 'imp-1' }] },
      data: { deletedAt: expect.any(Date), importHash: null },
    });
    expect(db.transaction.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { importId: 'imp-1', deletedAt: null } }));
    // +0.10 +0.20 (expenses come back) -50.00 (income goes away), exactly: no float drift.
    expect(increments()).toEqual({ 'acc-1': '-49.7' });
    expect(out).toEqual({ removed: 3, partnersRemoved: 0, transactionIds: ['r1', 'r2', 'r3'], userId: 'u1', statementBalancesKept: [] });
  });

  it('keeps a statement balance true: re-derives every touched account after the reversal, under the lock', async () => {
    state.rows = [row()];
    state.partners = [partner()];
    const kept = {
      accountId: 'acc-1', bankName: 'ICICI', statementBalance: new Prisma.Decimal('900'),
      statementBalanceDate: new Date('2026-11-29T18:30:00.000Z'), currentBalance: new Prisma.Decimal('900'),
    };
    reapply.mockResolvedValue([kept]);

    const out = await undoStatementImport('imp-1', 'u1', 'MEMBER');

    // Once, with every removed row on the account it was on.
    expect(reapply).toHaveBeenCalledTimes(1);
    expect(reapply.mock.calls[0][0]).toBe(db);
    expect(reapply.mock.calls[0][1].map((t: any) => [t.accountId, t.date])).toEqual([
      [row().bankAccountId, row().date],
      [partner().bankAccountId, partner().date],
    ]);
    // After the rows are gone and the reversal written, after the lock.
    expect(reapply.mock.invocationCallOrder[0]).toBeGreaterThan(db.transaction.updateMany.mock.invocationCallOrder[0]);
    expect(reapply.mock.invocationCallOrder[0]).toBeGreaterThan(lock.mock.invocationCallOrder[0]);
    expect(out.statementBalancesKept).toEqual([kept]);
  });

  it('removes only what is left of a partly deleted import', async () => {
    // Two of three rows were deleted by hand earlier; the read only returns live rows.
    state.rows = [row({ id: 'r3', amount: new Prisma.Decimal('40') })];
    const out = await undoStatementImport('imp-1', 'u1', 'MEMBER');
    expect(out.removed).toBe(1);
    expect(increments()).toEqual({ 'acc-1': '40' });
  });

  it('reverses a linked cash withdrawal on both the bank and the cash account', async () => {
    // An "ATM WDL" row on the bank account plus its synthetic cash leg: both carry importId.
    state.rows = [
      row({ id: 'atm', bankAccountId: 'acc-bank', amount: new Prisma.Decimal('500') }),
      row({ id: 'atm-cash-leg', bankAccountId: 'acc-cash', type: 'INCOME', amount: new Prisma.Decimal('500') }),
    ];
    await undoStatementImport('imp-1', 'u1', 'MEMBER');
    expect(increments()).toEqual({ 'acc-bank': '500', 'acc-cash': '-500' });
  });

  it('locks before the read that decides the reversal', async () => {
    const order: string[] = [];
    lock.mockImplementation(async () => { order.push('lock'); });
    db.transaction.findMany.mockImplementation(async () => { order.push('read'); return state.rows; });
    await undoStatementImport('imp-1', 'u1', 'MEMBER');
    // A first read learns which accounts to lock; the read after the lock is the one used.
    expect(order).toEqual(['read', 'lock', 'read']);
  });

  it('refuses with a retry message, changing nothing, if a row moved to an unlocked account', async () => {
    // One sorted lock call only: locking a second batch could deadlock against a
    // concurrent delete, so a moved row means "try again" (the throw undoes the claim).
    let reads = 0;
    db.transaction.findMany.mockImplementation(async () => {
      reads += 1;
      return reads === 1 ? [row({ bankAccountId: 'acc-1' })] : [row({ bankAccountId: 'acc-9' })];
    });
    await expect(undoStatementImport('imp-1', 'u1', 'MEMBER'))
      .rejects.toMatchObject({ statusCode: 409, code: 'IMPORT_CHANGED' });
    expect(lock).toHaveBeenCalledTimes(1);
    expect(db.transaction.updateMany).not.toHaveBeenCalled();
    expect(db.bankAccount.update).not.toHaveBeenCalled();
  });

  it('goes ahead when a row left an account meanwhile (fewer accounts, all locked)', async () => {
    let reads = 0;
    db.transaction.findMany.mockImplementation(async () => {
      reads += 1;
      return reads === 1 ? [row({ id: 'r1' }), row({ id: 'r2', bankAccountId: 'acc-2' })] : [row({ id: 'r1' })];
    });
    const out = await undoStatementImport('imp-1', 'u1', 'MEMBER');
    expect(lock).toHaveBeenCalledWith(db, ['acc-1', 'acc-2']);
    expect(out.removed).toBe(1);
  });

  it('takes a partner leg created by hand with it, reversing both accounts', async () => {
    state.rows = [row({ id: 'r1', amount: new Prisma.Decimal('500') })];
    state.partners = [partner({ amount: new Prisma.Decimal('500') })];

    const out = await undoStatementImport('imp-1', 'u1', 'MEMBER');

    expect(lock).toHaveBeenCalledWith(db, ['acc-1', 'acc-2']);
    expect(db.transaction.updateMany.mock.calls[0][0].where).toEqual({
      deletedAt: null, OR: [{ importId: 'imp-1' }, { id: { in: ['p1'] } }],
    });
    expect(increments()).toEqual({ 'acc-1': '500', 'acc-2': '-500' });
    expect(out).toMatchObject({ removed: 1, partnersRemoved: 1, transactionIds: ['r1', 'p1'] });
  });

  it.each([
    ['another import', { importId: 'imp-2' }],
    ['a statement imported before undo existed', { importHash: 'abc' }],
  ])("refuses to reach into %s's row through a transfer pairing", async (_label, over) => {
    state.partners = [partner(over)];
    await expect(undoStatementImport('imp-1', 'u1', 'MEMBER'))
      .rejects.toMatchObject({ code: 'IMPORT_PAIRED_WITH_STATEMENT', message: expect.stringMatching(/^1 transaction from this import is paired/) });
    expect(db.transaction.updateMany).not.toHaveBeenCalled();
    expect(db.bankAccount.update).not.toHaveBeenCalled();
  });

  it('counts several statement pairings in the refusal', async () => {
    state.partners = [partner({ id: 'p1', importId: 'imp-2' }), partner({ id: 'p2', importId: 'imp-2' })];
    await expect(undoStatementImport('imp-1', 'u1', 'MEMBER'))
      .rejects.toThrow(/^2 transactions from this import are paired .* Delete those transfers first/);
  });

  it('leaves balances alone for rows that never moved one', async () => {
    state.rows = [
      row({ id: 'r1', bankAccountId: null }),
      row({ id: 'r2', balanceSupersededByAnchor: true }),
      row({ id: 'r3', balanceImpactApplied: false }),
    ];
    await undoStatementImport('imp-1', 'u1', 'MEMBER');
    expect(db.bankAccount.update).not.toHaveBeenCalled();
    expect(db.transaction.updateMany).toHaveBeenCalled();
  });

  it('skips an account whose reversals cancel out', async () => {
    state.rows = [row({ id: 'r1' }), row({ id: 'r2', type: 'INCOME' })];
    await undoStatementImport('imp-1', 'u1', 'MEMBER');
    expect(db.bankAccount.update).not.toHaveBeenCalled();
  });

  it('deletes SIP allocations the rows created', async () => {
    state.rows = [row({ sipTransactionId: 'sipt-1' })];
    await undoStatementImport('imp-1', 'u1', 'MEMBER');
    expect(db.sIPTransaction.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['sipt-1'] } } });
  });

  it('refuses, changing nothing, while a refund from outside is linked to a row', async () => {
    db.transaction.count.mockResolvedValueOnce(1);
    await expect(undoStatementImport('imp-1', 'u1', 'MEMBER')).rejects.toMatchObject({ code: 'IMPORT_HAS_REFUNDS' });
    expect(db.transaction.count).toHaveBeenCalledWith({
      where: {
        deletedAt: null,
        OR: [{ importId: null }, { importId: { not: 'imp-1' } }],
        refundFor: { is: { deletedAt: null, OR: [{ importId: 'imp-1' }] } },
      },
    });
    expect(db.transaction.updateMany).not.toHaveBeenCalled();
    expect(db.bankAccount.update).not.toHaveBeenCalled();
  });

  it('checks refunds of partner legs too, not counting partners themselves', async () => {
    state.partners = [partner()];
    await undoStatementImport('imp-1', 'u1', 'MEMBER');
    expect(db.transaction.count.mock.calls[0][0].where).toMatchObject({
      id: { notIn: ['p1'] },
      refundFor: { is: { deletedAt: null, OR: [{ importId: 'imp-1' }, { id: { in: ['p1'] } }] } },
    });
  });
});

describe('listRecentImports', () => {
  const rec = (id: string, over: Record<string, unknown> = {}) => ({
    id, filename: `${id}.csv`, bankName: 'HDFC', importedAt: new Date('2026-12-01'), importedCount: 4,
    undoneAt: null, user: { name: 'Asha' }, ...over,
  });

  it('shows a member only their own imports, with active and linked counts', async () => {
    db.bankStatementImport.findMany.mockResolvedValue([rec('a'), rec('b')]);
    db.transaction.groupBy
      .mockResolvedValueOnce([{ importId: 'a', _count: { _all: 3 } }])
      .mockResolvedValueOnce([{ importId: 'a', _count: { _all: 4 } }]);

    const out = await listRecentImports('u1', 'MEMBER');

    expect(db.bankStatementImport.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'u1' }, take: RECENT_IMPORTS_LIMIT, orderBy: { importedAt: 'desc' },
    }));
    expect(out).toEqual([
      expect.objectContaining({ id: 'a', memberName: 'Asha', activeCount: 3, linkedCount: 4 }),
      // An import from before the link existed: nothing linked, so nothing to undo.
      expect.objectContaining({ id: 'b', activeCount: 0, linkedCount: 0 }),
    ]);
  });

  it("shows an admin the whole family's imports", async () => {
    db.bankStatementImport.findMany.mockResolvedValue([]);
    const out = await listRecentImports('admin', 'ADMIN');
    expect(db.bankStatementImport.findMany.mock.calls[0][0].where).toEqual({});
    expect(db.transaction.groupBy).not.toHaveBeenCalled();
    expect(out).toEqual([]);
  });
});
