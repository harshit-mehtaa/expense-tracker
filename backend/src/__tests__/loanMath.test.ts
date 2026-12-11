/**
 * Unit tests for loan derivation maths.
 *
 * The ceil-vs-round cases below are not stylistic preference — they are regression
 * guards for a real interaction with `buildAmortizationSchedule`'s EMI floor.
 */
import { describe, it, expect } from 'vitest';
import {
  computeEmi, computePreEmi, computeMonthlyPreEmi, monthsBetween, addMonths, deriveEndDate,
  payoff, planRateChange, planPrepayment, MAX_SCHEDULE_MONTHS, type LoanState,
} from '../utils/loanMath';
import { buildAmortizationSchedule } from '../services/loanService';

describe('computeEmi', () => {
  it('computes a standard home-loan EMI', () => {
    // ₹50,00,000 at 8.5% over 240 months. Exact is 43391.161668, so the ceiling is
    // .17 — one paisa above what a nearest-rounding calculator would print.
    expect(computeEmi(5_000_000, 8.5, 240)).toBe(43_391.17);
  });

  it('rounds UP, never to nearest', () => {
    // Exact is 69921.450855 — nearest would be .45, but we always take the ceiling.
    expect(computeEmi(10_000_000, 7.5, 360)).toBe(69_921.46);
  });

  it.each([
    { principal: 0, rate: 8, tenure: 240, why: 'zero principal' },
    { principal: -5, rate: 8, tenure: 240, why: 'negative principal' },
    { principal: 100_000, rate: 0, tenure: 240, why: 'zero rate — the mid-typing case' },
    { principal: 100_000, rate: -1, tenure: 240, why: 'negative rate' },
    { principal: 100_000, rate: 8, tenure: 0, why: 'zero tenure' },
    { principal: 100_000, rate: 8, tenure: -12, why: 'negative tenure' },
  ])('returns null (never NaN) for $why', ({ principal, rate, tenure }) => {
    const result = computeEmi(principal, rate, tenure);
    expect(result).toBeNull();
    expect(Number.isNaN(result as unknown as number)).toBe(false);
  });

  it('returns null rather than Infinity for absurd inputs', () => {
    expect(computeEmi(1e308, 1e6, 1200)).toBeNull();
  });
});

// ─── The interaction that makes ceil load-bearing ─────────────────────────────

describe('computeEmi feeds buildAmortizationSchedule without tripping its EMI floor', () => {
  // buildAmortizationSchedule throws when emiAmount <= outstanding * monthlyRate,
  // because a smaller EMI never repays the principal. Rounding DOWN to the nearest
  // paisa can cross that floor, so the app would reject the EMI it just suggested.
  it.each([
    { principal: 100, rate: 24, tenure: 360, roundWouldGive: 2.0 },
    { principal: 50, rate: 30, tenure: 360, roundWouldGive: 1.25 },
  ])(
    'P=₹$principal at $rate% — round() gives $roundWouldGive which is rejected; ceil is accepted',
    ({ principal, rate, tenure, roundWouldGive }) => {
      const floor = principal * (rate / 100 / 12);

      // Confirm the hazard is real: the nearest-rounded value is at or below the floor.
      expect(roundWouldGive).toBeLessThanOrEqual(floor);
      expect(() => buildAmortizationSchedule(principal, rate, roundWouldGive, 5, new Date()))
        .toThrow(/must be greater than first month/i);

      // Our value clears it.
      const emi = computeEmi(principal, rate, tenure)!;
      expect(emi).toBeGreaterThan(floor);
      expect(() => buildAmortizationSchedule(principal, rate, emi, 5, new Date())).not.toThrow();
    },
  );

  it('a normal loan also survives the round trip', () => {
    const emi = computeEmi(5_000_000, 8.5, 240)!;
    const schedule = buildAmortizationSchedule(5_000_000, 8.5, emi, 5, new Date('2026-01-01'));
    expect(schedule.length).toBeGreaterThan(0);
    expect(schedule[schedule.length - 1].closingBalance).toBeLessThanOrEqual(0.5);
  });
});

