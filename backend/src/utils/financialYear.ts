import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import type { BudgetPeriod } from '@prisma/client';

dayjs.extend(utc);
dayjs.extend(timezone);

const IST = 'Asia/Kolkata';

/**
 * Returns the Indian Financial Year string for a given date.
 * FY runs Apr 1 – Mar 31. All comparisons done in IST.
 * Example: Apr 1, 2024 → "2024-25"; Mar 31, 2024 → "2023-24"
 */
export function getFYFromDate(date: Date): string {
  const d = dayjs(date).tz(IST);
  const year = d.year();
  const month = d.month() + 1; // dayjs months are 0-indexed

  if (month >= 4) {
    // April or later: FY started this year
    return `${year}-${String(year + 1).slice(-2)}`;
  } else {
    // Jan–Mar: FY started last year
    return `${year - 1}-${String(year).slice(-2)}`;
  }
}

/**
 * Returns the current Indian Financial Year string.
 * Based on the current date in IST.
 */
export function getCurrentFY(): string {
  return getFYFromDate(new Date());
}

/**
 * Returns the UTC-equivalent start and end of an Indian FY.
 * Start: Apr 1 00:00:00.000 IST (= Mar 31 18:30:00.000 UTC)
 * End:   Mar 31 23:59:59.999 IST (= Mar 31 18:29:59.999 UTC)
 *
 * These dates are used in Prisma queries for FY-scoped filtering.
 */
export function getFYRange(fy: string): { start: Date; end: Date; fy: string; label: string } {
  const [startYearStr] = fy.split('-');
  const startYear = parseInt(startYearStr, 10);
  const endYear = startYear + 1;

  // Apr 1 of startYear at 00:00 IST
  const start = dayjs.tz(`${startYear}-04-01 00:00:00`, IST).toDate();

  // Mar 31 of endYear at 23:59:59.999 IST
  const end = dayjs.tz(`${endYear}-03-31 23:59:59.999`, IST).toDate();

  return {
    start,
    end,
    fy,
    label: `FY ${fy}`,
  };
}

/**
 * Returns the UTC-equivalent boundary for a calendar date in IST.
 * This keeps date-only UI filters aligned with how transactions are displayed.
 */
export function getISTDateBoundary(date: string, boundary: 'start' | 'end'): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const time = boundary === 'start' ? '00:00:00.000' : '23:59:59.999';
    return dayjs.tz(`${date} ${time}`, IST).toDate();
  }
  return new Date(date);
}

/**
 * Midnight IST on the first of month `month1` (1-12, may run past 12 or below 1) of
 * `year`. Built from the date itself rather than with dayjs month arithmetic on a tz()
 * date, which drifts by an hour when the host's own timezone changes for daylight saving.
 */
function istMonthStart(year: number, month1: number): Date {
  const index = year * 12 + (month1 - 1);
  const y = Math.floor(index / 12);
  const m = index - y * 12 + 1;
  return dayjs.tz(`${y}-${String(m).padStart(2, '0')}-01 00:00:00`, IST).toDate();
}

/**
 * The IST calendar month `YYYY-MM` as a half-open UTC range [start, end), or null when
 * the value is not a real month. Used to narrow an FY report to one month.
 */
export function getISTMonthRange(month: unknown): { start: Date; end: Date } | null {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [y, m] = month.split('-').map(Number);
  return { start: istMonthStart(y, m), end: istMonthStart(y, m + 1) };
}

/** Whether `month` ("YYYY-MM") falls in financial year `fy` ("2026-27"). */
export function isMonthInFY(month: unknown, fy: string): boolean {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return false;
  const startYear = parseInt(fy, 10);
  const [y, m] = month.split('-').map(Number);
  return (y === startYear && m >= 4) || (y === startYear + 1 && m <= 3);
}

/**
 * The month a view of `fy` opens on: this IST month when it is inside the FY, otherwise
 * the FY's last month (a past year) or its first (a future one).
 */
export function defaultMonthInFY(fy: string, now: Date = new Date()): string {
  const thisMonth = dayjs(now).tz(IST).format('YYYY-MM');
  if (isMonthInFY(thisMonth, fy)) return thisMonth;
  const startYear = parseInt(fy, 10);
  return thisMonth < `${startYear}-04` ? `${startYear}-04` : `${startYear + 1}-03`;
}

/**
 * The half-open IST range a budget of `period` is measured over, around `month` (inside
 * `fy`): the month itself, the FY quarter holding it (Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar),
 * or the whole financial year. Comparing a monthly budget with a year of spending made
 * every monthly budget read as many times over.
 */
export function getBudgetPeriodRange(period: BudgetPeriod, month: string, fy: string): { start: Date; end: Date } {
  const fyStartYear = parseInt(fy, 10);
  const [y, m] = month.split('-').map(Number);
  switch (period) {
    case 'YEARLY':
    case 'FY':
      return { start: istMonthStart(fyStartYear, 4), end: istMonthStart(fyStartYear + 1, 4) };
    case 'MONTHLY':
      return { start: istMonthStart(y, m), end: istMonthStart(y, m + 1) };
    case 'QUARTERLY': {
      // Months since April of the FY, rounded down to the quarter's first.
      const offset = (y - fyStartYear) * 12 + (m - 4);
      const first = 4 + offset - (offset % 3);
      return { start: istMonthStart(fyStartYear, first), end: istMonthStart(fyStartYear, first + 3) };
    }
    default: {
      const unhandled: never = period;
      throw new Error(`Unhandled budget period: ${String(unhandled)}`);
    }
  }
}

/**
 * Returns the previous Financial Year string.
 * "2024-25" → "2023-24"
 */
