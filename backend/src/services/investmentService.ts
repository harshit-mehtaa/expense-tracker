import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { normalizeOwnerShares, assertPrimaryOwnerRetained } from '../utils/ownerShares';
import { getFYRange, shiftMonthKey } from '../utils/financialYear';
import { istDateKey, roundPaise } from '../utils/refundReporting';
import { ownerListWhere, ownerScopedWhere } from '../utils/resolveTargetUserId';
import { findActiveLoanSecuring, type RecordSaleInput } from './assetService';
import type { Prisma, InvestmentType, FDStatus, RDStatus, SIPStatus } from '@prisma/client';
import { NOMINATION_FOR_AUDIT } from './nominationAudit';
import { holdingPosition, sumDebits, unitlessSipDebits, type HoldingInput, type HoldingPosition } from '../utils/investmentValue';
import { hideDemoUsers } from '../config/tenant';
import { lockSharedHolding, unlinkPaymentsOfFormerHolders } from '../utils/holderLinks';

type Flow = { amount: number; date: Date };

/**
 * The money that went into and came out of one holding, for XIRR: the holding as first
 * recorded (on its purchase date), each SIP purchase out and each sale or dividend back,
 * and SIP debits never given units. Its current value is added by the caller.
 */
function holdingCashflows(
  inv: HoldingInput & { purchaseDate: Date; sipTransactions: NonNullable<HoldingInput['sipTransactions']> },
  rateMap: Record<string, number>,
  debits: Flow[],
): Flow[] {
  const fx = inv.currency === 'INR' ? 1 : (rateMap[inv.currency] ?? 1);
  const buyFx = inv.purchaseExchangeRate ? Number(inv.purchaseExchangeRate) : fx;
  const base = Number(inv.unitsOrQuantity) * Number(inv.purchasePricePerUnit) * buyFx;
  const flows: Flow[] = base > 0 ? [{ amount: -base, date: inv.purchaseDate }] : [];
  for (const t of inv.sipTransactions) {
    flows.push({ amount: t.type === 'BUY' ? -Number(t.amount) : Number(t.amount), date: t.date });
  }
  for (const d of debits) flows.push({ amount: -d.amount, date: d.date });
  return flows;
}

const byDate = (a: Flow, b: Flow) => a.date.getTime() - b.date.getTime();

// ─── XIRR (Newton-Raphson) ────────────────────────────────────────────────────

function xirr(cashflows: { amount: number; date: Date }[]): number | null {
  if (cashflows.length < 2) return null;
  const hasPositive = cashflows.some((c) => c.amount > 0);
  const hasNegative = cashflows.some((c) => c.amount < 0);
  if (!hasPositive || !hasNegative) return null;

  const baseDate = cashflows[0].date;
  const years = cashflows.map((c) => (c.date.getTime() - baseDate.getTime()) / (365.25 * 24 * 3600 * 1000));

  function npv(rate: number): number {
    return cashflows.reduce((sum, c, i) => sum + c.amount / Math.pow(1 + rate, years[i]), 0);
  }
  function dnpv(rate: number): number {
    return cashflows.reduce((sum, c, i) => sum - (years[i] * c.amount) / Math.pow(1 + rate, years[i] + 1), 0);
  }

  let rate = 0.1;
  for (let iter = 0; iter < 100; iter++) {
    /* c8 ignore next -- defensive: rate never goes below -1 for normal investment cashflows @preserve */
    if (rate <= -1) return null; // Avoid Math.pow domain error
    const f = npv(rate);
    const df = dnpv(rate);
    /* c8 ignore next -- defensive: f and df are always finite for normal investment cashflows @preserve */
    if (!isFinite(f) || !isFinite(df) || Math.abs(df) < 1e-12) return null;
    const delta = f / df;
    rate -= delta;
    if (Math.abs(delta) < 1e-7) return rate;
    /* c8 ignore next -- for-loop exhaustion branch (100 iters without convergence) is unreachable for normal cashflows @preserve */
  }
  /* c8 ignore next 2 -- Newton-Raphson non-convergence in 100 iterations is unreachable for normal cashflows @preserve */
  return null;
}

// ─── FD helpers ──────────────────────────────────────────────────────────────

export function calcFDMaturity(
  principal: number,
  annualRatePercent: number,
  tenureMonths: number,
  payoutType: string,
): number {
  const r = annualRatePercent / 100;
  if (payoutType === 'CUMULATIVE') {
    // Quarterly compounding
    return principal * Math.pow(1 + r / 4, (tenureMonths / 12) * 4);
  }
  // Simple interest for monthly/quarterly payout
  return principal + principal * r * (tenureMonths / 12);
}

/**
 * The standard Indian RD formula, compounded quarterly: the instalment paid k months before
 * maturity grows to R × (1 + r/400)^(k/3), and the maturity is the sum over k = 1..n.
 * frontend/src/lib/depositMaths.ts `rdMaturity` computes the same sum for the calculator.
 */
export function calcRDMaturity(monthly: number, annualRatePercent: number, tenureMonths: number): number {
  const quarterly = 1 + annualRatePercent / 400;
  let total = 0;
  for (let k = 1; k <= tenureMonths; k += 1) total += monthly * Math.pow(quarterly, k / 3);
  return total;
}

// ─── Portfolio Summary ────────────────────────────────────────────────────────

/** Whose holdings a portfolio figure covers: one member, or (admin, none named) the
 *  active family. */
function portfolioWhere(userId: string | undefined, requesterId: string, requesterRole: string): Prisma.InvestmentWhereInput {
  return requesterRole === 'ADMIN' && !userId
    ? { user: { isActive: true, deletedAt: null } }
    : { userId: userId ?? requesterId };
}

