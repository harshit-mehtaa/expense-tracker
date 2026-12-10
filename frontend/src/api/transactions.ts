import api from '@/lib/api';
import { saveBlob } from '@/lib/download';

/**
 * The slim row the Home page's "Recent" card needs. Transactions.tsx keeps its own,
 * much richer fetcher (filters, cursors, SIP and refund joins). This one asks for a
 * handful of the newest rows and keeps only the fields a summary list shows.
 */
export interface RecentTransaction {
  id: string;
  description: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  date: string;
  categoryName?: string;
  accountLabel?: string;
  memberName?: string;
}

interface RawRecent {
  id: string;
  description: string;
  amount: number | string;
  type: RecentTransaction['type'];
  date: string;
  category?: { name: string } | null;
  bankAccount?: { bankName: string; accountNumberLast4?: string | null } | null;
  user?: { name: string } | null;
}

export async function fetchRecentTransactions(fy: string, targetUserId?: string, limit = 6): Promise<RecentTransaction[]> {
  const res = await api.get<{ data: RawRecent[] }>('/transactions', {
    params: { fy, limit, ...(targetUserId ? { targetUserId } : {}) },
  });
  return (res.data.data ?? []).map((tx) => ({
    id: tx.id,
    description: tx.description,
    amount: Number(tx.amount),
    type: tx.type,
    date: tx.date,
    categoryName: tx.category?.name,
    accountLabel: tx.bankAccount
      ? [tx.bankAccount.bankName, tx.bankAccount.accountNumberLast4 && `··${tx.bankAccount.accountNumberLast4}`].filter(Boolean).join(' ')
      : undefined,
    memberName: tx.user?.name,
  }));
}

/** One FY's transactions as CSV, for one member or (no targetUserId) the caller's whole scope. */
export async function downloadTransactionsCsv(fy: string, targetUserId?: string): Promise<void> {
  const res = await api.get('/transactions/export', {
    params: { fy, ...(targetUserId ? { targetUserId } : {}) },
    responseType: 'blob',
  });
  saveBlob(res.data as Blob, `transactions-${fy}.csv`);
}

/** GET /transactions/suggest (merchantHabitsService.suggestForNewTransaction). */
export interface TransactionSuggestion {
  categoryId: string | null;
  /** 'rule': a category rule matched; 'memory': learned from this merchant's history. */
  categorySource: 'rule' | 'memory' | null;
  paymentMode: string | null;
  tags: string[];
}

/** One suggested choice and how often the owner made it for this merchant. */
export interface SuggestedLink {
  count: number;
  total: number;
  /**
   * 'evidence': the row points at it (account number in the description, or the exact
   * instalment / premium amount); 'usual': the merchant's clear habit; 'recent': the
   * merchant's last few links all went to it.
   */
  reason: 'evidence' | 'usual' | 'recent';
}

/** What the transfer / SIP / policy dialogs should offer first for a row; each is null when nothing is clear. */
export interface LinkSuggestion {
  transfer: (SuggestedLink & { accountId: string }) | null;
  sip: (SuggestedLink & { sipId: string }) | null;
  policy: (SuggestedLink & { insurancePolicyId: string }) | null;
  /** When nothing is picked: the two options this merchant usually goes to (ids). Missing from older servers. */
  alternatives?: { transfer: string[]; sip: string[]; policy: string[] };
}

export async function fetchLinkSuggestion(transactionId: string): Promise<LinkSuggestion> {
  const res = await api.get<{ data: LinkSuggestion }>(`/transactions/${transactionId}/suggestion`);
  return res.data.data;
}

/** What to fill in on a transaction being added, from the owner's rules and history. */
export async function fetchTransactionSuggestion(
  description: string,
  type: 'INCOME' | 'EXPENSE',
  targetUserId?: string,
): Promise<TransactionSuggestion> {
  const res = await api.get<{ data: TransactionSuggestion }>('/transactions/suggest', {
    params: { description, type, ...(targetUserId ? { targetUserId } : {}) },
  });
  return res.data.data;
}
