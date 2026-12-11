/**
 * Tests for loan rate changes in loanService: recording one now or for a later day,
 * the preview, cancelling a pending one, the history, applying pending ones when their
 * day comes, and the guards around editing a loan's rate directly.
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from 'vitest';

vi.mock('../config/prisma', () => {
  const mockPrisma: any = {
    loan: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    user: { findMany: vi.fn() },
    asset: { findFirst: vi.fn() },
    loanRateChange: {
      findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), deleteMany: vi.fn(), count: vi.fn(),
    },
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(mockPrisma)),
  };
  return { default: mockPrisma, prisma: mockPrisma };
});
vi.mock('../services/transactionService', () => ({
  prepareTransaction: vi.fn(async () => 'cat-fee'),
  writeTransactionTx: vi.fn(async () => ({ id: 'txn-fee' })),
}));
vi.mock('../services/auditService', () => ({ recordAuditLog: vi.fn() }));
vi.mock('../services/accountService', () => ({
  ensureCashAccount: vi.fn(async () => ({ id: 'acc-cash' })),
  lockAccountsForBalanceWrite: vi.fn(async () => undefined),
}));

import { prisma } from '../config/prisma';
import { writeTransactionTx, prepareTransaction } from '../services/transactionService';
import { recordAuditLog } from '../services/auditService';
import { ensureCashAccount, lockAccountsForBalanceWrite } from '../services/accountService';
import {
  recordRateChange, previewRateChange, cancelRateChange, listRateChanges, applyDueRateChanges,
  updateLoan, createLoan, getLoans, assertRateTerms,
} from '../services/loanService';
import { planRateChange } from '../utils/loanMath';

const loanMock = (prisma as any).loan;
const rcMock = (prisma as any).loanRateChange;
const writeTxMock = writeTransactionTx as unknown as ReturnType<typeof vi.fn>;
const auditMock = recordAuditLog as unknown as ReturnType<typeof vi.fn>;

const LOAN = {
  id: 'loan-1',
  userId: 'owner-1',
  lenderName: 'SBI',
  loanType: 'PERSONAL',
  assetId: null,
  bankAccountId: 'acc-emi',
  outstandingBalance: 3_820_000,
  interestRate: 8.5,
  emiAmount: 42_850,
  emiDate: 5,
  tenureMonths: 240,
  disbursementDate: new Date('2018-10-05'),
  firstEmiDate: null,
  endDate: new Date('2038-10-05'),
  closedAt: null,
  rateType: null,
  fixedUntil: null,
};

const NOW = { newRate: 8.75, effectiveFrom: '2026-12-01', reason: 'BENCHMARK_CHANGED' as const, adjust: 'KEEP_EMI' as const };
const LATER = { ...NOW, effectiveFrom: '2027-01-01' };

beforeAll(() => {
  vi.useFakeTimers();
  // 10 Dec 2026, 20:00 UTC = 11 Dec in India: "today" must be the Indian date.
  vi.setSystemTime(new Date('2026-12-10T20:00:00Z'));
});
afterAll(() => { vi.useRealTimers(); });

beforeEach(() => {
  vi.clearAllMocks();
  loanMock.findFirst.mockResolvedValue(LOAN);
  loanMock.update.mockImplementation(async (args: any) => ({ ...LOAN, ...args.data }));
  rcMock.findFirst.mockResolvedValue(null);
  rcMock.findMany.mockResolvedValue([]);
  rcMock.create.mockImplementation(async (args: any) => ({ id: 'rc-1', ...args.data }));
  rcMock.update.mockImplementation(async (args: any) => ({ id: args.where.id, ...args.data }));
});

describe('recordRateChange — applied now', () => {
  it('KEEP_EMI: moves the rate, tenure and end date in one transaction with the history row', async () => {
    const expected = planRateChange(
      { outstanding: 3_820_000, rate: 8.5, emi: 42_850, tenureMonths: 240, disbursementDate: LOAN.disbursementDate, firstEmiDate: null, endDate: LOAN.endDate },
      8.75, 'KEEP_EMI',
    );
    if (!expected.ok) throw new Error('fixture');
    const result = await recordRateChange('owner-1', 'MEMBER', 'loan-1', NOW);

    expect((prisma as any).$transaction).toHaveBeenCalledTimes(1);
    // Row lock first, then the change.
    expect(loanMock.update.mock.calls[0][0]).toEqual({ where: { id: 'loan-1' }, data: { updatedAt: expect.any(Date) } });
    expect(loanMock.update.mock.calls[1][0].data).toEqual({
      interestRate: 8.75, emiAmount: 42_850, tenureMonths: expected.plan.newTenureMonths, endDate: expected.plan.newEndDate,
    });
    expect(rcMock.create.mock.calls[0][0].data).toMatchObject({
      loanId: 'loan-1', newRate: 8.75, oldRate: 8.5, oldEmi: 42_850, newEmi: 42_850, oldTenureMonths: 240,
      newTenureMonths: expected.plan.newTenureMonths, effectiveFrom: new Date('2026-12-01'),
      createdByUserId: 'owner-1', appliedAt: expect.any(Date), feeAmount: null, feeTransactionId: null,
    });
    expect(result.loan.interestRate).toBe(8.75);
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'CREATE', entityType: 'LoanRateChange', entityId: 'rc-1',
      newValue: expect.objectContaining({ userId: 'owner-1', lenderName: 'SBI', status: 'APPLIED' }),
    }));
  });

  it('KEEP_TENURE: changes the EMI and keeps the end date', async () => {
    await recordRateChange('owner-1', 'MEMBER', 'loan-1', { ...NOW, adjust: 'KEEP_TENURE' });
    const data = loanMock.update.mock.calls[1][0].data;
    expect(data.emiAmount).toBeGreaterThan(42_850);
    expect(data.endDate).toEqual(LOAN.endDate);
    expect(data.tenureMonths).toBe(240);
  });

  it('posts a fee as an expense from the EMI account, NOT linked to the loan, in the same transaction', async () => {
    await recordRateChange('owner-1', 'MEMBER', 'loan-1', { ...NOW, feeAmount: 5_000 });
    expect(prepareTransaction).toHaveBeenCalledWith('owner-1', expect.objectContaining({
      bankAccountId: 'acc-emi', amount: 5_000, type: 'EXPENSE', description: 'Rate change fee — SBI', date: '2026-12-11',
    }));
    const data = writeTxMock.mock.calls[0][2];
    expect(data).not.toHaveProperty('loanId');
    expect(writeTxMock.mock.calls[0][0]).toBe(prisma);
    expect(rcMock.create.mock.calls[0][0].data).toMatchObject({ feeAmount: 5_000, feeTransactionId: 'txn-fee' });
  });

  it('pays the fee in cash when the loan has no account, so a balance still drops', async () => {
    loanMock.findFirst.mockResolvedValue({ ...LOAN, bankAccountId: null });
    await recordRateChange('owner-1', 'MEMBER', 'loan-1', { ...NOW, feeAmount: 5_000 });
    expect(prepareTransaction).toHaveBeenCalledWith('owner-1', expect.objectContaining({ bankAccountId: undefined, paymentMode: 'CASH' }));
    expect(ensureCashAccount).toHaveBeenCalledWith(prisma, 'owner-1');
    expect(writeTxMock).toHaveBeenCalledWith(prisma, 'owner-1', expect.objectContaining({ bankAccountId: 'acc-cash', paymentMode: 'CASH' }), 'cat-fee');
  });

  it('locks the fee account before the loan, the order every loan-linked write uses', async () => {
    const order: string[] = [];
    (lockAccountsForBalanceWrite as any).mockImplementationOnce(async (_tx: unknown, ids: unknown[]) => { order.push(`accounts:${ids.join(',')}`); });
    loanMock.update.mockImplementationOnce(async (args: any) => { order.push('loan'); return { ...LOAN, ...args.data }; });
    await recordRateChange('owner-1', 'MEMBER', 'loan-1', { ...NOW, feeAmount: 5_000 });
    expect(order.slice(0, 2)).toEqual(['accounts:acc-emi', 'loan']);
  });

  it('checks again under the lock that no other change is waiting, so two saves at once cannot both pass', async () => {
    // Free when checked before the lock; taken by a concurrent save by the time the lock is held.
    rcMock.findFirst
      .mockResolvedValueOnce(null).mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ effectiveFrom: new Date('2027-01-01') });
    await expect(recordRateChange('owner-1', 'MEMBER', 'loan-1', LATER)).rejects.toThrow('already waiting');
    expect(rcMock.create).not.toHaveBeenCalled();
  });

  it('refuses a rate the EMI cannot carry, writing nothing', async () => {
    await expect(recordRateChange('owner-1', 'MEMBER', 'loan-1', { ...NOW, newRate: 14 }))
      .rejects.toThrow('no longer covers the interest');
    expect(rcMock.create).not.toHaveBeenCalled();
    expect(writeTxMock).not.toHaveBeenCalled();
  });

  it('a failure after the fee rolls everything back (one transaction)', async () => {
    rcMock.create.mockRejectedValueOnce(new Error('db down'));
    await expect(recordRateChange('owner-1', 'MEMBER', 'loan-1', { ...NOW, feeAmount: 5_000 })).rejects.toThrow('db down');
    expect((prisma as any).$transaction).toHaveBeenCalledTimes(1);
    expect(auditMock).not.toHaveBeenCalled();
  });
});

describe('recordRateChange — from a later day', () => {
  it('saves it pending and leaves the loan as it is', async () => {
    await recordRateChange('owner-1', 'MEMBER', 'loan-1', LATER);
    const data = rcMock.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ effectiveFrom: new Date('2027-01-01'), newRate: 8.75 });
    expect(data).not.toHaveProperty('appliedAt');
    expect(data).not.toHaveProperty('oldRate');
    // Only the row lock touched the loan.
    expect(loanMock.update).toHaveBeenCalledTimes(1);
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'CREATE', newValue: expect.objectContaining({ status: 'PENDING' }),
    }));
  });

  it('accepts the current rate for a later day (the bank confirmed it will stay)', async () => {
    await expect(recordRateChange('owner-1', 'MEMBER', 'loan-1', { ...LATER, newRate: 8.5 })).resolves.toBeDefined();
  });

  it('does not refuse a rate the EMI cannot carry today: it is worked out again on the day', async () => {
    await expect(recordRateChange('owner-1', 'MEMBER', 'loan-1', { ...LATER, newRate: 14 })).resolves.toBeDefined();
  });

  it('treats the Indian date as today: the 11th is today even at 20:00 UTC on the 10th', async () => {
    await recordRateChange('owner-1', 'MEMBER', 'loan-1', { ...NOW, effectiveFrom: '2026-12-11' });
    expect(rcMock.create.mock.calls[0][0].data.appliedAt).toEqual(expect.any(Date));
  });
});

describe('recordRateChange — guards', () => {
  it('404s for a loan the requester cannot write to', async () => {
    loanMock.findFirst.mockResolvedValue(null);
    await expect(recordRateChange('u2', 'MEMBER', 'loan-1', NOW)).rejects.toThrow('Loan not found');
  });

  it('a co-owner can record one; the entry is filed to the primary owner', async () => {
    await recordRateChange('co-owner', 'MEMBER', 'loan-1', NOW);
    expect(loanMock.findFirst).toHaveBeenCalledWith({
      where: { id: 'loan-1', OR: [{ userId: 'co-owner' }, { owners: { some: { userId: 'co-owner' } } }] },
    });
    expect(auditMock.mock.calls[0][0].newValue.userId).toBe('owner-1');
  });

  it.each([
    ['a closed loan', { ...LOAN, closedAt: new Date('2025-01-01') }, NOW, 'This loan is closed'],
    ['nothing owed', { ...LOAN, outstandingBalance: 0 }, NOW, 'Nothing is owed'],
    ['a date before the loan', LOAN, { ...NOW, effectiveFrom: '2018-01-01' }, 'before the loan was taken'],
    ['the same rate today', LOAN, { ...NOW, newRate: 8.5 }, 'same as the current one'],
  ])('refuses %s', async (_name, loan, input, message) => {
    loanMock.findFirst.mockResolvedValue(loan);
    await expect(recordRateChange('owner-1', 'MEMBER', 'loan-1', input as typeof NOW)).rejects.toThrow(message);
    expect(rcMock.create).not.toHaveBeenCalled();
  });

  it('409s while another change is waiting', async () => {
    rcMock.findFirst.mockResolvedValueOnce({ effectiveFrom: new Date('2027-02-01') });
    await expect(recordRateChange('owner-1', 'MEMBER', 'loan-1', NOW)).rejects.toThrow('from 2027-02-01 is already waiting');
  });

  it('refuses a date before the latest rate change', async () => {
    rcMock.findFirst
      .mockResolvedValueOnce(null) // no pending one
      .mockResolvedValueOnce({ effectiveFrom: new Date('2026-12-05') }); // latest
    await expect(recordRateChange('owner-1', 'MEMBER', 'loan-1', NOW)).rejects.toThrow('before the latest rate change');
  });
});

describe('previewRateChange', () => {
  it('returns the plan saving would apply, and the current end date to compare with', async () => {
    const p = await previewRateChange('owner-1', 'MEMBER', 'loan-1', { newRate: 9, adjust: 'KEEP_EMI', effectiveFrom: '2026-12-01' });
    expect(p).toMatchObject({ ok: true, waits: false, newEmi: 42_850, currentEndDate: LOAN.endDate });
  });

  it('says when it waits for a later day', async () => {
    const p = await previewRateChange('owner-1', 'MEMBER', 'loan-1', { newRate: 9, adjust: 'KEEP_EMI', effectiveFrom: '2027-01-01' });
    expect(p.waits).toBe(true);
  });

  it('explains a rate that cannot work instead of throwing, so the dialog can show why', async () => {
    const p = await previewRateChange('owner-1', 'MEMBER', 'loan-1', { newRate: 14, adjust: 'KEEP_EMI', effectiveFrom: '2026-12-01' });
    expect(p).toMatchObject({ ok: false, reason: 'EMI_TOO_LOW', message: expect.stringContaining('no longer covers') });
  });

  it('404s for a loan the requester cannot write to', async () => {
    loanMock.findFirst.mockResolvedValue(null);
    await expect(previewRateChange('u2', 'MEMBER', 'loan-1', { newRate: 9, adjust: 'KEEP_EMI', effectiveFrom: '2026-12-01' }))
      .rejects.toThrow('Loan not found');
  });
});

describe('cancelRateChange', () => {
  const PENDING = { id: 'rc-9', loanId: 'loan-1', newRate: 9, effectiveFrom: new Date('2027-01-01'), appliedAt: null, failedReason: null };

  it('deletes a pending change and records it, filed to the owner', async () => {
    rcMock.findFirst.mockResolvedValue(PENDING);
    rcMock.deleteMany.mockResolvedValue({ count: 1 });
    await cancelRateChange('owner-1', 'MEMBER', 'loan-1', 'rc-9');
    expect(rcMock.deleteMany).toHaveBeenCalledWith({ where: { id: 'rc-9', loanId: 'loan-1', appliedAt: null } });
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DELETE', entityId: 'rc-9', oldValue: expect.objectContaining({ userId: 'owner-1', status: 'CANCELLED' }),
    }));
  });

  it('dismisses one that could not be applied, so its notice goes away', async () => {
    rcMock.findFirst.mockResolvedValue({ ...PENDING, failedReason: 'The EMI no longer covers the interest' });
    rcMock.deleteMany.mockResolvedValue({ count: 1 });
    await cancelRateChange('owner-1', 'MEMBER', 'loan-1', 'rc-9');
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      oldValue: expect.objectContaining({ status: 'CANCELLED' }),
    }));
  });

  it('409s for one that already took effect', async () => {
    rcMock.findFirst.mockResolvedValue({ ...PENDING, appliedAt: new Date() });
    rcMock.deleteMany.mockResolvedValue({ count: 0 });
    await expect(cancelRateChange('owner-1', 'MEMBER', 'loan-1', 'rc-9')).rejects.toThrow('already taken effect');
  });

  it('404s for an unknown change or a loan the requester cannot write to', async () => {
    rcMock.findFirst.mockResolvedValue(null);
    await expect(cancelRateChange('owner-1', 'MEMBER', 'loan-1', 'nope')).rejects.toThrow('Rate change not found');
    loanMock.findFirst.mockResolvedValue(null);
    await expect(cancelRateChange('u2', 'MEMBER', 'loan-1', 'rc-9')).rejects.toThrow('Loan not found');
  });
});

describe('listRateChanges', () => {
  it('lists newest first, read-scoped like the schedule (admin family-wide)', async () => {
    rcMock.findMany.mockResolvedValue([]);
    await listRateChanges(undefined, 'loan-1');
    expect(loanMock.findFirst).toHaveBeenCalledWith({ where: { id: 'loan-1' } });
    expect(rcMock.findMany).toHaveBeenLastCalledWith({ where: { loanId: 'loan-1' }, orderBy: { effectiveFrom: 'desc' } });
    await listRateChanges('co-owner', 'loan-1');
    expect(loanMock.findFirst).toHaveBeenLastCalledWith({
      where: { id: 'loan-1', OR: [{ userId: 'co-owner' }, { owners: { some: { userId: 'co-owner' } } }] },
    });
  });

  it('404s when the loan is not visible', async () => {
    loanMock.findFirst.mockResolvedValue(null);
    await expect(listRateChanges('u2', 'loan-1')).rejects.toThrow('Loan not found');
  });
});

describe('applyDueRateChanges', () => {
  const DUE = {
    id: 'rc-5', loanId: 'loan-1', newRate: 8.75, adjust: 'KEEP_EMI', effectiveFrom: new Date('2026-12-11'), appliedAt: null, failedReason: null,
  };

  it('finds pending changes due by today\'s Indian date, oldest first', async () => {
    await applyDueRateChanges();
    expect(rcMock.findMany).toHaveBeenCalledWith({
      where: { appliedAt: null, failedReason: null, effectiveFrom: { lte: new Date('2026-12-11') } },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
    });
    await applyDueRateChanges('loan-1');
    expect(rcMock.findMany.mock.calls[1][0].where.loanId).toBe('loan-1');
  });

  it('applies one from the loan as it stands under its lock, and records it as Automatic', async () => {
    rcMock.findMany.mockResolvedValueOnce([DUE]);
    rcMock.findFirst.mockResolvedValueOnce(DUE);
    expect(await applyDueRateChanges()).toBe(1);
    expect(rcMock.update).toHaveBeenCalledWith({
      where: { id: 'rc-5' },
      data: expect.objectContaining({ oldRate: 8.5, newEmi: 42_850, appliedAt: expect.any(Date) }),
    });
    expect(loanMock.update.mock.calls[1][0].data).toMatchObject({ interestRate: 8.75 });
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: null, action: 'UPDATE', newValue: expect.objectContaining({ status: 'APPLIED', userId: 'owner-1' }),
    }));
  });

  it('marks one failed, with the reason, when it can no longer be applied — and leaves the loan', async () => {
    rcMock.findMany.mockResolvedValueOnce([{ ...DUE, newRate: 14 }]);
    rcMock.findFirst.mockResolvedValueOnce(DUE);
    expect(await applyDueRateChanges()).toBe(0);
    expect(rcMock.update).toHaveBeenCalledWith({ where: { id: 'rc-5' }, data: { failedReason: expect.stringContaining('no longer covers') } });
    expect(loanMock.update).toHaveBeenCalledTimes(1); // the lock only
    expect(auditMock.mock.calls[0][0].newValue.status).toBe('FAILED');
  });

  it('marks one failed when the loan was closed meanwhile', async () => {
    rcMock.findMany.mockResolvedValueOnce([DUE]);
    rcMock.findFirst.mockResolvedValueOnce(DUE);
    loanMock.update.mockResolvedValueOnce({ ...LOAN, closedAt: new Date('2026-12-01') });
    await applyDueRateChanges();
    expect(rcMock.update.mock.calls[0][0].data.failedReason).toBe('Nothing is owed on this loan');
  });

  it('skips one another runner already took', async () => {
    rcMock.findMany.mockResolvedValueOnce([DUE]);
    rcMock.findFirst.mockResolvedValueOnce(null);
    expect(await applyDueRateChanges()).toBe(0);
    expect(rcMock.update).not.toHaveBeenCalled();
    expect(auditMock).not.toHaveBeenCalled();
  });

  it('never throws: one failing change is logged and the rest still run', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    rcMock.findMany.mockResolvedValueOnce([DUE, { ...DUE, id: 'rc-6' }]);
    rcMock.findFirst.mockResolvedValueOnce(DUE).mockResolvedValueOnce({ ...DUE, id: 'rc-6' });
    loanMock.update.mockRejectedValueOnce(new Error('lock timeout'));
    expect(await applyDueRateChanges()).toBe(1);
    rcMock.findMany.mockRejectedValueOnce(new Error('db down'));
    expect(await applyDueRateChanges()).toBe(0);
    expect(err).toHaveBeenCalledTimes(2);
    err.mockRestore();
  });

  it('runs before the loans are listed, so no replaced rate is ever shown', async () => {
    loanMock.findMany.mockResolvedValue([]);
    await getLoans('owner-1');
    expect(rcMock.findMany).toHaveBeenCalled();
  });
});

describe('editing a loan\'s rate directly', () => {
  it('409s once the loan has rate history', async () => {
    rcMock.count.mockResolvedValue(1);
    await expect(updateLoan('owner-1', 'loan-1', { interestRate: 9 })).rejects.toThrow('Record a rate change instead');
  });

  it('lets the same rate through (the form sends it back unchanged, as 8.5 against "8.50")', async () => {
    rcMock.count.mockResolvedValue(1);
    loanMock.findFirst.mockResolvedValue({ ...LOAN, interestRate: '8.50' });
    await expect(updateLoan('owner-1', 'loan-1', { interestRate: 8.5 })).resolves.toBeDefined();
    expect(rcMock.count).not.toHaveBeenCalled();
  });

  it('allows a correction before any change is recorded', async () => {
    rcMock.count.mockResolvedValue(0);
    await expect(updateLoan('owner-1', 'loan-1', { interestRate: 9 })).resolves.toBeDefined();
  });
});

describe('rate terms', () => {
  it('a rate fixed for a while must say until when — on create and on the merged state of an update', async () => {
    expect(() => assertRateTerms('FIXED_THEN_FLOATING', null)).toThrow('until when the rate is fixed');
    expect(() => assertRateTerms('FIXED_THEN_FLOATING', new Date())).not.toThrow();
    expect(() => assertRateTerms('FLOATING', null)).not.toThrow();
    expect(() => assertRateTerms(undefined, undefined)).not.toThrow();

    await expect(createLoan('owner-1', { ...LOAN, rateType: 'FIXED_THEN_FLOATING' } as any)).rejects.toThrow('until when');
    await expect(updateLoan('owner-1', 'loan-1', { rateType: 'FIXED_THEN_FLOATING' })).rejects.toThrow('until when');
    loanMock.findFirst.mockResolvedValue({ ...LOAN, rateType: 'FIXED_THEN_FLOATING', fixedUntil: new Date('2029-12-31') });
    await expect(updateLoan('owner-1', 'loan-1', { fixedUntil: null })).rejects.toThrow('until when');
    await expect(updateLoan('owner-1', 'loan-1', { lenderName: 'SBI Bank' })).resolves.toBeDefined();
  });
});
