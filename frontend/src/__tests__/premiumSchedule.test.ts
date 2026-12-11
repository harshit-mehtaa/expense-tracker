import { describe, it, expect } from 'vitest';
import { premiumDueDates, nextPremiumDue, premiumCalendar, settledDue, daysFromToday, termStartFor } from '@/lib/premiumSchedule';

const ymd = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
// IST midnight of a date, the way the API stores date-only values.
const ist = (s: string) => new Date(`${s}T00:00:00+05:30`);

describe('premiumDueDates', () => {
  it('repeats from the start month at the frequency, on the due day', () => {
    const p = { startDate: '2024-08-04T18:30:00.000Z', premiumFrequency: 'ANNUALLY', premiumDueDate: 10 };
    expect(premiumDueDates(p, ist('2026-12-31')).map(ymd)).toEqual(['2024-08-10', '2025-08-10', '2026-08-10']);
  });

  it("defaults the day to the start date's IST day and clamps short months", () => {
    const p = { startDate: '2026-01-30T18:30:00.000Z', premiumFrequency: 'MONTHLY' }; // 31 Jan IST
    expect(premiumDueDates(p, ist('2026-04-30')).map(ymd)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  });

  it('stops at the end date and treats SINGLE as one premium', () => {
    const q = { startDate: '2026-01-15T00:00:00.000Z', endDate: '2026-07-01T00:00:00.000Z', premiumFrequency: 'QUARTERLY' };
    expect(premiumDueDates(q, ist('2027-12-31')).map(ymd)).toEqual(['2026-01-15', '2026-04-15']);
    const single = { startDate: '2026-01-15T00:00:00.000Z', premiumFrequency: 'SINGLE' };
    expect(premiumDueDates(single, ist('2030-01-01')).map(ymd)).toEqual(['2026-01-15']);
    expect(premiumDueDates(single, ist('2025-01-01'))).toEqual([]);
  });
});

describe('nextPremiumDue', () => {
  it("is the anniversary for an annual policy, not next month's due day", () => {
    const p = { startDate: '2024-08-10T00:00:00.000Z', premiumFrequency: 'ANNUALLY', premiumDueDate: 10 };
    expect(ymd(nextPremiumDue(p, ist('2026-12-10')))).toBe('2027-08-10');
    expect(ymd(nextPremiumDue(p, ist('2026-08-10')))).toBe('2026-08-10'); // due today counts
  });

  it('is null once the policy has ended', () => {
    const p = { startDate: '2020-01-01T00:00:00.000Z', endDate: '2025-01-01T00:00:00.000Z', premiumFrequency: 'ANNUALLY' };
    expect(nextPremiumDue(p, ist('2026-12-10'))).toBeNull();
  });
});

describe('premiumCalendar', () => {
  it('buckets each premium into its FY month with a monthly total', () => {
    const term = { id: 't', startDate: '2020-12-18T00:00:00.000Z', premiumFrequency: 'ANNUALLY', premiumAmount: 21600 };
    const health = { id: 'h', startDate: '2026-02-01T00:00:00.000Z', premiumFrequency: 'HALF_YEARLY', premiumAmount: 14200 };
    const months = premiumCalendar([term, health], '2026-27');
    expect(months.map((m) => `${m.month}/${m.year}`).slice(0, 2)).toEqual(['4/2026', '5/2026']);
    expect(months[8]).toMatchObject({ month: 12, year: 2026, total: 21600 });
    expect(months[4]).toMatchObject({ month: 8, total: 14200 });
    expect(months[10]).toMatchObject({ month: 2, year: 2027, total: 14200 });
    expect(months.reduce((s, m) => s + m.dues.length, 0)).toBe(3);
  });
});

describe('settledDue / daysFromToday', () => {
  const monthly = { startDate: '2026-01-05T00:00:00.000Z', premiumFrequency: 'MONTHLY' };

  it('settles the coming due when paid up to a week early, else the due it is late for', () => {
    expect(ymd(settledDue(monthly, '2026-06-03T00:00:00.000Z'))).toBe('2026-06-05'); // 2 days early
    expect(ymd(settledDue(monthly, '2026-06-20T00:00:00.000Z'))).toBe('2026-06-05'); // 15 days late
    // 20 days late for June: still June, even though July 5 is nearer.
    expect(ymd(settledDue(monthly, '2026-06-25T00:00:00.000Z'))).toBe('2026-06-05');
    expect(ymd(settledDue(monthly, '2026-06-28T00:00:00.000Z'))).toBe('2026-07-05'); // 7 days early
    expect(settledDue(monthly, null)).toBeNull();
  });

  it('a payment long before the first due settles that first due', () => {
    expect(ymd(settledDue(monthly, '2025-01-01T00:00:00.000Z'))).toBe(ymd(premiumDueDates(monthly, new Date('2030-01-01'))[0]));
  });

  it('returns no dates (instead of looping forever) for an invalid date', () => {
    expect(premiumDueDates({ ...monthly, startDate: 'not a date' }, new Date('2027-01-01'))).toEqual([]);
    expect(premiumDueDates(monthly, new Date('nope'))).toEqual([]);
  });

  it('counts whole IST days', () => {
    expect(daysFromToday(new Date(Date.UTC(2026, 11, 18)), new Date('2026-12-04T20:00:00Z'))).toBe(13);
  });
});

describe('termStartFor', () => {
  const today = new Date('2026-12-11T10:00:00+05:30');
  it('steps back from the next due date to the last one on or before today, so the schedule lands on it', () => {
    expect(termStartFor('2027-03-15', 'ANNUALLY', today)).toBe('2026-03-15');
    expect(termStartFor('2027-01-31', 'QUARTERLY', today)).toBe('2026-10-31');
    expect(termStartFor('2026-12-31', 'MONTHLY', today)).toBe('2026-11-30');
    expect(termStartFor('2026-12-11', 'HALF_YEARLY', today)).toBe('2026-12-11');
    const start = termStartFor('2027-03-15', 'ANNUALLY', today);
    expect(nextPremiumDue({ startDate: start, premiumFrequency: 'ANNUALLY', premiumDueDate: 15 }, today)?.toISOString().slice(0, 10)).toBe('2027-03-15');
  });

  it('a single premium starts when it is due', () => {
    expect(termStartFor('2027-02-01', 'SINGLE', today)).toBe('2027-02-01');
  });
});
