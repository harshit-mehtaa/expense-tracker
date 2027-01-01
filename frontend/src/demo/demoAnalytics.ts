/**
 * Derived analytics, reports, tax, nominees, and live loan/HRA calculators for
 * standalone static Demo Mode (`VITE_DEMO_MODE === 'true'`).
 *
 * Return types are constrained against frontend contracts (`MonthlySpendRow`,
 * `CashflowMonth`, `TaxSummary`, `ITR2Summary`, `NomineesOverview`, `NetWorthStatement`)
 * so shape mismatches fail `tsc --noEmit`.
 */
import type { CashflowMonth, NetWorthStatement, ProfitAndLoss, TrialBalance } from '@/api/dashboard';
import type { NomineesOverview } from '@/api/nominees';
import type { TaxSummary } from '@/components/tax/useTaxPeople';
import { getISTMonthKey } from '@/lib/financialYear';
import { addCalendarMonths, amortise, emiFor, simulatePrepayment } from '@/lib/loanMaths';
import type { MonthlySpendRow } from '@/lib/reportMaths';
import type { CapitalGainEntry, CapitalGainSummary, HousePropertyDetail, ITR2Summary, OtherSourceIncome } from '@/types/tax';
import {
  CURRENT_FY,
  DEMO_ACCOUNTS,
  DEMO_ADMIN,
  DEMO_ASSETS,
  DEMO_BUDGETS,
  DEMO_FDS,
  DEMO_GOLD,
  DEMO_INSURANCE,
  DEMO_INVESTMENTS,
  DEMO_LOANS,
  DEMO_MEMBER,
  DEMO_PARENT,
  DEMO_RDS,
  DEMO_REAL_ESTATE,
  DEMO_SUBSCRIPTIONS,
  DEMO_TRANSACTIONS,
  DEMO_USERS,
  fyStartYear,
  scopeByMember,
} from './demoData';

const FY_MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];

function memberWeight(memberId: string | null): number {
  if (!memberId) return 1;
  if (memberId === DEMO_ADMIN.id) return 0.56;
  if (memberId === DEMO_MEMBER.id) return 0.34;
  return 0.1;
}

export function buildRealEstate(memberId: string | null) {
  if (!memberId) return DEMO_REAL_ESTATE;
  return DEMO_REAL_ESTATE.flatMap((p) => {
    const own = p.owners.find((o) => o.userId === memberId);
    if (!own) return [];
    const frac = own.sharePercent / 100;
    return [{
      ...p,
      sharePercent: own.sharePercent,
      purchasePriceShare: Math.round(Number(p.purchasePrice) * frac),
      currentValueShare: Math.round(Number(p.currentValue) * frac),
    }];
  });
}

export function buildCashflow(fy: string, memberId: string | null): CashflowMonth[] {
  const startYear = fyStartYear(fy);
  const w = memberWeight(memberId);
  return FY_MONTHS.map((month, idx) => {
    // 1-indexed calendar month: Apr=4..Dec=12, Jan=1..Mar=3 (matches dashboardService.ts)
    const monthIndex = ((3 + idx) % 12) + 1;
    const year = monthIndex >= 4 ? startYear : startYear + 1;
    const income = Math.round((412000 + (idx % 3) * 8000) * w);
    const expense = Math.round((152000 + (idx % 4) * 9500) * w);
    return { month, monthIndex, year, income, expense, net: income - expense };
  });
}

