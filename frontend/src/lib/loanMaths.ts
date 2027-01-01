/**
 * Loan arithmetic the Loans page needs between server round trips.
 *
 * The schedule a loan actually follows comes from the backend
 * (GET /loans/:id/amortization-schedule) and is never recomputed here. What lives here
 * is what a slider cannot wait for: the what-if of a prepayment, re-run on every drag.
 * `amortise` mirrors backend loanService.buildAmortizationSchedule step for step (same
 * 0.5 rupee stop, same 360-month cap, same principal clamp) and `emiFor` mirrors its
 * computeEmi, so the simulator's baseline agrees with the schedule the page shows.
 * The tests pin both against hand-checked figures; if the backend formula changes,
 * these must change with it.
 *
 * Dates are local calendar dates (the app runs in IST), built with the Date(y, m, d)
 * constructor so month arithmetic never drifts across a DST or UTC boundary.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The backend stops a schedule once the balance is under half a rupee. */
const SETTLED_BELOW = 0.5;
/** And never runs one past 30 years. */
export const MAX_SCHEDULE_MONTHS = 360;
/** How far an existing loan's baseline payoff is followed (mirrors backend loanMath.ts). */
export const CURRENT_PAYOFF_MONTHS = 1200;
/** Maximum simulated annual interest rate (mirrors backend routes/loans.ts). */
export const MAX_SIMULATED_RATE = 50;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th … 21st, 22nd, 23rd … 31st. */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/** "Oct 2038". Not toLocaleDateString: en-IN renders September as "Sept". */
export function monthYear(date: Date): string {
  return `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/**
 * The reducing-balance EMI, P·r·(1+r)^n / ((1+r)^n − 1) with r the monthly rate, exactly
 * as backend utils/loanMath computeEmi works it out: rounded UP to the paisa (so it always
 * clears the first month's interest), and null where that returns null — a zero rate,
 * nothing to repay, no months, or a figure that isn't a number.
 */
export function emiFor(principal: number, annualRatePct: number, months: number): number | null {
  if (!(principal > 0) || !(annualRatePct > 0) || !(months > 0)) return null;
  const r = annualRatePct / 100 / 12;
  const growth = (1 + r) ** months;
  const exact = (principal * r * growth) / (growth - 1);
  return Number.isFinite(exact) ? Math.ceil(exact * 100) / 100 : null;
}

export interface AmortisationStep {
  principal: number;
  interest: number;
  closingBalance: number;
}

/**
 * Month-by-month repayment at a fixed EMI. Null when the EMI does not even cover the
 * first month's interest: the balance would grow for ever (the backend answers 400).
 */
export function amortise(
  outstanding: number,
  annualRatePct: number,
  emi: number,
  cap = MAX_SCHEDULE_MONTHS,
): AmortisationStep[] | null {
  if (![outstanding, annualRatePct, emi].every(Number.isFinite)) return null;
  const r = annualRatePct / 100 / 12;
  if (outstanding > 0 && emi <= outstanding * r) return null;
  const steps: AmortisationStep[] = [];
  let balance = outstanding;
  while (balance > SETTLED_BELOW && steps.length < cap) {
    const interest = balance * r;
    const principal = Math.min(emi - interest, balance);
    const closingBalance = Math.max(balance - principal, 0);
    steps.push({ principal, interest, closingBalance });
    balance = closingBalance;
  }
  return steps;
}

const totalInterest = (steps: AmortisationStep[]) => steps.reduce((s, x) => s + x.interest, 0);

export interface PrepaymentOutcome {
  /** What was actually applied: never more than the outstanding balance. */
  amount: number;
  /** The prepayment clears the loan outright. */
  closesLoan: boolean;
  /** Months left on the current schedule, before any prepayment. */
  monthsLeft: number;
  /** Keep paying the same EMI; the loan ends sooner. */
  keepEmi: { months: number; monthsSooner: number; interestSaved: number };
  /** Keep the end date; the EMI is re-worked over the months left. */
  keepTenure: { emi: number; emiDrop: number; interestSaved: number };
}

/**
 * A one-off prepayment made today, both ways a lender can apply it. Mirrors the backend
 * simulation (POST /loans/:id/prepayment-simulation), which the Record prepayment dialog
 * still calls before anything is saved; this one only has to keep up with a slider.
 */
export function simulatePrepayment(
  outstanding: number,
  annualRatePct: number,
  emi: number,
  prepayment: number,
): PrepaymentOutcome | null {
  const current = amortise(outstanding, annualRatePct, emi);
  if (!current) return null;
  const amount = Math.min(Math.max(prepayment, 0), Math.max(outstanding, 0));
  const remaining = Math.max(outstanding - amount, 0);
  const before = totalInterest(current);

  // At the same EMI the balance only shrinks faster, so this can never return null.
  const shorter = amortise(remaining, annualRatePct, emi) ?? [];
  // Where there's no EMI formula (a zero rate) the backend keeps the EMI; a cleared loan has none.
  const newEmi = remaining > 0 ? emiFor(remaining, annualRatePct, current.length) ?? emi : 0;
  const lower = remaining > 0 ? amortise(remaining, annualRatePct, newEmi) ?? [] : [];

  return {
    amount,
    closesLoan: remaining <= SETTLED_BELOW,
    monthsLeft: current.length,
    keepEmi: {
      months: shorter.length,
      monthsSooner: current.length - shorter.length,
      interestSaved: before - totalInterest(shorter),
    },
    keepTenure: {
      emi: newEmi,
      emiDrop: emi - newEmi,
      interestSaved: before - totalInterest(lower),
    },
  };
}

/** The local date `months` after `date`, day clamped to the target month's length. */
export function addCalendarMonths(date: Date, months: number): Date {
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(date.getDate(), lastDay));
}

/**
 * The next EMI on or after `from`: this month if its day has not passed, else next.
 * An EMI due today counts as still to pay.
 */
export function nextEmiDate(emiDay: number, from: Date): Date {
  const thisMonth = new Date(from.getFullYear(), from.getMonth(), emiDay);
  const today = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  return thisMonth >= today ? thisMonth : addCalendarMonths(thisMonth, 1);
}

/** The `count` EMI dates from the next one, a month apart. */
export function upcomingEmiDates(emiDay: number, from: Date, count: number): Date[] {
  const first = nextEmiDate(emiDay, from);
  return Array.from({ length: count }, (_, i) => addCalendarMonths(first, i));
}

/**
 * How many EMIs have fallen due by `now`, counting the first: what the schedule says has
 * been paid. Capped at the tenure; zero before the first EMI.
 */
export function emisDue(firstEmi: Date, now: Date, tenureMonths: number): number {
  const months = (now.getFullYear() - firstEmi.getFullYear()) * 12
    + (now.getMonth() - firstEmi.getMonth())
    + (now.getDate() >= firstEmi.getDate() ? 1 : 0);
  return Math.min(Math.max(months, 0), Math.max(tenureMonths, 0));
}

/** Share of the borrowed principal already repaid, 0–100. */
export function principalRepaidPct(principal: number, outstanding: number): number {
  if (!(principal > 0)) return 0;
  return Math.min(Math.max(((principal - outstanding) / principal) * 100, 0), 100);
}

/** The financial year a date falls in, named by the year it ends: 15 Jan 2027 → 2027. */
export function fyEnding(date: Date): number {
  return date.getMonth() >= 3 ? date.getFullYear() + 1 : date.getFullYear();
}

/** "FY27" — the short name under a chart bar. */
export function fyShort(fyEndYear: number): string {
  return `FY${String(fyEndYear).slice(-2)}`;
}

export interface FySplit {
  /** The year the FY ends in. */
  fy: number;
  principal: number;
  interest: number;
}

/** Schedule rows grouped by the financial year each EMI falls in; row i is paid on dates[i]. */
export function splitByFY(rows: Array<{ principal: number; interest: number }>, dates: Date[]): FySplit[] {
  const years: FySplit[] = [];
  rows.forEach((row, i) => {
    const date = dates[i];
    if (!date) return;
    const fy = fyEnding(date);
    let slot = years[years.length - 1];
    if (!slot || slot.fy !== fy) {
      slot = { fy, principal: 0, interest: 0 };
      years.push(slot);
    }
    slot.principal += row.principal;
    slot.interest += row.interest;
  });
  return years;
}

export type PrepaymentMode = 'keepEmi' | 'keepTenure';

/**
 * The month-by-month schedule after a one-off prepayment today, applied either way a
 * lender can: same EMI and an earlier end, or the same end and a lower EMI (re-worked over
 * the months left, as simulatePrepayment does). Null when the EMI does not cover a month's
 * interest; an empty list when the prepayment clears the loan.
 */
export function scheduleAfterPrepayment(
  outstanding: number,
  annualRatePct: number,
  emi: number,
  prepayment: number,
  mode: PrepaymentMode,
): AmortisationStep[] | null {
  const current = amortise(outstanding, annualRatePct, emi);
  if (!current) return null;
  const remaining = Math.max(outstanding - Math.min(Math.max(prepayment, 0), Math.max(outstanding, 0)), 0);
  if (remaining <= SETTLED_BELOW) return [];
  if (mode === 'keepEmi') return amortise(remaining, annualRatePct, emi) ?? [];
  const newEmi = emiFor(remaining, annualRatePct, current.length) ?? emi;
  return amortise(remaining, annualRatePct, newEmi) ?? [];
}

/**
 * Like `amortise`, but returns null when the schedule hits `cap` with balance still owed —
 * mirroring backend `loanMath.ts:payoff` so TOO_LONG is never confused with a paid-off loan.
 */
export function amortiseSettled(
  outstanding: number,
  annualRatePct: number,
  emi: number,
  cap = MAX_SCHEDULE_MONTHS,
): AmortisationStep[] | null {
  const steps = amortise(outstanding, annualRatePct, emi, cap);
  if (!steps) return null;
  if (outstanding > SETTLED_BELOW && (steps.length === 0 || steps[steps.length - 1].closingBalance > SETTLED_BELOW)) {
    return null;
  }
  return steps;
}

export type RateChangeFailure = 'EMI_TOO_LOW' | 'TOO_LONG';

export interface RateChangeOutcome {
  currentRate: number;
  newRate: number;
  /** Months left on the current schedule before the rate change. */
  monthsLeft: number;
  /** Total remaining interest at the current rate. */
  currentInterest: number;
  /** Keep paying the same EMI; tenure and end date move. */
  keepEmi:
    | { ok: true; months: number; monthsDelta: number; totalInterest: number; interestDelta: number }
    | { ok: false; reason: RateChangeFailure };
  /** Keep the same remaining tenure; the EMI is recalculated. */
  keepTenure: {
    emi: number;
    emiDelta: number;
    months: number;
    totalInterest: number;
    interestDelta: number;
  };
}

/** Default simulated rate: +0.50% (typical RBI reset comparison), clamped to valid bounds. */
export function startingSimulatedRate(currentRatePct: number): number {
  const current = round2(currentRatePct);
  if (round2(current + 0.5) <= MAX_SIMULATED_RATE) return round2(current + 0.5);
  return Math.max(0.05, round2(current - 0.5));
}

/**
 * What a rate change today does under both lender strategies (keep EMI vs keep tenure).
 * Mirrors backend `loanMath.ts:planRateChange` so live slider figures match the server preview.
 */
export function simulateRateChange(
  outstanding: number,
  currentRatePct: number,
  emi: number,
  newRatePct: number,
): RateChangeOutcome | null {
  if (![outstanding, currentRatePct, emi, newRatePct].every(Number.isFinite)) return null;
  const newRate = round2(newRatePct);
  if (!(outstanding > SETTLED_BELOW) || !(newRate > 0)) return null;
  const base = amortiseSettled(outstanding, currentRatePct, emi, CURRENT_PAYOFF_MONTHS);
  if (!base) return null;

  const currentRate = round2(currentRatePct);
  const currentInterest = totalInterest(base);

  // At 0% change, report exact baseline unchanged rather than re-spreading a partial final EMI.
  if (newRate === currentRate) {
    return {
      currentRate,
      newRate,
      monthsLeft: base.length,
      currentInterest,
      keepEmi: { ok: true, months: base.length, monthsDelta: 0, totalInterest: currentInterest, interestDelta: 0 },
      keepTenure: { emi, emiDelta: 0, months: base.length, totalInterest: currentInterest, interestDelta: 0 },
    };
  }

  const keepEmiCap = Math.max(MAX_SCHEDULE_MONTHS, base.length);
  const sameEmiSteps = amortiseSettled(outstanding, newRate, emi, keepEmiCap);
  const keepEmi: RateChangeOutcome['keepEmi'] = sameEmiSteps
    ? {
      ok: true,
      months: sameEmiSteps.length,
      monthsDelta: sameEmiSteps.length - base.length,
      totalInterest: totalInterest(sameEmiSteps),
      interestDelta: totalInterest(sameEmiSteps) - currentInterest,
    }
    : {
      ok: false,
      reason: emi > outstanding * (newRate / 100 / 12) ? 'TOO_LONG' : 'EMI_TOO_LOW',
    };

  const newEmi = emiFor(outstanding, newRate, base.length) ?? emi;
  const sameTenureSteps = amortiseSettled(outstanding, newRate, newEmi, base.length) ?? [];
  const sameTenureInterest = totalInterest(sameTenureSteps);

  return {
    currentRate,
    newRate,
    monthsLeft: base.length,
    currentInterest,
    keepEmi,
    keepTenure: {
      emi: newEmi,
      emiDelta: newEmi - emi,
      months: sameTenureSteps.length,
      totalInterest: sameTenureInterest,
      interestDelta: sameTenureInterest - currentInterest,
    },
  };
}

/**
 * Month-by-month schedule after a simulated rate change, for `InterestByYear`.
 * Returns null when the baseline cannot settle or `keepEmi` fails (`EMI_TOO_LOW`/`TOO_LONG`).
 */
export function scheduleAfterRateChange(
  outstanding: number,
  currentRatePct: number,
  emi: number,
  newRatePct: number,
  mode: PrepaymentMode,
): AmortisationStep[] | null {
  if (![outstanding, currentRatePct, emi, newRatePct].every(Number.isFinite)) return null;
  const newRate = round2(newRatePct);
  if (!(outstanding > SETTLED_BELOW) || !(newRate > 0)) return null;
  const base = amortiseSettled(outstanding, currentRatePct, emi, CURRENT_PAYOFF_MONTHS);
  if (!base) return null;

  if (newRate === round2(currentRatePct)) return base;

  if (mode === 'keepEmi') {
    return amortiseSettled(outstanding, newRate, emi, Math.max(MAX_SCHEDULE_MONTHS, base.length));
  }
  const newEmi = emiFor(outstanding, newRate, base.length) ?? emi;
  return amortiseSettled(outstanding, newRate, newEmi, base.length);
}
