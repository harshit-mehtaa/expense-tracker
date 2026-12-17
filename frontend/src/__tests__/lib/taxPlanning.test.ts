import { describe, it, expect } from 'vitest';
import {
  advanceTaxPlan, allocate80D, annualPremium, daysBetween, deductionSaving, hraExemption, interestAvoided,
  oldRegimeTax, personAdvancePlan, regimeHeadline, regimeVerdict, toDay,
} from '@/lib/taxPlanning';

describe('toDay / daysBetween', () => {
  it('reads a UTC-midnight ISO string as that calendar day, not the day before', () => {
    const d = toDay('2026-12-15T00:00:00.000Z');
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 15]);
  });

  it('counts whole days, ignoring the time of day', () => {
    expect(daysBetween(new Date(2026, 11, 5, 23, 30), new Date(2026, 11, 15))).toBe(10);
    expect(daysBetween(new Date(2026, 11, 16), new Date(2026, 11, 15))).toBe(-1);
  });
});

describe('regimeVerdict / regimeHeadline', () => {
  it('sums the saving when every earner is better off on the new regime', () => {
    const v = regimeVerdict([{ oldTax: 855348, newTax: 754728 }, { oldTax: 100880, newTax: 81900 }]);
    expect(v).toEqual({ kind: 'new', amount: 119600 });
    expect(regimeHeadline(v, 'your family')).toEqual({ before: 'The new regime saves your family ', amount: 119600, after: ' this year.' });
  });

  it('says the old regime when it wins for everyone', () => {
    expect(regimeVerdict([{ oldTax: 50000, newTax: 60000 }])).toEqual({ kind: 'old', amount: 10000 });
  });

  it('words a split family as picking per earner, never "the new regime saves"', () => {
    const v = regimeVerdict([{ oldTax: 100, newTax: 50 }, { oldTax: 50, newTax: 100 }]);
    expect(v).toEqual({ kind: 'mixed', amount: 100 });
    expect(regimeHeadline(v, 'your family')?.before).toMatch(/^Picking the better regime for each earner/);
  });

  it('has nothing to say with no earners, and says "the same" on a tie', () => {
    expect(regimeHeadline(regimeVerdict([]), 'you')).toBeNull();
    expect(regimeHeadline(regimeVerdict([{ oldTax: 0, newTax: 0 }]), 'you')?.before).toBe('Both regimes cost you the same this year.');
  });
});

describe('advanceTaxPlan', () => {
  const base = { fy: '2026-27', tax: 200000, tds: 40000, today: new Date(2026, 11, 5) };

  it('splits the tax beyond TDS into the 15/45/75/100 instalments', () => {
    const plan = advanceTaxPlan({ ...base, advancePaid: 0 });
    expect(plan.beyondTds).toBe(160000);
    expect(plan.needed).toBe(true);
    expect(plan.instalments.map((i) => [i.key, i.cumulativeAmount, i.amount])).toEqual([
      ['Q1', 24000, 24000], ['Q2', 72000, 48000], ['Q3', 120000, 48000], ['Q4', 160000, 40000],
    ]);
    expect(plan.instalments.map((i) => i.dueDate.toDateString())).toEqual([
      new Date(2026, 5, 15).toDateString(), new Date(2026, 8, 15).toDateString(),
      new Date(2026, 11, 15).toDateString(), new Date(2027, 2, 15).toDateString(),
    ]);
  });

  it('marks instalments the recorded advance tax covers as paid, the next as due, the rest upcoming', () => {
    const plan = advanceTaxPlan({ ...base, advancePaid: 72000 });
    expect(plan.instalments.map((i) => i.status)).toEqual(['paid', 'paid', 'due', 'upcoming']);
    expect(plan.instalments[2].daysLeft).toBe(10);
  });

  it('flags a past instalment the recorded tax does not cover as overdue', () => {
    const plan = advanceTaxPlan({ ...base, advancePaid: 24000 });
    expect(plan.instalments.map((i) => i.status)).toEqual(['paid', 'overdue', 'due', 'upcoming']);
  });

  it('needs nothing when the tax beyond TDS is under ₹10,000', () => {
    const plan = advanceTaxPlan({ ...base, tds: 195000, advancePaid: 0 });
    expect(plan.needed).toBe(false);
    expect(plan.instalments.every((i) => i.status === 'not-needed' && i.amount === 0)).toBe(true);
  });

  it('takes due dates from the seeded events when given', () => {
    const plan = advanceTaxPlan({ ...base, advancePaid: 0, dueDates: { 75: '2026-12-31T00:00:00.000Z' } });
    expect(plan.instalments[2].dueDate.getDate()).toBe(31);
  });

  it('estimates 234C interest as 1% a month on the shortfall: three months, one for March', () => {
    const plan = advanceTaxPlan({ ...base, advancePaid: 72000 });
    expect(interestAvoided(plan.instalments[2], 72000)).toBe(1440); // 48,000 × 1% × 3
    expect(interestAvoided(plan.instalments[3], 120000)).toBe(400); // 40,000 × 1% × 1
  });
});