export function buildNetWorthStatement(memberId: string | null): NetWorthStatement {
  const accounts = scopeByMember(DEMO_ACCOUNTS, memberId);
  const fds = scopeByMember(DEMO_FDS, memberId);
  const rds = scopeByMember(DEMO_RDS, memberId);
  const investments = scopeByMember(DEMO_INVESTMENTS, memberId);
  const gold = scopeByMember(DEMO_GOLD, memberId);
  const properties = buildRealEstate(memberId);
  const otherAssets = scopeByMember(DEMO_ASSETS, memberId).filter((a) => !a.realEstateId && !a.goldHoldingId);
  const loans = buildLoans(memberId);

  const positiveAccounts = accounts.filter((a) => Number(a.currentBalance) > 0);
  const creditCardAccounts = accounts
    .filter((a) => a.accountType === 'CREDIT_CARD' && Number(a.currentBalance) < 0)
    .map((a) => ({
      bankName: a.bankName,
      accountNumberLast4: a.accountNumberLast4,
      accountType: a.accountType,
      currentBalance: Number(a.currentBalance),
    }));

  const bankBalancesVal = positiveAccounts.reduce((s, a) => s + Number(a.currentBalance), 0);
  const creditCardDebt = creditCardAccounts.reduce((s, a) => s + Math.abs(a.currentBalance), 0);
  const fixedDepositsVal = fds.reduce((s, f) => s + Number(f.principalAmount), 0);
  const recurringDepositsVal = rds.reduce((s, r) => s + Number(r.totalDeposited), 0);
  const investmentsVal = investments.reduce((s, i) => s + i.currentValueINR, 0);
  const goldVal = gold.reduce((s, g) => s + Number(g.quantityGrams) * Number(g.currentPricePerGram), 0);
  const realEstateVal = properties.reduce((s, p) => s + p.currentValueShare, 0);
  const otherAssetsVal = otherAssets.reduce((s, a) => s + a.value, 0);

  // Keyed by LoanType (mirrors backend computeNetWorthStatement)
  const liabilities: Record<string, number> = {};
  let totalLoans = 0;
  for (const loan of loans) {
    const owed = loan.outstandingBalanceShare ?? loan.outstandingBalance;
    liabilities[loan.loanType] = (liabilities[loan.loanType] ?? 0) + owed;
    totalLoans += owed;
  }

  const totalAssets = bankBalancesVal + fixedDepositsVal + recurringDepositsVal + investmentsVal + goldVal + realEstateVal + otherAssetsVal;
  const totalLiabilities = totalLoans + creditCardDebt;

  return {
    assets: {
      bankBalances: bankBalancesVal,
      fixedDeposits: fixedDepositsVal,
      recurringDeposits: recurringDepositsVal,
      investments: investmentsVal,
      gold: goldVal,
      realEstate: realEstateVal,
      otherAssets: otherAssetsVal,
    },
    bankAccounts: positiveAccounts.map((a) => ({
      bankName: a.bankName, accountNumberLast4: a.accountNumberLast4, accountType: a.accountType, currentBalance: Number(a.currentBalance),
    })),
    creditCardAccounts,
    creditCardDebt,
    fdItems: fds.map((f) => ({ bankName: f.bankName, amount: Number(f.principalAmount) })),
    rdItems: rds.map((r) => ({ bankName: r.bankName, amount: Number(r.totalDeposited) })),
    investmentItems: investments.map((i) => ({ name: i.name, type: i.type, amount: i.currentValueINR, currentValue: i.currentValueINR })),
    goldItems: gold.map((g) => {
      const val = Number(g.quantityGrams) * Number(g.currentPricePerGram);
      return { type: g.type, description: g.description, amount: val, currentValue: val };
    }),
    realEstateItems: properties.map((p) => ({
      propertyName: p.propertyName, propertyType: p.propertyType, sharePercent: p.sharePercent,
      amount: p.currentValueShare, currentValue: p.currentValueShare,
    })),
    otherAssetItems: otherAssets.map((a) => ({ name: a.name, assetType: a.assetType, amount: a.value, currentValue: a.value })),
    liabilities,
    totalAssets,
    totalLoans,
    totalLiabilities,
    netWorth: totalAssets - totalLiabilities,
  };
}

export function buildDashboardSummary(fy: string, memberId: string | null) {
  const nw = buildNetWorthStatement(memberId);
  const cashflow = buildCashflow(fy, memberId);
  const totalIncome = cashflow.reduce((s, m) => s + m.income, 0);
  const totalExpense = cashflow.reduce((s, m) => s + m.expense, 0);
  const savingsRate = totalIncome > 0 ? Math.round(((totalIncome - totalExpense) / totalIncome) * 1000) / 10 : 0;
  return {
    fyYear: fy,
    netWorth: nw.netWorth,
    netWorthChange: Math.round(nw.netWorth * 0.11),
    netWorthChangePct: 11.0,
    totalIncome,
    totalExpense,
    savingsRate,
    totalAssets: nw.totalAssets,
    totalLiabilities: nw.totalLiabilities,
  };
}

export function buildNetWorthSnapshots(memberId: string | null) {
  const nw = buildNetWorthStatement(memberId);
  const now = new Date();
  const points = [];
  for (let i = 9; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 15, 5, 30, 0));
    const factor = 1 - i * 0.012;
    points.push({
      snapshotDate: d.toISOString(),
      netWorth: Math.round(nw.netWorth * factor),
      totalAssets: Math.round(nw.totalAssets * factor),
      totalLiabilities: Math.round(nw.totalLiabilities * (1 + i * 0.008)),
    });
  }
  return points;
}

export function buildNetWorthTrend(fy: string, memberId: string | null) {
  const snapshots = buildNetWorthSnapshots(memberId);
  const today = snapshots[snapshots.length - 1].netWorth;
  const prevMonth = snapshots[snapshots.length - 2].netWorth;
  const startFy = snapshots[0].netWorth;
  return {
    fy,
    points: snapshots.map((s) => ({ month: getISTMonthKey(new Date(s.snapshotDate)), netWorth: s.netWorth, complete: true })),
    today,
    sinceMonthStart: { change: today - prevMonth, complete: true },
    sinceFyStart: { change: today - startFy, complete: true },
  };
}

export function buildUpcomingAlerts(memberId: string | null) {
  const now = new Date();
  const dueIn = (days: number) => {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString();
  };
  const all = [
    { userId: DEMO_ADMIN.id, type: 'EMI', title: 'HDFC Bank Home Loan EMI', amount: 62483, dueDate: dueIn(5), daysUntilDue: 5, entityId: 'loan-home' },
    { userId: DEMO_ADMIN.id, type: 'SIP', title: 'Parag Parikh Flexi Cap SIP', amount: 25000, dueDate: dueIn(5), daysUntilDue: 5, entityId: 'sip-1' },
    { userId: DEMO_ADMIN.id, type: 'SUBSCRIPTION_RENEWAL', title: 'Airtel Xstream Fiber', amount: 1499, dueDate: dueIn(8), daysUntilDue: 8, entityId: 'sub-1' },
    { userId: DEMO_MEMBER.id, type: 'EMI', title: 'ICICI Bank Auto Loan EMI', amount: 16648, dueDate: dueIn(10), daysUntilDue: 10, entityId: 'loan-car' },
    { userId: DEMO_MEMBER.id, type: 'SIP', title: 'Mirae Asset ELSS SIP', amount: 12500, dueDate: dueIn(10), daysUntilDue: 10, entityId: 'sip-2' },
    { userId: DEMO_ADMIN.id, type: 'INSURANCE_PREMIUM', title: 'HDFC Life Term Premium', amount: 24800, dueDate: dueIn(16), daysUntilDue: 16, entityId: 'pol-term-arjun' },
    { userId: DEMO_ADMIN.id, type: 'FD_MATURITY', title: 'HDFC Bank FD Maturity', amount: 579450, dueDate: dueIn(22), daysUntilDue: 22, entityId: 'fd-1' },
  ];
  return scopeByMember(all, memberId).map(({ userId: _u, ...rest }) => rest);
}