describe('monthsBetween', () => {
  it('counts a month only once the day-of-month is reached', () => {
    expect(monthsBetween(new Date(2026, 0, 15), new Date(2026, 1, 14))).toBe(0);
    expect(monthsBetween(new Date(2026, 0, 15), new Date(2026, 1, 15))).toBe(1);
  });

  it('spans years', () => {
    expect(monthsBetween(new Date(2026, 0, 10), new Date(2027, 3, 10))).toBe(15);
  });

  it('never goes negative when the dates are reversed', () => {
    expect(monthsBetween(new Date(2027, 0, 1), new Date(2026, 0, 1))).toBe(0);
  });

  it('is 0 for identical dates', () => {
    const d = new Date(2026, 5, 1);
    expect(monthsBetween(d, new Date(d.getTime()))).toBe(0);
  });

  it('is 0 for invalid input rather than NaN', () => {
    expect(monthsBetween(new Date('nope'), new Date(2026, 0, 1))).toBe(0);
    expect(monthsBetween(new Date(2026, 0, 1), new Date('nope'))).toBe(0);
  });
});

describe('computePreEmi — interest across the disbursement -> first-EMI gap', () => {
  it('is the interest for the whole gap, not one month', () => {
    // ₹30,00,000 at 9% = ₹22,500/month. Disbursed 15 Jan, first EMI 15 Apr = 3 months.
    expect(computePreEmi(3_000_000, 9, new Date(2026, 0, 15), new Date(2026, 3, 15)))
      .toBe(67_500);
  });

  it('is null when the first EMI follows immediately — no pre-EMI period', () => {
    expect(computePreEmi(3_000_000, 9, new Date(2026, 0, 15), new Date(2026, 0, 20)))
      .toBeNull();
  });

  it('is null when the first EMI precedes disbursement', () => {
    expect(computePreEmi(3_000_000, 9, new Date(2026, 3, 15), new Date(2026, 0, 15)))
      .toBeNull();
  });

  it('rounds up to the paisa', () => {
    expect(computePreEmi(1_000_000, 8.33, new Date(2026, 0, 1), new Date(2026, 1, 1)))
      .toBe(6_941.67);
  });

  it.each([
    [0, 9],
    [-1, 9],
    [1_000_000, 0],
    [1_000_000, -1],
  ])('returns null for disbursed=%s rate=%s', (amount, rate) => {
    expect(computePreEmi(amount, rate, new Date(2026, 0, 1), new Date(2026, 6, 1)))
      .toBeNull();
  });
});

describe('computeMonthlyPreEmi', () => {
  it('is one month of interest on the disbursed amount', () => {
    expect(computeMonthlyPreEmi(3_000_000, 9)).toBe(22_500);
  });

  it.each([[0, 9], [1_000_000, 0]])('returns null for %s / %s', (amount, rate) => {
    expect(computeMonthlyPreEmi(amount, rate)).toBeNull();
  });
});

describe('addMonths', () => {
  it('clamps to the end of a short month instead of overflowing', () => {
    // Raw setMonth turns 31 Jan into 3 March, skipping February entirely.
    const result = addMonths(new Date(2026, 0, 31), 1);
    expect(result.getMonth()).toBe(1);      // February
    expect(result.getDate()).toBe(28);      // 2026 is not a leap year
  });

  it('clamps to 29 Feb in a leap year', () => {
    const result = addMonths(new Date(2028, 0, 31), 1);
    expect(result.getMonth()).toBe(1);
    expect(result.getDate()).toBe(29);
  });

  it('keeps the day when the target month is long enough', () => {
    const result = addMonths(new Date(2026, 0, 15), 3);
    expect(result.getMonth()).toBe(3);
    expect(result.getDate()).toBe(15);
  });

  it('rolls across a year boundary', () => {
    const result = addMonths(new Date(2026, 10, 30), 3);
    expect(result.getFullYear()).toBe(2027);
    expect(result.getMonth()).toBe(1);
    expect(result.getDate()).toBe(28);
  });

  it('does not mutate the input', () => {
    const original = new Date(2026, 0, 31);
    addMonths(original, 5);
    expect(original.getMonth()).toBe(0);
    expect(original.getDate()).toBe(31);
  });

  it('handles zero months', () => {
    const result = addMonths(new Date(2026, 5, 10), 0);
    expect(result.getMonth()).toBe(5);
    expect(result.getDate()).toBe(10);
  });
});