export async function getPortfolioSummary(userId: string | undefined, requesterId = userId ?? '', requesterRole = 'MEMBER') {
  const where = portfolioWhere(userId, requesterId, requesterRole);

  const investments = await prisma.investment.findMany({
    where,
    include: { sipTransactions: true },
  });

  const exchangeRates = await prisma.exchangeRate.findMany({ where: { toCurrency: 'INR' } });
  const rateMap: Record<string, number> = {};
  exchangeRates.forEach((r) => { rateMap[r.fromCurrency] = Number(r.rate); });

  const debits = await unitlessSipDebits(investments.map((i) => i.id));

  let totalInvested = 0;
  let totalCurrentValue = 0;
  // What the gain is measured on: only holdings with a known price. A fund with no price
  // yet would otherwise count its whole cost as a loss.
  let pricedInvested = 0;
  let unpricedInvested = 0;
  let unpricedCount = 0;
  const byType: Record<string, { invested: number; current: number }> = {};
  const allCashflows: Flow[] = [];

  for (const inv of investments) {
    const flows = debits.get(inv.id) ?? [];
    const pos = holdingPosition(inv, rateMap, sumDebits(flows));
    totalInvested += pos.invested;
    if (!byType[inv.type]) byType[inv.type] = { invested: 0, current: 0 };
    byType[inv.type].invested += pos.invested;
    if (pos.current === null) {
      unpricedInvested += pos.invested;
      unpricedCount += 1;
      continue;
    }
    totalCurrentValue += pos.current;
    pricedInvested += pos.invested;
    byType[inv.type].current += pos.current;
    allCashflows.push(...holdingCashflows(inv, rateMap, flows));
  }

  const absoluteGain = totalCurrentValue - pricedInvested;
  const absoluteReturnPct = pricedInvested > 0 ? (absoluteGain / pricedInvested) * 100 : 0;
  if (totalCurrentValue > 0) allCashflows.push({ amount: totalCurrentValue, date: new Date() });
  const portfolioXirr = xirr(allCashflows.sort(byDate));

  return {
    totalInvested,
    totalCurrentValue,
    absoluteGain,
    absoluteReturnPct,
    xirr: portfolioXirr,
    byType,
    /** Holdings with money in but no price yet, left out of the value and the gain. */
    unpricedCount,
    unpricedInvested,
  };
}

// ─── Invested vs current, month by month ─────────────────────────────────────

export interface InvestedTrendPoint {
  /** IST month, YYYY-MM. */
  month: string;
  /** Rupees in at the month's end: the same cost basis as the portfolio's "Invested". */
  invested: number;
  /** What it was worth: the month's net-worth snapshots (carried forward from an earlier
   *  month when a member has none), or today's value for this month; null before any. */
  current: number | null;
  /** False when a member's value was carried forward or missing. */
  complete: boolean;
}

/**
 * The last `months` months of invested capital against value, for the Investments chart.
 * Invested replays each holding's position as of the month's end (holdingPosition over
 * the rows and SIP debits dated by then), so the last point equals the portfolio summary's
 * totalInvested. Past values come from snapshots, which hold what was worth then; the
 * last point is today's live value, so it equals the summary's totalCurrentValue.
 */
export async function getInvestedTrend(
  userId: string | undefined,
  requesterId: string,
  requesterRole: string,
  months: number,
  now: Date = new Date(),
): Promise<InvestedTrendPoint[]> {
  const where = portfolioWhere(userId, requesterId, requesterRole);
  const scopedUserId = requesterRole === 'ADMIN' ? userId : (userId ?? requesterId);
  const [investments, exchangeRates, members] = await Promise.all([
    prisma.investment.findMany({ where, include: { sipTransactions: true } }),
    prisma.exchangeRate.findMany({ where: { toCurrency: 'INR' } }),
    scopedUserId
      ? Promise.resolve([scopedUserId])
      : prisma.user.findMany({ where: { isActive: true, deletedAt: null }, select: { id: true } }).then((u) => u.map((x) => x.id)),
  ]);
  const rateMap: Record<string, number> = {};
  exchangeRates.forEach((r) => { rateMap[r.fromCurrency] = Number(r.rate); });
  const debits = await unitlessSipDebits(investments.map((i) => i.id));

  const thisMonth = istDateKey(now).slice(0, 7);
  const firstMonth = shiftMonthKey(thisMonth, -(months - 1));
  const snapshots = await prisma.netWorthSnapshot.findMany({
    where: { userId: { in: members }, investments: { not: null } },
    orderBy: { snapshotDate: 'asc' },
    select: { userId: true, snapshotDate: true, investments: true },
  });
  const history = new Map<string, Array<{ month: string; value: number }>>(members.map((id) => [id, []]));
  for (const s of snapshots) {
    history.get(s.userId)?.push({ month: istDateKey(s.snapshotDate).slice(0, 7), value: Number(s.investments) });
  }

  const investedBy = (cutoff: Date) => {
    let total = 0;
    for (const inv of investments) {
      const held = inv.purchaseDate < cutoff;
      const pos = holdingPosition(
        {
          ...inv,
          unitsOrQuantity: held ? inv.unitsOrQuantity : 0,
          sipTransactions: inv.sipTransactions.filter((t) => t.date < cutoff),
        },
        rateMap,
        sumDebits((debits.get(inv.id) ?? []).filter((d) => d.date < cutoff)),
      );
      total += pos.invested;
    }
    return roundPaise(total);
  };

  const points: InvestedTrendPoint[] = [];
  for (let i = 0; i < months; i++) {
    const month = shiftMonthKey(firstMonth, i);
    if (month === thisMonth) {
      // Today's figures exactly as the portfolio summary works them out.
      let invested = 0;
      let current = 0;
      for (const inv of investments) {
        const pos = holdingPosition(inv, rateMap, sumDebits(debits.get(inv.id) ?? []));
        invested += pos.invested;
        current += pos.current ?? 0;
      }
      points.push({ month, invested: roundPaise(invested), current: roundPaise(current), complete: true });
      continue;
    }
    let total = 0;
    let found = 0;
    let complete = true;
    for (const id of members) {
      let last: { month: string; value: number } | undefined;
      for (const r of history.get(id)!) {
        if (r.month <= month) last = r;
        else break;
      }
      if (!last) { complete = false; continue; }
      total += last.value;
      found += 1;
      if (last.month !== month) complete = false;
    }
    const cutoff = new Date(`${shiftMonthKey(month, 1)}-01T00:00:00+05:30`);
    points.push({ month, invested: investedBy(cutoff), current: found ? roundPaise(total) : null, complete: found ? complete : false });
  }
  return points;
}

