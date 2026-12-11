/**
 * Loan derivation maths.
 *
 * Lives in `backend/src/utils/` and NOT in the repo-root `shared/` directory, despite
 * the frontend needing the same numbers. `backend/tsconfig.json` sets
 * `"rootDir": "./src"`, so a `../shared` import fails to compile (TS6059) — and
 * `backend/Dockerfile` runs `tsc ... || true`, which swallows that error. The emitted
 * JS would carry a bare `require("@shared/...")` that resolves nowhere at runtime,
 * because the backend has no `tsconfig-paths`/`module-alias`. The result would be a
 * crash-looping container while the whole test suite reported success.
 *
 * The frontend gets these values from `POST /api/loans/derive` instead.
 */

/**
 * Monthly EMI for a reducing-balance loan:  P·r·(1+r)^n / ((1+r)^n − 1)
 *
 * Returns `null` rather than `NaN` for non-positive inputs, so a form computing this
 * live as the user types (rate still empty, principal half-entered) gets a value it can
 * skip on instead of writing `NaN` into a field.
 *
 * ROUNDS UP, deliberately. `buildAmortizationSchedule` rejects any EMI that does not
 * exceed the first month's interest, and rounding to the nearest paisa can push the
 * exact EMI *below* that floor — e.g. P=₹100 at 24% over 360 months gives 2.001604,
 * which `Math.round` turns into 2.00 against a 2.000000 floor, and the loan is then
 * rejected by the very app that suggested the figure. `Math.ceil` is always ≥ exact, so
 * it always clears the guard.
 */
export function computeEmi(
  principal: number,
  annualRatePct: number,
  tenureMonths: number,
): number | null {
  if (!(principal > 0) || !(annualRatePct > 0) || !(tenureMonths > 0)) return null;

  const monthlyRate = annualRatePct / 100 / 12;
  const growth = Math.pow(1 + monthlyRate, tenureMonths);
  const exact = (principal * monthlyRate * growth) / (growth - 1);

  if (!Number.isFinite(exact)) return null;
  return Math.ceil(exact * 100) / 100;
}

/**
 * Whole months between two dates, floored, never negative.
 *
 * Counts a month only once the day-of-month is reached, so 15 Jan -> 14 Feb is 0 months
 * and 15 Jan -> 15 Feb is 1. That matches how interest accrues in monthly rests.
 */
export function monthsBetween(from: Date, to: Date): number {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  let months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
  if (to.getDate() < from.getDate()) months -= 1;
  return Math.max(months, 0);
}

/**
 * Total pre-EMI interest: the interest accruing between disbursement and the first full
 * EMI. During that window only interest is paid, so the principal does not amortise and
 * the outstanding balance stays flat.
 *
 * Returns `null` when there is no gap (first EMI in the same month as disbursement) —
 * the ordinary case, where there is no pre-EMI at all.
 */
export function computePreEmi(
  disbursedAmount: number,
  annualRatePct: number,
  disbursementDate: Date,
  firstEmiDate: Date,
): number | null {
  if (!(disbursedAmount > 0) || !(annualRatePct > 0)) return null;

  const months = monthsBetween(disbursementDate, firstEmiDate);
  if (months <= 0) return null;

  const monthly = disbursedAmount * annualRatePct / 100 / 12;
  return Math.ceil(monthly * months * 100) / 100;
}

/** The recurring monthly interest-only payment during that same window. */
export function computeMonthlyPreEmi(
  disbursedAmount: number,
  annualRatePct: number,
): number | null {
  if (!(disbursedAmount > 0) || !(annualRatePct > 0)) return null;
  return Math.ceil((disbursedAmount * annualRatePct / 100 / 12) * 100) / 100;
}

/**
 * Add whole months, clamping the day to the target month's length.
 *
 * `Date.setMonth` overflows instead: 31 Jan + 1 month yields 3 March, silently skipping
 * February. That matters here because an end date derived by overflow would disagree
 * with the loan's actual final payment date.
 *
 * NOTE: `loanService.buildAmortizationSchedule` still uses raw `setMonth` for its row
 * dates, so a schedule for a loan disbursed on the 29th-31st drifts relative to this.
 * Pre-existing; tracked as debt rather than changed inside a security-sensitive task.
 */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const targetMonth = result.getMonth() + months;
  const day = result.getDate();

  result.setDate(1);
  result.setMonth(targetMonth);

  const daysInTarget = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(day, daysInTarget));
  return result;
}