describe('oldRegimeTax / deductionSaving', () => {
  it('applies the old-regime slabs, the 87A rebate up to ₹5L, and 4% cess', () => {
    expect(oldRegimeTax(500_000)).toBe(0);
    expect(oldRegimeTax(600_000)).toBe(33_800); // (12,500 + 20,000) × 1.04
    expect(oldRegimeTax(1_200_000)).toBe(179_400); // (1,12,500 + 60,000) × 1.04
    expect(oldRegimeTax(-5)).toBe(0);
  });

  it('prices room as the tax it actually removes, never more than the tax itself', () => {
    // Taxable ₹6L with ₹2.5L of room: down to ₹3.5L, which the rebate zeroes — so all
    // ₹33,800 goes, not ₹2.5L × 20.8% = ₹52,000.
    expect(deductionSaving(600_000, 250_000)).toBe(33_800);
    // Wholly in the 30% slab: 31.2% of the room.
    expect(deductionSaving(2_000_000, 100_000)).toBe(31_200);
    expect(deductionSaving(400_000, 100_000)).toBe(0);
    expect(deductionSaving(900_000, 0)).toBe(0);
  });
});

describe('personAdvancePlan', () => {
  const base = { fy: '2026-27', today: new Date(2026, 11, 1), tds: 0, advancePaid: 0 };

  it('plans from the expected total tax when one is entered', () => {
    const r = personAdvancePlan({ ...base, salaryTax: 5_000, expected: 200_000, otherIncome: ['capital gains'] })!;
    expect(r.source).toBe('expected');
    expect(r.plan.partial).toBe(false);
    expect(r.plan.beyondTds).toBe(200_000);
  });

  it('never says "not needed" from a salary-only figure when there is other income', () => {
    const r = personAdvancePlan({ ...base, salaryTax: 0, expected: null, otherIncome: ['interest and dividends'] })!;
    expect(r.source).toBe('salary');
    expect(r.plan.partial).toBe(true);
    expect(r.plan.instalments.every((i) => i.status === 'unknown')).toBe(true);
  });

  it('keeps a needed salary plan, flagged as salary-only, when there is other income too', () => {
    const r = personAdvancePlan({ ...base, salaryTax: 100_000, expected: null, otherIncome: ['rent'] })!;
    expect(r.plan.partial).toBe(true);
    expect(r.plan.needed).toBe(true);
    expect(r.plan.instalments.some((i) => i.status === 'due')).toBe(true);
  });

  it('is a plain salary plan with no other income, and nothing at all with no income', () => {
    const r = personAdvancePlan({ ...base, salaryTax: 5_000, hasSalary: true, expected: null, otherIncome: [] })!;
    expect(r.plan.partial).toBe(false);
    expect(r.plan.instalments.every((i) => i.status === 'not-needed')).toBe(true);
    expect(personAdvancePlan({ ...base, salaryTax: 0, hasSalary: false, expected: null, otherIncome: [] })).toBeNull();
  });

  it('an expected figure of zero is still an answer', () => {
    const r = personAdvancePlan({ ...base, salaryTax: 0, hasSalary: false, expected: 0, otherIncome: ['rent'] })!;
    expect(r.source).toBe('expected');
    expect(r.plan.instalments.every((i) => i.status === 'not-needed')).toBe(true);
  });

  it('preserves recorded advancePaid even with no salary, no other income, and no expected tax', () => {
    const r = personAdvancePlan({ ...base, salaryTax: 0, hasSalary: false, expected: null, otherIncome: [], advancePaid: 50_000 })!;
    expect(r).not.toBeNull();
    expect(r.plan.advancePaid).toBe(50_000);
    expect(r.plan.partial).toBe(true);
    expect(r.plan.needed).toBe(false);
  });
});

