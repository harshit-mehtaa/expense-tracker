import { describe, expect, it } from 'vitest';
import { buildFYTimeline, type TimelinePolicy } from '@/lib/fyTimeline';
import { advanceTaxPlan } from '@/lib/taxPlanning';

const today = new Date(2026, 11, 13); // 13 Dec 2026, local
const plan = (tax: number, advancePaid: number) => advanceTaxPlan({ fy: '2026-27', tax, tds: 0, advancePaid, today });

describe('buildFYTimeline: the year', () => {
  it('places today inside the current year', () => {
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [], policies: [], anyOldRegime: false });
    expect(t.isCurrent).toBe(true);
    expect(t.dayOfFY).toBe(257);
    expect(t.daysInFY).toBe(365);
    expect(t.currentCol).toBe(8);
    // Dec is column 8; the 13th is 12/31 of the way through it.
    expect(t.todayPos).toBeCloseTo((8 + 12 / 31) / 12);
    expect(t.months.map((m) => m.label)).toEqual(['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar']);
    expect(t.months[8]).toMatchObject({ year: 2026, state: 'current' });
    expect(t.months[9]).toMatchObject({ year: 2027, state: 'future' });
    expect(t.months[0].state).toBe('past');
  });

  it('has no today for another year', () => {
    const t = buildFYTimeline({ fy: '2025-26', today, plans: [], policies: [], anyOldRegime: false });
    expect(t).toMatchObject({ isCurrent: false, dayOfFY: null, todayPos: null, currentCol: null });
    expect(t.months.every((m) => m.state === 'past')).toBe(true);
    expect(buildFYTimeline({ fy: '2027-28', today, plans: [], policies: [], anyOldRegime: false }).months.every((m) => m.state === 'future')).toBe(true);
  });

  it('counts a leap year', () => {
    expect(buildFYTimeline({ fy: '2027-28', today: new Date(2027, 3, 1), plans: [], policies: [], anyOldRegime: false }))
      .toMatchObject({ daysInFY: 366, dayOfFY: 1 });
  });
});

describe('buildFYTimeline: advance tax', () => {
  it('adds every owing earner into one card per quarter', () => {
    // 1,60,000 beyond TDS, 72,000 paid: Q1 (24,000) and Q2 (48,000) covered, Q3 due.
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [plan(160_000, 72_000), plan(20_000, 0)], policies: [], anyOldRegime: false });
    expect(t.advance.state).toBe('owed');
    expect(t.advance.paid).toBe(72_000);
    expect(t.advance.total).toBe(180_000);
    // A quarter not yet covered shows what is still owed: the first earner's Q1 and Q2
    // are paid, so only the second earner's 3,000 and 6,000 are past due.
    expect(t.advance.quarters.map((q) => [q.key, q.amount, q.status, q.col])).toEqual([
      ['Q1', 3_000, 'overdue', 2],
      ['Q2', 6_000, 'overdue', 5],
      ['Q3', 54_000, 'due', 8],
      ['Q4', 45_000, 'upcoming', 11],
    ]);
    expect(t.advance.quarters[2].daysLeft).toBe(2);
  });

  it('marks a quarter paid only when everyone has covered it, showing the instalment', () => {
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [plan(160_000, 72_000)], policies: [], anyOldRegime: false });
    expect(t.advance.quarters.map((q) => [q.status, q.amount])).toEqual([['paid', 24_000], ['paid', 48_000], ['due', 48_000], ['upcoming', 40_000]]);
  });

  it('owes part of a quarter when a payment covers some of it', () => {
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [plan(160_000, 90_000)], policies: [], anyOldRegime: false });
    // 1,20,000 due by Q3, 90,000 paid.
    expect(t.advance.quarters[2]).toMatchObject({ status: 'due', amount: 30_000 });
  });

  it('calls a quarter due only within 30 days, as the Tax Centre does, and only one at a time', () => {
    const april = new Date(2026, 3, 20);
    const early = buildFYTimeline({ fy: '2026-27', today: april, plans: [advanceTaxPlan({ fy: '2026-27', tax: 160_000, tds: 0, advancePaid: 0, today: april })], policies: [], anyOldRegime: false });
    expect(early.advance.quarters[0]).toMatchObject({ status: 'upcoming', daysLeft: 56 });
    // One earner is through Q3 (their Q4 is next), the other owes Q3: only Q3 is due.
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [plan(160_000, 120_000), plan(160_000, 72_000)], policies: [], anyOldRegime: false });
    expect(t.advance.quarters.map((q) => q.status)).toEqual(['paid', 'paid', 'due', 'upcoming']);
  });

  it('says when nobody owes it', () => {
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [plan(5_000, 0)], policies: [], anyOldRegime: false });
    expect(t.advance).toMatchObject({ state: 'not-needed', paid: 0, total: 0 });
    expect(t.advance.quarters.map((q) => [q.status, q.amount])).toEqual([
      ['not-needed', 0], ['not-needed', 0], ['not-needed', 0], ['not-needed', 0],
    ]);
    expect(buildFYTimeline({ fy: '2026-27', today, plans: [], policies: [], anyOldRegime: false }).advance.state).toBe('not-needed');
  });

  it('says when the plan covers salary only', () => {
    const partial = advanceTaxPlan({ fy: '2026-27', tax: 0, tds: 0, advancePaid: 0, today, partial: true });
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [partial], policies: [], anyOldRegime: false });
    expect(t.advance.state).toBe('unknown');
    expect(t.advance.quarters.every((q) => q.status === 'unknown')).toBe(true);
  });

  it('marks owed figures partial when one earner is salary-only', () => {
    const partial = advanceTaxPlan({ fy: '2026-27', tax: 0, tds: 0, advancePaid: 0, today, partial: true });
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [plan(160_000, 72_000), partial], policies: [], anyOldRegime: false });
    expect(t.advance).toMatchObject({ state: 'owed', partial: true, total: 160_000 });
  });

  it('marks owed figures partial when the owing plan itself is salary-only', () => {
    const owedPartial = advanceTaxPlan({ fy: '2026-27', tax: 160_000, tds: 0, advancePaid: 0, today, partial: true });
    expect(buildFYTimeline({ fy: '2026-27', today, plans: [owedPartial], policies: [], anyOldRegime: false }).advance)
      .toMatchObject({ state: 'owed', partial: true });
  });

  it('cannot say without the people to count', () => {
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [], policies: [], anyOldRegime: false, unknownPeople: true });
    expect(t.advance.state).toBe('unknown');
  });

  it('tracks unclamped paid, non-owing otherPaid, partial multi-member coverage, and paid-on-record when not owed', () => {
    // Member A owes 1L and overpaid 1.2L; Member B owes 1L and paid 0; Member C does not owe and paid 15k.
    const t = buildFYTimeline({
      fy: '2026-27',
      today,
      plans: [plan(100_000, 120_000), plan(100_000, 0), plan(5_000, 15_000)],
      policies: [],
      anyOldRegime: false,
    });
    expect(t.advance).toMatchObject({ state: 'owed', paid: 120_000, otherPaid: 15_000, total: 200_000 });
    expect(t.advance.quarters[0]).toMatchObject({ status: 'overdue', paidCount: 1, owingCount: 2 });

    // Non-owing plan with advancePaid > 0 preserves paid on record.
    const notNeeded = buildFYTimeline({ fy: '2026-27', today, plans: [plan(5_000, 25_000)], policies: [], anyOldRegime: false });
    expect(notNeeded.advance).toMatchObject({ state: 'not-needed', paid: 25_000, otherPaid: 0 });

    // Unknown plan with advancePaid > 0 preserves paid on record.
    const unknown = buildFYTimeline({
      fy: '2026-27', today,
      plans: [advanceTaxPlan({ fy: '2026-27', tax: 0, tds: 0, advancePaid: 30_000, today, partial: true })],
      policies: [], anyOldRegime: false,
    });
    expect(unknown.advance).toMatchObject({ state: 'unknown', paid: 30_000, otherPaid: 0 });
  });
});

