/**
 * Linking an expense to a holding (investment, FD, RD, gold, property), and how the other
 * link paths, refunds and category rules treat such a row.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const model = () => ({ findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), create: vi.fn() });
  const prisma = {
    transaction: { ...model(), count: vi.fn(), updateMany: vi.fn() },
    recurringRule: { count: vi.fn() },
    investment: model(),
    fixedDeposit: model(),
    recurringDeposit: model(),
    goldHolding: model(),
    realEstate: model(),
    loan: model(),
    loanPrepayment: { findUnique: vi.fn(), findMany: vi.fn() },
    insurancePolicy: model(),
    sIP: model(),
    bankAccount: { ...model(), findUniqueOrThrow: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  };
  return { default: prisma, prisma };
});
vi.mock('../services/categoryRuleService', () => ({ resolveCategoryForTransaction: vi.fn() }));
vi.mock('../services/categoryService', () => ({ assertCategoryMatchesTransactionType: vi.fn() }));

import prisma from '../config/prisma';
import { renderRawSql } from './helpers/rawSql';
import { resolveCategoryForTransaction } from '../services/categoryRuleService';
import {
  buildCsv,
  convertTransactionToSIP,
  convertTransactionToTransfer,
  countAssetLinkedPayments,
  createTransaction,
  getAssetLinkOptions,
  listAssetLinkOptions,
  linkTransactionsToAsset,
  linkTransactionsToLoan,
  prepareTransaction,
  removeTransactionAdvanceTaxLink,
  removeTransactionAssetLink,
  updateTransactionAdvanceTaxLink,
  updateTransactionAssetLink,
  updateTransactionInsurancePolicyLink,
  updateTransactionLoanLink,
  updateTransactionRefundLink,
} from '../services/transactionService';

const db = prisma as any;
const HOLDING_MODELS = ['investment', 'fixedDeposit', 'recurringDeposit', 'goldHolding', 'realEstate'];

const ROW = {
  id: 'tx-1', userId: 'u1', type: 'EXPENSE', amount: 500000, description: 'FD BOOKED', date: new Date('2026-06-01'),
  bankAccountId: 'acct-1', deletedAt: null, transferPairId: null, sipId: null, sipTransactionId: null, loanId: null,
  insurancePolicyId: null, subscriptionId: null, refundForTransactionId: null, categoryId: 'cat-1',
  investmentId: null, fixedDepositId: null, recurringDepositId: null, goldHoldingId: null, realEstateId: null,
};
const CLEARED = { investmentId: null, fixedDepositId: null, recurringDepositId: null, goldHoldingId: null, realEstateId: null };

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: any) => fn(prisma));
  db.transaction.findUnique.mockResolvedValue(ROW);
  db.transaction.count.mockResolvedValue(0);
  db.recurringRule.count.mockResolvedValue(0);
  db.transaction.update.mockImplementation(async ({ data }: any) => ({ ...ROW, ...data }));
  db.transaction.create.mockImplementation(async ({ data }: any) => ({ id: 'tx-new', ...data }));
  db.bankAccount.findFirst.mockResolvedValue({ id: 'acct-1', userId: 'u1', isActive: true });
  db.bankAccount.findUnique.mockResolvedValue({ id: 'acct-1', openingBalanceDate: null, statementBalanceDate: null });
  db.bankAccount.findUniqueOrThrow.mockResolvedValue({ id: 'acct-1', statementBalanceDate: null, statementBalance: null });
  db.bankAccount.update.mockResolvedValue({});
  db.loanPrepayment.findUnique.mockResolvedValue(null);
  db.loanPrepayment.findMany.mockResolvedValue([]);
  for (const m of HOLDING_MODELS) db[m].findFirst.mockResolvedValue({ id: `${m}-1` });
});

describe('updateTransactionAssetLink', () => {
  it.each([
    ['INVESTMENT', 'investment', 'investmentId'],
    ['FIXED_DEPOSIT', 'fixedDeposit', 'fixedDepositId'],
    ['RECURRING_DEPOSIT', 'recurringDeposit', 'recurringDepositId'],
    ['GOLD', 'goldHolding', 'goldHoldingId'],
  ] as const)('links a %s the row owner holds, clears the category, never touches the holding', async (kind, model, column) => {
    const out = await updateTransactionAssetLink('tx-1', 'u1', 'MEMBER', { kind, id: `${model}-1` });

    expect(db[model].findFirst).toHaveBeenCalledWith({ where: { id: `${model}-1`, userId: 'u1' }, select: { id: true } });
    expect(db.transaction.update).toHaveBeenCalledWith({
      where: { id: 'tx-1' },
      data: { ...CLEARED, [column]: `${model}-1`, categoryId: null, categoryLearned: false, updatedAt: expect.any(Date) },
    });
    expect(out[column]).toBe(`${model}-1`);
    // Record-only: no holding is created or changed, and the row was locked first.
    for (const m of HOLDING_MODELS) {
      expect(db[m].update).not.toHaveBeenCalled();
      expect(db[m].create).not.toHaveBeenCalled();
    }
    expect(db.$queryRaw).toHaveBeenCalled();
  });

  it('links a property the row owner owns or co-owns', async () => {
    await updateTransactionAssetLink('tx-1', 'u1', 'MEMBER', { kind: 'REAL_ESTATE', id: 'realEstate-1' });
    // A property has co-owners: locked (shared) before the row, the order an owners rewrite takes.
    expect(db.$queryRaw.mock.calls.slice(0, 2).map((call: unknown[]) => renderRawSql(call).sql)).toEqual([
      'SELECT id FROM "RealEstate" WHERE id = $1 FOR KEY SHARE',
      'SELECT id FROM "Transaction" WHERE id = $1 FOR UPDATE',
    ]);
    expect(db.realEstate.findFirst).toHaveBeenCalledWith({
      where: { id: 'realEstate-1', OR: [{ userId: 'u1' }, { owners: { some: { userId: 'u1' } } }] },
      select: { id: true },
    });
    expect(db.transaction.update.mock.calls[0][0].data.realEstateId).toBe('realEstate-1');
  });

  it('moves a row from one holding to another, dropping the old link', async () => {
    db.transaction.findUnique.mockResolvedValue({ ...ROW, investmentId: 'inv-old', categoryId: null });
    await updateTransactionAssetLink('tx-1', 'u1', 'MEMBER', { kind: 'GOLD', id: 'goldHolding-1' });
    expect(db.transaction.update.mock.calls[0][0].data).toMatchObject({ investmentId: null, goldHoldingId: 'goldHolding-1' });
  });

  it('checks the holding against the ROW owner when an admin links a member\'s row', async () => {
    db.transaction.findUnique.mockResolvedValue({ ...ROW, userId: 'member-1' });
    db.fixedDeposit.findFirst.mockResolvedValue(null);
    await expect(updateTransactionAssetLink('tx-1', 'admin', 'ADMIN', { kind: 'FIXED_DEPOSIT', id: 'fd-admin' }))
      .rejects.toThrow(/Fixed deposit not found/);
    expect(db.fixedDeposit.findFirst.mock.calls[0][0].where.userId).toBe('member-1');
    expect(db.transaction.update).not.toHaveBeenCalled();
  });

  it('refuses a missing or deleted row, and another member\'s row', async () => {
    db.transaction.findUnique.mockResolvedValueOnce(null);
    await expect(updateTransactionAssetLink('tx-x', 'u1', 'MEMBER', { kind: 'GOLD', id: 'g' })).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, deletedAt: new Date() });
    await expect(updateTransactionAssetLink('tx-1', 'u1', 'MEMBER', { kind: 'GOLD', id: 'g' })).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, userId: 'u2' });
    await expect(updateTransactionAssetLink('tx-1', 'u1', 'MEMBER', { kind: 'GOLD', id: 'g' })).rejects.toMatchObject({ statusCode: 403 });
  });

  it.each([
    [{ transferPairId: 'p' }, 0, /Transfer transactions/],
    [{ sipId: 'sip-1' }, 0, /SIP transactions/],
    [{ sipTransactionId: 'st-1' }, 0, /SIP transactions/],
    [{ loanId: 'loan-1' }, 0, /Loan-linked/],
    [{ insurancePolicyId: 'pol-1' }, 0, /Policy-linked/],
    [{ subscriptionId: 'sub-1' }, 0, /Subscription charges/],
    [{ refundForTransactionId: 'tx-0' }, 0, /Refund transactions/],
    [{ type: 'TRANSFER' }, 0, /Only expense or income/],
    [{}, 1, /with refunds/],
  ])('refuses a row that can\'t be one (%o, refunds %d)', async (patch, refunds, message) => {
    db.transaction.findUnique.mockResolvedValue({ ...ROW, ...patch });
    db.transaction.count.mockResolvedValue(refunds);
    await expect(updateTransactionAssetLink('tx-1', 'u1', 'MEMBER', { kind: 'INVESTMENT', id: 'investment-1' }))
      .rejects.toThrow(message);
    expect(db.transaction.update).not.toHaveBeenCalled();
  });

  it('allows linking an INCOME transaction (capital returned / maturity / sale) to a holding', async () => {
    db.transaction.findUnique.mockResolvedValue({ ...ROW, type: 'INCOME', categoryId: 'cat-inc' });
    const out = await updateTransactionAssetLink('tx-1', 'u1', 'MEMBER', { kind: 'FIXED_DEPOSIT', id: 'fixedDeposit-1' });
    expect(out.fixedDepositId).toBe('fixedDeposit-1');
    expect(out.categoryId).toBeNull();
  });
});

describe('removeTransactionAssetLink', () => {
  it('drops every holding link; the row is spending again', async () => {
    db.transaction.findUnique.mockResolvedValue({ ...ROW, recurringDepositId: 'rd-1', categoryId: null });
    await removeTransactionAssetLink('tx-1', 'u1', 'MEMBER');
    expect(db.transaction.update).toHaveBeenCalledWith({ where: { id: 'tx-1' }, data: { ...CLEARED, updatedAt: expect.any(Date) } });
    expect(db.$queryRaw).toHaveBeenCalled();
  });

  it('refuses a row with no holding link, a missing row and another member\'s', async () => {
    await expect(removeTransactionAssetLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/not linked to an investment/);
    db.transaction.findUnique.mockResolvedValueOnce(null);
    await expect(removeTransactionAssetLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, deletedAt: new Date() });
    await expect(removeTransactionAssetLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, userId: 'u2', goldHoldingId: 'g' });
    await expect(removeTransactionAssetLink('tx-1', 'u1', 'MEMBER')).rejects.toMatchObject({ statusCode: 403 });
    expect(db.transaction.update).not.toHaveBeenCalled();
  });
});

describe('getAssetLinkOptions', () => {
  beforeEach(() => {
    db.transaction.findUnique.mockResolvedValue({ userId: 'member-1', deletedAt: null });
    db.investment.findMany.mockResolvedValue([{ id: 'inv-1', name: 'PPF', type: 'PPF' }]);
    db.fixedDeposit.findMany.mockResolvedValue([
      { id: 'fd-old', bankName: 'SBI', principalAmount: '100000', status: 'MATURED' },
      { id: 'fd-new', bankName: 'HDFC', principalAmount: '200000', status: 'ACTIVE' },
    ]);
    db.recurringDeposit.findMany.mockResolvedValue([{ id: 'rd-1', bankName: 'SBI', monthlyInstallment: '5000', status: 'CLOSED' }]);
    db.goldHolding.findMany.mockResolvedValue([
      { id: 'g-sold', type: 'PHYSICAL', description: 'Ring', soldAt: new Date() },
      { id: 'g-1', type: 'DIGITAL', description: null, soldAt: null },
    ]);
    db.realEstate.findMany.mockResolvedValue([{ id: 're-1', propertyName: 'Flat', location: 'Pune', soldAt: null }]);
  });

  it('lists the ROW owner\'s holdings by kind, open ones first, closed ones tagged', async () => {
    const out = await getAssetLinkOptions('tx-1', 'admin', 'ADMIN');
    expect(out).toEqual({
      INVESTMENT: [{ id: 'inv-1', name: 'PPF', detail: 'PPF', closed: false }],
      FIXED_DEPOSIT: [
        { id: 'fd-new', name: 'HDFC', detail: '₹2,00,000.00 deposit', closed: false },
        { id: 'fd-old', name: 'SBI', detail: '₹1,00,000.00 deposit', closed: true },
      ],
      RECURRING_DEPOSIT: [{ id: 'rd-1', name: 'SBI', detail: '₹5,000.00 a month', closed: true }],
      GOLD: [
        { id: 'g-1', name: 'Digital gold', detail: null, closed: false },
        { id: 'g-sold', name: 'Ring', detail: 'Physical gold', closed: true },
      ],
      REAL_ESTATE: [{ id: 're-1', name: 'Flat', detail: 'Pune', closed: false }],
    });
    for (const m of ['investment', 'fixedDeposit', 'recurringDeposit', 'goldHolding']) {
      expect(db[m].findMany.mock.calls[0][0].where).toEqual({ userId: 'member-1' });
    }
    expect(db.realEstate.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ userId: 'member-1' }, { owners: { some: { userId: 'member-1' } } }],
    });
  });

  it('refuses a missing or deleted row, and another member\'s row', async () => {
    db.transaction.findUnique.mockResolvedValueOnce(null);
    await expect(getAssetLinkOptions('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ userId: 'u1', deletedAt: new Date() });
    await expect(getAssetLinkOptions('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ userId: 'u2', deletedAt: null });
    await expect(getAssetLinkOptions('tx-1', 'u1', 'MEMBER')).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('listAssetLinkOptions', () => {
  it('lists every active member\'s holdings with ownerName for an admin viewing Everyone', async () => {
    db.investment.findMany.mockResolvedValue([{ id: 'inv-1', name: 'PPF', type: 'PPF', user: { name: 'Asha' } }]);
    db.fixedDeposit.findMany.mockResolvedValue([
      { id: 'fd-1', bankName: 'HDFC', principalAmount: '100000', status: 'ACTIVE', user: { name: 'Rohan' } },
    ]);
    db.recurringDeposit.findMany.mockResolvedValue([
      { id: 'rd-1', bankName: 'SBI', monthlyInstallment: '5000', status: 'ACTIVE', user: { name: 'Asha' } },
    ]);
    db.goldHolding.findMany.mockResolvedValue([
      { id: 'g-1', type: 'SGB', description: 'SGB 2026', soldAt: null, user: { name: 'Rohan' } },
    ]);
    db.realEstate.findMany.mockResolvedValue([
      { id: 're-1', propertyName: 'Flat', location: 'Pune', soldAt: null, user: { name: 'Asha' } },
    ]);

    const out = await listAssetLinkOptions(undefined, 'ADMIN');
    expect(out.INVESTMENT).toEqual([{ id: 'inv-1', name: 'PPF', detail: 'PPF', closed: false, ownerName: 'Asha' }]);
    expect(out.FIXED_DEPOSIT[0].ownerName).toBe('Rohan');
    expect(out.RECURRING_DEPOSIT[0].ownerName).toBe('Asha');
    expect(out.GOLD[0].ownerName).toBe('Rohan');
    expect(out.REAL_ESTATE[0].ownerName).toBe('Asha');
    for (const m of ['investment', 'fixedDeposit', 'recurringDeposit', 'goldHolding', 'realEstate']) {
      expect(db[m].findMany.mock.calls[0][0].where).toEqual({ user: { isActive: true, deletedAt: null } });
    }
  });

  it('scopes to one member without ownerName, and refuses a member asking for Everyone', async () => {
    for (const m of HOLDING_MODELS) db[m].findMany.mockResolvedValue([]);
    await listAssetLinkOptions('u1', 'MEMBER');
    expect(db.investment.findMany.mock.calls[0][0].where).toEqual({ userId: 'u1' });
    expect(db.investment.findMany.mock.calls[0][0].select.user).toBeUndefined();
    expect(db.realEstate.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ userId: 'u1' }, { owners: { some: { userId: 'u1' } } }],
    });
    await expect(listAssetLinkOptions(undefined, 'MEMBER')).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('linkTransactionsToAsset (bulk)', () => {
  it.each([
    ['INVESTMENT', 'investment', 'investmentId'],
    ['FIXED_DEPOSIT', 'fixedDeposit', 'fixedDepositId'],
    ['RECURRING_DEPOSIT', 'recurringDeposit', 'recurringDepositId'],
    ['GOLD', 'goldHolding', 'goldHoldingId'],
  ] as const)('links eligible rows (and moves rows from another holding) to %s, clearing categories', async (kind, model, column) => {
    db[model].findFirst.mockResolvedValue({ id: `${model}-1`, userId: 'u1' });
    const plain = { ...ROW, id: 'tx-1' };
    const moved = { ...ROW, id: 'tx-2', investmentId: kind === 'INVESTMENT' ? 'other-inv' : 'inv-old', goldHoldingId: kind === 'INVESTMENT' ? 'g-old' : null };
    db.transaction.findMany
      .mockResolvedValueOnce([plain, moved])
      .mockResolvedValueOnce([]);

    const out = await linkTransactionsToAsset(['tx-1', 'tx-2', 'tx-1'], { kind, id: `${model}-1` }, 'u1', 'MEMBER');

    expect(out).toEqual({ linked: 2, skipped: { notFound: 0, alreadyLinked: 0, notEligible: 0, notOwned: 0 } });
    expect(renderRawSql(db.$queryRaw.mock.calls[0]).sql).toBe('SELECT id FROM "Transaction" WHERE id = ANY($1) ORDER BY id FOR UPDATE');
    expect(db.transaction.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['tx-1', 'tx-2'] } },
      data: { ...CLEARED, [column]: `${model}-1`, categoryId: null, categoryLearned: false, updatedAt: expect.any(Date) },
    });
  });

  it('locks RealEstate FOR KEY SHARE before Transaction FOR UPDATE and accepts co-owners', async () => {
    db.realEstate.findFirst.mockResolvedValue({ id: 're-1', userId: 'u1', owners: [{ userId: 'u2' }] });
    const r1 = { ...ROW, id: 'tx-1', userId: 'u1' };
    const r2 = { ...ROW, id: 'tx-2', userId: 'u2' };
    const r3 = { ...ROW, id: 'tx-3', userId: 'u3' };
    db.transaction.findMany.mockResolvedValueOnce([r1, r2, r3]).mockResolvedValueOnce([]);

    const out = await linkTransactionsToAsset(['tx-1', 'tx-2', 'tx-3'], { kind: 'REAL_ESTATE', id: 're-1' }, 'admin', 'ADMIN');

    expect(db.$queryRaw.mock.calls.slice(0, 2).map((c: unknown[]) => renderRawSql(c).sql)).toEqual([
      'SELECT id FROM "RealEstate" WHERE id = $1 FOR KEY SHARE',
      'SELECT id FROM "Transaction" WHERE id = ANY($1) ORDER BY id FOR UPDATE',
    ]);
    expect(out).toEqual({ linked: 2, skipped: { notFound: 0, alreadyLinked: 0, notEligible: 0, notOwned: 1 } });
  });

  it('prevents a MEMBER co-owner from bulk-linking another co-owner\'s rows to a shared property', async () => {
    db.realEstate.findFirst.mockResolvedValue({ id: 're-1', userId: 'u1', owners: [{ userId: 'u2' }] });
    const mine = { ...ROW, id: 'tx-1', userId: 'u2' };
    const theirs = { ...ROW, id: 'tx-2', userId: 'u1' };
    db.transaction.findMany.mockResolvedValueOnce([mine, theirs]).mockResolvedValueOnce([]);

    const out = await linkTransactionsToAsset(['tx-1', 'tx-2'], { kind: 'REAL_ESTATE', id: 're-1' }, 'u2', 'MEMBER');

    expect(out).toEqual({ linked: 1, skipped: { notFound: 1, alreadyLinked: 0, notEligible: 0, notOwned: 0 } });
    expect(db.transaction.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['tx-1'] } } }));
  });

  it('bulk-links INCOME transactions (capital returned) and clears their categoryId', async () => {
    db.fixedDeposit.findFirst.mockResolvedValue({ id: 'fd-1', userId: 'u1' });
    const maturity = { ...ROW, id: 'tx-mat', type: 'INCOME', categoryId: 'cat-inc' };
    db.transaction.findMany.mockResolvedValueOnce([maturity]).mockResolvedValueOnce([]);

    const out = await linkTransactionsToAsset(['tx-mat'], { kind: 'FIXED_DEPOSIT', id: 'fd-1' }, 'u1', 'MEMBER');

    expect(out).toEqual({ linked: 1, skipped: { notFound: 0, alreadyLinked: 0, notEligible: 0, notOwned: 0 } });
    expect(db.transaction.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['tx-mat'] } },
      data: expect.objectContaining({ ...CLEARED, fixedDepositId: 'fd-1', categoryId: null, categoryLearned: false }),
    });
  });

  it('skips missing, already-linked, ineligible (incl. refunded), and unowned rows, skipping updateMany when 0 eligible', async () => {
    db.fixedDeposit.findFirst.mockResolvedValue({ id: 'fd-1', userId: 'u1' });
    const already = { ...ROW, id: 'tx-1', fixedDepositId: 'fd-1' };
    const refundedRow = { ...ROW, id: 'tx-2' };
    const transfer = { ...ROW, id: 'tx-3', type: 'TRANSFER' };
    const otherOwner = { ...ROW, id: 'tx-4', userId: 'u2' };
    db.transaction.findMany
      .mockResolvedValueOnce([already, refundedRow, transfer, otherOwner])
      .mockResolvedValueOnce([{ refundForTransactionId: 'tx-2' }]);

    const out = await linkTransactionsToAsset(
      ['tx-1', 'tx-2', 'tx-3', 'tx-4', 'tx-missing'],
      { kind: 'FIXED_DEPOSIT', id: 'fd-1' },
      'admin',
      'ADMIN',
    );

    expect(out).toEqual({ linked: 0, skipped: { notFound: 1, alreadyLinked: 1, notEligible: 2, notOwned: 1 } });
    expect(db.transaction.updateMany).not.toHaveBeenCalled();
  });

  it('throws 404 when the holding does not exist or a MEMBER does not hold it', async () => {
    db.goldHolding.findFirst.mockResolvedValueOnce(null);
    await expect(linkTransactionsToAsset(['tx-1'], { kind: 'GOLD', id: 'g-x' }, 'admin', 'ADMIN'))
      .rejects.toThrow(/Gold holding not found/);

    db.realEstate.findFirst.mockResolvedValueOnce(null);
    await expect(linkTransactionsToAsset(['tx-1'], { kind: 'REAL_ESTATE', id: 're-x' }, 'admin', 'ADMIN'))
      .rejects.toThrow(/Property not found/);

    db.fixedDeposit.findFirst.mockResolvedValueOnce({ id: 'fd-1', userId: 'u2' });
    await expect(linkTransactionsToAsset(['tx-1'], { kind: 'FIXED_DEPOSIT', id: 'fd-1' }, 'u1', 'MEMBER'))
      .rejects.toThrow(/Fixed deposit not found/);
  });
});

describe('countAssetLinkedPayments', () => {
  it('counts live payments and recurring rules linked to the holding, for the owner', async () => {
    db.transaction.count.mockResolvedValue(3);
    db.recurringRule.count.mockResolvedValue(2);
    await expect(countAssetLinkedPayments('FIXED_DEPOSIT', 'fd-1', 'u1', 'MEMBER')).resolves.toEqual({ count: 3, recurringRuleCount: 2 });
    expect(db.fixedDeposit.findFirst.mock.calls[0][0].where).toEqual({ id: 'fd-1', userId: 'u1' });
    expect(db.transaction.count).toHaveBeenCalledWith({ where: { fixedDepositId: 'fd-1', deletedAt: null } });
    expect(db.recurringRule.count).toHaveBeenCalledWith({ where: { fixedDepositId: 'fd-1' } });
  });

  it('lets an admin ask about any holding; a member only about their own', async () => {
    db.transaction.count.mockResolvedValue(0);
    db.recurringRule.count.mockResolvedValue(1);
    await expect(countAssetLinkedPayments('GOLD', 'g-1', 'admin', 'ADMIN')).resolves.toEqual({ count: 0, recurringRuleCount: 1 });
    expect(db.goldHolding.findFirst).not.toHaveBeenCalled();
    db.goldHolding.findFirst.mockResolvedValue(null);
    await expect(countAssetLinkedPayments('GOLD', 'g-1', 'u1', 'MEMBER')).rejects.toThrow(/Gold holding not found/);
  });
});

describe('createTransaction with assetLink', () => {
  const base = {
    amount: 5000, type: 'EXPENSE', description: 'Monthly RD', date: '2026-06-01', bankAccountId: 'acct-1',
  };

  it('links an EXPENSE to an owned holding, skips category rules, and clears categoryId/categoryLearned', async () => {
    (resolveCategoryForTransaction as any).mockResolvedValue('rule-cat');
    await createTransaction('u1', {
      ...base, categoryId: 'cat-1', categoryLearned: true, assetLink: { kind: 'RECURRING_DEPOSIT', id: 'rd-1' },
    });
    expect(resolveCategoryForTransaction).not.toHaveBeenCalled();
    expect(db.transaction.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        recurringDepositId: 'recurringDeposit-1',
        categoryId: undefined,
        categoryLearned: false,
      }),
    }));
  });

  it('locks RealEstate FOR KEY SHARE before BankAccount FOR UPDATE', async () => {
    await createTransaction('u1', { ...base, assetLink: { kind: 'REAL_ESTATE', id: 're-1' } });
    expect(db.$queryRaw.mock.calls.slice(0, 2).map((c: unknown[]) => renderRawSql(c).sql)).toEqual([
      'SELECT id FROM "RealEstate" WHERE id = $1 FOR KEY SHARE',
      'SELECT id FROM "BankAccount" WHERE id = ANY($1) FOR UPDATE',
    ]);
  });

  it('allows INCOME with assetLink and refuses TRANSFER, conflicting links, and unowned holdings', async () => {
    await createTransaction('u1', { ...base, type: 'INCOME', assetLink: { kind: 'GOLD', id: 'goldHolding-1' } });
    expect(db.transaction.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ type: 'INCOME', goldHoldingId: 'goldHolding-1', categoryId: undefined }),
    }));
    await expect(createTransaction('u1', {
      ...base, type: 'TRANSFER', transferToAccountId: 'acct-2', assetLink: { kind: 'GOLD', id: 'g-1' },
    })).rejects.toThrow(/Only expense or income/);
    await expect(createTransaction('u1', { ...base, loanId: 'loan-1', assetLink: { kind: 'GOLD', id: 'g-1' } }))
      .rejects.toThrow(/cannot be linked to both/);

    db.goldHolding.findFirst.mockResolvedValueOnce(null);
    await expect(createTransaction('u1', { ...base, assetLink: { kind: 'GOLD', id: 'g-missing' } }))
      .rejects.toThrow(/Gold holding not found/);
  });
});

describe('the other link paths refuse a row paid into a holding', () => {
  const linked = { ...ROW, fixedDepositId: 'fd-1', categoryId: null };
  beforeEach(() => db.transaction.findUnique.mockResolvedValue(linked));

  it('convert to transfer (with the row locked first)', async () => {
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferToAccountId: 'acct-2' }))
      .rejects.toThrow(/Investment-linked transactions cannot be converted to transfers/);
    expect(String(db.$queryRaw.mock.calls[0][0].join('?'))).toContain('FOR UPDATE');
    expect(db.$queryRaw.mock.calls[0][1]).toBe('tx-1');
  });

  it('mark as SIP (with the row locked first)', async () => {
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Investment-linked transactions cannot be marked as SIP/);
    expect(db.$queryRaw).toHaveBeenCalled();
  });

  it('link to a policy (with the row locked first)', async () => {
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(/Investment-linked transactions cannot be linked to an insurance policy/);
    expect(db.$queryRaw).toHaveBeenCalled();
  });

  it('link to a loan, one row or in bulk', async () => {
    await expect(updateTransactionLoanLink('tx-1', 'u1', 'MEMBER', { loanId: 'loan-1' }))
      .rejects.toThrow(/Investment-linked transactions cannot be linked to a loan/);

    db.loan.findFirst.mockResolvedValue({ id: 'loan-1', userId: 'u1', owners: [] });
    db.transaction.findMany.mockImplementation(async (args: any) => (args.select?.refundForTransactionId && !args.select?.id
      ? []
      : [linked]));
    const out = await linkTransactionsToLoan(['tx-1'], 'loan-1', 'u1', 'MEMBER');
    expect(out.linked).toBe(0);
    expect(out.skipped.notEligible).toBe(1);
    // The bulk read selects the holding columns, so the check sees them.
    expect(db.transaction.findMany.mock.calls[0][0].select).toMatchObject({
      investmentId: true, fixedDepositId: true, recurringDepositId: true, goldHoldingId: true, realEstateId: true,
    });
  });
});

describe('refunds of an invested payment', () => {
  const refund = { ...ROW, id: 'tx-r', type: 'INCOME', categoryId: null };

  it.each([
    [{ sipId: 'sip-1' }],
    [{ sipTransactionId: 'st-1' }],
    [{ goldHoldingId: 'g-1' }],
  ])('are refused when linking (%o): that money was never counted as spent', async (original) => {
    db.transaction.findUnique.mockResolvedValue(refund);
    db.transaction.findFirst.mockResolvedValue({ id: 'tx-1', transferPairId: null, sipId: null, sipTransactionId: null, ...CLEARED, ...original });
    await expect(updateTransactionRefundLink('tx-r', 'u1', 'MEMBER', { refundForTransactionId: 'tx-1' }))
      .rejects.toThrow(/SIP and investment payments cannot be refunded/);
    expect(db.transaction.update).not.toHaveBeenCalled();
    // Both rows are locked in deterministic order before checks run.
    expect(renderRawSql(db.$queryRaw.mock.calls[0])).toEqual({
      sql: 'SELECT id FROM "Transaction" WHERE id = ANY($1) ORDER BY id FOR UPDATE',
      values: [['tx-1', 'tx-r']],
    });
  });

  it('refuses linking a holding-linked INCOME row as a refund', async () => {
    db.transaction.findUnique.mockResolvedValueOnce({ ...refund, fixedDepositId: 'fd-1' });
    await expect(updateTransactionRefundLink('tx-r', 'u1', 'MEMBER', { refundForTransactionId: 'tx-1' }))
      .rejects.toThrow(/Investment-linked transactions cannot be linked as refunds/);
    expect(db.transaction.update).not.toHaveBeenCalled();
  });
});

describe('prepareTransaction: category rules skip a linked payment', () => {
  const base = { amount: 100, type: 'EXPENSE', description: 'HDFC EMI', date: '2026-06-01' };
  beforeEach(() => (resolveCategoryForTransaction as any).mockResolvedValue('rule-cat'));

  it('applies no rule to a loan EMI or a premium (they need no category)', async () => {
    await expect(prepareTransaction('u1', { ...base, loanId: 'loan-1' })).resolves.toBeUndefined();
    await expect(prepareTransaction('u1', { ...base, insurancePolicyId: 'pol-1' })).resolves.toBeUndefined();
    expect(resolveCategoryForTransaction).not.toHaveBeenCalled();
  });

  it('still applies rules to a subscription charge and to a plain expense, and a chosen category wins', async () => {
    await expect(prepareTransaction('u1', { ...base, subscriptionId: 'sub-1' })).resolves.toBe('rule-cat');
    await expect(prepareTransaction('u1', base)).resolves.toBe('rule-cat');
    await expect(prepareTransaction('u1', { ...base, loanId: 'loan-1', categoryId: 'chosen' })).resolves.toBe('chosen');
  });

  it('applies rules to INCOME even when it names a loan (only an expense pays one)', async () => {
    await expect(prepareTransaction('u1', { ...base, type: 'INCOME', loanId: 'loan-1' })).resolves.toBe('rule-cat');
  });
});

describe('advance tax links (update/remove + cross-link blockers + CSV)', () => {
  it('links and unlinks an EXPENSE transaction as advance tax', async () => {
    const out = await updateTransactionAdvanceTaxLink('tx-1', 'u1', 'MEMBER', { fy: '2026-27' });
    expect(out.advanceTaxFy).toBe('2026-27');
    expect(db.transaction.update).toHaveBeenCalledWith({
      where: { id: 'tx-1' },
      data: { advanceTaxFy: '2026-27', updatedAt: expect.any(Date) },
    });

    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, advanceTaxFy: '2026-27' });
    const removed = await removeTransactionAdvanceTaxLink('tx-1', 'u1', 'MEMBER');
    expect(removed.advanceTaxFy).toBeNull();
  });

  it('refuses missing/deleted/forbidden rows, invalid FY, and unlinking when not linked', async () => {
    await expect(updateTransactionAdvanceTaxLink('tx-1', 'u1', 'MEMBER', { fy: '2026-28' })).rejects.toThrow(/Invalid financial year/);
    db.transaction.findUnique.mockResolvedValueOnce(null);
    await expect(updateTransactionAdvanceTaxLink('tx-x', 'u1', 'MEMBER', { fy: '2026-27' })).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, deletedAt: new Date() });
    await expect(updateTransactionAdvanceTaxLink('tx-1', 'u1', 'MEMBER', { fy: '2026-27' })).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, userId: 'u2' });
    await expect(updateTransactionAdvanceTaxLink('tx-1', 'u1', 'MEMBER', { fy: '2026-27' })).rejects.toMatchObject({ statusCode: 403 });

    await expect(removeTransactionAdvanceTaxLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/not linked to advance tax/);
    db.transaction.findUnique.mockResolvedValueOnce(null);
    await expect(removeTransactionAdvanceTaxLink('tx-x', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, deletedAt: new Date() });
    await expect(removeTransactionAdvanceTaxLink('tx-1', 'u1', 'MEMBER')).rejects.toThrow(/Transaction not found/);
    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, userId: 'u2', advanceTaxFy: '2026-27' });
    await expect(removeTransactionAdvanceTaxLink('tx-1', 'u1', 'MEMBER')).rejects.toMatchObject({ statusCode: 403 });
  });

  it.each([
    [{ transferPairId: 'p' }, 0, /Transfer transactions/],
    [{ sipId: 'sip-1' }, 0, /SIP transactions/],
    [{ sipTransactionId: 'st-1' }, 0, /SIP transactions/],
    [{ loanId: 'loan-1' }, 0, /Loan-linked/],
    [{ insurancePolicyId: 'pol-1' }, 0, /Policy-linked/],
    [{ subscriptionId: 'sub-1' }, 0, /Subscription charges/],
    [{ fixedDepositId: 'fd-1' }, 0, /Investment-linked/],
    [{ refundForTransactionId: 'tx-0' }, 0, /Refund transactions/],
    [{ type: 'INCOME' }, 0, /Only outgoing expense/],
    [{}, 1, /with refunds/],
  ])('refuses ineligible row for advance tax (%o, refunds %d)', async (patch, refunds, message) => {
    db.transaction.findUnique.mockResolvedValue({ ...ROW, ...patch });
    db.transaction.count.mockResolvedValue(refunds);
    await expect(updateTransactionAdvanceTaxLink('tx-1', 'u1', 'MEMBER', { fy: '2026-27' })).rejects.toThrow(message);
  });

  it('sibling link paths and refunds refuse an advance-tax-linked row', async () => {
    const adv = { ...ROW, advanceTaxFy: '2026-27' };
    db.transaction.findUnique.mockResolvedValue(adv);
    await expect(convertTransactionToTransfer('tx-1', 'u1', 'MEMBER', { transferToAccountId: 'acct-2' }))
      .rejects.toThrow(/Advance tax transactions cannot be converted to transfers/);
    await expect(convertTransactionToSIP('tx-1', 'u1', 'MEMBER', { sipId: 'sip-1' }))
      .rejects.toThrow(/Advance tax transactions cannot be marked as SIP/);
    await expect(updateTransactionInsurancePolicyLink('tx-1', 'u1', 'MEMBER', { insurancePolicyId: 'pol-1' }))
      .rejects.toThrow(/Advance tax transactions cannot be linked to an insurance policy/);
    await expect(updateTransactionLoanLink('tx-1', 'u1', 'MEMBER', { loanId: 'loan-1' }))
      .rejects.toThrow(/Advance tax transactions cannot be linked to a loan/);
    await expect(updateTransactionAssetLink('tx-1', 'u1', 'MEMBER', { kind: 'GOLD', id: 'g-1' }))
      .rejects.toThrow(/Advance tax transactions cannot be linked to an investment/);

    // Refunding an advance-tax expense is blocked
    db.transaction.findUnique.mockResolvedValueOnce({ ...ROW, id: 'tx-r', type: 'INCOME', categoryId: null });
    db.transaction.findFirst.mockResolvedValueOnce({
      id: 'tx-1', transferPairId: null, sipId: null, sipTransactionId: null, advanceTaxFy: '2026-27', ...CLEARED,
    });
    await expect(updateTransactionRefundLink('tx-r', 'u1', 'MEMBER', { refundForTransactionId: 'tx-1' }))
      .rejects.toThrow(/Advance tax transactions cannot be refunded/);
  });

  it('buildCsv labels advance-tax rows in the LinkedTo column', () => {
    const csv = buildCsv([{
      date: new Date('2026-06-15T00:00:00Z'),
      description: 'ITNS 280 Challan',
      remark: null,
      type: 'EXPENSE',
      amount: 24000,
      category: null,
      sip: null,
      insurancePolicy: null,
      refundFor: null,
      bankAccount: null,
      paymentMode: 'NETBANKING',
      tags: [],
      loan: null,
      subscription: null,
      investment: null,
      fixedDeposit: null,
      recurringDeposit: null,
      goldHolding: null,
      realEstate: null,
      investmentId: null,
      fixedDepositId: null,
      recurringDepositId: null,
      goldHoldingId: null,
      realEstateId: null,
      advanceTaxFy: '2026-27',
    } as any]);
    expect(csv).toContain('Advance tax · FY 2026-27');
  });
});
