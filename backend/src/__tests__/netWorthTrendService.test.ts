/**
 * Unit tests for netWorthTrendService.ts: Home's net-worth trend and deltas.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mock = { user: { findMany: vi.fn() }, netWorthSnapshot: { findMany: vi.fn() } };
  return { default: mock, prisma: mock };
});
vi.mock('../services/dashboardService', () => ({ computeNetWorthStatement: vi.fn() }));

import prisma from '../config/prisma';
import { computeNetWorthStatement } from '../services/dashboardService';
import { getNetWorthTrend } from '../services/netWorthTrendService';
import { getFYRange } from '../utils/financialYear';

const db = prisma as any;
const statement = computeNetWorthStatement as ReturnType<typeof vi.fn>;
const NOW = new Date('2026-07-10T06:00:00Z'); // July of FY 2026-27

/** A snapshot dated the first of `month` at IST midnight, as upsertNetWorthSnapshot keys it. */
const snap = (userId: string, month: string, netWorth: number | string) => {
  const [y, m] = month.split('-').map(Number);
  return { userId, snapshotDate: new Date(Date.UTC(y, m - 1, 1) - 330 * 60 * 1000), netWorth };
};

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
  db.netWorthSnapshot.findMany.mockResolvedValue([]);
  statement.mockResolvedValue({ netWorth: 1000 });
});

describe('getNetWorthTrend', () => {
  it('sums members per month, carrying a missing month forward and flagging it', async () => {
    db.netWorthSnapshot.findMany.mockResolvedValue([
      snap('a', '2026-02', 100),
      snap('b', '2026-03', 50),
      snap('a', '2026-04', 200),
      snap('b', '2026-04', '60.5'),
      snap('a', '2026-05', 210), // b skips May
      snap('a', '2026-06', 220),
      snap('b', '2026-06', 70),
    ]);

    const out = await getNetWorthTrend('admin', 'ADMIN', '2026-27', undefined, NOW);

    expect(out.points).toEqual([
      { month: '2026-04', netWorth: 260.5, complete: true },
      { month: '2026-05', netWorth: 270.5, complete: false }, // b carried from April
      { month: '2026-06', netWorth: 290, complete: true },
      { month: '2026-07', netWorth: 1000, complete: true }, // live, not a snapshot
    ]);
    expect(out.today).toBe(1000);
    // No July snapshot yet: "1 July" falls back to June's, flagged. 1 April is April's.
    expect(out.sinceMonthStart).toEqual({ change: 710, complete: false });
    expect(out.sinceFyStart).toEqual({ change: 739.5, complete: true });
    expect(statement).toHaveBeenCalledWith(undefined);
    // Every member the live family statement counts, deleted ones included.
    expect(db.user.findMany).toHaveBeenCalledWith({ select: { id: true } });
    expect(db.netWorthSnapshot.findMany.mock.calls[0][0].where).toEqual({
      userId: { in: ['a', 'b'] }, snapshotDate: { lte: getFYRange('2026-27').end }, netWorth: { not: null },
    });
  });

  it('measures "since 1 <month>" from the snapshot taken that month, not the month before', async () => {
    db.netWorthSnapshot.findMany.mockResolvedValue([
      snap('a', '2026-06', 220), snap('b', '2026-06', 70),
      snap('a', '2026-07', 900), snap('b', '2026-07', 80), // taken on the first Home visit in July
    ]);
    const out = await getNetWorthTrend('admin', 'ADMIN', '2026-27', undefined, NOW);
    expect(out.sinceMonthStart).toEqual({ change: 20, complete: true });
  });

  it('marks a month incomplete when a member has no snapshot yet, and anchors partially', async () => {
    db.netWorthSnapshot.findMany.mockResolvedValue([snap('a', '2026-05', 300)]);
    const out = await getNetWorthTrend('admin', 'ADMIN', '2026-27', undefined, NOW);
    expect(out.points[0]).toEqual({ month: '2026-04', netWorth: null, complete: false });
    expect(out.points[1]).toEqual({ month: '2026-05', netWorth: 300, complete: false });
    expect(out.sinceMonthStart).toEqual({ change: 700, complete: false });
    expect(out.sinceFyStart).toBeNull(); // nobody had a snapshot before April
  });

  it('a past FY lists all twelve months', async () => {
    const out = await getNetWorthTrend('m1', 'MEMBER', '2025-26', 'ignored', NOW);
    expect(out.points.map((p) => p.month)).toEqual([
      '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09',
      '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03',
    ]);
    // No "this month" inside a past FY to measure from.
    expect(out.sinceMonthStart).toBeNull();
    // A member sees only themselves, and no user lookup is needed.
    expect(db.user.findMany).not.toHaveBeenCalled();
    expect(statement).toHaveBeenCalledWith('m1');
  });

  it('a future FY has no points yet', async () => {
    const out = await getNetWorthTrend('admin', 'ADMIN', '2027-28', 'b', NOW);
    expect(out.points).toEqual([]);
    expect(out.sinceMonthStart).toBeNull();
    expect(db.netWorthSnapshot.findMany.mock.calls[0][0].where.userId).toEqual({ in: ['b'] });
  });

  it('ignores a snapshot from outside the scope and defaults the clock', async () => {
    db.netWorthSnapshot.findMany.mockResolvedValue([snap('zz', '2020-01', 5)]);
    const out = await getNetWorthTrend('m1', 'MEMBER', '2020-21');
    expect(out.points.every((p) => p.netWorth === null)).toBe(true);
  });
});
