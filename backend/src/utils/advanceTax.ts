import { TransactionType, type Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import { getFYRange } from './financialYear';
import { roundPaise } from './refundReporting';
import { notInvested } from './transactionLinks';

export const ADVANCE_TAX_CATEGORY_NAME = 'Advance Tax';

export interface AdvanceTaxTotals {
  /** Advance tax entered manually on TaxProfile.taxPaidAdvance. */
  manual: number;
  /** Sum of live EXPENSE transactions tagged or categorized as advance tax for this FY. */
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
 * Unlinked EXPENSE rows categorized under "Advance Tax" (case-insensitive, directly or
 * via parent category), excluding transfers, refunds/refunded rows, and rows already
 * tied to another link — matching `advanceTaxLinkBlocker`.
 */
export function advanceTaxCategoryWhere(): Prisma.TransactionWhereInput {
  return {
    advanceTaxFy: null,
    type: TransactionType.EXPENSE,
    transferPairId: null,
    loanId: null,
    insurancePolicyId: null,
    subscriptionId: null,
    sipTransactionId: null,
    ...notInvested(),
    refunds: { none: { deletedAt: null } },
    category: {
      OR: [
        { name: { equals: ADVANCE_TAX_CATEGORY_NAME, mode: 'insensitive' } },
        { parent: { name: { equals: ADVANCE_TAX_CATEGORY_NAME, mode: 'insensitive' } } },
      ],
    },
  };
}

/**
 * Matches EXPENSE transactions that count as advance tax for `fy`:
 * 1. Explicitly tagged (`advanceTaxFy = fy`) — supports uncategorized rows and cross-FY
 *    overrides (e.g. a late payment belonging to the prior FY).
 * 2. Otherwise (`advanceTaxFy: null`), dated inside `fy`'s IST range and categorized
 *    under "Advance Tax". Requiring `advanceTaxFy: null` prevents double-counting when an
 *    "Advance Tax"-categorized row is explicitly re-assigned to another FY.
 */
export function advanceTaxMatchClause(fy: string): Prisma.TransactionWhereInput {
  const { start, end } = getFYRange(fy);
  return {
    OR: [
      { advanceTaxFy: fy },
      { ...advanceTaxCategoryWhere(), date: { gte: start, lte: end } },
    ],
  };
}

/**
 * Sum of live EXPENSE transactions counting as advance tax for one `(userId, fy)` —
 * both explicitly tagged rows and expenses categorized under "Advance Tax" in that FY.
 */
export async function getLinkedAdvanceTaxForUser(userId: string, fy: string): Promise<number> {
  const agg = await prisma.transaction.aggregate({
    where: {
      userId,
      deletedAt: null,
      type: TransactionType.EXPENSE,
      transferPairId: null,
      ...advanceTaxMatchClause(fy),
    },
    _sum: { amount: true },
  });
  return roundPaise(Number(agg._sum.amount ?? 0));
}

/**
 * Per-user advance tax totals for an Indian FY (`userId` omitted = whole family).
 * Reconciles `Math.max(manual, linked)` per user BEFORE any family sum, so one member's
 * manual figure and another member's linked/categorized debits always add cleanly.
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
        ...advanceTaxMatchClause(fy),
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
