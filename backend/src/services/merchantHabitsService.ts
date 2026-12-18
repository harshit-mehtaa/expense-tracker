import { Prisma, type PaymentMode } from '@prisma/client';
import { prisma } from '../config/prisma';
import type { ParsedTransaction } from './importService';
import { HISTORY_LIMIT, MIN_SHARE, learnMerchantCategories, merchantKey } from './merchantMemoryService';
import { resolveCategoryForTransaction } from './categoryRuleService';
import { MAX_TAG_LENGTH, MAX_TAGS } from '../constants/tags';
import { anchorCutoff } from '../utils/financialYear';
import {
  ASSET_LINKS, ASSET_LINK_SELECT, assetLinkOf, type AssetLinkFields, type AssetLinkKind,
} from '../utils/transactionLinks';

function holdingKey(row: AssetLinkFields): string | null {
  const kind = assetLinkOf(row);
  return kind ? `${kind}:${row[ASSET_LINKS[kind].column]}` : null;
}

function parseHoldingKey(key: string): { kind: AssetLinkKind; id: string } {
  const sep = key.indexOf(':');
  return { kind: key.slice(0, sep) as AssetLinkKind, id: key.slice(sep + 1) };
}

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

export interface Vote { value: string; date: Date }

export interface MerchantHabits {
  paymentMode: Habit<PaymentMode> | null;
  tags: Habit<string>[];
  /** The other account of a transfer: where the money went (EXPENSE) or came from (INCOME). */
  transferAccountId: Habit<string> | null;
  /** True when a clear share of this merchant's rows are transfers (paired or one-sided). */
  hasTransferHabit: boolean;
  sipId: Habit<string> | null;
  insurancePolicyId: Habit<string> | null;
  /** `KIND:id` of the holding this merchant's expenses usually pay into. */
  assetKey: Habit<string> | null;
  /** Rows of this merchant of this type. */
  total: number;
  /** Every link the merchant's rows carry, with the row's date, newest first, for choosing among several. */
  votes: { transfer: Vote[]; sip: Vote[]; policy: Vote[]; asset: Vote[] };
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
      id: true, date: true, description: true, paymentMode: true, tags: true, learnedTags: true, transferPairId: true,
      sipId: true, insurancePolicyId: true, ...ASSET_LINK_SELECT, bankAccount: { select: { isCashAccount: true } },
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
  let transferVotes: Vote[] = [];
  // Even one earlier transfer is read: with the card number in the description it is
  // enough to choose by (suggestLinksForTransaction).
  if (pairs.length > 0) {
    const others = await prisma.transaction.findMany({
      where: {
        transferPairId: { in: pairs.map((r) => r.transferPairId!) },
        id: { notIn: pairs.map((r) => r.id) },
        deletedAt: null,
      },
      select: { transferPairId: true, bankAccountId: true },
    });
    const otherAccount = new Map(others.map((o) => [o.transferPairId, o.bankAccountId]));
    const accounts = pairs.map((r) => otherAccount.get(r.transferPairId));
    transferAccountId = leader(accounts, total);
    transferVotes = pairs.flatMap((r, i) => (accounts[i] ? [{ value: accounts[i]!, date: r.date }] : []));
  }
  const present = (pick: (r: (typeof rows)[number]) => string | null) =>
    rows.flatMap((r) => (pick(r) ? [{ value: pick(r)!, date: r.date }] : []));

