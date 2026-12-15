import { computeEmi, MAX_SCHEDULE_MONTHS } from './loanMath';

/**
 * Interest a loan has paid in a window, ESTIMATED by replaying it forward from the day it
 * was taken. The loan's stored outstandingBalance cannot be used for this: it is the figure
 * the user last entered (less any prepayments recorded since), not an amortised balance,
 * so a back-solve from it would put the wrong share of each EMI down to interest.
 *
 * The replay is monthly-rest reducing balance, the same simulation as the schedule view:
 * - pre-EMI months (disbursement to first EMI) pay interest only on the principal;
 * - each EMI pays the month's interest at the rate then in force, the rest is principal;
 * - an applied rate change takes effect from the first EMI on or after its date, with the
 *   EMI it set (or the EMI kept, when it stretched the tenure);
 * - a prepayment cuts the balance before the next EMI and, if it lowered the EMI, sets it;
 * - nothing is due after the loan was closed.
 *
 * It is an estimate: the bank uses daily rests and its own posting dates.
 */

export interface ReplayRateChange {
  effectiveFrom: Date;
  newRate: number;
  oldRate: number | null;
  newEmi: number | null;
  oldEmi: number | null;
}

export interface ReplayPrepayment {
  date: Date;
  amount: number;
  reducedEmi: number | null;
}

export interface ReplayLoan {
  principalAmount: number;
  /** The rate now, after every applied change. */
  interestRate: number;
  /** The EMI now, after every applied change and EMI-lowering prepayment. */
  emiAmount: number;
  emiDate: number;
  tenureMonths: number;
  disbursementDate: Date;
  firstEmiDate: Date | null;
  /** Applied changes only (appliedAt set, no failedReason). */
  rateChanges: ReplayRateChange[];
  prepayments: ReplayPrepayment[];
  /** When a prepayment closed the loan. The replay's amortised balance runs higher than
   *  the stored one, so it would otherwise keep charging interest after the real close. */
  closedAt?: Date | null;
}

export interface ReplayResult {
  interest: number;
  /** Full EMIs (not pre-EMI payments) that fell in the window. */
  emis: number;
  /** The amortised balance at `to`: after every EMI due and prepayment made by then. 0 once
   *  the loan was closed. What the schedule says is owed, to set beside the stored figure. */
  balance: number;
}

const IST_OFFSET_MS = 330 * 60 * 1000;

/** The IST calendar year and month (0-11) a moment falls in. */
function istYearMonth(d: Date): { y: number; m: number } {
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth() };
}

/** IST midnight of `day` in the month `offset` months after (y, m), the day clamped. */
function istMonthDay(y: number, m: number, offset: number, day: number): Date {
  const first = new Date(Date.UTC(y, m + offset, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last)) - IST_OFFSET_MS);
}

/**
 * The rate and EMI the loan started with, read back through its history; null when the
 * history does not say (an applied change missing its old figures).
 */
function startingTerms(loan: ReplayLoan, changes: ReplayRateChange[], prepayments: ReplayPrepayment[]) {
  const first = changes[0];
  if (first && first.oldRate === null) return null;
  const rate = first ? first.oldRate! : loan.interestRate;
  if (!(rate > 0)) return null;

  const firstLowering = prepayments.find((p) => p.reducedEmi !== null);
  let emi: number | null;
  if (first && (!firstLowering || first.effectiveFrom <= firstLowering.date)) {
    // The first EMI change on record was this rate change: it knows the EMI before it.
    emi = first.oldEmi ?? loan.emiAmount;
  } else if (firstLowering) {
    // A prepayment lowered the EMI first and kept no record of the old one: the EMI the
    // loan was set up with is the one for its principal, rate and tenure.
    emi = computeEmi(loan.principalAmount, rate, loan.tenureMonths);
  } else {
    emi = loan.emiAmount;
  }
  return emi && emi > 0 ? { rate, emi } : null;
}

/** Null when the loan's start data is incomplete, so a figure would be a guess. */
export function replayLoanInterest(loan: ReplayLoan, from: Date, to: Date): ReplayResult | null {
  if (!(loan.principalAmount > 0) || !(loan.emiDate >= 1)) return null;
  const changes = [...loan.rateChanges].sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime());
  const prepayments = [...loan.prepayments].sort((a, b) => a.date.getTime() - b.date.getTime());
  const start = startingTerms(loan, changes, prepayments);
  if (!start) return null;

  let { rate, emi } = start;
  let balance = loan.principalAmount;
  let interest = 0;
  let emis = 0;
  const inWindow = (d: Date) => d >= from && d <= to;

  // The first EMI: the date on file, else the EMI day in the month after disbursement.
  const disb = istYearMonth(loan.disbursementDate);
  const firstEmi = loan.firstEmiDate ?? istMonthDay(disb.y, disb.m, 1, loan.emiDate);
  const fe = istYearMonth(firstEmi);

  // Pre-EMI: one interest-only payment a month before the first EMI, on the principal.
  const preEmiMonths = (fe.y - disb.y) * 12 + (fe.m - disb.m) - 1;
  for (let k = preEmiMonths; k >= 1; k--) {
    const due = istMonthDay(fe.y, fe.m, -k, loan.emiDate);
    if (inWindow(due)) interest += (balance * rate) / 1200;
  }

  let ci = 0;
  let pi = 0;
  for (let n = 0; n < MAX_SCHEDULE_MONTHS * 2 && balance > 0.5; n++) {
    const due = istMonthDay(fe.y, fe.m, n, loan.emiDate);
    if (due > to) break;
    if (loan.closedAt && due > loan.closedAt) break;
    while (ci < changes.length && changes[ci].effectiveFrom <= due) {
      rate = changes[ci].newRate;
      emi = changes[ci].newEmi ?? emi;
      ci++;
    }
    while (pi < prepayments.length && prepayments[pi].date <= due) {
      balance = Math.max(balance - prepayments[pi].amount, 0);
      emi = prepayments[pi].reducedEmi ?? emi;
      pi++;
    }
    if (balance <= 0.5) break;
    const monthInterest = (balance * rate) / 1200;
    // An EMI below the month's interest leaves the shortfall on the balance.
    balance = Math.max(balance + monthInterest - emi, 0);
    if (inWindow(due)) {
      interest += monthInterest;
      emis += 1;
    }
  }
  // Prepayments after the last EMI replayed, up to `to`, still came off.
  while (pi < prepayments.length && prepayments[pi].date <= to) {
    balance = Math.max(balance - prepayments[pi].amount, 0);
    pi++;
  }
  if (loan.closedAt && loan.closedAt <= to) balance = 0;
  return { interest: Math.round(interest * 100) / 100, emis, balance: Math.round(balance * 100) / 100 };
}
