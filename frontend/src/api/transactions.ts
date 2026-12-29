import api from '@/lib/api';
import { saveBlob } from '@/lib/download';
import { describeKeptBalances, type StatementBalanceKept } from '@/api/imports';
import {
  assetLinkLabel, holdingName, type AssetLinkFields, type AssetLinkKind, type RawHoldingLinks,
} from '@/lib/assetLinks';

/** A non-category label on a recent transaction (transfer, SIP, EMI, holding, advance tax, refund, policy). */
export interface RecentBadge {
  label: string;
  tone: 'muted' | 'success' | 'caution' | 'cyan' | 'violet';
}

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
  /** The category's own colour (hex), for its chip. */
  categoryColor?: string | null;
  /** Shown in place of a category when the row is a transfer, refund, SIP, policy, EMI, advance tax, or holding payment. */
  badge?: RecentBadge;
  accountLabel?: string;
  memberName?: string;
  memberColor?: string | null;
  /** How it was paid (UPI, card, ...), when recorded. */
  paymentMode?: string | null;
  /** Moved between the family's own accounts: neither money in nor out. */
  isTransfer?: boolean;
}

interface RawRecent extends AssetLinkFields, RawHoldingLinks {
  id: string;
  description: string;
  amount: number | string;
  type: RecentTransaction['type'];
  date: string;
  category?: { name: string; color?: string | null } | null;
  bankAccount?: { bankName: string; accountNumberLast4?: string | null; accountType?: string | null } | null;
  transferCounterpartyAccount?: { accountType?: string | null } | null;
  isCreditCardBillPayment?: boolean;
  user?: { name: string; colorTag?: string | null } | null;
  paymentMode?: string | null;
  transferPairId?: string | null;
  transferExternalAccount?: string | null;
  isOneSidedTransfer?: boolean;
  refundForTransactionId?: string | null;
  sipId?: string | null;
  sipTransactionId?: string | null;
  sip?: { fundName?: string | null } | null;
  insurancePolicyId?: string | null;
  insurancePolicy?: { policyName?: string | null } | null;
  loanId?: string | null;
  loan?: { lenderName?: string | null } | null;
  isPrepaymentPayment?: boolean;
  advanceTaxFy?: string | null;
}

/** Matches Transactions.tsx's categoryPill precedence so Home's Recent table never shows "—" for linked/transfer rows. */
function recentBadge(tx: RawRecent): RecentBadge | undefined {
  if (tx.transferPairId || tx.type === 'TRANSFER') {
    const debit = tx.type === 'EXPENSE';
    if (tx.isCreditCardBillPayment) {
      return { label: `CC Bill Payment ${debit ? 'Debit' : 'Credit'}`, tone: 'muted' };
    }
    const ownIsCash = tx.bankAccount?.accountType === 'CASH';
    const counterpartyIsCash = tx.transferCounterpartyAccount?.accountType === 'CASH';
    if (!tx.isOneSidedTransfer && (ownIsCash || counterpartyIsCash)) {
      const withdrawal = debit ? counterpartyIsCash : ownIsCash;
      return { label: withdrawal ? 'Cash Withdrawal' : 'Cash Deposit', tone: 'success' };
    }
    if (tx.isOneSidedTransfer && tx.transferExternalAccount) {
      return { label: `${debit ? 'Transfer to' : 'Transfer from'} ${tx.transferExternalAccount}`, tone: 'muted' };
    }
    return { label: tx.type === 'TRANSFER' ? 'Transfer' : `Transfer ${debit ? 'Debit' : 'Credit'}`, tone: 'muted' };
  }
  if (tx.refundForTransactionId) return { label: 'Refund', tone: 'caution' };
  if (tx.sipId || tx.sipTransactionId) {
    return { label: `SIP${tx.sip?.fundName ? ` · ${tx.sip.fundName}` : ''}`, tone: 'success' };
  }
  if (tx.insurancePolicyId) {
    return { label: `Policy${tx.insurancePolicy?.policyName ? ` · ${tx.insurancePolicy.policyName}` : ''}`, tone: 'cyan' };
  }
  if (tx.loanId && tx.type === 'EXPENSE') {
    const kind = tx.isPrepaymentPayment ? 'Prepayment' : 'EMI';
    return { label: `${kind}${tx.loan?.lenderName ? ` · ${tx.loan.lenderName}` : ''}`, tone: 'violet' };
  }
  if (tx.advanceTaxFy) {
    return { label: `Advance tax · FY ${tx.advanceTaxFy}`, tone: 'violet' };
  }
  const holding = assetLinkLabel({ ...tx, holdingName: holdingName(tx) });
  if (holding) return { label: holding, tone: 'success' };
  return undefined;
}

