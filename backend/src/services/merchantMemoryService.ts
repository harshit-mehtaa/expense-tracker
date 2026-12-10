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

  const history = await prisma.transaction.findMany({
    where: {
      userId,
      deletedAt: null,
      categoryId: { not: null },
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

  const decided = new Map<string, string | null>();
  const decide = (k: string): string | null => {
    if (decided.has(k)) return decided.get(k)!;
    const counts = votes.get(k);
    let choice: string | null = null;
    if (counts) {
      const total = [...counts.values()].reduce((a, b) => a + b, 0);
      const [bestId, best] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      if (best / total >= MIN_SHARE) choice = bestId;
    }
    decided.set(k, choice);
    return choice;
  };

  const out = [...transactions];
  let appliedCount = 0;
  for (const { i, key } of pending) {
    const categoryId = decide(key);
    if (categoryId) {
      out[i] = { ...transactions[i], categoryId, categorySource: 'memory' };
      appliedCount += 1;
    }
  }
  return { transactions: out, appliedCount };
}
