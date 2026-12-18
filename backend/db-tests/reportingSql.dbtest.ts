import { Role, TransactionType } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';
import { getCashflow, getProfitAndLoss } from '../src/services/dashboardService';
import {
  createFixedDeposit,
  createGoldHolding,
  createInvestment,
  createRealEstate,
  createRecurringDeposit,
  createSIP,
  createTransaction,
  createUser,
  truncateAllTables,
  withRealTenant,
} from './helpers';

const FY = '2026-27';

describe('Postgres raw-SQL reporting (getCashflow & getProfitAndLoss)', () => {
  beforeEach(async () => {
    await truncateAllTables();
  });

  it('excludes all 5 holding-linked expenses, nets refunds of spent expenses, and ignores refunds of invested/SIP rows', async () => {
    const user = await createUser();
    const [inv, fd, rd, gold, prop] = await Promise.all([
      createInvestment(user.id),
      createFixedDeposit(user.id),
      createRecurringDeposit(user.id),
      createGoldHolding(user.id),
      createRealEstate(user.id),
    ]);
    const sip = await createSIP(user.id, inv.id);

    const juneDate = new Date('2026-06-15T10:00:00.000Z'); // Jun 2026 (FY 2026-27)

    // Regular income + spent expense
    await createTransaction(user.id, {
      type: TransactionType.INCOME,
      amount: 100000,
      description: 'Salary',
      date: juneDate,
    });
    const spentExpense = await createTransaction(user.id, {
      type: TransactionType.EXPENSE,
      amount: 20000,
      description: 'Groceries & travel',
      date: juneDate,
    });

    // Refund of a SPENT expense -> excluded from income, nets down expense by 5000
    await createTransaction(user.id, {
      type: TransactionType.INCOME,
      amount: 5000,
      description: 'Travel refund',
      date: juneDate,
      refundForTransactionId: spentExpense.id,
    });

    // 5 holding-linked expenses + 1 SIP debit -> all excluded from spending
    const [invTx, fdTx, rdTx, goldTx, propTx, sipTx] = await Promise.all([
      createTransaction(user.id, { investmentId: inv.id, amount: 11000, date: juneDate }),
      createTransaction(user.id, { fixedDepositId: fd.id, amount: 12000, date: juneDate }),
      createTransaction(user.id, { recurringDepositId: rd.id, amount: 13000, date: juneDate }),
      createTransaction(user.id, { goldHoldingId: gold.id, amount: 14000, date: juneDate }),
      createTransaction(user.id, { realEstateId: prop.id, amount: 15000, date: juneDate }),
      createTransaction(user.id, { sipId: sip.id, amount: 10000, date: juneDate }),
    ]);

    // 5 holding-linked INCOME credits (capital returned / maturity / sale) -> excluded from income
    await Promise.all([
      createTransaction(user.id, { type: TransactionType.INCOME, investmentId: inv.id, amount: 21000, date: juneDate }),
      createTransaction(user.id, { type: TransactionType.INCOME, fixedDepositId: fd.id, amount: 22000, date: juneDate }),
      createTransaction(user.id, { type: TransactionType.INCOME, recurringDepositId: rd.id, amount: 23000, date: juneDate }),
      createTransaction(user.id, { type: TransactionType.INCOME, goldHoldingId: gold.id, amount: 24000, date: juneDate }),
      createTransaction(user.id, { type: TransactionType.INCOME, realEstateId: prop.id, amount: 25000, date: juneDate }),
    ]);

    // Refunds of INVESTED rows (all 5 holding types + SIP) -> 0 income, 0 expense offset
    await Promise.all([
      createTransaction(user.id, {
        type: TransactionType.INCOME,
        amount: 8000,
        description: 'FD reversal',
        date: juneDate,
        refundForTransactionId: fdTx.id,
      }),
      createTransaction(user.id, {
        type: TransactionType.INCOME,
        amount: 4000,
        description: 'Investment reversal',
        date: juneDate,
        refundForTransactionId: invTx.id,
      }),
      createTransaction(user.id, {
        type: TransactionType.INCOME,
        amount: 2500,
        description: 'RD reversal',
        date: juneDate,
        refundForTransactionId: rdTx.id,
      }),
      createTransaction(user.id, {
        type: TransactionType.INCOME,
        amount: 3500,
        description: 'Gold reversal',
        date: juneDate,
        refundForTransactionId: goldTx.id,
      }),
      createTransaction(user.id, {
        type: TransactionType.INCOME,
        amount: 4500,
        description: 'Property reversal',
        date: juneDate,
        refundForTransactionId: propTx.id,
      }),
      createTransaction(user.id, {
        type: TransactionType.INCOME,
        amount: 3000,
        description: 'SIP reversal',
        date: juneDate,
        refundForTransactionId: sipTx.id,
      }),
    ]);

    // Soft-deleted & transfer rows -> excluded
    await Promise.all([
      createTransaction(user.id, {
        type: TransactionType.EXPENSE,
        amount: 9999,
        date: juneDate,
        deletedAt: new Date('2026-06-16T00:00:00.000Z'),
      }),
      createTransaction(user.id, {
        type: TransactionType.EXPENSE,
        amount: 7777,
        date: juneDate,
        transferPairId: 'pair-1',
      }),
      // One-sided transfers (outgoing & incoming to/from untracked external accounts) -> both excluded
      createTransaction(user.id, {
        type: TransactionType.EXPENSE,
        amount: 6666,
        date: juneDate,
        transferPairId: 'pair-one-sided-out',
        transferExternalAccount: 'External Brokerage',
      }),
      createTransaction(user.id, {
        type: TransactionType.INCOME,
        amount: 5555,
        date: juneDate,
        transferPairId: 'pair-one-sided-in',
        transferExternalAccount: 'Foreign Bank',
      }),
    ]);

    const [cashflow, pnl] = await withRealTenant(() =>
      Promise.all([
        getCashflow(user.id, Role.MEMBER, FY),
        getProfitAndLoss(user.id, Role.MEMBER, FY),
      ]),
    );

    const junCashflow = cashflow.find((m) => m.month === 'Jun' && m.year === 2026);
    expect(junCashflow).toEqual({
      month: 'Jun',
      monthIndex: 6,
      year: 2026,
      income: 100000,
      expense: 15000,
      net: 85000,
    });

    const junPnl = pnl.monthly.find((m) => m.month === 'Jun' && m.year === 2026);
    expect(junPnl).toEqual(junCashflow);

    // Prisma ORM summary totals must match raw-SQL monthly sums on real Postgres
    const monthlyIncomeSum = pnl.monthly.reduce((acc, m) => acc + m.income, 0);
    const monthlyExpenseSum = pnl.monthly.reduce((acc, m) => acc + m.expense, 0);
    expect(pnl.fy).toBe(FY);
    expect(pnl.summary.totalIncome).toBe(100000);
    expect(pnl.summary.totalExpense).toBe(15000);
    expect(pnl.summary.netSavings).toBe(85000);
    expect(monthlyIncomeSum).toBe(pnl.summary.totalIncome);
    expect(monthlyExpenseSum).toBe(pnl.summary.totalExpense);
  });

  it('buckets UTC timestamps on the IST 1st-of-month boundary into the IST month and excludes adjacent-FY edges', async () => {
    const user = await createUser();

    // Prior FY edge: 2026-03-31T18:29:59.999Z = 2026-03-31 23:59:59.999 IST (FY 2025-26) -> excluded
    await createTransaction(user.id, {
      type: TransactionType.INCOME,
      amount: 99999,
      description: 'Prior FY edge',
      date: new Date('2026-03-31T18:29:59.999Z'),
    });
    // 2026-03-31T19:00:00Z = 2026-04-01 00:30 IST (Apr 2026, start of FY 2026-27)
    await createTransaction(user.id, {
      type: TransactionType.INCOME,
      amount: 50000,
      description: 'Apr 1 salary',
      date: new Date('2026-03-31T19:00:00.000Z'),
    });
    // 2026-04-30T19:00:00Z = 2026-05-01 00:30 IST (May 2026)
    await createTransaction(user.id, {
      type: TransactionType.EXPENSE,
      amount: 12000,
      description: 'May 1 rent',
      date: new Date('2026-04-30T19:00:00.000Z'),
    });
    // End of FY 2026-27: 2027-03-31T18:29:59.999Z = 2027-03-31 23:59:59.999 IST (Mar 2027) -> included
    await createTransaction(user.id, {
      type: TransactionType.EXPENSE,
      amount: 4000,
      description: 'Mar 31 close',
      date: new Date('2027-03-31T18:29:59.999Z'),
    });
    // Next FY edge: 2027-03-31T18:30:00.000Z = 2027-04-01 00:00:00.000 IST (FY 2027-28) -> excluded
    await createTransaction(user.id, {
      type: TransactionType.EXPENSE,
      amount: 88888,
      description: 'Next FY edge',
      date: new Date('2027-03-31T18:30:00.000Z'),
    });

    const [cashflow, pnl] = await withRealTenant(() =>
      Promise.all([
        getCashflow(user.id, Role.MEMBER, FY),
        getProfitAndLoss(user.id, Role.MEMBER, FY),
      ]),
    );

    const apr = cashflow.find((m) => m.month === 'Apr' && m.year === 2026);
    const may = cashflow.find((m) => m.month === 'May' && m.year === 2026);
    const mar = cashflow.find((m) => m.month === 'Mar' && m.year === 2027);

    expect(apr).toMatchObject({ monthIndex: 4, income: 50000, expense: 0, net: 50000 });
    expect(may).toMatchObject({ monthIndex: 5, income: 0, expense: 12000, net: -12000 });
    expect(mar).toMatchObject({ monthIndex: 3, income: 0, expense: 4000, net: -4000 });

    expect(pnl.monthly.find((m) => m.month === 'Apr')).toEqual(apr);
    expect(pnl.monthly.find((m) => m.month === 'May')).toEqual(may);
    expect(pnl.monthly.find((m) => m.month === 'Mar')).toEqual(mar);
    expect(pnl.summary.totalIncome).toBe(50000);
    expect(pnl.summary.totalExpense).toBe(16000);
  });

  it('scopes MEMBER to own data and allows ADMIN family-wide or targetUserId views', async () => {
    const admin = await createUser({ role: Role.ADMIN });
    const member = await createUser({ role: Role.MEMBER });
    const julDate = new Date('2026-07-10T10:00:00.000Z');

    await Promise.all([
      createTransaction(admin.id, { type: TransactionType.EXPENSE, amount: 3000, date: julDate }),
      createTransaction(member.id, { type: TransactionType.EXPENSE, amount: 7000, date: julDate }),
    ]);

    const [memberOwn, adminAll, adminScoped, pnlAll, pnlScoped] = await withRealTenant(() =>
      Promise.all([
        // MEMBER passing admin.id as targetUserId must still see only own rows
        getCashflow(member.id, Role.MEMBER, FY, admin.id),
        getCashflow(admin.id, Role.ADMIN, FY),
        getCashflow(admin.id, Role.ADMIN, FY, admin.id),
        getProfitAndLoss(admin.id, Role.ADMIN, FY),
        getProfitAndLoss(admin.id, Role.ADMIN, FY, member.id),
      ]),
    );

    expect(memberOwn.find((m) => m.month === 'Jul')?.expense).toBe(7000);
    expect(adminAll.find((m) => m.month === 'Jul')?.expense).toBe(10000);
    expect(adminScoped.find((m) => m.month === 'Jul')?.expense).toBe(3000);
    expect(pnlAll.summary.totalExpense).toBe(10000);
    expect(pnlScoped.summary.totalExpense).toBe(7000);
  });
});