describe('buildFYTimeline: other dates', () => {
  const policy = (over: Partial<TimelinePolicy>): TimelinePolicy => ({
    id: 'p', providerName: 'Star Health', policyName: 'Family floater', premiumFrequency: 'ANNUALLY', startDate: '2024-12-28T00:00:00.000Z', ...over,
  });

  it("lists last year's return, yearly renewals and, for the old regime, the investing deadline", () => {
    const t = buildFYTimeline({
      fy: '2026-27', today, plans: [], anyOldRegime: true,
      policies: [policy({}), policy({ id: 'm', premiumFrequency: 'MONTHLY' }), policy({ id: 'e', endDate: '2026-06-01T00:00:00.000Z' })],
    });
    expect(t.others.map((o) => [o.title, o.sub, o.col, o.span, o.lane])).toEqual([
      ['ITR deadline', 'For FY 2025–26', 3, 2, 0],
      ['Cover renews', 'Star Health', 8, 2, 0],
      ['80C, 80D close', 'Last day to invest', 11, 1, 0],
    ]);
    expect(t.others[0].daysLeft).toBeLessThan(0);
    expect(t.others[1].daysLeft).toBe(15);
  });

  it('calls a policy bought this year a start, and leaves out its last day', () => {
    const t = buildFYTimeline({
      fy: '2026-27', today, plans: [], anyOldRegime: false,
      policies: [
        policy({ id: 'new', providerName: 'New Co', startDate: '2026-11-01T00:00:00.000Z' }),
        policy({ id: 'ends', providerName: 'Ending Co', startDate: '2020-09-01T00:00:00.000Z', endDate: '2026-09-01T00:00:00.000Z' }),
      ],
    });
    expect(t.others.map((o) => [o.title, o.sub])).toEqual([['ITR deadline', 'For FY 2025–26'], ['Cover starts', 'New Co']]);
  });

  it('leaves out the investing deadline when nobody is on the old regime', () => {
    const t = buildFYTimeline({ fy: '2026-27', today, plans: [], policies: [], anyOldRegime: false });
    expect(t.others.map((o) => o.title)).toEqual(['ITR deadline']);
  });

  it('moves a card that would overlap onto another line', () => {
    const t = buildFYTimeline({
      fy: '2026-27', today, plans: [], anyOldRegime: false,
      policies: [
        policy({ id: 'a', providerName: 'HDFC Life', startDate: '2020-07-20T00:00:00.000Z' }),
        policy({ id: 'b', providerName: 'LIC', startDate: '2020-08-05T00:00:00.000Z' }),
      ],
    });
    // By date: 20 Jul, 31 Jul, 5 Aug. Each two-column card overlaps the ones before it.
    expect(t.others.map((o) => [o.sub, o.col, o.lane])).toEqual([
      ['HDFC Life', 3, 0],
      ['For FY 2025–26', 3, 1],
      ['LIC', 4, 2],
    ]);
    expect(t.lanes).toBe(3);
  });
});
