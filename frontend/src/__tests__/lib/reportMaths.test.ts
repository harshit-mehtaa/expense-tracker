import { describe, it, expect } from 'vitest';
import {
  budgetByCategory, budgetShade, savingsRate,
  elapsedMonths, topLevelId, categorySeries, topWithOther, monthlyBudget, budgetRunningTotal,
  spendingByMember, thousands, tint, peakMonth, categoryMonthCsv, UNCATEGORISED, ADVANCE_TAX,
  type MonthlySpendRow, type ReportCategory,
} from '@/lib/reportMaths';
import { setAmountsHidden } from '@/lib/indianFormat';

const m = (...values: number[]) => [...values, ...new Array(12 - values.length).fill(0)];

const CATS: ReportCategory[] = [
  { id: 'home', name: 'Housing', color: '#3b82f6', parentId: null },
  { id: 'rent', name: 'Rent', color: null, parentId: 'home' },
  { id: 'food', name: 'Food', color: null, parentId: null },
];

describe('elapsedMonths', () => {
  it('counts months begun in the FY, in IST', () => {
    expect(elapsedMonths('2026-27', new Date('2026-12-11T06:00:00Z'))).toBe(9);
    // 31 Mar 19:00 UTC is 1 April in India: the new FY's first month has begun.
    expect(elapsedMonths('2026-27', new Date('2026-03-31T19:00:00Z'))).toBe(1);
    expect(elapsedMonths('2025-26', new Date('2026-12-11T06:00:00Z'))).toBe(12);
    expect(elapsedMonths('2027-28', new Date('2026-12-11T06:00:00Z'))).toBe(0);
  });
});

describe('topLevelId', () => {
  const byId = new Map(CATS.map((c) => [c.id, c]));
  it('walks to the root, files null under Uncategorised, and keeps an unknown id', () => {
    expect(topLevelId('rent', byId)).toBe('home');
    expect(topLevelId('food', byId)).toBe('food');
    expect(topLevelId(null, byId)).toBe(UNCATEGORISED);
    expect(topLevelId('gone', byId)).toBe('gone');
  });

  it('stops on a parent cycle or a missing parent', () => {
    const cyc = new Map<string, ReportCategory>([
      ['a', { id: 'a', name: 'A', parentId: 'b' }],
      ['b', { id: 'b', name: 'B', parentId: 'a' }],
      ['c', { id: 'c', name: 'C', parentId: 'missing' }],
    ]);
    expect(['a', 'b']).toContain(topLevelId('a', cyc));
    expect(topLevelId('c', cyc)).toBe('c');
  });
});