export function buildDailySpend(month: string | undefined, memberId: string | null) {
  const m = month ?? getISTMonthKey(new Date());
  const w = memberWeight(memberId);
  const days = Array.from({ length: 31 }, (_, i) => (i < 24 ? Math.round((1200 + ((i * 733) % 4500)) * w) : 0));
  return { month: m, days, total: days.reduce((s, v) => s + v, 0) };
}

export function buildFlowBreakdown(fy: string, month: string | undefined, memberId: string | null) {
  const w = memberWeight(memberId) * (month ? 1 / 9 : 1);
  return {
    fy,
    month: month ?? null,
    emi: Math.round(712179 * w),
    prepayments: Math.round(250000 * w),
    premiums: Math.round(65500 * w),
    advanceTax: month ? null : Math.round(45000 * w),
    transfersOut: Math.round(35000 * w),
    sipInvested: Math.round(337500 * w),
    assetInvested: Math.round(180000 * w),
    assetReturned: 0,
  };
}

export function buildLinkedPayments(memberId: string | null) {
  const items = [
    { userId: DEMO_ADMIN.id, kind: 'LOAN', id: 'loan-home', name: 'HDFC Bank', detail: 'HOME', count: 9, total: 812347, prepaid: 250000, returned: null, lifetimePaid: null, lifetimeReturned: null, lifetimeNet: null },
    { userId: DEMO_MEMBER.id, kind: 'LOAN', id: 'loan-car', name: 'ICICI Bank', detail: 'AUTO', count: 9, total: 149832, prepaid: 0, returned: null, lifetimePaid: null, lifetimeReturned: null, lifetimeNet: null },
    { userId: DEMO_ADMIN.id, kind: 'SIP', id: 'sip-1', name: 'Parag Parikh Flexi Cap Direct Growth', detail: null, count: 9, total: 225000, prepaid: null, returned: null, lifetimePaid: null, lifetimeReturned: null, lifetimeNet: null },
    { userId: DEMO_MEMBER.id, kind: 'SIP', id: 'sip-2', name: 'Mirae Asset ELSS Tax Saver Direct', detail: null, count: 9, total: 112500, prepaid: null, returned: null, lifetimePaid: null, lifetimeReturned: null, lifetimeNet: null },
    { userId: DEMO_ADMIN.id, kind: 'INSURANCE', id: 'pol-health-family', name: 'Optima Secure Family Floater', detail: 'HDFC ERGO', count: 1, total: 23500, prepaid: null, returned: null, lifetimePaid: null, lifetimeReturned: null, lifetimeNet: null },
    { userId: DEMO_ADMIN.id, kind: 'SUBSCRIPTION', id: 'sub-1', name: 'Airtel Xstream Fiber', detail: 'Bharti Airtel', count: 9, total: 13491, prepaid: null, returned: null, lifetimePaid: null, lifetimeReturned: null, lifetimeNet: null },
  ];
  return { items: scopeByMember(items, memberId).map(({ userId: _u, ...rest }) => rest) };
}

export function buildProfitAndLoss(fy: string, memberId: string | null): ProfitAndLoss {
  const monthly = buildCashflow(fy, memberId);
  const totalIncome = monthly.reduce((s, m) => s + m.income, 0);
  const totalExpense = monthly.reduce((s, m) => s + m.expense, 0);
  const netSavings = totalIncome - totalExpense;
  const savingsRate = totalIncome > 0 ? Math.round((netSavings / totalIncome) * 1000) / 10 : 0;
  const w = memberWeight(memberId);
  return {
    fy,
    summary: { totalIncome, totalExpense, netSavings, savingsRate },
    monthly,
    expenseCategories: [
      { categoryId: 'cat-groceries', categoryName: 'Groceries', total: Math.round(285000 * w) },
      { categoryId: 'cat-education', categoryName: 'Education & Kids', total: Math.round(174000 * w) },
      { categoryId: 'cat-utilities', categoryName: 'Utilities & Bills', total: Math.round(98400 * w) },
      { categoryId: 'cat-dining', categoryName: 'Dining Out', total: Math.round(92000 * w) },
      { categoryId: 'cat-fuel', categoryName: 'Fuel & Transport', total: Math.round(64800 * w) },
      { categoryId: 'cat-healthcare', categoryName: 'Healthcare', total: Math.round(48500 * w) },
    ],
    incomeCategories: [
      { categoryId: 'cat-salary', categoryName: 'Salary', total: Math.round(totalIncome * 0.87) },
      { categoryId: 'cat-pension', categoryName: 'Pension & Interest', total: Math.round(totalIncome * 0.13) },
    ],
  };
}