describe('allocate80D', () => {
  it('annualises premiums, including Decimal strings', () => {
    expect(annualPremium({ premiumAmount: '2000.00', premiumFrequency: 'MONTHLY' })).toBe(24000);
    expect(annualPremium({ premiumAmount: 5000, premiumFrequency: 'QUARTERLY' })).toBe(20000);
  });

  it('fills each ₹25,000 bucket in order and marks the policy the cap cuts short', () => {
    const rows = allocate80D([
      { id: 'a', policyName: 'Family floater', policyType: 'HEALTH', premiumAmount: 28400, premiumFrequency: 'YEARLY', isForParents: false },
      { id: 'b', policyName: 'Parents cover', policyType: 'HEALTH', premiumAmount: 20000, premiumFrequency: 'YEARLY', isForParents: true },
      { id: 'c', policyName: 'Top-up', policyType: 'SUPER_TOP_UP', premiumAmount: 3000, premiumFrequency: 'YEARLY', isForParents: false },
      { id: 'd', providerName: 'LIC', policyType: 'TERM', premiumAmount: 9000, premiumFrequency: 'YEARLY', isForParents: false },
    ]);
    expect(rows.map((r) => [r.id, r.claimable, r.capped, r.notHealth])).toEqual([
      ['a', 25000, true, false], ['b', 20000, false, false], ['c', 0, true, false], ['d', 0, false, true],
    ]);
    expect(rows[3].name).toBe('LIC');
  });
});

describe('hraExemption', () => {
  it('takes the lowest of the three limbs and names it', () => {
    // Rent 2,40,000 − 10% of 6,00,000 = 1,80,000 binds, under the 3,00,000 received and the metro cap.
    const r = hraExemption({ basicDa: 600000, hraReceived: 300000, rentMonthly: 20000, metro: true });
    expect(r.limbs.map((l) => l.value)).toEqual([300000, 180000, 300000]);
    expect(r.exempt).toBe(180000);
    expect(r.binding).toBe('rent');
    expect(r.taxable).toBe(120000);
    expect(r.needsLandlordPan).toBe(true);
  });

  it('caps at 40% of basic outside the metros', () => {
    const r = hraExemption({ basicDa: 500000, hraReceived: 400000, rentMonthly: 40000, metro: false });
    expect(r.exempt).toBe(200000);
    expect(r.binding).toBe('cap');
    expect(r.limbs[2].label).toMatch(/40% .*non-metro/);
  });

  it('exempts nothing when the rent is under 10% of basic', () => {
    const r = hraExemption({ basicDa: 600000, hraReceived: 100000, rentMonthly: 4000, metro: true });
    expect(r.exempt).toBe(0);
    expect(r.taxable).toBe(100000);
    expect(r.needsLandlordPan).toBe(false);
  });
});