/**
 * Final payment date — `tenureMonths` of full EMIs counted from the FIRST EMI, not from
 * disbursement. A pre-EMI period therefore pushes the end date out by exactly the gap
 * between the two dates, without the caller having to compute that gap.
 *
 * Falls back to disbursement when `firstEmiDate` is absent (no pre-EMI period).
 */
export function deriveEndDate(
  disbursementDate: Date,
  tenureMonths: number,
  firstEmiDate?: Date | null,
): Date | null {
  if (!(tenureMonths > 0) || Number.isNaN(disbursementDate.getTime())) return null;

  // The no-firstEmiDate branch counts from disbursement, which implies the first EMI is
  // one month later — so `tenureMonths` from disbursement is the last payment. Counting
  // from an explicit firstEmiDate must therefore use tenure-1, or the same loan stated
  // both ways comes out a month apart and lingers as a liability after it is repaid.
  if (firstEmiDate && !Number.isNaN(firstEmiDate.getTime()) && firstEmiDate > disbursementDate) {
    return addMonths(firstEmiDate, tenureMonths - 1);
  }
  return addMonths(disbursementDate, tenureMonths);
}

/** A schedule longer than this is treated as unpayable, matching the schedule view's cap. */
export const MAX_SCHEDULE_MONTHS = 360;

/**
 * How far a loan's payoff as it stands is followed. A loan can already be past 30 years
 * (entered that way, or stretched by earlier rate rises); it must still be prepayable,
 * and a change that leaves it no longer than it was is not refused for its length.
 */
const CURRENT_PAYOFF_MONTHS = 1200;

/**
 * Months to clear `outstanding` paying `emi` a month at `annualRatePct`, and the interest
 * paid on the way — the same monthly simulation as `buildAmortizationSchedule`, so a plan
 * built here matches the schedule the loan then shows.
 *
 * Null when the EMI does not exceed the first month's interest (the balance would never
 * fall) or when paying it off would take more than MAX_SCHEDULE_MONTHS: the schedule
 * silently stops at that cap, so a longer plan would save a wrong tenure and end date.
 */
export function payoff(
  outstanding: number,
  annualRatePct: number,
  emi: number,
  maxMonths: number = MAX_SCHEDULE_MONTHS,
): { months: number; interest: number } | null {
  if (!(outstanding > 0.5)) return { months: 0, interest: 0 };
  const monthlyRate = annualRatePct / 100 / 12;
  if (!(emi > outstanding * monthlyRate)) return null;
  let balance = outstanding;
  let months = 0;
  let interest = 0;
  while (balance > 0.5) {
    if (months >= maxMonths) return null;
    months += 1;
    const monthInterest = balance * monthlyRate;
    interest += monthInterest;
    balance = Math.max(balance - Math.min(emi - monthInterest, balance), 0);
  }
  return { months, interest };
}

/** The loan figures a rate change or prepayment is planned from. */
export interface LoanState {
  outstanding: number;
  rate: number;
  emi: number;
  /** TOTAL tenure from the first EMI (or disbursement), not months remaining. */
  tenureMonths: number;
  disbursementDate: Date;
  firstEmiDate: Date | null;
  endDate: Date;
}

export type PlanFailure = 'NOTHING_OWED' | 'EMI_TOO_LOW' | 'TOO_LONG';

/** Why a plan failed, worded for the person recording it. */
export const PLAN_FAILURE_MESSAGES: Record<PlanFailure, string> = {
  NOTHING_OWED: 'Nothing is owed on this loan',
  EMI_TOO_LOW: 'At this rate the EMI no longer covers the interest. Ask the bank to raise the EMI instead.',
  TOO_LONG: 'At this rate the loan would run past 30 years. Ask the bank to raise the EMI instead.',
};

export interface LoanPlan {
  newEmi: number;
  newTenureMonths: number;
  newEndDate: Date;
  remainingBefore: number;
  remainingAfter: number;
  interestBefore: number;
  interestAfter: number;
}

function failureFor(outstanding: number, annualRatePct: number, emi: number): PlanFailure {
  return emi > outstanding * (annualRatePct / 100 / 12) ? 'TOO_LONG' : 'EMI_TOO_LOW';
}

