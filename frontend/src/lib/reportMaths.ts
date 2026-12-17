/**
 * The arithmetic behind Reports: rolling per-member, per-category monthly spending
 * (GET /reports/spending-by-month) up to top-level categories, the budget running
 * total, the per-member split and the category-by-month CSV. Pure, so the page only
 * draws what these return.
 */
import { CHART_PALETTE } from '@/lib/chartUtils';
import { amountsHidden, HIDDEN_AMOUNT } from '@/lib/indianFormat';

/** One row of GET /reports/spending-by-month: twelve FY months, April first. */
export interface MonthlySpendRow {
  userId: string;
  categoryId: string | null;
  /** An uncategorized loan EMI, insurance premium, or advance tax row: filed under its own heading. */
  link?: 'LOAN' | 'INSURANCE' | 'ADVANCE_TAX';
  months: number[];
}

export interface ReportCategory {
  id: string;
  name: string;
  type?: string;
  color?: string | null;
  parentId?: string | null;
}

export interface ReportBudget {
  userId: string;
  categoryId: string;
  amount: number | string;
  period: 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'FY';
}

export const FY_MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'] as const;
export const FY_MONTHS_LONG = [
  'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December', 'January', 'February', 'March',
] as const;

/** Key for spending with no category, so it gets a row of its own rather than vanishing. */
export const UNCATEGORISED = '__uncategorised__';
/** Uncategorized loan EMIs, premiums, and advance tax: they need no category, so they aren't "Uncategorised". */
export const LOAN_PAYMENTS = '__loan_payments__';
export const INSURANCE_PREMIUMS = '__insurance_premiums__';
export const ADVANCE_TAX = '__advance_tax__';
const LINK_HEADINGS: Record<string, string> = {
  [UNCATEGORISED]: 'Uncategorised',
  [LOAN_PAYMENTS]: 'Loan payments',
  [INSURANCE_PREMIUMS]: 'Insurance premiums',
  [ADVANCE_TAX]: 'Advance tax',
};

/** The report row a spending row is filed under: its top-level category, or a heading. */
function rowKey(row: MonthlySpendRow, byId: Map<string, ReportCategory>): string {
  if (!row.categoryId && row.link === 'LOAN') return LOAN_PAYMENTS;
  if (!row.categoryId && row.link === 'INSURANCE') return INSURANCE_PREMIUMS;
  if (!row.categoryId && row.link === 'ADVANCE_TAX') return ADVANCE_TAX;
  return topLevelId(row.categoryId, byId);
}

const IST_OFFSET_MS = 330 * 60 * 1000;

/**
 * How many months of `fy` have begun by `now` (IST): 12 for a past year, 0 for a future
 * one, otherwise up to and including the current month. Charts stop there, so the rest
 * of a running year isn't drawn as months of zero spending.
 */
export function elapsedMonths(fy: string, now: Date = new Date()): number {
  const startYear = Number(fy.slice(0, 4));
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const monthsSinceApril = (ist.getUTCFullYear() - startYear) * 12 + ist.getUTCMonth() - 3;
  return Math.max(0, Math.min(12, monthsSinceApril + 1));
}

/** The top-level ancestor of a category: what a report row is filed under. */
export function topLevelId(categoryId: string | null, byId: Map<string, ReportCategory>): string {
  if (!categoryId) return UNCATEGORISED;
  let current = byId.get(categoryId);
  if (!current) return categoryId;
  const seen = new Set<string>();
  while (current.parentId && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = byId.get(current.parentId);
    if (!parent) break;
    current = parent;
  }
  return current.id;
}

export interface CategorySeries {
  id: string;
  name: string;
  color: string;
  months: number[];
  total: number;
}

/**
 * Spending per top-level category and month, every member summed, largest first.
 * Sub-categories fold into their parent so the table reads like the category list. A
 * category without a colour gets a palette slot by rank, the way every other chart in
 * the app colours categories.
 */
export function categorySeries(rows: MonthlySpendRow[], categories: ReportCategory[]): CategorySeries[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const sums = new Map<string, number[]>();
  for (const row of rows) {
    const key = rowKey(row, byId);
    const months = sums.get(key) ?? new Array<number>(12).fill(0);
    row.months.forEach((v, i) => { months[i] += Number(v) || 0; });
    sums.set(key, months);
  }
  return [...sums.entries()]
    .map(([id, months]) => ({
      id,
      name: LINK_HEADINGS[id] ?? byId.get(id)?.name ?? 'Deleted category',
      months: months.map(round2),
      total: round2(months.reduce((a, b) => a + b, 0)),
    }))
    .filter((s) => s.months.some((v) => v !== 0))
    .sort((a, b) => b.total - a.total)
    .map((s, i) => ({
      ...s,
      color: (s.id !== UNCATEGORISED && byId.get(s.id)?.color) || (s.id === UNCATEGORISED
        ? CHART_PALETTE.neutral
        : CHART_PALETTE.categorical[i % CHART_PALETTE.categorical.length]),
    }));
}

/** The largest `count` series, with everything after them folded into one "Other" slice. */
export function topWithOther(series: CategorySeries[], count: number): CategorySeries[] {
  if (series.length <= count + 1) return series;
  const rest = series.slice(count);
  const months = new Array<number>(12).fill(0);
  rest.forEach((s) => s.months.forEach((v, i) => { months[i] += v; }));
  return [
    ...series.slice(0, count),
    {
      id: '__other__',
      name: `Other (${rest.length} categories)`,
      color: CHART_PALETTE.neutral,
      months: months.map(round2),
      total: round2(rest.reduce((a, s) => a + s.total, 0)),
    },
  ];
}

