import { describe, it, expect } from 'vitest';
import {
  ordinal, monthYear, emiFor, amortise, simulatePrepayment, addCalendarMonths,
  nextEmiDate, upcomingEmiDates, emisDue, principalRepaidPct,
  MAX_SCHEDULE_MONTHS, fyEnding, fyShort, splitByFY, scheduleAfterPrepayment,
} from '@/lib/loanMaths';

// ₹10L at 12% over a year: r = 1% a month, the textbook EMI is ₹88,848.79 and the
// interest over the year ₹66,185.46 — both checkable on any EMI calculator.
const P = 1_000_000;
const RATE = 12;
const EMI = 88_848.79;

describe('ordinal', () => {
  it.each([
    [1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th'], [5, '5th'], [11, '11th'], [12, '12th'],
    [13, '13th'], [21, '21st'], [22, '22nd'], [23, '23rd'], [28, '28th'], [31, '31st'],
  ])('%i -> %s', (n, expected) => expect(ordinal(n)).toBe(expected));
});

describe('labels', () => {
  it('formats month and year without the en-IN "Sept"', () => {
    expect(monthYear(new Date(2038, 8, 5))).toBe('Sep 2038');
    expect(monthYear(new Date(2038, 9, 1))).toBe('Oct 2038');
  });
});

describe('emiFor', () => {
  it('matches the textbook reducing-balance EMI', () => {
    expect(emiFor(P, RATE, 12)).toBe(88_848.79);
    // Same figure the backend /loans/derive returns for ₹50L at 8.5% over 20 years.
    expect(emiFor(5_000_000, 8.5, 240)).toBe(43_391.17);
  });
  it('rounds up to the paisa, like the backend, so the EMI always clears the first month\'s interest', () => {
    // P=₹100 at 24% over 360 months is 2.001604…; rounding to nearest would give 2.00.
    expect(emiFor(100, 24, 360)).toBe(2.01);
  });
  it('is null where the backend computeEmi is: a zero rate, nothing to repay, no months', () => {
    expect(emiFor(120_000, 0, 12)).toBeNull();
    expect(emiFor(0, 9, 12)).toBeNull();
    expect(emiFor(100_000, 9, 0)).toBeNull();
    expect(emiFor(Number.NaN, 9, 12)).toBeNull();
  });
});

describe('amortise', () => {
  it('repays the balance in the expected months, with the expected interest', () => {
    const steps = amortise(P, RATE, EMI)!;
    expect(steps).toHaveLength(12);
    expect(steps[0]).toMatchObject({ interest: 10_000 });
    expect(steps[0].principal).toBeCloseTo(78_848.79, 2);
    expect(steps.reduce((s, x) => s + x.interest, 0)).toBeCloseTo(66_185.46, 1);
    expect(steps[steps.length - 1].closingBalance).toBeLessThan(1);
  });
  it('is null when the EMI does not cover the first month\'s interest', () => {
    expect(amortise(P, RATE, 10_000)).toBeNull();
  });
  it('stops at 30 years like the backend', () => {
    expect(amortise(P, RATE, 10_000.5)!.length).toBe(MAX_SCHEDULE_MONTHS);
  });
  it('is empty for a cleared loan', () => {
    expect(amortise(0, RATE, EMI)).toEqual([]);
  });
  it('is null, not a row of NaN, when an input is not a number', () => {
    expect(amortise(Number.NaN, RATE, EMI)).toBeNull();
    expect(amortise(P, Number.NaN, EMI)).toBeNull();
    expect(amortise(P, RATE, Number.NaN)).toBeNull();
  });
});

describe('simulatePrepayment', () => {
  it('works out both ways a lender can apply a prepayment', () => {
    const out = simulatePrepayment(P, RATE, EMI, 200_000)!;
    expect(out.amount).toBe(200_000);
    expect(out.monthsLeft).toBe(12);
    expect(out.closesLoan).toBe(false);
    // Same EMI on ₹8L: ten months instead of twelve.
    expect(out.keepEmi).toMatchObject({ months: 10, monthsSooner: 2 });
    expect(out.keepEmi.interestSaved).toBeCloseTo(23_554.79, 1);
    // Same twelve months on ₹8L: 80% of the EMI and 80% of the interest.
    expect(out.keepTenure.emi).toBeCloseTo(71_079.03, 1);
    expect(out.keepTenure.emiDrop).toBeCloseTo(17_769.76, 1);
    expect(out.keepTenure.interestSaved).toBeCloseTo(13_237.09, 1);
  });

  it('saves nothing for a zero prepayment', () => {
    const out = simulatePrepayment(P, RATE, EMI, 0)!;
    expect(out.keepEmi.monthsSooner).toBe(0);
    expect(out.keepEmi.interestSaved).toBeCloseTo(0, 6);
    expect(out.keepTenure.emiDrop).toBeCloseTo(0, 1);
  });

  it('never applies more than is owed, and says when the loan is cleared', () => {
    const out = simulatePrepayment(P, RATE, EMI, 5_000_000)!;
    expect(out.amount).toBe(P);
    expect(out.closesLoan).toBe(true);
    expect(out.keepEmi).toMatchObject({ months: 0, monthsSooner: 12 });
    expect(out.keepTenure.emi).toBe(0);
    expect(out.keepEmi.interestSaved).toBeCloseTo(66_185.46, 1);
  });

  it('keeps the EMI at a zero rate, as the backend does (it has no EMI formula there)', () => {
    const out = simulatePrepayment(120_000, 0, 10_000, 24_000)!;
    expect(out.keepEmi).toMatchObject({ months: 10, monthsSooner: 2 });
    expect(out.keepTenure).toMatchObject({ emi: 10_000, emiDrop: 0 });
  });

  it('is null for a loan whose EMI cannot cover its interest', () => {
    expect(simulatePrepayment(P, RATE, 5_000, 100_000)).toBeNull();
  });
});

describe('EMI dates', () => {
  it('adds months with the day clamped to the month', () => {
    expect(addCalendarMonths(new Date(2027, 0, 31), 1)).toEqual(new Date(2027, 1, 28));
    expect(addCalendarMonths(new Date(2026, 11, 5), 1)).toEqual(new Date(2027, 0, 5));
  });

  it('finds the next EMI: this month if the day is still to come, today included', () => {
    expect(nextEmiDate(15, new Date(2026, 11, 11, 18))).toEqual(new Date(2026, 11, 15));
    expect(nextEmiDate(11, new Date(2026, 11, 11, 18))).toEqual(new Date(2026, 11, 11));
    expect(nextEmiDate(5, new Date(2026, 11, 11))).toEqual(new Date(2027, 0, 5));
  });

  it('lists upcoming EMIs a month apart, across a year end', () => {
    expect(upcomingEmiDates(5, new Date(2026, 10, 20), 3)).toEqual([
      new Date(2026, 11, 5), new Date(2027, 0, 5), new Date(2027, 1, 5),
    ]);
  });

  it('counts the EMIs that have fallen due, the first included', () => {
    const first = new Date(2020, 11, 5);
    expect(emisDue(first, new Date(2020, 11, 4), 216)).toBe(0);
    expect(emisDue(first, new Date(2020, 11, 5), 216)).toBe(1);
    expect(emisDue(first, new Date(2026, 11, 11), 216)).toBe(73);
    expect(emisDue(first, new Date(2045, 0, 1), 216)).toBe(216);
  });
});

describe('principalRepaidPct', () => {
  it('is the share of the principal already repaid, kept within 0–100', () => {
    expect(principalRepaidPct(4_730_000, 3_820_000)).toBeCloseTo(19.24, 2);
    expect(principalRepaidPct(100, 150)).toBe(0);
    expect(principalRepaidPct(0, 0)).toBe(0);
    expect(principalRepaidPct(100, 0)).toBe(100);
  });
});

describe('fyEnding and fyShort', () => {
  it('names the FY by the year it ends, turning over on 1 April', () => {
    expect(fyEnding(new Date(2027, 2, 31))).toBe(2027);
    expect(fyEnding(new Date(2027, 3, 1))).toBe(2028);
    expect(fyEnding(new Date(2026, 11, 5))).toBe(2027);
    expect(fyShort(2027)).toBe('FY27');
  });
});

describe('splitByFY', () => {
  it('groups rows by the FY of their EMI date, and skips rows with no date', () => {
    const rows = [
      { principal: 10, interest: 5 },
      { principal: 11, interest: 4 },
      { principal: 12, interest: 3 },
      { principal: 99, interest: 99 },
    ];
    const dates = [new Date(2027, 1, 5), new Date(2027, 2, 5), new Date(2027, 3, 5)];
    expect(splitByFY(rows, dates)).toEqual([
      { fy: 2027, principal: 21, interest: 9 },
      { fy: 2028, principal: 12, interest: 3 },
    ]);
  });
});

describe('scheduleAfterPrepayment', () => {
  const total = (steps: { interest: number }[]) => steps.reduce((s, x) => s + x.interest, 0);

  it('agrees with simulatePrepayment both ways', () => {
    const outcome = simulatePrepayment(P, RATE, EMI, 200_000)!;
    const base = total(amortise(P, RATE, EMI)!);
    const keepEmi = scheduleAfterPrepayment(P, RATE, EMI, 200_000, 'keepEmi')!;
    expect(keepEmi).toHaveLength(outcome.keepEmi.months);
    expect(base - total(keepEmi)).toBeCloseTo(outcome.keepEmi.interestSaved, 6);
    const keepTenure = scheduleAfterPrepayment(P, RATE, EMI, 200_000, 'keepTenure')!;
    expect(keepTenure).toHaveLength(12);
    expect(base - total(keepTenure)).toBeCloseTo(outcome.keepTenure.interestSaved, 6);
  });

  it('is the schedule as it stands with no prepayment', () => {
    expect(scheduleAfterPrepayment(P, RATE, EMI, 0, 'keepEmi')).toEqual(amortise(P, RATE, EMI));
  });

  it('is empty when the prepayment clears the loan, and null when the EMI cannot cover interest', () => {
    expect(scheduleAfterPrepayment(P, RATE, EMI, P * 2, 'keepTenure')).toEqual([]);
    expect(scheduleAfterPrepayment(P, RATE, 5_000, 1_000, 'keepEmi')).toBeNull();
  });

  it('keeps the EMI where a zero rate has no EMI formula', () => {
    expect(scheduleAfterPrepayment(1200, 0, 100, 600, 'keepTenure')).toHaveLength(6);
  });
});
