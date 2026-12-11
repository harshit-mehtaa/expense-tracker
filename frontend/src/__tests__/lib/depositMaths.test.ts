import { describe, it, expect } from 'vitest';
import {
  quarterlyGrowth, fdMaturity, rdMaturity, quoteMaturity, quoteDeposit,
  fdValueOn, fdInterestBetween, rdInterestBetween, rdNextInstalment,
  fyStart, daysUntil, monthsSince, termProgress,
  type HeldFD, type HeldRD,
} from '@/lib/depositMaths';

const d = (iso: string) => new Date(`${iso}T00:00:00`);

describe('maturity calculator', () => {
  it('compounds a fixed deposit quarterly', () => {
    // ₹5,00,000 at 7.10% for 2 years: eight quarters at 1.775%.
    expect(fdMaturity(500_000, 7.1, 24)).toBeCloseTo(500_000 * 1.01775 ** 8, 6);
    expect(fdMaturity(500_000, 7.1, 24)).toBeCloseTo(575_570.99, 2);
  });

  it('grows a part quarter pro rata', () => {
    expect(quarterlyGrowth(7, 0.5)).toBeCloseTo(1.0175 ** 2, 10);
    expect(fdMaturity(100_000, 7, 4)).toBeCloseTo(100_000 * 1.0175 ** (4 / 3), 6);
  });

  it('leaves money that has not been in a day where it was', () => {
    expect(quarterlyGrowth(7, 0)).toBe(1);
    expect(quarterlyGrowth(7, -1)).toBe(1);
  });

  it('matches the banks’ closed-form RD formula', () => {
    // ₹10,000 a month at 6.80% for 24 months.
    const i = 6.8 / 400;
    const closedForm = 10_000 * ((1 + i) ** 8 - 1) / (1 - (1 + i) ** (-1 / 3));
    expect(rdMaturity(10_000, 6.8, 24)).toBeCloseTo(closedForm, 4);
    expect(Math.round(rdMaturity(10_000, 6.8, 24))).toBe(257_658);
  });

  it('quotes what goes in and what interest comes back', () => {
    const fd = quoteMaturity('FD', 500_000, 7.1, 24);
    expect(fd.invested).toBe(500_000);
    expect(fd.interest).toBeCloseTo(fd.maturity - 500_000, 6);

    const rd = quoteMaturity('RD', 10_000, 6.8, 24);
    expect(rd.invested).toBe(240_000);
    expect(Math.round(rd.interest)).toBe(17_658);
  });
});

