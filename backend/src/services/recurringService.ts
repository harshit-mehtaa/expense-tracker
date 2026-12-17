import dayjs from 'dayjs';
import { PaymentMode, Prisma, RecurringFrequency, TransactionType } from '@prisma/client';
import prisma from '../config/prisma';
import { AppError } from '../utils/AppError';
import { ensureCashAccount, lockAccountsForBalanceWrite, reapplyStatementBalances } from './accountService';
import { resolveCategoryForTransaction } from './categoryRuleService';
import { assertCategoryMatchesTransactionType } from './categoryService';
import { ownerListWhere, ownerScopedWhere } from '../utils/resolveTargetUserId';
import { priceAsOf } from '../utils/subscriptionPricing';
import { anchorCutoff } from '../utils/financialYear';
import { ASSET_LINKS, assetLinkOf, type AssetLinkColumn, type AssetLinkKind } from '../utils/transactionLinks';
import { lockHoldingKeyShare } from '../utils/holderLinks';
import { findOwnedHolding } from './transactionService';

const MAX_CATCH_UP_PER_RULE = 366;

const ruleInclude = {
  category: { select: { id: true, name: true, color: true, icon: true, parentId: true, parent: { select: { id: true, name: true, icon: true, parentId: true } } } },
  bankAccount: { select: { bankName: true, accountNumberLast4: true } },
  investment: { select: { id: true, name: true } },
  fixedDeposit: { select: { id: true, bankName: true } },
  recurringDeposit: { select: { id: true, bankName: true } },
  goldHolding: { select: { id: true, type: true, description: true } },
  realEstate: { select: { id: true, propertyName: true } },
} as const;
type DueRecurringRule = Prisma.RecurringRuleGetPayload<{
  include: { subscription: { include: { prices: true } } };
}>;

function advanceDate(date: Date, frequency: RecurringFrequency): Date {
  const d = dayjs(date);
  switch (frequency) {
    case 'DAILY':     return d.add(1, 'day').toDate();
    case 'WEEKLY':    return d.add(7, 'day').toDate();
    case 'MONTHLY':   return d.add(1, 'month').toDate();
    case 'QUARTERLY': return d.add(3, 'month').toDate();
    case 'YEARLY':    return d.add(1, 'year').toDate();
  }
}

export interface CreateRecurringRuleInput {
  bankAccountId?: string;
  categoryId?: string;
  amount: number;
  type: string;
  paymentMode?: string;
  description: string;
  tags?: string[];
  gstAmount?: number;
  frequency: RecurringFrequency;
  nextRunDate?: string; // ISO date; defaults to today
  assetLink?: { kind: AssetLinkKind; id: string };
}

export async function createRecurringRule(userId: string, data: CreateRecurringRuleInput) {
  const nextRunDate = data.nextRunDate ? new Date(data.nextRunDate) : new Date();
  const baseData = {
    userId,
    frequency: data.frequency,
    nextRunDate,
    isActive: true,
    amount: data.amount,
    type: data.type as TransactionType,
    description: data.description,
    bankAccountId: data.bankAccountId ?? null,
    paymentMode: (data.paymentMode as PaymentMode | undefined) ?? null,
    tags: data.tags ?? [],
    gstAmount: data.gstAmount ?? null,
  };

  if (data.assetLink) {
    if (data.type !== 'EXPENSE') {
      throw AppError.badRequest('Only outgoing expense rules can be linked to an investment');
    }
    const { kind, id } = data.assetLink;
    return prisma.$transaction(async (tx) => {
      await lockHoldingKeyShare(tx, kind, id);
      const holding = await findOwnedHolding(tx, kind, id, userId);
      if (!holding) throw AppError.notFound(ASSET_LINKS[kind].label);
      return tx.recurringRule.create({
        data: { ...baseData, categoryId: null, [ASSET_LINKS[kind].column]: holding.id },
        include: ruleInclude,
      });
    });
  }

  // A rule's type and category can't be edited afterwards (routes/recurring.ts
  // updateRuleSchema), so checking here covers every row catch-up generates from it —
  // generation itself writes directly and must not throw mid-batch.
  if (data.categoryId) await assertCategoryMatchesTransactionType(data.categoryId, data.type);

  // One row. The spec used to be written as a Transaction as well, which put a charge
  // that never happened into the ledger and every aggregate built on it.
  return prisma.recurringRule.create({
    data: { ...baseData, categoryId: data.categoryId ?? null },
    include: ruleInclude,
  });
}