export async function fetchRecentTransactions(fy: string, targetUserId?: string, limit = 6): Promise<RecentTransaction[]> {
  const res = await api.get<{ data: RawRecent[] }>('/transactions', {
    params: { fy, limit, ...(targetUserId ? { targetUserId } : {}) },
  });
  return (res.data.data ?? []).map((tx) => {
    const badge = recentBadge(tx);
    return {
      id: tx.id,
      description: tx.description,
      amount: Number(tx.amount),
      type: tx.type,
      date: tx.date,
      categoryName: tx.category?.name,
      categoryColor: tx.category?.color ?? null,
      ...(badge ? { badge } : {}),
      accountLabel: tx.bankAccount
        ? [tx.bankAccount.bankName, tx.bankAccount.accountNumberLast4 && `··${tx.bankAccount.accountNumberLast4}`].filter(Boolean).join(' ')
        : undefined,
      memberName: tx.user?.name,
      memberColor: tx.user?.colorTag ?? null,
      paymentMode: tx.paymentMode ?? null,
      isTransfer: tx.type === 'TRANSFER' || !!tx.transferPairId,
    };
  });
}

/** Totals for the transaction list as filtered. */
export interface TransactionSummary {
  count: number;
  /** Expenses net of their refunds. */
  spent: number;
  /** Income, refunds excluded. */
  received: number;
  /** Net spending per IST day ("YYYY-MM-DD"), days with none left out, oldest first. */
  byDay: Array<{ date: string; spent: number }>;
  /** Under a loan / SIP / policy / subscription / holding filter, what was paid to it (gross); else null. */
  paid?: number | null;
  /** Under a link filter, what was returned from it (gross INCOME, e.g. holding redemption/maturity); else null. */
  returned?: number | null;
}

/** The list's own query params minus paging (cursor, limit, sort are ignored if sent). */
export async function fetchTransactionSummary(
  params: Record<string, string | number | boolean | undefined>,
): Promise<TransactionSummary> {
  const res = await api.get<{ data: TransactionSummary }>('/transactions/summary', { params });
  return res.data.data;
}

/** What the same owner has paid this transaction's merchant over the last year. */
export interface PayeeHistory {
  /** The recognised merchant, or null when the narration is too vague (or a transfer). */
  merchant: string | null;
  thisFY: number;
  /** The last six IST months, oldest first, this month last. */
  last6Months: Array<{ month: string; total: number }>;
  /** Of the last twelve months, how many it appeared in. */
  monthsSeen: number;
  recent: Array<{ id: string; date: string; amount: number; description: string }>;
}

