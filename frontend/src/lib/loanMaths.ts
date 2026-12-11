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

/** "’27" — the two-digit year under a chart bar. */
export function shortYear(year: number): string {
  return `’${String(year).slice(-2)}`;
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

export interface YearSplit {
  year: number;
  principal: number;
  interest: number;
}

/** Schedule rows grouped by the calendar year each EMI falls in; row i is paid on dates[i]. */
export function splitByYear(rows: Array<{ principal: number; interest: number }>, dates: Date[]): YearSplit[] {
  const years: YearSplit[] = [];
  rows.forEach((row, i) => {
    const date = dates[i];
    if (!date) return;
    const year = date.getFullYear();
    let slot = years[years.length - 1];
    if (!slot || slot.year !== year) {
      slot = { year, principal: 0, interest: 0 };
      years.push(slot);
    }
    slot.principal += row.principal;
    slot.interest += row.interest;
  });
  return years;
}

/**
 * The last year, counting from the first, in which interest is still the larger part of
 * the EMIs. Null when principal already leads in the first year.
 */
export function interestLeadsUntil(years: YearSplit[]): number | null {
  let last: number | null = null;
  for (const y of years) {
    if (y.interest > y.principal) last = y.year;
    else break;
  }
  return last;
}
