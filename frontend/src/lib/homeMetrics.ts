/**
 * Pure derivations behind the Home page's cards. They live here rather than in
 * Dashboard.tsx so the date and budget arithmetic is unit-tested on its own: Recharts
 * renders nothing under jsdom, and a page test cannot reach most of these branches.
 *
 * Every calendar read goes through IST, matching lib/financialYear.ts. The app is
 * self-hosted and the browser's own time zone is not guaranteed to be IST.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** IST wall-clock parts of an instant, read via offset-shift then UTC getters. */
function istParts(now: Date) {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours() };
}

/** Whole IST calendar days from `now` to the IST calendar date y-m-d (negative if past). */
function daysUntil(now: Date, y: number, m: number, d: number): number {
  const p = istParts(now);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(p.year, p.month - 1, p.day)) / DAY_MS);
}

function fyStartYear(fy: string): number {
  return parseInt(fy.split('-')[0], 10);
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function greeting(now: Date): string {
  const { hour } = istParts(now);
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/** "Thursday, 10 December", for the IST calendar date of `now`. */
export function formatLongDate(now: Date): string {
  const p = istParts(now);
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' });
  return `${weekday}, ${p.day} ${MONTH_LONG[p.month - 1]}`;
}

export function monthName(monthIndex: number): string {
  return MONTH_LONG[monthIndex - 1];
}

export interface FYMonth {
  year: number;
  /** 1-12, matching CashflowMonth.monthIndex. */
  monthIndex: number;
  label: string;
  state: 'past' | 'current' | 'future';
}

/** The twelve months of `fy`, April first, each placed relative to `now`. */
export function fyMonths(fy: string, now: Date): FYMonth[] {
  const start = fyStartYear(fy);
  const p = istParts(now);
  const nowKey = p.year * 12 + p.month;
  return Array.from({ length: 12 }, (_, i) => {
    const monthIndex = ((i + 3) % 12) + 1;
    const year = i < 9 ? start : start + 1;
    const key = year * 12 + monthIndex;
    return {
      year,
      monthIndex,
      label: MONTH_SHORT[monthIndex - 1],
      state: key < nowKey ? 'past' : key === nowKey ? 'current' : 'future',
    };
  });
}

export interface FYProgress {
  /** 1-12 while `now` is inside `fy`; null for a past or future FY. */
  monthOfFY: number | null;
  /** Days left until 31 March, inclusive of neither end; null outside `fy`. */
  daysToGo: number | null;
}

export function fyProgress(fy: string, now: Date): FYProgress {
  const current = fyMonths(fy, now).findIndex((m) => m.state === 'current');
  if (current === -1) return { monthOfFY: null, daysToGo: null };
  return { monthOfFY: current + 1, daysToGo: daysUntil(now, fyStartYear(fy) + 1, 3, 31) };
}

export interface TaxDate {
  year: number;
  monthIndex: number;
  day: number;
  label: string;
  /** Days from `now`; negative once the date has passed. */
  daysAway: number;
}

/**
 * Statutory dates an individual meets during `fy`: the four advance-tax instalments
 * (s.211) and the non-audit ITR deadline for the previous FY (s.139(1)). Dates only.
 * Whether a person has paid or filed is not tracked here, so nothing claims it.
 */
export function fyTaxDates(fy: string, now: Date): TaxDate[] {
  const start = fyStartYear(fy);
  const rows: Array<Omit<TaxDate, 'daysAway'>> = [
    { year: start, monthIndex: 6, day: 15, label: 'Adv. tax Q1' },
    { year: start, monthIndex: 7, day: 31, label: 'ITR, last year' },
    { year: start, monthIndex: 9, day: 15, label: 'Adv. tax Q2' },
    { year: start, monthIndex: 12, day: 15, label: 'Adv. tax Q3' },
    { year: start + 1, monthIndex: 3, day: 15, label: 'Adv. tax Q4' },
  ];
  return rows.map((r) => ({ ...r, daysAway: daysUntil(now, r.year, r.monthIndex, r.day) }));
}

/**
 * A rough monthly envelope from every budget, whatever its period: MONTHLY as-is,
 * QUARTERLY / 3, YEARLY and FY / 12. Unknown periods are skipped rather than guessed.
 */
export function monthlyBudgetTotal(budgets: Array<{ period: string; amount: number | string }>): number {
  const divisor: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12, FY: 12 };
  return budgets.reduce((sum, b) => {
    const d = divisor[b.period];
    const amount = Number(b.amount);
    return d && Number.isFinite(amount) ? sum + amount / d : sum;
  }, 0);
}

/** Today's IST day of the month and how many days the month has: the budget ring's
 *  even-pace tick sits at day / daysInMonth. */
export function monthDay(now: Date): { day: number; daysInMonth: number } {
  const p = istParts(now);
  return { day: p.day, daysInMonth: new Date(Date.UTC(p.year, p.month, 0)).getUTCDate() };
}

/** "15/12" and "Tue" for an instant's IST day: the Next 30 days date column. */
export function istDayMonth(value: Date | string): { dm: string; weekday: string } {
  const p = istParts(new Date(value));
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
  return { dm: `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')}`, weekday };
}

/** "Today", "Tomorrow", "In 5 days". */
export function relativeDays(days: number): string {
  if (days <= 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `In ${days} days`;
}

export interface MonthPacing {
  /** Share of the budget spent, 0-100+ (not clamped: overspend shows as >100). */
  pct: number;
  left: number;
  /** Days left in the month after today, at least 1 (the last day spreads over itself). */
  daysLeft: number;
  perDay: number;
}

export function monthPacing(spent: number, budget: number, now: Date): MonthPacing {
  const p = istParts(now);
  const daysInMonth = new Date(Date.UTC(p.year, p.month, 0)).getUTCDate();
  // Days after today, as the Budgets page counts them ("26 days left" on the 5th of a
  // 31-day month); the last day still spreads over one.
  const daysLeft = Math.max(1, daysInMonth - p.day);
  const left = Math.max(0, budget - spent);
  return {
    pct: budget > 0 ? (spent / budget) * 100 : 0,
    left,
    daysLeft,
    perDay: left / daysLeft,
  };
}

export interface AllocationSlice {
  key: string;
  label: string;
  value: number;
  pct: number;
}

/** The asset totals of the net-worth statement (GET /reports/net-worth-statement). */
export interface AssetClassTotals {
  bankBalances?: number;
  fixedDeposits?: number;
  recurringDeposits?: number;
  investments?: number;
  gold?: number;
  realEstate?: number;
  otherAssets?: number;
}

/** The net-worth bar's classes. Other assets are the vehicles the Assets page tracks. */
const ASSET_CLASSES: Array<{ key: string; label: string; pick: (a: AssetClassTotals) => unknown[] }> = [
  { key: 'realEstate', label: 'Real estate', pick: (a) => [a.realEstate] },
  { key: 'investments', label: 'Investments', pick: (a) => [a.investments] },
  { key: 'gold', label: 'Gold', pick: (a) => [a.gold] },
  { key: 'bank', label: 'Bank & deposits', pick: (a) => [a.bankBalances, a.fixedDeposits, a.recurringDeposits] },
  { key: 'vehicles', label: 'Vehicles', pick: (a) => [a.otherAssets] },
];

/** What the family owns, by class: largest first, empty classes dropped. */
export function assetClassSlices(assets: AssetClassTotals | undefined): AllocationSlice[] {
  if (!assets) return [];
  const rows = ASSET_CLASSES.map((c) => ({
    key: c.key,
    label: c.label,
    value: c.pick(assets).reduce<number>((s, v) => {
      const n = Number(v);
      return s + (Number.isFinite(n) && n > 0 ? n : 0);
    }, 0),
  })).filter((r) => r.value > 0);
  const total = rows.reduce((s, r) => s + r.value, 0);
  return rows.map((r) => ({ ...r, pct: (r.value / total) * 100 })).sort((a, b) => b.value - a.value);
}

/**
 * "Spending is pacing under November." This month's spend so far, projected over the
 * whole month at the same daily rate, against last month's total. Null when there is no
 * last month to compare with.
 */
export function monthPaceNote(spent: number, previousSpent: number, previousMonthIndex: number, now: Date): string | null {
  if (!(previousSpent > 0)) return null;
  const p = istParts(now);
  const daysInMonth = new Date(Date.UTC(p.year, p.month, 0)).getUTCDate();
  const projected = (Math.max(0, spent) / p.day) * daysInMonth;
  return `Spending is pacing ${projected <= previousSpent ? 'under' : 'over'} ${monthName(previousMonthIndex)}.`;
}

/** IST calendar key "YYYY-MM-DD" of an instant. Groups transactions by day. */
export function istDayKey(value: Date | string): string {
  const p = istParts(new Date(value));
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Day number and short month of an instant's IST date, for a calendar tile. */
export function dateTile(value: Date | string): { day: number; month: string } {
  const p = istParts(new Date(value));
  return { day: p.day, month: MONTH_SHORT[p.month - 1] };
}

/**
 * Which FY month the Transactions stat tiles describe: today's IST month when the
 * selected FY contains it, otherwise (a past or future FY) the last month with any
 * activity, falling back to the FY's final month.
 */
export function statMonth<T extends { monthIndex: number; year: number; income: number; expense: number }>(
  months: T[],
  now: Date,
): T | undefined {
  const p = istParts(now);
  const current = months.find((m) => m.monthIndex === p.month && m.year === p.year);
  if (current) return current;
  return [...months].reverse().find((m) => m.income !== 0 || m.expense !== 0) ?? months[months.length - 1];
}
