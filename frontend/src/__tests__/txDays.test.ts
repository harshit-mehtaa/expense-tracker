import { describe, it, expect } from 'vitest';
import { groupByDay } from '@/lib/txDays';

const NOW = new Date('2026-12-05T10:00:00+05:30');
const row = (id: string, date: string, type: 'INCOME' | 'EXPENSE' | 'TRANSFER', amount: number | string, transferPairId?: string) =>
  ({ id, date, type, amount, transferPairId });

describe('groupByDay', () => {
  it('groups rows by their IST day, in the order they arrive, labelling today and yesterday', () => {
    const groups = groupByDay([
      row('a', '2026-12-05T04:00:00.000Z', 'EXPENSE', 100),
      // 18:00 UTC is 23:30 IST on the 4th.
      row('b', '2026-12-04T18:00:00.000Z', 'EXPENSE', 50),
      // 00:30 IST on the 4th is the 3rd in UTC: it belongs to the 4th.
      row('c', '2026-12-03T19:00:00.000Z', 'INCOME', 30),
      row('d', '2026-12-02T06:00:00.000Z', 'EXPENSE', 10),
    ], NOW);
    expect(groups.map((g) => [g.key, g.label, g.rows.map((r) => r.id)])).toEqual([
      ['2026-12-05', 'Today', ['a']],
      ['2026-12-04', 'Yesterday', ['b', 'c']],
      ['2026-12-02', 'Wed, 2 Dec', ['d']],
    ]);
  });

  it('totals money in and out for the day, and leaves transfers out', () => {
    const [day] = groupByDay([
      row('a', '2026-12-05T04:00:00.000Z', 'EXPENSE', 1284),
      row('b', '2026-12-05T05:00:00.000Z', 'INCOME', 284),
      row('c', '2026-12-05T06:00:00.000Z', 'TRANSFER', 5000),
      // A transfer leg recorded as an expense still is not spending.
      row('d', '2026-12-05T07:00:00.000Z', 'EXPENSE', 9000, 'pair-1'),
    ], NOW);
    expect(day.total).toBe(-1000);
    expect(day.hasTotal).toBe(true);
  });

  it('adds amounts that arrive as strings, as the API sends a Decimal', () => {
    const [day] = groupByDay([
      row('a', '2026-12-05T04:00:00.000Z', 'EXPENSE', '400000.00'),
      row('b', '2026-12-05T05:00:00.000Z', 'INCOME', '400000.00'),
      row('c', '2026-12-05T06:00:00.000Z', 'EXPENSE', '40000.00'),
    ], NOW);
    expect(day.total).toBe(-40000);
  });

  it('has no total for a day of only transfers', () => {
    const [day] = groupByDay([row('a', '2026-12-05T04:00:00.000Z', 'TRANSFER', 5000)], NOW);
    expect(day.hasTotal).toBe(false);
  });
});
