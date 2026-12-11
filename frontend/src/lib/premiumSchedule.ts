/**
 * When insurance premiums fall due.
 *
 * A policy stores its start date, a payment frequency and (optionally) the day of the
 * month premiums are due. Premiums repeat from the start date's month every 1, 3, 6 or
 * 12 months; a SINGLE premium is due once, at the start. Everything is in IST calendar
 * dates, read via offset-shift and UTC getters like lib/homeMetrics.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export const PREMIUM_STEP_MONTHS: Record<string, number> = {
  MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, ANNUALLY: 12,
};

export interface PremiumPolicyLike {
  startDate: string;
  endDate?: string | null;
  premiumFrequency: string;
  premiumDueDate?: number | null;
}

/** An IST calendar date, as a UTC-midnight Date so arithmetic and comparisons are exact. */
function istDate(value: string | Date): Date {
  const d = new Date(new Date(value).getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** y-m with the day clamped to that month's length (31 Jan + 1 month → 28/29 Feb). */
function clampedDate(year: number, monthIndex: number, day: number): Date {
  const days = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, monthIndex, Math.min(day, days)));
}

/** Every due date from the start up to and including `until`, oldest first. */
export function premiumDueDates(policy: PremiumPolicyLike, until: Date): Date[] {
  const start = istDate(policy.startDate);
  const end = policy.endDate ? istDate(policy.endDate) : null;
  const limit = istDate(until);
  // A bad date would never compare greater than `last` and loop forever.
  if (Number.isNaN(start.getTime()) || Number.isNaN(limit.getTime())) return [];
  const last = end && end < limit ? end : limit;
  const day = policy.premiumDueDate && policy.premiumDueDate >= 1 && policy.premiumDueDate <= 31
    ? policy.premiumDueDate
    : start.getUTCDate();
  const step = PREMIUM_STEP_MONTHS[policy.premiumFrequency];

  const first = clampedDate(start.getUTCFullYear(), start.getUTCMonth(), day);
  if (!step) return first <= last ? [first] : []; // SINGLE (or unknown): once
  const dates: Date[] = [];
  for (let k = 0; ; k += 1) {
    const d = clampedDate(start.getUTCFullYear(), start.getUTCMonth() + k * step, day);
    if (d > last) break;
    dates.push(d);
  }
  return dates;
}

/**
 * A start date for a policy recorded by its next due date alone ("2027-03-15"): the last
 * due date on or before today, stepping back whole terms. Premiums repeat from the start's
 * month, so this keeps every due date (and the next one) where the policy says it is. A
 * single premium starts when it is due.
 */
export function termStartFor(nextDue: string, premiumFrequency: string, now: Date): string {
  const due = new Date(`${nextDue}T00:00:00.000Z`);
  const step = PREMIUM_STEP_MONTHS[premiumFrequency];
  if (!step || Number.isNaN(due.getTime())) return nextDue;
  const today = istDate(now);
  const day = due.getUTCDate();
  let d = due;
  for (let k = 1; d > today; k += 1) d = clampedDate(due.getUTCFullYear(), due.getUTCMonth() - k * step, day);
  return d.toISOString().slice(0, 10);
}

/** The next due date on or after today (IST), or null once the policy has ended. */
export function nextPremiumDue(policy: PremiumPolicyLike, now: Date): Date | null {
  const today = istDate(now);
  // Two full steps ahead always contains the next occurrence; a year covers every step.
  const horizon = new Date(today.getTime() + 2 * 366 * DAY_MS);
  return premiumDueDates(policy, horizon).find((d) => d >= today) ?? null;
}

export interface PremiumMonth<P> {
  year: number;
  /** 1–12 */
  month: number;
  dues: Array<{ policy: P; date: Date }>;
  total: number;
}

/** The twelve months of FY "2026-27" (Apr→Mar), each with the premiums due in it. */
export function premiumCalendar<P extends PremiumPolicyLike & { premiumAmount: number }>(
  policies: P[],
  fy: string,
): PremiumMonth<P>[] {
  const startYear = parseInt(fy.split('-')[0], 10);
  const fyStart = new Date(Date.UTC(startYear, 3, 1));
  const fyEnd = new Date(Date.UTC(startYear + 1, 2, 31));
  const months: PremiumMonth<P>[] = Array.from({ length: 12 }, (_, i) => ({
    year: i < 9 ? startYear : startYear + 1,
    month: ((i + 3) % 12) + 1,
    dues: [],
    total: 0,
  }));
  for (const policy of policies) {
    for (const date of premiumDueDates(policy, fyEnd)) {
      if (date < fyStart) continue;
      const slot = months[(date.getUTCMonth() + 9) % 12];
      slot.dues.push({ policy, date });
      slot.total += policy.premiumAmount;
    }
  }
  return months;
}

/** How early a payment can be and still count for the coming due, not the last one. */
// A week: well inside even a monthly policy's gap, so early and late never overlap.
export const EARLY_PAYMENT_DAYS = 7;

/**
 * The due date the policy's latest payment settled. A payment made up to
 * EARLY_PAYMENT_DAYS before a due pays that due; otherwise it pays the latest due on or
 * before it (a late payment settles the due it is late for, not the next one).
 */
export function settledDue(policy: PremiumPolicyLike, lastPaidDate: string | null | undefined): Date | null {
  if (!lastPaidDate) return null;
  const paid = istDate(lastPaidDate);
  const dues = premiumDueDates(policy, new Date(paid.getTime() + 400 * DAY_MS));
  const next = dues.find((d) => d > paid);
  if (next && next.getTime() - paid.getTime() <= EARLY_PAYMENT_DAYS * DAY_MS) return next;
  const onOrBefore = dues.filter((d) => d <= paid);
  return onOrBefore.length > 0 ? onOrBefore[onOrBefore.length - 1] : (next ?? null);
}

/** Whole IST days from today to `date` (negative once past). */
export function daysFromToday(date: Date, now: Date): number {
  return Math.round((date.getTime() - istDate(now).getTime()) / DAY_MS);
}

/** A schedule date as a local-midnight Date, for the dd/mm/yyyy formatters in lib/dateFormat. */
export function asLocalDate(date: Date): Date {
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}