/** `userId` undefined lists the whole family, and only for an admin (see ownerListWhere). */
export async function listRecurringRules(userId: string | undefined, requesterRole: string) {
  return prisma.recurringRule.findMany({
    where: ownerListWhere(userId, requesterRole),
    include: ruleInclude,
    orderBy: { nextRunDate: 'asc' },
  });
}

/**
 * A rule owned by a Subscription must only be changed through subscriptionService.
 *
 * This is what stops the same charge having two sources of truth. Editing the rule
 * directly would move the money without touching the subscription's price history, so
 * the recorded price and the amount actually charged would silently diverge — and
 * deleting the rule would leave the subscription pointing at nothing while still
 * displaying a renewal date.
 */
function assertNotSubscriptionOwned(rule: { subscriptionId: string | null }) {
  if (rule.subscriptionId) {
    throw AppError.conflict(
      'This rule belongs to a subscription. Edit or cancel the subscription instead.',
    );
  }
}

export async function updateRecurringRule(
  ruleId: string,
  requesterId: string,
  data: Partial<{ frequency: RecurringFrequency; nextRunDate: string; isActive: boolean }>,
  requesterRole = 'MEMBER',
) {
  const rule = await prisma.recurringRule.findFirst({ where: ownerScopedWhere(ruleId, requesterId, requesterRole) });
  if (!rule) throw AppError.notFound('Recurring rule');
  assertNotSubscriptionOwned(rule);

  return prisma.recurringRule.update({
    where: { id: ruleId },
    data: {
      ...(data.frequency !== undefined && { frequency: data.frequency }),
      ...(data.nextRunDate !== undefined && { nextRunDate: new Date(data.nextRunDate) }),
      ...(data.isActive !== undefined && { isActive: data.isActive }),
    },
    include: ruleInclude,
  });
}

export async function deleteRecurringRule(ruleId: string, requesterId: string, requesterRole = 'MEMBER') {
  const rule = await prisma.recurringRule.findFirst({ where: ownerScopedWhere(ruleId, requesterId, requesterRole) });
  if (!rule) throw AppError.notFound('Recurring rule');
  assertNotSubscriptionOwned(rule);

  // A single row now — there is no ledger-visible template to clean up, and no
  // transaction wrapper needed to keep the two consistent.
  await prisma.recurringRule.delete({ where: { id: ruleId } });
}

function transactionBalanceDelta(type: string, amount: Prisma.Decimal | number): number {
  const value = Number(amount);
  return type === 'INCOME' ? value : -value;
}

