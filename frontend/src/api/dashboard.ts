import type { AssetLinkKind } from '@/lib/assetLinks';
import api from '@/lib/api';

export interface DashboardSummary {
  fyYear: string;
  netWorth: number;
  /** Absent when there's no comparable snapshot before this FY (new user, or
   *  family-wide view, where no per-family snapshot concept exists). */
  netWorthChange?: number;
  netWorthChangePct?: number;
  totalIncome: number;
  totalExpense: number;
  savingsRate: number;
  totalAssets: number;
  totalLiabilities: number;
}

export interface CashflowMonth {
  month: string;
  monthIndex: number;
  year: number;
  income: number;
  expense: number;
  net: number;
}

export interface UpcomingAlert {
  type:
    | 'EMI' | 'SIP' | 'INSURANCE_PREMIUM' | 'FD_MATURITY' | 'RD_MATURITY'
    | 'ADVANCE_TAX' | 'BUDGET_ALERT' | 'SUBSCRIPTION_TRIAL' | 'SUBSCRIPTION_RENEWAL'
    | 'RECURRING_INCOME' | 'RECURRING_EXPENSE';
  title: string;
  amount?: number;
  dueDate: string;
  daysUntilDue: number;
  entityId: string;
  utilized?: number;
}

export interface NetWorthSnapshot {
  snapshotDate: string;
  netWorth: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
}

export async function fetchDashboardSummary(fy?: string, targetUserId?: string): Promise<DashboardSummary> {
  const params: Record<string, string> = {};
  if (fy) params.fy = fy;
  if (targetUserId) params.targetUserId = targetUserId;
  const res = await api.get<{ data: DashboardSummary }>('/dashboard/summary', { params });
  return res.data.data;
}

export async function fetchCashflow(fy?: string, targetUserId?: string): Promise<CashflowMonth[]> {
  const params: Record<string, string> = {};
  if (fy) params.fy = fy;
  if (targetUserId) params.targetUserId = targetUserId;
  const res = await api.get<{ data: CashflowMonth[] }>('/dashboard/cashflow', { params });
  return res.data.data;
}

/** Everything due in the next `days` days (the server's default, 30, when omitted). */
export async function fetchUpcomingAlerts(targetUserId?: string, days?: number): Promise<UpcomingAlert[]> {
  const params: Record<string, string | number> = {};
  if (targetUserId) params.targetUserId = targetUserId;
  if (days !== undefined) params.days = days;
  const res = await api.get<{ data: UpcomingAlert[] }>('/dashboard/upcoming-alerts', { params });
  return res.data.data;
}

/** Net spending per IST day of one month: `days[0]` is the 1st; days past the month's end are 0. */
export interface DailySpend {
  month: string;
  days: number[];
  total: number;
}

/** Net spending per day of `month` ("YYYY-MM", this month when omitted); `budgeted` keeps
 *  only categories with a monthly budget. */
export async function fetchDailySpend(
  opts: { month?: string; budgeted?: boolean; targetUserId?: string } = {},
): Promise<DailySpend> {
  const params: Record<string, string> = {};
  if (opts.month) params.month = opts.month;
  if (opts.budgeted) params.budgeted = 'true';
  if (opts.targetUserId) params.targetUserId = opts.targetUserId;
  const res = await api.get<{ data: DailySpend }>('/dashboard/daily-spend', { params });
  return res.data.data;
}

/** Committed outflows over an FY, or one month of it. */
export interface FlowBreakdown {
  fy: string;
  month: string | null;
  /** Loan-linked expenses less the prepayments recorded in the same range. */
  emi: number;
  prepayments: number;
  premiums: number;
  /** Recorded per FY, so null for a single month. */
  advanceTax: number | null;
  transfersOut: number;
  sipInvested: number;
  /** Paid into an investment, deposit, gold or property: invested, not spent. */
  assetInvested: number;
  /** Returned from an investment, deposit, gold or property: capital back, not counted as income. */
  assetReturned?: number;
}

