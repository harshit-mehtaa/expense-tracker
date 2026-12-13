import { describe, it, expect } from 'vitest';
import {
  statMonth,
  greeting,
  formatLongDate,
  monthName,
  fyMonths,
  fyProgress,
  fyTaxDates,
  monthlyBudgetTotal,
  monthPacing,
  assetClassSlices,
  monthPaceNote,
  istDayKey,
  dateTile,
  monthDay,
  istDayMonth,
  relativeDays,
} from '@/lib/homeMetrics';

// Instants are written in UTC on purpose: every helper must read the IST calendar,
// whatever zone the test runner is in.
const ist = (iso: string) => new Date(`${iso}+05:30`);

describe('greeting', () => {
  it('follows the IST clock, not the runner clock', () => {
    expect(greeting(ist('2026-12-10T06:00:00'))).toBe('Good morning');
    expect(greeting(ist('2026-12-10T13:00:00'))).toBe('Good afternoon');
    expect(greeting(ist('2026-12-10T19:00:00'))).toBe('Good evening');
    // 20:00 UTC on the 9th is 01:30 IST on the 10th: still morning there.
    expect(greeting(new Date('2026-12-09T20:00:00Z'))).toBe('Good morning');
  });
});

describe('formatLongDate / monthName', () => {
  it('formats the IST calendar date', () => {
    expect(formatLongDate(ist('2026-12-10T00:30:00'))).toBe('Thursday, 10 December');
    expect(monthName(3)).toBe('March');
  });
});

describe('fyMonths', () => {
  it('lists April to March and marks the current month', () => {
    const months = fyMonths('2026-27', ist('2026-12-10T10:00:00'));
    expect(months.map((m) => m.label)).toEqual(['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar']);
    expect(months[0]).toMatchObject({ year: 2026, monthIndex: 4, state: 'past' });
    expect(months[8]).toMatchObject({ year: 2026, monthIndex: 12, state: 'current' });
    expect(months[9]).toMatchObject({ year: 2027, monthIndex: 1, state: 'future' });
  });

  it('marks every month past for an earlier FY', () => {
    expect(fyMonths('2025-26', ist('2026-12-10T10:00:00')).every((m) => m.state === 'past')).toBe(true);
  });
});

describe('fyProgress', () => {
  it('counts the month of the FY and the days to 31 March', () => {
    expect(fyProgress('2026-27', ist('2026-12-10T10:00:00'))).toEqual({ monthOfFY: 9, daysToGo: 111 });
    expect(fyProgress('2026-27', ist('2027-03-31T10:00:00'))).toEqual({ monthOfFY: 12, daysToGo: 0 });
  });

  it('returns nulls outside the FY', () => {
    expect(fyProgress('2025-26', ist('2026-12-10T10:00:00'))).toEqual({ monthOfFY: null, daysToGo: null });
  });
});

describe('fyTaxDates', () => {
  it('lists the advance-tax instalments and the ITR deadline with day distances', () => {
    const dates = fyTaxDates('2026-27', ist('2026-12-10T10:00:00'));
    expect(dates.map((d) => d.label)).toEqual(['Adv. tax Q1', 'ITR, last year', 'Adv. tax Q2', 'Adv. tax Q3', 'Adv. tax Q4']);
    expect(dates.find((d) => d.label === 'Adv. tax Q3')).toMatchObject({ year: 2026, monthIndex: 12, day: 15, daysAway: 5 });
    expect(dates.find((d) => d.label === 'Adv. tax Q4')).toMatchObject({ year: 2027, monthIndex: 3, daysAway: 95 });
    expect(dates[0].daysAway).toBeLessThan(0);
  });
});

describe('monthlyBudgetTotal', () => {
  it('normalises every period to a month and skips unknown ones', () => {
    expect(
      monthlyBudgetTotal([
        { period: 'MONTHLY', amount: 1000 },
        { period: 'QUARTERLY', amount: '3000' },
        { period: 'YEARLY', amount: 12000 },
        { period: 'FY', amount: 24000 },
        { period: 'WEEKLY', amount: 500 },
        { period: 'MONTHLY', amount: 'not a number' },
      ]),
    ).toBe(1000 + 1000 + 1000 + 2000);
  });
});

describe('monthPacing', () => {
  it('spreads what is left over the days after today, as the Budgets page counts them', () => {
    const p = monthPacing(41360, 110000, ist('2026-12-05T10:00:00'));
    expect(p.daysLeft).toBe(26);
    expect(p.left).toBe(68640);
    expect(p.perDay).toBeCloseTo(68640 / 26);
    expect(p.pct).toBeCloseTo(37.6, 1);
  });

  it('never goes negative when overspent, and copes with no budget', () => {
    const over = monthPacing(150, 100, ist('2026-12-31T10:00:00'));
    expect(over).toMatchObject({ left: 0, perDay: 0, daysLeft: 1, pct: 150 });
    expect(monthPacing(50, 0, ist('2026-12-31T10:00:00')).pct).toBe(0);
  });
});

