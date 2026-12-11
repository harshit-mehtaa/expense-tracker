/**
 * Fixed and recurring deposit arithmetic for Accounts & deposits: the maturity
 * calculator, and what the deposits you hold are worth and have earned so far.
 *
 * One convention throughout: interest compounds quarterly, as most Indian banks do, and
 * a part quarter grows by the same rate pro rata (`(1 + r/400)^(quarters)` with
 * fractional quarters). Banks differ in how they treat a broken quarter (some pay simple
 * interest for it), so figures here can sit a few rupees off a bank's own; the stored
 * `maturityAmount` from the bank is what the tables show wherever it exists.
 *
 * Pure and frontend-only. Dates are plain `Date`s; the caller decides what "now" is.
 */

const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365;

/** How much ₹1 grows to over `years` at `ratePct` a year, compounded quarterly. */
export function quarterlyGrowth(ratePct: number, years: number): number {
  if (years <= 0) return 1;
  return (1 + ratePct / 400) ** (4 * years);
}

/** A lump sum left for `months`: P × (1 + r/400)^(months/3). */
export function fdMaturity(principal: number, ratePct: number, months: number): number {
  return principal * quarterlyGrowth(ratePct, months / 12);
}

/**
 * The standard Indian RD formula: the instalment paid k months before maturity grows for
 * k months, so M = Σ R × (1 + r/400)^(k/3) for k = 1..n. Banks publish it in the closed
 * form R × ((1+i)^(n/3) − 1) / (1 − (1+i)^(−1/3)); the sum is the same number and reads
 * as what actually happens to each instalment.
 */
export function rdMaturity(monthly: number, ratePct: number, months: number): number {
  let total = 0;
  for (let k = 1; k <= months; k += 1) total += monthly * quarterlyGrowth(ratePct, k / 12);
  return total;
}

export type DepositKind = 'FD' | 'RD';

export interface MaturityQuote {
  maturity: number;
  /** What you pay in: the lump sum, or every instalment. */
  invested: number;
  interest: number;
}

/** The calculator's answer for a deposit you might open. */
export function quoteMaturity(kind: DepositKind, amount: number, ratePct: number, months: number): MaturityQuote {
  const maturity = kind === 'FD' ? fdMaturity(amount, ratePct, months) : rdMaturity(amount, ratePct, months);
  const invested = kind === 'FD' ? amount : amount * months;
  return { maturity, invested, interest: maturity - invested };
}

export type InterestPayout = 'CUMULATIVE' | 'MONTHLY' | 'QUARTERLY';

/**
 * A deposit about to be recorded, quoted as the server will store it
 * (investmentService `calcFDMaturity`): an FD whose interest is paid out earns simple
 * interest, the principal comes back at maturity, and "maturity" is the two together.
 */
export function quoteDeposit(kind: DepositKind, amount: number, ratePct: number, months: number, payout: InterestPayout = 'CUMULATIVE'): MaturityQuote {
  if (kind === 'RD' || payout === 'CUMULATIVE') return quoteMaturity(kind, amount, ratePct, months);
  const interest = amount * (ratePct / 100) * (months / 12);
  return { maturity: amount + interest, invested: amount, interest };
}

// ─── Deposits you hold ────────────────────────────────────────────────────────

export interface HeldFD {
  principal: number;
  ratePct: number;
  /** CUMULATIVE reinvests interest; MONTHLY / QUARTERLY pay it out, so the sum stays put. */
  payout: string;
  start: Date;
  maturity: Date;
  /** The bank's maturity figure, when known: a cumulative FD is never worth more. */
  maturityAmount?: number;
}

export interface HeldRD {
  monthly: number;
  ratePct: number;
  tenureMonths: number;
  start: Date;
  maturity: Date;
}

const yearsBetween = (from: Date, to: Date) => Math.max(0, (to.getTime() - from.getTime()) / DAY_MS / DAYS_PER_YEAR);
const clampDate = (d: Date, lo: Date, hi: Date) => new Date(Math.min(Math.max(d.getTime(), lo.getTime()), hi.getTime()));