export function buildTrialBalance(fy: string, memberId: string | null): TrialBalance {
  const pnl = buildProfitAndLoss(fy, memberId);
  const entries: TrialBalance['entries'] = [
    ...pnl.incomeCategories.map((c) => ({ accountName: c.categoryName, type: 'CREDIT' as const, debit: 0, credit: c.total })),
    ...pnl.expenseCategories.map((c) => ({ accountName: c.categoryName, type: 'DEBIT' as const, debit: c.total, credit: 0 })),
  ];
  const rawTotalIncome = pnl.incomeCategories.reduce((s, c) => s + c.total, 0);
  const rawTotalExpenses = pnl.expenseCategories.reduce((s, c) => s + c.total, 0);
  const netSavings = rawTotalIncome - rawTotalExpenses;
  if (netSavings > 0) {
    entries.push({ accountName: 'Net Savings (Surplus)', type: 'DEBIT', debit: netSavings, credit: 0 });
  }
  const totalDebits = entries.reduce((s, e) => s + e.debit, 0);
  const totalCredits = entries.reduce((s, e) => s + e.credit, 0);
  return {
    fy,
    entries,
    totals: { totalDebits, totalCredits, netSavings, rawTotalIncome, rawTotalExpenses },
  };
}

export function buildSpendingByCategory(fy: string, memberId: string | null, month?: string) {
  const pnl = buildProfitAndLoss(fy, memberId);
  const scale = month ? 1 / 12 : 1;
  return pnl.expenseCategories.map((c) => ({
    categoryId: c.categoryId,
    category: { id: c.categoryId!, name: c.categoryName },
    categoryName: c.categoryName,
    total: Math.round(c.total * scale),
  }));
}

export function buildSpendingByMonth(fy: string, memberId: string | null): { fy: string; rows: MonthlySpendRow[] } {
  const members = memberId ? DEMO_USERS.filter((u) => u.id === memberId) : DEMO_USERS;
  const makeMonths = (base: number) => Array.from({ length: 12 }, (_, m) => (m < 10 ? Math.round(base * (0.9 + (m % 3) * 0.1)) : 0));
  const rows: MonthlySpendRow[] = [];
  for (const u of members) {
    const w = memberWeight(u.id);
    rows.push(
      { userId: u.id, categoryId: 'cat-groceries', months: makeMonths(24000 * w) },
      { userId: u.id, categoryId: 'cat-dining', months: makeMonths(9000 * w) },
      { userId: u.id, categoryId: 'cat-utilities', months: makeMonths(8500 * w) },
      { userId: u.id, categoryId: 'cat-education', months: makeMonths(14500 * w) },
    );
  }
  return { fy, rows };
}

export function buildPortfolioSummary(memberId: string | null) {
  const invs = scopeByMember(DEMO_INVESTMENTS, memberId);
  const totalInvested = invs.reduce((s, i) => s + i.investedINR, 0);
  const totalCurrentValue = invs.reduce((s, i) => s + i.currentValueINR, 0);
  const absoluteGain = totalCurrentValue - totalInvested;
  const byType: Record<string, { invested: number; current: number; count: number }> = {};
  for (const i of invs) {
    byType[i.type] ??= { invested: 0, current: 0, count: 0 };
    byType[i.type].invested += i.investedINR;
    byType[i.type].current += i.currentValueINR;
    byType[i.type].count += 1;
  }
  return {
    totalInvested,
    totalCurrentValue,
    absoluteGain,
    absoluteReturnPct: totalInvested > 0 ? Math.round((absoluteGain / totalInvested) * 10000) / 100 : 0,
    xirr: 0.164,
    byType,
    unpricedCount: 0,
    unpricedInvested: 0,
  };
}

export function buildInvestedTrend(memberId: string | null) {
  const p = buildPortfolioSummary(memberId);
  const now = new Date();
  return Array.from({ length: 12 }, (_, idx) => {
    const offset = 11 - idx;
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 15));
    return {
      month: getISTMonthKey(d),
      invested: Math.round(p.totalInvested * (0.78 + idx * 0.02)),
      current: Math.round(p.totalCurrentValue * (0.74 + idx * 0.0236)),
      complete: true,
    };
  });
}

export function buildLoans(memberId: string | null) {
  if (!memberId) return DEMO_LOANS;
  return DEMO_LOANS.flatMap((loan) => {
    const owner = loan.owners.find((o) => o.userId === memberId);
    if (!owner) return [];
    const frac = owner.sharePercent / 100;
    return [{
      ...loan,
      sharePercent: owner.sharePercent,
      outstandingBalanceShare: Math.round(loan.outstandingBalance * frac),
      emiAmountShare: Math.round(loan.emiAmount * frac),
    }];
  });
}

export function findVisibleLoan(loanId: string, memberId: string | null) {
  return buildLoans(memberId).find((l) => l.id === loanId) ?? null;
}

export function buildLoanAmortization(loan: (typeof DEMO_LOANS)[number]) {
  const steps = amortise(loan.outstandingBalance, loan.interestRate, loan.emiAmount) ?? [];
  const start = new Date();
  let runningInterest = 0;
  let opening = loan.outstandingBalance;
  const schedule = steps.map((s, idx) => {
    runningInterest += s.interest;
    const row = {
      month: idx + 1,
      date: addCalendarMonths(start, idx + 1).toISOString(),
      openingBalance: Math.round(opening),
      emi: Math.round(s.principal + s.interest),
      principal: Math.round(s.principal),
      interest: Math.round(s.interest),
      closingBalance: Math.round(s.closingBalance),
      totalInterestPaid: Math.round(runningInterest),
    };
    opening = s.closingBalance;
    return row;
  });
  return {
    loan,
    schedule,
    summary: {
      totalMonths: schedule.length,
      totalInterest: Math.round(runningInterest),
      totalPayment: Math.round(loan.outstandingBalance + runningInterest),
    },
  };
}

