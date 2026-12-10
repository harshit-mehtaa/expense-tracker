import type { PaymentMode } from '@prisma/client';
import { prisma } from '../config/prisma';
import type { ParsedTransaction } from './importService';
import { HISTORY_LIMIT, MIN_SHARE, learnMerchantCategories, merchantKey } from './merchantMemoryService';
import { resolveCategoryForTransaction } from './categoryRuleService';
import { MAX_TAG_LENGTH, MAX_TAGS } from '../constants/tags';
import { anchorCutoff } from '../utils/financialYear';

/**
 * Merchant habits: besides its category (merchantMemoryService), what the user usually
 * does with one merchant's transactions — the payment mode, the tags, and whether they
 * mark it as a transfer, a SIP instalment or an insurance premium.
 *
 * Same principle as category memory: only a clear habit counts. A value must be on at
 * least MIN_SHARE of the merchant's recent rows of that type, and on at least
 * MIN_HABIT_COUNT of them (one row is a coincidence, not a habit).
 *
 * Cash is never learned as a payment mode: a CASH row is moved onto the cash account
 * (createTransaction), so a wrong guess would quietly move money.
 */
export const MIN_HABIT_COUNT = 2;

export interface Habit<T> {
  value: T;
  /** Rows of this merchant with this value, and rows of this merchant in all. */
  count: number;
  total: number;
}

export interface MerchantHabits {
  paymentMode: Habit<PaymentMode> | null;
  tags: Habit<string>[];
  /** The other account of a transfer: where the money went (EXPENSE) or came from (INCOME). */
  transferAccountId: Habit<string> | null;
  sipId: Habit<string> | null;
  insurancePolicyId: Habit<string> | null;
}

/** The value most rows share, if it is a clear habit. A tie goes to the most recent. */
function leader<T>(values: Array<T | null | undefined>, total: number): Habit<T> | null {
  const counts = new Map<T, number>();
  for (const v of values) if (v !== null && v !== undefined) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: Habit<T> | null = null;
  // Map keeps first-insertion order and rows are newest first, so `>` keeps the newer on a tie.
  for (const [value, count] of counts) if (!best || count > best.count) best = { value, count, total };
  return best && best.count >= MIN_HABIT_COUNT && best.count / total >= MIN_SHARE ? best : null;
}

const normalTag = (t: string) => t.trim().toLowerCase();

/**
 * Tags on a clear share of the rows, compared case-insensitively, shown as most recently
 * written. A row abstains on a tag the app filled in itself (learnedTags): it neither
 * votes for it nor counts against it. So a learned tag never reinforces itself, and its
 * own copies do not dilute the user's habit either (which would switch it off and on).
 */