/** What a budget costs per month, whatever its period: the pace the running total tracks. */
export function monthlyBudget(budget: ReportBudget): number {
  const amount = Number(budget.amount) || 0;
  switch (budget.period) {
    case 'MONTHLY': return amount;
    case 'QUARTERLY': return amount / 3;
    default: return amount / 12;
  }
}

export interface BudgetRunningTotal {
  /** Cumulative spending in budgeted categories, one value per elapsed month. */
  spent: number[];
  /** Cumulative budget, the same months. */
  pace: number[];
}

/**
 * Cumulative spending against cumulative budget, month by month. Only spending a budget
 * covers counts: the same member and the same category (not its sub-categories), which
 * is how the Budgets page measures each budget. Null when nothing is budgeted.
 */
export function budgetRunningTotal(
  budgets: ReportBudget[],
  rows: MonthlySpendRow[],
  months: number,
): BudgetRunningTotal | null {
  if (budgets.length === 0 || months === 0) return null;
  const covered = new Set(budgets.map((b) => `${b.userId}:${b.categoryId}`));
  const perMonth = budgets.reduce((sum, b) => sum + monthlyBudget(b), 0);
  const monthly = new Array<number>(months).fill(0);
  for (const row of rows) {
    if (!row.categoryId || !covered.has(`${row.userId}:${row.categoryId}`)) continue;
    for (let i = 0; i < months; i++) monthly[i] += Number(row.months[i]) || 0;
  }
  const spent: number[] = [];
  const pace: number[] = [];
  monthly.forEach((v, i) => {
    spent.push(round2((spent[i - 1] ?? 0) + v));
    pace.push(round2(perMonth * (i + 1)));
  });
  return { spent, pace };
}

/** Each member's spending for the year, largest first. */
export function spendingByMember(rows: MonthlySpendRow[]): Array<{ userId: string; total: number }> {
  const totals = new Map<string, number>();
  for (const row of rows) {
    totals.set(row.userId, (totals.get(row.userId) ?? 0) + row.months.reduce((a, b) => a + (Number(b) || 0), 0));
  }
  return [...totals.entries()]
    .map(([userId, total]) => ({ userId, total: round2(total) }))
    .filter((m) => m.total !== 0)
    .sort((a, b) => b.total - a.total);
}

/** "26.0k": a heatmap cell, in thousands of rupees. Built here, so it honours the eye itself. */
export function thousands(amount: number): string {
  if (amountsHidden()) return HIDDEN_AMOUNT;
  return `${(amount / 1000).toFixed(1)}k`;
}

/**
 * A category colour at reduced strength, for a heatmap cell. Handles the two forms
 * colours arrive in: a stored hex ("#3b82f6") and a palette token ("hsl(var(--chart-1))").
 */
export function tint(color: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  }
  const token = /^hsl\((var\(--[\w-]+\))\)$/.exec(color);
  if (token) return `hsl(${token[1]} / ${a})`;
  return color;
}

/** The month that cost the most and what drove it, for the table's one-line takeaway. */
export function peakMonth(series: CategorySeries[], months: number):
  { index: number; total: number; leader: string | null } | null {
  let best: { index: number; total: number } | null = null;
  for (let i = 0; i < months; i++) {
    const total = series.reduce((sum, s) => sum + s.months[i], 0);
    if (total > 0 && (!best || total > best.total)) best = { index: i, total };
  }
  if (!best) return null;
  const index = best.index;
  const leader = [...series].sort((a, b) => b.months[index] - a.months[index])[0];
  return { index, total: round2(best.total), leader: leader && leader.months[index] > 0 ? leader.name : null };
}

/** The category-by-month table as CSV: one row per category, a column per month, then the total. */
export function categoryMonthCsv(series: CategorySeries[], months: number): string {
  // A name a spreadsheet would read as a formula (=, +, -, @, tab, CR) gets a leading
  // apostrophe, the OWASP CSV-injection guard; CR counts as a line break when quoting.
  const quote = (raw: string) => {
    const v = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return /[",\n\r]/.test(v) || v !== raw ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const header = ['Category', ...FY_MONTHS.slice(0, months), 'FY total'];
  const body = series.map((s) => [quote(s.name), ...s.months.slice(0, months).map(String), String(s.total)]);
  const totals = ['Total', ...Array.from({ length: months }, (_, i) =>
    String(round2(series.reduce((sum, s) => sum + s.months[i], 0)))),
  String(round2(series.reduce((sum, s) => sum + s.total, 0)))];
  return [header, ...body, totals].map((r) => r.join(',')).join('\n');
}

/**
 * Each top-level category's monthly budget, summed over everyone in scope: what the
 * category-by-month table measures a month's spending against. A sub-category's budget
 * counts toward its parent, as its spending does in the table.
 */
export function budgetByCategory(budgets: ReportBudget[], categories: ReportCategory[]): Map<string, number> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const out = new Map<string, number>();
  for (const b of budgets) {
    const key = topLevelId(b.categoryId, byId);
    out.set(key, round2((out.get(key) ?? 0) + monthlyBudget(b)));
  }
  return out;
}

export type BudgetShade = 'none' | 'low' | 'mid' | 'high' | 'over';

/** How much of a month's envelope was used: under 50%, 50 to 80%, 80 to 100%, or over. */
export function budgetShade(spent: number, budget: number): BudgetShade {
  if (spent <= 0 || budget <= 0) return 'none';
  const used = spent / budget;
  if (used > 1) return 'over';
  if (used >= 0.8) return 'high';
  if (used >= 0.5) return 'mid';
  return 'low';
}

/** The share of a month's income kept, in percent; null when nothing came in. */
export function savingsRate(income: number, spent: number): number | null {
  if (!(income > 0)) return null;
  return Math.round(((income - spent) / income) * 100);
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