describe('deposits you hold', () => {
  const cumulative: HeldFD = { principal: 100_000, ratePct: 8, payout: 'CUMULATIVE', start: d('2025-04-01'), maturity: d('2027-04-01') };
  const payout: HeldFD = { ...cumulative, payout: 'QUARTERLY' };

  it('values a cumulative FD with its reinvested interest, capped at maturity', () => {
    expect(fdValueOn(cumulative, d('2025-04-01'))).toBe(100_000);
    expect(fdValueOn(cumulative, d('2024-01-01'))).toBe(100_000);
    const oneYear = fdValueOn(cumulative, d('2026-04-01'));
    expect(oneYear).toBeCloseTo(100_000 * 1.02 ** 4, 0);
    expect(fdValueOn(cumulative, d('2030-01-01'))).toBeCloseTo(fdValueOn(cumulative, d('2027-04-01')), 6);
  });

  it('matches the backend copy on the shared figure (backend/src/__tests__/depositValue.test.ts)', () => {
    const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
    const fd: HeldFD = { principal: 100_000, ratePct: 8, payout: 'CUMULATIVE', start: utc('2025-04-01'), maturity: utc('2027-04-01') };
    expect(fdValueOn(fd, utc('2026-10-01'))).toBeCloseTo(112_628.46, 2);
  });

  it("never exceeds the bank's own maturity amount when one is given (as the backend copy)", () => {
    const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
    const fd: HeldFD = { principal: 100_000, ratePct: 8, payout: 'CUMULATIVE', start: utc('2025-04-01'), maturity: utc('2027-04-01'), maturityAmount: 115_000 };
    expect(fdValueOn(fd, utc('2030-01-01'))).toBe(115_000);
    expect(fdValueOn(fd, utc('2026-10-01'))).toBeCloseTo(112_628.46, 2);
  });

  it('keeps a payout FD at its principal: the interest has left it', () => {
    expect(fdValueOn(payout, d('2026-10-01'))).toBe(100_000);
  });

  it('counts a payout FD’s interest as simple interest on the principal', () => {
    expect(fdInterestBetween(payout, d('2025-04-01'), d('2026-04-01'))).toBeCloseTo(8_000, 0);
  });

  it('counts a cumulative FD’s interest as the growth in its value', () => {
    const earned = fdInterestBetween(cumulative, d('2026-04-01'), d('2027-04-01'));
    expect(earned).toBeCloseTo(fdValueOn(cumulative, d('2027-04-01')) - fdValueOn(cumulative, d('2026-04-01')), 6);
  });

  it('earns nothing outside the deposit’s term, or over an empty window', () => {
    expect(fdInterestBetween(cumulative, d('2024-01-01'), d('2025-03-01'))).toBe(0);
    expect(fdInterestBetween(cumulative, d('2026-01-01'), d('2026-01-01'))).toBe(0);
    expect(fdInterestBetween(cumulative, d('2028-01-01'), d('2029-01-01'))).toBe(0);
  });

  const rd: HeldRD = { monthly: 10_000, ratePct: 6.8, tenureMonths: 24, start: d('2025-06-06'), maturity: d('2027-06-06') };

  it('accrues an RD’s interest instalment by instalment', () => {
    // Over the whole term the interest is the maturity value less what was paid in.
    const whole = rdInterestBetween(rd, d('2025-01-01'), d('2028-01-01'));
    expect(whole).toBeGreaterThan(0);
    expect(whole).toBeCloseTo(rdMaturity(10_000, 6.8, 24) - 240_000, -3);
    // Splitting the window does not change the total.
    const first = rdInterestBetween(rd, d('2025-01-01'), d('2026-04-01'));
    const second = rdInterestBetween(rd, d('2026-04-01'), d('2028-01-01'));
    expect(first + second).toBeCloseTo(whole, 6);
    expect(rdInterestBetween(rd, d('2026-04-01'), d('2026-01-01'))).toBe(0);
  });

  it('finds the next RD instalment, clamping a month-end start', () => {
    expect(rdNextInstalment(rd, 7)).toEqual(d('2026-01-06'));
    expect(rdNextInstalment(rd, 24)).toBeNull();
    expect(rdNextInstalment(rd, -1)).toEqual(d('2025-06-06'));
    expect(rdNextInstalment({ start: d('2026-01-31'), tenureMonths: 12 }, 1)).toEqual(d('2026-02-28'));
  });
});

describe('dates', () => {
  it('starts a financial year on 1 April', () => {
    expect(fyStart('2026-27')).toEqual(d('2026-04-01'));
  });

  it('counts days left, a part day rounding up', () => {
    expect(daysUntil(d('2026-12-21'), d('2026-12-11'))).toBe(10);
    expect(daysUntil(d('2026-12-11'), d('2026-12-11'))).toBe(0);
    expect(daysUntil(d('2026-12-12'), new Date(d('2026-12-11').getTime() + 3_600_000))).toBe(1);
  });

  it('counts whole months since a start date', () => {
    expect(monthsSince(d('2025-08-20'), d('2026-12-11'))).toBe(15);
    expect(monthsSince(d('2025-08-20'), d('2026-12-20'))).toBe(16);
    expect(monthsSince(d('2027-01-01'), d('2026-12-11'))).toBe(0);
  });

  it('measures progress through a term, clamped to 0–100', () => {
    expect(termProgress(d('2026-01-01'), d('2027-01-01'), d('2026-07-02'))).toBeCloseTo(50, 0);
    expect(termProgress(d('2026-01-01'), d('2027-01-01'), d('2025-01-01'))).toBe(0);
    expect(termProgress(d('2026-01-01'), d('2027-01-01'), d('2028-01-01'))).toBe(100);
    expect(termProgress(d('2026-01-01'), d('2026-01-01'), d('2026-01-01'))).toBe(100);
    expect(termProgress(d('2026-01-01'), d('2026-01-01'), d('2025-01-01'))).toBe(0);
  });
});

describe('quoteDeposit', () => {
  it('compounds a cumulative FD and an RD as the calculator does', () => {
    expect(quoteDeposit('FD', 500000, 7.1, 24)).toEqual(quoteMaturity('FD', 500000, 7.1, 24));
    expect(Math.round(quoteDeposit('FD', 500000, 7.1, 24).maturity)).toBe(575571);
    expect(quoteDeposit('RD', 5000, 7, 12, 'MONTHLY')).toEqual(quoteMaturity('RD', 5000, 7, 12));
  });

  it('pays simple interest out of an FD that pays it monthly or quarterly, as the server stores it', () => {
    expect(quoteDeposit('FD', 100000, 6, 24, 'QUARTERLY')).toEqual({ maturity: 112000, invested: 100000, interest: 12000 });
    expect(quoteDeposit('FD', 100000, 6, 6, 'MONTHLY').interest).toBe(3000);
  });
});