describe('deriveEndDate', () => {
  it('is disbursement + tenure when there is no moratorium', () => {
    const end = deriveEndDate(new Date(2026, 0, 15), 240)!;
    expect(end.getFullYear()).toBe(2046);
    expect(end.getMonth()).toBe(0);
    expect(end.getDate()).toBe(15);
  });

  it('counts the tenure from the FIRST EMI, so a pre-EMI gap pushes the end out', () => {
    // 240 payments beginning 2027-01-15 means the FIRST is 2027-01-15 and the 240th is
    // 239 months later — 2046-12-15, not 2047-01-15. Adding a full 240 months to the
    // first EMI describes a 241-payment loan.
    const withGap = deriveEndDate(new Date(2026, 0, 15), 240, new Date(2027, 0, 15))!;
    expect(withGap.getFullYear()).toBe(2046);
    expect(withGap.getMonth()).toBe(11);
    expect(withGap.getDate()).toBe(15);
  });

  it('agrees with the no-gap form when the first EMI is one month after disbursement', () => {
    // The two branches must describe the same loan. Without a firstEmiDate the first EMI
    // is implied to be one month after disbursement, so stating that date explicitly
    // must not move the end date.
    const implied = deriveEndDate(new Date(2026, 0, 15), 240)!;
    const explicit = deriveEndDate(new Date(2026, 0, 15), 240, new Date(2026, 1, 15))!;
    expect(explicit.getTime()).toBe(implied.getTime());
  });

  it('ignores a firstEmiDate at or before disbursement', () => {
    const base = deriveEndDate(new Date(2026, 0, 15), 12)!;
    const earlier = deriveEndDate(new Date(2026, 0, 15), 12, new Date(2025, 6, 1))!;
    expect(earlier.getTime()).toBe(base.getTime());
  });

  it('ignores an invalid firstEmiDate', () => {
    const base = deriveEndDate(new Date(2026, 0, 15), 12)!;
    const bad = deriveEndDate(new Date(2026, 0, 15), 12, new Date('nope'))!;
    expect(bad.getTime()).toBe(base.getTime());
  });

  it('clamps a month-end disbursement', () => {
    const end = deriveEndDate(new Date(2026, 0, 31), 1)!;
    expect(end.getDate()).toBe(28);
  });

  it.each([
    { tenure: 0, why: 'zero tenure' },
    { tenure: -12, why: 'negative tenure' },
  ])('returns null for $why', ({ tenure }) => {
    expect(deriveEndDate(new Date(2026, 0, 15), tenure)).toBeNull();
  });

  it('returns null for an invalid date', () => {
    expect(deriveEndDate(new Date('nonsense'), 240)).toBeNull();
  });
});

// ─── Rate change and prepayment planning ─────────────────────────────────────

// The mock's loan: ₹38,20,000 left at 8.50% paying ₹42,850 a month.
const LOAN: LoanState = {
  outstanding: 3_820_000,
  rate: 8.5,
  emi: 42_850,
  tenureMonths: 240,
  disbursementDate: new Date('2018-10-05'),
  firstEmiDate: null,
  endDate: new Date('2038-10-05'),
};

