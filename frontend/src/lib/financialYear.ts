/**
 * Indian Financial Year utilities — frontend mirror of backend/src/utils/financialYear.ts
 * FY runs April 1 – March 31. IST-aware.
 */

// IST is +5:30 (330 minutes), no DST — a fixed offset is exact for every date.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** IST calendar year/month for a UTC timestamp, via offset-shift-then-read-UTC-
 *  getters — NOT local getters (assumes the browser's own tz is IST, not
 *  guaranteed for a self-hosted app) and NOT a raw UTC ISO slice (a month-start
 *  Date like `dayjs().tz('Asia/Kolkata').startOf('month')` is always "previous
 *  UTC day, 18:30 UTC", so a raw slice reads one calendar month early, always —
 *  not just near midnight). */
function toISTYearMonth(date: Date): { year: number; month: number } {
  const istDate = new Date(date.getTime() + IST_OFFSET_MS);
  return { year: istDate.getUTCFullYear(), month: istDate.getUTCMonth() + 1 };
}

export function getFYFromDate(date: Date): string {
  const { year, month } = toISTYearMonth(date);

  if (month >= 4) {
    return `${year}-${String(year + 1).slice(-2)}`;
  }
  return `${year - 1}-${String(year).slice(-2)}`;
}

/** "YYYY-MM" for a date's IST calendar month — see toISTYearMonth. */
export function getISTMonthKey(date: Date): string {
  const { year, month } = toISTYearMonth(date);
  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * "YYYY-MM-DD" for a date's IST calendar day. Comparing these is how to ask "on or
 * before that day" the way the server's anchorCutoff (end of the IST day) does.
 */
export function getISTDateKey(date: Date | string): string {
  const istDate = new Date(new Date(date).getTime() + IST_OFFSET_MS);
  return istDate.toISOString().slice(0, 10);
}

export function getCurrentFY(): string {
  return getFYFromDate(new Date());
}

export function getPreviousFY(fy: string): string {
  const startYear = parseInt(fy.split('-')[0]);
  return `${startYear - 1}-${String(startYear).slice(-2)}`;
}

export function getNextFY(fy: string): string {
  const startYear = parseInt(fy.split('-')[0]);
  const next = startYear + 1;
  return `${next}-${String(next + 1).slice(-2)}`;
}

export function listFYOptions(count: number = 5): string[] {
  const current = getCurrentFY();
  const options = [current];
  let fy = current;
  for (let i = 1; i < count; i++) {
    fy = getPreviousFY(fy);
    options.push(fy);
  }
  return options;
}

// ── Months, as "YYYY-MM" keys (the budgets page's unit) ───────────────────────

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

/** The FY a "YYYY-MM" month belongs to: April starts a new one. */
export function fyOfMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

/** The twelve months of `fy`, April first. */
export function monthsInFY(fy: string): string[] {
  const start = parseInt(fy.split('-')[0], 10);
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((i + 3) % 12) + 1;
    return `${i < 9 ? start : start + 1}-${String(m).padStart(2, '0')}`;
  });
}

/**
 * The month a view of `fy` opens on: this IST month when it is inside the FY, otherwise
 * the FY's last month (a past year) or its first (a future one). Mirrors the backend's
 * defaultMonthInFY, which picks the same month when none is sent.
 */
export function defaultMonthInFY(fy: string, now: Date = new Date()): string {
  const months = monthsInFY(fy);
  const thisMonth = getISTMonthKey(now);
  if (months.includes(thisMonth)) return thisMonth;
  return thisMonth < months[0] ? months[0] : months[11];
}

export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** "December 2026", or just "December" with `short`. */
export function monthLabel(month: string, form: 'long' | 'short' = 'long'): string {
  const [y, m] = month.split('-').map(Number);
  return form === 'short' ? MONTH_NAMES[m - 1] : `${MONTH_NAMES[m - 1]} ${y}`;
}