describe('categorySeries', () => {
  const rows: MonthlySpendRow[] = [
    { userId: 'u1', categoryId: 'rent', months: m(20000, 20000) },
    { userId: 'u2', categoryId: 'home', months: m(1000) },
    { userId: 'u1', categoryId: 'food', months: m(5000, 6000) },
    { userId: 'u1', categoryId: null, months: m(0, 300) },
    { userId: 'u1', categoryId: 'gone', months: m(0, 0, 10) },
    { userId: 'u2', categoryId: 'food', months: m(0, 0, 0) },
  ];

  it('rolls sub-categories into their parent and sorts by total, largest first', () => {
    const s = categorySeries(rows, CATS);
    expect(s.map((x) => x.name)).toEqual(['Housing', 'Food', 'Uncategorised', 'Deleted category']);
    expect(s[0].months.slice(0, 2)).toEqual([21000, 20000]);
    expect(s[0].total).toBe(41000);
    // A stored colour wins; otherwise a palette slot or the neutral token.
    expect(s[0].color).toBe('#3b82f6');
    expect(s[1].color).toMatch(/^hsl\(var\(--chart-/);
    expect(s[2].color).toBe('hsl(var(--chart-2))');
  });

  it('files uncategorized loan payments and premiums under their own headings, not Uncategorised', () => {
    const s = categorySeries([
      { userId: 'u1', categoryId: null, link: 'LOAN', months: m(30000) },
      { userId: 'u2', categoryId: null, link: 'LOAN', months: m(10000) },
      { userId: 'u1', categoryId: null, link: 'INSURANCE', months: m(0, 12000) },
      { userId: 'u1', categoryId: null, months: m(500) },
      // A categorized EMI stays in its category: the link only names rows with none.
      { userId: 'u1', categoryId: 'rent', link: 'LOAN', months: m(900) },
    ], CATS);
    expect(s.map((x) => [x.name, x.total])).toEqual([
      ['Loan payments', 40000], ['Insurance premiums', 12000], ['Housing', 900], ['Uncategorised', 500],
    ]);
    expect(s.find((x) => x.name === 'Uncategorised')!.color).toBe('hsl(var(--chart-2))');
  });

  it('drops categories whose every month is zero', () => {
    expect(categorySeries([{ userId: 'u', categoryId: 'food', months: m() }], CATS)).toEqual([]);
  });

  it('folds the tail into Other', () => {
    const s = categorySeries(rows, CATS);
    expect(topWithOther(s, 5)).toBe(s);
    const top = topWithOther(s, 1);
    expect(top.map((x) => x.name)).toEqual(['Housing', 'Other (3 categories)']);
    expect(top[1].total).toBe(11310);
    expect(top[1].months[1]).toBe(6300);
  });
});

describe('budgets', () => {
  it('turns every period into a monthly figure', () => {
    expect(monthlyBudget({ userId: 'u', categoryId: 'c', amount: '3000', period: 'MONTHLY' })).toBe(3000);
    expect(monthlyBudget({ userId: 'u', categoryId: 'c', amount: 9000, period: 'QUARTERLY' })).toBe(3000);
    expect(monthlyBudget({ userId: 'u', categoryId: 'c', amount: 36000, period: 'YEARLY' })).toBe(3000);
    expect(monthlyBudget({ userId: 'u', categoryId: 'c', amount: 'x', period: 'FY' })).toBe(0);
  });

  it('accumulates only the spending a budget covers (same member and category)', () => {
    const rt = budgetRunningTotal(
      [{ userId: 'u1', categoryId: 'food', amount: '5000', period: 'MONTHLY' }],
      [
        { userId: 'u1', categoryId: 'food', months: m(4000, 7000, 100) },
        { userId: 'u2', categoryId: 'food', months: m(9999) },
        { userId: 'u1', categoryId: null, months: m(9999) },
      ],
      2,
    );
    expect(rt).toEqual({ spent: [4000, 11000], pace: [5000, 10000] });
  });

  it('is null with no budgets or no elapsed months', () => {
    expect(budgetRunningTotal([], [], 3)).toBeNull();
    expect(budgetRunningTotal([{ userId: 'u', categoryId: 'c', amount: 1, period: 'MONTHLY' }], [], 0)).toBeNull();
  });
});

describe('spendingByMember', () => {
  it('sums each member, largest first, dropping members at zero', () => {
    expect(spendingByMember([
      { userId: 'a', categoryId: 'x', months: m(100, 50) },
      { userId: 'b', categoryId: 'x', months: m(500) },
      { userId: 'a', categoryId: null, months: m(25) },
      { userId: 'c', categoryId: 'x', months: m(10, -10) },
    ])).toEqual([{ userId: 'b', total: 500 }, { userId: 'a', total: 175 }]);
  });
});

describe('formatting helpers', () => {
  it('thousands masks the figure while amounts are hidden', () => {
    setAmountsHidden(true);
    expect(thousands(26040)).toBe('••••');
  });

  it('thousands', () => {
    expect(thousands(26040)).toBe('26.0k');
    expect(thousands(640)).toBe('0.6k');
  });

  it('tint handles hex, palette tokens and anything else', () => {
    expect(tint('#ff8000', 0.5)).toBe('rgba(255, 128, 0, 0.5)');
    expect(tint('hsl(var(--chart-3))', 2)).toBe('hsl(var(--chart-3) / 1)');
    expect(tint('red', 0.2)).toBe('red');
  });
});

describe('peakMonth and the CSV', () => {
  const series = categorySeries([
    { userId: 'u', categoryId: 'home', months: m(100, 300) },
    { userId: 'u', categoryId: 'food', months: m(50, 900) },
  ], CATS);

  it('finds the costliest elapsed month and what drove it', () => {
    expect(peakMonth(series, 2)).toEqual({ index: 1, total: 1200, leader: 'Food' });
    expect(peakMonth(series, 0)).toBeNull();
  });

  it('writes a row per category, a column per elapsed month, and totals', () => {
    const named = series.map((s, i) => (i === 0 ? { ...s, name: 'Food, "fresh"' } : s));
    expect(categoryMonthCsv(named, 2)).toBe([
      'Category,Apr,May,FY total',
      '"Food, ""fresh""",50,900,950',
      'Housing,100,300,400',
      'Total,150,1200,1350',
    ].join('\n'));
  });

  it('keeps a category name from running as a spreadsheet formula', () => {
    const named = series.map((s, i) => (i === 0 ? { ...s, name: '=HYPERLINK("x")' } : { ...s, name: '@Rent\r' }));
    const rows = categoryMonthCsv(named, 2).split('\n');
    expect(rows[1].startsWith('"\'=HYPERLINK(""x"")"')).toBe(true);
    expect(rows[2].startsWith('"\'@Rent\r"')).toBe(true);
  });
});

describe('budgetByCategory', () => {
  const cats = [
    { id: 'food', name: 'Food' },
    { id: 'eat-out', name: 'Eating out', parentId: 'food' },
    { id: 'fuel', name: 'Fuel' },
  ];
  it('rolls each budget up to its top-level category, a month at a time', () => {
    const map = budgetByCategory([
      { userId: 'a', categoryId: 'food', amount: 12000, period: 'MONTHLY' },
      { userId: 'b', categoryId: 'eat-out', amount: '9000', period: 'QUARTERLY' },
      { userId: 'a', categoryId: 'fuel', amount: 24000, period: 'YEARLY' },
    ], cats);
    expect(map.get('food')).toBe(15000);
    expect(map.get('fuel')).toBe(2000);
    expect(map.has('eat-out')).toBe(false);
  });
  it('is empty with no budgets', () => {
    expect(budgetByCategory([], cats).size).toBe(0);
  });
});

describe('budgetShade', () => {
  it('bands a month by the share of its envelope used', () => {
    expect(budgetShade(0, 100)).toBe('none');
    expect(budgetShade(30, 100)).toBe('low');
    expect(budgetShade(50, 100)).toBe('mid');
    expect(budgetShade(80, 100)).toBe('high');
    expect(budgetShade(100, 100)).toBe('high');
    expect(budgetShade(101, 100)).toBe('over');
  });
});

describe('savingsRate', () => {
  it('is the share of income kept, or null with no income', () => {
    expect(savingsRate(100, 25)).toBe(75);
    expect(savingsRate(100, 150)).toBe(-50);
    expect(savingsRate(0, 10)).toBeNull();
  });
});

describe('ADVANCE_TAX spending heading', () => {
  it('files uncategorized advance-tax rows under Advance tax instead of Uncategorised', () => {
    const rows: MonthlySpendRow[] = [
      { userId: 'u1', categoryId: null, link: 'ADVANCE_TAX', months: m(0, 0, 24000) },
    ];
    const series = categorySeries(rows, CATS);
    expect(series).toEqual([expect.objectContaining({ id: ADVANCE_TAX, name: 'Advance tax', total: 24000 })]);
  });
});