describe('assetClassSlices', () => {
  it('groups the net-worth assets into classes, drops empties, and sorts by value', () => {
    const slices = assetClassSlices({
      realEstate: 500, investments: 300, gold: 0, bankBalances: 60, fixedDeposits: 30,
      recurringDeposits: 10, otherAssets: Number.NaN,
    });
    expect(slices.map((s) => [s.label, s.value])).toEqual([['Real estate', 500], ['Investments', 300], ['Bank & deposits', 100]]);
    expect(slices[0].pct).toBeCloseTo(500 / 9, 5);
  });

  it('ignores a negative balance rather than shrinking the bar', () => {
    expect(assetClassSlices({ bankBalances: -50, investments: 10 }).map((s) => s.key)).toEqual(['investments']);
  });

  it('returns nothing without data', () => {
    expect(assetClassSlices(undefined)).toEqual([]);
    expect(assetClassSlices({})).toEqual([]);
  });
});

describe('monthPaceNote', () => {
  it('projects this month at its daily rate against last month', () => {
    // 10 of 31 December days: 30,000 projects to 93,000.
    expect(monthPaceNote(30_000, 100_000, 11, ist('2026-12-10T10:00:00'))).toBe('Spending is pacing under November.');
    expect(monthPaceNote(30_000, 90_000, 11, ist('2026-12-10T10:00:00'))).toBe('Spending is pacing over November.');
  });
  it('says nothing without a last month to compare with', () => {
    expect(monthPaceNote(30_000, 0, 11, ist('2026-12-10T10:00:00'))).toBeNull();
  });
});

describe('day grouping', () => {

  it('reads both storage conventions for a date as the same IST day', () => {
    // A date-only value stored as UTC midnight, and one stored as IST midnight.
    expect(istDayKey('2026-12-10T00:00:00.000Z')).toBe('2026-12-10');
    expect(istDayKey('2026-12-09T18:30:00.000Z')).toBe('2026-12-10');
  });

  it('builds a calendar tile', () => {
    expect(dateTile('2027-01-05T00:00:00.000Z')).toEqual({ day: 5, month: 'Jan' });
  });
});

describe('statMonth', () => {
  const months = (active: number[]) => ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'].map((m, i) => ({
    month: m, monthIndex: i < 9 ? i + 4 : i - 8, year: i < 9 ? 2026 : 2027,
    income: active.includes(i) ? 10 : 0, expense: 0, net: 0,
  }));

  it("picks today's IST month inside the selected FY", () => {
    // 31 Dec 23:00 UTC is already 1 Jan in IST.
    expect(statMonth(months([]), new Date('2026-12-31T23:00:00Z'))?.month).toBe('Jan');
    expect(statMonth(months([]), ist('2026-12-10T10:00:00'))?.month).toBe('Dec');
  });

  it('falls back to the last month with activity for a past FY, else March', () => {
    expect(statMonth(months([2, 7]), ist('2028-06-01T10:00:00'))?.month).toBe('Nov');
    expect(statMonth(months([]), ist('2028-06-01T10:00:00'))?.month).toBe('Mar');
  });

  it('returns undefined with no data', () => {
    expect(statMonth([], ist('2026-12-10T10:00:00'))).toBeUndefined();
  });
});

describe('monthDay / istDayMonth / relativeDays', () => {
  it('reads the IST day and the length of its month', () => {
    // 31 Jan 20:00 UTC is 1 Feb in IST; 2028 is a leap year.
    expect(monthDay(new Date('2028-01-31T20:00:00Z'))).toEqual({ day: 1, daysInMonth: 29 });
    expect(monthDay(new Date('2026-12-13T06:00:00Z'))).toEqual({ day: 13, daysInMonth: 31 });
    expect(monthDay(new Date('2027-02-10T06:00:00Z'))).toEqual({ day: 10, daysInMonth: 28 });
  });

  it('writes an instant as its IST day and month, with the weekday', () => {
    expect(istDayMonth('2026-12-15T00:00:00.000Z')).toEqual({ dm: '15/12', weekday: 'Tue' });
    // 18:30 UTC is already the next day in IST.
    expect(istDayMonth(new Date('2026-12-31T18:30:00Z'))).toEqual({ dm: '01/01', weekday: 'Fri' });
  });

  it('says today, tomorrow, or in N days', () => {
    expect(relativeDays(-1)).toBe('Today');
    expect(relativeDays(0)).toBe('Today');
    expect(relativeDays(1)).toBe('Tomorrow');
    expect(relativeDays(12)).toBe('In 12 days');
  });
});
