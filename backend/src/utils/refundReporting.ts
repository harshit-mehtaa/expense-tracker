import { TransactionType, type Prisma } from '@prisma/client';
import prisma from '../config/prisma';

export function reportingTransactionWhere(
  userFilter: Prisma.TransactionWhereInput = {},
  date?: Prisma.DateTimeFilter,
): Prisma.TransactionWhereInput {
  return {
    ...userFilter,
    deletedAt: null,
    transferPairId: null,
    sipId: null,
    ...(date ? { date } : {}),
  };
}

export function reportingIncomeWhere(
  userFilter: Prisma.TransactionWhereInput = {},
  date?: Prisma.DateTimeFilter,
): Prisma.TransactionWhereInput {
  return {
    ...reportingTransactionWhere(userFilter, date),
    type: TransactionType.INCOME,
    refundForTransactionId: null,
  };
}

export function reportingExpenseWhere(
  userFilter: Prisma.TransactionWhereInput = {},
  date?: Prisma.DateTimeFilter,
): Prisma.TransactionWhereInput {
  return {
    ...reportingTransactionWhere(userFilter, date),
    type: TransactionType.EXPENSE,
  };
}

export function reportingRefundWhere(
  userFilter: Prisma.TransactionWhereInput = {},
  date?: Prisma.DateTimeFilter,
): Prisma.TransactionWhereInput {
  return {
    ...reportingTransactionWhere(userFilter, date),
    type: TransactionType.INCOME,
    refundForTransactionId: { not: null },
  };
}

export async function getNetExpenseTotal(
  userFilter: Prisma.TransactionWhereInput,
  date: Prisma.DateTimeFilter,
): Promise<number> {
  const [expenses, refunds] = await Promise.all([
    prisma.transaction.aggregate({
      where: reportingExpenseWhere(userFilter, date),
      _sum: { amount: true },
    }),
    prisma.transaction.aggregate({
      where: reportingRefundWhere(userFilter, date),
      _sum: { amount: true },
    }),
  ]);

  return Number(expenses._sum.amount ?? 0) - Number(refunds._sum.amount ?? 0);
}

export async function getNetExpenseByUserCategory(
  userFilter: Prisma.TransactionWhereInput,
  date: Prisma.DateTimeFilter,
  categoryIds?: string[],
): Promise<Map<string, number>> {
  const categoryFilter = categoryIds?.length ? { categoryId: { in: categoryIds } } : {};
  const [expenses, refunds] = await Promise.all([
    prisma.transaction.groupBy({
      by: ['userId', 'categoryId'],
      where: {
        ...reportingExpenseWhere(userFilter, date),
        ...categoryFilter,
      },
      _sum: { amount: true },
    }),
    prisma.transaction.findMany({
      where: {
        ...reportingRefundWhere(userFilter, date),
        ...(categoryIds?.length
          ? { refundFor: { is: { categoryId: { in: categoryIds } } } }
          : {}),
      },
      select: {
        amount: true,
        userId: true,
        refundFor: { select: { userId: true, categoryId: true } },
      },
    }),
  ]);

  const totals = new Map<string, number>();
  const keyFor = (userId: string, categoryId: string | null) => `${userId}:${categoryId ?? ''}`;

  for (const row of expenses) {
    const key = keyFor(row.userId, row.categoryId);
    totals.set(key, (totals.get(key) ?? 0) + Number(row._sum.amount ?? 0));
  }

  for (const refund of refunds) {
    const ownerId = refund.refundFor?.userId ?? refund.userId;
    const key = keyFor(ownerId, refund.refundFor?.categoryId ?? null);
    totals.set(key, (totals.get(key) ?? 0) - Number(refund.amount));
  }

  return totals;
}

/** IST is a fixed UTC+5:30 (no DST), so a shift is enough to read the IST calendar month. */
const IST_OFFSET_MS = 330 * 60 * 1000;

/** 0 for April … 11 for March: a date's place in the Indian financial year, read in IST. */
export function fyMonthIndex(date: Date): number {
  const istMonth = new Date(date.getTime() + IST_OFFSET_MS).getUTCMonth(); // 0 = Jan
  return (istMonth + 9) % 12;
}

/** A date's IST calendar day as "YYYY-MM-DD". */
export function istDateKey(date: Date): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** 0 for the 1st … 30 for the 31st: a date's day of the month, read in IST. */
export function istDayIndex(date: Date): number {
  return new Date(date.getTime() + IST_OFFSET_MS).getUTCDate() - 1;
}

type NetExpenseRow = { userId: string; categoryId: string | null; buckets: number[] };

/**
 * Net spending per member and category, split into `size` buckets by `indexOf`. A
 * refund counts against the original expense's owner and category, in the bucket the
 * refund landed in, which is how the P&L's monthly series nets it too.
 *
 * Rows are bucketed here rather than in SQL so the IST boundary is computed by the same
 * code as everywhere else, not by the database's session time zone.
 */
async function getNetExpenseBuckets(
  userFilter: Prisma.TransactionWhereInput,
  date: Prisma.DateTimeFilter,
  size: number,
  indexOf: (date: Date) => number,
): Promise<NetExpenseRow[]> {
  const [expenses, refunds] = await Promise.all([
    prisma.transaction.findMany({
      where: reportingExpenseWhere(userFilter, date),
      select: { amount: true, userId: true, categoryId: true, date: true },
    }),
    prisma.transaction.findMany({
      where: reportingRefundWhere(userFilter, date),
      select: {
        amount: true,
        userId: true,
        date: true,
        refundFor: { select: { userId: true, categoryId: true } },
      },
    }),
  ]);

  const rows = new Map<string, NetExpenseRow>();
  const add = (userId: string, categoryId: string | null, when: Date, amount: number) => {
    const key = `${userId}:${categoryId ?? ''}`;
    let row = rows.get(key);
    if (!row) {
      row = { userId, categoryId, buckets: new Array<number>(size).fill(0) };
      rows.set(key, row);
    }
    row.buckets[indexOf(when)] += amount;
  };

  for (const e of expenses) add(e.userId, e.categoryId, e.date, Number(e.amount));
  for (const r of refunds) {
    add(r.refundFor?.userId ?? r.userId, r.refundFor?.categoryId ?? null, r.date, -Number(r.amount));
  }

  // Cents are summed as floats; round each cell back to paise so 0.1 + 0.2 never shows.
  return [...rows.values()].map((row) => ({ ...row, buckets: row.buckets.map(roundPaise) }));
}

export function roundPaise(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Net spending per member, category and FY month: getNetExpenseByUserCategory split
 * into the twelve months of the range (which must lie inside one FY).
 */
export async function getNetExpenseByUserCategoryMonth(
  userFilter: Prisma.TransactionWhereInput,
  date: Prisma.DateTimeFilter,
): Promise<Array<{ userId: string; categoryId: string | null; months: number[] }>> {
  const rows = await getNetExpenseBuckets(userFilter, date, 12, fyMonthIndex);
  return rows.map(({ buckets, ...row }) => ({ ...row, months: buckets }));
}

/**
 * Net spending per member, category and IST day of the month: 31 buckets, for a range
 * that must lie inside one calendar month (days past the month's end stay 0).
 */
export async function getNetExpenseByUserCategoryDay(
  userFilter: Prisma.TransactionWhereInput,
  date: Prisma.DateTimeFilter,
): Promise<Array<{ userId: string; categoryId: string | null; days: number[] }>> {
  const rows = await getNetExpenseBuckets(userFilter, date, 31, istDayIndex);
  return rows.map(({ buckets, ...row }) => ({ ...row, days: buckets }));
}