export function deriveLoanFields(body: Record<string, unknown>) {
  const principal = Number(body.principalAmount ?? 0);
  const rate = Number(body.interestRate ?? 0);
  const tenure = Number(body.tenureMonths ?? 0);
  const emiAmount = emiFor(principal, rate, tenure);
  const start = body.disbursementDate ? new Date(String(body.disbursementDate)) : new Date();
  const endDate = tenure > 0 ? addCalendarMonths(start, tenure).toISOString() : null;
  return { emiAmount, endDate, preEmiAmount: null, monthlyPreEmiAmount: null, outstandingBalance: principal || null };
}

export function previewLoanPrepayment(loan: (typeof DEMO_LOANS)[number], body: Record<string, unknown>) {
  const amount = Number(body.amount ?? body.prepaymentAmount ?? 0);
  const mode = String(body.mode ?? 'reduce_tenure');
  const outcome = simulatePrepayment(loan.outstandingBalance, loan.interestRate, loan.emiAmount, amount);
  const before = amortise(loan.outstandingBalance, loan.interestRate, loan.emiAmount) ?? [];
  const interestBefore = Math.round(before.reduce((s, x) => s + x.interest, 0));
  const reduceEmi = mode === 'reduce_emi';
  const newEmi = outcome ? Math.round(reduceEmi ? outcome.keepTenure.emi : loan.emiAmount) : loan.emiAmount;
  const newTenureMonths = outcome ? (reduceEmi ? outcome.monthsLeft : outcome.keepEmi.months) : before.length;
  const saved = outcome ? Math.round(reduceEmi ? outcome.keepTenure.interestSaved : outcome.keepEmi.interestSaved) : 0;
  return {
    newEmi,
    newTenureMonths,
    newEndDate: addCalendarMonths(new Date(), newTenureMonths).toISOString(),
    remainingBefore: before.length,
    remainingAfter: newTenureMonths,
    interestBefore,
    interestAfter: Math.max(0, interestBefore - saved),
    closes: outcome?.closesLoan ?? false,
    interestSaved: saved,
    monthsSaved: Math.max(0, before.length - newTenureMonths),
  };
}

export function previewLoanRateChange(loan: (typeof DEMO_LOANS)[number], body: Record<string, unknown>) {
  const newRate = Number(body.newRate ?? loan.interestRate);
  const adjust = String(body.adjust ?? 'KEEP_EMI');
  const before = amortise(loan.outstandingBalance, loan.interestRate, loan.emiAmount) ?? [];
  const interestBefore = Math.round(before.reduce((s, x) => s + x.interest, 0));
  const keepTenure = adjust === 'KEEP_TENURE';
  const newEmi = keepTenure ? (emiFor(loan.outstandingBalance, newRate, before.length) ?? loan.emiAmount) : loan.emiAmount;
  const after = amortise(loan.outstandingBalance, newRate, newEmi);
  if (!after) {
    return { ok: false, waits: false, reason: 'EMI_TOO_LOW', message: 'Current EMI does not cover monthly interest at this rate.' };
  }
  const interestAfter = Math.round(after.reduce((s, x) => s + x.interest, 0));
  return {
    ok: true,
    waits: false,
    currentEndDate: loan.endDate,
    newEmi: Math.round(newEmi),
    newTenureMonths: after.length,
    newEndDate: addCalendarMonths(new Date(), after.length).toISOString(),
    remainingBefore: before.length,
    remainingAfter: after.length,
    interestBefore,
    interestAfter,
  };
}

export function buildTaxProfile(fy: string, targetUserId: string | null) {
  const userId = targetUserId ?? DEMO_ADMIN.id;
  if (userId === DEMO_PARENT.id) {
    return {
      id: `tp-${userId}-${fy}`, userId, fyYear: fy, regime: 'NEW',
      grossSalary: 624000, hraReceived: 0, rentPaidMonthly: 0, cityType: 'METRO',
      deduction80C: 0, deduction80D: 0, deduction80E: 0, deduction24B: 0, deduction80G: 0,
      nps80Ccd1B: 0, otherDeductions: 0, taxPaidTds: 12000, taxPaidAdvance: 0, taxPaidSelfAssessment: 0,
    };
  }
  const isMember = userId === DEMO_MEMBER.id;
  return {
    id: `tp-${userId}-${fy}`, userId, fyYear: fy, regime: 'NEW',
    grossSalary: isMember ? 1980000 : 2850000,
    hraReceived: 0, rentPaidMonthly: 0, cityType: 'METRO',
    deduction80C: 150000, deduction80D: isMember ? 0 : 65500, deduction80E: 0,
    deduction24B: isMember ? 80000 : 200000, deduction80G: 0,
    nps80Ccd1B: isMember ? 0 : 50000, otherDeductions: 0,
    taxPaidTds: isMember ? 248000 : 472000, taxPaidAdvance: isMember ? 0 : 45000, taxPaidSelfAssessment: 0,
  };
}