// ─── 80C Summary ─────────────────────────────────────────────────────────────

export async function get80CSummary(userId: string | undefined, fy: string, requesterId?: string, requesterRole = 'MEMBER') {
  const { start, end } = getFYRange(fy);
  const requester = requesterId ?? userId;
  const userScope = (
    requesterRole === 'ADMIN' && !userId
      ? { user: { isActive: true, deletedAt: null } }
      : { userId: userId ?? requester! }
  );

  const [investments, fds, insurance] = await Promise.all([
    prisma.investment.findMany({
      where: { ...userScope, isTaxSaving: true, purchaseDate: { gte: start, lt: end } },
    }),
    prisma.fixedDeposit.findMany({
      where: { ...userScope, isTaxSaver: true, startDate: { gte: start, lt: end } },
    }),
    prisma.insurancePolicy.findMany({
      where: { ...userScope, is80cEligible: true },
    }),
  ]);

  const invTotal = investments.reduce((s, i) => s + Number(i.unitsOrQuantity) * Number(i.purchasePricePerUnit), 0);
  const fdTotal = fds.reduce((s, f) => s + Number(f.principalAmount), 0);
  const insuranceTotal = insurance.reduce((s, p) => {
    const annualPremium =
      p.premiumFrequency === 'MONTHLY' ? Number(p.premiumAmount) * 12
      : p.premiumFrequency === 'QUARTERLY' ? Number(p.premiumAmount) * 4
      : p.premiumFrequency === 'HALF_YEARLY' ? Number(p.premiumAmount) * 2
      : Number(p.premiumAmount);
    return s + annualPremium;
  }, 0);

  const total = invTotal + fdTotal + insuranceTotal;
  const limit = 150000;

  return {
    total: Math.min(total, limit),
    limit,
    breakdown: {
      investments: invTotal,
      fixedDeposits: fdTotal,
      insurance: insuranceTotal,
    },
    utilized: Math.min((total / limit) * 100, 100),
  };
}

// ─── CRUD: Investments ────────────────────────────────────────────────────────

export async function getInvestments(
  userId: string | undefined,
  type?: InvestmentType,
  page = 1,
  pageSize = 25,
  requesterRole = 'MEMBER',
) {
  const where = {
    ...ownerListWhere(userId, requesterRole),
    ...(type ? { type } : {}),
  } as Prisma.InvestmentWhereInput;
  const skip = (page - 1) * pageSize;

  const [exchangeRates, total, investments] = await Promise.all([
    prisma.exchangeRate.findMany({ where: { toCurrency: 'INR' } }),
    prisma.investment.count({ where }),
    prisma.investment.findMany({
      where,
      include: { sipTransactions: { orderBy: { date: 'asc' } }, user: { select: { name: true } } },
      orderBy: { purchaseDate: 'desc' },
      skip,
      take: pageSize,
    }),
  ]);

  const rateMap: Record<string, number> = {};
  exchangeRates.forEach((r) => { rateMap[r.fromCurrency] = Number(r.rate); });

  const debits = await unitlessSipDebits(investments.map((i) => i.id));

  const items = investments.map(({ user, ...inv }) => {
    const flows = debits.get(inv.id) ?? [];
    const pos: HoldingPosition = holdingPosition(inv, rateMap, sumDebits(flows));
    const priced = pos.current !== null;
    const current = pos.current ?? 0;
    const gain = priced ? current - pos.invested : 0;
    const gainPct = priced && pos.invested > 0 ? (gain / pos.invested) * 100 : 0;
    const invXirr = priced
      ? xirr([...holdingCashflows(inv, rateMap, flows), { amount: current, date: new Date() }].sort(byDate))
      : null;

    return {
      ...inv,
      userName: user?.name ?? '',
      investedINR: pos.invested,
      currentValueINR: current,
      gainINR: gain,
      gainPct,
      xirr: invXirr,
      /** False while no price is known: show "Add a price to see value", not ₹0. */
      priced,
      /** Units held, SIP rows included, and the price the value uses. */
      unitsHeld: pos.units,
      priceUsed: pos.price,
    };
  });

  return {
    items,
    pagination: { total, limit: pageSize, hasMore: page * pageSize < total },
  };
}

export async function createInvestment(userId: string, data: Prisma.InvestmentCreateWithoutUserInput) {
  return prisma.investment.create({ data: { ...data, userId } });
}

export async function updateInvestment(requesterId: string, id: string, data: Prisma.InvestmentUpdateInput, requesterRole = 'MEMBER') {
  const inv = await prisma.investment.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!inv) throw AppError.notFound('Investment');
  return prisma.investment.update({ where: { id }, data });
}

export async function deleteInvestment(requesterId: string, id: string, requesterRole = 'MEMBER') {
  const inv = await prisma.investment.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!inv) throw AppError.notFound('Investment');
  return prisma.investment.delete({ where: { id } });
}

export async function getInvestmentForAudit(requesterId: string, id: string, requesterRole = 'MEMBER') {
  return prisma.investment.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole), include: NOMINATION_FOR_AUDIT });
}

// ─── CRUD: FDs ────────────────────────────────────────────────────────────────

