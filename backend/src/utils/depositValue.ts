/**
 * What a fixed deposit is worth on a date: the principal plus the interest it has
 * reinvested so far. Net worth counts FDs at this value, not at the maturity amount
 * (interest not earned yet) nor at the principal (interest already earned left out).
 *
 * MIRROR of `fdValueOn` in frontend/src/lib/depositMaths.ts, which Accounts & deposits
 * uses for "worth today". The backend cannot import frontend code (see utils/loanMath.ts),
 * so the two are kept in step by hand, and both test suites pin the same figure
 * (₹1,00,000 at 8% from 1 Apr 2025, on 1 Oct 2026 = ₹1,12,628.46). Change both or neither.
 *
 * Interest compounds quarterly, a part quarter pro rata: (1 + r/400)^(4 × years), years
 * counted in days / 365. An FD that pays its interest out (MONTHLY / QUARTERLY) stays at
 * its principal: the interest has gone to the bank account and is counted there.
 */

import { FDInterestPayoutType } from '@prisma/client';

const DAY_MS = 86_400_000;
const DAYS_PER_YEAR = 365;

export interface HeldFD {
  principal: number;
  ratePct: number;
  /** CUMULATIVE reinvests interest; anything else pays it out. */
  payout: string;
  start: Date;
  maturity: Date;
  /**
   * The bank's own maturity figure, when known. A cumulative FD is never worth more:
   * the formula can run a little above it (simple interest on a broken quarter, the
   * bank's rounding, a leap day), and an FD left ACTIVE past maturity must not show
   * more than the bank paid.
   */
  maturityAmount?: number;
}

const yearsBetween = (from: Date, to: Date) => Math.max(0, (to.getTime() - from.getTime()) / DAY_MS / DAYS_PER_YEAR);
const clampDate = (d: Date, lo: Date, hi: Date) => new Date(Math.min(Math.max(d.getTime(), lo.getTime()), hi.getTime()));

export function fdValueOn(fd: HeldFD, on: Date): number {
  if (fd.payout !== FDInterestPayoutType.CUMULATIVE) return fd.principal;
  const until = clampDate(on, fd.start, fd.maturity);
  const years = yearsBetween(fd.start, until);
  if (years <= 0) return fd.principal;
  const grown = fd.principal * (1 + fd.ratePct / 400) ** (4 * years);
  return Number.isFinite(fd.maturityAmount) ? Math.min(grown, fd.maturityAmount as number) : grown;
}
