import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  getCurrentFY,
  getFYRange,
  getPreviousFY,
  getNextFY,
  getFYFromDate,
  isSameFY,
  listFYOptions,
  formatFYLabel,
  validateFY,
  isValidFY,
  getMonthStart,
  getISTDateBoundary,
  startOfPreviousISTDay,
} from '../utils/financialYear';

describe('getCurrentFY', () => {
  it('returns correct FY for a date in April (new FY starts)', () => {
    // Apr 1, 2024 IST = start of FY 2024-25
    const aprilFirst = new Date('2024-04-01T00:00:00+05:30');
    expect(getFYFromDate(aprilFirst)).toBe('2024-25');
  });

  it('returns correct FY for a date in March (old FY ends)', () => {
    // Mar 31, 2024 IST = last day of FY 2023-24
    const marchLast = new Date('2024-03-31T23:59:59+05:30');
    expect(getFYFromDate(marchLast)).toBe('2023-24');
  });

  it('correctly assigns Mar 31 23:59 IST to the ending FY', () => {
    // A transaction at 11:59 PM IST on Mar 31 belongs to FY 2023-24
    const istMidnight = new Date('2024-03-31T18:29:59Z'); // 23:59:59 IST = 18:29:59 UTC
    expect(getFYFromDate(istMidnight)).toBe('2023-24');
  });

  it('correctly assigns Apr 1 00:00 IST to the new FY', () => {
    // A transaction at midnight IST on Apr 1 belongs to FY 2024-25
    const istAprFirst = new Date('2024-03-31T18:30:00Z'); // 00:00 IST = 18:30 UTC of previous day
    expect(getFYFromDate(istAprFirst)).toBe('2024-25');
  });

  it('handles Jan correctly — still same FY (started April)', () => {
    const january = new Date('2025-01-15T10:00:00+05:30');
    expect(getFYFromDate(january)).toBe('2024-25');
  });
});

describe('getFYRange', () => {
  it('returns correct start and end dates for a given FY', () => {
    const range = getFYRange('2024-25');
    // Start: Apr 1, 2024 00:00 IST = Mar 31, 2024 18:30 UTC
    expect(range.start.toISOString()).toBe('2024-03-31T18:30:00.000Z');
    // End: Mar 31, 2025 23:59:59.999 IST = Mar 31, 2025 18:29:59.999 UTC
    expect(range.end.toISOString()).toBe('2025-03-31T18:29:59.999Z');
  });

  it('start of range is inclusive (Apr 1 00:00 IST)', () => {
    const range = getFYRange('2024-25');
    // Apr 1 00:00:00 IST should be WITHIN the range
    const aprilFirst = new Date('2024-04-01T00:00:00+05:30');
    expect(aprilFirst >= range.start).toBe(true);
    expect(aprilFirst <= range.end).toBe(true);
  });

  it('end of range is inclusive (Mar 31 23:59:59 IST)', () => {
    const range = getFYRange('2024-25');
    const marchLast = new Date('2025-03-31T23:59:59+05:30');
    expect(marchLast >= range.start).toBe(true);
    expect(marchLast <= range.end).toBe(true);
  });

  it('Apr 1 of next year is NOT in the range', () => {
    const range = getFYRange('2024-25');
    const nextApril = new Date('2025-04-01T00:00:00+05:30');
    expect(nextApril > range.end).toBe(true);
  });
});

describe('getPreviousFY', () => {
  it('returns correct previous FY', () => {
    expect(getPreviousFY('2024-25')).toBe('2023-24');
    expect(getPreviousFY('2023-24')).toBe('2022-23');
    expect(getPreviousFY('2020-21')).toBe('2019-20');
  });
});

describe('getNextFY', () => {
  it('returns correct next FY', () => {
    expect(getNextFY('2024-25')).toBe('2025-26');
    expect(getNextFY('2023-24')).toBe('2024-25');
  });
});

describe('isSameFY', () => {
  it('returns true for two dates in the same FY', () => {
    const d1 = new Date('2024-05-15T10:00:00+05:30');
    const d2 = new Date('2025-02-10T10:00:00+05:30');
    expect(isSameFY(d1, d2)).toBe(true);
  });

  it('returns false for dates in different FYs', () => {
    const d1 = new Date('2024-03-31T10:00:00+05:30'); // FY 2023-24
    const d2 = new Date('2024-04-01T10:00:00+05:30'); // FY 2024-25
    expect(isSameFY(d1, d2)).toBe(false);
  });
});

describe('listFYOptions', () => {
  it('returns array of FY strings', () => {
    const options = listFYOptions(3);
    expect(options).toHaveLength(3);
    expect(options[0]).toMatch(/^\d{4}-\d{2}$/);
  });
});

describe('formatFYLabel', () => {
  it('formats a FY string to a human-readable label', () => {
    expect(formatFYLabel('2024-25')).toBe('FY 2024-25 (Apr 2024 – Mar 2025)');
  });

  it('correctly computes the end year as startYear + 1', () => {
    expect(formatFYLabel('2025-26')).toBe('FY 2025-26 (Apr 2025 – Mar 2026)');
  });
});