export async function getFDs(userId: string | undefined, requesterId: string, requesterRole: string, status?: FDStatus) {
  // MEMBER: always own FDs only (ignore any passed userId)
  if (requesterRole !== 'ADMIN') {
    return prisma.fixedDeposit.findMany({
      where: { userId: requesterId, ...(status ? { status } : {}) },
      orderBy: { maturityDate: 'asc' },
    });
  }

  // ADMIN viewing a specific member
  if (userId) {
    return prisma.fixedDeposit.findMany({
      where: { userId, ...(status ? { status } : {}) },
      orderBy: { maturityDate: 'asc' },
    });
  }

  // ADMIN family-wide: all FDs for active users, include owner name
  const fds = await prisma.fixedDeposit.findMany({
    where: { ...(status ? { status } : {}), user: { isActive: true, deletedAt: null } },
    include: { user: { select: { name: true } } },
    orderBy: [{ user: { name: 'asc' } }, { maturityDate: 'asc' }],
  });

  return fds.map(({ user, ...rest }) => ({ ...rest, userName: user?.name ?? '' }));
}

export async function getFDsMaturing(userId: string, days: number) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + days);
  return prisma.fixedDeposit.findMany({
    where: { userId, status: 'ACTIVE', maturityDate: { lte: cutoff } },
    orderBy: { maturityDate: 'asc' },
  });
}

export async function createFD(userId: string, data: Omit<Prisma.FixedDepositCreateInput, 'user'>) {
  const maturityAmount = calcFDMaturity(
    Number(data.principalAmount),
    Number(data.interestRate),
    data.tenureMonths as number,
    (data.interestPayoutType as string) ?? 'CUMULATIVE',
  );
  return prisma.fixedDeposit.create({
    data: { ...data, userId, maturityAmount } as Prisma.FixedDepositUncheckedCreateInput,
  });
}

export async function updateFD(requesterId: string, id: string, data: Prisma.FixedDepositUpdateInput, requesterRole = 'MEMBER') {
  const fd = await prisma.fixedDeposit.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!fd) throw AppError.notFound('Fixed deposit');
  const updateData: Prisma.FixedDepositUpdateInput = { ...data };
  const shouldRecalculate = (
    data.principalAmount !== undefined
    || data.interestRate !== undefined
    || data.tenureMonths !== undefined
    || data.interestPayoutType !== undefined
  );

  if (shouldRecalculate) {
    updateData.maturityAmount = calcFDMaturity(
      Number(data.principalAmount ?? fd.principalAmount),
      Number(data.interestRate ?? fd.interestRate),
      Number(data.tenureMonths ?? fd.tenureMonths),
      String(data.interestPayoutType ?? fd.interestPayoutType),
    );
  }

  return prisma.fixedDeposit.update({ where: { id }, data: updateData });
}

export async function deleteFD(requesterId: string, id: string, requesterRole = 'MEMBER') {
  const fd = await prisma.fixedDeposit.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!fd) throw AppError.notFound('Fixed deposit');
  return prisma.fixedDeposit.delete({ where: { id } });
}

export async function getFDForAudit(requesterId: string, id: string, requesterRole = 'MEMBER') {
  return prisma.fixedDeposit.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole), include: NOMINATION_FOR_AUDIT });
}

// ─── CRUD: RDs ────────────────────────────────────────────────────────────────

export async function getRDs(userId: string | undefined, requesterId: string, requesterRole: string, status?: RDStatus) {
  // MEMBER: always own RDs only (ignore any passed userId)
  if (requesterRole !== 'ADMIN') {
    return prisma.recurringDeposit.findMany({
      where: { userId: requesterId, ...(status ? { status } : {}) },
      orderBy: { maturityDate: 'asc' },
    });
  }

  // ADMIN viewing a specific member
  if (userId) {
    return prisma.recurringDeposit.findMany({
      where: { userId, ...(status ? { status } : {}) },
      orderBy: { maturityDate: 'asc' },
    });
  }

  // ADMIN family-wide: all RDs for active users, include owner name
  const rds = await prisma.recurringDeposit.findMany({
    where: { ...(status ? { status } : {}), user: { isActive: true, deletedAt: null } },
    include: { user: { select: { name: true } } },
    orderBy: [{ user: { name: 'asc' } }, { maturityDate: 'asc' }],
  });

  return rds.map(({ user, ...rest }) => ({ ...rest, userName: user?.name ?? '' }));
}

export async function createRD(userId: string, data: Omit<Prisma.RecurringDepositCreateInput, 'user'>) {
  const maturityAmount = calcRDMaturity(
    Number(data.monthlyInstallment),
    Number(data.interestRate),
    data.tenureMonths as number,
  );
  return prisma.recurringDeposit.create({
    data: { ...data, userId, maturityAmount } as Prisma.RecurringDepositUncheckedCreateInput,
  });
}

export async function updateRD(requesterId: string, id: string, data: Prisma.RecurringDepositUpdateInput, requesterRole = 'MEMBER') {
  const rd = await prisma.recurringDeposit.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!rd) throw AppError.notFound('Recurring deposit');
  const updateData: Prisma.RecurringDepositUpdateInput = { ...data };
  const shouldRecalculate = (
    data.monthlyInstallment !== undefined
    || data.interestRate !== undefined
    || data.tenureMonths !== undefined
  );

  if (shouldRecalculate) {
    updateData.maturityAmount = calcRDMaturity(
      Number(data.monthlyInstallment ?? rd.monthlyInstallment),
      Number(data.interestRate ?? rd.interestRate),
      Number(data.tenureMonths ?? rd.tenureMonths),
    );
  }

  return prisma.recurringDeposit.update({ where: { id }, data: updateData });
}

export async function deleteRD(requesterId: string, id: string, requesterRole = 'MEMBER') {
  const rd = await prisma.recurringDeposit.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!rd) throw AppError.notFound('Recurring deposit');
  return prisma.recurringDeposit.delete({ where: { id } });
}

export async function getRDForAudit(requesterId: string, id: string, requesterRole = 'MEMBER') {
  return prisma.recurringDeposit.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole), include: NOMINATION_FOR_AUDIT });
}

// ─── CRUD: SIPs ───────────────────────────────────────────────────────────────

