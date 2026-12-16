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

/** The dates a flow figure covers: one IST month of `fy`, or the whole year. */
function flowDateFilter(fy: string, month: string | undefined): Prisma.DateTimeFilter {
  const monthRange = month ? getISTMonthRange(month) : null;
  if (monthRange) return { gte: monthRange.start, lt: monthRange.end };
  const { start, end } = getFYRange(fy);
  return { gte: start, lte: end };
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
  const date = flowDateFilter(fy, month);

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

export type LinkedPaymentKind = 'LOAN' | 'SIP' | 'INSURANCE' | 'SUBSCRIPTION';

/** One loan, SIP, policy or subscription, and what the rows linked to it paid. */
export interface LinkedPaymentItem {
  kind: LinkedPaymentKind;
  id: string;
  name: string;
  /** Loan type, a policy's insurer; null for the others. */
  detail: string | null;
  /** Linked expense rows in range. 0 for a loan listed only for a prepayment whose payment row is gone. */
  count: number;
  /** Every linked expense: what the Transactions drill-down lists and totals. */
  total: number;
  /** Loans only: prepayments among (or, unpaired, beside) those payments; null otherwise. */
  prepaid: number | null;
}

const KIND_ORDER: LinkedPaymentKind[] = ['LOAN', 'SIP', 'INSURANCE', 'SUBSCRIPTION'];

/**
 * What the rows linked to each loan, SIP, insurance policy and subscription paid over a
 * financial year (or one month of it), for Reports' "Linked payments". Scoped and dated
 * exactly like getFlowBreakdown, so the figures reconcile with its tiles:
 *   Σ SIP totals = sipInvested;  Σ policy totals = premiums;
 *   max(Σ loans (total − prepaid), 0) = emi.
 * A loan's `prepaid` is its prepayments in range: those paired with their payment row (a
 * row already in `total`) and any never paired (recorded before payments were tied to
 * prepayments, or whose payment was deleted), so a loan with only such a prepayment is
 * listed with no payments of its own. Names are read by id with no owner filter: a
 * co-owned loan belongs to someone else, and the ids come only from rows in scope.
 */
export async function getLinkedPayments(
  userId: string,
  requesterRole: string,
  fy: string,
  month: string | undefined,
  targetUserId?: string,
): Promise<{ fy: string; month: string | null; items: LinkedPaymentItem[] }> {
  const effectiveUserId = scopeUserId(userId, requesterRole, targetUserId);
  const date = flowDateFilter(fy, month);
  const where: Prisma.TransactionWhereInput = {
    ...(effectiveUserId ? { userId: effectiveUserId } : {}),
    deletedAt: null,
    type: TransactionType.EXPENSE,
    date,
    transferPairId: null,
  };
  const totals = { _sum: { amount: true }, _count: { _all: true } } as const;

  const [loans, paired, unpaired, sips, policies, subscriptions] = await Promise.all([
    prisma.transaction.groupBy({ by: ['loanId'], where: { ...where, loanId: { not: null } }, ...totals }),
    prisma.transaction.groupBy({
      by: ['loanId'],
      where: { ...where, loanId: { not: null }, prepaymentPayment: { isNot: null } },
      _sum: { amount: true },
    }),
    prisma.loanPrepayment.groupBy({
      by: ['loanId'],
      where: { date, transactionId: null, ...(effectiveUserId ? { loan: { userId: effectiveUserId } } : {}) },
      _sum: { amount: true },
    }),
    prisma.transaction.groupBy({ by: ['sipId'], where: { ...where, sipId: { not: null } }, ...totals }),
    prisma.transaction.groupBy({ by: ['insurancePolicyId'], where: { ...where, insurancePolicyId: { not: null } }, ...totals }),
    prisma.transaction.groupBy({ by: ['subscriptionId'], where: { ...where, subscriptionId: { not: null } }, ...totals }),
  ]);

  const amount = (sum: { amount: Prisma.Decimal | null } | undefined) => Number(sum?.amount ?? 0);
  const prepaidBy = new Map<string, number>();
  for (const row of [...paired, ...unpaired]) {
    const id = row.loanId as string;
    prepaidBy.set(id, (prepaidBy.get(id) ?? 0) + amount(row._sum));
  }
  const loanRows = new Map(loans.map((row) => [row.loanId as string, row]));
  const loanIds = [...new Set([...loanRows.keys(), ...prepaidBy.keys()])];
  const ids = (rows: Array<Record<string, unknown>>, key: string) => rows.map((row) => row[key] as string);

  const [loanNames, sipNames, policyNames, subscriptionNames] = await Promise.all([
    prisma.loan.findMany({ where: { id: { in: loanIds } }, select: { id: true, lenderName: true, loanType: true } }),
    prisma.sIP.findMany({ where: { id: { in: ids(sips, 'sipId') } }, select: { id: true, fundName: true } }),
    prisma.insurancePolicy.findMany({
      where: { id: { in: ids(policies, 'insurancePolicyId') } },
      select: { id: true, policyName: true, providerName: true },
    }),
    prisma.subscription.findMany({ where: { id: { in: ids(subscriptions, 'subscriptionId') } }, select: { id: true, name: true } }),
  ]);
  const loanById = new Map(loanNames.map((l) => [l.id, l]));
  const sipById = new Map(sipNames.map((x) => [x.id, x.fundName]));
  const policyById = new Map(policyNames.map((p) => [p.id, p]));
  const subscriptionById = new Map(subscriptionNames.map((x) => [x.id, x.name]));

  const grouped = (
    kind: LinkedPaymentKind,
    rows: Array<{ _sum: { amount: Prisma.Decimal | null }; _count: { _all: number } } & Record<string, unknown>>,
    key: string,
    describe: (id: string) => { name: string; detail: string | null },
  ): LinkedPaymentItem[] => rows.map((row) => {
    const id = row[key] as string;
    return { kind, id, ...describe(id), count: row._count._all, total: roundPaise(amount(row._sum)), prepaid: null };
  });

  // The parent of a link is deleted with SetNull, so a name is missing only in a race.
  const items: LinkedPaymentItem[] = [
    ...loanIds.map((id) => {
      const row = loanRows.get(id);
      const loan = loanById.get(id);
      return {
        kind: 'LOAN' as const,
        id,
        name: loan?.lenderName ?? 'Deleted loan',
        detail: loan?.loanType ?? null,
        count: row?._count._all ?? 0,
        total: roundPaise(amount(row?._sum)),
        prepaid: roundPaise(prepaidBy.get(id) ?? 0),
      };
    }),
    ...grouped('SIP', sips, 'sipId', (id) => ({ name: sipById.get(id) ?? 'Deleted SIP', detail: null })),
    ...grouped('INSURANCE', policies, 'insurancePolicyId', (id) => {
      const policy = policyById.get(id);
      return { name: policy?.policyName ?? 'Deleted policy', detail: policy?.providerName ?? null };
    }),
    ...grouped('SUBSCRIPTION', subscriptions, 'subscriptionId', (id) => ({
      name: subscriptionById.get(id) ?? 'Deleted subscription', detail: null,
    })),
  ];
  items.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.total - a.total);
  return { fy, month: month ?? null, items };
}
