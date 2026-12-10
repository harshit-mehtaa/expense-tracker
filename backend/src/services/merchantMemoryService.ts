import { prisma } from '../config/prisma';
import type { ParsedTransaction } from './importService';

/**
 * Merchant memory: an imported row that no category rule matched takes the category
 * this user has already given the same merchant. Every manual categorization is
 * therefore "remembered", with no extra table and nothing extra to manage; a rule, when
 * one matches, still wins.
 *
 * It only guesses when the past is clear: the leading category must cover at least
 * MIN_SHARE of that merchant's history. A merchant split across categories (Amazon:
 * Shopping vs Groceries) stays uncategorized rather than being sorted wrongly.
 */

/** How much history to learn from: recent enough to follow a re-categorization, bounded
 *  so one import never scans an unbounded table. */
export const HISTORY_LIMIT = 5000;
export const MIN_SHARE = 0.6;

// Channel and routing words that appear on every narration of a kind, regardless of who
// was paid. Stripped so "UPI/DR/123/SWIGGY" and "UPI/DR/456/SWIGGY" share a key. Kept
// short on purpose: a word wrongly listed here could merge two merchants, while a word
// wrongly left out only costs a match.
const NOISE = new Set([
  'upi', 'dr', 'cr', 'neft', 'imps', 'rtgs', 'pos', 'nach', 'ach', 'ecs', 'txn', 'trxn', 'ref', 'refno',
  'payment', 'pay', 'paid', 'transfer', 'trf', 'to', 'from', 'by', 'via', 'the', 'for', 'and', 'ltd', 'pvt',
  'debit', 'credit', 'card', 'purchase', 'mob', 'inb', 'ib', 'bil', 'onl',
]);

/**
 * The merchant part of a bank narration: lower-cased letter words, minus channel noise
 * and reference numbers (digits never survive). Null when too little is left to be a
 * reliable identity, so two vague narrations never get matched to each other.
 */
export function merchantKey(description: string): string | null {
  const words = description
    .toLowerCase()
    .split(/[^a-z]+/)
    // `/^x+$/`: masked card numbers (4021XXXX) differ per card, not per merchant.
    .filter((w) => w.length >= 2 && !NOISE.has(w) && !/^x+$/.test(w));
  const key = [...new Set(words)].join(' ');
  return key.replace(/ /g, '').length >= 4 ? key : null;
}

type Row = ParsedTransaction & { categoryId?: string };

/** What history teaches about one merchant: the category it settles on and how clearly. */
export interface LearnedCategory {
  type: 'INCOME' | 'EXPENSE';
  merchant: string;
  categoryId: string;
  /** Past rows of this merchant in `categoryId`, and in total. */
  count: number;
  total: number;
}

/**
 * Learn the user's merchant categories from their recent history. The single source of
 * both the import-time guess and the "Learned categories" screen, so the two can never
 * disagree. Only merchants whose leading category covers MIN_SHARE are returned.
 */
export async function learnMerchantCategories(userId: string): Promise<Map<string, LearnedCategory>> {
  const history = await prisma.transaction.findMany({
    where: {
      userId,
      deletedAt: null,
      categoryId: { not: null },
      // A category the app filled from memory does not vote for itself; it counts once
      // the user changes it (updateTransaction). Filtered here, not after `take`, so
      // learned rows never crowd confirmed ones out of the window.
      categoryLearned: false,
      type: { in: ['INCOME', 'EXPENSE'] },
    },
    select: { description: true, type: true, categoryId: true, category: { select: { type: true } } },
    orderBy: { date: 'desc' },
    take: HISTORY_LIMIT,
  });

  // key -> categoryId -> count. A past row only teaches its own type, and only through a
  // category of that type (a stale cross-type category is never proposed).
  const votes = new Map<string, Map<string, number>>();
  for (const h of history) {
    if (!h.categoryId || h.category?.type !== h.type) continue;
    const key = merchantKey(h.description);
    if (!key) continue;
    const k = `${h.type}|${key}`;
    const counts = votes.get(k) ?? new Map<string, number>();
    counts.set(h.categoryId, (counts.get(h.categoryId) ?? 0) + 1);
    votes.set(k, counts);
  }

  const learned = new Map<string, LearnedCategory>();
  for (const [k, counts] of votes) {
    const total = [...counts.values()].reduce((a, b) => a + b, 0);
    const [categoryId, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (count / total < MIN_SHARE) continue;
    const [type, merchant] = k.split('|') as [LearnedCategory['type'], string];
    learned.set(k, { type, merchant, categoryId, count, total });
  }
  return learned;
}

export async function applyMerchantMemory(
  userId: string,
  transactions: Row[],
): Promise<{ transactions: Row[]; appliedCount: number }> {
  const pending = transactions.flatMap((tx, i) => {
    if (tx.categoryId) return [];
    const key = merchantKey(tx.description);
    return key ? [{ i, key: `${tx.type}|${key}` }] : [];
  });
  if (pending.length === 0) return { transactions, appliedCount: 0 };

  const learned = await learnMerchantCategories(userId);
  const out = [...transactions];
  let appliedCount = 0;
  for (const { i, key } of pending) {
    const hit = learned.get(key);
    if (hit) {
      out[i] = { ...transactions[i], categoryId: hit.categoryId, categorySource: 'memory' };
      appliedCount += 1;
    }
  }
  return { transactions: out, appliedCount };
}

function longestWord(merchant: string): string {
  return merchant.split(' ').reduce((best, w) => (w.length > best.length ? w : best), '');
}

/** How many learned merchants the screen lists, most-used first. */
export const LEARNED_LIST_LIMIT = 200;

/**
 * The "Learned categories" screen: each merchant with its category and how sure the
 * guess is. `keyword` is a starting point for turning it into a rule: the merchant's
 * longest word (the most distinctive one: "supermarts" rather than "avenue"; the first
 * on a tie), which is always a lower-case substring of the narrations it came from
 * (a KEYWORD rule matches exactly that), editable before saving.
 */
export async function listLearnedCategories(userId: string) {
  const learned = [...(await learnMerchantCategories(userId)).values()]
    .sort((a, b) => b.count - a.count || a.merchant.localeCompare(b.merchant))
    .slice(0, LEARNED_LIST_LIMIT);
  const categoryIds = [...new Set(learned.map((l) => l.categoryId))];
  const categories = categoryIds.length === 0
    ? []
    : await prisma.category.findMany({ where: { id: { in: categoryIds } }, select: { id: true, name: true } });
  const nameOf = new Map(categories.map((c) => [c.id, c.name]));
  return learned.map((l) => ({
    ...l,
    categoryName: nameOf.get(l.categoryId) ?? null,
    keyword: longestWord(l.merchant),
  }));
}
