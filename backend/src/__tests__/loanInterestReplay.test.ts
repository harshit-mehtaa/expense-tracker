import { describe, it, expect } from 'vitest';
import { replayLoanInterest, type ReplayLoan } from '../utils/loanInterestReplay';
import { computeEmi } from '../utils/loanMath';
import { buildAmortizationSchedule } from '../services/loanService';
import { getFYRange } from '../utils/financialYear';

const P = 1_000_000;
const RATE = 8.5;
const EMI = computeEmi(P, RATE, 240)!;

/** IST midnight of a calendar day. */
const ist = (day: string) => new Date(`${day}T00:00:00+05:30`);

function loan(over: Partial<ReplayLoan> = {}): ReplayLoan {
  return {
    principalAmount: P,
    interestRate: RATE,
    emiAmount: EMI,
    emiDate: 5,
    tenureMonths: 240,
    disbursementDate: ist('2020-01-10'),
    firstEmiDate: null,
    rateChanges: [],
    prepayments: [],
    ...over,
  };
}

const FY21 = getFYRange('2021-22');

describe('replayLoanInterest', () => {
  it('reports the amortised balance at the end of the window, as the schedule has it', () => {
    // Through 5 Mar 2022: EMIs 1-26 paid, so the balance left after the 26th.
    const schedule = buildAmortizationSchedule(P, RATE, EMI, 5, ist('2020-02-05'));
    const r = replayLoanInterest(loan(), FY21.start, FY21.end)!;
    expect(Math.abs(r.balance - schedule[25].closingBalance)).toBeLessThan(1);
  });

  it('takes off a prepayment made after the last EMI in the window', () => {
    const base = replayLoanInterest(loan(), FY21.start, ist('2021-06-20'))!;
    const prepaid = replayLoanInterest(
      loan({ prepayments: [{ date: ist('2021-06-15'), amount: 100_000, reducedEmi: null }] }),
      FY21.start, ist('2021-06-20'),
    )!;
    expect(prepaid.balance).toBeCloseTo(base.balance - 100_000, 2);
    expect(prepaid.interest).toBeCloseTo(base.interest, 2);
  });

  it('reports nothing owed once a prepayment closed the loan', () => {
    const closed = loan({
      prepayments: [{ date: ist('2021-06-20'), amount: 300_000, reducedEmi: null }],
      closedAt: ist('2021-06-20'),
    });
    expect(replayLoanInterest(closed, FY21.start, ist('2021-12-31'))!.balance).toBe(0);
  });

  it('matches the schedule view to the rupee for a loan with no history', () => {
    // First EMI 5 Feb 2020 is month 1, so FY 2021-22 (Apr 2021 to Mar 2022) is months 15-26.
    const schedule = buildAmortizationSchedule(P, RATE, EMI, 5, ist('2020-02-05'));
    const expected = schedule.slice(14, 26).reduce((s, r) => s + r.interest, 0);

    const r = replayLoanInterest(loan(), FY21.start, FY21.end)!;

    expect(r.emis).toBe(12);
    expect(Math.abs(r.interest - expected)).toBeLessThan(1);
  });

  it('charges nothing after a prepayment closed the loan', () => {
    // Closed by a prepayment on 20 June 2021: the April, May and June EMIs only.
    const closed = loan({
      prepayments: [{ date: ist('2021-06-20'), amount: 300_000, reducedEmi: null }],
      closedAt: ist('2021-06-20'),
    });
    const r = replayLoanInterest(closed, FY21.start, FY21.end)!;
    expect(r.emis).toBe(3);
    expect(replayLoanInterest(closed, getFYRange('2022-23').start, getFYRange('2022-23').end)).toEqual({ interest: 0, emis: 0, balance: 0 });
  });

  it('stops at the window end, so a year still running counts only the EMIs so far', () => {
    const r = replayLoanInterest(loan(), FY21.start, ist('2021-06-30'))!;
    expect(r.emis).toBe(3);
  });

  it('counts pre-EMI months as interest on the principal, not as EMIs', () => {
    // Disbursed January, first EMI in April: February and March are interest only.
    const r = replayLoanInterest(
      loan({ firstEmiDate: ist('2020-04-05') }), ist('2020-01-01'), ist('2020-03-31'),
    )!;
    expect(r.emis).toBe(0);
    expect(r.interest).toBeCloseTo(2 * (P * RATE) / 1200, 2);
  });

  it('a rate rise from the next EMI on costs more interest than the same loan without it', () => {
    const base = replayLoanInterest(loan(), FY21.start, FY21.end)!;
    const raised = replayLoanInterest(loan({
      interestRate: 9.5,
      rateChanges: [{ effectiveFrom: ist('2021-01-01'), newRate: 9.5, oldRate: RATE, newEmi: null, oldEmi: null }],
    }), FY21.start, FY21.end)!;
    expect(raised.interest).toBeGreaterThan(base.interest);
    expect(raised.emis).toBe(12);
  });

  it('starts from the EMI a rate change replaced, and moves to the EMI it set', () => {
    const changed = loan({
      interestRate: 9,
      emiAmount: EMI + 300,
      rateChanges: [{ effectiveFrom: ist('2021-01-01'), newRate: 9, oldRate: RATE, newEmi: EMI + 300, oldEmi: EMI }],
    });
    const before = replayLoanInterest(changed, ist('2020-04-01'), ist('2020-12-31'))!;
    // Before the change the loan ran exactly as it was set up.
    expect(before.interest).toBeCloseTo(replayLoanInterest(loan(), ist('2020-04-01'), ist('2020-12-31'))!.interest, 2);
  });

  it('cannot say when an applied change lost its old rate', () => {
    expect(replayLoanInterest(loan({
      rateChanges: [{ effectiveFrom: ist('2021-01-01'), newRate: 9, oldRate: null, newEmi: null, oldEmi: null }],
    }), FY21.start, FY21.end)).toBeNull();
  });

  it('keeps the current EMI when the first change on record kept no old EMI', () => {
    const r = replayLoanInterest(loan({
      rateChanges: [{ effectiveFrom: ist('2025-01-01'), newRate: RATE, oldRate: RATE, newEmi: null, oldEmi: null }],
    }), FY21.start, FY21.end)!;
    expect(r.interest).toBeCloseTo(replayLoanInterest(loan(), FY21.start, FY21.end)!.interest, 2);
  });

  it('a prepayment cuts the interest after it', () => {
    const base = replayLoanInterest(loan(), FY21.start, FY21.end)!;
    const prepaid = replayLoanInterest(loan({
      prepayments: [{ date: ist('2021-03-20'), amount: 200_000, reducedEmi: null }],
    }), FY21.start, FY21.end)!;
    expect(prepaid.interest).toBeLessThan(base.interest - 200_000 * RATE / 1200 * 11);
  });

  it('an EMI-lowering prepayment before any rate change starts from the EMI the loan was set up with', () => {
    // The loan now pays a lower EMI; the replay must not use it for the months before.
    const lowered = loan({
      emiAmount: EMI - 2000,
      prepayments: [{ date: ist('2022-01-20'), amount: 100_000, reducedEmi: EMI - 2000 }],
    });
    const before = replayLoanInterest(lowered, ist('2020-04-01'), ist('2021-12-31'))!;
    expect(before.interest).toBeCloseTo(replayLoanInterest(loan(), ist('2020-04-01'), ist('2021-12-31'))!.interest, 2);
  });

  it('a rate change earlier than an EMI-lowering prepayment supplies the starting EMI', () => {
    const r = replayLoanInterest(loan({
      emiAmount: EMI - 2000,
      rateChanges: [{ effectiveFrom: ist('2020-06-01'), newRate: RATE, oldRate: RATE, newEmi: null, oldEmi: EMI }],
      prepayments: [{ date: ist('2022-01-20'), amount: 100_000, reducedEmi: EMI - 2000 }],
    }), ist('2020-04-01'), ist('2021-12-31'))!;
    expect(r.interest).toBeCloseTo(replayLoanInterest(loan(), ist('2020-04-01'), ist('2021-12-31'))!.interest, 2);
  });

  it('a loan prepaid in full pays no interest after it', () => {
    const r = replayLoanInterest(loan({
      prepayments: [{ date: ist('2021-03-20'), amount: 5_000_000, reducedEmi: null }],
    }), FY21.start, FY21.end)!;
    expect(r).toEqual({ interest: 0, emis: 0, balance: 0 });
  });

  it('an EMI below the interest leaves the shortfall on the balance (it keeps counting)', () => {
    const r = replayLoanInterest(loan({ emiAmount: 100 }), FY21.start, FY21.end)!;
    expect(r.emis).toBe(12);
    expect(r.interest).toBeGreaterThan(12 * (P * RATE) / 1200);
  });

  it('runs to the end of a short loan and stops once it is repaid', () => {
    const short = loan({ tenureMonths: 12, emiAmount: computeEmi(P, RATE, 12)! });
    const r = replayLoanInterest(short, ist('2020-01-01'), ist('2030-12-31'))!;
    expect(r.emis).toBe(12);
  });

  it('cannot replay without a principal, an EMI day, or a starting rate and EMI', () => {
    expect(replayLoanInterest(loan({ principalAmount: 0 }), FY21.start, FY21.end)).toBeNull();
    expect(replayLoanInterest(loan({ emiDate: 0 }), FY21.start, FY21.end)).toBeNull();
    expect(replayLoanInterest(loan({ interestRate: 0 }), FY21.start, FY21.end)).toBeNull();
    expect(replayLoanInterest(loan({ emiAmount: 0 }), FY21.start, FY21.end)).toBeNull();
    // No EMI can be worked out for a 0-month loan whose EMI was lowered with no record.
    expect(replayLoanInterest(loan({
      tenureMonths: 0, prepayments: [{ date: ist('2021-01-20'), amount: 1, reducedEmi: 1 }],
    }), FY21.start, FY21.end)).toBeNull();
  });

  it('leaves pre-EMI months outside the window out', () => {
    const r = replayLoanInterest(loan({ firstEmiDate: ist('2020-04-05') }), FY21.start, FY21.end)!;
    expect(r.interest).toBeCloseTo(replayLoanInterest(loan({ firstEmiDate: ist('2020-04-05') }), FY21.start, FY21.end)!.interest, 2);
    const pre = replayLoanInterest(loan({ firstEmiDate: ist('2020-04-05') }), ist('2020-04-01'), ist('2020-04-30'))!;
    // Only the April EMI: February and March pre-EMI fall before the window.
    expect(pre.emis).toBe(1);
    expect(pre.interest).toBeCloseTo((P * RATE) / 1200, 2);
  });

  it('applies rate changes in date order whatever order they are stored in', () => {
    const ordered = replayLoanInterest(loan({
      interestRate: 9.5,
      rateChanges: [
        { effectiveFrom: ist('2020-06-01'), newRate: 9, oldRate: RATE, newEmi: null, oldEmi: EMI },
        { effectiveFrom: ist('2021-01-01'), newRate: 9.5, oldRate: 9, newEmi: null, oldEmi: EMI },
      ],
    }), FY21.start, FY21.end)!;
    const shuffled = replayLoanInterest(loan({
      interestRate: 9.5,
      rateChanges: [
        { effectiveFrom: ist('2021-01-01'), newRate: 9.5, oldRate: 9, newEmi: null, oldEmi: EMI },
        { effectiveFrom: ist('2020-06-01'), newRate: 9, oldRate: RATE, newEmi: null, oldEmi: EMI },
      ],
    }), FY21.start, FY21.end)!;
    expect(shuffled).toEqual(ordered);
  });

  it('clamps the EMI day to a short month', () => {
    const r = replayLoanInterest(loan({ emiDate: 31 }), ist('2021-02-01'), ist('2021-02-28'))!;
    expect(r.emis).toBe(1);
  });
});