/**
 * What an FD is worth on a date: the principal plus any interest it has reinvested,
 * never above the bank's maturity amount. MIRRORED in backend/src/utils/depositValue.ts
 * (net worth on Home and Reports): change both or neither.
 */
export function fdValueOn(fd: HeldFD, on: Date): number {
  if (fd.payout !== 'CUMULATIVE') return fd.principal;
  const until = clampDate(on, fd.start, fd.maturity);
  const grown = fd.principal * quarterlyGrowth(fd.ratePct, yearsBetween(fd.start, until));
  return Number.isFinite(fd.maturityAmount) ? Math.min(grown, fd.maturityAmount as number) : grown;
}

/**
 * Interest an FD earns between two dates, whether reinvested or paid out. A payout FD
 * earns simple interest on the principal; a cumulative one earns on its growing value.
 */
export function fdInterestBetween(fd: HeldFD, from: Date, to: Date): number {
  const a = clampDate(from, fd.start, fd.maturity);
  const b = clampDate(to, fd.start, fd.maturity);
  if (b <= a) return 0;
  if (fd.payout !== 'CUMULATIVE') return fd.principal * (fd.ratePct / 100) * yearsBetween(a, b);
  return fdValueOn(fd, b) - fdValueOn(fd, a);
}

/** The date instalment `k` (0-based) falls due: the start date's day, k months on. */
function instalmentDate(start: Date, k: number): Date {
  const d = new Date(start.getTime());
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + k);
  // Clamp rather than overflow: an RD opened on the 31st pays on the 30th in April.
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return d;
}

/**
 * Interest an RD has accrued by a date, assuming every instalment was paid on its due
 * date (the API keeps a count of instalments paid, not when each was paid).
 */
function rdAccruedBy(rd: HeldRD, on: Date): number {
  const until = clampDate(on, rd.start, rd.maturity);
  let interest = 0;
  for (let k = 0; k < rd.tenureMonths; k += 1) {
    const paid = instalmentDate(rd.start, k);
    if (paid > until) break;
    interest += rd.monthly * (quarterlyGrowth(rd.ratePct, yearsBetween(paid, until)) - 1);
  }
  return interest;
}

/** Interest an RD earns between two dates. */
export function rdInterestBetween(rd: HeldRD, from: Date, to: Date): number {
  if (to <= from) return 0;
  return rdAccruedBy(rd, to) - rdAccruedBy(rd, from);
}

/** When the next instalment of an RD falls due, given how many are paid; null once all are. */
export function rdNextInstalment(rd: Pick<HeldRD, 'start' | 'tenureMonths'>, paid: number): Date | null {
  if (paid >= rd.tenureMonths) return null;
  return instalmentDate(rd.start, Math.max(0, paid));
}

/** The first day of an Indian financial year ("2026-27" → 1 April 2026, local time). */
export function fyStart(fy: string): Date {
  return new Date(Number(fy.slice(0, 4)), 3, 1);
}

/** Whole days from `now` until `date`, rounding a part day up (0 on the day itself). */
export function daysUntil(date: Date, now: Date): number {
  return Math.ceil((date.getTime() - now.getTime()) / DAY_MS);
}

/** Whole calendar months from `start` to `now` (never negative). */
export function monthsSince(start: Date, now: Date): number {
  const months = (now.getFullYear() - start.getFullYear()) * 12 + now.getMonth() - start.getMonth()
    - (now.getDate() < start.getDate() ? 1 : 0);
  return Math.max(0, months);
}

/** How far through its term something is, 0–100. */
export function termProgress(start: Date, end: Date, now: Date): number {
  const span = end.getTime() - start.getTime();
  if (span <= 0) return now >= end ? 100 : 0;
  return Math.min(100, Math.max(0, ((now.getTime() - start.getTime()) / span) * 100));
}
