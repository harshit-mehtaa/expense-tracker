/**
 * utils/holderLinks: the lock that orders an owners rewrite against the link paths, the
 * unlink of a removed co-owner's payments, and its audit entry.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  lockHoldingKeyShare, lockSharedHolding, unlinkPaymentsOfFormerHolders, unlinkedPaymentsAudit,
} from '../utils/holderLinks';
import { renderRawSql } from './helpers/rawSql';

function fakeClient(
  rows: { id: string; deletedAt: Date | null }[] = [],
  rules: { id: string }[] = [],
) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([]),
    transaction: {
      findMany: vi.fn().mockResolvedValue(rows),
      updateMany: vi.fn().mockResolvedValue({ count: rows.length }),
    },
    recurringRule: {
      findMany: vi.fn().mockResolvedValue(rules),
      updateMany: vi.fn().mockResolvedValue({ count: rules.length }),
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

  it.each([
    ['INVESTMENT', 'SELECT id FROM "Investment" WHERE id = $1 FOR KEY SHARE'],
    ['FIXED_DEPOSIT', 'SELECT id FROM "FixedDeposit" WHERE id = $1 FOR KEY SHARE'],
    ['RECURRING_DEPOSIT', 'SELECT id FROM "RecurringDeposit" WHERE id = $1 FOR KEY SHARE'],
    ['GOLD', 'SELECT id FROM "GoldHolding" WHERE id = $1 FOR KEY SHARE'],
    ['REAL_ESTATE', 'SELECT id FROM "RealEstate" WHERE id = $1 FOR KEY SHARE'],
  ] as const)('lockHoldingKeyShare locks %s FOR KEY SHARE with bound id', async (kind, sql) => {
    const ptx = fakeClient();
    await lockHoldingKeyShare(ptx as never, kind, 'h-1');
    expect(renderRawSql(ptx.$queryRaw.mock.calls[0])).toEqual({ sql, values: ['h-1'] });
  });
});

describe('unlinkPaymentsOfFormerHolders', () => {
  it('clears realEstateId on payments and recurring rules by members outside the holders', async () => {
    const ptx = fakeClient(
      [{ id: 't-1', deletedAt: null }, { id: 't-2', deletedAt: new Date() }],
      [{ id: 'rr-1' }],
    );
    const result = await unlinkPaymentsOfFormerHolders(ptx as never, 'RealEstate', 're-1', ['u1', 'u2', 'u1']);
    expect(ptx.transaction.findMany).toHaveBeenCalledWith({
      where: { realEstateId: 're-1', userId: { notIn: ['u1', 'u2'] } },
      select: { id: true, deletedAt: true },
    });
    expect(ptx.transaction.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['t-1', 't-2'] } },
      data: { realEstateId: null, updatedAt: expect.any(Date) },
    });
    expect(ptx.recurringRule.findMany).toHaveBeenCalledWith({
      where: { realEstateId: 're-1', userId: { notIn: ['u1', 'u2'] } },
      select: { id: true },
    });
    expect(ptx.recurringRule.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['rr-1'] } },
      data: { realEstateId: null, updatedAt: expect.any(Date) },
    });
    expect(result).toEqual({
      transactionIds: ['t-1', 't-2'], count: 1, recurringRuleIds: ['rr-1'], recurringRuleCount: 1,
    });
  });

  it('unlinks recurring rules for RealEstate even when 0 transactions were linked', async () => {
    const ptx = fakeClient([], [{ id: 'rr-1' }, { id: 'rr-2' }]);
    const result = await unlinkPaymentsOfFormerHolders(ptx as never, 'RealEstate', 're-1', ['u1']);
    expect(ptx.transaction.updateMany).not.toHaveBeenCalled();
    expect(ptx.recurringRule.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['rr-1', 'rr-2'] } },
      data: { realEstateId: null, updatedAt: expect.any(Date) },
    });
    expect(result).toEqual({ transactionIds: [], count: 0, recurringRuleIds: ['rr-1', 'rr-2'], recurringRuleCount: 2 });
  });

  it('keeps a loan prepayment\'s own payment, and writes nothing when no payment is affected', async () => {
    const ptx = fakeClient([]);
    expect(await unlinkPaymentsOfFormerHolders(ptx as never, 'Loan', 'loan-1', ['u1'])).toEqual({ transactionIds: [], count: 0 });
    expect(ptx.transaction.findMany.mock.calls[0][0].where).toEqual({
      loanId: 'loan-1', userId: { notIn: ['u1'] }, prepaymentPayment: { is: null },
    });
    expect(ptx.transaction.updateMany).not.toHaveBeenCalled();
    expect(ptx.recurringRule.findMany).not.toHaveBeenCalled();
  });
});

describe('unlinkedPaymentsAudit', () => {
  it('files one entry under the holding, listing every unlinked row (and recurringRuleIds when present)', () => {
    expect(unlinkedPaymentsAudit('u1', 'Loan', 'loan-1', { transactionIds: ['t-1', 't-2'], count: 1 })).toEqual({
      performedByUserId: 'u1',
      action: 'UNLINK_TRANSACTIONS',
      entityType: 'Loan',
      entityId: 'loan-1',
      newValue: { transactionIds: ['t-1', 't-2'], reason: 'Paid by a removed co-owner' },
    });

    expect(unlinkedPaymentsAudit('u1', 'RealEstate', 're-1', {
      transactionIds: [], count: 0, recurringRuleIds: ['rr-1'], recurringRuleCount: 1,
    })).toEqual({
      performedByUserId: 'u1',
      action: 'UNLINK_TRANSACTIONS',
      entityType: 'RealEstate',
      entityId: 're-1',
      newValue: { transactionIds: [], recurringRuleIds: ['rr-1'], reason: 'Paid by a removed co-owner' },
    });
  });

  it('is null when the owners did not change, or nothing was unlinked', () => {
    expect(unlinkedPaymentsAudit('u1', 'RealEstate', 're-1', undefined)).toBeNull();
    expect(unlinkedPaymentsAudit('u1', 'RealEstate', 're-1', { transactionIds: [], count: 0, recurringRuleIds: [], recurringRuleCount: 0 })).toBeNull();
  });
});
