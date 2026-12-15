import { Prisma, TransactionType } from '@prisma/client';
import prisma from '../config/prisma';
import { getFYRange, getISTMonthRange } from '../utils/financialYear';
import { getNetExpenseByUserCategoryDay, roundPaise } from '../utils/refundReporting';

/**
 * Read-only aggregates of where money went, for Home's daily-spend strip and its
 * money-flow card. Every function is scoped like the dashboard: a MEMBER sees their
 * own rows, an ADMIN a chosen member's or, with no target, the whole family's.
 */

function scopeUserId(userId: string, requesterRole: string, targetUserId?: string): string | undefined {
  return requesterRole === 'ADMIN' ? targetUserId : userId;
}

/**
 * Net spending per IST day of `month` ("YYYY-MM"): 31 entries, the days past the
 * month's end left 0. With `budgeted`, only spending in a member's category that has a
 * MONTHLY budget counts, matched the way Budgets' vs-actuals matches it (the member
 * and the exact category).
 */
export async function getDailySpend(
  userId: string,
  requesterRole: string,
  month: string,
  budgeted: boolean,
  targetUserId?: string,
) {
  const range = getISTMonthRange(month);
  if (!range) throw new Error(`Invalid month: ${month}`);
  const effectiveUserId = scopeUserId(userId, requesterRole, targetUserId);
  const userFilter = effectiveUserId ? { userId: effectiveUserId } : {};

  const [rows, budgets] = await Promise.all([
    getNetExpenseByUserCategoryDay(userFilter, { gte: range.start, lt: range.end }),
    budgeted
      ? prisma.budget.findMany({
          where: { ...userFilter, period: 'MONTHLY' },
          select: { userId: true, categoryId: true },
        })
      : Promise.resolve(null),
  ]);

  const keep = budgets ? new Set(budgets.map((b) => `${b.userId}:${b.categoryId}`)) : null;
  const days = new Array<number>(31).fill(0);
  for (const row of rows) {
    if (keep && !keep.has(`${row.userId}:${row.categoryId ?? ''}`)) continue;
    row.days.forEach((v, i) => { days[i] += v; });
  }
  const rounded = days.map(roundPaise);
  return { month, days: rounded, total: roundPaise(rounded.reduce((a, b) => a + b, 0)) };
}

/**
 * Where committed money went over a financial year, or one month of it: loan EMIs,
 * loan prepayments, insurance premiums, transfers out, SIP instalments and (for the
 * whole year only) advance tax paid.
 *
 * A prepayment is posted as a loan-linked expense like an EMI; its LoanPrepayment row
 * names that payment (transactionId). So EMIs are the loan-linked expenses that are not a
 * prepayment's payment, less any prepayment in range recorded before that link existed
 * and never paired with its payment (its payment is still among the linked expenses).
 */
export async function getFlowBreakdown(
  userId: string,
  requesterRole: string,
  fy: string,
  month: string | undefined,
  targetUserId?: string,
) {
  const effectiveUserId = scopeUserId(userId, requesterRole, targetUserId);
  const userFilter = effectiveUserId ? { userId: effectiveUserId } : {};
  const monthRange = month ? getISTMonthRange(month) : null;
  const fyRange = getFYRange(fy);
  const date: Prisma.DateTimeFilter = monthRange
    ? { gte: monthRange.start, lt: monthRange.end }
    : { gte: fyRange.start, lte: fyRange.end };

  const expenseWhere = (extra: Prisma.TransactionWhereInput): Prisma.TransactionWhereInput => ({
    ...userFilter,
    deletedAt: null,
    type: TransactionType.EXPENSE,
    date,
    ...extra,
  });
  const sum = (where: Prisma.TransactionWhereInput) =>
    prisma.transaction.aggregate({ where, _sum: { amount: true } })
      .then((r) => Number(r._sum.amount ?? 0));

  const prepaymentSum = (extra: Prisma.LoanPrepaymentWhereInput) => prisma.loanPrepayment.aggregate({
    where: { date, ...(effectiveUserId ? { loan: { userId: effectiveUserId } } : {}), ...extra },
    _sum: { amount: true },
  }).then((r) => Number(r._sum.amount ?? 0));

  const [loanLinked, prepayments, unpairedPrepayments, premiums, transfersOut, sipInvested, advanceTax] = await Promise.all([
    sum(expenseWhere({ loanId: { not: null }, transferPairId: null, prepaymentPayment: null })),
    prepaymentSum({}),
    prepaymentSum({ transactionId: null }),
    sum(expenseWhere({ insurancePolicyId: { not: null }, transferPairId: null })),
    sum(expenseWhere({ transferPairId: { not: null } })),
    sum(expenseWhere({ sipId: { not: null }, transferPairId: null })),
    // Advance tax is recorded per financial year, not per payment, so a month has none.
    monthRange
      ? Promise.resolve(null)
      : prisma.taxProfile.aggregate({
          where: { ...userFilter, fyYear: fy },
          _sum: { taxPaidAdvance: true },
        }).then((r) => Number(r._sum.taxPaidAdvance ?? 0)),
  ]);

  return {
    fy,
    month: month ?? null,
    // An unpaired prepayment whose payment was since deleted would make this negative.
    emi: roundPaise(Math.max(loanLinked - unpairedPrepayments, 0)),
    prepayments: roundPaise(prepayments),
    premiums: roundPaise(premiums),
    advanceTax: advanceTax === null ? null : roundPaise(advanceTax),
    transfersOut: roundPaise(transfersOut),
    sipInvested: roundPaise(sipInvested),
  };
}