export async function fetchPayeeHistory(transactionId: string): Promise<PayeeHistory> {
  const res = await api.get<{ data: PayeeHistory }>(`/transactions/${encodeURIComponent(transactionId)}/payee-history`);
  return res.data.data;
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

/** One suggested holding link: kind + id + how often the owner picked it. */
export interface SuggestedAssetLink extends SuggestedLink {
  kind: AssetLinkKind;
  id: string;
}

/** What the transfer / SIP / policy / investment dialogs should offer first for a row; each is null when nothing is clear. */
export interface LinkSuggestion {
  transfer: (SuggestedLink & { accountId: string }) | null;
  sip: (SuggestedLink & { sipId: string }) | null;
  policy: (SuggestedLink & { insurancePolicyId: string }) | null;
  asset?: SuggestedAssetLink | null;
  /** When nothing is picked: the two options this merchant usually goes to. Missing from older servers. */
  alternatives?: {
    transfer: string[];
    sip: string[];
    policy: string[];
    asset?: Array<{ kind: AssetLinkKind; id: string }>;
  };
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

/** What bulk "Set account" did; mirrors the server's AssignAccountResult. */
export interface AssignAccountResult {
  assigned: number;
  /** Of `assigned`: dated on/before the account's opening balance, which already counts them. */
  supersededByAnchor: number;
  /** `duplicate`: that account already holds the same statement row. Older servers omit it. */
  skipped: { alreadyLinked: number; linked: number; otherOwner: number; notFound: number; duplicate?: number };
  /** The account's balance follows a statement figure that already includes some of these rows. Older servers omit it. */
  statementBalancesKept?: StatementBalanceKept[];
}

/** The server takes at most this many rows per request. */
export const ASSIGN_ACCOUNT_LIMIT = 500;

/** Puts rows that have no account into `bankAccountId` (all or nothing on the server). */
export async function assignAccount(ids: string[], bankAccountId: string): Promise<AssignAccountResult> {
  const res = await api.post<{ data: AssignAccountResult }>('/transactions/bulk/assign-account', { ids, bankAccountId });
  return res.data.data;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A toast for an AssignAccountResult: what moved, and why anything didn't. */
export function describeAssignResult(result: AssignAccountResult, accountName: string): {
  title: string;
  description?: string;
  variant: 'success' | 'warning';
} {
  const { skipped } = result;
  const reasons = [
    skipped.alreadyLinked > 0 && `${plural(skipped.alreadyLinked, 'already has', 'already have')} an account`,
    skipped.linked > 0 && `${plural(skipped.linked, 'is a transfer or SIP row', 'are transfer or SIP rows')}`,
    skipped.otherOwner > 0 && `${plural(skipped.otherOwner, 'belongs', 'belong')} to another member`,
    skipped.notFound > 0 && `${plural(skipped.notFound, 'no longer exists', 'no longer exist')}`,
    (skipped.duplicate ?? 0) > 0 && `${plural(skipped.duplicate ?? 0, 'is already', 'are already')} in that account (imported there too)`,
  ].filter(Boolean) as string[];
  const skippedCount = skipped.alreadyLinked + skipped.linked + skipped.otherOwner + skipped.notFound + (skipped.duplicate ?? 0);
  const notes = [
    result.supersededByAnchor > 0
      && `${plural(result.supersededByAnchor, 'row is', 'rows are')} dated on or before its opening balance, which already includes them.`,
    reasons.length > 0 && `Skipped: ${reasons.join('; ')}.`,
    describeKeptBalances(result.statementBalancesKept),
  ].filter(Boolean) as string[];
  const moved = `Set ${plural(result.assigned, 'transaction')} to ${accountName}`;
  return {
    title: skippedCount > 0 ? `${moved} · skipped ${skippedCount}` : moved,
    description: notes.length > 0 ? notes.join(' ') : undefined,
    variant: skippedCount > 0 ? 'warning' : 'success',
  };
}

// ─── Loan links ──────────────────────────────────────────────────────────────

/** What bulk "Link to loan" did; mirrors the server's LinkLoanResult. */
export interface LinkLoanResult {
  linked: number;
  skipped: {
    notFound: number; alreadyLinked: number; notEligible: number; prepayment: number; linkedElsewhere: number; loanNotOwned: number;
  };
}

/** The server takes at most this many rows per request. */
export const LINK_LOAN_LIMIT = 500;

/** Links one expense to a loan (or moves it to another). Records only: the balance stays. */
export async function linkLoan(transactionId: string, loanId: string) {
  const res = await api.put(`/transactions/${transactionId}/loan-link`, { loanId });
  return res.data.data;
}

/** One holding the link picker offers; mirrors the server's AssetLinkOption. */
export interface AssetLinkOption {
  id: string;
  name: string;
  detail: string | null;
  /** Matured, closed or sold: still linkable, listed last. */
  closed: boolean;
  /** Populated for an admin viewing Everyone so identical holdings across members stay distinct. */
  ownerName?: string;
}

/** The holdings a row can be linked to (its owner's), by kind. */
export async function fetchAssetLinkOptions(transactionId: string): Promise<Record<AssetLinkKind, AssetLinkOption[]>> {
  const res = await api.get<{ data: Record<AssetLinkKind, AssetLinkOption[]> }>(`/transactions/${transactionId}/asset-link-options`);
  return res.data.data;
}

/** The holdings the bulk picker offers for the current list scope (one member or Everyone). */
export async function fetchBulkAssetLinkOptions(targetUserId?: string): Promise<Record<AssetLinkKind, AssetLinkOption[]>> {
  const res = await api.get<{ data: Record<AssetLinkKind, AssetLinkOption[]> }>('/transactions/asset-link-options', {
    params: targetUserId ? { targetUserId } : undefined,
  });
  return res.data.data;
}

/** What bulk "Link to investment" did; mirrors the server's LinkAssetResult. */
export interface LinkAssetResult {
  linked: number;
  skipped: { notFound: number; alreadyLinked: number; notEligible: number; notOwned: number };
}

/** The server takes at most this many rows per request. */
export const LINK_ASSET_LIMIT = 500;

/** Links several expenses to one holding at once (moves from another holding are allowed). */
export async function linkAssetBulk(ids: string[], kind: AssetLinkKind, id: string): Promise<LinkAssetResult> {
  const res = await api.post<{ data: LinkAssetResult }>('/transactions/bulk/asset-link', { ids, kind, id });
  return res.data.data;
}

/** A toast for a LinkAssetResult: what was linked, and why anything wasn't. */
export function describeLinkAssetResult(result: LinkAssetResult, holdingLabel: string): {
  title: string;
  description?: string;
  variant: 'success' | 'warning';
} {
  const { skipped } = result;
  const reasons = [
    skipped.alreadyLinked > 0 && `${plural(skipped.alreadyLinked, 'is', 'are')} already linked to it`,
    skipped.notEligible > 0 && `${plural(skipped.notEligible, 'is not a plain expense or income', 'are not plain expenses or income')} (a transfer, a SIP, a loan, a premium, a subscription or a refund)`,
    skipped.notOwned > 0 && `${plural(skipped.notOwned, 'belongs', 'belong')} to a member who doesn't hold this`,
    skipped.notFound > 0 && `${plural(skipped.notFound, 'no longer exists', 'no longer exist')}`,
  ].filter(Boolean) as string[];
  const skippedCount = skipped.alreadyLinked + skipped.notEligible + skipped.notOwned + skipped.notFound;
  const linked = `Linked ${plural(result.linked, 'transaction')} to ${holdingLabel}`;
  return {
    title: skippedCount > 0 ? `${linked} · skipped ${skippedCount}` : linked,
    description: reasons.length > 0 ? `Skipped: ${reasons.join('; ')}.` : undefined,
    variant: skippedCount > 0 ? 'warning' : 'success',
  };
}

/** Link a payment to a holding: it counts as invested, and its category is cleared. */
export async function linkAsset(transactionId: string, kind: AssetLinkKind, id: string) {
  const res = await api.put(`/transactions/${transactionId}/asset-link`, { kind, id });
  return res.data.data;
}

export async function unlinkAsset(transactionId: string) {
  const res = await api.delete(`/transactions/${transactionId}/asset-link`);
  return res.data.data;
}

/** Mark an expense as an advance tax payment for an Indian FY ("YYYY-YY"). */
export async function linkAdvanceTax(transactionId: string, fy: string) {
  const res = await api.put(`/transactions/${transactionId}/advance-tax-link`, { fy });
  return res.data.data;
}

export async function unlinkAdvanceTax(transactionId: string) {
  const res = await api.delete(`/transactions/${transactionId}/advance-tax-link`);
  return res.data.data;
}

/** Removes the transfer mark from a one-sided (untracked) transfer; balances stay unchanged. */
export async function unmarkTransferLink(transactionId: string) {
  const res = await api.delete(`/transactions/${transactionId}/transfer-link`);
  return res.data.data;
}

/** How many payments and recurring rules are linked to one holding (its delete confirmation warns about them). */
export async function fetchAssetLinkCount(kind: AssetLinkKind, id: string): Promise<{ count: number; recurringRuleCount: number }> {
  const res = await api.get<{ data: { count: number; recurringRuleCount?: number } }>('/transactions/asset-link-count', { params: { kind, id } });
  return { count: res.data.data.count, recurringRuleCount: res.data.data.recurringRuleCount ?? 0 };
}

export async function unlinkLoan(transactionId: string) {
  const res = await api.delete(`/transactions/${transactionId}/loan-link`);
  return res.data.data;
}

/** Links several rows at once; the ones that can't be linked are skipped and counted. */
export async function linkLoanBulk(ids: string[], loanId: string): Promise<LinkLoanResult> {
  const res = await api.post<{ data: LinkLoanResult }>('/transactions/bulk/loan-link', { ids, loanId });
  return res.data.data;
}

/** A toast for a LinkLoanResult: what was linked, and why anything wasn't. */
export function describeLinkLoanResult(result: LinkLoanResult, loanName: string): {
  title: string;
  description?: string;
  variant: 'success' | 'warning';
} {
  const { skipped } = result;
  const reasons = [
    skipped.alreadyLinked > 0 && `${plural(skipped.alreadyLinked, 'is', 'are')} already linked to it`,
    skipped.notEligible > 0 && `${plural(skipped.notEligible, 'is not a plain expense', 'are not plain expenses')} (income, a transfer, a SIP, a premium, a subscription or a refund)`,
    skipped.prepayment > 0 && `${plural(skipped.prepayment, 'pays', 'pay')} a prepayment on another loan`,
    skipped.linkedElsewhere > 0 && `${plural(skipped.linkedElsewhere, 'is', 'are')} linked to another loan (change those one at a time)`,
    skipped.loanNotOwned > 0 && `${plural(skipped.loanNotOwned, 'belongs', 'belong')} to a member who doesn't hold this loan`,
    skipped.notFound > 0 && `${plural(skipped.notFound, 'no longer exists', 'no longer exist')}`,
  ].filter(Boolean) as string[];
  const skippedCount = skipped.alreadyLinked + skipped.notEligible + skipped.prepayment + skipped.linkedElsewhere
    + skipped.loanNotOwned + skipped.notFound;
  const linked = `Linked ${plural(result.linked, 'transaction')} to ${loanName}`;
  return {
    title: skippedCount > 0 ? `${linked} · skipped ${skippedCount}` : linked,
    description: reasons.length > 0 ? `Skipped: ${reasons.join('; ')}.` : undefined,
    variant: skippedCount > 0 ? 'warning' : 'success',
  };
}