async function generateRuleCatchUp(rule: DueRecurringRule, now: Date): Promise<number> {
  const subscription = rule.subscription;
  const prices = subscription
    ? subscription.prices.map((p) => ({ amount: Number(p.amount), effectiveFrom: p.effectiveFrom }))
    : [];

  let generated = 0;
  let runDate = rule.nextRunDate;
  // Cached across iterations — the resolved account (and its anchor, if any) doesn't
  // change mid-run. `undefined` = not yet resolved, `null` = resolved and has no anchor.
  let cachedAnchorCutoff: Date | null | undefined;
  // Same caching convention. Description and type are fixed per template, so the owner's
  // auto-categorization rules are consulted at most once per catch-up — and only when
  // something is actually due.
  let resolvedCategoryId: string | null | undefined;
  let linkedKind = assetLinkOf(rule);
  let linkedId = linkedKind ? rule[ASSET_LINKS[linkedKind].column] : null;

  while (runDate <= now && generated < MAX_CATCH_UP_PER_RULE) {
    const dueDate = runDate;
    const nextRunDate = advanceDate(dueDate, rule.frequency);

    // A subscription is billed at the price in effect on the DUE DATE, not today's
    // price. Without this, catching up across a price rise would repost months that
    // already happened at an amount that was never charged.
    //
    // Resolution is a pure lookup over the already-loaded history, so nothing is added
    // inside the atomic block below.
    let amount = rule.amount;
    if (subscription) {
      const resolved = priceAsOf(prices, dueDate);
      // Stop rather than guess. A subscription with no price covering this date is bad
      // data, and inventing an amount would write it silently into the ledger.
      //
      // Log rather than throw: throwing here would abort the whole run and stop every
      // OTHER rule this user has from generating. But it must not be silent either — a
      // subscription that quietly stops billing looks identical to one that is simply
      // not due, and nobody would notice for months.
      if (resolved === null) {
        console.error(
          '[recurring] subscription has no price covering its due date; billing stopped',
          { subscriptionId: rule.subscriptionId, ruleId: rule.id, dueDate: dueDate.toISOString() },
        );
        break;
      }
      amount = new Prisma.Decimal(resolved);
    }

    // Same gap createTransaction closes for manual entries: a CASH-paymentMode rule with
    // no linked account otherwise moves no money. Resolved outside the $transaction, like
    // the price lookup above — self-healing (provisions the cash account if missing,
    // e.g. a pre-feature user never backfilled) rather than a permanent stall.
    //
    // Log rather than throw, for the same reason as the missing-price case above: throwing
    // would abort the whole run and stop every OTHER rule this user has from generating.
    let resolvedBankAccountId = rule.bankAccountId;
    if (!resolvedBankAccountId && rule.paymentMode === PaymentMode.CASH) {
      try {
        const cashAccount = await ensureCashAccount(prisma, rule.userId);
        resolvedBankAccountId = cashAccount.id;
      } catch (err) {
        console.error(
          '[recurring] failed to resolve a cash account for a CASH-paymentMode rule; billing stopped',
          { ruleId: rule.id, userId: rule.userId, dueDate: dueDate.toISOString(), error: err instanceof Error ? err.message : err },
        );
        break;
      }
    }

    if (cachedAnchorCutoff === undefined) {
      cachedAnchorCutoff = null;
      if (resolvedBankAccountId) {
        const acct = await prisma.bankAccount.findUnique({
          where: { id: resolvedBankAccountId },
          select: { openingBalanceDate: true, statementBalanceDate: true },
        });
        // An account whose opening balance follows a statement figure takes an earlier
        // charge too: the generation below re-derives the opening balance around it.
        cachedAnchorCutoff = acct?.statementBalanceDate ? null : anchorCutoff(acct?.openingBalanceDate ?? null);
      }
    }
    // Same reasoning as the missing-price and cash-resolve-failure breaks above: a due
    // date on/before the account's opening-balance anchor can't be generated (the anchor
    // asserts everything before it is superseded), and throwing would abort every OTHER
    // rule this user has, so this rule's catch-up stops here rather than skipping ahead.
    if (cachedAnchorCutoff && dueDate <= cachedAnchorCutoff) {
      console.error(
        '[recurring] due date is on/before the account\'s opening-balance anchor; billing stopped',
        { ruleId: rule.id, userId: rule.userId, dueDate: dueDate.toISOString() },
      );
      break;
    }

    // A template without a category gets one from the owner's rules, matching what the
    // RecurringRules "apply" button does (it goes through createTransaction). Holding-linked
    // rules skip category rules: an invested payment needs no category. Resolved outside
    // the $transaction like the lookups above. A failed lookup degrades to uncategorized.
    if (resolvedCategoryId === undefined) {
      resolvedCategoryId = linkedKind ? null : rule.categoryId;
      if (!linkedKind && !resolvedCategoryId) {
        try {
          resolvedCategoryId = (await resolveCategoryForTransaction(rule.userId, {
            type: rule.type,
            description: rule.description,
          })) ?? null;
        } catch (err) {
          console.error(
            '[recurring] failed to auto-categorize a recurring rule; generating uncategorized',
            { ruleId: rule.id, userId: rule.userId, error: err instanceof Error ? err.message : err },
          );
          resolvedCategoryId = null;
        }
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      // Global lock order across the backend: Holding (KEY SHARE) -> BankAccount ->
      // RecurringRule/Transaction. Prevents deadlocks with holding deletes (ON DELETE SET NULL
      // RI trigger), writeTransactionTx, and updateRealEstate, and prevents TOCTOU P2003.
      if (linkedKind && linkedId) {
        await lockHoldingKeyShare(tx, linkedKind, linkedId);
      }
      await lockAccountsForBalanceWrite(tx, [resolvedBankAccountId]);
      const { count } = await tx.recurringRule.updateMany({
        where: {
          id: rule.id,
          isActive: true,
          nextRunDate: dueDate,
        },
        data: { nextRunDate },
      });
      if (count === 0) return false;

      let holdingLink: Partial<Record<AssetLinkColumn, string>> = {};
      if (linkedKind && linkedId) {
        const holding = await findOwnedHolding(tx, linkedKind, linkedId, rule.userId);
        if (holding) {
          holdingLink = { [ASSET_LINKS[linkedKind].column]: holding.id };
        } else {
          console.warn(
            '[recurring] linked holding is no longer owned by rule user; generating transaction unlinked',
            { ruleId: rule.id, userId: rule.userId, kind: linkedKind, holdingId: linkedId, dueDate: dueDate.toISOString() },
          );
          // Degrade once for any remaining iterations of this catch-up loop.
          linkedKind = null;
          linkedId = null;
        }
      }

      await tx.transaction.create({
        data: {
          userId: rule.userId,
          bankAccountId: resolvedBankAccountId,
          categoryId: linkedKind ? null : resolvedCategoryId,
          amount,
          type: rule.type,
          paymentMode: rule.paymentMode,
          description: rule.description,
          date: dueDate,
          tags: rule.tags,
          isRecurring: false,
          gstAmount: rule.gstAmount,
          subscriptionId: rule.subscriptionId,
          ...holdingLink,
        },
      });

      // The first real charge means the trial converted. Doing it here, inside the same
      // transaction as the charge, keeps status and money from disagreeing.
      if (subscription && subscription.status === 'TRIALING') {
        await tx.subscription.update({
          where: { id: subscription.id },
          data: { status: 'ACTIVE' },
        });
        // Update the in-memory snapshot too, or a multi-month catch-up repeats this
        // identical write once per occurrence.
        subscription.status = 'ACTIVE';
      }

      if (resolvedBankAccountId) {
        await tx.bankAccount.update({
          where: { id: resolvedBankAccountId },
          data: { currentBalance: { increment: transactionBalanceDelta(rule.type, amount) } },
        });
      }
      // A charge dated on or before the statement day is already inside the figure the
      // user entered; this keeps the balance on that day at that figure.
      await reapplyStatementBalances(tx, [{ accountId: resolvedBankAccountId, date: dueDate }]);

      return true;
    });

    if (!created) break;
    generated++;
    runDate = nextRunDate;
  }

  return generated;
}