export function buildTaxSummary(fy: string, targetUserId: string | null): TaxSummary {
  const p = buildTaxProfile(fy, targetUserId);
  const oldTax = p.userId === DEMO_PARENT.id ? 26000 : p.userId === DEMO_MEMBER.id ? 342000 : 538000;
  const newTax = p.userId === DEMO_PARENT.id ? 14500 : p.userId === DEMO_MEMBER.id ? 264000 : 512000;
  const taxPaid = p.taxPaidTds + p.taxPaidAdvance + p.taxPaidSelfAssessment;
  return {
    fy,
    grossSalary: p.grossSalary,
    deductions: {
      standardDeduction: 75000,
      hraExempt: 0,
      s80C: p.deduction80C,
      s80D: p.deduction80D,
      s80E: 0,
      s80G: 0,
      section24B: p.deduction24B,
      nps80Ccd1b: p.nps80Ccd1B,
      other: 0,
    },
    oldRegime: { taxableIncome: Math.max(0, p.grossSalary - 495000), tax: oldTax, taxAfterPaid: Math.max(0, oldTax - taxPaid), refund: Math.max(0, taxPaid - oldTax) },
    newRegime: { taxableIncome: Math.max(0, p.grossSalary - 75000), tax: newTax, taxAfterPaid: Math.max(0, newTax - taxPaid), refund: Math.max(0, taxPaid - newTax) },
    taxPaid,
    advanceTax: { manual: 0, linked: p.taxPaidAdvance, effective: p.taxPaidAdvance },
    electedRegime: 'NEW',
    recommendedRegime: 'NEW',
    savings: Math.max(0, oldTax - newTax),
  };
}

export function buildAdvanceTaxCalendar(fy: string) {
  const startYear = fyStartYear(fy);
  return [
    { installment: 'Q1', dueDate: `${startYear}-06-15`, percentageDue: 15, label: '15 Jun' },
    { installment: 'Q2', dueDate: `${startYear}-09-15`, percentageDue: 45, label: '15 Sep' },
    { installment: 'Q3', dueDate: `${startYear}-12-15`, percentageDue: 75, label: '15 Dec' },
    { installment: 'Q4', dueDate: `${startYear + 1}-03-15`, percentageDue: 100, label: '15 Mar' },
  ];
}

export function build80CTracker(fy: string, targetUserId: string | null) {
  const userId = targetUserId ?? DEMO_ADMIN.id;
  const breakdown = userId === DEMO_MEMBER.id
    ? { elss: 75000, ppf: 75000, nps: 0, epf: 0, fdTaxSaver: 0, licPremiums: 0, others: 0 }
    : userId === DEMO_PARENT.id
      ? { elss: 0, ppf: 0, nps: 0, epf: 0, fdTaxSaver: 0, licPremiums: 0, others: 0 }
      : { elss: 0, ppf: 0, nps: 0, epf: 125200, fdTaxSaver: 0, licPremiums: 24800, others: 0 };
  const total = Object.values(breakdown).reduce((s, v) => s + v, 0);
  const limit = 150000;
  const utilized = Math.min(total, limit);
  const remaining = Math.max(0, limit - total);
  return { fy, breakdown, total, limit, utilized, remaining, pctUtilized: (utilized / limit) * 100 };
}

export function buildCapitalGainSummary(_fy: string, targetUserId: string | null): CapitalGainSummary {
  const isAdmin = (targetUserId ?? DEMO_ADMIN.id) === DEMO_ADMIN.id;
  return {
    stcg: { equity15Pct: 0, other: 0, total: 0 },
    ltcg: { equity10Pct: isAdmin ? 84000 : 0, withIndexation: 0, debtMFSlab: 0, foreign20Pct: 0, total: isAdmin ? 84000 : 0 },
    totalTaxableGain: isAdmin ? 84000 : 0,
    entries: isAdmin ? [{
      id: 'cg-1',
      assetName: 'Axis Bluechip Fund Direct Growth',
      assetType: 'EQUITY_MUTUAL_FUND',
      holdingDays: 1194,
      isLongTerm: true,
      gain: 84000,
      taxRate: '12.5% (> ₹1.25L exempt)',
      taxBucket: 'LTCG Equity',
    }] : [],
  };
}

export function buildITR2Summary(fy: string, targetUserId: string | null): ITR2Summary {
  const userId = targetUserId ?? DEMO_ADMIN.id;
  const isAdmin = userId === DEMO_ADMIN.id;
  const isOwner = userId === DEMO_ADMIN.id || userId === DEMO_MEMBER.id;
  const cg = buildCapitalGainSummary(fy, targetUserId);
  const hpInterest = isAdmin ? 200000 : 80000;
  return {
    fy,
    regime: 'NEW',
    scheduleCG: {
      stcg: cg.stcg,
      ltcg: cg.ltcg,
      totalTaxableGain: cg.totalTaxableGain,
      entryCount: cg.entries.length,
    },
    scheduleOS: {
      breakdown: { fdInterest: isAdmin ? 37000 : 14200, rdInterest: isAdmin ? 0 : 18500, savingsInterest: 9400, dividend: isAdmin ? 11200 : 4800, gift: 0, other: 0 },
      foreignDividend: 0,
      totalForeignWithholdingTax: 0,
      grossTotal: isAdmin ? 57600 : 46900,
      deduction80TTA: 9400,
      taxableTotal: isAdmin ? 48200 : 37500,
      totalTdsDeducted: isAdmin ? 3700 : 1420,
    },
    scheduleHP: isOwner ? {
      properties: [{
        id: 'hp-1', propertyName: 'Koramangala 3BHK Flat', usage: 'SELF_OCCUPIED',
        grossAnnualValue: 0, municipalTaxes: 0, netAnnualValue: 0,
        standardDeduction30Pct: 0, interestOnLoan: hpInterest, incomeFromHP: -hpInterest,
      }],
      totalHPIncome: -hpInterest,
      hpLossSetOff: -hpInterest,
      taxableHPIncome: 0,
    } : {
      properties: [],
      totalHPIncome: 0,
      hpLossSetOff: 0,
      taxableHPIncome: 0,
    },
  };
}