export function getPreviousFY(fy: string): string {
  const [startYearStr] = fy.split('-');
  const startYear = parseInt(startYearStr, 10);
  const prevYear = startYear - 1;
  return `${prevYear}-${String(startYear).slice(-2)}`;
}

/**
 * Returns the next Financial Year string.
 * "2024-25" → "2025-26"
 */
export function getNextFY(fy: string): string {
  const [startYearStr] = fy.split('-');
  const startYear = parseInt(startYearStr, 10);
  const nextYear = startYear + 1;
  return `${nextYear}-${String(nextYear + 1).slice(-2)}`;
}

/**
 * Returns true if two dates fall within the same Indian Financial Year.
 */
export function isSameFY(d1: Date, d2: Date): boolean {
  return getFYFromDate(d1) === getFYFromDate(d2);
}

/**
 * Returns an array of FY strings, starting from current FY going back N years.
 * Useful for FY picker dropdowns.
 */
export function listFYOptions(count: number = 5): string[] {
  const current = getCurrentFY();
  const options: string[] = [current];
  let fy = current;
  for (let i = 1; i < count; i++) {
    fy = getPreviousFY(fy);
    options.push(fy);
  }
  return options;
}

/**
 * Formats a FY string to a display label.
 * "2024-25" → "FY 2024-25 (Apr 2024 – Mar 2025)"
 */
export function formatFYLabel(fy: string): string {
  const [startYearStr] = fy.split('-');
  const startYear = parseInt(startYearStr, 10);
  return `FY ${fy} (Apr ${startYear} – Mar ${startYear + 1})`;
}

/**
 * True for a real financial-year label: "YYYY-YY" where YY is the year after YYYY, and
 * YYYY in a sane range. Shape alone is not enough — "9999-99" matches /^\d{4}-\d{2}$/ but
 * its range ends in year 10000, which Prisma cannot serialise (a 500 on every FY route).
 */
export function isValidFY(fy: unknown): fy is string {
  if (typeof fy !== 'string') return false;
  const m = /^(\d{4})-(\d{2})$/.exec(fy);
  if (!m) return false;
  const start = Number(m[1]);
  return start >= 1900 && start <= 2200 && Number(m[2]) === (start + 1) % 100;
}

/**
 * Validates and normalises a FY string (e.g. "2024-25").
 * Returns the input if valid, otherwise falls back to the current FY.
 */
export function validateFY(fy: unknown): string {
  return isValidFY(fy) ? fy : getCurrentFY();
}

/**
 * Returns the first day of the current month at midnight IST as a UTC Date.
 * Used for idempotent monthly snapshot upserts.
 */
export function getMonthStart(): Date {
  return dayjs().tz(IST).startOf('month').toDate();
}

/**
 * Returns the IST end-of-day cutoff for a BankAccount opening-balance anchor date, or
 * null if no anchor is set. A transaction dated on/before this cutoff is superseded by
 * the anchor (the anchor represents that day's closing balance). This is the single
 * definition of the cutoff — every anchor set/edit/clear and every pre-anchor date
 * guard must call this function rather than re-deriving the boundary inline, since a
 * cutoff computed in two places is a cutoff that will eventually disagree with itself.
 */
export function anchorCutoff(openingBalanceDate: Date | null): Date | null {
  if (!openingBalanceDate) return null;
  return dayjs(openingBalanceDate).tz(IST).endOf('day').toDate();
}

/** Start (00:00 IST) of the IST calendar day before the one `date` falls on. */
export function startOfPreviousISTDay(date: Date): Date {
  return dayjs(date).tz(IST).subtract(1, 'day').startOf('day').toDate();
}

/** Formats a Date as its IST calendar date, e.g. "01 Jan 2026" — for user-facing messages. */
export function formatISTDate(date: Date): string {
  return dayjs(date).tz(IST).format('DD MMM YYYY');
}

/** A moment's calendar date in India, as YYYY-MM-DD — what a date typed into the app means. */
export function istDay(date: Date = new Date()): string {
  return dayjs(date).tz(IST).format('YYYY-MM-DD');
}

/** IST is a fixed UTC+5:30 with no daylight saving, so a shift reads the IST calendar. */
const IST_SHIFT_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The next IST date, today included, that falls on `dayOfMonth` (1-31), for a monthly
 * schedule such as a SIP or an EMI. A day the month lacks is that month's last day (a
 * 31st-of-the-month EMI is due on 28 February). Returns midnight IST of that date and
 * how many IST calendar days away it is, 0 for today.
 */
export function nextMonthlyOccurrence(dayOfMonth: number, now: Date = new Date()): { dueDate: Date; daysUntil: number } {
  const ist = new Date(now.getTime() + IST_SHIFT_MS);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  const today = Date.UTC(y, m, ist.getUTCDate());
  const onOrAfter = (month: number) => {
    const lastDay = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
    return Date.UTC(y, month, Math.min(dayOfMonth, lastDay));
  };
  const thisMonth = onOrAfter(m);
  const due = thisMonth >= today ? thisMonth : onOrAfter(m + 1);
  return { dueDate: new Date(due - IST_SHIFT_MS), daysUntil: Math.round((due - today) / DAY_MS) };
}

/** Whole IST calendar days from `now` to `date`: 0 on the same IST day, negative before. */
export function istDaysUntil(date: Date, now: Date = new Date()): number {
  const day = (d: Date) => Math.floor((d.getTime() + IST_SHIFT_MS) / DAY_MS);
  return day(date) - day(now);
}

/** The month key `key` ("YYYY-MM") moved by `delta` months, either way. */
export function shiftMonthKey(key: string, delta: number): string {
  const [y, m] = key.split('-').map(Number);
  const index = y * 12 + (m - 1) + delta;
  const year = Math.floor(index / 12);
  return `${year}-${String(index - year * 12 + 1).padStart(2, '0')}`;
}
