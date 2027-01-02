import { useState, useRef, useEffect, useMemo } from 'react';
import { useQuery, useInfiniteQuery, useMutation, useQueryClient, useIsMutating, keepPreviousData } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useFY } from '@/contexts/FYContext';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { EmptyState } from '@/components/shared/EmptyState';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { Search, Receipt, ReceiptText, Landmark, X, Download, Trash2, SlidersHorizontal, ChevronDown, Repeat, TrendingUp, Shield, Undo2, CreditCard, PiggyBank, Smartphone, Globe, Building2, Zap, Banknote, FileText, Calendar, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import api from '@/lib/api';
import { useOutsideDismiss } from '@/hooks/useOutsideDismiss';
import { MAX_DOCUMENT_BYTES, fileTooLargeMessage } from '@/lib/uploadLimits';
import { formatDate, formatNextOccurrence } from '@/lib/dateFormat';
import { useDebounced } from '@/hooks/useDebounced';
import { investmentsApi } from '@/api/investments';
import { insuranceApi, type InsurancePolicy } from '@/api/insurance';
import { cn } from '@/lib/utils';
import { CategoryIcon } from '@/components/shared/CategoryIcon';
import { getCategoryPath, type CategoryLike, toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { describeKeptBalances, keptBalanceToast } from '@/api/imports';
import { useBudgetsVsActuals } from '@/hooks/useBudgetsVsActuals';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { OwnDataNote } from '@/components/shared/OwnDataNote';
import { PageTabs, tabPanelProps, usePanelId } from '@/components/shared/PageTabs';
import RecurringRulesPage from '@/pages/transactions/RecurringRules';
import SubscriptionsPage from '@/pages/subscriptions/Subscriptions';
import { formatINR, roundINR } from '@/lib/indianFormat';
import { buildMemberColorMap } from '@/lib/memberAvatar';
import { PAYMENT_MODES, PAYMENT_MODE_LABELS, paymentModeLabel, type PaymentMode } from '@/lib/paymentModes';
import { formatAccountOption } from '@/lib/accountFormat';
import { fyOfMonth, getCurrentFY, getISTDateKey, getISTMonthKey } from '@/lib/financialYear';
import { invalidateFinancialReports, invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { useCategories, useAccounts, useLoans } from '@/hooks/useTransactionFormOptions';
import { AddTransactionModal } from '@/components/transactions/AddTransactionModal';
import { TransactionStats, dailySpendQuery, useUncategorizedCount } from '@/components/transactions/TransactionStats';
import { LINK_KINDS, type LinkParam } from '@/components/reports/LinkedPayments';
import { DailySpendStrip } from '@/components/transactions/DailySpendStrip';
import { Amount } from '@/components/home/homeParts';
import { ChipGroup } from '@/components/shared/Controls';
import { fetchTransactionSummary } from '@/api/transactions';
import { fetchRecurringRules } from '@/api/recurring';
import { subscriptionsApi } from '@/api/subscriptions';
import {
  ASSIGN_ACCOUNT_LIMIT, assignAccount, describeAssignResult, downloadTransactionsCsv, fetchLinkSuggestion,
  LINK_LOAN_LIMIT, linkLoan, unlinkLoan, linkLoanBulk, describeLinkLoanResult,
  LINK_ASSET_LIMIT, fetchBulkAssetLinkOptions, linkAssetBulk, describeLinkAssetResult,
  unmarkTransferLink,
} from '@/api/transactions';
import { Segmented } from '@/components/shared/Segmented';
import type { Loan } from '@/api/loans';
import { draftFromParams, type QuickAddDraft } from '@/lib/quickAdd';
import { formatTagInput, parseTagInput } from '@/lib/tags';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
import { MerchantTile } from '@/components/transactions/MerchantTile';
import { BrandLogoBadge } from '@/components/shared/BrandLogoBadge';
import { resolveBrandLogo } from '@/lib/brandLogos';
import { TxAmount } from '@/components/transactions/TxAmount';
import { dayKeyLabel, groupByDay } from '@/lib/txDays';
import { ImportPanel, STATEMENT_IMPORT_KEY } from '@/components/transactions/ImportPanel';
import { TransactionDetailPane, type MarkAsAction } from '@/components/transactions/TransactionDetailPane';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { fyMonths, monthlyBudgetTotal } from '@/lib/homeMetrics';
import { softAvatarStyle, firstName as memberFirstName } from '@/lib/memberAvatar';
import { ModalScope } from '@/hooks/useModal';
import { useSuggestedChoice } from '@/hooks/useSuggestedChoice';
import { LinkAssetModal, formatAssetOptionLabel } from '@/components/transactions/LinkAssetModal';
import { LinkAdvanceTaxModal } from '@/components/transactions/LinkAdvanceTaxModal';
import {
  ASSET_LINKS, ASSET_LINK_KINDS, assetLinkLabel, assetLinkOf, holdingName,
  type AssetLinkFields, type AssetLinkKind, type RawHoldingLinks,
} from '@/lib/assetLinks';

interface Transaction extends AssetLinkFields {
  id: string;
  description: string;
  remark?: string | null;
  tags?: string[];
  amount: number;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  date: string;
  paymentMode?: string;
  categoryName?: string;
  categoryIcon?: string | null;
  categoryId?: string;
  bankAccountId?: string | null;
  bankAccountName?: string;
  userId: string;
  transferPairId?: string | null;
  transferExternalAccount?: string | null;
  isOneSidedTransfer?: boolean;
  sipId?: string | null;
  sipTransactionId?: string | null;
  sipName?: string;
  sipUnits?: number | null;
  sipNav?: number | null;
  sipAmount?: number | null;
  sipTxnType?: string | null;
  sipMonthlyAmount?: number | null;
  sipDate?: number | null;
  insurancePolicyId?: string | null;
  insurancePolicyName?: string;
  insuranceProviderName?: string;
  loanId?: string | null;
  loanName?: string;
  subscriptionId?: string | null;
  advanceTaxFy?: string | null;
  /** The holding an investment-linked row pays into (see lib/assetLinks). */
  holdingName?: string;
  /** This row paid a loan prepayment: it lowered the balance, so it is locked. */
  isPrepaymentPayment?: boolean;
  refundForTransactionId?: string | null;
  refundForDescription?: string;
  refundForAmount?: number | null;
  refundForDate?: string | null;
  refundedAmount?: number;
  refunds?: { id: string; amount: string | number; date: string; description: string }[];
  isCreditCardBillPayment?: boolean;
  creditCardAccountName?: string;
  transferCounterpartyAccountName?: string;
  isCashLeg?: boolean;
  isCashWithdrawal?: boolean;
  memberName?: string;
  memberColor?: string | null;
  createdAt?: string;
  updatedAt?: string;
  importHash?: string | null;
}

interface RawTransaction extends Omit<Transaction, 'categoryName' | 'bankAccountName' | 'amount'>, RawHoldingLinks {
  /** A Decimal: the API sends it as a string. */
  amount: string | number;
  category?: (CategoryLike & { color?: string | null }) | null;
  bankAccount?: { bankName: string; accountNumberLast4?: string | null; accountType?: string | null } | null;
  creditCardAccount?: { bankName: string; accountNumberLast4?: string | null; accountType?: string | null } | null;
  transferCounterpartyAccount?: { bankName: string; accountNumberLast4?: string | null; accountType?: string | null } | null;
  sip?: { fundName: string; folioNumber?: string | null; monthlyAmount?: string | number; sipDate?: number | null } | null;
  sipTransaction?: {
    units: string | number;
    nav: string | number;
    amount: string | number;
    type: string;
    investment?: { name: string } | null;
  } | null;
  insurancePolicy?: { id: string; policyName: string; providerName: string; policyNumber?: string; policyType?: string; premiumAmount?: string | number } | null;
  loan?: { id: string; lenderName: string; loanType: string; closedAt?: string | null } | null;
  prepaymentPayment?: { id: string } | null;
  refundFor?: { id: string; description: string; amount: string | number; date: string; category?: CategoryLike | null } | null;
  refunds?: { id: string; amount: string | number; date: string; description: string }[];
  user?: { name: string; colorTag?: string | null } | null;
}

interface TransferCounterpartCandidate {
  id: string;
  date: string;
  description: string;
  remark?: string | null;
  amount: string | number;
  type: 'INCOME' | 'EXPENSE';
  balanceImpactApplied: boolean;
  bankAccount?: { bankName: string; accountNumberLast4?: string | null; accountType?: string | null } | null;
}

interface TransactionsResponse {
  data: Transaction[];
  pagination: { total: number; hasMore: boolean; nextCursor?: string };
}

interface TxFilters {
  search: string;
  types: string[];
  categoryIds: string[];
  paymentModes: string[];
  startDate: string;
  endDate: string;
  /** One account, from the list's account picker. */
  bankAccountId: string;
  /** Only rows still waiting for a category (set from the "Needs a category" tile). */
  uncategorized: boolean;
  /** Only rows paying one loan, SIP, policy or subscription: a Reports drill-down. */
  link: LinkFilter | null;
}

interface LinkFilter { param: LinkParam; id: string; label: string }

const LINK_PARAMS: readonly LinkParam[] = Object.values(LINK_KINDS).map((k) => k.param);

/**
 * A Reports "Linked payments" row opens /transactions?loanId=… (or sipId, …), and Tax Centre
 * opens /transactions?advanceTaxFy=…, with an optional label in router state. Read once,
 * when the filters are first set up: the URL is cleaned straight after (which drops the state
 * too), so later reads would find nothing.
 */
function linkFromUrl(params: URLSearchParams, state: unknown): LinkFilter | null {
  const label = (state as { linkLabel?: unknown } | null)?.linkLabel;
  const advFy = params.get('advanceTaxFy');
  if (advFy) {
    return { param: 'advanceTaxFy', id: advFy, label: typeof label === 'string' ? label : `Advance tax · FY ${advFy}` };
  }
  const kind = Object.values(LINK_KINDS).find((k) => params.get(k.param));
  if (!kind) return null;
  return { param: kind.param, id: params.get(kind.param)!, label: typeof label === 'string' ? label : kind.label };
}

function formatTransactionAccount(account?: { bankName: string; accountNumberLast4?: string | null } | null): string | undefined {
  if (!account) return undefined;
  return `${account.bankName}${account.accountNumberLast4 ? ` ****${account.accountNumberLast4}` : ''}`;
}

/** True when either leg's own account (this one or its transfer counterparty) is the user's cash account (paired transfers only). */
function isCashLegOf(tx: RawTransaction): boolean {
  if (tx.isOneSidedTransfer) return false;
  return tx.bankAccount?.accountType === 'CASH' || tx.transferCounterpartyAccount?.accountType === 'CASH';
}

/**
 * True when the cash account is the DESTINATION of this transfer pair — a withdrawal
 * (money moving into cash). False when it is the SOURCE — a deposit (money moving out of
 * cash). Undefined when neither leg touches a cash account, or for one-sided transfers.
 *
 * Both legs of one withdrawal must report the same direction: the EXPENSE leg's
 * destination is its counterparty (it is the debit/source side), while the INCOME leg's
 * destination is its own account (it is the credit side) — so which field to check flips
 * with `tx.type`, not with `isDebitLeg` naively applied to "which label to show".
 */
function isCashWithdrawalOf(tx: RawTransaction): boolean | undefined {
  if (tx.isOneSidedTransfer) return undefined;
  const ownIsCash = tx.bankAccount?.accountType === 'CASH';
  const counterpartyIsCash = tx.transferCounterpartyAccount?.accountType === 'CASH';
  if (!ownIsCash && !counterpartyIsCash) return undefined;
  return tx.type === 'EXPENSE' ? counterpartyIsCash : ownIsCash;
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

const EMPTY_FILTERS: TxFilters = {
  search: '', types: [], categoryIds: [], paymentModes: [], startDate: '', endDate: '', bankAccountId: '', uncategorized: false,
  link: null,
};

/** The first and last day of a "YYYY-MM" month, as the date filters hold them. */
function monthDates(month: string): { startDate: string; endDate: string } {
  const [y, m] = month.split('-').map(Number);
  return { startDate: `${month}-01`, endDate: `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` };
}

/**
 * Whether the date filters cover exactly one calendar month: the period the list opens on,
 * picked from the Period select. That is where you are looking, not a narrowing filter, so
 * it does not count as one and "Clear" keeps it.
 */
function isWholeMonth(f: { startDate: string; endDate: string }): boolean {
  return /^\d{4}-\d{2}-01$/.test(f.startDate) && monthDates(f.startDate.slice(0, 7)).endDate === f.endDate;
}

/** How many transactions the whole financial year holds, whatever is on screen. */
async function fetchFYCount(fy: string, targetUserId?: string): Promise<number> {
  const res = await api.get<{ pagination: { total: number } }>('/transactions', {
    params: { fy, limit: 1, targetUserId: targetUserId || undefined },
  });
  return res.data.pagination?.total ?? 0;
}

/** The list's filters as /transactions (and /transactions/summary) query params. */
function listParams(fy: string, filters: TxFilters, targetUserId?: string) {
  return {
    // Advance tax links are scoped by `advanceTaxFy` directly (not transaction date),
    // so omit the FY date window when drilling down from Tax Centre.
    fy: filters.link?.param === 'advanceTaxFy' ? undefined : fy,
    search: filters.search || undefined,
    type: filters.types.length ? filters.types.join(',') : undefined,
    // Not sent while showing uncategorized rows: the server ignores it then anyway
    // ("no category AND in [...]" could never match), and the UI says so.
    categoryId: filters.categoryIds.length && !filters.uncategorized ? filters.categoryIds.join(',') : undefined,
    paymentMode: filters.paymentModes.length ? filters.paymentModes.join(',') : undefined,
    startDate: filters.startDate || undefined,
    endDate: filters.endDate || undefined,
    bankAccountId: filters.bankAccountId || undefined,
    uncategorized: filters.uncategorized ? 'true' : undefined,
    ...(filters.link ? { [filters.link.param]: filters.link.id } : {}),
    targetUserId: targetUserId || undefined,
  };
}

async function fetchTransactions(fy: string, filters: TxFilters, cursor?: string, targetUserId?: string): Promise<TransactionsResponse> {
  const res = await api.get<{ data: RawTransaction[]; pagination: TransactionsResponse['pagination'] }>('/transactions', {
    params: { ...listParams(fy, filters, targetUserId), limit: 50, cursor: cursor || undefined },
  });
  const data = (res.data.data ?? []).map(mapRawTransaction);
  return { data, pagination: res.data.pagination };
}

const PAYMENT_MODE_ICONS: Record<PaymentMode, LucideIcon> = {
  UPI: Smartphone,
  NETBANKING: Globe,
  NEFT: Landmark,
  RTGS: Building2,
  IMPS: Zap,
  CASH: Banknote,
  CHEQUE: FileText,
  CARD: CreditCard,
  EMI: Calendar,
  AUTO_DEBIT: Repeat,
};

// Edit schema: TRANSFER type not allowed, bankAccountId excluded, paymentMode empty→undefined
const editTxSchema = z.object({
  description: z.string().min(1, 'Required'),
  remark: z.string().optional(),
  amount: z.coerce.number<number>().positive('Must be positive'),
  type: z.enum(['INCOME', 'EXPENSE']),
  date: z.string(),
  paymentMode: z.string().transform((v) => v || undefined).optional(),
  categoryId: z.string().optional(),
  tags: z.string().optional(),
});

type EditTxForm = z.infer<typeof editTxSchema>;

function useSIPs(targetUserId?: string) {
  return useQuery({
    queryKey: ['sips', targetUserId],
    queryFn: () => investmentsApi.getSIPs(targetUserId ? { targetUserId } : undefined),
  });
}

function useInsurancePolicies(targetUserId?: string) {
  return useQuery({
    queryKey: ['insurance-policies', targetUserId],
    queryFn: () => insuranceApi.getAll(targetUserId ? { targetUserId } : undefined),
  });
}

function mapRawTransaction(tx: RawTransaction): Transaction {
  return {
    ...tx,
    // Read once here, so sums over rows (day totals, selections) add numbers, not strings.
    amount: Number(tx.amount),
    categoryId: tx.categoryId ?? tx.category?.id,
    categoryName: tx.category ? getCategoryPath(tx.category) : undefined,
    categoryIcon: tx.category?.icon,
    bankAccountName: formatTransactionAccount(tx.bankAccount),
    sipName: tx.sip?.fundName ?? tx.sipTransaction?.investment?.name ?? (tx.sipTransaction ? 'SIP allocation' : undefined),
    sipUnits: finiteNumber(tx.sipTransaction?.units),
    sipNav: finiteNumber(tx.sipTransaction?.nav),
    sipAmount: finiteNumber(tx.sipTransaction?.amount),
    sipTxnType: tx.sipTransaction?.type ?? null,
    sipMonthlyAmount: finiteNumber(tx.sip?.monthlyAmount),
    sipDate: tx.sip?.sipDate ?? null,
    insurancePolicyName: tx.insurancePolicy?.policyName,
    insuranceProviderName: tx.insurancePolicy?.providerName,
    loanName: tx.loan?.lenderName,
    holdingName: holdingName(tx),
    isPrepaymentPayment: !!tx.prepaymentPayment,
    refundForTransactionId: tx.refundForTransactionId ?? tx.refundFor?.id,
    refundForDescription: tx.refundFor?.description,
    refundForAmount: tx.refundFor ? Number(tx.refundFor.amount) : null,
    refundForDate: tx.refundFor?.date ?? null,
    refundedAmount: tx.refunds?.reduce((sum, refund) => sum + Number(refund.amount), 0) ?? 0,
    creditCardAccountName: formatTransactionAccount(tx.creditCardAccount),
    transferCounterpartyAccountName: formatTransactionAccount(tx.transferCounterpartyAccount),
    transferExternalAccount: tx.transferExternalAccount ?? null,
    isOneSidedTransfer: Boolean(tx.isOneSidedTransfer),
    isCashLeg: isCashLegOf(tx),
    isCashWithdrawal: isCashWithdrawalOf(tx),
    memberName: tx.user?.name,
    memberColor: tx.user?.colorTag,
  };
}

/**
 * One side of a refund link, as the server filters it: `original`, the expenses a refund
 * may be tied to (not SIP or holding payments: invested money was never spent); `refund`,
 * credits not yet tied to one. Searched on the server, so any row can be found, not just
 * the newest page.
 */
function useRefundPicker(side: 'original' | 'refund', search: string, targetUserId?: string, enabled = true) {
  return useQuery({
    queryKey: [side === 'original' ? 'refund-candidates' : 'incoming-refund-candidates', targetUserId, search],
    queryFn: async () => {
      const res = await api.get<{ data: RawTransaction[] }>('/transactions', {
        params: {
          refundable: side,
          sort: 'date:desc',
          // The server's largest page; without it the picker would show only the newest 20.
          limit: 100,
          ...(search ? { search } : {}),
          ...(targetUserId ? { targetUserId } : {}),
        },
      });
      return (res.data.data ?? []).map(mapRawTransaction);
    },
    placeholderData: keepPreviousData,
    enabled,
  });
}

function EditTransactionModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: categories = [] } = useCategories();

  const { register, handleSubmit, watch, setValue, formState: { errors, dirtyFields } } = useForm<EditTxForm>({
    resolver: zodResolver(editTxSchema),
    defaultValues: {
      description: tx.description,
      remark: tx.remark ?? '',
      amount: tx.amount,
      type: tx.type === 'TRANSFER' ? 'EXPENSE' : tx.type,
      date: tx.date.slice(0, 10),
      paymentMode: tx.paymentMode ?? '',
      categoryId: tx.categoryId ?? '',
      tags: formatTagInput(tx.tags),
    },
  });

  const selectedType = watch('type');
  const selectedCategoryId = watch('categoryId') ?? '';
  const previousType = useRef(selectedType);
  // A holding-linked transaction (invested EXPENSE or capital-returned INCOME) takes no
  // category in this dialog (both EXPENSE and INCOME keep the holding link on the server).
  const invested = !!assetLinkOf(tx) && !tx.categoryId;

  // Reset categoryId only when the user actually changes type — a category only fits one
  // type. Switching back to the row's own type restores its category, so an accidental
  // toggle doesn't silently clear it (the form now sends "" as an explicit clear).
  // React StrictMode runs effects twice in dev, so a first-render flag can still clear this.
  useEffect(() => {
    if (previousType.current === selectedType) return;
    previousType.current = selectedType;
    setValue('categoryId', selectedType === tx.type ? (tx.categoryId ?? '') : '');
  }, [selectedType, setValue, tx.type, tx.categoryId]);

  const transactionCategories = categories.filter((c: any) => {
    if (selectedType === 'INCOME') return c.type === 'INCOME';
    if (selectedType === 'EXPENSE') return c.type === 'EXPENSE';
    return false; // TRANSFER — no categories
  });
  const showCurrentCategoryFallback =
    !!selectedCategoryId
    && selectedCategoryId === tx.categoryId
    && !transactionCategories.some((c: any) => c.id === selectedCategoryId);

  const editMutation = useMutation({
    mutationFn: (data: EditTxForm) =>
      api.put(`/transactions/${tx.id}`, {
        ...data,
        remark: data.remark?.trim() || null,
        paymentMode: data.paymentMode || undefined,
        // null, not undefined: "— Uncategorized —" must clear the category. The backend
        // treats an unchanged value as a no-op, so resending the stored one is harmless.
        categoryId: data.categoryId || null,
        // Sent only when the field was edited: an older row can hold a tag today's limits
        // (or the comma split) would not round-trip, and must still save. The server
        // treats tags as the user's choice only when they differ from what is stored.
        tags: dirtyFields.tags ? parseTagInput(data.tags) : undefined,
        // Saving this dialog confirms what the app had filled in (category, tags): the
        // user has seen it and kept it, so it now counts as their own habit.
        confirmLearned: true,
      }),
    onSuccess: (res) => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: 'Transaction updated', variant: 'success' });
      const kept = keptBalanceToast(res.data?.data?.statementBalancesKept);
      if (kept) toast(kept);
      onClose();
    },
    onError: (err: any) => {
      toast({
        title: 'Update failed',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div role="dialog" aria-modal="true" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-semibold">Edit Transaction</h2>
            <Button variant="ghost" size="icon" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>
          <form onSubmit={handleSubmit((data) => editMutation.mutate(data))} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2 space-y-1">
                <Label required>Description</Label>
                <Input {...register('description')} />
                {errors.description && <p className="text-xs text-destructive">{errors.description.message}</p>}
              </div>
              <div className="col-span-2 space-y-1">
                <Label>Remark (optional)</Label>
                <Input {...register('remark')} placeholder="Bank transaction remark or note" />
              </div>
              <div className="space-y-1">
                <Label required>Amount (₹)</Label>
                <Input {...register('amount')} type="number" step="0.01" />
                {errors.amount && <p className="text-xs text-destructive">{errors.amount.message}</p>}
              </div>
              <div className="space-y-1">
                <Label required>Type</Label>
                <select {...register('type')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="EXPENSE">Expense</option>
                  <option value="INCOME">Income</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label required>Date</Label>
                <Input {...register('date')} type="date" />
              </div>
              <div className="space-y-1">
                <Label>Payment Mode (optional)</Label>
                <select {...register('paymentMode')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="">Select…</option>
                  {PAYMENT_MODES.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div className="col-span-2 space-y-1">
                <Label htmlFor="tx-edit-tags">Tags (optional)</Label>
                <Input id="tx-edit-tags" {...register('tags')} placeholder="food, work, travel" />
              </div>
              <div className="col-span-2 space-y-1">
                <Label htmlFor="tx-edit-categoryId">Category (optional)</Label>
                {invested ? (
                  <p id="tx-edit-categoryId" className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                    {selectedType === 'INCOME' ? 'Capital returned · no category' : 'Invested · no category'}
                  </p>
                ) : (
                <select id="tx-edit-categoryId" {...register('categoryId')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="">Uncategorized</option>
                  {showCurrentCategoryFallback && (
                    <option value={selectedCategoryId}>
                      {tx.categoryIcon ? `${tx.categoryIcon} ` : ''}{tx.categoryName ?? 'Selected category'}
                    </option>
                  )}
                  {toCategoryTreeOptions(transactionCategories).map(({ category: c, depth }) => (
                    <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
                  ))}
                </select>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
              <Button type="submit" disabled={editMutation.isPending}>
                {editMutation.isPending ? 'Saving…' : 'Save Changes'}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </ModalScope>
  );
}


function DeleteConfirmModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/transactions/${tx.id}`),
    onSuccess: (res) => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: 'Transaction deleted', variant: 'success' });
      const kept = keptBalanceToast(res.data?.data?.statementBalancesKept);
      if (kept) toast(kept);
      onClose();
    },
    onError: (err: any) => {
      toast({
        title: 'Delete failed',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div role="dialog" aria-modal="true" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-4">
          <h2 className="text-lg font-semibold">Delete Transaction</h2>
          <p className="text-sm text-muted-foreground">
            Delete <span className="font-medium text-foreground">"{tx.description}"</span>? This cannot be undone.
          </p>
          {deleteMutation.error && (
            <p className="text-sm text-destructive">
              {(deleteMutation.error as any)?.response?.data?.message ?? 'Delete failed'}
            </p>
          )}
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete'}
            </Button>
          </div>
        </div>
      </div>
    </ModalScope>
  );
}

/** What the owner usually did with this row's merchant, for the link dialogs to offer first. */
function useLinkSuggestion(transactionId: string) {
  const { data, isFetching } = useQuery({
    queryKey: ['transaction-link-suggestion', transactionId],
    queryFn: () => fetchLinkSuggestion(transactionId),
  });
  // A cached answer is shown while it refetches; useSuggestedChoice applies only once,
  // so it must wait for the fresh one (the user may have just linked rows differently).
  return isFetching ? undefined : data;
}

/** Fetches this row's merchant suggestion before handing it into LinkAssetModal. */
function LinkAssetDialog({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const suggestion = useLinkSuggestion(tx.id);
  return <LinkAssetModal tx={tx} suggestion={suggestion} onClose={onClose} />;
}

function ConvertToTransferModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const targetUserId = user?.role === 'ADMIN' ? tx.userId : undefined;
  const { data: accounts = [], isSuccess: accountsLoaded } = useAccounts(targetUserId);
  const isIncomingPayment = tx.type === 'INCOME';
  const [transferMode, setTransferMode] = useState<'tracked' | 'untracked'>('tracked');
  const [modeTouched, setModeTouched] = useState(false);
  const [externalAccountName, setExternalAccountName] = useState('');
  const [counterpartyAccountId, setCounterpartyAccountId] = useState('');
  const [counterpartTransactionId, setCounterpartTransactionId] = useState('');
  const [adjustCounterpartyBalance, setAdjustCounterpartyBalance] = useState(false);

  // A row imported without an account has nothing to transfer from (or into) yet: the
  // dialog asks for it first and sets it on the row, after which it is the row's account.
  const [sourceAccountId, setSourceAccountId] = useState(tx.bankAccountId ?? '');
  const [pickedSourceId, setPickedSourceId] = useState('');
  const [assignNote, setAssignNote] = useState<string | null>(null);
  const sourceChoices = accounts.filter((a: any) => a.isActive !== false && !a.isCashAccount);
  const sourceAccount = accounts.find((a: any) => a.id === sourceAccountId);
  const sourceName = sourceAccountId === tx.bankAccountId
    ? tx.bankAccountName
    : sourceAccount && formatAccountOption(sourceAccount);
  const assignMutation = useMutation({
    mutationFn: () => assignAccount([tx.id], pickedSourceId),
    onSuccess: (result) => {
      if (result.assigned === 1) {
        setSourceAccountId(pickedSourceId);
        // Not an obstacle (that money left before the opening balance was taken), but the
        // account's balance won't move, and the user should know why.
        setAssignNote(result.supersededByAnchor > 0
          ? "Dated on or before this account's opening balance, which already includes it, so its balance doesn't change."
          : describeKeptBalances(result.statementBalancesKept));
        invalidateTransactionMutationCaches(qc);
      } else {
        setAssignNote(describeAssignResult(result, '').description ?? 'The account could not be set.');
      }
    },
    // A refusal's reason arrives through the global api:error toast.
  });

  const destinationAccounts = accounts.filter((a: any) => a.id !== sourceAccountId);
  // If the member has no other tracked account to pair with, start in Untracked mode
  // until the user explicitly switches tabs.
  useEffect(() => {
    if (accountsLoaded && !modeTouched && destinationAccounts.length === 0) {
      setTransferMode('untracked');
    }
  }, [accountsLoaded, modeTouched, destinationAccounts.length]);
  const isUntracked = transferMode === 'untracked';
  const counterpartyAccount = accounts.find((a: any) => a.id === counterpartyAccountId);
  // An account deleted while the dialog is open leaves the list when it refetches: drop
  // it rather than keep saving to an account the select no longer shows (the server
  // refuses a deleted account anyway).
  const counterpartyGone = accountsLoaded && !!counterpartyAccountId && !counterpartyAccount;
  // A suggestion can pick the other side while the row has no account yet; setting the
  // row's account to that same one leaves nothing on the other side.
  const counterpartyIsSource = !!counterpartyAccountId && counterpartyAccountId === sourceAccountId;
  useEffect(() => {
    if (counterpartyGone || counterpartyIsSource) setCounterpartyAccountId('');
  }, [counterpartyGone, counterpartyIsSource]);
  const linkSuggestion = useLinkSuggestion(tx.id);
  const suggested = linkSuggestion?.transfer;
  const suggestedNote = useSuggestedChoice({
    suggestion: suggested && { ...suggested, id: suggested.accountId },
    alternatives: linkSuggestion?.alternatives?.transfer,
    value: counterpartyAccountId,
    setValue: setCounterpartyAccountId,
    nameOf: (id) => {
      const account = destinationAccounts.find((a: any) => a.id === id);
      return account ? formatAccountOption(account) : undefined;
    },
    evidenceNote: "Suggested: this account's number is in the transaction's description.",
  });
  const isCardPayment = counterpartyAccount?.accountType === 'CREDIT_CARD';

  // Paying a card bill genuinely does reduce what you owe, and unless you import card
  // statements nothing else ever will. Left unchecked — the old default — a card balance
  // only ever falls, so every recurring charge on it dragged net worth down permanently
  // while the bill was in fact being paid.
  //
  // The default follows the chosen account (now that a suggestion can choose it) until
  // the user sets the box themselves: picking a card and then a savings account must
  // not leave the savings balance being adjusted.
  const [adjustTouched, setAdjustTouched] = useState(false);
  useEffect(() => {
    if (!adjustTouched) setAdjustCounterpartyBalance(isCardPayment);
  }, [isCardPayment, adjustTouched]);
  const { data: counterpartCandidates = [], isFetching: isLoadingCounterpartCandidates } = useQuery({
    queryKey: ['transfer-counterpart-candidates', tx.id, counterpartyAccountId],
    queryFn: () => api
      .get<{ data: TransferCounterpartCandidate[] }>(`/transactions/${tx.id}/transfer-counterpart-candidates`, {
        params: { bankAccountId: counterpartyAccountId },
      })
      .then((r) => r.data.data),
    enabled: !isUntracked && !!counterpartyAccountId && !!sourceAccountId,
  });
  const requiresCounterpartChoice = counterpartCandidates.length > 1;

  // Why Save is disabled, in the order to fix it. The opening-balance check mirrors the
  // server's assertNotBeforeAnchor, so the dialog says it before a failed save would.
  const counterpartyOpening: string | null = counterpartyAccount?.openingBalanceDate ?? null;
  const includedInOpening = !!counterpartyOpening && getISTDateKey(tx.date) <= getISTDateKey(counterpartyOpening);
  const blockReason = isUntracked
    ? null
    : !sourceAccountId
      ? (isIncomingPayment ? 'Set which account this went into first.' : 'Set which account this came from first.')
      : !counterpartyAccountId || counterpartyIsSource
        ? 'Choose the account on the other side.'
        : includedInOpening
          ? `${counterpartyAccount.bankName}'s opening balance is dated ${formatDate(counterpartyOpening)}, so it already includes this transaction. Pick another account, or move that opening date earlier in Accounts.`
          : !isLoadingCounterpartCandidates && requiresCounterpartChoice && !counterpartTransactionId
            ? 'Choose which matching transaction to link.'
            : null;

  useEffect(() => {
    setCounterpartTransactionId('');
  }, [counterpartyAccountId]);

  const convertMutation = useMutation({
    mutationFn: () => {
      const payload = isUntracked
        ? {
            untrackedAccount: true,
            transferExternalAccount: externalAccountName.trim() || undefined,
          }
        : isIncomingPayment
          ? { transferFromAccountId: counterpartyAccountId, counterpartTransactionId: counterpartTransactionId || undefined, adjustSourceBalance: adjustCounterpartyBalance }
          : { transferToAccountId: counterpartyAccountId, counterpartTransactionId: counterpartTransactionId || undefined, adjustDestinationBalance: adjustCounterpartyBalance };
      return api.post(`/transactions/${tx.id}/convert-to-transfer`, payload);
    },
    onSuccess: (res) => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: 'Transaction marked as transfer', variant: 'success' });
      const kept = keptBalanceToast(res.data?.data?.statementBalancesKept);
      if (kept) toast(kept);
      onClose();
    },
    onError: (err: any) => {
      toast({
        title: 'Could not mark as transfer',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  const formatCounterpartCandidate = (candidate: TransferCounterpartCandidate) => {
    const account = formatTransactionAccount(candidate.bankAccount);
    return [
      formatDate(candidate.date),
      candidate.description,
      formatINR(Number(candidate.amount)),
      account,
      candidate.balanceImpactApplied ? 'balance already applied' : 'balance not applied',
    ].filter(Boolean).join(' · ');
  };

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div role="dialog" aria-modal="true" aria-labelledby="convert-transfer-title" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 id="convert-transfer-title" className="text-xl font-semibold">
              {isUntracked ? 'Mark as Transfer' : isIncomingPayment ? 'Mark as Card Payment' : 'Mark as Transfer'}
            </h2>
            <Button variant="ghost" size="icon" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
            <p className="font-medium truncate">{tx.description}</p>
            <p className="text-muted-foreground">
              {formatDate(tx.date)} · <INRDisplay amount={tx.amount} />
            </p>
            <p className="text-muted-foreground">
              {isIncomingPayment ? 'To' : 'From'}: {sourceName ?? (isIncomingPayment ? 'Destination account' : 'Source account')}
            </p>
          </div>

          <Segmented<'tracked' | 'untracked'>
            label="Transfer account type"
            fullWidth
            value={transferMode}
            onChange={(mode) => {
              setModeTouched(true);
              setTransferMode(mode);
            }}
            options={[
              { value: 'tracked', label: 'Tracked account' },
              { value: 'untracked', label: 'Untracked account' },
            ]}
          />

          {isUntracked && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="convert-external-account">External account name (optional)</Label>
                <Input
                  id="convert-external-account"
                  value={externalAccountName}
                  onChange={(e) => setExternalAccountName(e.target.value)}
                  maxLength={120}
                  placeholder="e.g. Zerodha, Foreign bank, Spouse's account"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Marks this row as a one-sided transfer without creating a second leg or changing any account balance. It stays out of spending, income, and budgets.
              </p>
            </div>
          )}

          {!isUntracked && !sourceAccountId && (
            <div className="rounded-lg border border-warning/40 bg-warning/[0.08] p-3 text-sm space-y-2">
              <p>
                This transaction isn't on an account yet, so there is nothing for the transfer to
                {isIncomingPayment ? ' go into' : ' come from'}. It was probably imported without linking an account.
              </p>
              <div className="flex gap-2">
                <select
                  aria-label={isIncomingPayment ? 'Account this went into' : 'Account this came from'}
                  value={pickedSourceId}
                  onChange={(e) => setPickedSourceId(e.target.value)}
                  className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
                >
                  <option value="">{isIncomingPayment ? 'Which account did it go into?' : 'Which account did it come from?'}</option>
                  {sourceChoices.map((a: any) => (
                    <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>
                  ))}
                </select>
                <Button variant="outline" onClick={() => assignMutation.mutate()} disabled={!pickedSourceId || assignMutation.isPending}>
                  {assignMutation.isPending ? 'Setting…' : 'Set account'}
                </Button>
              </div>
              {assignNote && <p className="text-xs text-warning-ink">{assignNote}</p>}
            </div>
          )}
          {!isUntracked && sourceAccountId && assignNote && <p className="text-xs text-muted-foreground">{assignNote}</p>}

          {!isUntracked && sourceAccountId && (<>

          <div className="space-y-1">
            <Label required>{isIncomingPayment ? 'From Account' : 'To Account'}</Label>
            <select
              aria-label={isIncomingPayment ? 'From account' : 'To account'}
              value={counterpartyAccountId}
              onChange={(e) => setCounterpartyAccountId(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            >
              <option value="">{isIncomingPayment ? 'Select source account' : 'Select destination account'}</option>
              {destinationAccounts.map((a: any) => (
                <option key={a.id} value={a.id}>
                  {formatAccountOption(a)}
                </option>
              ))}
            </select>
            {suggestedNote && <p className="text-xs text-muted-foreground">{suggestedNote}</p>}
          </div>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={adjustCounterpartyBalance}
              onChange={(e) => {
                setAdjustTouched(true);
                setAdjustCounterpartyBalance(e.target.checked);
              }}
              className="mt-1 rounded"
            />
            <span>
              {isIncomingPayment ? 'Adjust source account balance' : 'Adjust destination account balance'}
              <span className="block text-xs text-muted-foreground">
                {isCardPayment
                  ? 'Paying the bill reduces what you owe on the card. Leave this on unless you also import the card statement.'
                  : 'Leave unchecked if that account already has the real balance.'}
              </span>
            </span>
          </label>

          {counterpartyAccountId && (
            <div className="rounded-lg border bg-muted/20 p-3 text-sm space-y-2">
              <p className="font-medium">Matching counterparty transaction</p>
              {isLoadingCounterpartCandidates ? (
                <p className="text-xs text-muted-foreground">Checking imported transactions…</p>
              ) : counterpartCandidates.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No matching imported transaction found. The app will create the missing transfer leg.
                </p>
              ) : counterpartCandidates.length === 1 ? (
                <p className="text-xs text-success-ink">
                  Found one matching imported transaction. The app will link it instead of creating a duplicate.
                </p>
              ) : (
                <div className="space-y-1">
                  <p className="text-xs text-caution-ink">
                    Multiple matching imported transactions found. Choose the correct one to link.
                  </p>
                  <select
                    value={counterpartTransactionId}
                    onChange={(e) => setCounterpartTransactionId(e.target.value)}
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                  >
                    <option value="">Select matching transaction</option>
                    {counterpartCandidates.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {formatCounterpartCandidate(candidate)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          </>)}

          {convertMutation.isError && (
            <p className="text-sm text-destructive">
              {(convertMutation.error as any)?.response?.data?.message ?? 'Conversion failed'}
            </p>
          )}

          {blockReason && (
            <p role="note" aria-label="Why this cannot be saved yet" className="text-sm text-muted-foreground">
              {blockReason}
            </p>
          )}

          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button
              onClick={() => convertMutation.mutate()}
              disabled={!!blockReason || (!isUntracked && isLoadingCounterpartCandidates) || convertMutation.isPending}
            >
              {convertMutation.isPending ? 'Saving…' : isUntracked ? 'Mark as Transfer' : isIncomingPayment ? 'Mark as Card Payment' : 'Mark as Transfer'}
            </Button>
          </div>
        </div>
      </div>
    </ModalScope>
  );
}

function ConvertToSIPModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const targetUserId = user?.role === 'ADMIN' ? tx.userId : undefined;
  const { data: sips = [], isLoading } = useSIPs(targetUserId);
  const [sipId, setSipId] = useState(tx.sipId ?? '');
  const [units, setUnits] = useState(tx.sipUnits != null ? String(tx.sipUnits) : '');
  const [nav, setNav] = useState(tx.sipNav != null ? String(tx.sipNav) : '');
  const isEditing = !!(tx.sipId || tx.sipTransactionId);
  const linkSuggestion = useLinkSuggestion(tx.id);
  const suggestedSip = linkSuggestion?.sip;
  const sipNote = useSuggestedChoice({
    suggestion: suggestedSip && { ...suggestedSip, id: suggestedSip.sipId },
    alternatives: linkSuggestion?.alternatives?.sip,
    value: sipId,
    setValue: setSipId,
    nameOf: (id) => sips.find((sip) => sip.id === id)?.fundName,
    evidenceNote: "Suggested: the amount matches this SIP's monthly instalment.",
  });

  const hasPartialUnits = (units.trim() !== '' && nav.trim() === '') || (units.trim() === '' && nav.trim() !== '');

  const convertMutation = useMutation({
    mutationFn: () => {
      const payload = {
        sipId,
        units: units.trim() ? Number(units) : undefined,
        nav: nav.trim() ? Number(nav) : undefined,
      };
      return isEditing
        ? api.put(`/transactions/${tx.id}/sip-link`, payload)
        : api.post(`/transactions/${tx.id}/convert-to-sip`, payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['transactions'] });
      qc.invalidateQueries({ queryKey: ['budgets'] });
      qc.invalidateQueries({ queryKey: ['budgets-actuals'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      invalidateFinancialReports(qc);
      qc.invalidateQueries({ queryKey: ['portfolio'] });
      qc.invalidateQueries({ queryKey: ['sips'] });
      qc.invalidateQueries({ queryKey: ['transaction-link-suggestion'] });
      toast({ title: isEditing ? 'SIP link updated' : 'Transaction marked as SIP', variant: 'success' });
      onClose();
    },
    onError: (err: any) => {
      toast({
        title: 'Could not mark as SIP',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: () => api.delete(`/transactions/${tx.id}/sip-link`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['transactions'] });
      qc.invalidateQueries({ queryKey: ['budgets'] });
      qc.invalidateQueries({ queryKey: ['budgets-actuals'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      invalidateFinancialReports(qc);
      qc.invalidateQueries({ queryKey: ['portfolio'] });
      qc.invalidateQueries({ queryKey: ['sips'] });
      qc.invalidateQueries({ queryKey: ['transaction-link-suggestion'] });
      toast({ title: 'SIP link removed', variant: 'success' });
      onClose();
    },
    onError: (err: any) => {
      toast({
        title: 'Could not remove SIP link',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  const canSubmit = !!sipId && !hasPartialUnits && !convertMutation.isPending && !removeMutation.isPending;

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div role="dialog" aria-modal="true" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">{isEditing ? 'Change SIP Link' : 'Mark as SIP'}</h2>
            <Button variant="ghost" size="icon" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
            <p className="font-medium truncate">{tx.description}</p>
            <p className="text-muted-foreground">
              {formatDate(tx.date)} · <INRDisplay amount={tx.amount} />
            </p>
            <p className="text-muted-foreground">From: {tx.bankAccountName ?? 'Bank account'}</p>
            {tx.sipName && <p className="text-muted-foreground">Current SIP: {tx.sipName}</p>}
          </div>

          <div className="space-y-1">
            <Label required>SIP</Label>
            <select
              aria-label="SIP"
              value={sipId}
              onChange={(e) => setSipId(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              disabled={isLoading || sips.length === 0}
            >
              <option value="">{isLoading ? 'Loading SIPs…' : 'Select SIP'}</option>
              {sips.map((sip) => (
                <option key={sip.id} value={sip.id}>
                  {sip.fundName} · {formatINR(sip.monthlyAmount)}
                </option>
              ))}
            </select>
            {!isLoading && sips.length === 0 && (
              <p className="text-xs text-muted-foreground">Add the SIP under Investments before linking this debit.</p>
            )}
            {sipNote && <p className="text-xs text-muted-foreground">{sipNote}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Units (optional)</Label>
              <Input
                value={units}
                onChange={(e) => setUnits(e.target.value)}
                type="number"
                min="0"
                step="0.0001"
                placeholder="Optional"
              />
            </div>
            <div className="space-y-1">
              <Label>NAV (optional)</Label>
              <Input
                value={nav}
                onChange={(e) => setNav(e.target.value)}
                type="number"
                min="0"
                step="0.0001"
                placeholder="Optional"
              />
            </div>
          </div>
          {hasPartialUnits && (
            <p className="text-sm text-destructive">Enter both units and NAV, or leave both blank.</p>
          )}

          {convertMutation.isError && (
            <p className="text-sm text-destructive">
              {(convertMutation.error as any)?.response?.data?.message ?? 'Conversion failed'}
            </p>
          )}

          <div className="flex justify-end gap-3">
            {isEditing && (
              <Button
                variant="destructive"
                onClick={() => removeMutation.mutate()}
                disabled={convertMutation.isPending || removeMutation.isPending}
                className="mr-auto"
              >
                {removeMutation.isPending ? 'Removing…' : 'Remove SIP Link'}
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button
              onClick={() => convertMutation.mutate()}
              disabled={!canSubmit}
            >
              {convertMutation.isPending ? 'Saving…' : isEditing ? 'Save Link' : 'Mark as SIP'}
            </Button>
          </div>
        </div>
      </div>
    </ModalScope>
  );
}

function LinkPolicyModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const targetUserId = user?.role === 'ADMIN' ? tx.userId : undefined;
  const { data: policies = [], isLoading } = useInsurancePolicies(targetUserId);
  const [insurancePolicyId, setInsurancePolicyId] = useState(tx.insurancePolicyId ?? '');
  const isEditing = !!tx.insurancePolicyId;
  const formatPolicy = (policy: InsurancePolicy) =>
    `${policy.providerName} · ${policy.policyName} · ${formatINR(Number(policy.premiumAmount))}`;
  const linkSuggestion = useLinkSuggestion(tx.id);
  const suggestedPolicy = linkSuggestion?.policy;
  const policyNote = useSuggestedChoice({
    suggestion: suggestedPolicy && { ...suggestedPolicy, id: suggestedPolicy.insurancePolicyId },
    alternatives: linkSuggestion?.alternatives?.policy,
    value: insurancePolicyId,
    setValue: setInsurancePolicyId,
    nameOf: (id) => {
      const policy = policies.find((p) => p.id === id);
      return policy ? formatPolicy(policy) : undefined;
    },
    evidenceNote: "Suggested: the amount matches this policy's premium.",
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['transactions'] });
    qc.invalidateQueries({ queryKey: ['insurance'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['transaction-link-suggestion'] });
    invalidateFinancialReports(qc);
  };

  const linkMutation = useMutation({
    mutationFn: () => api.put(`/transactions/${tx.id}/policy-link`, { insurancePolicyId }),
    onSuccess: () => {
      invalidate();
      toast({ title: isEditing ? 'Policy link updated' : 'Transaction linked to policy', variant: 'success' });
      onClose();
    },
    onError: (err: any) => {
      toast({
        title: 'Could not link policy',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: () => api.delete(`/transactions/${tx.id}/policy-link`),
    onSuccess: () => {
      invalidate();
      toast({ title: 'Policy link removed', variant: 'success' });
      onClose();
    },
    onError: (err: any) => {
      toast({
        title: 'Could not remove policy link',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div role="dialog" aria-modal="true" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">{isEditing ? 'Change Policy Link' : 'Link Policy'}</h2>
            <Button variant="ghost" size="icon" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
            <p className="font-medium truncate">{tx.description}</p>
            <p className="text-muted-foreground">
              {formatDate(tx.date)} · <INRDisplay amount={tx.amount} />
            </p>
            <p className="text-muted-foreground">From: {tx.bankAccountName ?? 'Bank account'}</p>
            {tx.insurancePolicyName && (
              <p className="text-muted-foreground">Current policy: {tx.insuranceProviderName} · {tx.insurancePolicyName}</p>
            )}
          </div>

          <div className="space-y-1">
            <Label required>Insurance Policy</Label>
            <select
              aria-label="Insurance policy"
              value={insurancePolicyId}
              onChange={(e) => setInsurancePolicyId(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              disabled={isLoading || policies.length === 0}
            >
              <option value="">{isLoading ? 'Loading policies…' : 'Select policy'}</option>
              {policies.map((policy) => (
                <option key={policy.id} value={policy.id}>
                  {formatPolicy(policy)}
                </option>
              ))}
            </select>
            {!isLoading && policies.length === 0 && (
              <p className="text-xs text-muted-foreground">Add the policy under Insurance before linking this debit.</p>
            )}
            {policyNote && <p className="text-xs text-muted-foreground">{policyNote}</p>}
          </div>

          {linkMutation.isError && (
            <p className="text-sm text-destructive">
              {(linkMutation.error as any)?.response?.data?.message ?? 'Link failed'}
            </p>
          )}

          <div className="flex justify-end gap-3">
            {isEditing && (
              <Button
                variant="destructive"
                onClick={() => removeMutation.mutate()}
                disabled={linkMutation.isPending || removeMutation.isPending}
                className="mr-auto"
              >
                {removeMutation.isPending ? 'Removing…' : 'Remove Link'}
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button
              onClick={() => linkMutation.mutate()}
              disabled={!insurancePolicyId || linkMutation.isPending || removeMutation.isPending}
            >
              {linkMutation.isPending ? 'Saving…' : 'Save Link'}
            </Button>
          </div>
        </div>
      </div>
    </ModalScope>
  );
}

/** A loan as a picker option: lender, type, and "closed" when it is. */
function formatLoanOption(loan: Pick<Loan, 'lenderName' | 'loanType' | 'closedAt'>) {
  return `${loan.lenderName} (${loan.loanType})${loan.closedAt ? ' · closed' : ''}`;
}

/**
 * Links an expense — typically an EMI debit imported from a statement — to a loan, or
 * moves or removes the link. It only records the payment: the loan's outstanding balance
 * stays as entered (the Loans page offers the schedule's figure to update it to).
 */
function LinkLoanModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  // The loans the ROW's owner holds or co-owns: those are the ones it can be linked to.
  const { data: loans = [], isLoading } = useLoans(user?.role === 'ADMIN' ? tx.userId : undefined);
  const [loanId, setLoanId] = useState(tx.loanId ?? '');
  const isEditing = !!tx.loanId;

  const onError = (title: string) => (err: any) => {
    toast({ title, description: err?.response?.data?.message ?? 'Something went wrong', variant: 'error' });
  };
  const linkMutation = useMutation({
    mutationFn: () => linkLoan(tx.id, loanId),
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: isEditing ? 'Loan link updated' : 'Transaction linked to loan', variant: 'success' });
      onClose();
    },
    onError: onError('Could not link loan'),
  });
  const removeMutation = useMutation({
    mutationFn: () => unlinkLoan(tx.id),
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: 'Loan link removed', variant: 'success' });
      onClose();
    },
    onError: onError('Could not remove loan link'),
  });
  const busy = linkMutation.isPending || removeMutation.isPending;

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div role="dialog" aria-modal="true" aria-label={isEditing ? 'Change loan link' : 'Link to loan'} className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">{isEditing ? 'Change Loan Link' : 'Link to Loan'}</h2>
            <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
            <p className="font-medium truncate">{tx.description}</p>
            <p className="text-muted-foreground">
              {formatDate(tx.date)} · <INRDisplay amount={tx.amount} />
            </p>
            {tx.loanName && <p className="text-muted-foreground">Current loan: {tx.loanName}</p>}
          </div>

          <div className="space-y-1">
            <Label required>Loan</Label>
            <select
              aria-label="Loan"
              value={loanId}
              onChange={(e) => setLoanId(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              disabled={isLoading || loans.length === 0}
            >
              <option value="">{isLoading ? 'Loading loans…' : 'Select loan'}</option>
              {loans.map((loan) => (
                <option key={loan.id} value={loan.id}>{formatLoanOption(loan)}</option>
              ))}
            </select>
            {!isLoading && loans.length === 0 && (
              <p className="text-xs text-muted-foreground">Add the loan under Loans before linking this payment.</p>
            )}
            <p className="text-xs text-muted-foreground">
              Records this payment against the loan. The loan&apos;s outstanding balance doesn&apos;t change.
            </p>
          </div>

          <div className="flex justify-end gap-3">
            {isEditing && (
              <Button variant="destructive" onClick={() => removeMutation.mutate()} disabled={busy} className="mr-auto">
                {removeMutation.isPending ? 'Removing…' : 'Remove Link'}
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => linkMutation.mutate()} disabled={!loanId || loanId === tx.loanId || busy}>
              {linkMutation.isPending ? 'Saving…' : 'Save Link'}
            </Button>
          </div>
        </div>
      </div>
    </ModalScope>
  );
}

function LinkRefundModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const targetUserId = user?.role === 'ADMIN' ? tx.userId : undefined;
  const isRefundTransaction = tx.type === 'INCOME';
  const isOriginalExpense = tx.type === 'EXPENSE';
  const [pickerSearch, setPickerSearch] = useState('');
  const search = useDebounced(pickerSearch.trim(), 300);
  const { data: foundExpenses = [], isLoading: isExpensesLoading } = useRefundPicker('original', search, targetUserId, isRefundTransaction);
  const { data: foundRefunds = [], isLoading: isIncomingRefundsLoading } = useRefundPicker('refund', search, targetUserId, isOriginalExpense);
  const [refundForTransactionId, setRefundForTransactionId] = useState(tx.refundForTransactionId ?? '');
  const [refundTransactionId, setRefundTransactionId] = useState('');
  // The row picked stays listed (and its figures shown) when a later search leaves it out.
  const [picked, setPicked] = useState<Transaction | null>(null);
  const withPicked = (rows: Transaction[], id: string) =>
    picked && picked.id === id && !rows.some((row) => row.id === id) ? [picked, ...rows] : rows;
  const expenses = withPicked(foundExpenses, refundForTransactionId);
  const incomingRefunds = withPicked(foundRefunds, refundTransactionId);
  const isEditing = !!tx.refundForTransactionId;
  // Editing: the current original may be older than the first page; it still shows.
  const currentOriginalMissing = isEditing && refundForTransactionId === tx.refundForTransactionId
    && !expenses.some((expense) => expense.id === tx.refundForTransactionId);

  const selectedExpense = expenses.find((expense) => expense.id === refundForTransactionId);
  const selectedRefundedAmount = selectedExpense
    ? Math.max((selectedExpense.refundedAmount ?? 0) - (isEditing ? tx.amount : 0), 0)
    : 0;
  const selectedNetAfterRefund = selectedExpense
    ? selectedExpense.amount - selectedRefundedAmount - tx.amount
    : null;
  const selectedRefund = incomingRefunds.find((refund) => refund.id === refundTransactionId);
  const currentExpenseRefundedAmount = tx.refundedAmount ?? 0;
  const expenseNetAfterRefund = selectedRefund
    ? tx.amount - currentExpenseRefundedAmount - selectedRefund.amount
    : null;

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['transactions'] });
    qc.invalidateQueries({ queryKey: ['refund-candidates'] });
    qc.invalidateQueries({ queryKey: ['incoming-refund-candidates'] });
    qc.invalidateQueries({ queryKey: ['budgets'] });
    qc.invalidateQueries({ queryKey: ['budgets-actuals'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    invalidateFinancialReports(qc);
  };

  const linkMutation = useMutation({
    mutationFn: () => {
      if (isOriginalExpense) {
        return api.put(`/transactions/${refundTransactionId}/refund-link`, { refundForTransactionId: tx.id });
      }
      return api.put(`/transactions/${tx.id}/refund-link`, { refundForTransactionId });
    },
    onSuccess: () => {
      invalidate();
      toast({
        title: isOriginalExpense
          ? 'Refund linked to expense'
          : isEditing ? 'Refund link updated' : 'Transaction marked as refund',
        variant: 'success',
      });
      onClose();
    },
    onError: (err: any) => {
      toast({
        title: 'Could not link refund',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: () => api.delete(`/transactions/${tx.id}/refund-link`),
    onSuccess: () => {
      invalidate();
      toast({ title: 'Refund link removed', variant: 'success' });
      onClose();
    },
    onError: (err: any) => {
      toast({
        title: 'Could not remove refund link',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  const formatExpense = (expense: Transaction) =>
    `${formatDate(expense.date)} · ${expense.description} · ${formatINR(expense.amount)}${expense.categoryName ? ` · ${expense.categoryName}` : ''}`;
  const formatIncomingRefund = (refund: Transaction) =>
    `${formatDate(refund.date)} · ${refund.description} · ${formatINR(refund.amount)}`;

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div role="dialog" aria-modal="true" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">
              {isOriginalExpense ? 'Link Refund Credit' : isEditing ? 'Change Refund Link' : 'Mark as Refund'}
            </h2>
            <Button variant="ghost" size="icon" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>

          <div className="rounded-lg border bg-muted/30 p-3 text-sm space-y-1">
            <p className="font-medium truncate">{tx.description}</p>
            <p className="text-muted-foreground">
              {formatDate(tx.date)} · <INRDisplay amount={tx.amount} />
            </p>
            {tx.bankAccountName && <p className="text-muted-foreground">To: {tx.bankAccountName}</p>}
            {tx.refundForDescription && (
              <p className="text-muted-foreground">Current original expense: {tx.refundForDescription}</p>
            )}
            {isOriginalExpense && currentExpenseRefundedAmount > 0 && (
              <p className="text-muted-foreground">Already refunded: <INRDisplay amount={currentExpenseRefundedAmount} /></p>
            )}
          </div>

          <Input
            type="search"
            value={pickerSearch}
            onChange={(e) => setPickerSearch(e.target.value)}
            placeholder={isOriginalExpense ? 'Search credits by description' : 'Search expenses by description'}
            aria-label={isOriginalExpense ? 'Search incoming refunds' : 'Search original expenses'}
          />

          {isOriginalExpense ? (
            <div className="space-y-1">
              <Label required>Refund Credit</Label>
              <select
                value={refundTransactionId}
                onChange={(e) => {
                  setRefundTransactionId(e.target.value);
                  setPicked(incomingRefunds.find((refund) => refund.id === e.target.value) ?? null);
                }}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                disabled={isIncomingRefundsLoading || incomingRefunds.length === 0}
              >
                <option value="">{isIncomingRefundsLoading ? 'Loading credits…' : 'Select incoming refund'}</option>
                {incomingRefunds.map((refund) => (
                  <option key={refund.id} value={refund.id}>
                    {formatIncomingRefund(refund)}
                  </option>
                ))}
              </select>
              {!isIncomingRefundsLoading && incomingRefunds.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  {search ? `No incoming refund matches "${search}".` : 'Add or import the incoming refund before linking it.'}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-1">
              <Label required>Original Expense</Label>
              <select
                value={refundForTransactionId}
                onChange={(e) => {
                  setRefundForTransactionId(e.target.value);
                  setPicked(expenses.find((expense) => expense.id === e.target.value) ?? null);
                }}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                disabled={isExpensesLoading || (expenses.length === 0 && !currentOriginalMissing)}
              >
                <option value="">{isExpensesLoading ? 'Loading expenses…' : 'Select original expense'}</option>
                {currentOriginalMissing && (
                  <option value={tx.refundForTransactionId!}>{tx.refundForDescription ?? 'Current original expense'}</option>
                )}
                {expenses.map((expense) => (
                  <option key={expense.id} value={expense.id}>
                    {formatExpense(expense)}
                  </option>
                ))}
              </select>
              {!isExpensesLoading && expenses.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  {search ? `No expense matches "${search}".` : 'Add the original expense before linking this refund.'}
                </p>
              )}
            </div>
          )}

          {selectedRefund && (
            <div className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground space-y-1">
              <p>Original expense: <INRDisplay amount={tx.amount} /></p>
              {currentExpenseRefundedAmount > 0 && <p>Already refunded: <INRDisplay amount={currentExpenseRefundedAmount} /></p>}
              <p>This refund: <INRDisplay amount={selectedRefund.amount} /></p>
              <p>Net after this refund: <INRDisplay amount={Math.max(expenseNetAfterRefund ?? 0, 0)} /></p>
            </div>
          )}

          {selectedExpense && (
            <div className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground space-y-1">
              <p>Original expense: <INRDisplay amount={selectedExpense.amount} /></p>
              {selectedRefundedAmount > 0 && <p>Already refunded: <INRDisplay amount={selectedRefundedAmount} /></p>}
              <p>Net after this refund: <INRDisplay amount={Math.max(selectedNetAfterRefund ?? 0, 0)} /></p>
            </div>
          )}

          {isOriginalExpense && tx.refunds && tx.refunds.length > 0 && (
            <div className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground space-y-1">
              <p className="font-medium text-foreground">Linked refunds</p>
              {tx.refunds.map((refund) => (
                <p key={refund.id}>
                  {formatDate(refund.date)} · {refund.description} · <INRDisplay amount={Number(refund.amount)} />
                </p>
              ))}
            </div>
          )}

          {isOriginalExpense && (
            <p className="text-xs text-muted-foreground">
              To remove or change an existing refund, open the linked income transaction and use Change Refund Link.
            </p>
          )}

          {linkMutation.isError && (
            <p className="text-sm text-destructive">
              {(linkMutation.error as any)?.response?.data?.message ?? 'Link failed'}
            </p>
          )}

          <div className="flex justify-end gap-3">
            {isEditing && isRefundTransaction && (
              <Button
                variant="destructive"
                onClick={() => removeMutation.mutate()}
                disabled={linkMutation.isPending || removeMutation.isPending}
                className="mr-auto"
              >
                {removeMutation.isPending ? 'Removing…' : 'Remove Link'}
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button
              onClick={() => linkMutation.mutate()}
              disabled={!(isOriginalExpense ? refundTransactionId : refundForTransactionId) || linkMutation.isPending || removeMutation.isPending}
            >
              {linkMutation.isPending ? 'Saving…' : 'Save Link'}
            </Button>
          </div>
        </div>
      </div>
    </ModalScope>
  );
}

interface DocumentAttachment {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  createdAt: string;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function TransactionDocumentsModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  function selectFile(f: File | null) {
    const tooLarge = f ? fileTooLargeMessage(f, MAX_DOCUMENT_BYTES) : null;
    setFileError(tooLarge);
    if (tooLarge && fileRef.current) fileRef.current.value = '';
    setFile(tooLarge ? null : f);
  }

  const { data: documents = [], isLoading } = useQuery({
    queryKey: ['documents', 'Transaction', tx.id],
    queryFn: () => api.get<{ data: DocumentAttachment[] }>('/documents', {
      params: { entityType: 'Transaction', entityId: tx.id },
    }).then((r) => r.data.data),
  });

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('No file selected');
      const formData = new FormData();
      formData.append('file', file);
      formData.append('entityType', 'Transaction');
      formData.append('entityId', tx.id);
      return api.post('/documents', formData, { headers: { 'Content-Type': 'multipart/form-data' } });
    },
    onSuccess: () => {
      setFile(null);
      if (fileRef.current) fileRef.current.value = '';
      qc.invalidateQueries({ queryKey: ['documents', 'Transaction', tx.id] });
      toast({ title: 'Document uploaded', variant: 'success' });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/documents/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['documents', 'Transaction', tx.id] });
      toast({ title: 'Document deleted', variant: 'success' });
    },
  });

  async function downloadDocument(doc: DocumentAttachment) {
    const res = await api.get(`/documents/${doc.id}/download`, { responseType: 'blob' });
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <ModalScope onClose={onClose}>
      <div className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]">
        <div role="dialog" aria-modal="true" className="bg-card rounded-2xl border border-border shadow-popover w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-semibold">Documents</h2>
              <p className="text-sm text-muted-foreground truncate max-w-sm">{tx.description}</p>
            </div>
            <Button variant="ghost" size="icon" onClick={onClose}><X className="h-4 w-4" /></Button>
          </div>

          <div className="space-y-2">
            <Label required>Upload receipt or proof</Label>
            <div className="flex gap-2">
              <Input
                ref={fileRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.csv,.txt,.doc,.docx"
                onChange={(e) => selectFile(e.target.files?.[0] ?? null)}
              />
              <Button onClick={() => uploadMutation.mutate()} disabled={!file || uploadMutation.isPending}>
                {uploadMutation.isPending ? 'Uploading…' : 'Upload'}
              </Button>
            </div>
            {fileError && <p role="alert" className="text-sm text-destructive">{fileError}</p>}
            {uploadMutation.isError && (
              <p className="text-sm text-destructive">{(uploadMutation.error as any)?.response?.data?.message ?? 'Upload failed'}</p>
            )}
          </div>

          <div className="border rounded-lg divide-y">
            {isLoading ? (
              <p className="p-3 text-sm text-muted-foreground">Loading documents…</p>
            ) : documents.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">No documents attached</p>
            ) : documents.map((doc) => (
              <div key={doc.id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{doc.fileName}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatFileSize(doc.fileSize)} · {formatDate(doc.createdAt)}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button variant="ghost" size="icon" title="Download document" onClick={() => downloadDocument(doc)}>
                    <Download className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="Delete document"
                    className="text-destructive hover:text-destructive"
                    onClick={() => deleteMutation.mutate(doc.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </ModalScope>
  );
}

// Tab ids are the frozen URL contract (`?tab=<id>`) — mirrors the pattern in
// Assets.tsx. Labels are free to change; ids are not.
const TABS = ['transactions', 'recurring', 'subscriptions', 'import'] as const;
type TxTab = (typeof TABS)[number];
const DEFAULT_TAB: TxTab = 'transactions';
const TAB_LABELS: Record<TxTab, string> = {
  transactions: 'Transactions',
  recurring: 'Recurring',
  subscriptions: 'Subscriptions',
  import: 'Import',
};
// Tabs where the sidebar's "Everyone" cannot mean the whole family: an import lands in
// one person's accounts (`viewUserId ?? user.id` below). Recurring is family-wide under
// "Everyone" (each rule shows its owner), so it needs no note. These say so under the title instead of letting
// "Showing: Everyone" misrepresent them. A Record, so a new tab can't compile without
// deciding.
const OWN_DATA_WHEN_EVERYONE: Record<TxTab, boolean> = {
  transactions: false,
  recurring: false,
  subscriptions: false,
  import: true,
};
// Array membership, NOT an object-key lookup (`TAB_LABELS[raw]`): a plain object's
// inherited keys ('constructor', 'toString', '__proto__', ...) are truthy lookups too,
// which would wrongly accept `?tab=constructor` as a valid tab. `TABS.includes` has no
// prototype chain to fall into.
function isTab(v: string): v is TxTab {
  return (TABS as readonly string[]).includes(v);
}

/** What a transfer leg is: a card bill, cash in or out, an external transfer, or a plain transfer. */
function transferLabel(tx: Transaction): string {
  const debit = tx.type === 'EXPENSE';
  if (tx.isCreditCardBillPayment) return `CC Bill Payment ${debit ? 'Debit' : 'Credit'}`;
  if (!tx.isOneSidedTransfer && tx.isCashLeg) return tx.isCashWithdrawal ? 'Cash Withdrawal' : 'Cash Deposit';
  if (tx.isOneSidedTransfer && tx.transferExternalAccount) {
    return `${debit ? 'Transfer to' : 'Transfer from'} ${tx.transferExternalAccount}`;
  }
  return `Transfer ${debit ? 'Debit' : 'Credit'}`;
}

/** "From HDFC ****4021 · To SBI ****1188", from this leg's point of view. */
function transferRoute(tx: Transaction): string | null {
  const debit = tx.type === 'EXPENSE';
  const other = tx.isOneSidedTransfer
    ? (tx.transferExternalAccount?.trim() || 'External account')
    : (debit && tx.isCreditCardBillPayment ? tx.creditCardAccountName : tx.transferCounterpartyAccountName);
  if (!tx.bankAccountName && !other) return null;
  return debit
    ? `From ${tx.bankAccountName ?? '—'} · To ${other ?? '—'}`
    : `From ${other ?? '—'} · To ${tx.bankAccountName ?? '—'}`;
}

/** The SIP leg's allocation and mandate, as the old category cell showed them. */
function sipLines(tx: Transaction): string[] {
  const fin = (v?: number | null) => v !== null && v !== undefined && Number.isFinite(v);
  const units = fin(tx.sipUnits) ? Number(tx.sipUnits).toLocaleString('en-IN', { maximumFractionDigits: 4 }) : null;
  const nav = fin(tx.sipNav) ? formatINR(tx.sipNav as number) : null;
  const allocation = units && nav ? `${units} units @ ${nav}` : units ? `${units} units` : nav ? `NAV ${nav}` : fin(tx.sipAmount) ? `Allocated ${formatINR(tx.sipAmount as number)}` : null;
  const mandate = [
    fin(tx.sipMonthlyAmount) ? `Monthly ${formatINR(tx.sipMonthlyAmount as number)}` : null,
    tx.sipDate ? `SIP next ${formatNextOccurrence(tx.sipDate)}` : null,
  ].filter(Boolean).join(' · ');
  return [allocation && `Allocation: ${allocation}`, mandate && `Mandate: ${mandate}`].filter(Boolean) as string[];
}

/**
 * What a row pays, for one that needs no category: a SIP debit, a loan EMI or prepayment,
 * an insurance premium, a payment into a holding. Shown where a row without a category would say "Needs a category".
 */
function linkedLabel(tx: Transaction): string | null {
  if (tx.sipId || tx.sipTransactionId) return tx.sipName ? `SIP · ${tx.sipName}` : 'SIP';
  if (tx.insurancePolicyId) return tx.insurancePolicyName ? `Insurance premium · ${tx.insurancePolicyName}` : 'Insurance premium';
  if (tx.loanId) return `${tx.isPrepaymentPayment ? 'Prepayment' : 'Loan EMI'}${tx.loanName ? ` · ${tx.loanName}` : ''}`;
  if (tx.advanceTaxFy) return `Advance tax · FY ${tx.advanceTaxFy}`;
  return assetLinkLabel(tx);
}

/** Lines under the amount in the detail pane: what the row is linked to. */
function linkedLines(tx: Transaction): string[] {
  if (tx.transferPairId) return [transferRoute(tx)].filter(Boolean) as string[];
  if (tx.sipId || tx.sipTransactionId) return [tx.sipName ? `SIP: ${tx.sipName}` : 'SIP', ...sipLines(tx)];
  if (tx.insurancePolicyId) return [[tx.insurancePolicyName, tx.insuranceProviderName].filter(Boolean).join(' · ') || 'Insurance policy'];
  if (tx.loanId) return [`${tx.isPrepaymentPayment ? 'Prepayment' : 'EMI'}: ${tx.loanName ?? 'Loan'}`];
  if (tx.advanceTaxFy) return [`Advance tax: FY ${tx.advanceTaxFy}`];
  if (tx.refundForTransactionId) return [`Refund for: ${tx.refundForDescription ?? 'Original expense'}`];
  const holding = assetLinkLabel(tx);
  return holding ? [`${tx.type === 'INCOME' ? 'Capital back' : 'Invested'}: ${holding}`] : [];
}

export default function TransactionsPage() {
  const { selectedFY, setSelectedFY, fyOptions } = useFY();
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;
  // Bulk "Set account" targets: the viewed member's (or, family-wide, everyone's) live,
  // non-cash accounts. The cash account is reached through the payment mode instead.
  const { data: pickerAccounts = [], isSuccess: accountsLoaded } = useAccounts(viewUserId);
  const assignableAccounts = pickerAccounts.filter((a: any) => a.isActive !== false && !a.isCashAccount);
  const [showAdd, setShowAdd] = useState(false);
  // Quick add's draft ("450 swiggy dinner" from the ⌘K box), read once off the ?add=1 link.
  const [addPrefill, setAddPrefill] = useState<Partial<QuickAddDraft>>({});
  const [exporting, setExporting] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [deletingTx, setDeletingTx] = useState<Transaction | null>(null);
  const [convertingTx, setConvertingTx] = useState<Transaction | null>(null);
  const [convertingSIPTx, setConvertingSIPTx] = useState<Transaction | null>(null);
  const [linkingPolicyTx, setLinkingPolicyTx] = useState<Transaction | null>(null);
  const [linkingLoanTx, setLinkingLoanTx] = useState<Transaction | null>(null);
  const [linkingAssetTx, setLinkingAssetTx] = useState<Transaction | null>(null);
  const [linkingAdvanceTaxTx, setLinkingAdvanceTaxTx] = useState<Transaction | null>(null);
  const [linkingRefundTx, setLinkingRefundTx] = useState<Transaction | null>(null);
  const [documentsTx, setDocumentsTx] = useState<Transaction | null>(null);
  // The row opened in the detail pane, and a row being copied into a new one.
  const [detailId, setDetailId] = useState<string | null>(null);
  // The Recurring tab's create form, opened by this header's "New recurring rule".
  const [creatingRule, setCreatingRule] = useState(false);
  const importing = useIsMutating({ mutationKey: STATEMENT_IMPORT_KEY }) > 0;
  // Likewise the Subscriptions tab's add form, opened by "Add subscription".
  const [creatingSubscription, setCreatingSubscription] = useState(false);
  const [duplicateTx, setDuplicateTx] = useState<Transaction | null>(null);
  // Which loaded page of 50 the list shows (Previous / Next).
  const [pageIndex, setPageIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [bulkConfirmDelete, setBulkConfirmDelete] = useState(false);
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [isBulkCategorizing, setIsBulkCategorizing] = useState(false);
  const [bulkAccountId, setBulkAccountId] = useState('');
  const [isBulkAssigning, setIsBulkAssigning] = useState(false);
  const [bulkLoanId, setBulkLoanId] = useState('');
  const [isBulkLinkingLoan, setIsBulkLinkingLoan] = useState(false);
  const [bulkAssetKey, setBulkAssetKey] = useState('');
  const [isBulkLinkingAsset, setIsBulkLinkingAsset] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  // Any value not in TABS (missing, bogus, or a stale/hand-typed query param) must
  // fall back to the default tab, never render neither. Deliberately not normalized
  // back into the URL — an invalid `?tab=` stays visible in the address bar even
  // though the UI shows the default tab; normalizing would write searchParams and
  // re-trigger the "Auto-open add modal or filters from URL params" mount effect
  // below, which has its own documented history of an ordering bug (see its comment).
  const rawTab = searchParams.get('tab');
  const activeTab: TxTab = rawTab && isTab(rawTab) ? rawTab : DEFAULT_TAB;
  const panelId = usePanelId();
  function setActiveTab(tab: TxTab) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === DEFAULT_TAB) next.delete('tab');
      else next.set('tab', tab);
      return next;
    }, { replace: true });
  }
  const [showFilters, setShowFilters] = useState(false);
  // Opens on this month, as the tiles above it do; a deep link's dates, or another
  // financial year, open on exactly that instead.
  const location = useLocation();
  const [filters, setFilters] = useState<TxFilters>(() => {
    // A Reports drill-down shows the item's payments over the whole financial year.
    const link = linkFromUrl(searchParams, location.state);
    if (link) return { ...EMPTY_FILTERS, link };
    const startDate = searchParams.get('startDate') ?? '';
    const endDate = searchParams.get('endDate') ?? '';
    if (startDate || endDate || selectedFY !== getCurrentFY()) return { ...EMPTY_FILTERS, startDate, endDate };
    return { ...EMPTY_FILTERS, ...monthDates(getISTMonthKey(new Date())) };
  });
  /** Clears what narrows the list, keeping the month being looked at. */
  const clearFilters = () => {
    setFilters((f) => (isWholeMonth(f) ? { ...EMPTY_FILTERS, startDate: f.startDate, endDate: f.endDate } : EMPTY_FILTERS));
    setShowCategoryDropdown(false);
  };
  // Another financial year chosen elsewhere: a month of the old one would match nothing.
  useEffect(() => {
    setFilters((f) => (isWholeMonth(f) && fyOfMonth(f.startDate.slice(0, 7)) !== selectedFY
      ? { ...f, startDate: '', endDate: '' }
      : f));
  }, [selectedFY]);
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);
  const categoryDropdownRef = useRef<HTMLDivElement>(null);

  const activeFilterCount =
    (filters.search ? 1 : 0) +
    filters.types.length +
    (filters.uncategorized ? 0 : filters.categoryIds.length) +
    filters.paymentModes.length +
    ((filters.startDate || filters.endDate) && !isWholeMonth(filters) ? 1 : 0) +
    (filters.bankAccountId ? 1 : 0) +
    (filters.uncategorized ? 1 : 0) +
    (filters.link ? 1 : 0);

  // Clear selection whenever the visible dataset changes
  useEffect(() => {
    setSelectedIds(new Set());
    setBulkConfirmDelete(false);
    setBulkAssetKey('');
    setPageIndex(0);
  }, [filters, selectedFY, viewUserId]);

  // Auto-open add modal or filters from URL params
  useEffect(() => {
    // Wait for `user` before acting: the form's For (an admin's choice of member) starts
    // from who they are, and the `add` param is stripped in the same pass.
    if (!user) return;

    const shouldOpenAdd = searchParams.get('add') === '1';
    if (shouldOpenAdd) {
      setAddPrefill(draftFromParams(searchParams));
      // An admin in the whole-family view adds for themselves by default and can pick
      // another member under For; the page's own view does not change.
      setShowAdd(true);
    }
    if (searchParams.get('startDate') || searchParams.get('endDate')) {
      setShowFilters(true);
    }
    const hasLink = LINK_PARAMS.some((param) => searchParams.get(param));
    if (searchParams.get('add') || searchParams.get('import') || searchParams.get('startDate') || searchParams.get('endDate') || hasLink) {
      setSearchParams((prev) => {
        const next = new URLSearchParams();
        // ?import=1 is the old "Import statement" deep link: it now means the Import tab.
        const tab = prev.get('import') === '1' ? 'import' : prev.get('tab');
        if (tab) next.set('tab', tab);
        return next;
      }, { replace: true });
    }
  }, [searchParams, setSearchParams, user]);

  // Close category dropdown on outside press
  useOutsideDismiss(categoryDropdownRef, showCategoryDropdown, () => setShowCategoryDropdown(false));

  function toggleFilter(field: 'types' | 'categoryIds' | 'paymentModes', value: string) {
    setFilters(f => ({
      ...f,
      [field]: f[field].includes(value) ? f[field].filter(v => v !== value) : [...f[field], value],
    }));
  }

  const canEdit = (tx: Transaction) =>
    user?.role === 'ADMIN' || user?.id === tx.userId;
  // A prepayment's own payment is locked (it is what lowered the loan balance): the server
  // refuses converting or relinking it, so the menu doesn't offer it.
  const canConvertToTransfer = (tx: Transaction) =>
    canEdit(tx)
    && !tx.isPrepaymentPayment
    && !tx.transferPairId
    && !tx.sipId
    && !tx.sipTransactionId
    && !tx.insurancePolicyId
    && !tx.subscriptionId
    && !tx.advanceTaxFy
    && !tx.refundForTransactionId
    && !assetLinkOf(tx)
    && (tx.refundedAmount ?? 0) === 0
    // No account is not a reason to hide it: the dialog explains and lets one be set.
    && (tx.type === 'EXPENSE' || tx.type === 'INCOME');
  const canConvertToSIP = (tx: Transaction) =>
    canEdit(tx) && !tx.isPrepaymentPayment && !tx.transferPairId && !tx.sipId && !tx.sipTransactionId && !tx.insurancePolicyId
    && !tx.subscriptionId && !tx.advanceTaxFy && !assetLinkOf(tx) && (tx.refundedAmount ?? 0) === 0 && tx.type === 'EXPENSE';
  const canManageSIPLink = (tx: Transaction) =>
    canEdit(tx) && !tx.transferPairId && !tx.subscriptionId && !!(tx.sipId || tx.sipTransactionId) && tx.type === 'EXPENSE';
  const canManagePolicyLink = (tx: Transaction) =>
    canEdit(tx) && !tx.isPrepaymentPayment && !tx.transferPairId && !tx.sipId && !tx.sipTransactionId && !tx.subscriptionId && !tx.advanceTaxFy && !assetLinkOf(tx)
    && (tx.refundedAmount ?? 0) === 0 && tx.type === 'EXPENSE';
  const canManageLoanLink = (tx: Transaction) =>
    canManagePolicyLink(tx) && !tx.insurancePolicyId && !tx.refundForTransactionId;
  const canManageRefundLink = (tx: Transaction) =>
    canEdit(tx)
    && !tx.transferPairId
    && !tx.sipId
    && !tx.sipTransactionId
    && !tx.insurancePolicyId
    && !tx.advanceTaxFy
    && !assetLinkOf(tx)
    && (tx.type === 'INCOME' || tx.type === 'EXPENSE');
  // A payment into (EXPENSE) or capital returned from (INCOME) a holding: plain row with no other link or refunds.
  const canManageAssetLink = (tx: Transaction) =>
    canEdit(tx) && !tx.isPrepaymentPayment && !tx.transferPairId && !tx.sipId && !tx.sipTransactionId
    && !tx.insurancePolicyId && !tx.loanId && !tx.subscriptionId && !tx.advanceTaxFy && !tx.refundForTransactionId
    && (tx.refundedAmount ?? 0) === 0 && (tx.type === 'EXPENSE' || tx.type === 'INCOME');
  // An advance tax payment: a plain expense with no other link and no refunds against it.
  const canManageAdvanceTaxLink = (tx: Transaction) =>
    canEdit(tx) && !tx.isPrepaymentPayment && !tx.transferPairId && !tx.sipId && !tx.sipTransactionId
    && !tx.insurancePolicyId && !tx.loanId && !tx.subscriptionId && !tx.refundForTransactionId && !assetLinkOf(tx)
    && (tx.refundedAmount ?? 0) === 0 && tx.type === 'EXPENSE';

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function handleBulkDelete() {
    setIsBulkDeleting(true);
    try {
      const ids = [...selectedIds];
      const results = await Promise.allSettled(ids.map((id) => api.delete(`/transactions/${id}`)));
      const failed = results.filter((r) => r.status === 'rejected').length;
      const succeeded = ids.length - failed;
      invalidateTransactionMutationCaches(qc);
      if (failed === 0) {
        toast({ title: `Deleted ${succeeded} transaction${succeeded !== 1 ? 's' : ''}`, variant: 'success' });
      } else {
        toast({ title: `Deleted ${succeeded} of ${ids.length} (${failed} failed)`, variant: 'warning' });
      }
      const kept = keptBalanceToast(results.flatMap((r) => (
        r.status === 'fulfilled' ? r.value.data?.data?.statementBalancesKept ?? [] : []
      )));
      if (kept) toast(kept);
      setSelectedIds(new Set());
      setBulkConfirmDelete(false);
    } finally {
      setIsBulkDeleting(false);
    }
  }

  async function handleBulkCategorize() {
    if (!bulkCategoryId) return;
    setIsBulkCategorizing(true);
    try {
      // A category fits only its own type; the backend rejects the rest. Skip rows we
      // KNOW won't fit rather than fire requests that must fail — but still send any row
      // whose type isn't loaded, and let the backend decide (never silently drop it).
      const category = categories.find((c: any) => c.id === bulkCategoryId);
      const typeById = new Map(transactions.map((t) => [t.id, t.type]));
      const selected = [...selectedIds];
      const ids = selected.filter((id) => {
        const type = typeById.get(id);
        return !category || type === undefined || type === category.type;
      });
      const skipped = selected.length - ids.length;
      const results = await Promise.allSettled(ids.map((id) => api.put(`/transactions/${id}`, { categoryId: bulkCategoryId })));
      const failed = results.filter((r) => r.status === 'rejected').length;
      const succeeded = ids.length - failed;
      // Category-only change: transactionService.ts's updateTransaction gates all
      // balance/loan recalculation on amountChanged/typeChanged/cashAccountNewlyLinked,
      // none of which a categoryId-only PUT can set — accounts/loans deliberately NOT
      // invalidated here (see the sibling bulk-delete, which does need them).
      invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
      // A failed row's own reason already reaches the user via the global api:error toast;
      // a skipped row's reason is ours to give, and must be reported even when others fail.
      if (failed === 0 && skipped === 0) {
        toast({ title: `Categorized ${succeeded} transaction${succeeded !== 1 ? 's' : ''}`, variant: 'success' });
      } else {
        const outcome = failed > 0 ? `Categorized ${succeeded} of ${ids.length} (${failed} failed)` : `Categorized ${succeeded}`;
        const categoryType = category ? String(category.type).toLowerCase() : '';
        toast({
          title: skipped > 0 ? `${outcome} · skipped ${skipped}` : outcome,
          description: skipped > 0
            ? `${category.name} is ${categoryType === 'expense' ? 'an expense' : 'an income'} category, so transactions of other types were skipped.`
            : undefined,
          variant: 'warning',
        });
      }
      setSelectedIds(new Set());
      setBulkCategoryId('');
    } finally {
      setIsBulkCategorizing(false);
    }
  }

  async function handleBulkAssignAccount() {
    const ids = [...selectedIds];
    if (ids.length > ASSIGN_ACCOUNT_LIMIT) {
      toast({ title: `Set the account for at most ${ASSIGN_ACCOUNT_LIMIT} transactions at a time`, variant: 'warning' });
      return;
    }
    const account = assignableAccounts.find((a: any) => a.id === bulkAccountId);
    setIsBulkAssigning(true);
    try {
      const result = await assignAccount(ids, bulkAccountId);
      // Balances moved: accounts are invalidated along with the rows.
      invalidateTransactionMutationCaches(qc);
      toast(describeAssignResult(result, account ? formatAccountOption(account, { showOwner: isViewingFamilyWide }) : 'the account'));
      setSelectedIds(new Set());
      setBulkAccountId('');
    } catch {
      // The global api:error toast carries the server's reason; the selection stays for a retry.
    } finally {
      setIsBulkAssigning(false);
    }
  }

  async function handleBulkLinkLoan() {
    const ids = [...selectedIds];
    if (ids.length > LINK_LOAN_LIMIT) {
      toast({ title: `Link at most ${LINK_LOAN_LIMIT} transactions at a time`, variant: 'warning' });
      return;
    }
    const loan = bulkLoans.find((l) => l.id === bulkLoanId);
    setIsBulkLinkingLoan(true);
    try {
      const result = await linkLoanBulk(ids, bulkLoanId);
      invalidateTransactionMutationCaches(qc);
      toast(describeLinkLoanResult(result, loan ? loan.lenderName : 'the loan'));
      setSelectedIds(new Set());
      setBulkLoanId('');
    } catch {
      // The global api:error toast carries the server's reason; the selection stays for a retry.
    } finally {
      setIsBulkLinkingLoan(false);
    }
  }

  async function handleBulkLinkAsset() {
    const ids = [...selectedIds];
    if (ids.length > LINK_ASSET_LIMIT) {
      toast({ title: `Link at most ${LINK_ASSET_LIMIT} transactions at a time`, variant: 'warning' });
      return;
    }
    const sep = bulkAssetKey.indexOf(':');
    const kind = bulkAssetKey.slice(0, sep) as AssetLinkKind;
    const id = bulkAssetKey.slice(sep + 1);
    const opt = bulkAssetOptions?.[kind]?.find((o) => o.id === id);
    setIsBulkLinkingAsset(true);
    try {
      const result = await linkAssetBulk(ids, kind, id);
      invalidateTransactionMutationCaches(qc);
      toast(describeLinkAssetResult(result, opt ? opt.name : ASSET_LINKS[kind].label.toLowerCase()));
      setSelectedIds(new Set());
      setBulkAssetKey('');
    } catch {
      // The global api:error toast carries the server's reason; the selection stays for a retry.
    } finally {
      setIsBulkLinkingAsset(false);
    }
  }

  async function handleExport() {
    setExporting(true);
    try {
      await downloadTransactionsCsv(selectedFY, viewUserId);
    } finally {
      setExporting(false);
    }
  }

  const { data: categories = [] } = useCategories();
  const { data: bulkLoans = [] } = useLoans(viewUserId);
  const { data: bulkAssetOptions } = useQuery({
    queryKey: ['asset-link-options', 'scope', viewUserId ?? 'all'],
    queryFn: () => fetchBulkAssetLinkOptions(viewUserId),
    enabled: selecting,
  });
  const hasBulkAssets = !!bulkAssetOptions && ASSET_LINK_KINDS.some((k) => bulkAssetOptions[k].length > 0);
  const { data: budgetActuals = [] } = useBudgetsVsActuals(selectedFY, viewUserId);

  // categoryId -> hex color, for the mobile card's category chip (previously flat gray
  // regardless of category, unlike every other color-coded chip in the app).
  const categoryColorById = useMemo(
    () => new Map(categories.map((c: any) => [c.id, c.color as string | null])),
    [categories],
  );

  // Typed text is debounced before it reaches the query — search is server-side (it goes
  // over the wire in fetchTransactions), so every keystroke would otherwise fire its own
  // request. The chip and date filters are NOT routed through this: they change on click,
  // not on every keystroke, so they stay instant.
  const debouncedSearch = useDebounced(filters.search, 300);
  const isSearchPending = filters.search !== debouncedSearch;
  const queryFilters = useMemo(
    () => ({ ...filters, search: debouncedSearch }),
    [filters, debouncedSearch],
  );

  const {
    data,
    isLoading,
    isFetchingNextPage,
    fetchNextPage,
    hasNextPage,
  } = useInfiniteQuery({
    queryKey: ['transactions', selectedFY, queryFilters, viewUserId],
    queryFn: ({ pageParam }) => fetchTransactions(selectedFY, queryFilters, pageParam as string | undefined, viewUserId),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.pagination.hasMore ? lastPage.pagination.nextCursor : undefined,
    // The actual cursor fix: on a query-key change, keep showing the previous page's
    // data instead of going straight to `pending`. Without this, EVERY keystroke changed
    // the key, isLoading flipped true, and the (since removed) page-level
    // `if (isLoading) return <PageLoader />` threw away the entire page — search input
    // included — so the input lost focus after one letter.
    placeholderData: keepPreviousData,
  });

  // Avatar colour per member, keyed by user id and assigned by position in the family
  // list. Positional assignment means two members can never share a fallback colour —
  // which a name hash could not guarantee, and matters because the compact avatar drops
  // the name. An explicit colorTag still wins; this only fills the gap.
  // Hooks stay unconditional: this component has no early return — the loader is scoped
  // to the transactions list below. Don't reintroduce one; it would blank the other tabs.
  const memberFallbackColors = useMemo(() => buildMemberColorMap(members), [members]);

  // The loader stands in for the transactions tab's list only — never the whole page, or
  // the Recurring/Subscriptions tabs (and deep links to them) would sit blank until a list
  // they don't show had loaded.
  const transactions = data?.pages.flatMap((p) => p.data) ?? [];
  const total = data?.pages[0]?.pagination.total ?? 0;
  const { data: fyCount } = useQuery({
    queryKey: ['transactions', selectedFY, 'fy-count', viewUserId],
    queryFn: () => fetchFYCount(selectedFY, viewUserId),
  });
  const showMemberIndicator = isAdmin && !viewUserId;

  // Previous / Next walk the pages already loaded, fetching the next one on demand.
  const pages = data?.pages ?? [];
  const page = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const pageRows = pages[page]?.data ?? [];
  const pageStart = pages.slice(0, page).reduce((n, p) => n + p.data.length, 0);
  const canGoNext = page < pages.length - 1 || !!hasNextPage;
  async function goNext() {
    if (page >= pages.length - 1) await fetchNextPage();
    setPageIndex(page + 1);
  }
  const detailTx = detailId ? transactions.find((t) => t.id === detailId) ?? null : null;

  // Closing the pane hands focus back to the row that opened it (the first one on
  // screen: the table, compact list and day cards each carry one).
  const lastDetailId = useRef<string | null>(null);
  useEffect(() => {
    if (detailId) { lastDetailId.current = detailId; return; }
    const id = lastDetailId.current;
    lastDetailId.current = null;
    if (!id) return;
    const rows = [...document.querySelectorAll<HTMLElement>('[data-open-tx]')].filter((el) => el.dataset.openTx === id);
    const row = rows.find((el) => el.getClientRects().length > 0) ?? rows[0];
    row?.focus();
  }, [detailId]);

  // The period picker: the whole FY, one of its months so far, or another FY.
  const periodMonths = fyMonths(selectedFY, new Date()).filter((m) => m.state !== 'future').reverse();
  const monthRange = (year: number, monthIndex: number) => monthDates(`${year}-${String(monthIndex).padStart(2, '0')}`);
  const pickedMonth = periodMonths.find((m) => {
    const r = monthRange(m.year, m.monthIndex);
    return r.startDate === filters.startDate && r.endDate === filters.endDate;
  });
  const periodValue = !filters.startDate && !filters.endDate ? 'fy' : pickedMonth ? `m:${pickedMonth.year}-${pickedMonth.monthIndex}` : 'custom';
  const monthLong = (year: number, monthIndex: number) => new Date(year, monthIndex - 1, 1).toLocaleString('en-IN', { month: 'long' });
  const fyLabel = (fy: string) => `FY ${fy.replace('-', '–')}`;
  const periodName = pickedMonth ? monthLong(pickedMonth.year, pickedMonth.monthIndex) : periodValue === 'fy' ? fyLabel(selectedFY) : 'these dates';
  function onPeriodChange(value: string) {
    if (value === 'fy') setFilters((f) => ({ ...f, startDate: '', endDate: '' }));
    else if (value.startsWith('m:')) {
      const [y, m] = value.slice(2).split('-').map(Number);
      setFilters((f) => ({ ...f, ...monthRange(y, m) }));
    } else if (value.startsWith('fy:')) {
      setSelectedFY(value.slice(3));
      setFilters((f) => ({ ...f, startDate: '', endDate: '' }));
    }
  }

  const accountLabel = (name?: string) => name?.replace(' ****', ' ··');

  function categoryPill(tx: Transaction) {
    const pill = 'inline-flex max-w-full items-center gap-1.5 truncate rounded-full px-2.5 py-1 text-xs font-semibold';
    if (tx.transferPairId) {
      const Icon = tx.isCreditCardBillPayment ? CreditCard : Repeat;
      return (
        <span className={cn(pill, tx.isCashLeg ? 'bg-success/[0.12] text-success-ink' : 'bg-muted text-muted-foreground')} title={transferRoute(tx) ?? undefined}>
          <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{transferLabel(tx)}</span>
        </span>
      );
    }
    if (tx.refundForTransactionId) return <span className={cn(pill, 'bg-caution/[0.12] text-caution-ink')} title={tx.refundForDescription ? `For ${tx.refundForDescription}` : undefined}><Undo2 className="h-3 w-3" aria-hidden="true" />Refund</span>;
    if (tx.sipId || tx.sipTransactionId) return <span className={cn(pill, 'bg-success/[0.12] text-success-ink')} title={tx.sipName}><TrendingUp className="h-3 w-3" aria-hidden="true" />SIP{tx.sipName ? ` · ${tx.sipName}` : ''}</span>;
    if (tx.insurancePolicyId) return <span className={cn(pill, 'bg-cyan/[0.12] text-cyan-ink')} title={tx.insurancePolicyName}><Shield className="h-3 w-3" aria-hidden="true" />Policy{tx.insurancePolicyName ? ` · ${tx.insurancePolicyName}` : ''}</span>;
    if (tx.loanId && tx.type === 'EXPENSE') return <span className={cn(pill, 'bg-violet/[0.12] text-violet-ink')} title={tx.loanName}><Landmark className="h-3 w-3" aria-hidden="true" />{tx.isPrepaymentPayment ? 'Prepayment' : 'EMI'}{tx.loanName ? ` · ${tx.loanName}` : ''}</span>;
    if (tx.advanceTaxFy) return <span className={cn(pill, 'bg-violet/[0.12] text-violet-ink')} title={`Advance tax · FY ${tx.advanceTaxFy}`}><ReceiptText className="h-3 w-3" aria-hidden="true" />Advance tax · FY {tx.advanceTaxFy}</span>;
    const holding = assetLinkLabel(tx);
    if (holding) return <span className={cn(pill, 'bg-success/[0.12] text-success-ink')} title={holding}><PiggyBank className="h-3 w-3" aria-hidden="true" /><span className="truncate">{holding}</span></span>;
    if (!tx.categoryName) return <span className="text-sm text-faint">—</span>;
    const soft = softAvatarStyle(tx.categoryId ? categoryColorById.get(tx.categoryId) : null);
    return (
      <span
        className={cn(
          'inline-flex max-w-full items-center gap-2 truncate text-[13px] font-medium',
          soft ? 'text-[color:var(--avatar-ink)] dark:text-[color:var(--avatar-ink-dark)]' : 'text-muted-foreground',
        )}
        style={(soft ?? undefined) as React.CSSProperties | undefined}
        title={tx.categoryName}
      >
        <span aria-hidden="true" className="h-[7px] w-[7px] shrink-0 rounded-full bg-current" />
        <span className="truncate">{tx.categoryName}</span>
      </span>
    );
  }

  const unmarkTransferMutation = useMutation({
    mutationFn: (id: string) => unmarkTransferLink(id),
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
      toast({ title: 'Transfer mark removed', variant: 'success' });
    },
    onError: (err: any) => {
      toast({
        title: 'Could not remove transfer mark',
        description: err?.response?.data?.message ?? 'Something went wrong',
        variant: 'error',
      });
    },
  });

  function markAsFor(tx: Transaction): MarkAsAction[] {
    const out: MarkAsAction[] = [];
    if (canConvertToTransfer(tx)) {
      out.push({ key: 'transfer', title: 'Transfer between my accounts', hint: 'Not spending; hidden from budgets', icon: <Repeat className="h-4 w-4" />, tone: 'bg-primary/[0.08] text-primary-text', onSelect: () => setConvertingTx(tx) });
      out.push({ key: 'card', title: 'Credit card payment', hint: 'Settles a card bill', icon: <CreditCard className="h-4 w-4" />, tone: 'bg-violet/[0.12] text-violet-ink', onSelect: () => setConvertingTx(tx) });
    }
    if (canEdit(tx) && tx.isOneSidedTransfer) {
      out.push({
        key: 'unmark-transfer',
        title: unmarkTransferMutation.isPending ? 'Removing…' : 'Remove transfer mark',
        hint: 'Return this row to a normal expense or income without changing balances',
        icon: <Undo2 className="h-4 w-4" />,
        tone: 'bg-caution/[0.12] text-caution-ink',
        disabled: unmarkTransferMutation.isPending,
        onSelect: () => {
          if (unmarkTransferMutation.isPending) return;
          unmarkTransferMutation.mutate(tx.id);
        },
      });
    }
    if (canConvertToSIP(tx)) out.push({ key: 'sip', title: 'SIP investment', hint: 'Links to a fund; updates units', icon: <TrendingUp className="h-4 w-4" />, tone: 'bg-success/[0.12] text-success-ink', onSelect: () => setConvertingSIPTx(tx) });
    if (canManageSIPLink(tx)) out.push({ key: 'sip', title: 'Change SIP link', hint: 'Move it to another SIP', icon: <TrendingUp className="h-4 w-4" />, tone: 'bg-success/[0.12] text-success-ink', onSelect: () => setConvertingSIPTx(tx) });
    if (canManageLoanLink(tx)) out.push({ key: 'loan', title: tx.loanId ? 'Change loan link' : 'Loan EMI', hint: 'Records it against a loan', icon: <Landmark className="h-4 w-4" />, tone: 'bg-violet/[0.12] text-violet-ink', onSelect: () => setLinkingLoanTx(tx) });
    if (canManageAssetLink(tx)) {
      out.push(tx.type === 'INCOME'
        ? { key: 'asset', title: assetLinkOf(tx) ? 'Change investment link' : 'Capital returned', hint: 'Redemption, maturity or sale proceeds; not counted as income', icon: <PiggyBank className="h-4 w-4" />, tone: 'bg-success/[0.12] text-success-ink', onSelect: () => setLinkingAssetTx(tx) }
        : { key: 'asset', title: assetLinkOf(tx) ? 'Change investment link' : 'Investment or deposit', hint: 'Counts as invested, not spent', icon: <PiggyBank className="h-4 w-4" />, tone: 'bg-success/[0.12] text-success-ink', onSelect: () => setLinkingAssetTx(tx) });
    }
    if (canManagePolicyLink(tx)) out.push({ key: 'policy', title: tx.insurancePolicyId ? 'Change policy link' : 'Insurance premium', hint: 'Links to a policy and 80C/80D', icon: <Shield className="h-4 w-4" />, tone: 'bg-danger/[0.10] text-danger-ink', onSelect: () => setLinkingPolicyTx(tx) });
    if (canManageAdvanceTaxLink(tx)) out.push({ key: 'advance-tax', title: tx.advanceTaxFy ? 'Change advance tax FY' : 'Advance tax', hint: 'Counts toward advance tax paid for the FY', icon: <ReceiptText className="h-4 w-4" />, tone: 'bg-violet/[0.12] text-violet-ink', onSelect: () => setLinkingAdvanceTaxTx(tx) });
    if (canManageRefundLink(tx)) {
      out.push(tx.type === 'EXPENSE'
        ? { key: 'refund', title: 'Link refund credit', hint: 'Ties a credit back to this spend', icon: <Undo2 className="h-4 w-4" />, tone: 'bg-caution/[0.12] text-caution-ink', onSelect: () => setLinkingRefundTx(tx) }
        : { key: 'refund', title: tx.refundForTransactionId ? 'Change refund link' : 'Mark as refund', hint: 'Offsets an earlier expense', icon: <Undo2 className="h-4 w-4" />, tone: 'bg-caution/[0.12] text-caution-ink', onSelect: () => setLinkingRefundTx(tx) });
    }
    return out;
  }

  const allSelectableIds = pageRows
    .filter((tx) => !tx.transferPairId && !tx.sipId && !tx.sipTransactionId && !assetLinkOf(tx) && canEdit(tx))
    .map((tx) => tx.id);
  const toggleUncategorized = () => {
    // The category dropdown is paused while this is on: close it rather than leave it
    // open-but-hidden, to reappear on its own when this turns off.
    setShowCategoryDropdown(false);
    setFilters((f) => ({ ...f, uncategorized: !f.uncategorized }));
  };

  const allSelected = allSelectableIds.length > 0 && allSelectableIds.every((id) => selectedIds.has(id));

  function toggleSelectAll() {
    setSelectedIds(allSelected ? new Set() : new Set(allSelectableIds));
  }

  // The month the tiles and the daily strip describe: the one the list is showing (a
  // whole month, or a day of one), else this month, else the chosen FY's last month.
  const todayKey = getISTDateKey(new Date());
  const shownMonth = filters.startDate && filters.endDate && filters.startDate.slice(0, 7) === filters.endDate.slice(0, 7)
    ? filters.startDate.slice(0, 7) : null;
  const lastFYMonth = fyMonths(selectedFY, new Date()).filter((m) => m.state !== 'future').pop();
  const focusMonth = shownMonth
    ?? (fyOfMonth(todayKey.slice(0, 7)) === selectedFY || !lastFYMonth
      ? todayKey.slice(0, 7)
      : `${lastFYMonth.year}-${String(lastFYMonth.monthIndex).padStart(2, '0')}`);
  const selectedDay = filters.startDate && filters.startDate === filters.endDate ? filters.startDate : null;
  const { data: daily } = useQuery({ ...dailySpendQuery(focusMonth, viewUserId), enabled: activeTab === 'transactions' });
  const monthBudget = monthlyBudgetTotal(budgetActuals as Array<{ period: string; amount: number | string }>);
  const [fy0, fm0] = focusMonth.split('-').map(Number);
  const evenDaily = monthBudget > 0 ? monthBudget / new Date(Date.UTC(fy0, fm0, 0)).getUTCDate() : null;
  const scopeName = viewUserId
    ? memberFirstName(members.find((m: { id: string; name: string }) => m.id === viewUserId)?.name ?? '') || 'this member'
    : isAdmin ? 'whole family' : 'yours';
  function onDay(day: string | null) {
    setFilters((f) => ({ ...f, ...(day ? { startDate: day, endDate: day } : monthDates(focusMonth)) }));
  }

  // Totals for everything the filters match, not just this page: the summary line and
  // each day header's "Spent".
  const { data: summary } = useQuery({
    queryKey: ['transactions', 'summary', selectedFY, queryFilters, viewUserId],
    queryFn: () => fetchTransactionSummary(listParams(selectedFY, queryFilters, viewUserId)),
    enabled: activeTab === 'transactions',
    placeholderData: keepPreviousData,
  });
  const spentByDay = useMemo(() => new Map((summary?.byDay ?? []).map((d) => [d.date, d.spent])), [summary]);

  const { data: uncategorizedCount } = useUncategorizedCount(selectedFY, viewUserId);
  const { data: rules } = useQuery({ queryKey: ['recurring-rules', viewUserId], queryFn: () => fetchRecurringRules(viewUserId) });
  const { data: subscriptions } = useQuery({ queryKey: ['subscriptions', viewUserId], queryFn: () => subscriptionsApi.getAll(viewUserId) });
  const tabCount: Partial<Record<TxTab, number>> = { recurring: rules?.length, subscriptions: subscriptions?.length };

  // The quick period chips: the two latest months of the year, and all of it.
  const quickMonths = periodMonths.slice(0, 2);
  const quickValue = periodValue === 'fy' || quickMonths.some((m) => periodValue === `m:${m.year}-${m.monthIndex}`) ? periodValue : null;
  const typeValue = filters.types.length === 1 ? filters.types[0] : filters.types.length ? 'mixed' : 'all';

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        subtitle={activeTab === 'import' ? 'Transactions › Import'
          : activeTab === 'recurring' ? 'Scheduled recurring entries'
          : activeTab === 'subscriptions' ? 'Recurring subscriptions' : activeTab === 'transactions' ? (
          <>
            {/* Not "0" while the first page is still loading. */}
            {activeFilterCount > 0
              ? <>{isLoading ? '…' : total.toLocaleString('en-IN')} transactions match</>
              : <>{fyCount === undefined ? '…' : fyCount.toLocaleString('en-IN')} transactions{' '}
                  {selectedFY === getCurrentFY() ? 'this financial year' : `in ${fyLabel(selectedFY)}`}</>}
          </>
        ) : undefined}
        title={activeTab === 'import' ? 'Import a bank statement' : 'Transactions'}
        controls={activeTab === 'import' ? (
          <Button variant="outline" className="h-11" onClick={() => setActiveTab('transactions')} disabled={importing}>Cancel</Button>
        ) : undefined}
        action={activeTab === 'recurring' ? (
          <HeaderAction label="New recurring rule" onClick={() => setCreatingRule(true)} />
        ) : activeTab === 'subscriptions' ? (
          // A new subscription needs one owner, so the family-wide view has no Add (the
          // tab says why).
          !(isAdmin && !viewUserId) && <HeaderAction label="Add subscription" onClick={() => setCreatingSubscription(true)} />
        ) : activeTab === 'transactions' && (
          // Same ?add=1 deep link as Home's. On a phone, Add is the tab bar's +.
          <HeaderAction label="Add transaction" to="/transactions?add=1" className="hidden md:inline-flex" />
        )}
      >
        {isAdmin && !viewUserId && OWN_DATA_WHEN_EVERYONE[activeTab] && (
          <OwnDataNote reason="statements import to one member's account" />
        )}
      </PageHeader>

      <PageTabs
        label="Transactions sections"
        tabs={TABS.map((id) => ({ id, label: TAB_LABELS[id], count: tabCount[id] }))}
        value={activeTab}
        onChange={setActiveTab}
        panelId={panelId}
      />

      <div {...tabPanelProps(panelId, activeTab)} className="space-y-4">

      {activeTab === 'transactions' && (
        <>
          <TransactionStats fy={selectedFY} viewUserId={viewUserId} month={focusMonth} />
          {daily && (
            <DailySpendStrip
              month={focusMonth}
              days={daily.days}
              total={daily.total}
              today={todayKey}
              selectedDay={selectedDay}
              onDay={onDay}
              scope={scopeName}
              evenDaily={evenDaily}
            />
          )}
        </>
      )}

      {activeTab === 'recurring' && (
        <RecurringRulesPage viewUserId={viewUserId} creating={creatingRule} onCreatingChange={setCreatingRule} />
      )}
      {activeTab === 'subscriptions' && (
        <SubscriptionsPage viewUserId={viewUserId} creating={creatingSubscription} onCreatingChange={setCreatingSubscription} />
      )}
      {/* Keyed by whose import it is: switching member mid-import must not keep the
          previous member's chosen account, file or result. */}
      {activeTab === 'import' && (
        <ImportPanel key={viewUserId ?? user?.id} onClose={() => setActiveTab('transactions')} targetUserId={viewUserId ?? user?.id} />
      )}

      {activeTab === 'transactions' && (
        <section aria-label="Transactions list" data-card="" data-card-md="" className="min-w-0 md:rounded-[17px] md:border md:border-border md:bg-card md:p-6 md:shadow-card">
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]">
            <div className="relative md:col-span-2 lg:col-span-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                aria-label="Search transactions"
                placeholder="Search payee, note or amount"
                value={filters.search}
                onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
                className="h-11 rounded-xl border-border bg-card pl-10"
              />
              {/* The list is still showing the PREVIOUS term's rows while this one
                  settles (keepPreviousData keeps the input mounted): say so. */}
              {isSearchPending && (
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">Searching…</span>
              )}
            </div>
            {/* Category multi-select dropdown */}
            <div ref={categoryDropdownRef} className="relative min-w-0">
              <button
                type="button"
                onClick={() => setShowCategoryDropdown(v => !v)}
                // Kept, not cleared: the picks come back when the toggle is turned off.
                disabled={filters.uncategorized}
                aria-describedby={filters.uncategorized ? 'category-filter-paused' : undefined}
                aria-label="Categories"
                className="flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 text-[14px] transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-card"
              >
                <span className="truncate">
                  {filters.uncategorized
                    ? 'Any category'
                    : filters.categoryIds.length === 0
                      ? 'All categories'
                      : `${filters.categoryIds.length} selected`}
                </span>
                <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', showCategoryDropdown && 'rotate-180')} />
              </button>
              {filters.uncategorized && (
                <p id="category-filter-paused" className="mt-1 text-xs text-muted-foreground">
                  Not used while showing transactions that need a category.
                </p>
              )}
              {showCategoryDropdown && (
                <div className="absolute left-0 top-full z-20 mt-1 max-h-52 w-64 overflow-y-auto rounded-md border border-border bg-popover shadow-md">
                  {categories.length === 0 ? (
                    <p className="px-3 py-2 text-sm text-muted-foreground">No categories</p>
                  ) : (
                    toCategoryTreeOptions(categories).map(({ category: c, depth }) => (
                      <label
                        key={c.id}
                        className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted"
                        style={{ paddingLeft: 12 + depth * 16 }}
                      >
                        <input
                          type="checkbox"
                          checked={filters.categoryIds.includes(c.id)}
                          onChange={() => toggleFilter('categoryIds', c.id)}
                          className="rounded"
                        />
                        <CategoryIcon name={c.name} icon={c.icon} size={14} />
                        {/* Name only: the indent and the parent directly above already
                            say where it sits, so repeating the path wastes the width. */}
                        <span>{c.name}</span>
                      </label>
                    ))
                  )}
                </div>
              )}
            </div>
            <select
              aria-label="Type"
              value={typeValue}
              onChange={(e) => setFilters((f) => ({ ...f, types: e.target.value === 'all' ? [] : [e.target.value] }))}
              className="h-11 min-w-0 rounded-xl border border-border bg-card px-3.5 text-[14px]"
            >
              <option value="all">All types</option>
              <option value="EXPENSE">Expenses</option>
              <option value="INCOME">Income</option>
              <option value="TRANSFER">Transfers</option>
              {typeValue === 'mixed' && <option value="mixed">{filters.types.length} types</option>}
            </select>
            <select
              aria-label="Account"
              value={filters.bankAccountId}
              onChange={(e) => setFilters((f) => ({ ...f, bankAccountId: e.target.value }))}
              className="h-11 min-w-0 rounded-xl border border-border bg-card px-3.5 text-[14px]"
            >
              <option value="">All accounts</option>
              {pickerAccounts.map((a: any) => (
                <option key={a.id} value={a.id}>{formatAccountOption(a, { showOwner: isViewingFamilyWide })}</option>
              ))}
            </select>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <ChipGroup
              label="Period"
              value={quickValue}
              onChange={onPeriodChange}
              options={[
                ...quickMonths.map((m) => ({ value: `m:${m.year}-${m.monthIndex}`, label: `${monthLong(m.year, m.monthIndex)} ${m.year}` })),
                { value: 'fy', label: periodMonths.length > 2 ? `All of ${fyLabel(selectedFY)}` : 'All' },
              ]}
            />
            <select
              aria-label="Another period"
              value={quickValue ? '' : periodValue}
              onChange={(e) => onPeriodChange(e.target.value)}
              className={cn(
                'h-10 rounded-full border px-3.5 text-[13.5px] font-medium sm:h-9',
                quickValue ? 'border-border bg-card text-muted-foreground' : 'border-primary bg-primary/10 text-primary-text',
              )}
            >
              <option value="" disabled>Earlier…</option>
              <optgroup label={fyLabel(selectedFY)}>
                {periodMonths.slice(2).map((m) => (
                  <option key={`${m.year}-${m.monthIndex}`} value={`m:${m.year}-${m.monthIndex}`}>{monthLong(m.year, m.monthIndex)} {m.year}</option>
                ))}
                {periodValue === 'custom' && <option value="custom">{selectedDay ? 'One day' : 'Custom dates'}</option>}
              </optgroup>
              <optgroup label="Another year">
                {fyOptions.filter((fy) => fy !== selectedFY).map((fy) => (
                  <option key={fy} value={`fy:${fy}`}>{fyLabel(fy)}</option>
                ))}
              </optgroup>
            </select>
            {selectedDay && (
              <button
                type="button"
                onClick={() => onDay(null)}
                aria-label={`Showing ${dayKeyLabel(selectedDay)} only. Show all days`}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-warning/10 pl-3.5 pr-2.5 text-[13.5px] font-semibold text-warning-ink sm:h-9"
              >
                {dayKeyLabel(selectedDay)} <X className="h-[15px] w-[15px]" aria-hidden="true" />
              </button>
            )}
            {filters.link && (
              <button
                type="button"
                onClick={() => setFilters((f) => ({ ...f, link: null }))}
                aria-label={`Showing payments to ${filters.link.label} only. Show all transactions`}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-violet/[0.12] pl-3.5 pr-2.5 text-[13.5px] font-semibold text-violet-ink sm:h-9"
              >
                {filters.link.label} <X className="h-[15px] w-[15px]" aria-hidden="true" />
              </button>
            )}
            {(uncategorizedCount !== undefined && (uncategorizedCount > 0 || filters.uncategorized)) && (
              <button
                type="button"
                aria-pressed={filters.uncategorized}
                onClick={toggleUncategorized}
                className={cn(
                  'h-10 rounded-full border px-3.5 text-[13.5px] font-medium transition-colors sm:h-9',
                  filters.uncategorized ? 'border-caution bg-caution/10 text-caution-ink' : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                Needs a category <span className="tabular-nums">{uncategorizedCount.toLocaleString('en-IN')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              aria-expanded={showFilters}
              aria-label="More filters"
              title="Payment mode and dates"
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:text-foreground sm:h-9 sm:w-9"
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              {activeFilterCount > 0 && (
                <span className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                  {activeFilterCount}
                </span>
              )}
            </button>
            {activeFilterCount > 0 && (
              <button type="button" onClick={clearFilters} className="h-9 rounded-full px-3 text-[13.5px] font-semibold text-primary-text hover:underline">
                Clear filters
              </button>
            )}
            {/* Not while the list itself is still loading: it would claim a count the
                page cannot show yet. */}
            {summary && !isLoading && (
              <p className="w-full text-[13px] text-muted-foreground lg:ml-auto lg:w-auto" aria-live="polite">
                {summary.count.toLocaleString('en-IN')} transaction{summary.count === 1 ? '' : 's'},{' '}
                {filters.link && filters.types.length === 0 && summary.paid != null ? (
                  // What the Reports row showed: a SIP's debits are investing, so "spent" would read ₹0.
                  // Holdings with returned capital only (e.g. cross-FY maturity) show "₹Y back" without a
                  // misleading ₹0 paid in / bogus period net; mixed periods show paid in, back, and net.
                  (summary.returned ?? 0) > 0 ? (
                    summary.paid === 0 ? (
                      <><Amount v={summary.returned!} className="font-semibold text-success-ink" /> back</>
                    ) : (
                      <>
                        <Amount v={summary.paid} className="font-semibold text-foreground" /> paid in,{' '}
                        <Amount v={summary.returned!} className="font-semibold text-success-ink" /> back{' '}
                        (net <Amount v={roundINR(summary.returned! - summary.paid)} signed tone="auto" className="font-semibold" />)
                      </>
                    )
                  ) : (
                    <><Amount v={summary.paid} className="font-semibold text-foreground" /> paid</>
                  )
                ) : (
                  <>
                    <Amount v={summary.spent} className="font-semibold text-foreground" /> spent,{' '}
                    <Amount v={summary.received} className="font-semibold text-foreground" /> in
                  </>
                )}
              </p>
            )}
          </div>

          {showFilters && (
            <div className="mt-4 space-y-4 rounded-2xl bg-muted/60 p-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">Payment mode</Label>
                <div className="flex flex-wrap gap-1.5">
                  {PAYMENT_MODES.map((mode) => {
                    const ModeIcon = PAYMENT_MODE_ICONS[mode];
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => toggleFilter('paymentModes', mode)}
                        aria-pressed={filters.paymentModes.includes(mode)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                          filters.paymentModes.includes(mode)
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-input bg-background text-foreground hover:bg-muted',
                        )}
                      >
                        <ModeIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {PAYMENT_MODE_LABELS[mode]}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-muted-foreground">From date</Label>
                  <Input type="date" value={filters.startDate} onChange={(e) => setFilters((f) => ({ ...f, startDate: e.target.value }))} className="text-sm" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium text-muted-foreground">To date</Label>
                  <Input type="date" value={filters.endDate} onChange={(e) => setFilters((f) => ({ ...f, endDate: e.target.value }))} className="text-sm" />
                </div>
              </div>
            </div>
          )}

          {/* Picking rows is a mode, so the list keeps the mock's checkbox-free look. */}
          {selecting && (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} className="rounded" aria-label="Select all on this page" />
                {selectedIds.size > 0 ? <span className="text-primary-text">{selectedIds.size} selected</span> : 'Select all'}
              </label>
              {selectedIds.size > 0 && (
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Assign category"
                    value={bulkCategoryId}
                    onChange={(e) => setBulkCategoryId(e.target.value)}
                    className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
                  >
                    <option value="">Assign category…</option>
                    {toCategoryTreeOptions(categories.filter((c: any) => c.type === 'INCOME' || c.type === 'EXPENSE')).map(({ category: c, depth }) => (
                      <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
                    ))}
                  </select>
                  <Button size="sm" variant="outline" onClick={handleBulkCategorize} disabled={!bulkCategoryId || isBulkCategorizing}>
                    {isBulkCategorizing ? 'Applying…' : 'Apply'}
                  </Button>
                  {/* For rows imported without an account: until they have one they can't be
                      marked as transfers, and their account balance doesn't include them. */}
                  <select
                    aria-label="Set account"
                    value={bulkAccountId}
                    onChange={(e) => setBulkAccountId(e.target.value)}
                    className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
                  >
                    <option value="">Set account…</option>
                    {assignableAccounts.map((a: any) => (
                      <option key={a.id} value={a.id}>{formatAccountOption(a, { showOwner: isViewingFamilyWide })}</option>
                    ))}
                  </select>
                  <Button size="sm" variant="outline" onClick={handleBulkAssignAccount} disabled={!bulkAccountId || isBulkAssigning}>
                    {isBulkAssigning ? 'Setting…' : 'Set'}
                  </Button>
                  {/* e.g. a statement's EMI debits: records them against the loan. */}
                  {bulkLoans.length > 0 && (
                    <>
                      <select
                        aria-label="Link to loan"
                        value={bulkLoanId}
                        onChange={(e) => setBulkLoanId(e.target.value)}
                        className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
                      >
                        <option value="">Link to loan…</option>
                        {bulkLoans.map((l) => (
                          <option key={l.id} value={l.id}>{formatLoanOption(l)}</option>
                        ))}
                      </select>
                      <Button size="sm" variant="outline" onClick={handleBulkLinkLoan} disabled={!bulkLoanId || isBulkLinkingLoan}>
                        {isBulkLinkingLoan ? 'Linking…' : 'Link'}
                      </Button>
                    </>
                  )}
                  {hasBulkAssets && (
                    <>
                      <select
                        aria-label="Link to investment"
                        value={bulkAssetKey}
                        onChange={(e) => setBulkAssetKey(e.target.value)}
                        className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
                      >
                        <option value="">Link to investment…</option>
                        {ASSET_LINK_KINDS.map((kind) => (
                          bulkAssetOptions![kind].length > 0 ? (
                            <optgroup key={kind} label={ASSET_LINKS[kind].heading}>
                              {bulkAssetOptions![kind].map((opt) => (
                                <option key={`${kind}:${opt.id}`} value={`${kind}:${opt.id}`}>
                                  {formatAssetOptionLabel(kind, opt)}
                                </option>
                              ))}
                            </optgroup>
                          ) : null
                        ))}
                      </select>
                      <Button size="sm" variant="outline" onClick={handleBulkLinkAsset} disabled={!bulkAssetKey || isBulkLinkingAsset}>
                        {isBulkLinkingAsset ? 'Linking…' : 'Link investment'}
                      </Button>
                    </>
                  )}
                  {bulkConfirmDelete ? (
                    <>
                      <span className="text-sm font-medium text-destructive">Delete {selectedIds.size}?</span>
                      <Button size="sm" variant="destructive" onClick={handleBulkDelete} disabled={isBulkDeleting}>
                        {isBulkDeleting ? 'Deleting…' : 'Confirm'}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setBulkConfirmDelete(false)}>Cancel</Button>
                    </>
                  ) : (
                    <Button size="sm" variant="outline" className="border-destructive/30 text-destructive hover:text-destructive" onClick={() => setBulkConfirmDelete(true)}>
                      <Trash2 className="mr-1 h-3.5 w-3.5" />Delete
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          {isLoading ? <PageLoader /> : pageRows.length === 0 ? (
            activeFilterCount > 0 ? (
              <div className="py-12 text-center">
                <p className="font-display text-[18px] font-semibold">No transactions match</p>
                <p className="mt-1 text-[14px] text-muted-foreground">Try another category or clear the filters.</p>
                <Button variant="outline" className="mt-3" onClick={clearFilters}>Clear filters</Button>
              </div>
              // Until the year's count is known (or if it failed), an empty month only
              // says the month is empty: "No transactions yet" needs the count to be 0.
            ) : isWholeMonth(filters) && fyCount !== 0 ? (
              <div className="py-12 text-center">
                <p className="text-sm text-muted-foreground">Nothing in {periodName} yet.</p>
                <Button variant="outline" className="mt-3" onClick={() => setFilters((f) => ({ ...f, startDate: '', endDate: '' }))}>
                  Show the whole year
                </Button>
              </div>
            ) : (
              accountsLoaded && pickerAccounts.length === 0 ? (
                // Nothing can be added or imported without an account, so that comes first.
                <EmptyState
                  icon={Landmark}
                  title="No transactions yet"
                  description="Add a bank account first to import statements or record transactions."
                >
                  <Button asChild className="h-11 px-[18px]"><Link to="/accounts">Add account</Link></Button>
                  <Button variant="outline" className="h-11" onClick={() => setActiveTab('import')}>Import statement</Button>
                </EmptyState>
              ) : (
                <EmptyState
                  icon={Receipt}
                  title="No transactions yet"
                  description="Add your first transaction or import a bank statement to start tracking."
                  actionLabel="Import a bank statement"
                  onAction={() => setActiveTab('import')}
                />
              )
            )
          ) : (
            <div className="mt-4">
              {groupByDay(pageRows).map((day) => {
                const spent = spentByDay.get(day.key) ?? 0;
                return (
                  <section key={day.key} aria-label={dayKeyLabel(day.key)}>
                    <div className="flex items-center justify-between border-b border-border py-2 text-[12.5px] text-muted-foreground">
                      <h3 className="font-semibold text-foreground">{dayKeyLabel(day.key)}</h3>
                      {spent > 0 && <span>Spent <Amount v={spent} className="font-medium text-foreground" /></span>}
                    </div>
                    <ul>
                      {day.rows.map((tx) => {
                        const pickable = !tx.transferPairId && !tx.sipId && !tx.sipTransactionId && !assetLinkOf(tx) && canEdit(tx);
                        const transfer = !!tx.transferPairId || tx.type === 'TRANSFER';
                        return (
                          <li
                            key={tx.id}
                            className={cn(
                              'relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-border py-3 transition-colors last:border-b-0 hover:bg-muted/60',
                              showMemberIndicator
                                ? 'md:grid-cols-[36px_minmax(0,1fr)_150px_110px_190px_112px] lg:grid-cols-[36px_minmax(0,1fr)_170px_120px_220px_120px]'
                                : 'md:grid-cols-[36px_minmax(0,1fr)_170px_220px_120px]',
                              selecting && 'pl-8',
                              selectedIds.has(tx.id) && 'bg-primary/5',
                            )}
                          >
                            {selecting && pickable && (
                              <input
                                type="checkbox"
                                checked={selectedIds.has(tx.id)}
                                onChange={() => toggleSelect(tx.id)}
                                className="absolute left-1.5 top-1/2 z-10 -translate-y-1/2 rounded"
                                aria-label={`Select ${tx.description}`}
                              />
                            )}
                            <MerchantTile name={tx.description} type={tx.type} categoryName={tx.categoryName} />
                            <span className="min-w-0">
                              {/* The whole row opens the details. */}
                              <button
                                type="button"
                                onClick={() => setDetailId(tx.id)}
                                data-open-tx={tx.id}
                                title={tx.description}
                                className="block w-full truncate text-left text-[14px] font-medium after:absolute after:inset-0"
                              >
                                {tx.description}
                              </button>
                              <span className="block truncate text-[12.5px] text-muted-foreground md:hidden">
                                {[transfer ? transferLabel(tx) : tx.categoryName ?? linkedLabel(tx) ?? 'Needs a category', showMemberIndicator && tx.memberName ? memberFirstName(tx.memberName) : null].filter(Boolean).join(', ')}
                              </span>
                            </span>
                            <span className="hidden min-w-0 md:block">{categoryPill(tx)}</span>
                            {showMemberIndicator && (
                              <span className="hidden min-w-0 text-[13.5px] md:block">
                                {tx.memberName ? (
                                  <span className="flex min-w-0 items-center gap-2">
                                    <MemberAvatar name={memberFirstName(tx.memberName)} color={tx.memberColor ?? memberFallbackColors.get(tx.userId)} className="h-[22px] w-[22px] text-[10px]" />
                                    <span className="truncate">{memberFirstName(tx.memberName)}</span>
                                  </span>
                                ) : '—'}
                              </span>
                            )}
                            <span className="hidden min-w-0 md:block">
                              <span className="flex min-w-0 items-center gap-1.5 text-[13.5px]" title={tx.bankAccountName}>
                                <BrandLogoBadge logo={resolveBrandLogo(tx.bankAccountName, 'bank')} size="xs" />
                                <span className="truncate">{accountLabel(tx.bankAccountName) ?? 'No account'}</span>
                              </span>
                              {tx.paymentMode && <span className="block text-[12px] text-muted-foreground">{paymentModeLabel(tx.paymentMode)}</span>}
                            </span>
                            <span className="text-right text-[14px] font-semibold">
                              <TxAmount amount={tx.amount} type={tx.type} transfer={transfer} />
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}

          {!isLoading && pageRows.length > 0 && (
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <p className="text-sm text-muted-foreground">
                Showing {pageStart + 1}–{pageStart + pageRows.length} of {total.toLocaleString('en-IN')}
                {pickedMonth ? ` in ${periodName}` : ''}
              </p>
              <div className="ml-auto flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  className="hidden h-11 md:inline-flex"
                  aria-pressed={selecting}
                  onClick={() => { setSelecting((v) => !v); setSelectedIds(new Set()); setBulkConfirmDelete(false); }}
                >
                  {selecting ? 'Done selecting' : 'Select'}
                </Button>
                <Button variant="ghost" className="h-11" onClick={handleExport} disabled={exporting}>
                  <Download className="mr-2 h-4 w-4" aria-hidden="true" />
                  {exporting ? 'Exporting…' : 'Export CSV'}
                </Button>
                <Button variant="outline" className="h-11" onClick={() => setPageIndex(page - 1)} disabled={page === 0}>Previous</Button>
                {/* Not while a new search settles: the next page would belong to the old term. */}
                <Button variant="outline" className="h-11" onClick={goNext} disabled={!canGoNext || isFetchingNextPage || isSearchPending}>
                  {isFetchingNextPage ? 'Loading…' : 'Next'}
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {activeTab === 'transactions' && detailTx && (
        <TransactionDetailPane
          tx={{ ...detailTx, bankAccountName: accountLabel(detailTx.bankAccountName) }}
          categories={categories}
          canEdit={canEdit(detailTx)}
          canEditFields={!detailTx.transferPairId && !detailTx.sipId && !detailTx.sipTransactionId}
          markAs={markAsFor(detailTx)}
          linked={linkedLines(detailTx)}
          chips={<>
            {(detailTx.transferPairId || detailTx.refundForTransactionId || detailTx.sipId || detailTx.sipTransactionId || detailTx.insurancePolicyId || detailTx.loanId || detailTx.advanceTaxFy || assetLinkOf(detailTx)) && categoryPill(detailTx)}
            {(detailTx.refundedAmount ?? 0) > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-caution/[0.08] px-2.5 py-1 text-xs font-semibold text-caution-ink">
                Refunded <INRDisplay amount={detailTx.refundedAmount} />
              </span>
            )}
          </>}
          sub={[
            detailTx.transferPairId ? transferLabel(detailTx) : detailTx.categoryName ?? linkedLabel(detailTx) ?? 'Needs a category',
            formatDate(detailTx.date),
          ].join(', ')}
          subline={[
            accountLabel(detailTx.bankAccountName) ?? 'No account yet',
            detailTx.paymentMode ? paymentModeLabel(detailTx.paymentMode) : null,
          ].filter(Boolean).join(', ')}
          onClose={() => setDetailId(null)}
          onEdit={!detailTx.transferPairId && !detailTx.sipId && !detailTx.sipTransactionId ? () => setEditingTx(detailTx) : undefined}
          onDelete={() => setDeletingTx(detailTx)}
          onDuplicate={detailTx.type !== 'TRANSFER' && !detailTx.sipId && !detailTx.sipTransactionId ? () => setDuplicateTx(detailTx) : undefined}
          onDocuments={() => setDocumentsTx(detailTx)}
        />
      )}

      {/* Import always targets a concrete owner: the selected member, or the admin's own
          account when viewing "Whole family" — without changing the page's own view scope. */}
      {showAdd && (
        <AddTransactionModal
          // The form reads its prefill once, on mount: a new quick add while it is open
          // must re-mount it, or the new draft is ignored.
          key={JSON.stringify(addPrefill)}
          onClose={() => { setShowAdd(false); setAddPrefill({}); }}
          budgetActuals={budgetActuals}
          prefill={addPrefill}
          targetUserId={viewUserId}
        />
      )}
      {duplicateTx && duplicateTx.type !== 'TRANSFER' && (
        <AddTransactionModal
          key={`duplicate-${duplicateTx.id}`}
          onClose={() => setDuplicateTx(null)}
          budgetActuals={budgetActuals}
          prefill={{
            description: duplicateTx.description,
            amount: String(duplicateTx.amount),
            type: duplicateTx.type,
            categoryId: duplicateTx.categoryId,
            bankAccountId: duplicateTx.bankAccountId,
            paymentMode: duplicateTx.paymentMode,
          }}
          targetUserId={isAdmin ? duplicateTx.userId : undefined}
        />
      )}
      {documentsTx && <TransactionDocumentsModal tx={documentsTx} onClose={() => setDocumentsTx(null)} />}
      {convertingTx && <ConvertToTransferModal tx={convertingTx} onClose={() => setConvertingTx(null)} />}
      {convertingSIPTx && <ConvertToSIPModal tx={convertingSIPTx} onClose={() => setConvertingSIPTx(null)} />}
      {linkingPolicyTx && <LinkPolicyModal tx={linkingPolicyTx} onClose={() => setLinkingPolicyTx(null)} />}
      {linkingLoanTx && <LinkLoanModal tx={linkingLoanTx} onClose={() => setLinkingLoanTx(null)} />}
      {linkingAssetTx && <LinkAssetDialog tx={linkingAssetTx} onClose={() => setLinkingAssetTx(null)} />}
      {linkingAdvanceTaxTx && <LinkAdvanceTaxModal tx={linkingAdvanceTaxTx} onClose={() => setLinkingAdvanceTaxTx(null)} />}
      {linkingRefundTx && <LinkRefundModal tx={linkingRefundTx} onClose={() => setLinkingRefundTx(null)} />}
      {editingTx && <EditTransactionModal tx={editingTx} onClose={() => setEditingTx(null)} />}
      {deletingTx && <DeleteConfirmModal tx={deletingTx} onClose={() => setDeletingTx(null)} />}
      </div>
    </div>
  );
}