/**
 * Generates all missed recurring transactions for a user.
 * Race-condition safe: each occurrence advances nextRunDate with an atomic
 * guard before the transaction is created, so concurrent jobs cannot duplicate.
 */
export async function generateDueRecurringTransactions(userId: string): Promise<{ generated: number }> {
  const now = new Date();

  // Find all potentially due rules (pre-filter; final guard is in the atomic update below)
  const dueRules = await prisma.recurringRule.findMany({
    where: { userId, isActive: true, nextRunDate: { lte: now } },
    include: { subscription: { include: { prices: true } } },
  });

  let generated = 0;
  for (const rule of dueRules) generated += await generateRuleCatchUp(rule, now);

  return { generated };
}

export async function generateDueRecurringTransactionsForAllUsers(): Promise<{
  generated: number;
  usersProcessed: number;
  /** Users with at least one transaction recorded, for the Activity log. */
  byUser: { userId: string; generated: number }[];
}> {
  const users = await prisma.user.findMany({
    where: { isActive: true, deletedAt: null },
    select: { id: true },
  });

  let generated = 0;
  const byUser: { userId: string; generated: number }[] = [];
  for (const user of users) {
    const result = await generateDueRecurringTransactions(user.id);
    generated += result.generated;
    if (result.generated > 0) byUser.push({ userId: user.id, generated: result.generated });
  }

  return { generated, usersProcessed: users.length, byUser };
}
