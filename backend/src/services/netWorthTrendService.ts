import prisma from '../config/prisma';
import { getFYRange, shiftMonthKey } from '../utils/financialYear';
import { istDateKey, roundPaise } from '../utils/refundReporting';
import { computeNetWorthStatement } from './dashboardService';

/** A value assembled from monthly snapshots; `complete` is false when a member's figure
 *  was carried forward from an earlier month or is missing altogether. */
export interface TrendValue {
  value: number;
  complete: boolean;
}

/**
 * Net worth month by month across a financial year, from the monthly snapshots, plus
 * today's live figure and how far it has moved since this month and the FY began.
 *
 * A family figure is the members' snapshots summed. Members do not all record a
 * snapshot every month, so a member without one for a month counts at their last
 * earlier value, and that month is marked incomplete rather than left out or shown as
 * exact. The current month is today's live statement, never a snapshot.
 */
export async function getNetWorthTrend(
  userId: string,
  requesterRole: string,
  fy: string,
  targetUserId?: string,
  now: Date = new Date(),
) {
  const effectiveUserId = requesterRole === 'ADMIN' ? targetUserId : userId;
  const members = effectiveUserId
    ? [effectiveUserId]
    : (await prisma.user.findMany({ where: { deletedAt: null }, select: { id: true } })).map((u) => u.id);

  const fyRange = getFYRange(fy);
  const [snapshots, statement] = await Promise.all([
    prisma.netWorthSnapshot.findMany({
      where: { userId: { in: members }, snapshotDate: { lte: fyRange.end }, netWorth: { not: null } },
      orderBy: { snapshotDate: 'asc' },
      select: { userId: true, snapshotDate: true, netWorth: true },
    }),
    computeNetWorthStatement(effectiveUserId),
  ]);

  // Each member's snapshots as (month, value), oldest first.
  const history = new Map<string, Array<{ month: string; value: number }>>(members.map((id) => [id, []]));
  for (const s of snapshots) {
    history.get(s.userId)?.push({ month: istDateKey(s.snapshotDate).slice(0, 7), value: Number(s.netWorth) });
  }

  /** The family figure for `month` (inclusive: that month's snapshot, else the latest
   *  before it) or as it stood before `month` began (exclusive). */
  const asOf = (month: string, inclusive: boolean): TrendValue | null => {
    let total = 0;
    let found = 0;
    let complete = true;
    for (const id of members) {
      const rows = history.get(id)!;
      let last: { month: string; value: number } | undefined;
      for (const r of rows) {
        if (inclusive ? r.month <= month : r.month < month) last = r;
        else break;
      }
      if (!last) { complete = false; continue; }
      total += last.value;
      found += 1;
      if (inclusive && last.month !== month) complete = false;
    }
    return found ? { value: roundPaise(total), complete } : null;
  };

  const today = roundPaise(statement.netWorth);
  const thisMonth = istDateKey(now).slice(0, 7);
  const fyStartMonth = `${parseInt(fy, 10)}-04`;

  const points: Array<{ month: string; netWorth: number | null; complete: boolean }> = [];
  for (let i = 0; i < 12; i++) {
    const month = shiftMonthKey(fyStartMonth, i);
    if (month > thisMonth) break;
    if (month === thisMonth) {
      points.push({ month, netWorth: today, complete: true });
      continue;
    }
    const v = asOf(month, true);
    points.push({ month, netWorth: v?.value ?? null, complete: v?.complete ?? false });
  }

  const since = (anchor: TrendValue | null) =>
    anchor ? { change: roundPaise(today - anchor.value), complete: anchor.complete } : null;

  return {
    fy,
    points,
    today,
    sinceMonthStart: since(asOf(thisMonth, false)),
    sinceFyStart: since(asOf(fyStartMonth, false)),
  };
}