export function buildHraCalculation(params: Record<string, string>) {
  const basic = Number(params.basicSalary ?? 0);
  const hra = Number(params.hraReceived ?? 0);
  const rent = Number(params.rentPaid ?? 0);
  const metro = (params.city ?? 'metro').toLowerCase() === 'metro';
  const exempt = Math.max(0, Math.round(Math.min(hra, Math.max(0, rent - basic * 0.1), basic * (metro ? 0.5 : 0.4))));
  return { exempt, taxable: Math.max(0, Math.round(hra - exempt)) };
}

export function buildNomineesOverview(memberId: string | null): NomineesOverview {
  const allLines: NomineesOverview['lines'] = [
    {
      key: 'BANK_ACCOUNT:acc-hdfc-arjun', kind: 'BANK_ACCOUNT', targetId: 'acc-hdfc-arjun', section: 'BANK',
      holdingType: 'SAVINGS', label: 'HDFC Bank ···4821', detail: 'Savings account',
      holder: { id: DEMO_ADMIN.id, name: DEMO_ADMIN.name, colorTag: DEMO_ADMIN.colorTag },
      value: 485200, cover: null, ownSharePercent: 100, status: 'SET', isDefault: false,
      needsUpdateReason: null, nominatedOn: '2024-05-10',
      nominees: [{ name: 'Priya Sharma', relation: 'Spouse', sharePercent: '100.00' }], canEdit: true,
    },
    {
      key: 'INVESTMENT:inv-1', kind: 'INVESTMENT', targetId: 'inv-1', section: 'INVESTMENTS',
      holdingType: 'MUTUAL_FUND', label: 'Parag Parikh Flexi Cap Direct Growth', detail: 'Mutual Fund',
      holder: { id: DEMO_ADMIN.id, name: DEMO_ADMIN.name, colorTag: DEMO_ADMIN.colorTag },
      value: 1231243, cover: null, ownSharePercent: 100, status: 'SET', isDefault: false,
      needsUpdateReason: null, nominatedOn: '2024-06-01',
      nominees: [{ name: 'Priya Sharma', relation: 'Spouse', sharePercent: '100.00' }], canEdit: true,
    },
    {
      key: 'INSURANCE_POLICY:pol-term-arjun', kind: 'INSURANCE_POLICY', targetId: 'pol-term-arjun', section: 'INSURANCE',
      holdingType: 'TERM_LIFE', label: 'HDFC Life Click 2 Protect Super', detail: 'Term Life',
      holder: { id: DEMO_ADMIN.id, name: DEMO_ADMIN.name, colorTag: DEMO_ADMIN.colorTag },
      value: null, cover: 20000000, ownSharePercent: 100, status: 'SET', isDefault: false,
      needsUpdateReason: null, nominatedOn: '2023-01-17',
      nominees: [{ name: 'Priya Sharma', relation: 'Spouse', sharePercent: '100.00' }], canEdit: true,
    },
    {
      key: 'BANK_ACCOUNT:acc-icici-priya', kind: 'BANK_ACCOUNT', targetId: 'acc-icici-priya', section: 'BANK',
      holdingType: 'SAVINGS', label: 'ICICI Bank ···6102', detail: 'Savings account',
      holder: { id: DEMO_MEMBER.id, name: DEMO_MEMBER.name, colorTag: DEMO_MEMBER.colorTag },
      value: 312800, cover: null, ownSharePercent: 100, status: 'MISSING', isDefault: true,
      needsUpdateReason: null, nominatedOn: null, nominees: [], canEdit: true,
    },
  ];
  const lines = memberId ? allLines.filter((l) => l.holder.id === memberId) : allLines;
  const covered = lines.filter((l) => l.status === 'SET').length;
  const missingLines = lines.filter((l) => l.status === 'MISSING');
  return {
    lines,
    summary: {
      covered,
      total: lines.length,
      missing: missingLines.length,
      missingValue: missingLines.reduce((s, l) => s + (l.value ?? 0), 0),
      needsUpdate: 0,
      firstNeedsUpdateReason: null,
    },
    wills: (memberId ? DEMO_USERS.filter((u) => u.id === memberId) : DEMO_USERS).map((u) => ({
      user: { id: u.id, name: u.name, colorTag: u.colorTag },
      madeOn: u.id === DEMO_ADMIN.id ? '2025-03-10' : null,
      location: u.id === DEMO_ADMIN.id ? 'Home safe + HDFC Bank locker' : null,
      canEdit: true,
    })),
  };
}

export function build80DSummary(memberId: string | null) {
  const policies = scopeByMember(DEMO_INSURANCE, memberId).filter((p) => p.is80dEligible);
  const selfAndFamily = policies.filter((p) => !p.isForParents).reduce((s, p) => s + p.premiumAmount, 0);
  const parents = policies.filter((p) => p.isForParents).reduce((s, p) => s + p.premiumAmount, 0);
  return { policies, selfAndFamily, parents, total: selfAndFamily + parents };
}

