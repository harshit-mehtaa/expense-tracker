import { describe, it, expect } from 'vitest';
import { nextMonthlyAfter } from '@/lib/monthly';

describe('nextMonthlyAfter', () => {
  it.each([
    ['2026-12-05', '2026-12-11', '2027-01-05', 'today\'s entry: next month, never today again'],
    ['2026-12-20', '2026-12-11', '2027-01-20', 'a future-dated entry: a month after it'],
    ['2026-09-05', '2026-12-11', '2027-01-05', 'a backdated entry: the first one after today, no catch-up'],
    ['2026-01-31', '2026-01-31', '2026-02-28', 'the 31st clamps to a short month'],
    ['2026-01-31', '2026-02-28', '2026-03-31', '…and comes back to the 31st'],
    ['2026-11-30', '2026-12-01', '2026-12-30', 'across a year end'],
    ['2026-12-15', '2026-12-15', '2027-01-15', 'into the next year'],
  ])('%s with today %s → %s (%s)', (start, today, expected) => {
    expect(nextMonthlyAfter(start, today)).toBe(expected);
  });
});
