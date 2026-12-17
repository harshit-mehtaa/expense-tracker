import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/prisma', () => {
  const prisma = {
    taxProfile: { findMany: vi.fn() },
    transaction: { aggregate: vi.fn(), groupBy: vi.fn() },
  };
  return { default: prisma, prisma };
});

import prisma from '../config/prisma';
import {
  advanceTaxMatchClause,
  getAdvanceTaxTotalsByUser,
  getFamilyAdvanceTaxTotal,
  getLinkedAdvanceTaxForUser,
  reconcileAdvanceTax,
} from '../utils/advanceTax';

const db = prisma as any;

beforeEach(() => {
  vi.clearAllMocks();
  db.taxProfile.findMany.mockResolvedValue([]);
  db.transaction.aggregate.mockResolvedValue({ _sum: { amount: null } });
  db.transaction.groupBy.mockResolvedValue([]);
});

describe('reconcileAdvanceTax', () => {
  it('picks Math.max(manual, linked) to avoid double counting and clamps negatives to 0', () => {
    expect(reconcileAdvanceTax(72000, 72000)).toEqual({ manual: 72000, linked: 72000, effective: 72000 });
    expect(reconcileAdvanceTax(24000, 96000)).toEqual({ manual: 24000, linked: 96000, effective: 96000 });
    expect(reconcileAdvanceTax(80000, 30000)).toEqual({ manual: 80000, linked: 30000, effective: 80000 });
    expect(reconcileAdvanceTax(-5, -10)).toEqual({ manual: 0, linked: 0, effective: 0 });
  });
});

describe('advanceTaxMatchClause', () => {
  it('matches explicit advanceTaxFy OR unlinked EXPENSE rows categorized under Advance Tax in FY bounds', () => {
    const clause = advanceTaxMatchClause('2026-27');
    expect(clause.OR).toEqual([
      { advanceTaxFy: '2026-27' },
      expect.objectContaining({
        advanceTaxFy: null,
        type: 'EXPENSE',
        transferPairId: null,
        loanId: null,
        insurancePolicyId: null,
        subscriptionId: null,
        sipTransactionId: null,
        refunds: { none: { deletedAt: null } },
        category: {
          OR: [
            { name: { equals: 'Advance Tax', mode: 'insensitive' } },
            { parent: { name: { equals: 'Advance Tax', mode: 'insensitive' } } },
          ],
        },
      }),
    ]);
  });
});

describe('getLinkedAdvanceTaxForUser', () => {
  it('sums live EXPENSE transactions tagged or categorized as advance tax for one user', async () => {
    db.transaction.aggregate.mockResolvedValueOnce({ _sum: { amount: '48500.50' } });
    await expect(getLinkedAdvanceTaxForUser('u1', '2026-27')).resolves.toBe(48500.5);
    expect(db.transaction.aggregate).toHaveBeenCalledWith({
      where: {
        userId: 'u1',
        deletedAt: null,
        type: 'EXPENSE',
        transferPairId: null,
        ...advanceTaxMatchClause('2026-27'),
      },
      _sum: { amount: true },
    });
  });

  it('returns 0 when no linked transactions exist', async () => {
    await expect(getLinkedAdvanceTaxForUser('u1', '2026-27')).resolves.toBe(0);
  });
});

describe('getAdvanceTaxTotalsByUser & getFamilyAdvanceTaxTotal', () => {
  it('reconciles per user BEFORE summing family totals', async () => {
    db.taxProfile.findMany.mockResolvedValue([
      { userId: 'u1', taxPaidAdvance: '50000' },
      { userId: 'u2', taxPaidAdvance: null },
      { userId: 'u3', taxPaidAdvance: '20000' },
    ]);
    db.transaction.groupBy.mockResolvedValue([
      { userId: 'u2', _sum: { amount: '30000' } },
      { userId: 'u3', _sum: { amount: '45000' } },
      { userId: 'u4', _sum: { amount: null } },
    ]);

    const map = await getAdvanceTaxTotalsByUser('2026-27');
    expect(map.get('u1')).toEqual({ manual: 50000, linked: 0, effective: 50000 });
    expect(map.get('u2')).toEqual({ manual: 0, linked: 30000, effective: 30000 });
    expect(map.get('u3')).toEqual({ manual: 20000, linked: 45000, effective: 45000 });
    expect(map.get('u4')).toEqual({ manual: 0, linked: 0, effective: 0 });

    // Family total is 50k + 30k + 45k = 125k (NOT max(70k, 75k) = 75k)
    await expect(getFamilyAdvanceTaxTotal('2026-27')).resolves.toBe(125000);
  });

  it('scopes queries when userId is provided', async () => {
    db.taxProfile.findMany.mockResolvedValue([{ userId: 'u1', taxPaidAdvance: '10000' }]);
    db.transaction.groupBy.mockResolvedValue([{ userId: 'u1', _sum: { amount: '25000' } }]);
    await expect(getFamilyAdvanceTaxTotal('2026-27', 'u1')).resolves.toBe(25000);
    expect(db.taxProfile.findMany).toHaveBeenCalledWith({
      where: { userId: 'u1', fyYear: '2026-27' },
      select: { userId: true, taxPaidAdvance: true },
    });
  });
});