export function buildPremiumCalendar(memberId: string | null) {
  const cal: Record<string, typeof DEMO_INSURANCE> = {};
  for (let m = 0; m < 12; m++) cal[String(m)] = [];
  for (const p of scopeByMember(DEMO_INSURANCE, memberId)) {
    const m = String(new Date(p.startDate).getUTCMonth());
    cal[m].push(p);
  }
  return cal;
}

export function buildPayeeHistory(tx: (typeof DEMO_TRANSACTIONS)[number]) {
  const amt = Number(tx.amount);
  return {
    merchant: tx.description,
    thisFY: amt * 6,
    last6Months: ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((month) => ({ month, total: amt })),
    monthsSeen: 6,
    recent: [{ id: tx.id, date: tx.date, amount: amt, description: tx.description }],
  };
}

export function buildAssetLinkOptions(memberId: string | null) {
  const byOwner = <T extends { userId: string }>(arr: T[]) => scopeByMember(arr, memberId);
  const nameOf = (id: string) => DEMO_USERS.find((u) => u.id === id)?.name ?? '';
  return {
    FD: byOwner(DEMO_FDS).map((f) => ({ id: f.id, name: f.bankName, detail: `₹${Number(f.principalAmount).toLocaleString('en-IN')}`, closed: false, ownerName: nameOf(f.userId) })),
    RD: byOwner(DEMO_RDS).map((r) => ({ id: r.id, name: r.bankName, detail: `₹${Number(r.monthlyInstallment).toLocaleString('en-IN')}/mo`, closed: false, ownerName: nameOf(r.userId) })),
    INVESTMENT: byOwner(DEMO_INVESTMENTS).map((i) => ({ id: i.id, name: i.name, detail: i.type, closed: false, ownerName: nameOf(i.userId) })),
    GOLD: byOwner(DEMO_GOLD).map((g) => ({ id: g.id, name: g.description, detail: `${g.quantityGrams}g`, closed: false, ownerName: nameOf(g.userId) })),
    REAL_ESTATE: buildRealEstate(memberId).map((p) => ({ id: p.id, name: p.propertyName, detail: p.location, closed: false, ownerName: DEMO_ADMIN.name })),
  };
}

export function buildDemoSubSummary(memberId: string | null) {
  return scopeByMember(DEMO_SUBSCRIPTIONS, memberId);
}

export function buildDemoBudgets(memberId: string | null) {
  return scopeByMember(DEMO_BUDGETS, memberId);
}

export function buildDemoLoanInterestPaid(fy: string, memberId: string | null) {
  const loans = buildLoans(memberId);
  const byLoan = loans.map((l) => ({
    loanId: l.id,
    lenderName: l.lenderName,
    loanType: l.loanType,
    interest: Math.round(((l.outstandingBalanceShare ?? l.outstandingBalance) * (l.interestRate / 100)) * 0.75),
    emis: 9,
  }));
  return { fy, total: byLoan.reduce((s, r) => s + r.interest, 0), byLoan, estimated: true as const };
}

export function buildDemoCapitalGains(fy: string, targetUserId: string | null): CapitalGainEntry[] {
  const userId = targetUserId ?? DEMO_ADMIN.id;
  if (userId !== DEMO_ADMIN.id) return [];
  return [{
    id: 'cg-1', userId, fyYear: fy, assetName: 'Axis Bluechip Fund Direct Growth',
    assetType: 'EQUITY_MUTUAL_FUND', purchaseDate: '2022-05-12T00:00:00.000Z',
    saleDate: `${fyStartYear(fy)}-08-18T00:00:00.000Z`, purchasePrice: 316000, salePrice: 400000,
    isListed: true, isSection112AEligible: true, isPreApril2023Purchase: true,
    createdAt: `${fyStartYear(fy)}-08-18T00:00:00.000Z`, updatedAt: `${fyStartYear(fy)}-08-18T00:00:00.000Z`,
  }];
}

export function buildDemoOtherIncome(fy: string, targetUserId: string | null): OtherSourceIncome[] {
  const userId = targetUserId ?? DEMO_ADMIN.id;
  return [{
    id: `oi-${userId}`, userId, fyYear: fy, sourceType: 'FD_INTEREST',
    description: 'HDFC Bank FD Quarterly Interest', amount: userId === DEMO_ADMIN.id ? 37000 : 14200,
    tdsDeducted: userId === DEMO_ADMIN.id ? 3700 : 1420,
    createdAt: `${fyStartYear(fy)}-09-30T00:00:00.000Z`, updatedAt: `${fyStartYear(fy)}-09-30T00:00:00.000Z`,
  }];
}

export function buildDemoHouseProperty(fy: string, targetUserId: string | null): HousePropertyDetail[] {
  const userId = targetUserId ?? DEMO_ADMIN.id;
  if (userId !== DEMO_ADMIN.id && userId !== DEMO_MEMBER.id) return [];
  return [{
    id: `hp-${userId}`, userId, fyYear: fy, realEstateId: 're-1', propertyName: 'Koramangala 3BHK Flat',
    usage: 'SELF_OCCUPIED', grossAnnualRent: 0, municipalTaxesPaid: 0,
    homeLoanInterest: userId === DEMO_ADMIN.id ? 200000 : 80000, isPreConstruction: false,
    createdAt: `${fyStartYear(fy)}-04-01T00:00:00.000Z`, updatedAt: `${fyStartYear(fy)}-04-01T00:00:00.000Z`,
  }];
}

export const DEMO_CURRENT_FY = CURRENT_FY;
