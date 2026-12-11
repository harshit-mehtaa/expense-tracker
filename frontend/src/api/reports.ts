import api from '@/lib/api';
import type { MonthlySpendRow, ReportBudget } from '@/lib/reportMaths';

/**
 * GET /reports/spending-by-month: net spending per member × category × FY month, ids
 * only. One request behind Reports' category-by-month table, budget running total and
 * per-member split (rather than twelve /spending-by-category?month= calls).
 */
export async function fetchSpendingByMonth(fy: string, targetUserId?: string): Promise<MonthlySpendRow[]> {
  const params: Record<string, string> = { fy };
  if (targetUserId) params.targetUserId = targetUserId;
  const res = await api.get<{ data: { fy: string; rows: MonthlySpendRow[] } }>('/reports/spending-by-month', { params });
  return res.data.data.rows;
}

/** GET /budgets, the budgets themselves (amounts are Decimal strings). */
export async function fetchBudgets(targetUserId?: string): Promise<ReportBudget[]> {
  const res = await api.get<{ data: ReportBudget[] }>('/budgets', { params: targetUserId ? { targetUserId } : {} });
  return res.data.data;
}
