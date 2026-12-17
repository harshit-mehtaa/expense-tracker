import { TransactionType, type Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import { notInvested } from './transactionLinks';

export function reportingTransactionWhere(
  userFilter: Prisma.TransactionWhereInput = {},
  date?: Prisma.DateTimeFilter,
): Prisma.TransactionWhereInput {
  return {
    ...userFilter,
    deletedAt: null,
    transferPairId: null,
    // Invested, not spent: a SIP debit or a payment into a holding.
    ...notInvested(),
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
    // A refund of an invested payment gives back money that was never counted as spent.
    // In AND so a caller's own refundFor filter (by category) can't replace it.
    AND: [{ refundFor: { is: notInvested() } }],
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

export type SpendingLink = 'LOAN' | 'INSURANCE' | 'ADVANCE_TAX';

function spendingLink(row: {
  categoryId: string | null;
  loanId: string | null;
  insurancePolicyId: string | null;
  advanceTaxFy?: string | null;
}): SpendingLink | undefined {
  if (row.categoryId) return undefined;
  if (row.loanId) return 'LOAN';
  if (row.insurancePolicyId) return 'INSURANCE';
  return row.advanceTaxFy ? 'ADVANCE_TAX' : undefined;
}

/** The heading an uncategorized loan EMI, premium, or advance tax row is reported under: it needs no category. */
export const SPENDING_LINK_NAMES: Record<SpendingLink, string> = {
  LOAN: 'Loan payments',
  INSURANCE: 'Insurance premiums',
  ADVANCE_TAX: 'Advance tax',
};

/** Reads a getNetExpenseByUserCategory key back: `userId:categoryId`, plus `:link` for a linked uncategorized row. */
export function parseNetExpenseKey(key: string): { userId: string; categoryId: string | null; link?: SpendingLink } {
  const [userId, categoryId, link] = key.split(':');
  return { userId, categoryId: categoryId || null, ...(link ? { link: link as SpendingLink } : {}) };
}

/**
 * getNetExpenseByUserCategory's totals summed across members: one row per category (and
 * per link heading for uncategorized EMIs and premiums), largest first.
 */
export function netExpenseByCategory(totals: Map<string, number>): { categoryId: string | null; link?: SpendingLink; total: number }[] {
  const merged = new Map<string, { categoryId: string | null; link?: SpendingLink; total: number }>();
  totals.forEach((total, key) => {
    const { categoryId, link } = parseNetExpenseKey(key);
    const id = `${categoryId ?? ''}:${link ?? ''}`;
    const row = merged.get(id);
    if (row) row.total += total;
    else merged.set(id, { categoryId, ...(link ? { link } : {}), total });
  });
  return [...merged.values()].sort((a, b) => b.total - a.total);
}

export async function getNetExpenseByUserCategory(
  userFilter: Prisma.TransactionWhereInput,
  date: Prisma.DateTimeFilter,
  categoryIds?: string[],
): Promise<Map<string, number>> {
  const categoryFilter = categoryIds?.length ? { categoryId: { in: categoryIds } } : {};
  const [expenses, refunds] = await Promise.all([
    prisma.transaction.groupBy({
      by: ['userId', 'categoryId', 'loanId', 'insurancePolicyId', 'advanceTaxFy'],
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
        refundFor: { select: { userId: true, categoryId: true, loanId: true, insurancePolicyId: true, advanceTaxFy: true } },
      },
    }),
  ]);

  // An uncategorized EMI or premium gets its own key (`userId::LOAN`), so it is not
  // reported as "Uncategorized"; every categorized key stays `userId:categoryId`.
  const totals = new Map<string, number>();
  const keyFor = (userId: string, categoryId: string | null, link?: SpendingLink) =>
    `${userId}:${categoryId ?? ''}${link ? `:${link}` : ''}`;

  for (const row of expenses) {
    const key = keyFor(row.userId, row.categoryId, spendingLink(row));
    totals.set(key, (totals.get(key) ?? 0) + Number(row._sum.amount ?? 0));
  }

  for (const refund of refunds) {
    const ownerId = refund.refundFor?.userId ?? refund.userId;
    const original = refund.refundFor;
    const key = keyFor(ownerId, original?.categoryId ?? null, original ? spendingLink(original) : undefined);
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

/**
 * What an uncategorized row pays: a loan EMI or an insurance premium needs no category, so
 * reports file it under its own heading instead of "Uncategorised". Set only when
 * categoryId is null; a row the user did categorize stays in that category.
 */
type NetExpenseRow = { userId: string; categoryId: string | null; link?: SpendingLink; buckets: number[] };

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
      select: { amount: true, userId: true, categoryId: true, loanId: true, insurancePolicyId: true, advanceTaxFy: true, date: true },
    }),
    prisma.transaction.findMany({
      where: reportingRefundWhere(userFilter, date),
      select: {
        amount: true,
        userId: true,
        date: true,
        refundFor: { select: { userId: true, categoryId: true, loanId: true, insurancePolicyId: true, advanceTaxFy: true } },
      },
    }),
  ]);

  const rows = new Map<string, NetExpenseRow>();
  const add = (userId: string, categoryId: string | null, link: SpendingLink | undefined, when: Date, amount: number) => {
    const key = `${userId}:${categoryId ?? ''}:${link ?? ''}`;
    let row = rows.get(key);
    if (!row) {
      row = { userId, categoryId, ...(link ? { link } : {}), buckets: new Array<number>(size).fill(0) };
      rows.set(key, row);
    }
    row.buckets[indexOf(when)] += amount;
  };

  for (const e of expenses) add(e.userId, e.categoryId, spendingLink(e), e.date, Number(e.amount));
  for (const r of refunds) {
    // A refund lands where the expense it refunds sits, link heading included.
    const original = r.refundFor;
    add(
      original?.userId ?? r.userId,
      original?.categoryId ?? null,
      original ? spendingLink(original) : undefined,
      r.date,
      -Number(r.amount),
    );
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
): Promise<Array<{ userId: string; categoryId: string | null; link?: SpendingLink; months: number[] }>> {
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
): Promise<Array<{ userId: string; categoryId: string | null; link?: SpendingLink; days: number[] }>> {
  const rows = await getNetExpenseBuckets(userFilter, date, 31, istDayIndex);
  return rows.map(({ buckets, ...row }) => ({ ...row, days: buckets }));
}