export async function fetchFlowBreakdown(
  opts: { fy?: string; month?: string; targetUserId?: string } = {},
): Promise<FlowBreakdown> {
  const params: Record<string, string> = {};
  if (opts.fy) params.fy = opts.fy;
  if (opts.month) params.month = opts.month;
  if (opts.targetUserId) params.targetUserId = opts.targetUserId;
  const res = await api.get<{ data: FlowBreakdown }>('/dashboard/flow-breakdown', { params });
  return res.data.data;
}

export type LinkedPaymentKind = 'LOAN' | 'SIP' | 'INSURANCE' | 'ADVANCE_TAX' | 'SUBSCRIPTION' | AssetLinkKind;

/** Mirrors moneyFlowService.getLinkedPayments' item: one linked thing and what it was paid. */
export interface LinkedPaymentItem {
  kind: LinkedPaymentKind;
  id: string;
  name: string;
  /** A loan's type, a policy's insurer; null otherwise. */
  detail: string | null;
  count: number;
  /** Every linked expense in the range: what the Transactions drill-down lists. */
  total: number;
  /** Loans only: the prepayments among (or beside) those payments. */
  prepaid: number | null;
  /** Holdings only: capital returned (INCOME rows linked to the holding) in the range; null for non-holdings. */
  returned?: number | null;
  /** Holdings only: all-time linked EXPENSE sum for the viewed scope; null for non-holdings. */
  lifetimePaid?: number | null;
  /** Holdings only: all-time linked INCOME sum for the viewed scope; null for non-holdings. */
  lifetimeReturned?: number | null;
  /** Holdings only: lifetimeReturned − lifetimePaid; null for non-holdings. */
  lifetimeNet?: number | null;
}

/** GET /dashboard/linked-payments: per loan, SIP, policy and subscription, the FY's payments. */
export async function fetchLinkedPayments(opts: { fy: string; targetUserId?: string }): Promise<LinkedPaymentItem[]> {
  const params: Record<string, string> = { fy: opts.fy };
  if (opts.targetUserId) params.targetUserId = opts.targetUserId;
  const res = await api.get<{ data: { items: LinkedPaymentItem[] } }>('/dashboard/linked-payments', { params });
  return res.data.data.items.map((item) => ({
    ...item,
    total: Number(item.total),
    prepaid: item.prepaid == null ? null : Number(item.prepaid),
    returned: item.returned == null ? null : Number(item.returned),
    lifetimePaid: item.lifetimePaid == null ? null : Number(item.lifetimePaid),
    lifetimeReturned: item.lifetimeReturned == null ? null : Number(item.lifetimeReturned),
    lifetimeNet: item.lifetimeNet == null ? null : Number(item.lifetimeNet),
  }));
}

/** A figure assembled from monthly snapshots; `complete` is false when a member's value
 *  was carried forward from an earlier month (or is missing): show it as partial. */
export interface TrendValue {
  change: number;
  complete: boolean;
}

export interface NetWorthTrend {
  fy: string;
  /** April onwards, up to this month; this month is today's live figure. */
  points: Array<{ month: string; netWorth: number | null; complete: boolean }>;
  today: number;
  /** Null when there is no snapshot from before that point to compare with. */
  sinceMonthStart: TrendValue | null;
  sinceFyStart: TrendValue | null;
}

export async function fetchNetWorthTrend(fy?: string, targetUserId?: string): Promise<NetWorthTrend> {
  const params: Record<string, string> = {};
  if (fy) params.fy = fy;
  if (targetUserId) params.targetUserId = targetUserId;
  const res = await api.get<{ data: NetWorthTrend }>('/dashboard/net-worth-trend', { params });
  return res.data.data;
}

export async function fetchNetWorthHistory(): Promise<NetWorthSnapshot[]> {
  const res = await api.get<{ data: NetWorthSnapshot[] }>('/snapshots/net-worth');
  return res.data.data;
}

export async function upsertNetWorthSnapshot(): Promise<NetWorthSnapshot> {
  const res = await api.post<{ data: NetWorthSnapshot }>('/snapshots/net-worth');
  return res.data.data;
}

