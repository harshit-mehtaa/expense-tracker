/**
 * utils/holderLinks: the lock that orders an owners rewrite against the link paths, the
 * unlink of a removed co-owner's payments, and its audit entry.
 */
import { describe, it, expect, vi } from 'vitest';
import { lockSharedHolding, unlinkPaymentsOfFormerHolders, unlinkedPaymentsAudit } from '../utils/holderLinks';
import { renderRawSql } from './helpers/rawSql';

function fakeClient(rows: { id: string; deletedAt: Date | null }[] = []) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    transaction: {
      findMany: vi.fn().mockResolvedValue(rows),
      updateMany: vi.fn().mockResolvedValue({ count: rows.length }),
    },
  };
}

describe('lockSharedHolding', () => {
  it.each([
    ['Loan', 'UPDATE', 'SELECT id FROM "Loan" WHERE id = $1 FOR UPDATE'],
    ['RealEstate', 'KEY SHARE', 'SELECT id FROM "RealEstate" WHERE id = $1 FOR KEY SHARE'],
  ] as const)('locks the %s row FOR %s, the id bound as a parameter', async (table, mode, sql) => {
    const ptx = fakeClient();
    await lockSharedHolding(ptx as never, table, 'h-1', mode);
    expect(renderRawSql(ptx.$queryRaw.mock.calls[0])).toEqual({ sql, values: ['h-1'] });
  });
});

describe('unlinkPaymentsOfFormerHolders', () => {
  it('clears realEstateId on payments by members outside the holders, trashed ones too, counting the live ones', async () => {
    const ptx = fakeClient([{ id: 't-1', deletedAt: null }, { id: 't-2', deletedAt: new Date() }]);
    const result = await unlinkPaymentsOfFormerHolders(ptx as never, 'RealEstate', 're-1', ['u1', 'u2', 'u1']);
    expect(ptx.transaction.findMany).toHaveBeenCalledWith({
      where: { realEstateId: 're-1', userId: { notIn: ['u1', 'u2'] } },
      select: { id: true, deletedAt: true },
    });
    expect(ptx.transaction.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['t-1', 't-2'] } },
      data: { realEstateId: null, updatedAt: expect.any(Date) },
    });
    expect(result).toEqual({ transactionIds: ['t-1', 't-2'], count: 1 });
  });

  it('keeps a loan prepayment\'s own payment, and writes nothing when no payment is affected', async () => {
    const ptx = fakeClient([]);
    expect(await unlinkPaymentsOfFormerHolders(ptx as never, 'Loan', 'loan-1', ['u1'])).toEqual({ transactionIds: [], count: 0 });
    expect(ptx.transaction.findMany.mock.calls[0][0].where).toEqual({
      loanId: 'loan-1', userId: { notIn: ['u1'] }, prepaymentPayment: { is: null },
    });
    expect(ptx.transaction.updateMany).not.toHaveBeenCalled();
  });
});

describe('unlinkedPaymentsAudit', () => {
  it('files one entry under the holding, listing every unlinked row', () => {
    expect(unlinkedPaymentsAudit('u1', 'Loan', 'loan-1', { transactionIds: ['t-1', 't-2'], count: 1 })).toEqual({
      performedByUserId: 'u1',
      action: 'UNLINK_TRANSACTIONS',
      entityType: 'Loan',
      entityId: 'loan-1',
      newValue: { transactionIds: ['t-1', 't-2'], reason: 'Paid by a removed co-owner' },
    });
  });

  it('is null when the owners did not change, or nothing was unlinked', () => {
    expect(unlinkedPaymentsAudit('u1', 'RealEstate', 're-1', undefined)).toBeNull();
    expect(unlinkedPaymentsAudit('u1', 'RealEstate', 're-1', { transactionIds: [], count: 0 })).toBeNull();
  });
});