describe('payoff', () => {
  it('agrees month for month and rupee for rupee with the schedule', () => {
    const p = payoff(LOAN.outstanding, LOAN.rate, LOAN.emi)!;
    const rows = buildAmortizationSchedule(LOAN.outstanding, LOAN.rate, LOAN.emi, 5, new Date('2026-12-05'));
    expect(p.months).toBe(rows.length);
    expect(p.interest).toBeCloseTo(rows[rows.length - 1].totalInterestPaid, 6);
  });

  it('is zero months when nothing is owed', () => {
    expect(payoff(0.4, 8.5, 1000)).toEqual({ months: 0, interest: 0 });
  });

  it('is null when the EMI does not exceed the first month\'s interest', () => {
    expect(payoff(1_200_000, 12, 12_000)).toBeNull();
  });

  it('is null past the schedule cap instead of a silently cut-off schedule', () => {
    // Just above the interest: pays off, but over far more than 30 years.
    expect(payoff(1_200_000, 12, 12_100)).toBeNull();
    expect(MAX_SCHEDULE_MONTHS).toBe(360);
  });
});

describe('planRateChange', () => {
  it('KEEP_EMI: a higher rate lengthens the loan, keeps the EMI and costs more interest', () => {
    const r = planRateChange(LOAN, 9, 'KEEP_EMI');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.newEmi).toBe(42_850);
    expect(r.plan.remainingAfter).toBeGreaterThan(r.plan.remainingBefore);
    expect(r.plan.interestAfter).toBeGreaterThan(r.plan.interestBefore);
    const elapsed = 240 - r.plan.remainingBefore;
    expect(r.plan.newTenureMonths).toBe(elapsed + r.plan.remainingAfter);
    expect(r.plan.newEndDate).toEqual(deriveEndDate(LOAN.disbursementDate, r.plan.newTenureMonths, null));
  });

  it('KEEP_EMI: a lower rate shortens the loan', () => {
    const r = planRateChange(LOAN, 8, 'KEEP_EMI');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.remainingAfter).toBeLessThan(r.plan.remainingBefore);
    expect(r.plan.newEndDate.getTime()).toBeLessThan(LOAN.endDate.getTime());
  });

  it('KEEP_TENURE: keeps the end date and tenure, and works the EMI out again over the months left', () => {
    const r = planRateChange(LOAN, 9, 'KEEP_TENURE');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.newEndDate).toBe(LOAN.endDate);
    expect(r.plan.newTenureMonths).toBe(240);
    expect(r.plan.newEmi).toBe(computeEmi(LOAN.outstanding, 9, r.plan.remainingBefore));
    expect(r.plan.newEmi).toBeGreaterThan(42_850);
    expect(r.plan.remainingAfter).toBeLessThanOrEqual(r.plan.remainingBefore);
  });

  it('never shrinks the tenure below what is left when the saved tenure is too short', () => {
    const r = planRateChange({ ...LOAN, tenureMonths: 10 }, 9, 'KEEP_EMI');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.newTenureMonths).toBe(r.plan.remainingAfter);
  });

  it('counts from the first EMI when the loan has one, and lands on the 31st clamped', () => {
    const loan = { ...LOAN, disbursementDate: new Date(2026, 0, 10), firstEmiDate: new Date(2026, 0, 31) };
    const r = planRateChange(loan, 9, 'KEEP_EMI');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.newEndDate).toEqual(deriveEndDate(loan.disbursementDate, r.plan.newTenureMonths, loan.firstEmiDate));
    expect([28, 29, 30, 31]).toContain(r.plan.newEndDate.getDate());
  });

  it('keeps the saved end date when the loan has no usable start date', () => {
    const r = planRateChange({ ...LOAN, disbursementDate: new Date('x') }, 9, 'KEEP_EMI');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.newEndDate).toBe(LOAN.endDate);
  });

  it('refuses when nothing is owed', () => {
    expect(planRateChange({ ...LOAN, outstanding: 0 }, 9, 'KEEP_EMI')).toEqual({ ok: false, reason: 'NOTHING_OWED' });
  });

  it('KEEP_EMI refuses a rate at which the EMI no longer covers the interest', () => {
    expect(planRateChange(LOAN, 14, 'KEEP_EMI')).toEqual({ ok: false, reason: 'EMI_TOO_LOW' });
  });

  it('KEEP_EMI refuses a rate that would run the loan past 30 years', () => {
    // 13.4%: monthly interest ₹42,657 — under the EMI, but it would take decades.
    expect(planRateChange(LOAN, 13.4, 'KEEP_EMI')).toEqual({ ok: false, reason: 'TOO_LONG' });
  });

  it('KEEP_TENURE still works at a rate the EMI cannot carry', () => {
    const r = planRateChange(LOAN, 14, 'KEEP_TENURE');
    expect(r.ok).toBe(true);
  });

  it('refuses when the loan as saved cannot be paid off', () => {
    expect(planRateChange({ ...LOAN, emi: 20_000 }, 8, 'KEEP_TENURE')).toEqual({ ok: false, reason: 'EMI_TOO_LOW' });
  });
});