  return {
    paymentMode: mode && mode.value !== 'CASH' ? mode : null,
    tags,
    transferAccountId,
    hasTransferHabit: Boolean(leader(rows.map((r) => (r.transferPairId ? 'TRANSFER' : null)), total)),
    sipId: leader(rows.map((r) => r.sipId), total),
    insurancePolicyId: leader(rows.map((r) => r.insurancePolicyId), total),
    assetKey: leader(rows.map(holdingKey), total),
    total,
    votes: {
      transfer: transferVotes,
      sip: present((r) => r.sipId),
      policy: present((r) => r.insurancePolicyId),
      asset: present(holdingKey),
    },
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
  const linkedHabit = habits && (habits.hasTransferHabit || habits.sipId || habits.insurancePolicyId || habits.assetKey);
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
  amount: Prisma.Decimal | string | number;
  bankAccountId: string | null;
  transferPairId: string | null;
  sipId: string | null;
  sipTransactionId: string | null;
  insurancePolicyId: string | null;
  loanId: string | null;
  subscriptionId: string | null;
  advanceTaxFy?: string | null;
  refundForTransactionId: string | null;
  /** The holding columns (investmentId, fixedDepositId, …): a payment into one is linked. */
  investmentId?: string | null;
  fixedDepositId?: string | null;
  recurringDepositId?: string | null;
  goldHoldingId?: string | null;
  realEstateId?: string | null;
  refunds: unknown[];
}

/**
 * Why an option was chosen. 'evidence': the row itself points at it (the account's
 * number is in the description; the amount is the SIP's instalment or the premium).
 * 'usual': the merchant's clear habit. 'recent': the merchant's last RECENT_RUN links
 * all went to it, e.g. after switching to a new card.
 */
export type LinkReason = 'evidence' | 'usual' | 'recent';

interface Chosen { count: number; total: number; reason: LinkReason }

export interface SuggestedAssetLink extends Chosen {
  kind: AssetLinkKind;
  id: string;
}

export interface LinkSuggestion {
  /** Mark as transfer: the other account (INCOME: where the money came from). */
  transfer: (Chosen & { accountId: string }) | null;
  sip: (Chosen & { sipId: string }) | null;
  policy: (Chosen & { insurancePolicyId: string }) | null;
  asset: SuggestedAssetLink | null;
  /**
   * When nothing is clear but the merchant usually goes to one of two options: those
   * two, most used first, to mention without selecting either. Empty otherwise.
   */
  alternatives: {
    transfer: string[];
    sip: string[];
    policy: string[];
    asset: Array<{ kind: AssetLinkKind; id: string }>;
  };
}

const NO_LINKS: LinkSuggestion = {
  transfer: null, sip: null, policy: null, asset: null,
  alternatives: { transfer: [], sip: [], policy: [], asset: [] },
};

/** How many of the most recent links must agree for recency alone to choose. */
export const RECENT_RUN = 3;

/**
 * Picks among the options the merchant's rows were linked to (`votes`, newest first),
 * considering only `eligible` ones (those the dialog's save would accept):
 *   1. evidence: exactly one eligible option the row itself points at;
 *   2. usual: a clear leader (MIN_HABIT_COUNT and MIN_SHARE), with no runner-up that is
 *      itself a habit;
 *   3. recent: the last RECENT_RUN links made up to the row's own date (`recent`) all
 *      agree; a link made later, e.g. to a card opened since, says nothing about this row;
 *   4. otherwise nothing, but the two most used options if both are habits.
 * Steps 3 and 4 also need the merchant to be clearly linked at all (MIN_SHARE of rows),
 * so a shop paid by card now and then does not get a transfer offered.
 */
function choose(
  votes: string[],
  recentVotes: string[],
  total: number,
  eligible: string[],
  evidence: string[],
): { chosen: (Chosen & { id: string }) | null; alternatives: string[] } {
  const ok = new Set(eligible);
  const counts = new Map<string, number>();
  for (const v of votes) if (ok.has(v)) counts.set(v, (counts.get(v) ?? 0) + 1);
  const pick = (id: string, reason: LinkReason) => ({
    chosen: { id, count: counts.get(id)!, total, reason }, alternatives: [],
  });

  const pointedAt = evidence.filter((id) => counts.has(id));
  if (pointedAt.length === 1) return pick(pointedAt[0], 'evidence');

  // Map order is newest first and the sort is stable, so a tie goes to the newer.
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const [top, runnerUp] = ranked;
  if (top && top[1] >= MIN_HABIT_COUNT && top[1] / total >= MIN_SHARE
    && !(runnerUp && runnerUp[1] >= MIN_HABIT_COUNT)) {
    return pick(top[0], 'usual');
  }

  if (votes.length / total < MIN_SHARE) return { chosen: null, alternatives: [] };
  const recent = recentVotes.slice(0, RECENT_RUN);
  if (recent.length === RECENT_RUN && recent.every((v) => v === recent[0]) && ok.has(recent[0])) {
    return pick(recent[0], 'recent');
  }
  const habits = ranked.filter(([, count]) => count >= MIN_HABIT_COUNT).slice(0, 2).map(([id]) => id);
  return { chosen: null, alternatives: habits.length === 2 ? habits : [] };
}

// Four digits on their own are too common in a narration to mean an account: amounts
// (1234.00), years, UPI handles (PAY-1234@APL), reference numbers. They count only where
// the narration marks them as an account number: after a mask (XX1234, **1234,
// 4375XXXXXXXX1234, XXXX 1234) or a label (A/C 1234, A/C NO. 1234, CARD 1234, ENDING 1234).
const ACCOUNT_MARK = String.raw`(?:[x*]{2,} ?|\ba\/?c\.?(?: ?no\.?)? ?[:-]? ?|\bcard(?: ?no\.?)? ?[:-]? ?|\bending(?: in)? ?)`;

/** Whether the description names this account by its last four digits, masked or labelled. */
function mentionsAccount(description: string, last4: string | null): boolean {
  if (!last4 || !/^\d{4}$/.test(last4)) return false;
  return new RegExp(`${ACCOUNT_MARK}${last4}(?![0-9])`, 'i').test(description);
}

const distinct = (values: string[]) => [...new Set(values)];

/**
 * What the "Mark as transfer", "Mark as SIP" and "Link policy" dialogs should offer
 * first for this row, from what the owner did with the merchant before (this row left
 * out); see choose() for how one option is picked among several. Each option is
 * considered only when that dialog's save would accept it: the checks of
 * convertTransactionToTransfer (including the account's opening-balance date),
 * convertTransactionToSIP and updateTransactionInsurancePolicyLink. Stricter still, only
 * a live target: an active account, an ACTIVE SIP, a policy not ended by the row's date;
 * and nothing for a row linked to a loan or subscription, which the conversion would unlink.
 */
export async function suggestLinksForTransaction(tx: LinkableTransaction): Promise<LinkSuggestion> {
  if (tx.type !== 'INCOME' && tx.type !== 'EXPENSE') return NO_LINKS;
  if (tx.refundForTransactionId || tx.refunds.length > 0) return NO_LINKS;
  const unlinked = !tx.transferPairId && !tx.sipId && !tx.sipTransactionId && !tx.insurancePolicyId
    && !tx.loanId && !tx.subscriptionId && !tx.advanceTaxFy && !assetLinkOf(tx);
  if (!unlinked) return NO_LINKS;

  const habits = await learnMerchantHabits(tx.userId, tx.type, tx.description, tx.id);
  if (!habits) return NO_LINKS;
  const isExpense = tx.type === 'EXPENSE';
  const { votes, total } = habits;

  const values = (list: Vote[]) => list.map((v) => v.value);
  const upToRow = (list: Vote[]) => values(list.filter((v) => v.date <= tx.date));
  const accountIds = tx.bankAccountId ? distinct(values(votes.transfer)).filter((id) => id !== tx.bankAccountId) : [];
  const sipIds = isExpense ? distinct(values(votes.sip)) : [];
  const policyIds = isExpense ? distinct(values(votes.policy)) : [];
  // Both EXPENSE (paid in) and INCOME (capital returned) can link to a holding.
  const assetKeys = distinct(values(votes.asset));
  const byKind: Record<AssetLinkKind, string[]> = {
    INVESTMENT: [], FIXED_DEPOSIT: [], RECURRING_DEPOSIT: [], GOLD: [], REAL_ESTATE: [],
  };
  for (const key of assetKeys) {
    const parsed = parseHoldingKey(key);
    byKind[parsed.kind].push(parsed.id);
  }

  const [accounts, sips, policies, investments, fds, rds, gold, properties] = await Promise.all([
    accountIds.length > 0
      ? prisma.bankAccount.findMany({
        where: { id: { in: accountIds }, userId: tx.userId, isActive: true },
        select: { id: true, openingBalanceDate: true, accountNumberLast4: true },
      })
      : [],
    sipIds.length > 0
      ? prisma.sIP.findMany({
        where: { id: { in: sipIds }, userId: tx.userId, status: 'ACTIVE' },
        select: { id: true, bankAccountId: true, monthlyAmount: true },
      })
      : [],
    policyIds.length > 0
      ? prisma.insurancePolicy.findMany({
        where: {
          id: { in: policyIds },
          userId: tx.userId,
          OR: [{ endDate: null }, { endDate: { gte: tx.date } }],
        },
        select: { id: true, premiumAmount: true },
      })
      : [],
    byKind.INVESTMENT.length > 0
      ? prisma.investment.findMany({
        where: { id: { in: byKind.INVESTMENT }, userId: tx.userId },
        select: { id: true },
      })
      : [],
    byKind.FIXED_DEPOSIT.length > 0
      ? prisma.fixedDeposit.findMany({
        where: { id: { in: byKind.FIXED_DEPOSIT }, userId: tx.userId, status: 'ACTIVE' },
        select: { id: true, principalAmount: true },
      })
      : [],
    byKind.RECURRING_DEPOSIT.length > 0
      ? prisma.recurringDeposit.findMany({
        where: { id: { in: byKind.RECURRING_DEPOSIT }, userId: tx.userId, status: 'ACTIVE' },
        select: { id: true, monthlyInstallment: true },
      })
      : [],
    byKind.GOLD.length > 0
      ? prisma.goldHolding.findMany({
        where: { id: { in: byKind.GOLD }, userId: tx.userId, soldAt: null },
        select: { id: true },
      })
      : [],
    byKind.REAL_ESTATE.length > 0
      ? prisma.realEstate.findMany({
        where: {
          id: { in: byKind.REAL_ESTATE },
          soldAt: null,
          OR: [{ userId: tx.userId }, { owners: { some: { userId: tx.userId } } }],
        },
        select: { id: true },
      })
      : [],
  ]);

  // The save refuses a transfer dated on or before the other account's opening balance.
  const liveAccounts = accounts.filter((a) => {
    const cutoff = anchorCutoff(a.openingBalanceDate);
    return !(cutoff && tx.date <= cutoff);
  });
  const fittingSips = sips.filter((s) => !s.bankAccountId || s.bankAccountId === tx.bankAccountId);
  const amount = new Prisma.Decimal(tx.amount);
  const ids = (items: Array<{ id: string }>) => items.map((i) => i.id);

  const transfer = choose(values(votes.transfer), upToRow(votes.transfer), total, ids(liveAccounts),
    ids(liveAccounts.filter((a) => mentionsAccount(tx.description, a.accountNumberLast4))));
  // Two SIPs with the same instalment both match, which is no evidence at all.
  const sip = choose(values(votes.sip), upToRow(votes.sip), total, ids(fittingSips),
    ids(fittingSips.filter((s) => amount.equals(s.monthlyAmount))));
  const policy = choose(values(votes.policy), upToRow(votes.policy), total, ids(policies),
    ids(policies.filter((p) => amount.equals(p.premiumAmount))));
  const eligibleAssets = [
    ...investments.map((r) => `INVESTMENT:${r.id}`),
    ...fds.map((r) => `FIXED_DEPOSIT:${r.id}`),
    ...rds.map((r) => `RECURRING_DEPOSIT:${r.id}`),
    ...gold.map((r) => `GOLD:${r.id}`),
    ...properties.map((r) => `REAL_ESTATE:${r.id}`),
  ];
  const evidenceAssets = isExpense
    ? [
      ...fds.filter((r) => amount.equals(r.principalAmount)).map((r) => `FIXED_DEPOSIT:${r.id}`),
      ...rds.filter((r) => amount.equals(r.monthlyInstallment)).map((r) => `RECURRING_DEPOSIT:${r.id}`),
    ]
    : [];
  const asset = choose(values(votes.asset), upToRow(votes.asset), total, eligibleAssets, evidenceAssets);

  const why = (c: Chosen): Chosen => ({ count: c.count, total: c.total, reason: c.reason });
  return {
    transfer: transfer.chosen && { accountId: transfer.chosen.id, ...why(transfer.chosen) },
    sip: sip.chosen && { sipId: sip.chosen.id, ...why(sip.chosen) },
    policy: policy.chosen && { insurancePolicyId: policy.chosen.id, ...why(policy.chosen) },
    asset: asset.chosen && { ...parseHoldingKey(asset.chosen.id), ...why(asset.chosen) },
    alternatives: {
      transfer: transfer.alternatives,
      sip: sip.alternatives,
      policy: policy.alternatives,
      asset: asset.alternatives.map(parseHoldingKey),
    },
  };
}