/** Total tenure once `remaining` more EMIs are paid, and the end date that implies. */
function tenureFor(loan: LoanState, before: number, remaining: number) {
  // Months already paid. Never below 0: a loan saved with a tenure shorter than what is
  // now left (hand-edited, or entered mid-life) would otherwise shrink the new tenure.
  const elapsed = Math.max(loan.tenureMonths - before, 0);
  const newTenureMonths = elapsed + remaining;
  const newEndDate = deriveEndDate(loan.disbursementDate, newTenureMonths, loan.firstEmiDate) ?? loan.endDate;
  return { newTenureMonths, newEndDate };
}

/**
 * What a new rate does to a loan, from its balance now.
 *  - KEEP_EMI: same EMI, so the number of months left moves (and the end date with it).
 *  - KEEP_TENURE: same end date, so the EMI is worked out again over the months left.
 */
export function planRateChange(
  loan: LoanState,
  newRate: number,
  adjust: 'KEEP_EMI' | 'KEEP_TENURE',
): { ok: true; plan: LoanPlan } | { ok: false; reason: PlanFailure } {
  if (!(loan.outstanding > 0.5)) return { ok: false, reason: 'NOTHING_OWED' };
  const before = payoff(loan.outstanding, loan.rate, loan.emi, CURRENT_PAYOFF_MONTHS);
  if (!before) return { ok: false, reason: failureFor(loan.outstanding, loan.rate, loan.emi) };

  if (adjust === 'KEEP_EMI') {
    // Past 30 years is refused only if the change makes the loan longer than it already is.
    const after = payoff(loan.outstanding, newRate, loan.emi, Math.max(MAX_SCHEDULE_MONTHS, before.months));
    if (!after) return { ok: false, reason: failureFor(loan.outstanding, newRate, loan.emi) };
    return {
      ok: true,
      plan: {
        newEmi: loan.emi,
        ...tenureFor(loan, before.months, after.months),
        remainingBefore: before.months,
        remainingAfter: after.months,
        interestBefore: before.interest,
        interestAfter: after.interest,
      },
    };
  }

  // computeEmi rounds up, so the new EMI always clears the interest and pays off in at
  // most `before.months`; positive inputs make it non-null.
  const newEmi = computeEmi(loan.outstanding, newRate, before.months) as number;
  const after = payoff(loan.outstanding, newRate, newEmi, before.months) as { months: number; interest: number };
  return {
    ok: true,
    plan: {
      newEmi,
      newTenureMonths: loan.tenureMonths,
      newEndDate: loan.endDate,
      remainingBefore: before.months,
      remainingAfter: after.months,
      interestBefore: before.interest,
      interestAfter: after.interest,
    },
  };
}

/**
 * What a prepayment does to a loan. `reduce_tenure` keeps the EMI and finishes sooner;
 * `reduce_emi` keeps the end date and lowers the EMI. A prepayment of the whole balance
 * closes the loan (`closes: true`), leaving the EMI and end date as they were.
 */
export function planPrepayment(
  loan: LoanState,
  amount: number,
  mode: 'reduce_tenure' | 'reduce_emi',
): { ok: true; plan: LoanPlan & { closes: boolean } } | { ok: false; reason: PlanFailure } {
  if (!(loan.outstanding > 0.5)) return { ok: false, reason: 'NOTHING_OWED' };
  const before = payoff(loan.outstanding, loan.rate, loan.emi, CURRENT_PAYOFF_MONTHS);
  if (!before) return { ok: false, reason: failureFor(loan.outstanding, loan.rate, loan.emi) };
  const left = Math.max(loan.outstanding - amount, 0);
  if (left <= 0.5) {
    return {
      ok: true,
      plan: {
        newEmi: loan.emi,
        newTenureMonths: loan.tenureMonths,
        newEndDate: loan.endDate,
        remainingBefore: before.months,
        remainingAfter: 0,
        interestBefore: before.interest,
        interestAfter: 0,
        closes: true,
      },
    };
  }
  const newEmi = mode === 'reduce_emi' ? (computeEmi(left, loan.rate, before.months) as number) : loan.emi;
  // Paying part of the balance off only shortens the payoff at the same EMI, and the
  // reduce_emi EMI is worked out to clear it within `before.months`: never null.
  const after = payoff(left, loan.rate, newEmi, before.months) as { months: number; interest: number };
  const tenure = mode === 'reduce_emi'
    ? { newTenureMonths: loan.tenureMonths, newEndDate: loan.endDate }
    : tenureFor(loan, before.months, after.months);
  return {
    ok: true,
    plan: {
      newEmi,
      ...tenure,
      remainingBefore: before.months,
      remainingAfter: after.months,
      interestBefore: before.interest,
      interestAfter: after.interest,
      closes: false,
    },
  };
}