describe('validateFY', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the FY string unchanged when it matches YYYY-YY format', () => {
    expect(validateFY('2024-25')).toBe('2024-25');
    expect(validateFY('2025-26')).toBe('2025-26');
  });

  it('falls back to getCurrentFY when input is not a string', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-06-15')); // FY 2025-26
    expect(validateFY(42 as unknown as string)).toBe(getCurrentFY());
    expect(validateFY(null as unknown as string)).toBe(getCurrentFY());
  });

  it('falls back to getCurrentFY when string does not match YYYY-YY pattern', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-06-15')); // FY 2025-26
    expect(validateFY('bad-fy')).toBe(getCurrentFY());
    expect(validateFY('24-25')).toBe(getCurrentFY()); // too short
    expect(validateFY('2024/25')).toBe(getCurrentFY()); // wrong separator
  });
});

describe('getMonthStart', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns a Date at midnight IST on the 1st of the current month', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-06-15T10:30:00+05:30'));
    const result = getMonthStart();
    // June 1 00:00 IST = May 31 18:30 UTC
    expect(result.toISOString()).toBe('2025-05-31T18:30:00.000Z');
  });

  it('returns start of month even on the first day of the month', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-04-01T00:00:00+05:30'));
    const result = getMonthStart();
    // Apr 1 00:00 IST = Mar 31 18:30 UTC
    expect(result.toISOString()).toBe('2025-03-31T18:30:00.000Z');
  });

  it('returns a Date (not null/undefined)', () => {
    expect(getMonthStart()).toBeInstanceOf(Date);
  });
});

describe('getISTDateBoundary', () => {
  it('maps a date-only string to midnight IST for the "start" boundary', () => {
    // Apr 1 2024 00:00:00.000 IST = Mar 31 2024 18:30 UTC
    expect(getISTDateBoundary('2024-04-01', 'start').toISOString()).toBe('2024-03-31T18:30:00.000Z');
  });

  it('maps a date-only string to the last millisecond IST for the "end" boundary', () => {
    // Mar 31 2025 23:59:59.999 IST = Mar 31 2025 18:29:59.999 UTC
    expect(getISTDateBoundary('2025-03-31', 'end').toISOString()).toBe('2025-03-31T18:29:59.999Z');
  });

  it('produces a start boundary strictly earlier than the end boundary of the same day', () => {
    const start = getISTDateBoundary('2024-06-15', 'start');
    const end = getISTDateBoundary('2024-06-15', 'end');
    expect(start.getTime()).toBeLessThan(end.getTime());
    // A whole day minus 1ms
    expect(end.getTime() - start.getTime()).toBe(86_400_000 - 1);
  });

  it('falls back to plain Date parsing for a full ISO timestamp (not date-only)', () => {
    // Does not match /^\d{4}-\d{2}-\d{2}$/, so the IST shift is skipped entirely.
    const input = '2024-04-01T12:34:56.000Z';
    expect(getISTDateBoundary(input, 'start').toISOString()).toBe(input);
  });

  it('ignores the boundary argument on the non-date-only path', () => {
    const input = '2024-04-01T12:34:56.000Z';
    expect(getISTDateBoundary(input, 'end').toISOString()).toBe(getISTDateBoundary(input, 'start').toISOString());
  });

  it('returns an Invalid Date for unparseable input rather than throwing', () => {
    expect(Number.isNaN(getISTDateBoundary('garbage', 'start').getTime())).toBe(true);
  });
});

describe('isValidFY', () => {
  it.each(['2024-25', '2025-26', '1999-00', '2099-00'])('accepts %s', (fy) => {
    expect(isValidFY(fy)).toBe(true);
  });

  it.each([
    ['9999-99', 'year beyond what the database can store (FY end = year 10000)'],
    ['0000-00', 'year zero'],
    ['2025-99', 'end year is not start + 1'],
    ['2025-25', 'end year equals start year'],
    ['2025-2026', 'long form'],
    ['garbage', 'not a FY at all'],
    ['', 'empty'],
  ])('rejects %s (%s)', (fy) => {
    expect(isValidFY(fy)).toBe(false);
  });

  it('rejects non-strings', () => {
    expect(isValidFY(undefined)).toBe(false);
    expect(isValidFY(['2024-25'])).toBe(false);
  });
});

describe('validateFY — range', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('falls back to the current FY for an out-of-range year instead of producing an unstorable date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-06-15'));
    expect(validateFY('9999-99')).toBe('2025-26');
    expect(validateFY('2025-99')).toBe('2025-26');
  });
});


describe('startOfPreviousISTDay', () => {
  it('returns 00:00 IST of the previous IST calendar day', () => {
    // 2 Apr 2026 10:30 IST -> 1 Apr 2026 00:00 IST
    expect(startOfPreviousISTDay(new Date('2026-04-02T05:00:00.000Z'))).toEqual(new Date('2026-03-31T18:30:00.000Z'));
  });

  it('uses the IST day, not the UTC day, near midnight', () => {
    // 20:00 UTC on 1 Apr is already 2 Apr 01:30 IST, so the day before is 1 Apr.
    expect(startOfPreviousISTDay(new Date('2026-04-01T20:00:00.000Z'))).toEqual(new Date('2026-03-31T18:30:00.000Z'));
  });
});