export async function getSIPs(userId: string | undefined, status?: SIPStatus, requesterRole = 'MEMBER') {
  const sips = await prisma.sIP.findMany({
    where: {
      ...ownerListWhere(userId, requesterRole),
      ...(status ? { status } : {}),
    },
    include: { investment: true, bankAccount: true, user: { select: { name: true } } },
    orderBy: { startDate: 'desc' },
  });

  return sips.map(({ user, ...rest }) => ({ ...rest, userName: user?.name ?? '' }));
}

export async function getSIPsUpcoming(userId: string, days: number) {
  const today = new Date();
  const todayDay = today.getDate();
  const cutoffDay = todayDay + days;

  const sips = await prisma.sIP.findMany({
    where: { userId, status: 'ACTIVE' },
    include: { investment: true },
  });

  return sips
    .filter((s) => {
      const d = s.sipDate;
      if (cutoffDay <= 28) return d >= todayDay && d <= cutoffDay;
      return d >= todayDay || d <= cutoffDay - 28;
    })
    .map((s) => {
      const nextDate = new Date(today.getFullYear(), today.getMonth(), s.sipDate);
      if (nextDate < today) nextDate.setMonth(nextDate.getMonth() + 1);
      return { ...s, nextDate };
    });
}

type CreateSIPInput = Omit<Prisma.SIPUncheckedCreateInput, 'id' | 'userId' | 'investmentId'> & {
  investmentId?: string;
  /** What the holding is, when one is created for the SIP: a mutual fund unless said. */
  investmentType?: InvestmentType;
};

export async function createSIP(userId: string, data: CreateSIPInput) {
  const { investmentId, investmentType = 'MUTUAL_FUND', ...rest } = data;
  let resolvedInvestmentId = investmentId;

  if (resolvedInvestmentId) {
    const investment = await prisma.investment.findFirst({
      where: { id: resolvedInvestmentId, userId },
      select: { id: true },
    });
    if (!investment) throw AppError.notFound('Investment');
  } else {
    const investment = await prisma.investment.create({
      data: {
        userId,
        type: investmentType,
        name: rest.fundName,
        currency: 'INR',
        unitsOrQuantity: 0,
        purchasePricePerUnit: 0,
        currentPricePerUnit: 0,
        purchaseDate: rest.startDate instanceof Date ? rest.startDate : new Date(),
        folioNumber: rest.folioNumber,
        isTaxSaving: investmentType === 'ELSS',
        notes: 'Auto-created from SIP setup',
      },
    });
    resolvedInvestmentId = investment.id;
  }

  return prisma.sIP.create({
    data: { ...rest, userId, investmentId: resolvedInvestmentId } as Prisma.SIPUncheckedCreateInput,
    include: { investment: true, bankAccount: true },
  });
}

export async function updateSIP(requesterId: string, id: string, data: Prisma.SIPUncheckedUpdateInput, requesterRole = 'MEMBER') {
  const sip = await prisma.sIP.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!sip) throw AppError.notFound('SIP');

  if (data.investmentId !== undefined) {
    const investmentId = String(data.investmentId);
    const investment = await prisma.investment.findFirst({
      where: { id: investmentId, userId: sip.userId },
      select: { id: true },
    });
    if (!investment) throw AppError.notFound('Investment');
  }

  return prisma.sIP.update({ where: { id }, data, include: { investment: true, bankAccount: true } });
}

export async function deleteSIP(requesterId: string, id: string, requesterRole = 'MEMBER') {
  const sip = await prisma.sIP.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!sip) throw AppError.notFound('SIP');
  return prisma.sIP.delete({ where: { id } });
}

export async function getSIPForAudit(requesterId: string, id: string, requesterRole = 'MEMBER') {
  return prisma.sIP.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
}

export async function addSIPTransaction(
  requesterId: string,
  sipId: string,
  data: { date: Date; units: number; nav: number; amount: number; type?: 'BUY' | 'SELL' | 'DIVIDEND' },
  requesterRole = 'MEMBER',
) {
  const sip = await prisma.sIP.findFirst({ where: ownerScopedWhere(sipId, requesterId, requesterRole) });
  if (!sip) throw AppError.notFound('SIP');
  return prisma.sIPTransaction.create({
    data: { investmentId: sip.investmentId, date: data.date, units: data.units, nav: data.nav, amount: data.amount, type: data.type ?? 'BUY' },
  });
}

// ─── CRUD: Gold ───────────────────────────────────────────────────────────────

export async function getGoldHoldings(userId: string | undefined, requesterId: string, requesterRole: string) {
  let rawHoldings: any[];

  if (requesterRole !== 'ADMIN') {
    rawHoldings = await prisma.goldHolding.findMany({ where: { userId: requesterId }, orderBy: { purchaseDate: 'desc' } });
  } else if (userId) {
    rawHoldings = await prisma.goldHolding.findMany({ where: { userId }, orderBy: { purchaseDate: 'desc' } });
  } else {
    const rows = await prisma.goldHolding.findMany({
      where: { user: { isActive: true, deletedAt: null } },
      include: { user: { select: { name: true } } },
      orderBy: [{ user: { name: 'asc' } }, { purchaseDate: 'desc' }],
    });
    rawHoldings = rows.map(({ user, ...rest }) => ({ ...rest, userName: user?.name ?? '' }));
  }

  const holdings = rawHoldings;
  const totalGrams = holdings.reduce((s: number, h: any) => s + Number(h.quantityGrams), 0);
  const totalPurchaseValue = holdings.reduce((s: number, h: any) => s + Number(h.quantityGrams) * Number(h.purchasePricePerGram), 0);
  const totalCurrentValue = holdings.reduce((s: number, h: any) => s + Number(h.quantityGrams) * Number(h.currentPricePerGram), 0);
  const gain = totalCurrentValue - totalPurchaseValue;
  const gainPct = totalPurchaseValue > 0 ? (gain / totalPurchaseValue) * 100 : 0;
  return { holdings, summary: { totalGrams, totalPurchaseValue, totalCurrentValue, gain, gainPct } };
}

