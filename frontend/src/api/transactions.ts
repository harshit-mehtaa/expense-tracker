import api from '@/lib/api';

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
