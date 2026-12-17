import { Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import { AppError } from '../utils/AppError';
import { getFYFromDate, getFYRange, getISTMonthRange, shiftMonthKey } from '../utils/financialYear';
import {
  istDateKey, reportingExpenseWhere, reportingIncomeWhere, reportingRefundWhere, roundPaise,
} from '../utils/refundReporting';
import { LINK_FILTER_KEYS, noCategoryLinkNulls } from '../utils/transactionLinks';
import { merchantKey } from './merchantMemoryService';
import { buildTransactionWhere, type TransactionFilters } from './transactionService';

/**
 * Totals for the transaction list as filtered: how many rows match, what was spent
 * (expenses net of their refunds) and received (income, refunds excluded), and the
 * spending per IST day. It reads the list's own where-clause, so the totals always
 * describe the rows the list shows.
 *
 * A refund is income, so it has no expense category of its own: under a category
 * filter it is matched on the category of the expense it refunds.
 */
export async function getTransactionSummary(
  requesterId: string,
  requesterRole: string,
  filters: TransactionFilters,
) {
  const where = buildTransactionWhere(requesterId, requesterRole, filters);
  // Refunds net spending only when the list shows spending: under a type filter without
  // EXPENSE there is no spending to net (else "spent" would go negative); with EXPENSE the
  // type itself would drop the refunds (they are INCOME), so it is lifted for them.
  const typeFilter = filters.types?.length ? filters.types : filters.type ? [filters.type] : null;
  const netsRefunds = typeFilter === null || typeFilter.includes('EXPENSE');
  const { categoryId, type: _type, ...rest } = where;
  const base: Prisma.TransactionWhereInput = typeFilter === null ? where : rest;
  const { categoryId: _c, ...baseWithoutCategory } = base;
  // "Needs a category" leaves out linked EMIs, premiums and SIP debits (they need none),
  // so their refunds stay out too: the list's own rows are the ones netted.
  const refundOf: Prisma.TransactionWhereInput = filters.uncategorized
    ? { categoryId, ...noCategoryLinkNulls() }
    : { categoryId };
  const refundScope: Prisma.TransactionWhereInput = categoryId === undefined
    ? base
    : { ...baseWithoutCategory, refundFor: { is: refundOf } };

  // A Reports drill-down (one loan, SIP, policy, subscription or holding): what was paid
  // to it, gross. "Spent" leaves invested rows out (SIP debits, payments into a holding),
  // so it would read ₹0 for them; this is the figure the Reports row shows.
  const linked = LINK_FILTER_KEYS.some((key) => Boolean(filters[key]));

  const [count, expenses, refunds, income, paid, returned] = await Promise.all([
    prisma.transaction.count({ where }),
    prisma.transaction.findMany({
      where: { AND: [where, reportingExpenseWhere()] },
      select: { amount: true, date: true },
    }),
    netsRefunds
      ? prisma.transaction.findMany({
        where: { AND: [refundScope, reportingRefundWhere()] },
        select: { amount: true, date: true },
      })
      : Promise.resolve([] as Array<{ amount: Prisma.Decimal; date: Date }>),
    prisma.transaction.aggregate({
      where: { AND: [where, reportingIncomeWhere()] },
      _sum: { amount: true },
    }),
    linked
      ? prisma.transaction.aggregate({
        where: { AND: [where, { type: 'EXPENSE', transferPairId: null }] },
        _sum: { amount: true },
      }).then((r) => roundPaise(Number(r._sum.amount ?? 0)))
      : Promise.resolve(null),
    linked
      ? prisma.transaction.aggregate({
        where: { AND: [where, { type: 'INCOME', transferPairId: null }] },
        _sum: { amount: true },
      }).then((r) => roundPaise(Number(r._sum.amount ?? 0)))
      : Promise.resolve(null),
  ]);

  const days = new Map<string, number>();
  const add = (date: Date, amount: number) => {
    const key = istDateKey(date);
    days.set(key, (days.get(key) ?? 0) + amount);
  };
  for (const e of expenses) add(e.date, Number(e.amount));
  for (const r of refunds) add(r.date, -Number(r.amount));

  const byDay = [...days.entries()]
    .map(([date, spent]) => ({ date, spent: roundPaise(spent) }))
    .filter((d) => d.spent !== 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    count,
    spent: roundPaise(byDay.reduce((sum, d) => sum + d.spent, 0)),
    received: roundPaise(Number(income._sum.amount ?? 0)),
    /** Gross paid to the linked item; null without a link filter. */
    paid,
    /** Gross capital returned from the linked item (INCOME); null without a link filter. */
    returned,
    byDay,
  };
}

/** How many past rows a payee history reads: a year of one member's ledger, bounded. */
export const PAYEE_HISTORY_LIMIT = 2000;
const HISTORY_MONTHS = 12;
const TREND_MONTHS = 6;
const RECENT = 5;

/**
 * What the same owner has paid (or received from) this transaction's merchant over the
 * last year: the total this FY, the last six IST months, how many of the twelve months
 * it appeared in, and the five most recent other rows. The merchant is recognised the
 * way merchant memory recognises it, so "UPI/DR/123/SWIGGY" and "UPI/DR/456/SWIGGY" are
 * one payee. A narration too vague to name a merchant, and a transfer, have no history.
 */
export async function getPayeeHistory(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  now: Date = new Date(),
) {
  const tx = await prisma.transaction.findUnique({
    where: { id: transactionId },
    select: { id: true, userId: true, type: true, description: true, deletedAt: true, transferPairId: true },
  });
  if (!tx || tx.deletedAt) throw AppError.notFound('Transaction');
  if (requesterRole !== 'ADMIN' && tx.userId !== requesterId) throw AppError.forbidden();

  const thisMonth = istDateKey(now).slice(0, 7);
  const trendMonths = Array.from({ length: TREND_MONTHS }, (_, i) => shiftMonthKey(thisMonth, i - (TREND_MONTHS - 1)));
  const merchant = tx.transferPairId || tx.type === 'TRANSFER' ? null : merchantKey(tx.description);
  const empty = {
    merchant,
    thisFY: 0,
    last6Months: trendMonths.map((month) => ({ month, total: 0 })),
    monthsSeen: 0,
    recent: [] as Array<{ id: string; date: Date; amount: number; description: string }>,
  };
  if (!merchant) return empty;

  const windowStart = getISTMonthRange(shiftMonthKey(thisMonth, 1 - HISTORY_MONTHS))!.start;
  const candidates = await prisma.transaction.findMany({
    where: {
      userId: tx.userId,
      type: tx.type,
      deletedAt: null,
      transferPairId: null,
      date: { gte: windowStart },
    },
    select: { id: true, description: true, amount: true, date: true },
    orderBy: { date: 'desc' },
    take: PAYEE_HISTORY_LIMIT,
  });
  const matches = candidates.filter((c) => merchantKey(c.description) === merchant);

  const fy = getFYRange(getFYFromDate(now));
  const byMonth = new Map<string, number>();
  let thisFY = 0;
  for (const m of matches) {
    const amount = Number(m.amount);
    const month = istDateKey(m.date).slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0) + amount);
    if (m.date >= fy.start && m.date <= fy.end) thisFY += amount;
  }

  return {
    merchant,
    thisFY: roundPaise(thisFY),
    last6Months: trendMonths.map((month) => ({ month, total: roundPaise(byMonth.get(month) ?? 0) })),
    monthsSeen: byMonth.size,
    recent: matches
      .filter((m) => m.id !== tx.id)
      .slice(0, RECENT)
      .map((m) => ({ id: m.id, date: m.date, amount: Number(m.amount), description: m.description })),
  };
}