export async function createGoldHolding(userId: string, data: Omit<Prisma.GoldHoldingCreateInput, 'user'>) {
  return prisma.goldHolding.create({ data: { ...data, userId } });
}

export async function updateGoldHolding(requesterId: string, id: string, data: Prisma.GoldHoldingUpdateInput, requesterRole = 'MEMBER') {
  const g = await prisma.goldHolding.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!g) throw AppError.notFound('Gold holding');
  return prisma.goldHolding.update({ where: { id }, data });
}

export async function deleteGoldHolding(requesterId: string, id: string, requesterRole = 'MEMBER') {
  const g = await prisma.goldHolding.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!g) throw AppError.notFound('Gold holding');
  return prisma.goldHolding.delete({ where: { id } });
}

/**
 * Sets soldAt/salePrice; never deletes. Preserves purchasePricePerGram/purchaseDate so
 * the sale is a fact added to the record, not the record's replacement. Gold DOES secure
 * loans (SECURED_TYPES includes GOLD, routes/loans.ts) via Asset.goldHoldingId ->
 * Loan.assetId — the same guard RealEstate uses, resolved through that link.
 */
export async function recordGoldHoldingSale(
  requesterId: string,
  id: string,
  input: RecordSaleInput,
  requesterRole = 'MEMBER',
) {
  const g = await prisma.goldHolding.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole) });
  if (!g) throw AppError.notFound('Gold holding');

  const linkedAsset = await prisma.asset.findFirst({ where: { goldHoldingId: id }, select: { id: true } });
  if (linkedAsset) {
    const openLoan = await findActiveLoanSecuring(linkedAsset.id);
    if (openLoan) {
      throw AppError.conflict(
        `This still secures an active loan (${openLoan.lenderName}). Close or pay off the loan before recording a sale.`,
      );
    }
  }

  const soldAt = new Date(input.date);
  return prisma.goldHolding.update({
    where: { id },
    data: {
      soldAt,
      salePrice: input.salePrice,
      // Mirrors recordRealEstateSale — same reason: the Loans.tsx collateral picker
      // filters on the ASSET's own soldAt, not a join through goldHolding, so a linked
      // asset must be marked sold too or it keeps looking available for a new loan.
      ...(linkedAsset ? { asset: { update: { soldAt, salePrice: input.salePrice } } } : {}),
    },
  });
}

/**
 * Gold kinds whose value is grams x the market price per gram. GOLD_ETF is left out on
 * purpose: an ETF unit trades at its own exchange NAV, which is neither one gram nor
 * the spot rate, so stamping a per-gram price on it would misvalue it.
 */
export const PER_GRAM_GOLD_TYPES = ['PHYSICAL', 'SGB', 'DIGITAL'] as const;

function perGramGoldWhere(userId: string) {
  return { userId, soldAt: null, type: { in: [...PER_GRAM_GOLD_TYPES] } };
}

/** The rows setGoldPricePerGram is about to change, for the audit log's oldValue. */
export async function getGoldPriceTargetsForAudit(userId: string) {
  return prisma.goldHolding.findMany({
    where: perGramGoldWhere(userId),
    select: { id: true, type: true, currentPricePerGram: true },
  });
}

/**
 * One price for every gold holding the owner still has that is valued per gram — the
 * "price used for valuation" on the Gold page. Sold holdings keep the price they had,
 * since their value is the recorded sale, not today's rate.
 */
export async function setGoldPricePerGram(userId: string, pricePerGram: number) {
  const { count } = await prisma.goldHolding.updateMany({
    where: perGramGoldWhere(userId),
    data: { currentPricePerGram: pricePerGram },
  });
  return { pricePerGram, updatedCount: count, types: [...PER_GRAM_GOLD_TYPES] };
}

export async function getGoldHoldingForAudit(requesterId: string, id: string, requesterRole = 'MEMBER') {
  return prisma.goldHolding.findFirst({ where: ownerScopedWhere(id, requesterId, requesterRole), include: NOMINATION_FOR_AUDIT });
}

// ─── CRUD: Real Estate ────────────────────────────────────────────────────────

type RealEstateOwnerInput = {
  userId: string;
  sharePercent: number;
};

type RealEstateWriteInput = Omit<Prisma.RealEstateUncheckedCreateInput, 'id' | 'userId' | 'createdAt' | 'updatedAt'> & {
  owners?: RealEstateOwnerInput[];
};

type RealEstateUpdateInput = Prisma.RealEstateUncheckedUpdateInput & {
  owners?: RealEstateOwnerInput[];
};

const realEstateInclude = {
  // NOT `loan: true`. A property is visible to its co-owners, and the loan is not — that
  // has its own owner set. Returning the whole row handed a property co-owner the
  // lender, balance, rate, EMI and every field added to Loan since. Only what the
  // property view actually renders.
  loan: {
    select: {
      id: true, lenderName: true, loanType: true,
      outstandingBalance: true, emiAmount: true, emiDate: true,
    },
  },
  owners: {
    include: {
      user: { select: { id: true, name: true, email: true, colorTag: true } },
    },
  },
} as const;

function normalizeRealEstateOwners(defaultUserId: string, owners?: RealEstateOwnerInput[]) {
  return normalizeOwnerShares(defaultUserId, owners, 'Property owner');
}

async function assertActiveRealEstateOwners(owners: RealEstateOwnerInput[]) {
  const ownerIds = owners.map((owner) => owner.userId);
  const activeUsers = await prisma.user.findMany({
    // Never a demo address in the family's database (see hideDemoUsers).
    where: { id: { in: ownerIds }, isActive: true, deletedAt: null, ...hideDemoUsers() },
    select: { id: true },
  });
  const activeIds = new Set(activeUsers.map((user) => user.id));
  const missing = ownerIds.find((ownerId) => !activeIds.has(ownerId));
  if (missing) throw AppError.validationError('All property owners must be active family members');
}