// ── Profit & Loss ─────────────────────────────────────────────────────────────

export interface PnLSummary {
  totalIncome: number;
  totalExpense: number;
  netSavings: number;
  savingsRate: number;
}

export interface PnLMonthRow {
  month: string;
  monthIndex: number;
  year: number;
  income: number;
  expense: number;
  net: number;
}

export interface PnLCategoryRow {
  categoryId: string | null;
  categoryName: string;
  total: number;
}

export interface ProfitAndLoss {
  fy: string;
  summary: PnLSummary;
  monthly: PnLMonthRow[];
  expenseCategories: PnLCategoryRow[];
  incomeCategories: PnLCategoryRow[];
}

export async function fetchProfitAndLoss(fy?: string, targetUserId?: string): Promise<ProfitAndLoss> {
  const params: Record<string, string> = {};
  if (fy) params.fy = fy;
  if (targetUserId) params.targetUserId = targetUserId;
  const res = await api.get<{ data: ProfitAndLoss }>('/reports/profit-and-loss', { params });
  return res.data.data;
}

export interface TrialBalanceEntry {
  accountName: string;
  type: 'DEBIT' | 'CREDIT';
  debit: number;
  credit: number;
}

export interface TrialBalanceTotals {
  totalDebits: number;
  totalCredits: number;
  netSavings: number;
  rawTotalIncome: number;
  rawTotalExpenses: number;
}

export interface TrialBalance {
  fy: string;
  entries: TrialBalanceEntry[];
  totals: TrialBalanceTotals;
}

export async function fetchTrialBalance(fy?: string, targetUserId?: string): Promise<TrialBalance> {
  const params: Record<string, string> = {};
  if (fy) params.fy = fy;
  if (targetUserId) params.targetUserId = targetUserId;
  const res = await api.get<{ data: TrialBalance }>('/reports/trial-balance', { params });
  return res.data.data;
}

/** Deliberately minimal — mirrors the backend's own select shape
 *  (backend/src/routes/reports.ts's /spending-by-category). `category` is
 *  `null` for a transaction with no category assigned ("Uncategorized"). */
export interface SpendingByCategoryRow {
  categoryId: string | null;
  category: { id: string; name: string } | null;
  /** An uncategorized loan EMI, premium, or advance tax row: named by what it pays, not "Uncategorized". */
  link?: 'LOAN' | 'INSURANCE' | 'ADVANCE_TAX';
  categoryName?: string;
  total: number;
}

/** Shared by Reports.tsx's Spending Analysis tab and Dashboard.tsx's spend-by-
 *  category widget — both subscribe to the SAME query key
 *  (['report-spending', selectedFY, viewUserId]), so this function must be
 *  their only queryFn: identical fetch behavior by construction, not by
 *  convention. */
/** `month` ("YYYY-MM", inside `fy`) narrows the FY to one month. */
export async function fetchSpendingByCategory(fy?: string, targetUserId?: string, month?: string): Promise<SpendingByCategoryRow[]> {
  const params: Record<string, string> = {};
  if (fy) params.fy = fy;
  if (targetUserId) params.targetUserId = targetUserId;
  if (month) params.month = month;
  const res = await api.get<{ data: SpendingByCategoryRow[] }>('/reports/spending-by-category', { params });
  return res.data.data;
}

/**
 * The net-worth statement: assets by class and item, liabilities, totals. Reports' Net
 * worth tab and Home's net-worth bar share it under ['report-networth', viewUserId].
 */
export interface NetWorthStatement {
  // The backend always sends every class (0 when empty).
  assets: Required<import('@/lib/homeMetrics').AssetClassTotals>;
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
  // The item lists and per-loan-type liabilities Reports renders.
  [key: string]: any;
}

export async function fetchNetWorthStatement(targetUserId?: string): Promise<NetWorthStatement> {
  const params = targetUserId ? { targetUserId } : {};
  const res = await api.get<{ data: NetWorthStatement }>('/reports/net-worth-statement', { params });
  return res.data.data;
}