function tagHabits(rows: Array<{ tags: string[]; learnedTags: string[] }>): Habit<string>[] {
  const spelling = new Map<string, string>();
  const tagCounts = new Map<string, number>();
  const abstained = new Map<string, number>();
  for (const r of rows) {
    const learned = new Set(r.learnedTags.map(normalTag));
    for (const t of learned) abstained.set(t, (abstained.get(t) ?? 0) + 1);
    // A tag too long to be written today (older data) is not passed on.
    for (const t of new Set(r.tags.map(normalTag).filter((t) => t && t.length <= MAX_TAG_LENGTH && !learned.has(t)))) {
      tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
    for (const t of r.tags) {
      if (normalTag(t) && !learned.has(normalTag(t)) && !spelling.has(normalTag(t))) spelling.set(normalTag(t), t.trim());
    }
  }
  return [...tagCounts]
    .map(([t, count]) => ({ t, count, total: rows.length - (abstained.get(t) ?? 0) }))
    .filter(({ count, total }) => count >= MIN_HABIT_COUNT && count / total >= MIN_SHARE)
    .sort((a, b) => b.count - a.count)
    .slice(0, MAX_TAGS)
    .map(({ t, count, total }) => ({ value: spelling.get(t)!, count, total }));
}

/**
 * What the user usually does with this merchant's transactions of this type. Null when
 * the description has no merchant identity or the merchant has no history.
 */
export async function learnMerchantHabits(
  userId: string,
  type: 'INCOME' | 'EXPENSE',
  description: string,
  /** A row to leave out of the history: the one a suggestion is being made for. */
  excludeId?: string,
): Promise<MerchantHabits | null> {
  const key = merchantKey(description);
  if (!key) return null;

  const history = await prisma.transaction.findMany({
    where: { userId, deletedAt: null, type, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: {
      id: true, description: true, paymentMode: true, tags: true, learnedTags: true, transferPairId: true,
      sipId: true, insurancePolicyId: true, bankAccount: { select: { isCashAccount: true } },
    },
    orderBy: { date: 'desc' },
    take: HISTORY_LIMIT,
  });
  const rows = history.filter((h) => merchantKey(h.description) === key);
  if (rows.length === 0) return null;
  const total = rows.length;

  // Counted with CASH included, so a merchant mostly paid in cash never yields its
  // minority mode; then a CASH leader is dropped rather than suggested.
  const mode = leader(rows.map((r) => r.paymentMode), total);

  const tags = tagHabits(rows);

  // Only legs on a real account vote: the leg on the cash account of an imported cash
  // withdrawal or deposit would name the bank account as its own counterpart. The bank
  // leg does vote, for the cash account, so an ATM merchant suggests "to Cash".
  const pairs = rows.filter((r) => r.transferPairId && !r.bankAccount?.isCashAccount);
  let transferAccountId: Habit<string> | null = null;
  if (pairs.length >= MIN_HABIT_COUNT) {
    const others = await prisma.transaction.findMany({
      where: {
        transferPairId: { in: pairs.map((r) => r.transferPairId!) },
        id: { notIn: pairs.map((r) => r.id) },
        deletedAt: null,
      },
      select: { transferPairId: true, bankAccountId: true },
    });
    const otherAccount = new Map(others.map((o) => [o.transferPairId, o.bankAccountId]));
    transferAccountId = leader(pairs.map((r) => otherAccount.get(r.transferPairId)), total);
  }

  return {
    paymentMode: mode && mode.value !== 'CASH' ? mode : null,
    tags,
    transferAccountId,
    sipId: leader(rows.map((r) => r.sipId), total),
    insurancePolicyId: leader(rows.map((r) => r.insurancePolicyId), total),
  };
}

export interface NewTransactionSuggestion {
  categoryId: string | null;
  /** 'rule': a category rule matched; 'memory': learned from this merchant's history. */
  categorySource: 'rule' | 'memory' | null;
  paymentMode: PaymentMode | null;
  tags: string[];
}

const NOTHING: NewTransactionSuggestion = { categoryId: null, categorySource: null, paymentMode: null, tags: [] };

/**
 * What to fill in on a transaction being added by hand. Rules decide the category first
 * (exactly what createTransaction would apply), memory only when none matches. A merchant
 * that is usually a transfer, SIP or premium gets no remembered category: those rows
 * carry none, so the few categorized ones would be a misleading minority.
 */
export async function suggestForNewTransaction(
  userId: string,
  tx: { type: 'INCOME' | 'EXPENSE'; description: string },
): Promise<NewTransactionSuggestion> {
  const [ruleCategory, habits] = await Promise.all([
    resolveCategoryForTransaction(userId, tx),
    learnMerchantHabits(userId, tx.type, tx.description),
  ]);
  let categoryId = ruleCategory ?? null;
  let categorySource: NewTransactionSuggestion['categorySource'] = categoryId ? 'rule' : null;
  const linkedHabit = habits && (habits.transferAccountId || habits.sipId || habits.insurancePolicyId);
  if (!categoryId && !linkedHabit) {
    const key = merchantKey(tx.description);
    const learned = key ? (await learnMerchantCategories(userId)).get(`${tx.type}|${key}`) : undefined;
    if (learned) {
      categoryId = learned.categoryId;
      categorySource = 'memory';
    }
  }
  if (!habits) return { ...NOTHING, categoryId, categorySource };
  return {
    categoryId,
    categorySource,
    paymentMode: habits.paymentMode?.value ?? null,
    tags: habits.tags.map((t) => t.value),
  };
}

/**
 * Statement import: each row takes the tags the user clearly gives its merchant. One
 * history scan for the whole statement. Tags only: a learned payment mode is not applied
 * here, since a CASH mode would turn the row into a cash withdrawal (persistParsedStatement).
 */
export async function applyMerchantTags(
  userId: string,
  transactions: ParsedTransaction[],
): Promise<{ transactions: ParsedTransaction[]; appliedCount: number }> {
  const keys = transactions.map((tx) => merchantKey(tx.description));
  if (keys.every((k) => k === null)) return { transactions, appliedCount: 0 };

  const history = await prisma.transaction.findMany({
    where: { userId, deletedAt: null, type: { in: ['INCOME', 'EXPENSE'] } },
    select: { description: true, type: true, tags: true, learnedTags: true },
    orderBy: { date: 'desc' },
    take: HISTORY_LIMIT,
  });
  const byMerchant = new Map<string, Array<{ tags: string[]; learnedTags: string[] }>>();
  for (const h of history) {
    const key = merchantKey(h.description);
    if (!key) continue;
    const k = `${h.type}|${key}`;
    const list = byMerchant.get(k);
    if (list) list.push(h);
    else byMerchant.set(k, [h]);
  }
  const learned = new Map<string, string[]>();
  for (const [k, rows] of byMerchant) {
    const tags = tagHabits(rows).map((t) => t.value);
    if (tags.length > 0) learned.set(k, tags);
  }

  let appliedCount = 0;
  const out = transactions.map((tx, i) => {
    const tags = keys[i] ? learned.get(`${tx.type}|${keys[i]}`) : undefined;
    if (!tags) return tx;
    appliedCount += 1;
    // Marked as learned: stored as learnedTags, so these copies never vote.
    return { ...tx, tags, learnedTags: tags };
  });
  return { transactions: out, appliedCount };
}

/** The row a link suggestion is for, as getTransactionById loads it (access already checked). */
export interface LinkableTransaction {
  id: string;
  userId: string;
  date: Date;
  type: string;
  description: string;
  bankAccountId: string | null;
  transferPairId: string | null;
  sipId: string | null;
  sipTransactionId: string | null;
  insurancePolicyId: string | null;
  loanId: string | null;
  subscriptionId: string | null;
  refundForTransactionId: string | null;
  refunds: unknown[];
}

export interface LinkSuggestion {
  /** Mark as transfer: the other account (INCOME: where the money came from). */
  transfer: { accountId: string; count: number; total: number } | null;
  sip: { sipId: string; count: number; total: number } | null;
  policy: { insurancePolicyId: string; count: number; total: number } | null;
}

const NO_LINKS: LinkSuggestion = { transfer: null, sip: null, policy: null };

/**
 * What the "Mark as transfer", "Mark as SIP" and "Link policy" dialogs should offer
 * first for this row, from what the owner did with the merchant before (this row left
 * out). Each one is offered only when that dialog's save would accept it: the checks of
 * convertTransactionToTransfer (including the account's opening-balance date),
 * convertTransactionToSIP and updateTransactionInsurancePolicyLink. Stricter still, it
 * offers only a live target: an active account, an ACTIVE SIP, a policy not ended by the
 * row's date; and nothing for a row linked to a loan or subscription, which the
 * conversion would unlink.
 */
export async function suggestLinksForTransaction(tx: LinkableTransaction): Promise<LinkSuggestion> {
  if (tx.type !== 'INCOME' && tx.type !== 'EXPENSE') return NO_LINKS;
  if (tx.refundForTransactionId || tx.refunds.length > 0) return NO_LINKS;
  const unlinked = !tx.transferPairId && !tx.sipId && !tx.sipTransactionId && !tx.insurancePolicyId
    && !tx.loanId && !tx.subscriptionId;
  if (!unlinked) return NO_LINKS;

  const habits = await learnMerchantHabits(tx.userId, tx.type, tx.description, tx.id);
  if (!habits) return NO_LINKS;
  const isExpense = tx.type === 'EXPENSE';

  const [account, sip, policy] = await Promise.all([
    habits.transferAccountId && tx.bankAccountId && habits.transferAccountId.value !== tx.bankAccountId
      ? prisma.bankAccount.findFirst({
        where: { id: habits.transferAccountId.value, userId: tx.userId, isActive: true },
        select: { id: true, openingBalanceDate: true },
      })
      : null,
    isExpense && habits.sipId
      ? prisma.sIP.findFirst({
        where: { id: habits.sipId.value, userId: tx.userId, status: 'ACTIVE' },
        select: { id: true, bankAccountId: true },
      })
      : null,
    isExpense && habits.insurancePolicyId
      ? prisma.insurancePolicy.findFirst({
        where: {
          id: habits.insurancePolicyId.value,
          userId: tx.userId,
          OR: [{ endDate: null }, { endDate: { gte: tx.date } }],
        },
        select: { id: true },
      })
      : null,
  ]);

  // The save refuses a transfer dated on or before the other account's opening balance.
  const cutoff = account ? anchorCutoff(account.openingBalanceDate) : null;
  const accountFits = account && !(cutoff && tx.date <= cutoff);
  const sipFits = sip && (!sip.bankAccountId || sip.bankAccountId === tx.bankAccountId);
  return {
    transfer: accountFits && habits.transferAccountId
      ? { accountId: account.id, count: habits.transferAccountId.count, total: habits.transferAccountId.total }
      : null,
    sip: sipFits && habits.sipId ? { sipId: sip.id, count: habits.sipId.count, total: habits.sipId.total } : null,
    policy: policy && habits.insurancePolicyId
      ? { insurancePolicyId: policy.id, count: habits.insurancePolicyId.count, total: habits.insurancePolicyId.total }
      : null,
  };
}