function decorateRealEstateProperty(row: any, scopedUserId?: string) {
  const { user, ...property } = row;
  const owners = (property.owners ?? [])
    .map((owner: any) => ({
      id: owner.id,
      userId: owner.userId,
      name: owner.user?.name ?? '',
      email: owner.user?.email ?? '',
      colorTag: owner.user?.colorTag ?? null,
      sharePercent: Number(owner.sharePercent),
    }))
    .sort((a: any, b: any) => a.name.localeCompare(b.name));

  const purchasePrice = Number(property.purchasePrice);
  const currentValue = Number(property.currentValue);
  const rentalIncomeMonthly = property.rentalIncomeMonthly == null ? null : Number(property.rentalIncomeMonthly);
  const scopedOwner = scopedUserId ? owners.find((owner: any) => owner.userId === scopedUserId) : undefined;
  // No `property.userId === scopedUserId` fallback: see ownerShareMultiplier. A record
  // whose owner rows omit the primary would otherwise report the primary at 100% while
  // every co-owner also reported their share — the same property counted twice across
  // the family, in net worth and in any relief derived from it.
  const sharePercent = scopedUserId
    ? scopedOwner?.sharePercent ?? (owners.length === 0 ? 100 : 0)
    : 100;
  const shareMultiplier = sharePercent / 100;

  return {
    ...property,
    owners,
    userName: user?.name ?? property.userName ?? '',
    purchasePrice,
    currentValue,
    rentalIncomeMonthly,
    sharePercent: scopedUserId ? sharePercent : undefined,
    purchasePriceShare: purchasePrice * shareMultiplier,
    currentValueShare: currentValue * shareMultiplier,
    rentalIncomeMonthlyShare: (rentalIncomeMonthly ?? 0) * shareMultiplier,
  };
}

function userRealEstateWhere(userId: string): Prisma.RealEstateWhereInput {
  return {
    OR: [
      { userId },
      { owners: { some: { userId } } },
    ],
  };
}

function userRealEstateWriteWhere(id: string, requesterId: string, requesterRole: string): Prisma.RealEstateWhereInput {
  if (requesterRole === 'ADMIN') return { id };
  return {
    id,
    OR: [
      { userId: requesterId },
      { owners: { some: { userId: requesterId } } },
    ],
  };
}

export async function getRealEstate(userId: string | undefined, requesterId: string, requesterRole: string) {
  let properties: any[];
  let scopedUserId: string | undefined;

  if (requesterRole !== 'ADMIN') {
    scopedUserId = requesterId;
    const rows = await prisma.realEstate.findMany({
      where: userRealEstateWhere(requesterId),
      include: realEstateInclude,
      orderBy: { purchaseDate: 'desc' },
    });
    properties = rows.map((row) => decorateRealEstateProperty(row, scopedUserId));
  } else if (userId) {
    scopedUserId = userId;
    const rows = await prisma.realEstate.findMany({
      where: userRealEstateWhere(userId),
      include: realEstateInclude,
      orderBy: { purchaseDate: 'desc' },
    });
    properties = rows.map((row) => decorateRealEstateProperty(row, scopedUserId));
  } else {
    const rows = await prisma.realEstate.findMany({
      where: { user: { isActive: true, deletedAt: null } },
      include: { ...realEstateInclude, user: { select: { name: true } } },
      orderBy: [{ user: { name: 'asc' } }, { purchaseDate: 'desc' }],
    });
    properties = rows.map((row) => decorateRealEstateProperty(row));
  }

  const totalPurchase = properties.reduce((s: number, p: any) => s + (scopedUserId ? Number(p.purchasePriceShare) : Number(p.purchasePrice)), 0);
  const totalCurrent = properties.reduce((s: number, p: any) => s + (scopedUserId ? Number(p.currentValueShare) : Number(p.currentValue)), 0);
  const totalRental = properties.reduce((s: number, p: any) => s + (scopedUserId ? Number(p.rentalIncomeMonthlyShare) : Number(p.rentalIncomeMonthly ?? 0)), 0);
  return { properties, summary: { totalPurchase, totalCurrent, unrealisedGain: totalCurrent - totalPurchase, totalMonthlyRental: totalRental } };
}

/**
 * Creating a property auto-creates its collateral Asset in the same nested write — no
 * separate "add an asset, then link it to this property" step. Name/value/purchaseDate
 * are copied once, at creation; a later rename or revaluation does NOT propagate (see
 * the Asset relation's own comment) — net worth reads RealEstate directly regardless, so
 * the only cost of that drift is a stale label on the rare collateral-picker option.
 */
export async function createRealEstate(userId: string, data: RealEstateWriteInput) {
  const { owners, ...propertyData } = data as any;
  const ownerRows = normalizeRealEstateOwners(userId, owners);
  await assertActiveRealEstateOwners(ownerRows);

  const property = await prisma.realEstate.create({
    data: {
      ...propertyData,
      userId,
      owners: { create: ownerRows.map((owner) => ({ userId: owner.userId, sharePercent: owner.sharePercent })) },
      asset: {
        create: {
          userId,
          assetType: 'PROPERTY',
          name: propertyData.propertyName,
          value: propertyData.currentValue,
          purchaseDate: propertyData.purchaseDate,
        },
      },
    } as any,
    include: realEstateInclude,
  });
  return decorateRealEstateProperty(property);
}

