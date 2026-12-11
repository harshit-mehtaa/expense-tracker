/**
 * Unit tests for insuranceService.ts.
 *
 * Key test focus:
 * - getPremiumCalendar: groups by day-of-month with null/invalid-day filtering
 * - get80DSummary: self vs parents bucket split, premium frequency multipliers,
 *   25K per-bucket cap, LIFE/TERM policy type exclusion
 *
 * insuranceService uses named import { prisma }.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NOMINATION_FOR_AUDIT } from '../services/nominationAudit';

// insuranceService uses named import { prisma }
vi.mock('../config/prisma', () => {
  const mockPrisma = {
    insurancePolicy: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    user: {
      findFirst: vi.fn(),
    },
  };
  return { default: mockPrisma, prisma: mockPrisma };
});

import { prisma } from '../config/prisma';
import {
  getInsurancePolicies,
  getPremiumCalendar,
  createInsurancePolicy,
  updateInsurancePolicy,
  deleteInsurancePolicy,
  get80DSummary,
  getInsurancePolicyForAudit,
} from '../services/insuranceService';

const policyMock = (prisma as any).insurancePolicy;

const MOCK_POLICY = {
  id: 'pol-1',
  userId: 'u1',
  policyName: 'Health Plan',
  policyType: 'HEALTH',
  insurer: 'LIC',
  premiumAmount: 2000,
  premiumFrequency: 'MONTHLY',
  premiumDueDate: 5,
  sumAssured: 500000,
  isActive: true,
  is80dEligible: true,
  is80cEligible: false,
  isForParents: false,
  assets: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  policyMock.findMany.mockResolvedValue([MOCK_POLICY]);
  policyMock.findFirst.mockResolvedValue(MOCK_POLICY);
  policyMock.create.mockResolvedValue(MOCK_POLICY);
  policyMock.update.mockResolvedValue(MOCK_POLICY);
  policyMock.delete.mockResolvedValue(MOCK_POLICY);
});

// ─────────────────────────────────────────────────────────────────────────────
// getInsurancePolicies
// ─────────────────────────────────────────────────────────────────────────────

describe('getInsurancePolicies', () => {
  it('carries each policy\'s nominees, which now live on the Nominees tab', async () => {
    await getInsurancePolicies(undefined, 'u1', 'MEMBER');
    expect(policyMock.findMany.mock.calls[0][0].include.nomination).toEqual({
      select: {
        status: true,
        nominees: { select: { name: true, sharePercent: true }, orderBy: { position: 'asc' } },
      },
    });
  });

  it('MEMBER: scopes to requesterId, ordered by premiumDueDate', async () => {
    const result = await getInsurancePolicies(undefined, 'u1', 'MEMBER');
    expect(policyMock.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'u1' },
      include: expect.objectContaining({ transactions: expect.any(Object), assets: expect.any(Object) }),
      orderBy: { premiumDueDate: 'asc' },
    }));
    expect(result).toHaveLength(1);
  });

  it('ADMIN with userId: scopes to specified member', async () => {
    await getInsurancePolicies('u2', 'admin-1', 'ADMIN');
    expect(policyMock.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'u2' },
      include: expect.objectContaining({ transactions: expect.any(Object), assets: expect.any(Object) }),
      orderBy: { premiumDueDate: 'asc' },
    }));
  });

  it('ADMIN with undefined userId: family-wide query, includes user name', async () => {
    policyMock.findMany.mockResolvedValueOnce([
      { ...MOCK_POLICY, user: { name: 'Alice' } },
    ]);
    const result = await getInsurancePolicies(undefined, 'admin-1', 'ADMIN');
    const call = policyMock.findMany.mock.calls[0][0];
    expect(call.where).toEqual({ user: { isActive: true, deletedAt: null } });
    expect(call.include).toEqual(expect.objectContaining({
      user: { select: { name: true } },
      transactions: expect.any(Object),
      assets: expect.any(Object),
    }));
    expect((result[0] as any).userName).toBe('Alice');
    expect((result[0] as any).user).toBeUndefined();
  });

  it('include.assets uses a deliberately minimal, exact select shape (no sensitive fields leaked)', async () => {
    await getInsurancePolicies(undefined, 'u1', 'MEMBER');
    const call = policyMock.findMany.mock.calls[0][0];
    expect(call.include.assets).toEqual({
      select: { id: true, name: true, registrationNumber: true, soldAt: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  });

  it('passes through multiple linked assets, including a sold one, unmodified', async () => {
    policyMock.findMany.mockResolvedValueOnce([
      {
        ...MOCK_POLICY,
        assets: [
          { id: 'a-1', name: 'Honda City', registrationNumber: 'KA01AB1234', soldAt: null },
          { id: 'a-2', name: 'Activa', registrationNumber: null, soldAt: new Date('2026-06-01T00:00:00.000Z') },
        ],
      },
    ]);
    const result = await getInsurancePolicies(undefined, 'u1', 'MEMBER');
    expect((result[0] as any).assets).toEqual([
      { id: 'a-1', name: 'Honda City', registrationNumber: 'KA01AB1234', soldAt: null },
      { id: 'a-2', name: 'Activa', registrationNumber: null, soldAt: new Date('2026-06-01T00:00:00.000Z') },
    ]);
  });

  it('ADMIN family-wide: falls back to empty string when user.name is null', async () => {
    policyMock.findMany.mockResolvedValueOnce([
      { ...MOCK_POLICY, user: { name: null } },
    ]);
    const result = await getInsurancePolicies(undefined, 'admin-1', 'ADMIN');
    expect((result[0] as any).userName).toBe('');
  });

  it('adds paid status from the latest linked transaction', async () => {
    policyMock.findMany.mockResolvedValueOnce([
      {
        ...MOCK_POLICY,
        transactions: [
          { id: 'tx-1', amount: 2000, date: new Date('2026-05-01T00:00:00.000Z'), description: 'Premium' },
        ],
      },
    ]);

    const result = await getInsurancePolicies(undefined, 'u1', 'MEMBER');

    expect((result[0] as any).isPaid).toBe(true);
    expect((result[0] as any).lastPaidTransactionId).toBe('tx-1');
    expect((result[0] as any).lastPaidAmount).toBe(2000);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// createInsurancePolicy
// ─────────────────────────────────────────────────────────────────────────────

describe('createInsurancePolicy', () => {
  it('creates policy with userId merged', async () => {
    await createInsurancePolicy('u1', { policyName: 'Test' } as any);
    expect(policyMock.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ policyName: 'Test', userId: 'u1' }),
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// updateInsurancePolicy
// ─────────────────────────────────────────────────────────────────────────────

describe('updateInsurancePolicy', () => {
  it('updates policy when found', async () => {
    await updateInsurancePolicy('u1', 'pol-1', { premiumAmount: 2500 });
    expect(policyMock.update).toHaveBeenCalledWith({
      where: { id: 'pol-1' },
      data: { premiumAmount: 2500 },
    });
  });

  it('throws NotFound when policy does not exist', async () => {
    policyMock.findFirst.mockResolvedValue(null);
    await expect(updateInsurancePolicy('u1', 'pol-x', {})).rejects.toThrow(/not found/i);
  });

  it('blocks changing policyType away from VEHICLE while a vehicle asset still links to it', async () => {
    policyMock.findFirst.mockResolvedValue({ ...MOCK_POLICY, policyType: 'VEHICLE', assets: [{ id: 'a-1' }] });
    await expect(
      updateInsurancePolicy('u1', 'pol-1', { policyType: 'HEALTH' } as never),
    ).rejects.toThrow(/linked to 1 vehicle/i);
    expect(policyMock.update).not.toHaveBeenCalled();
  });

  it('allows changing policyType away from VEHICLE once nothing links to it', async () => {
    policyMock.findFirst.mockResolvedValue({ ...MOCK_POLICY, policyType: 'VEHICLE', assets: [] });
    await updateInsurancePolicy('u1', 'pol-1', { policyType: 'HEALTH' } as never);
    expect(policyMock.update).toHaveBeenCalled();
  });

  it('allows an unrelated field update on a linked VEHICLE policy without touching policyType', async () => {
    policyMock.findFirst.mockResolvedValue({ ...MOCK_POLICY, policyType: 'VEHICLE', assets: [{ id: 'a-1' }] });
    await updateInsurancePolicy('u1', 'pol-1', { premiumAmount: 3000 } as never);
    expect(policyMock.update).toHaveBeenCalledWith({ where: { id: 'pol-1' }, data: { premiumAmount: 3000 } });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// deleteInsurancePolicy
// ─────────────────────────────────────────────────────────────────────────────

describe('deleteInsurancePolicy', () => {
  it('deletes policy when found', async () => {
    await deleteInsurancePolicy('u1', 'pol-1');
    expect(policyMock.delete).toHaveBeenCalledWith({ where: { id: 'pol-1' } });
  });

  it('throws NotFound when policy does not exist', async () => {
    policyMock.findFirst.mockResolvedValue(null);
    await expect(deleteInsurancePolicy('u1', 'pol-x')).rejects.toThrow(/not found/i);
  });
});

describe('getInsurancePolicyForAudit', () => {
  it('scopes to the requester for MEMBER', async () => {
    policyMock.findFirst.mockResolvedValue(MOCK_POLICY);
    const result = await getInsurancePolicyForAudit('u1', 'pol-1', 'MEMBER');
    expect(policyMock.findFirst).toHaveBeenCalledWith({ where: { id: 'pol-1', userId: 'u1' }, include: NOMINATION_FOR_AUDIT });
    expect(result).toBe(MOCK_POLICY);
  });

  it('drops the owner filter for ADMIN', async () => {
    await getInsurancePolicyForAudit('admin-1', 'pol-1', 'ADMIN');
    expect(policyMock.findFirst).toHaveBeenCalledWith({ where: { id: 'pol-1' }, include: NOMINATION_FOR_AUDIT });
  });

  it('returns null when not found', async () => {
    policyMock.findFirst.mockResolvedValue(null);
    const result = await getInsurancePolicyForAudit('u1', 'nonexistent');
    expect(result).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getPremiumCalendar
// ─────────────────────────────────────────────────────────────────────────────

describe('getPremiumCalendar', () => {
  it('groups policies by day-of-month with zero-padded keys', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, id: 'p1', premiumDueDate: 5 },
      { ...MOCK_POLICY, id: 'p2', premiumDueDate: 15 },
      { ...MOCK_POLICY, id: 'p3', premiumDueDate: 5 }, // same day as p1
    ]);
    const result = await getPremiumCalendar('u1');
    expect(result['05']).toHaveLength(2);
    expect(result['15']).toHaveLength(1);
    expect(Object.keys(result)).toHaveLength(2);
  });

  it('single-digit day is zero-padded (day 3 → "03")', async () => {
    policyMock.findMany.mockResolvedValue([{ ...MOCK_POLICY, premiumDueDate: 3 }]);
    const result = await getPremiumCalendar('u1');
    expect(result['03']).toBeDefined();
    expect(result['3']).toBeUndefined();
  });

  it('skips entries with null premiumDueDate', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, id: 'p1', premiumDueDate: null },
      { ...MOCK_POLICY, id: 'p2', premiumDueDate: 10 },
    ]);
    const result = await getPremiumCalendar('u1');
    expect(Object.keys(result)).toHaveLength(1);
    expect(result['10']).toBeDefined();
  });

  it('skips entries with invalid day (< 1 or > 31)', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, id: 'p1', premiumDueDate: 0 },   // < 1: invalid
      { ...MOCK_POLICY, id: 'p2', premiumDueDate: 32 },  // > 31: invalid
      { ...MOCK_POLICY, id: 'p3', premiumDueDate: 1 },   // valid
    ]);
    const result = await getPremiumCalendar('u1');
    expect(Object.keys(result)).toHaveLength(1);
    expect(result['01']).toBeDefined();
  });

  it('returns empty object when no policies', async () => {
    policyMock.findMany.mockResolvedValue([]);
    const result = await getPremiumCalendar('u1');
    expect(result).toEqual({});
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// get80DSummary
// ─────────────────────────────────────────────────────────────────────────────

describe('get80DSummary', () => {
  it('only queries is80dEligible policies', async () => {
    policyMock.findMany.mockResolvedValue([]);
    await get80DSummary('u1', 'u1', 'MEMBER');
    expect(policyMock.findMany).toHaveBeenCalledWith({
      where: { userId: 'u1', is80dEligible: true },
    });
  });

  it('ADMIN role: scopes query to provided userId (not requesterId)', async () => {
    policyMock.findMany.mockResolvedValue([]);
    await get80DSummary('u2', 'admin-1', 'ADMIN');
    expect(policyMock.findMany).toHaveBeenCalledWith({
      where: { userId: 'u2', is80dEligible: true },
    });
  });

  it('MONTHLY frequency: multiplies premiumAmount by 12', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, premiumAmount: 1000, premiumFrequency: 'MONTHLY', isForParents: false },
    ]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    expect(result.selfFamily.paid).toBe(12000);
  });

  it('QUARTERLY frequency: multiplies by 4', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, premiumAmount: 3000, premiumFrequency: 'QUARTERLY', isForParents: false },
    ]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    expect(result.selfFamily.paid).toBe(12000);
  });

  it('HALF_YEARLY frequency: multiplies by 2', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, premiumAmount: 6000, premiumFrequency: 'HALF_YEARLY', isForParents: false },
    ]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    expect(result.selfFamily.paid).toBe(12000);
  });

  it('YEARLY frequency: uses amount as-is', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, premiumAmount: 12000, premiumFrequency: 'YEARLY', isForParents: false },
    ]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    expect(result.selfFamily.paid).toBe(12000);
  });

  it('splits self vs parents into separate buckets', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, id: 'p1', premiumAmount: 10000, premiumFrequency: 'YEARLY', isForParents: false },
      { ...MOCK_POLICY, id: 'p2', premiumAmount: 8000, premiumFrequency: 'YEARLY', isForParents: true },
    ]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    expect(result.selfFamily.paid).toBe(10000);
    expect(result.parents.paid).toBe(8000);
    expect(result.total).toBe(18000);
  });

  it('caps self-family deductible at ₹25,000', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, premiumAmount: 30000, premiumFrequency: 'YEARLY', isForParents: false },
    ]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    expect(result.selfFamily.paid).toBe(30000);
    expect(result.selfFamily.deductible).toBe(25000); // capped
    expect(result.total).toBe(25000);
  });

  it('caps parents deductible at ₹25,000', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, premiumAmount: 30000, premiumFrequency: 'YEARLY', isForParents: true },
    ]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    expect(result.parents.deductible).toBe(25000); // capped
  });

  it('includes SUPER_TOP_UP and CRITICAL_ILLNESS policy types in deductible', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, policyType: 'SUPER_TOP_UP',      premiumAmount: 5000, premiumFrequency: 'YEARLY', isForParents: false },
      { ...MOCK_POLICY, policyType: 'CRITICAL_ILLNESS',  premiumAmount: 3000, premiumFrequency: 'YEARLY', isForParents: false },
    ]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    expect(result.selfFamily.paid).toBe(8000);
    expect(result.total).toBe(8000);
  });

  it('excludes LIFE and TERM policy types from deductible calculation', async () => {
    policyMock.findMany.mockResolvedValue([
      { ...MOCK_POLICY, policyType: 'LIFE',  premiumAmount: 20000, premiumFrequency: 'YEARLY', isForParents: false },
      { ...MOCK_POLICY, policyType: 'TERM',  premiumAmount: 10000, premiumFrequency: 'YEARLY', isForParents: false },
      { ...MOCK_POLICY, policyType: 'HEALTH',premiumAmount: 5000,  premiumFrequency: 'YEARLY', isForParents: false },
    ]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    // Only HEALTH counts
    expect(result.selfFamily.paid).toBe(5000);
    expect(result.total).toBe(5000);
  });

  it('returns zero totals when no eligible policies', async () => {
    policyMock.findMany.mockResolvedValue([]);
    const result = await get80DSummary('u1', 'u1', 'MEMBER');
    expect(result.total).toBe(0);
    expect(result.selfFamily.paid).toBe(0);
    expect(result.parents.paid).toBe(0);
  });
});
