import { TransactionType } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';
import prisma from '../src/config/prisma';
import {
  createFixedDeposit,
  createGoldHolding,
  createInvestment,
  createRealEstate,
  createRecurringDeposit,
  createRecurringRule,
  createSIP,
  createSubscription,
  createTransaction,
  createUser,
  truncateAllTables,
  withRealTenant,
} from './helpers';

describe('Postgres holding link constraints & cascades', () => {
  beforeEach(async () => {
    await truncateAllTables();
  });

  describe('CHECK transaction_one_link', () => {
    it('accepts a single holding link for each of the 5 holding columns', async () => {
      const user = await createUser();
      const [inv, fd, rd, gold, prop] = await Promise.all([
        createInvestment(user.id),
        createFixedDeposit(user.id),
        createRecurringDeposit(user.id),
        createGoldHolding(user.id),
        createRealEstate(user.id),
      ]);

      const [txInv, txFd, txRd, txGold, txProp] = await Promise.all([
        createTransaction(user.id, { investmentId: inv.id }),
        createTransaction(user.id, { fixedDepositId: fd.id }),
        createTransaction(user.id, { recurringDepositId: rd.id }),
        createTransaction(user.id, { goldHoldingId: gold.id }),
        createTransaction(user.id, { realEstateId: prop.id }),
      ]);

      expect(txInv.investmentId).toBe(inv.id);
      expect(txFd.fixedDepositId).toBe(fd.id);
      expect(txRd.recurringDepositId).toBe(rd.id);
      expect(txGold.goldHoldingId).toBe(gold.id);
      expect(txProp.realEstateId).toBe(prop.id);
    });

    it('allows subscriptionId alongside a holding link (subscriptions are not mutually exclusive)', async () => {
      const user = await createUser();
      const [fd, sub] = await Promise.all([
        createFixedDeposit(user.id),
        createSubscription(user.id),
      ]);

      const tx = await createTransaction(user.id, {
        fixedDepositId: fd.id,
        subscriptionId: sub.id,
      });

      expect(tx.fixedDepositId).toBe(fd.id);
      expect(tx.subscriptionId).toBe(sub.id);
    });

    it('rejects inserting a transaction with two links (FD + RD, Investment + Gold, Gold + Property, SIP + Investment)', async () => {
      const user = await createUser();
      const [inv, fd, rd, gold, prop] = await Promise.all([
        createInvestment(user.id),
        createFixedDeposit(user.id),
        createRecurringDeposit(user.id),
        createGoldHolding(user.id),
        createRealEstate(user.id),
      ]);
      const sip = await createSIP(user.id, inv.id);

      await expect(
        createTransaction(user.id, { fixedDepositId: fd.id, recurringDepositId: rd.id }),
      ).rejects.toThrow(/transaction_one_link/);

      await expect(
        createTransaction(user.id, { investmentId: inv.id, goldHoldingId: gold.id }),
      ).rejects.toThrow(/transaction_one_link/);

      await expect(
        createTransaction(user.id, { goldHoldingId: gold.id, realEstateId: prop.id }),
      ).rejects.toThrow(/transaction_one_link/);

      await expect(
        createTransaction(user.id, { sipId: sip.id, investmentId: inv.id }),
      ).rejects.toThrow(/transaction_one_link/);
    });

    it('rejects updating an already-linked transaction to set a second link', async () => {
      const user = await createUser();
      const [fd, gold] = await Promise.all([
        createFixedDeposit(user.id),
        createGoldHolding(user.id),
      ]);
      const tx = await createTransaction(user.id, { fixedDepositId: fd.id });

      await expect(
        withRealTenant(() =>
          prisma.transaction.update({
            where: { id: tx.id },
            data: { goldHoldingId: gold.id },
          }),
        ),
      ).rejects.toThrow(/transaction_one_link/);
    });

    it('allows linkTransactionsToAsset to move rows across holding kinds without violating transaction_one_link', async () => {
      const { linkTransactionsToAsset } = await import('../src/services/transactionService');
      const user = await createUser();
      const [fd, gold] = await Promise.all([
        createFixedDeposit(user.id),
        createGoldHolding(user.id),
      ]);
      const tx = await createTransaction(user.id, { fixedDepositId: fd.id });

      const result = await withRealTenant(() =>
        linkTransactionsToAsset([tx.id], { kind: 'GOLD', id: gold.id }, user.id, 'MEMBER'),
      );
      expect(result).toEqual({ linked: 1, skipped: { notFound: 0, alreadyLinked: 0, notEligible: 0, notOwned: 0 } });

      const moved = await withRealTenant(() =>
        prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } }),
      );
      expect(moved.fixedDepositId).toBeNull();
      expect(moved.goldHoldingId).toBe(gold.id);
    });
  });

  describe('ON DELETE SET NULL for all 5 holdings', () => {
    it('deletes Investment and SET NULLs Transaction.investmentId while keeping the transaction', async () => {
      const user = await createUser();
      const inv = await createInvestment(user.id);
      const tx = await createTransaction(user.id, { investmentId: inv.id, amount: 25000 });

      await withRealTenant(() => prisma.investment.delete({ where: { id: inv.id } }));

      const kept = await withRealTenant(() =>
        prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } }),
      );
      expect(kept.investmentId).toBeNull();
      expect(Number(kept.amount)).toBe(25000);
    });

    it('deletes FixedDeposit and SET NULLs Transaction.fixedDepositId while keeping the transaction', async () => {
      const user = await createUser();
      const fd = await createFixedDeposit(user.id);
      const tx = await createTransaction(user.id, { fixedDepositId: fd.id, amount: 100000 });

      await withRealTenant(() => prisma.fixedDeposit.delete({ where: { id: fd.id } }));

      const kept = await withRealTenant(() =>
        prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } }),
      );
      expect(kept.fixedDepositId).toBeNull();
      expect(Number(kept.amount)).toBe(100000);
    });

    it('deletes RecurringDeposit and SET NULLs Transaction.recurringDepositId while keeping the transaction', async () => {
      const user = await createUser();
      const rd = await createRecurringDeposit(user.id);
      const tx = await createTransaction(user.id, { recurringDepositId: rd.id, amount: 5000 });

      await withRealTenant(() => prisma.recurringDeposit.delete({ where: { id: rd.id } }));

      const kept = await withRealTenant(() =>
        prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } }),
      );
      expect(kept.recurringDepositId).toBeNull();
      expect(Number(kept.amount)).toBe(5000);
    });

    it('deletes GoldHolding and SET NULLs Transaction.goldHoldingId while keeping the transaction', async () => {
      const user = await createUser();
      const gold = await createGoldHolding(user.id);
      const tx = await createTransaction(user.id, { goldHoldingId: gold.id, amount: 65000 });

      await withRealTenant(() => prisma.goldHolding.delete({ where: { id: gold.id } }));

      const kept = await withRealTenant(() =>
        prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } }),
      );
      expect(kept.goldHoldingId).toBeNull();
      expect(Number(kept.amount)).toBe(65000);
    });

    it('deletes RealEstate and SET NULLs Transaction.realEstateId while keeping the transaction', async () => {
      const user = await createUser();
      const prop = await createRealEstate(user.id);
      const tx = await createTransaction(user.id, { realEstateId: prop.id, amount: 500000 });

      await withRealTenant(() => prisma.realEstate.delete({ where: { id: prop.id } }));

      const kept = await withRealTenant(() =>
        prisma.transaction.findUniqueOrThrow({ where: { id: tx.id } }),
      );
      expect(kept.realEstateId).toBeNull();
      expect(Number(kept.amount)).toBe(500000);
    });
  });

  describe('RecurringRule CHECK recurring_rule_one_link & 5x ON DELETE SET NULL', () => {
    it('accepts each of the 5 holding links on EXPENSE rules and rejects dual links, subscription+holding, and non-EXPENSE', async () => {
      const user = await createUser();
      const [inv, fd, rd, gold, prop, sub] = await Promise.all([
        createInvestment(user.id),
        createFixedDeposit(user.id),
        createRecurringDeposit(user.id),
        createGoldHolding(user.id),
        createRealEstate(user.id),
        createSubscription(user.id),
      ]);

      const [rInv, rFd, rRd, rGold, rProp] = await Promise.all([
        createRecurringRule(user.id, { investmentId: inv.id }),
        createRecurringRule(user.id, { fixedDepositId: fd.id }),
        createRecurringRule(user.id, { recurringDepositId: rd.id }),
        createRecurringRule(user.id, { goldHoldingId: gold.id }),
        createRecurringRule(user.id, { realEstateId: prop.id }),
      ]);
      expect(rInv.investmentId).toBe(inv.id);
      expect(rFd.fixedDepositId).toBe(fd.id);
      expect(rRd.recurringDepositId).toBe(rd.id);
      expect(rGold.goldHoldingId).toBe(gold.id);
      expect(rProp.realEstateId).toBe(prop.id);

      await expect(
        createRecurringRule(user.id, { fixedDepositId: fd.id, recurringDepositId: rd.id }),
      ).rejects.toThrow(/recurring_rule_one_link/);

      await expect(
        createRecurringRule(user.id, { subscriptionId: sub.id, investmentId: inv.id }),
      ).rejects.toThrow(/recurring_rule_one_link/);

      await expect(
        createRecurringRule(user.id, { type: TransactionType.INCOME, goldHoldingId: gold.id }),
      ).rejects.toThrow(/recurring_rule_one_link/);

      await expect(
        createRecurringRule(user.id, { type: TransactionType.TRANSFER, realEstateId: prop.id }),
      ).rejects.toThrow(/recurring_rule_one_link/);
    });

    it('SET NULLs RecurringRule holding FK on delete for all 5 holdings while preserving the rule', async () => {
      const user = await createUser();
      const [inv, fd, rd, gold, prop] = await Promise.all([
        createInvestment(user.id),
        createFixedDeposit(user.id),
        createRecurringDeposit(user.id),
        createGoldHolding(user.id),
        createRealEstate(user.id),
      ]);
      const [rInv, rFd, rRd, rGold, rProp] = await Promise.all([
        createRecurringRule(user.id, { investmentId: inv.id }),
        createRecurringRule(user.id, { fixedDepositId: fd.id }),
        createRecurringRule(user.id, { recurringDepositId: rd.id }),
        createRecurringRule(user.id, { goldHoldingId: gold.id }),
        createRecurringRule(user.id, { realEstateId: prop.id }),
      ]);

      await withRealTenant(async () => {
        await prisma.investment.delete({ where: { id: inv.id } });
        await prisma.fixedDeposit.delete({ where: { id: fd.id } });
        await prisma.recurringDeposit.delete({ where: { id: rd.id } });
        await prisma.goldHolding.delete({ where: { id: gold.id } });
        await prisma.realEstate.delete({ where: { id: prop.id } });
      });

      const kept = await withRealTenant(() =>
        Promise.all([
          prisma.recurringRule.findUniqueOrThrow({ where: { id: rInv.id } }),
          prisma.recurringRule.findUniqueOrThrow({ where: { id: rFd.id } }),
          prisma.recurringRule.findUniqueOrThrow({ where: { id: rRd.id } }),
          prisma.recurringRule.findUniqueOrThrow({ where: { id: rGold.id } }),
          prisma.recurringRule.findUniqueOrThrow({ where: { id: rProp.id } }),
        ]),
      );
      expect(kept[0].investmentId).toBeNull();
      expect(kept[1].fixedDepositId).toBeNull();
      expect(kept[2].recurringDepositId).toBeNull();
      expect(kept[3].goldHoldingId).toBeNull();
      expect(kept[4].realEstateId).toBeNull();
    });
  });

  describe('Transaction CHECK transaction_advance_tax_link & updated transaction_one_link', () => {
    it('accepts a valid EXPENSE advanceTaxFy and rejects invalid format, non-EXPENSE, transfer/refund, and dual links', async () => {
      const user = await createUser();
      const fd = await createFixedDeposit(user.id);

      const ok = await createTransaction(user.id, { advanceTaxFy: '2026-27', amount: 24000 });
      expect(ok.advanceTaxFy).toBe('2026-27');

      await expect(
        createTransaction(user.id, { advanceTaxFy: 'bad-fy' }),
      ).rejects.toThrow(/transaction_advance_tax_link/);

      await expect(
        createTransaction(user.id, { type: TransactionType.INCOME, advanceTaxFy: '2026-27' }),
      ).rejects.toThrow(/transaction_advance_tax_link/);

      await expect(
        createTransaction(user.id, { transferPairId: 'pair-1', advanceTaxFy: '2026-27' }),
      ).rejects.toThrow(/transaction_advance_tax_link/);

      await expect(
        createTransaction(user.id, { refundForTransactionId: ok.id, advanceTaxFy: '2026-27' }),
      ).rejects.toThrow(/transaction_advance_tax_link/);

      await expect(
        createTransaction(user.id, { fixedDepositId: fd.id, advanceTaxFy: '2026-27' }),
      ).rejects.toThrow(/transaction_one_link/);
    });
  });
});