export async function updateRealEstate(requesterId: string, id: string, data: RealEstateUpdateInput, requesterRole = 'MEMBER') {
  const r = await prisma.realEstate.findFirst({ where: userRealEstateWriteWhere(id, requesterId, requesterRole) });
  if (!r) throw AppError.notFound('Property');

  const { owners, ...propertyData } = data as any;
  let ownerRows: ReturnType<typeof normalizeRealEstateOwners> | undefined;
  if (owners !== undefined) {
    assertPrimaryOwnerRetained(owners, r.userId, requesterId, requesterRole, 'Property owner');
    ownerRows = normalizeRealEstateOwners(r.userId, owners);
    await assertActiveRealEstateOwners(ownerRows);
  }

  return prisma.$transaction(async (ptx) => {
    // Locked before the owners rewrite so a concurrent link can't slip in a payment by
    // someone being removed (see lockSharedHolding).
    if (ownerRows) await lockSharedHolding(ptx, 'RealEstate', id, 'UPDATE');
    const property = await ptx.realEstate.update({
      where: { id },
      data: {
        ...propertyData,
        ...(ownerRows ? { owners: { deleteMany: {}, create: ownerRows.map((owner) => ({ userId: owner.userId, sharePercent: owner.sharePercent })) } } : {}),
      } as any,
      include: realEstateInclude,
    });
    if (!ownerRows) return decorateRealEstateProperty(property);
    // The primary (r.userId) can't change and always holds the property.
    const holders = [r.userId, ...ownerRows.map((owner) => owner.userId)];
    // The route audits these and reports the count; they are not a property field.
    const unlinked = await unlinkPaymentsOfFormerHolders(ptx, 'RealEstate', id, holders);
    return { ...decorateRealEstateProperty(property), unlinked };
  });
}

/**
 * The linked Asset (every property has one — see createRealEstate) cascade-deletes with
 * this row at the DB level. The check below guards against a raw foreign-key violation
 * from a DIFFERENT direction: Loan.assetId -> Asset is ON DELETE RESTRICT, and that FK
 * is never relaxed by closing a loan — a closed loan still keeps its historical assetId
 * so its record can still say what secured it. So unlike recordRealEstateSale's guard
 * (which only cares about OPEN loans, because a sale never touches this FK), a delete
 * must block on ANY loan referencing the asset, open or closed — mirrors
 * assetService.deleteAsset's own `asset.loans.length > 0` check exactly, for the same
 * reason. Found live: an "active-loan-only" version of this check let a CLOSED loan's
 * asset reach prisma.realEstate.delete() and fail with a raw P2003 instead of a 409.
 */
export async function deleteRealEstate(requesterId: string, id: string, requesterRole = 'MEMBER') {
  const r = await prisma.realEstate.findFirst({
    where: userRealEstateWriteWhere(id, requesterId, requesterRole),
    include: { asset: { select: { id: true, loans: { select: { id: true } } } } },
  });
  if (!r) throw AppError.notFound('Property');

  if (r.asset && r.asset.loans.length > 0) {
    throw AppError.conflict(
      `This property secures ${r.asset.loans.length} loan(s), including closed ones whose records still reference it. `
      + 'Delete those loans first if you really want to remove this property, or record a sale instead to keep the history.',
    );
  }

  return prisma.realEstate.delete({ where: { id } });
}

/**
 * Sets soldAt/salePrice; never deletes — preserves purchasePrice/purchaseDate/location so
 * the sale is a fact added to the record, not the record's replacement.
 *
 * RealEstate.loanId is DEAD (superseded by Asset.realEstateId -> Loan.assetId; zero rows
 * populate it — see the field's own comment). The guard resolves the REAL link: find the
 * Asset this property is represented by, then check ITS loans for one that isn't closed.
 * Getting this wrong either blocks a legitimate sale or, worse, lets a mortgaged property
 * vanish from net worth while the loan silently persists against nothing.
 */
export async function recordRealEstateSale(
  requesterId: string,
  id: string,
  input: RecordSaleInput,
  requesterRole = 'MEMBER',
) {
  const r = await prisma.realEstate.findFirst({ where: userRealEstateWriteWhere(id, requesterId, requesterRole) });
  if (!r) throw AppError.notFound('Property');

  const linkedAsset = await prisma.asset.findFirst({ where: { realEstateId: id }, select: { id: true } });
  if (linkedAsset) {
    const openLoan = await findActiveLoanSecuring(linkedAsset.id);
    if (openLoan) {
      throw AppError.conflict(
        `This still secures an active loan (${openLoan.lenderName}). Close or pay off the loan before recording a sale.`,
      );
    }
  }

  const soldAt = new Date(input.date);
  return prisma.realEstate.update({
    where: { id },
    data: {
      soldAt,
      salePrice: input.salePrice,
      // Every property auto-links its own Asset now, and Loans.tsx's collateral picker
      // filters on the ASSET's own soldAt (not a join through realEstate) — without
      // mirroring the sale here, a sold property's asset would keep looking available to
      // secure a brand-new loan.
      ...(linkedAsset ? { asset: { update: { soldAt, salePrice: input.salePrice } } } : {}),
    },
  });
}

/**
 * Audit-snapshot fetch. Scoped with the same predicate updateRealEstate/deleteRealEstate
 * evaluate one line later, so a non-owner's snapshot is never read into memory. Behaviour
 * at both call sites is unchanged: those mutations throw notFound for a non-owner before
 * recordAuditLog runs, so the snapshot was always discarded anyway — this just removes the
 * trap for the next caller, and keeps it consistent with every other *ForAudit getter.
 */
export async function getRealEstateForAudit(requesterId: string, id: string, requesterRole = 'MEMBER') {
  return prisma.realEstate.findFirst({ where: userRealEstateWriteWhere(id, requesterId, requesterRole), include: NOMINATION_FOR_AUDIT });
}

// ─── Exchange Rates ───────────────────────────────────────────────────────────

export async function getExchangeRates() {
  return prisma.exchangeRate.findMany({ where: { toCurrency: 'INR' }, orderBy: { fromCurrency: 'asc' } });
}

export async function upsertExchangeRate(fromCurrency: string, rate: number, updatedBy: string) {
  return prisma.exchangeRate.upsert({
    where: { fromCurrency_toCurrency: { fromCurrency, toCurrency: 'INR' } },
    create: { fromCurrency, toCurrency: 'INR', rate, updatedBy },
    update: { rate, updatedBy },
  });
}

/** Exchange rates are global, not per-user — no requesterId/role param needed. */
export async function getExchangeRateForAudit(fromCurrency: string) {
  return prisma.exchangeRate.findUnique({ where: { fromCurrency_toCurrency: { fromCurrency, toCurrency: 'INR' } } });
}