describe('a loan already past 30 years', () => {
  // ₹12L at 12% paying ₹12,100: about 482 months left, past the schedule's cap.
  const LONG = { ...LOAN, outstanding: 1_200_000, rate: 12, emi: 12_100 };

  it('can still be prepaid, and the prepayment shortens it', () => {
    const r = planPrepayment(LONG, 100_000, 'reduce_tenure');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.remainingBefore).toBeGreaterThan(MAX_SCHEDULE_MONTHS);
    expect(r.plan.remainingAfter).toBeLessThan(r.plan.remainingBefore);
    const emi = planPrepayment(LONG, 100_000, 'reduce_emi');
    if (!emi.ok) throw new Error(emi.reason);
    expect(emi.plan.newEmi).toBeLessThan(12_100);
  });

  it('takes a rate cut that leaves it shorter, even if still past 30 years', () => {
    const r = planRateChange(LONG, 11.9, 'KEEP_EMI');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.remainingAfter).toBeGreaterThan(MAX_SCHEDULE_MONTHS);
    expect(r.plan.remainingAfter).toBeLessThan(r.plan.remainingBefore);
    expect(planRateChange(LONG, 12.5, 'KEEP_TENURE').ok).toBe(true);
  });

  it('still refuses a rise that would make it longer than it already is', () => {
    expect(planRateChange(LONG, 12.05, 'KEEP_EMI')).toEqual({ ok: false, reason: 'TOO_LONG' });
  });
});

describe('planPrepayment', () => {
  it('reduce_tenure: same EMI, fewer months, earlier end date, less interest', () => {
    const r = planPrepayment(LOAN, 500_000, 'reduce_tenure');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.closes).toBe(false);
    expect(r.plan.newEmi).toBe(42_850);
    expect(r.plan.remainingAfter).toBeLessThan(r.plan.remainingBefore);
    expect(r.plan.newEndDate.getTime()).toBeLessThan(LOAN.endDate.getTime());
    expect(r.plan.interestAfter).toBeLessThan(r.plan.interestBefore);
  });

  it('reduce_emi: same end date, lower EMI', () => {
    const r = planPrepayment(LOAN, 500_000, 'reduce_emi');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.newEndDate).toBe(LOAN.endDate);
    expect(r.plan.newEmi).toBe(computeEmi(3_320_000, 8.5, r.plan.remainingBefore));
  });

  it('paying the whole balance closes the loan', () => {
    const r = planPrepayment(LOAN, 3_820_000, 'reduce_tenure');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan).toMatchObject({ closes: true, remainingAfter: 0, interestAfter: 0, newEmi: 42_850 });
  });

  it('refuses when nothing is owed or the saved loan cannot be paid off', () => {
    expect(planPrepayment({ ...LOAN, outstanding: 0 }, 1, 'reduce_emi')).toEqual({ ok: false, reason: 'NOTHING_OWED' });
    expect(planPrepayment({ ...LOAN, emi: 20_000 }, 1, 'reduce_emi')).toEqual({ ok: false, reason: 'EMI_TOO_LOW' });
  });
});
