import { TransactionType } from '@prisma/client';
import prisma from '../config/prisma';
import { roundPaise } from './refundReporting';

export interface AdvanceTaxTotals {
  /** Advance tax entered manually on TaxProfile.taxPaidAdvance. */
  manual: number;
  /** Sum of live EXPENSE transactions linked to this FY via Transaction.advanceTaxFy. */
  linked: number;
  /** Reconciled total: Math.max(manual, linked) — avoids double-counting (same rule as 80C). */
  effective: number;
}

/** Pure per-user reconciliation: the higher of manual entry and linked bank debits wins. */
export function reconcileAdvanceTax(manual: number, linked: number): AdvanceTaxTotals {
  const m = roundPaise(Math.max(manual, 0));
  const l = roundPaise(Math.max(linked, 0));
  return { manual: m, linked: l, effective: roundPaise(Math.max(m, l)) };
}

/**
 * Sum of live EXPENSE transactions marked as advance tax for one `(userId, fy)`.
 * Keyed on `advanceTaxFy` (not transaction `date`), so a challan tagged for a given FY
 * counts against that FY regardless of which calendar date the debit settled.
 */
export async function getLinkedAdvanceTaxForUser(userId: string, fy: string): Promise<number> {
  const agg = await prisma.transaction.aggregate({
    where: {
      userId,
      deletedAt: null,
      type: TransactionType.EXPENSE,
      transferPairId: null,
      advanceTaxFy: fy,
    },
    _sum: { amount: true },
  });
  return roundPaise(Number(agg._sum.amount ?? 0));
}

/**
 * Per-user advance tax totals for an Indian FY (`userId` omitted = whole family).
 * Reconciles `Math.max(manual, linked)` per user BEFORE any family sum, so one member's
 * manual figure and another member's linked debits always add cleanly.
 */
export async function getAdvanceTaxTotalsByUser(
  fy: string,
  userId?: string,
): Promise<Map<string, AdvanceTaxTotals>> {
  const userFilter = userId ? { userId } : {};
  const [profiles, linkedRows] = await Promise.all([
    prisma.taxProfile.findMany({
      where: { ...userFilter, fyYear: fy },
      select: { userId: true, taxPaidAdvance: true },
    }),
    prisma.transaction.groupBy({
      by: ['userId'],
      where: {
        ...userFilter,
        deletedAt: null,
        type: TransactionType.EXPENSE,
        transferPairId: null,
        advanceTaxFy: fy,
      },
      _sum: { amount: true },
    }),
  ]);

  const manualByUser = new Map<string, number>();
  for (const p of profiles) manualByUser.set(p.userId, Number(p.taxPaidAdvance ?? 0));
  const linkedByUser = new Map<string, number>();
  for (const row of linkedRows) linkedByUser.set(row.userId, Number(row._sum.amount ?? 0));

  const userIds = new Set([...manualByUser.keys(), ...linkedByUser.keys()]);
  const out = new Map<string, AdvanceTaxTotals>();
  for (const id of userIds) {
    out.set(id, reconcileAdvanceTax(manualByUser.get(id) ?? 0, linkedByUser.get(id) ?? 0));
  }
  return out;
}

/** Sum of per-user effective advance tax for an FY (`userId` omitted = whole family). */
export async function getFamilyAdvanceTaxTotal(fy: string, userId?: string): Promise<number> {
  const map = await getAdvanceTaxTotalsByUser(fy, userId);
  let total = 0;
  for (const entry of map.values()) total += entry.effective;
  return roundPaise(total);
}
