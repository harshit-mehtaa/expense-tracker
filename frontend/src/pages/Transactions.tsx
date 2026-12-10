import { useState, useRef, useEffect, useMemo } from 'react';
import { useQuery, useInfiniteQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useFY } from '@/contexts/FYContext';
import { UndoImportButton } from '@/components/imports/UndoImportButton';
import { ImportDateRangeNote } from '@/components/imports/ImportDateRangeNote';
import type { UndoImportResult } from '@/api/imports';
import { Link, useSearchParams } from 'react-router-dom';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { EmptyState } from '@/components/shared/EmptyState';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { BankLogo } from '@/components/shared/BankLogo';
import { CalendarClock, Receipt, Upload, X, CheckCircle, AlertCircle, Download, Pencil, Trash2, SlidersHorizontal, ChevronDown, Repeat, Paperclip, TrendingUp, Shield, Undo2, CreditCard, MoreHorizontal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import api from '@/lib/api';
import { destructiveMenuItemClass, menuContentClass, menuItemClass } from '@/components/ui/menuItemClasses';
import { useOutsideDismiss } from '@/hooks/useOutsideDismiss';
import { MAX_DOCUMENT_BYTES, MAX_STATEMENT_BYTES, fileTooLargeMessage } from '@/lib/uploadLimits';
import { formatDate, formatNextOccurrence } from '@/lib/dateFormat';
import { useDebounced } from '@/hooks/useDebounced';
import { investmentsApi } from '@/api/investments';
import { insuranceApi, type InsurancePolicy } from '@/api/insurance';
import { cn } from '@/lib/utils';
import { CategoryIcon } from '@/components/shared/CategoryIcon';
import { getCategoryPath, type CategoryLike, toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useBudgetsVsActuals } from '@/hooks/useBudgetsVsActuals';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import RecurringRulesPage from '@/pages/transactions/RecurringRules';
import SubscriptionsPage from '@/pages/subscriptions/Subscriptions';
import { formatINR } from '@/lib/indianFormat';
import { avatarInitial, buildMemberColorMap, resolveAvatarColor } from '@/lib/memberAvatar';
import { PAYMENT_MODES, PAYMENT_MODE_LABELS } from '@/lib/paymentModes';
import { formatAccountOption } from '@/lib/accountFormat';
import { getISTDateKey } from '@/lib/financialYear';
import { invalidateFinancialReports, invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { useCategories, useAccounts } from '@/hooks/useTransactionFormOptions';
import { AddTransactionModal } from '@/components/transactions/AddTransactionModal';
import { CategoryRulesManager, useCategoryRules } from '@/components/categories/CategoryRulesManager';
import { MemberChips } from '@/components/shared/MemberChips';
import { TransactionStats } from '@/components/transactions/TransactionStats';
import {
  ASSIGN_ACCOUNT_LIMIT, assignAccount, describeAssignResult, downloadTransactionsCsv, fetchLinkSuggestion, type SuggestedLink,
} from '@/api/transactions';
import { draftFromParams, type QuickAddDraft } from '@/lib/quickAdd';
import { formatTagInput, parseTagInput } from '@/lib/tags';

interface Transaction {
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
}

interface RawTransaction extends Omit<Transaction, 'categoryName' | 'bankAccountName'> {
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
  /** Only rows still waiting for a category (set from the "Needs a category" tile). */
  uncategorized: boolean;
}

const TRANSACTION_TYPES = [
  { value: 'INCOME', label: 'Income' },
  { value: 'EXPENSE', label: 'Expense' },
  { value: 'TRANSFER', label: 'Transfer' },
] as const;



function formatTransactionAccount(account?: { bankName: string; accountNumberLast4?: string | null } | null): string | undefined {
  if (!account) return undefined;
  return `${account.bankName}${account.accountNumberLast4 ? ` ****${account.accountNumberLast4}` : ''}`;
}

/** True when either leg's own account (this one or its transfer counterparty) is the user's cash account. */
function isCashLegOf(tx: RawTransaction): boolean {
  return tx.bankAccount?.accountType === 'CASH' || tx.transferCounterpartyAccount?.accountType === 'CASH';
}

/**
 * True when the cash account is the DESTINATION of this transfer pair — a withdrawal
 * (money moving into cash). False when it is the SOURCE — a deposit (money moving out of
 * cash). Undefined when neither leg touches a cash account.
 *
 * Both legs of one withdrawal must report the same direction: the EXPENSE leg's
 * destination is its counterparty (it is the debit/source side), while the INCOME leg's
 * destination is its own account (it is the credit side) — so which field to check flips
 * with `tx.type`, not with `isDebitLeg` naively applied to "which label to show".
 */
function isCashWithdrawalOf(tx: RawTransaction): boolean | undefined {
  const ownIsCash = tx.bankAccount?.accountType === 'CASH';
  const counterpartyIsCash = tx.transferCounterpartyAccount?.accountType === 'CASH';
  if (!ownIsCash && !counterpartyIsCash) return undefined;
  return tx.type === 'EXPENSE' ? counterpartyIsCash : ownIsCash;
}

const BANK_CHIP_STYLES = [
  { match: /\bhdfc\b/i, bg: '#EAF3FF', fg: '#004C8F', border: '#9CC4EA' },
  { match: /\bicici\b/i, bg: '#FFF1E6', fg: '#9A3F10', border: '#FDBA74' },
  { match: /\b(state bank of india|sbi)\b/i, bg: '#E6F7FC', fg: '#006B95', border: '#7DD3FC' },
  { match: /\baxis\b/i, bg: '#FCE7F3', fg: '#97144D', border: '#F9A8D4' },
  { match: /\bkotak\b/i, bg: '#EAF1FF', fg: '#003974', border: '#93C5FD' },
  { match: /\byes\b/i, bg: '#EEF2FF', fg: '#1D4ED8', border: '#A5B4FC' },
  { match: /\bidfc\b/i, bg: '#FEE2E2', fg: '#9D1D27', border: '#FCA5A5' },
  { match: /\bindusind\b/i, bg: '#FFE4E6', fg: '#8A1538', border: '#FDA4AF' },
];

const FALLBACK_BANK_CHIP_STYLES = [
  { bg: '#EFF6FF', fg: '#1D4ED8', border: '#BFDBFE' },
  { bg: '#ECFDF5', fg: '#047857', border: '#A7F3D0' },
  { bg: '#F5F3FF', fg: '#6D28D9', border: '#DDD6FE' },
  { bg: '#FFFBEB', fg: '#B45309', border: '#FDE68A' },
  { bg: '#F0FDFA', fg: '#0F766E', border: '#99F6E4' },
  { bg: '#FFF1F2', fg: '#BE123C', border: '#FECDD3' },
];

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getBankChipStyle(accountName: string) {
  const known = BANK_CHIP_STYLES.find((style) => style.match.test(accountName));
  if (known) return known;
  let hash = 0;
  for (let i = 0; i < accountName.length; i += 1) hash = (hash * 31 + accountName.charCodeAt(i)) >>> 0;
  return FALLBACK_BANK_CHIP_STYLES[hash % FALLBACK_BANK_CHIP_STYLES.length];
}

function parseAccountChipText(accountName: string) {
  const last4Match = accountName.match(/(?:\*{2,}|•{2,}|\.{2,}|····)\s*(\d{4})\b/);
  const last4 = last4Match?.[1] ?? null;
  const bankName = accountName
    .replace(/(?:\*{2,}|•{2,}|\.{2,}|····)\s*\d{4}\b/g, '')
    .trim();
  return {
    bankName: bankName || accountName,
    // Bare last-4: the adjacent BankLogo already identifies the bank, and the masking
    // bullets cost more column width than they convey. The full account name stays
    // available via the chip's title attribute.
    visibleText: last4 ?? 'Account',
  };
}

const EMPTY_FILTERS: TxFilters = {
  search: '', types: [], categoryIds: [], paymentModes: [], startDate: '', endDate: '', uncategorized: false,
};

async function fetchTransactions(fy: string, filters: TxFilters, cursor?: string, targetUserId?: string): Promise<TransactionsResponse> {
  const res = await api.get<{ data: RawTransaction[]; pagination: TransactionsResponse['pagination'] }>('/transactions', {
    params: {
      fy,
      limit: 50,
      cursor: cursor || undefined,
      search: filters.search || undefined,
      type: filters.types.length ? filters.types.join(',') : undefined,
      // Not sent while showing uncategorized rows: the server ignores it then anyway
      // ("no category AND in [...]" could never match), and the UI says so.
      categoryId: filters.categoryIds.length && !filters.uncategorized ? filters.categoryIds.join(',') : undefined,
      paymentMode: filters.paymentModes.length ? filters.paymentModes.join(',') : undefined,
      startDate: filters.startDate || undefined,
      endDate: filters.endDate || undefined,
      uncategorized: filters.uncategorized ? 'true' : undefined,
      targetUserId: targetUserId || undefined,
    },
  });
  const data: Transaction[] = (res.data.data ?? []).map((tx) => ({
    ...tx,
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
    refundForTransactionId: tx.refundForTransactionId ?? tx.refundFor?.id,
    refundForDescription: tx.refundFor?.description,
    refundForAmount: tx.refundFor ? Number(tx.refundFor.amount) : null,
    refundForDate: tx.refundFor?.date ?? null,
    refundedAmount: tx.refunds?.reduce((sum, refund) => sum + Number(refund.amount), 0) ?? 0,
    creditCardAccountName: formatTransactionAccount(tx.creditCardAccount),
    transferCounterpartyAccountName: formatTransactionAccount(tx.transferCounterpartyAccount),
    isCashLeg: isCashLegOf(tx),
    isCashWithdrawal: isCashWithdrawalOf(tx),
    memberName: tx.user?.name,
    memberColor: tx.user?.colorTag,
  }));
  return { data, pagination: res.data.pagination };
}

const PAYMENT_MODE_COLORS: Record<string, string> = {
  UPI: 'bg-info/[0.12] text-info-ink',
  NEFT: 'bg-caution/[0.12] text-caution-ink',
  RTGS: 'bg-caution/[0.12] text-caution-ink',
  IMPS: 'bg-caution/[0.12] text-caution-ink',
  CASH: 'bg-success/[0.12] text-success-ink',
  CHEQUE: 'bg-muted text-subtle',
  CARD: 'bg-danger/[0.12] text-danger-ink',
  EMI: 'bg-warning/[0.12] text-warning-ink',
  AUTO_DEBIT: 'bg-violet/[0.12] text-violet-ink',
};

const PAYMENT_MODE_ICONS: Record<string, string> = {
  UPI: '📱',
  NEFT: '🏦',
  RTGS: '🏛️',
  IMPS: '⚡',
  CASH: '💵',
  CHEQUE: '📝',
  CARD: '💳',
  EMI: '📅',
  AUTO_DEBIT: '🔄',
};

/**
 * `compact` renders the avatar alone — used in the desktop table where the column header
 * already supplies the context. The name stays available on hover and to screen readers.
 * The mobile card view uses the full pill, since its badges have no column header.
 */
function MemberBadge({ name, color, fallbackColor, compact = false }: { name?: string; color?: string | null; fallbackColor?: string; compact?: boolean }) {
  const trimmed = name?.trim();
  if (!trimmed) return <span className="text-xs text-muted-foreground">—</span>;
  const initial = avatarInitial(trimmed);
  const background = resolveAvatarColor(color, fallbackColor);

  if (compact) {
    // role="img" + aria-label gives one accessible name. Using sr-only text alongside a
    // title would make some screen readers announce the member twice.
    return (
      <span
        className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white"
        style={{ backgroundColor: background }}
        role="img"
        aria-label={trimmed}
        title={trimmed}
      >
        {initial}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
      <span
        className="flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold text-white"
        style={{ backgroundColor: background }}
        aria-hidden="true"
      >
        {initial}
      </span>
      <span className="max-w-[110px] truncate">{trimmed}</span>
    </span>
  );
}

function BankAccountBadge({ accountName, compact = false }: { accountName?: string; compact?: boolean }) {
  if (!accountName) return <span className="text-xs text-muted-foreground">—</span>;
  const { bankName, visibleText } = parseAccountChipText(accountName);
  const style = getBankChipStyle(bankName);
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-semibold shadow-sm tabular-nums',
        compact ? 'basis-full' : '',
      )}
      style={{ backgroundColor: style.bg, borderColor: style.border, color: style.fg }}
      title={accountName}
    >
      <BankLogo bankName={bankName} size="sm" className="h-4 w-4 rounded text-[7px] shadow-none ring-0" />
      <span className="truncate">{visibleText}</span>
    </span>
  );
}

function BankAccountLine({ label, accountName }: { label: string; accountName?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
      <span className="shrink-0">{label}:</span>
      <BankAccountBadge accountName={accountName} />
    </div>
  );
}

function TransferCategoryInfo({ tx, compact = false }: { tx: Transaction; compact?: boolean }) {
  const isDebitLeg = tx.type === 'EXPENSE';
  const primaryLabel = isDebitLeg ? 'From' : 'To';
  const primaryAccount = tx.bankAccountName;
  const counterpartyLabel = isDebitLeg ? 'To' : 'From';
  const counterpartyAccount = isDebitLeg
    ? (tx.isCreditCardBillPayment ? tx.creditCardAccountName : tx.transferCounterpartyAccountName)
    : tx.transferCounterpartyAccountName;
  const Icon = tx.isCreditCardBillPayment ? CreditCard : Repeat;
  const label = tx.isCreditCardBillPayment
    ? `CC Bill Payment ${isDebitLeg ? 'Debit' : 'Credit'}`
    : tx.isCashLeg
    ? (tx.isCashWithdrawal ? 'Cash Withdrawal' : 'Cash Deposit')
    : `Transfer ${isDebitLeg ? 'Debit' : 'Credit'}`;

  return (
    <div className={cn('space-y-1 min-w-0', compact ? 'basis-full max-w-full' : 'max-w-[280px]')}>
      <span
        className={cn(
          'inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium',
          tx.isCreditCardBillPayment
            ? 'bg-info/[0.12] text-info-ink'
            : tx.isCashLeg
            ? 'bg-success/[0.12] text-success-ink'
            : 'bg-info/[0.12] text-info-ink',
        )}
      >
        <Icon className="h-2.5 w-2.5 shrink-0" />
        <span className="truncate">{label}</span>
      </span>
      {(primaryAccount || counterpartyAccount) && (
        <BankAccountLine label={primaryLabel} accountName={primaryAccount} />
      )}
      {(primaryAccount || counterpartyAccount) && (
        <BankAccountLine label={counterpartyLabel} accountName={counterpartyAccount} />
      )}
    </div>
  );
}

function formatSipQuantity(value?: number | null): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return value.toLocaleString('en-IN', { maximumFractionDigits: 4 });
}

function SIPCategoryInfo({ tx, compact = false }: { tx: Transaction; compact?: boolean }) {
  const units = formatSipQuantity(tx.sipUnits);
  const nav = tx.sipNav !== null && tx.sipNav !== undefined && Number.isFinite(tx.sipNav)
    ? formatINR(tx.sipNav)
    : null;
  const allocation = units && nav
    ? `${units} units @ ${nav}`
    : units
    ? `${units} units`
    : nav
    ? `NAV ${nav}`
    : tx.sipAmount !== null && tx.sipAmount !== undefined && Number.isFinite(tx.sipAmount)
    ? `Allocated ${formatINR(tx.sipAmount)}`
    : null;
  const mandateParts = [
    tx.sipMonthlyAmount !== null && tx.sipMonthlyAmount !== undefined && Number.isFinite(tx.sipMonthlyAmount)
      ? `Monthly ${formatINR(tx.sipMonthlyAmount)}`
      : null,
    tx.sipDate ? `SIP next ${formatNextOccurrence(tx.sipDate)}` : null,
  ].filter(Boolean);
  const mandate = mandateParts.length > 0 ? mandateParts.join(' · ') : null;

  return (
    <div className={cn('space-y-1 min-w-0', compact ? 'basis-full max-w-full' : 'max-w-[280px]')}>
      <span
        className="inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium bg-success/[0.12] text-success-ink"
        title={tx.sipName ? `SIP: ${tx.sipName}` : 'SIP'}
      >
        <TrendingUp className="h-2.5 w-2.5 shrink-0" />
        <span className="truncate">SIP{tx.sipName ? ` · ${tx.sipName}` : ''}</span>
      </span>
      {allocation && (
        <div className="text-[11px] text-muted-foreground truncate">
          Allocation: {allocation}
        </div>
      )}
      {mandate && (
        <div className="text-[11px] text-muted-foreground truncate">
          Mandate: {mandate}
        </div>
      )}
      {tx.categoryName && (
        <div className="text-[11px] text-muted-foreground truncate">
          {tx.categoryName && (
            <CategoryIcon name={tx.categoryName} icon={tx.categoryIcon} size={12} className="mr-1 inline-block align-text-bottom" />
          )}
          {tx.categoryName}
        </div>
      )}
    </div>
  );
}

interface TransactionActionMenuProps {
  tx: Transaction;
  compact?: boolean;
  canControl: boolean;
  canConvertToTransfer: boolean;
  canConvertToSIP: boolean;
  canManageSIPLink: boolean;
  canManagePolicyLink: boolean;
  canManageRefundLink: boolean;
  onDocuments: () => void;
  onTransfer: () => void;
  onSIP: () => void;
  onPolicy: () => void;
  onRefund: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

function TransactionActionMenu({
  tx,
  compact = false,
  canControl,
  canConvertToTransfer,
  canConvertToSIP,
  canManageSIPLink,
  canManagePolicyLink,
  canManageRefundLink,
  onDocuments,
  onTransfer,
  onSIP,
  onPolicy,
  onRefund,
  onEdit,
  onDelete,
}: TransactionActionMenuProps) {
  if (!canControl) return null;

  const canEditTransaction = !tx.transferPairId && !tx.sipId && !tx.sipTransactionId;
  // Transfer pairs cannot be edited in place (would desync the paired leg — the backend
  // rejects it with "delete and re-create them"), but CAN be deleted: softDeleteTransaction
  // already cascades to the paired leg atomically, reversing both balances correctly.
  // Without this, an import-created cash-withdrawal pair (or any manual transfer) that was
  // wrongly recorded would be permanently stuck with no in-app recovery. Note the recovery
  // is "delete, then re-enter manually" — NOT "delete, then re-import the same statement":
  // import dedup matches on importHash regardless of deletedAt, so a re-import of the same
  // file still treats the deleted row as already-imported and skips it.
  const canDeleteTransaction = true;
  const actions = [
    {
      key: 'documents',
      label: 'Documents',
      icon: <Paperclip className="h-4 w-4" />,
      onSelect: onDocuments,
    },
    canConvertToTransfer && {
      key: 'transfer',
      label: tx.type === 'INCOME' ? 'Mark as card payment' : 'Mark as transfer',
      icon: <Repeat className="h-4 w-4" />,
      onSelect: onTransfer,
    },
    canConvertToSIP && {
      key: 'sip',
      label: 'Mark as SIP',
      icon: <TrendingUp className="h-4 w-4" />,
      onSelect: onSIP,
    },
    canManageSIPLink && {
      key: 'sip-link',
      label: 'Change SIP link',
      icon: <TrendingUp className="h-4 w-4" />,
      onSelect: onSIP,
    },
    canManagePolicyLink && {
      key: 'policy',
      label: tx.insurancePolicyId ? 'Change policy link' : 'Link policy',
      icon: <Shield className="h-4 w-4" />,
      onSelect: onPolicy,
    },
    canManageRefundLink && {
      key: 'refund',
      label: tx.type === 'EXPENSE' ? 'Link refund credit' : tx.refundForTransactionId ? 'Change refund link' : 'Mark as refund',
      icon: <Undo2 className="h-4 w-4" />,
      onSelect: onRefund,
    },
    canEditTransaction && {
      key: 'edit',
      label: 'Edit transaction',
      icon: <Pencil className="h-4 w-4" />,
      onSelect: onEdit,
    },
  ].filter(Boolean) as Array<{ key: string; label: string; icon: JSX.Element; onSelect: () => void }>;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button
          variant={compact ? 'outline' : 'ghost'}
          size={compact ? 'sm' : 'icon'}
          className={cn(compact ? 'h-8 gap-1.5 px-2 text-xs' : 'h-7 w-7')}
          title="Transaction actions"
        >
          <MoreHorizontal className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
          {compact && <span>Actions</span>}
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={6}
          className={cn(menuContentClass, 'min-w-52')}
        >
          {actions.map((action) => (
            <DropdownMenu.Item key={action.key} className={menuItemClass} onSelect={action.onSelect}>
              {action.icon}
              <span>{action.label}</span>
            </DropdownMenu.Item>
          ))}
          {canDeleteTransaction && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item className={destructiveMenuItemClass} onSelect={onDelete}>
                <Trash2 className="h-4 w-4" />
                <span>Delete transaction</span>
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// Edit schema: TRANSFER type not allowed, bankAccountId excluded, paymentMode empty→undefined
const editTxSchema = z.object({
  description: z.string().min(1, 'Required'),
  remark: z.string().optional(),
  amount: z.coerce.number().positive('Must be positive'),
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
    refundForTransactionId: tx.refundForTransactionId ?? tx.refundFor?.id,
    refundForDescription: tx.refundFor?.description,
    refundForAmount: tx.refundFor ? Number(tx.refundFor.amount) : null,
    refundForDate: tx.refundFor?.date ?? null,
    refundedAmount: tx.refunds?.reduce((sum, refund) => sum + Number(refund.amount), 0) ?? 0,
    creditCardAccountName: formatTransactionAccount(tx.creditCardAccount),
    transferCounterpartyAccountName: formatTransactionAccount(tx.transferCounterpartyAccount),
    isCashLeg: isCashLegOf(tx),
    isCashWithdrawal: isCashWithdrawalOf(tx),
    memberName: tx.user?.name,
    memberColor: tx.user?.colorTag,
  };
}

function useRefundCandidates(targetUserId?: string, enabled = true) {
  return useQuery({
    queryKey: ['refund-candidates', targetUserId],
    queryFn: async () => {
      const res = await api.get<{ data: RawTransaction[] }>('/transactions', {
        params: {
          type: 'EXPENSE',
          limit: 500,
          sort: 'date:desc',
          ...(targetUserId ? { targetUserId } : {}),
        },
      });
      return (res.data.data ?? []).map(mapRawTransaction);
    },
    enabled,
  });
}

function useIncomingRefundCandidates(targetUserId?: string, enabled = true) {
  return useQuery({
    queryKey: ['incoming-refund-candidates', targetUserId],
    queryFn: async () => {
      const res = await api.get<{ data: RawTransaction[] }>('/transactions', {
        params: {
          type: 'INCOME',
          limit: 500,
          sort: 'date:desc',
          ...(targetUserId ? { targetUserId } : {}),
        },
      });
      return (res.data.data ?? [])
        .map(mapRawTransaction)
        .filter((candidate) => (
          !candidate.transferPairId
          && !candidate.sipId
          && !candidate.sipTransactionId
          && !candidate.insurancePolicyId
          && !candidate.refundForTransactionId
        ));
    },
    enabled,
  });
}

function TagChips({ tags, className = '' }: { tags?: string[]; className?: string }) {
  if (!tags?.length) return null;
  return (
    <div className={`mt-1 flex flex-wrap gap-1 ${className}`} aria-label="Tags">
      {tags.map((tag) => (
        <span key={tag} className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">
          #{tag}
        </span>
      ))}
    </div>
  );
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
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: 'Transaction updated', variant: 'success' });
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
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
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
                <option value="">— Select —</option>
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
              <select id="tx-edit-categoryId" {...register('categoryId')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                <option value="">— Uncategorized —</option>
                {showCurrentCategoryFallback && (
                  <option value={selectedCategoryId}>
                    {tx.categoryIcon ? `${tx.categoryIcon} ` : ''}{tx.categoryName ?? 'Selected category'}
                  </option>
                )}
                {toCategoryTreeOptions(transactionCategories).map(({ category: c, depth }) => (
                  <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
                ))}
              </select>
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
  );
}

// ─── Import auto-detect helpers ───────────────────────────────────────────────

const AUTO_DETECT = '__auto__';

interface AutoDetectResult { account: any | null; ambiguous: boolean }

const BANK_FILENAME_KEYWORDS: Record<string, string> = {
  hdfc: 'HDFC', sbi: 'SBI', icici: 'ICICI', axis: 'AXIS', kotak: 'KOTAK',
};

// Account bankName search patterns per bank key.
// Handles full official names (e.g. "State Bank of India" doesn't contain "sbi").
const BANK_ACCOUNT_PATTERNS: Record<string, string[]> = {
  HDFC: ['hdfc'],
  SBI: ['sbi', 'state bank'],
  ICICI: ['icici'],
  AXIS: ['axis'],
  KOTAK: ['kotak'],
};

function detectBankFromFilename(filename: string): string | null {
  const lower = filename.toLowerCase();
  for (const [kw, bank] of Object.entries(BANK_FILENAME_KEYWORDS)) {
    if (lower.includes(kw)) return bank;
  }
  return null;
}

function resolveAccountForBank(bankKey: string | null, accounts: any[]): AutoDetectResult {
  if (!bankKey || accounts.length === 0) return { account: null, ambiguous: false };
  const patterns = BANK_ACCOUNT_PATTERNS[bankKey.toUpperCase()] ?? [bankKey.toLowerCase()];
  const matches = accounts.filter((a: any) => {
    const name = a.bankName?.toLowerCase() ?? '';
    return patterns.some((p) => name.includes(p));
  });
  if (matches.length === 0) return { account: null, ambiguous: false };
  if (matches.length === 1) return { account: matches[0], ambiguous: false };
  return { account: null, ambiguous: true };
}

// Reverse-maps an account's bankName to the canonical bank hint key used by the backend parser.
// Uses the same BANK_ACCOUNT_PATTERNS as resolveAccountForBank so matching is symmetric.
// Returns null for unrecognized bank names (backend will auto-detect from file content).
function deriveBankHintFromBankName(bankName: string | null | undefined): string | null {
  if (!bankName) return null;
  const lower = bankName.toLowerCase();
  for (const [key, patterns] of Object.entries(BANK_ACCOUNT_PATTERNS)) {
    if (patterns.some((p) => lower.includes(p))) return key;
  }
  return null;
}

function ImportModal({ onClose, targetUserId }: { onClose: () => void; targetUserId?: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: accounts = [] } = useAccounts(targetUserId);
  const { data: categories = [] } = useCategories();
  const { data: rules = [] } = useCategoryRules(targetUserId);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [bankAccountId, setBankAccountId] = useState(AUTO_DETECT);
  const [autoDetectResult, setAutoDetectResult] = useState<AutoDetectResult>({ account: null, ambiguous: false });
  const [manualBankHint, setManualBankHint] = useState('');
  const [pdfPassword, setPdfPassword] = useState('');
  const [result, setResult] = useState<any>(null);
  const [undone, setUndone] = useState<UndoImportResult | null>(null);
  const [showRules, setShowRules] = useState(false);
  const [newBalance, setNewBalance] = useState('');
  const [savingBalance, setSavingBalance] = useState(false);
  // Once the balance is set to the bank's figure, undoing here would move it off that
  // figure again, so the dialog stops offering undo (Settings still lists the import).
  const [balanceSaved, setBalanceSaved] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const isPDF = file?.name.toLowerCase().endsWith('.pdf') ?? false;

  // Derived: resolves AUTO_DETECT sentinel to a real account ID (or '') before any API call.
  // Computed at render time so the closure in mutationFn always captures the correct value.
  const resolvedAccountId = bankAccountId === AUTO_DETECT
    ? (autoDetectResult.ambiguous ? '' : autoDetectResult.account?.id ?? '')
    : bankAccountId;

  // Pure filename-based bank detection — stabilised with useMemo so it's safe in effect deps.
  const filenameBankHint = useMemo(
    () => (file ? detectBankFromFilename(file.name) : null),
    [file],
  );

  // Bank hint sent to backend parser. Priority:
  //   1. Specific account selected → derive from account's bankName
  //   2. Filename detection hit → use filenameBankHint
  //   3. "Don't link" + no filename match → manualBankHint (user-selected fallback)
  //   4. AUTO_DETECT → null (backend auto-detects from file content)
  let resolvedBankHint: string | null = null;
  if (bankAccountId !== AUTO_DETECT && bankAccountId !== '') {
    const acc = accounts.find((a: any) => a.id === bankAccountId);
    resolvedBankHint = deriveBankHintFromBankName(acc?.bankName);
  } else if (filenameBankHint) {
    resolvedBankHint = filenameBankHint;
  } else if (bankAccountId === '') {
    resolvedBankHint = manualBankHint || null;
  }

  // Re-run auto-detection when account mode, accounts list, or filename bank hint changes.
  // file changes are handled eagerly by handleFileSelected — file itself is intentionally omitted.
  useEffect(() => {
    if (bankAccountId === AUTO_DETECT && file) {
      setAutoDetectResult(resolveAccountForBank(filenameBankHint, accounts));
    }
  }, [bankAccountId, accounts, filenameBankHint]); // eslint-disable-line react-hooks/exhaustive-deps -- file intentionally omitted (handled eagerly in handleFileSelected)

  // Shared handler for file selection (click + drag-drop).
  function handleFileSelected(f: File | null | undefined) {
    const tooLarge = f ? fileTooLargeMessage(f, MAX_STATEMENT_BYTES) : null;
    setFileError(tooLarge);
    // Clear the input so it doesn't show a file that won't upload, and so re-picking
    // the same file (e.g. after compressing it) fires onChange again.
    if (tooLarge && fileRef.current) fileRef.current.value = '';
    const selected = tooLarge ? null : f ?? null;
    setFile(selected);
    setPdfPassword('');
    if (selected && bankAccountId === AUTO_DETECT) {
      const hint = detectBankFromFilename(selected.name);
      setAutoDetectResult(resolveAccountForBank(hint, accounts));
    }
  }

  const importMutation = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('No file selected');
      const formData = new FormData();
      formData.append('file', file);
      // resolvedAccountId is derived at render time — never sends the '__auto__' sentinel to the API
      if (resolvedAccountId) formData.append('bankAccountId', resolvedAccountId);
      if (resolvedBankHint) formData.append('bank', resolvedBankHint);
      if (isPDF && pdfPassword) formData.append('pdfPassword', pdfPassword);
      return api.post<{ data: any }>('/transactions/import', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        params: targetUserId ? { targetUserId } : {},
      });
    },
    onSuccess: (res) => {
      setResult(res.data.data);
      invalidateTransactionMutationCaches(qc);
    },
  });

  return (
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">Import Bank Statement</h2>
          <Button variant="ghost" size="icon" onClick={onClose}><X className="h-4 w-4" /></Button>
        </div>

        {!result ? (
          <>
            <div className="space-y-1">
              <Label>Link to Account (optional)</Label>
              <select
                value={bankAccountId}
                onChange={(e) => {
                  const val = e.target.value;
                  setBankAccountId(val);
                  // Clear auto-detect result when user manually picks an account or "Don't link"
                  if (val !== AUTO_DETECT) setAutoDetectResult({ account: null, ambiguous: false });
                  // Clear manual bank hint when switching away from "Don't link"
                  if (val !== '') setManualBankHint('');
                }}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value={AUTO_DETECT}>Auto-detect (match by bank name)</option>
                <option value="">— Don't link to account —</option>
                {accounts.map((a: any) => (
                  <option key={a.id} value={a.id}>{a.bankName} ····{a.accountNumberLast4 ?? ''}</option>
                ))}
              </select>
              {/* Auto-detect preview — shown only when a file is selected and auto-detect is active */}
              {bankAccountId === AUTO_DETECT && file && (
                <p className="text-xs mt-1">
                  {autoDetectResult.ambiguous
                    ? <span className="text-caution-ink">Multiple {filenameBankHint} accounts found — please select one manually</span>
                    : autoDetectResult.account
                      ? <span className="text-muted-foreground">→ will link to {autoDetectResult.account.bankName} ····{autoDetectResult.account.accountNumberLast4 ?? ''}</span>
                      : filenameBankHint
                        ? <span className="text-muted-foreground">No {filenameBankHint} account found — will import unlinked</span>
                        : <span className="text-muted-foreground">Could not detect bank from filename — will import unlinked</span>
                  }
                </p>
              )}
              {/* Bank format fallback — shown only when "Don't link" is selected and filename detection fails */}
              {bankAccountId === '' && !filenameBankHint && (
                <div className="space-y-1 mt-2">
                  <Label className="text-xs text-muted-foreground">Bank format (optional)</Label>
                  <select
                    value={manualBankHint}
                    onChange={(e) => setManualBankHint(e.target.value)}
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                  >
                    <option value="">Auto-detect from file</option>
                    <option value="HDFC">HDFC Bank</option>
                    <option value="SBI">SBI</option>
                    <option value="ICICI">ICICI Bank</option>
                    <option value="AXIS">Axis Bank</option>
                    <option value="KOTAK">Kotak Bank</option>
                  </select>
                </div>
              )}
            </div>
            <div
              className={cn(
                'border-2 border-dashed rounded-lg p-6 text-center cursor-pointer hover:bg-muted/50 transition-colors',
                file && 'border-success bg-success/[0.08]',
                isDragging && !file && 'border-primary bg-primary/5',
              )}
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragEnter={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={(e) => {
                // Only clear the drag state when leaving the drop zone itself, not a child element
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setIsDragging(false);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFileSelected(e.dataTransfer.files[0]);
              }}
            >
              <Upload className="h-8 w-8 mx-auto text-muted-foreground mb-2" />
              {file ? (
                <p className="text-sm font-medium text-success-ink">{file.name}</p>
              ) : (
                <>
                  <p className="text-sm font-medium">Drop CSV or PDF here, or click to browse</p>
                  <p className="text-xs text-muted-foreground mt-1">Supports HDFC, SBI, ICICI, Axis, Kotak exports (CSV or PDF)</p>
                  <p className="text-xs text-muted-foreground">PDF must be a digital statement — scanned images are not supported</p>
                </>
              )}
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.pdf"
                className="hidden"
                onChange={(e) => handleFileSelected(e.target.files?.[0])}
              />
            </div>
            {fileError && <p role="alert" className="text-sm text-destructive">{fileError}</p>}
            {isPDF && (
              <div className="space-y-1">
                <Label>PDF Password (if protected)</Label>
                <Input
                  type="password"
                  placeholder="Leave blank if not password-protected"
                  value={pdfPassword}
                  onChange={(e) => setPdfPassword(e.target.value)}
                  autoComplete="off"
                />
              </div>
            )}
            {importMutation.error && (
              <p className="text-sm text-destructive">{(importMutation.error as any)?.response?.data?.message ?? 'Import failed'}</p>
            )}
            {/* Categorization rules */}
            <div className="border rounded-lg overflow-hidden">
              <button
                type="button"
                className="w-full flex items-center justify-between px-3 py-2 text-sm font-medium bg-muted/50 hover:bg-muted/80 transition-colors"
                onClick={() => setShowRules((v) => !v)}
              >
                <span>Auto-categorization rules {rules.length > 0 && `(${rules.length})`}</span>
                <span className="text-muted-foreground">{showRules ? '▲' : '▼'}</span>
              </button>
              {showRules && (
                <div className="p-3">
                  <CategoryRulesManager categories={categories} targetUserId={targetUserId} />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={onClose}>Cancel</Button>
              <Button onClick={() => importMutation.mutate()} disabled={!file || importMutation.isPending}>
                {importMutation.isPending
                  ? (isPDF ? 'Parsing PDF…' : 'Importing…')
                  : 'Import'}
              </Button>
            </div>
          </>
        ) : (
          <div className="space-y-4">
            <div className="rounded-lg bg-success/[0.08] p-4 space-y-2">
              <div className="flex items-center gap-2 text-success-ink">
                <CheckCircle className="h-5 w-5" />
                <span className="font-semibold">Import Complete</span>
              </div>
              <div className="text-sm space-y-1">
                <p>Bank detected: <span className="font-medium">{result.bank}</span></p>
                <p>Rows parsed: <span className="font-medium">{result.total}</span></p>
                <p>Imported: <span className="font-medium text-success-ink">{result.imported}</span></p>
                <p>Duplicates skipped: <span className="font-medium text-muted-foreground">{result.duplicatesSkipped}</span></p>
                <p>Categorized by rules: <span className="font-medium">{result.categorized ?? 0}</span></p>
                {/* Older servers omit the field; it is only shown once there is something to say. */}
                {(result.rememberedCategories ?? 0) > 0 && (
                  <p>Sorted using your past categories: <span className="font-medium">{result.rememberedCategories}</span></p>
                )}
                {(result.rememberedTags ?? 0) > 0 && (
                  <p>Tagged from your past habits: <span className="font-medium">{result.rememberedTags}</span></p>
                )}
                {(result.categorized ?? 0) === 0 && (result.rememberedCategories ?? 0) === 0 && (
                  <p className="text-xs text-muted-foreground">No saved category rules matched this import.</p>
                )}
                <p className="text-xs text-muted-foreground">
                  Merchants you have categorized before are sorted the same way next time.{' '}
                  <Link to="/settings?tab=categories#learned" className="text-primary-text underline-offset-4 hover:underline">
                    See what has been learned
                  </Link>
                </p>
                {result.errors?.length > 0 && <p className="text-warning-ink">Errors: {result.errors.length}</p>}
              </div>
              {result.warnings?.length > 0 && (
                // A PDF can produce many warnings: list them one per line in their own
                // scroll box, so the counts above and the buttons below stay in view.
                <div className="mt-2 text-warning-ink text-xs">
                  <p className="flex items-center gap-2 font-medium">
                    <AlertCircle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                    {result.warnings.length === 1 ? '1 warning' : `${result.warnings.length} warnings`}
                  </p>
                  <ul
                    aria-label="Import warnings"
                    tabIndex={0}
                    className="mt-1 max-h-32 overflow-y-auto space-y-1 break-words pl-6 list-disc"
                  >
                    {result.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}
            </div>
            <ImportDateRangeNote range={result.dateRange} />
            {/* Undo right here, while a wrong file or account is fresh in mind. Older servers
                send no importId; nothing to undo then, and nothing imported means the same. */}
            {undone ? (
              <p role="status" className="text-sm">
                Import undone: {undone.removed} transaction{undone.removed === 1 ? '' : 's'} removed
                {undone.partnersRemoved > 0 ? `, plus ${undone.partnersRemoved} linked transfer leg${undone.partnersRemoved === 1 ? '' : 's'}` : ''}.
              </p>
            ) : (
              result.importId && result.imported > 0 && !balanceSaved && (
                // linkedCount includes the synthetic cash legs undo also removes.
                <UndoImportButton
                  importId={result.importId}
                  rowCount={result.linkedCount ?? result.imported}
                  onUndone={setUndone}
                />
              )
            )}
            {/* Balance update — only shown when an account was actually linked (resolvedAccountId is a real ID) */}
            {resolvedAccountId && !undone && (
              <div className="space-y-1">
                <Label>Update account balance (optional)</Label>
                <p className="text-xs text-muted-foreground">Enter the current balance shown in your bank app to keep it in sync.</p>
                <div className="flex gap-2">
                  <Input
                    type="number"
                    step="0.01"
                    placeholder="e.g. 45230.50"
                    value={newBalance}
                    onChange={(e) => setNewBalance(e.target.value)}
                  />
                  {newBalance && (
                    <Button
                      variant="outline"
                      disabled={savingBalance}
                      onClick={async () => {
                        setSavingBalance(true);
                        try {
                          await api.put(`/accounts/${resolvedAccountId}`, { currentBalance: Number(newBalance) });
                          qc.invalidateQueries({ queryKey: ['accounts'] });
                          toast({ title: 'Account balance updated', variant: 'success' });
                          setNewBalance('');
                          setBalanceSaved(true);
                        } catch {
                          toast({ title: 'Failed to update balance', variant: 'error' });
                        } finally {
                          setSavingBalance(false);
                        }
                      }}
                    >
                      {savingBalance ? 'Saving…' : 'Save'}
                    </Button>
                  )}
                </div>
              </div>
            )}
            <div className="flex gap-3">
              <Button className="w-full" onClick={onClose}>Done</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function DeleteConfirmModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();

  const deleteMutation = useMutation({
    mutationFn: () => api.delete(`/transactions/${tx.id}`),
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: 'Transaction deleted', variant: 'success' });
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
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-4">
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

/**
 * Selects the suggested option once, when the field is still empty and the option is in
 * the list (`nameOf` knows it). Never again after that, nor once the user has picked
 * anything, so it cannot override a choice. Returns the note to show: why the
 * suggestion was picked while it is still selected; or, when the history was split
 * between two options and nothing was picked, those two, while the field is empty.
 */
function useSuggestedChoice({ suggestion, alternatives = [], value, setValue, nameOf, evidenceNote }: {
  suggestion: (SuggestedLink & { id: string }) | null | undefined;
  alternatives?: string[];
  value: string;
  setValue: (id: string) => void;
  /** The option's name if it is in the dialog's list, else undefined. */
  nameOf: (id: string) => string | undefined;
  /** Why an option the row itself points at was picked, in this dialog's terms. */
  evidenceNote: string;
}): string | null {
  const settled = useRef(false);
  const [applied, setApplied] = useState<string | null>(null);
  const available = !!suggestion && nameOf(suggestion.id) !== undefined;
  useEffect(() => {
    if (settled.current) return;
    if (value) { settled.current = true; return; }
    if (!suggestion || !available) return;
    settled.current = true;
    setValue(suggestion.id);
    setApplied(suggestion.id);
  }, [suggestion, available, value, setValue]);
  if (suggestion && applied && value === applied) {
    if (suggestion.reason === 'evidence') return evidenceNote;
    if (suggestion.reason === 'recent') return 'Suggested from your history: the last 3 times you linked this merchant, you picked this.';
    return `Suggested from your history: picked for ${suggestion.count} of ${suggestion.total} earlier transactions from this merchant.`;
  }
  const names = alternatives.map(nameOf);
  if (!suggestion && !value && names.length === 2 && names.every(Boolean)) {
    return `This merchant usually goes to ${names[0]} or ${names[1]}.`;
  }
  return null;
}

function ConvertToTransferModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const targetUserId = user?.role === 'ADMIN' ? tx.userId : undefined;
  const { data: accounts = [], isSuccess: accountsLoaded } = useAccounts(targetUserId);
  const isIncomingPayment = tx.type === 'INCOME';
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
          : null);
        invalidateTransactionMutationCaches(qc);
      } else {
        setAssignNote(describeAssignResult(result, '').description ?? 'The account could not be set.');
      }
    },
    // A refusal's reason arrives through the global api:error toast.
  });

  const destinationAccounts = accounts.filter((a: any) => a.id !== sourceAccountId);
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
    enabled: !!counterpartyAccountId && !!sourceAccountId,
  });
  const requiresCounterpartChoice = counterpartCandidates.length > 1;

  // Why Save is disabled, in the order to fix it. The opening-balance check mirrors the
  // server's assertNotBeforeAnchor, so the dialog says it before a failed save would.
  const counterpartyOpening: string | null = counterpartyAccount?.openingBalanceDate ?? null;
  const includedInOpening = !!counterpartyOpening && getISTDateKey(tx.date) <= getISTDateKey(counterpartyOpening);
  const blockReason = !sourceAccountId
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
      const payload = isIncomingPayment
        ? { transferFromAccountId: counterpartyAccountId, counterpartTransactionId: counterpartTransactionId || undefined, adjustSourceBalance: adjustCounterpartyBalance }
        : { transferToAccountId: counterpartyAccountId, counterpartTransactionId: counterpartTransactionId || undefined, adjustDestinationBalance: adjustCounterpartyBalance };
      return api.post(`/transactions/${tx.id}/convert-to-transfer`, payload);
    },
    onSuccess: () => {
      invalidateTransactionMutationCaches(qc);
      toast({ title: 'Transaction marked as transfer', variant: 'success' });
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
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-semibold">{isIncomingPayment ? 'Mark as Card Payment' : 'Mark as Transfer'}</h2>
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

        {!sourceAccountId && (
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
        {sourceAccountId && assignNote && <p className="text-xs text-muted-foreground">{assignNote}</p>}

        {sourceAccountId && (<>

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
            disabled={!!blockReason || isLoadingCounterpartCandidates || convertMutation.isPending}
          >
            {convertMutation.isPending ? 'Saving…' : isIncomingPayment ? 'Mark as Card Payment' : 'Mark as Transfer'}
          </Button>
        </div>
      </div>
    </div>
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
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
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
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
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
  );
}

function LinkRefundModal({ tx, onClose }: { tx: Transaction; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const targetUserId = user?.role === 'ADMIN' ? tx.userId : undefined;
  const isRefundTransaction = tx.type === 'INCOME';
  const isOriginalExpense = tx.type === 'EXPENSE';
  const { data: expenses = [], isLoading: isExpensesLoading } = useRefundCandidates(targetUserId, isRefundTransaction);
  const { data: incomingRefunds = [], isLoading: isIncomingRefundsLoading } = useIncomingRefundCandidates(targetUserId, isOriginalExpense);
  const [refundForTransactionId, setRefundForTransactionId] = useState(tx.refundForTransactionId ?? '');
  const [refundTransactionId, setRefundTransactionId] = useState('');
  const isEditing = !!tx.refundForTransactionId;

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
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4">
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

        {isOriginalExpense ? (
          <div className="space-y-1">
            <Label required>Refund Credit</Label>
            <select
              value={refundTransactionId}
              onChange={(e) => setRefundTransactionId(e.target.value)}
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
              <p className="text-xs text-muted-foreground">Add or import the incoming refund before linking it.</p>
            )}
          </div>
        ) : (
          <div className="space-y-1">
            <Label required>Original Expense</Label>
            <select
              value={refundForTransactionId}
              onChange={(e) => setRefundForTransactionId(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              disabled={isExpensesLoading || expenses.length === 0}
            >
              <option value="">{isExpensesLoading ? 'Loading expenses…' : 'Select original expense'}</option>
              {expenses.map((expense) => (
                <option key={expense.id} value={expense.id}>
                  {formatExpense(expense)}
                </option>
              ))}
            </select>
            {!isExpensesLoading && expenses.length === 0 && (
              <p className="text-xs text-muted-foreground">Add the original expense before linking this refund.</p>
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
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4">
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
  );
}

// Tab ids are the frozen URL contract (`?tab=<id>`) — mirrors the pattern in
// Assets.tsx. Labels are free to change; ids are not.
const TABS = ['transactions', 'recurring', 'subscriptions'] as const;
type TxTab = (typeof TABS)[number];
const DEFAULT_TAB: TxTab = 'transactions';
const TAB_META: Record<TxTab, { label: string; icon: LucideIcon }> = {
  transactions: { label: 'Transactions', icon: Receipt },
  recurring: { label: 'Recurring', icon: Repeat },
  subscriptions: { label: 'Subscriptions', icon: CalendarClock },
};
// What the member selector's empty option means on each tab. Recurring can't express true
// family-wide scope (recurring.ts's `targetUserId ?? userId` fallback means "no selection"
// = the admin's own rules only), so "Whole family" would misrepresent it there. A Record, so
// a new tab can't compile without deciding.
const EMPTY_SCOPE_LABEL: Record<TxTab, string> = {
  transactions: 'Whole family',
  recurring: 'My Data',
  subscriptions: 'Whole family',
};
// Array membership, NOT an object-key lookup (`TAB_META[raw]`): a plain object's
// inherited keys ('constructor', 'toString', '__proto__', ...) are truthy lookups too,
// which would wrongly accept `?tab=constructor` as a valid tab. `TABS.includes` has no
// prototype chain to fall into.
function isTab(v: string): v is TxTab {
  return (TABS as readonly string[]).includes(v);
}

export default function TransactionsPage() {
  const { selectedFY } = useFY();
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { isAdmin, viewUserId, setViewUserId, members, isMembersLoading, isMembersError } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;
  // Bulk "Set account" targets: the viewed member's (or, family-wide, everyone's) live,
  // non-cash accounts. The cash account is reached through the payment mode instead.
  const { data: pickerAccounts = [] } = useAccounts(viewUserId);
  const assignableAccounts = pickerAccounts.filter((a: any) => a.isActive !== false && !a.isCashAccount);
  const canCreateForView = !isViewingFamilyWide;
  const [showImport, setShowImport] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  // Quick add's draft ("450 swiggy dinner" from the ⌘K box), read once off the ?add=1 link.
  const [addPrefill, setAddPrefill] = useState<Partial<QuickAddDraft>>({});
  const [exporting, setExporting] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [deletingTx, setDeletingTx] = useState<Transaction | null>(null);
  const [convertingTx, setConvertingTx] = useState<Transaction | null>(null);
  const [convertingSIPTx, setConvertingSIPTx] = useState<Transaction | null>(null);
  const [linkingPolicyTx, setLinkingPolicyTx] = useState<Transaction | null>(null);
  const [linkingRefundTx, setLinkingRefundTx] = useState<Transaction | null>(null);
  const [documentsTx, setDocumentsTx] = useState<Transaction | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkConfirmDelete, setBulkConfirmDelete] = useState(false);
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [isBulkCategorizing, setIsBulkCategorizing] = useState(false);
  const [bulkAccountId, setBulkAccountId] = useState('');
  const [isBulkAssigning, setIsBulkAssigning] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  // Any value not in TABS (missing, bogus, or a stale/hand-typed query param) must
  // fall back to the default tab, never render neither. Deliberately not normalized
  // back into the URL — an invalid `?tab=` stays visible in the address bar even
  // though the UI shows the default tab; normalizing would write searchParams and
  // re-trigger the "Auto-open add modal or filters from URL params" mount effect
  // below, which has its own documented history of an ordering bug (see its comment).
  const rawTab = searchParams.get('tab');
  const activeTab: TxTab = rawTab && isTab(rawTab) ? rawTab : DEFAULT_TAB;
  function setActiveTab(tab: TxTab) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === DEFAULT_TAB) next.delete('tab');
      else next.set('tab', tab);
      return next;
    }, { replace: true });
  }
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<TxFilters>({
    ...EMPTY_FILTERS,
    startDate: searchParams.get('startDate') ?? '',
    endDate: searchParams.get('endDate') ?? '',
  });
  const [showCategoryDropdown, setShowCategoryDropdown] = useState(false);
  const categoryDropdownRef = useRef<HTMLDivElement>(null);

  const activeFilterCount =
    (filters.search ? 1 : 0) +
    filters.types.length +
    (filters.uncategorized ? 0 : filters.categoryIds.length) +
    filters.paymentModes.length +
    (filters.startDate || filters.endDate ? 1 : 0) +
    (filters.uncategorized ? 1 : 0);

  // Clear selection whenever the visible dataset changes
  useEffect(() => {
    setSelectedIds(new Set());
    setBulkConfirmDelete(false);
  }, [filters, selectedFY, viewUserId]);

  // Auto-open add modal or filters from URL params
  useEffect(() => {
    // Wait for `user` before acting. Until the session resolves, isAdmin is false, which
    // makes canCreateForView misleadingly true — so the first branch below fired, and the
    // same pass stripped `add` from the URL. By the time the user resolved as ADMIN,
    // canCreateForView had flipped false, the render gate hid the modal, and the param
    // was already gone: the deep link silently did nothing, and the ADMIN fallback was
    // unreachable code. Nothing here is decidable until we know who they are.
    if (!user) return;

    const shouldOpenAdd = searchParams.get('add') === '1';
    if (shouldOpenAdd) {
      setAddPrefill(draftFromParams(searchParams));
      if (canCreateForView) {
        setShowAdd(true);
      } else if (isAdmin && !viewUserId && user?.id) {
        setViewUserId(user.id);
        setShowAdd(true);
      }
    }
    // ?import=1 — the sidebar's "Import statement" button deep-links here.
    if (searchParams.get('import') === '1') {
      setShowImport(true);
    }
    if (searchParams.get('startDate') || searchParams.get('endDate')) {
      setShowFilters(true);
    }
    if (searchParams.get('add') || searchParams.get('import') || searchParams.get('startDate') || searchParams.get('endDate')) {
      setSearchParams((prev) => {
        const next = new URLSearchParams();
        const tab = prev.get('tab');
        if (tab) next.set('tab', tab);
        return next;
      }, { replace: true });
    }
  }, [canCreateForView, isAdmin, searchParams, setSearchParams, setViewUserId, user, viewUserId]);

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
  const canConvertToTransfer = (tx: Transaction) =>
    canEdit(tx)
    && !tx.transferPairId
    && !tx.sipId
    && !tx.sipTransactionId
    && !tx.insurancePolicyId
    && !tx.refundForTransactionId
    && (tx.refundedAmount ?? 0) === 0
    // No account is not a reason to hide it: the dialog explains and lets one be set.
    && (tx.type === 'EXPENSE' || tx.type === 'INCOME');
  const canConvertToSIP = (tx: Transaction) =>
    canEdit(tx) && !tx.transferPairId && !tx.sipId && !tx.sipTransactionId && !tx.insurancePolicyId && (tx.refundedAmount ?? 0) === 0 && tx.type === 'EXPENSE';
  const canManageSIPLink = (tx: Transaction) =>
    canEdit(tx) && !tx.transferPairId && !!(tx.sipId || tx.sipTransactionId) && tx.type === 'EXPENSE';
  const canManagePolicyLink = (tx: Transaction) =>
    canEdit(tx) && !tx.transferPairId && !tx.sipId && !tx.sipTransactionId && (tx.refundedAmount ?? 0) === 0 && tx.type === 'EXPENSE';
  const canManageRefundLink = (tx: Transaction) =>
    canEdit(tx)
    && !tx.transferPairId
    && !tx.sipId
    && !tx.sipTransactionId
    && !tx.insurancePolicyId
    && (tx.type === 'INCOME' || tx.type === 'EXPENSE');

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
        toast({ title: `Deleted ${succeeded}/${ids.length} — ${failed} failed`, variant: 'warning' });
      }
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
        const outcome = failed > 0 ? `Categorized ${succeeded}/${ids.length} — ${failed} failed` : `Categorized ${succeeded}`;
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

  async function handleExport() {
    setExporting(true);
    try {
      await downloadTransactionsCsv(selectedFY, viewUserId);
    } finally {
      setExporting(false);
    }
  }

  const { data: categories = [] } = useCategories();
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
  const showMemberIndicator = isAdmin && !viewUserId;
  const selectedMemberName = viewUserId
    ? members.find((m) => m.id === viewUserId)?.name ?? (viewUserId === user?.id ? user.name : undefined)
    : undefined;

  const allSelectableIds = transactions
    .filter((tx) => !tx.transferPairId && !tx.sipId && !tx.sipTransactionId && canEdit(tx))
    .map((tx) => tx.id);
  const allSelected = allSelectableIds.length > 0 && allSelectableIds.every((id) => selectedIds.has(id));

  function toggleSelectAll() {
    setSelectedIds(allSelected ? new Set() : new Set(allSelectableIds));
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="page-title">Transactions</h1>
          {activeTab === 'transactions' && (
            <p className="text-muted-foreground">
              {/* Not "0" while the first page is still loading. */}
              FY {selectedFY} · {isLoading ? '…' : total} transactions
              {isAdmin && viewUserId
                ? ` · ${members.find((m) => m.id === viewUserId)?.name ?? 'Member'}`
                : isAdmin ? ' · Whole family' : ''}
            </p>
          )}
          {isAdmin && !isMembersLoading && (
            <MemberChips members={members} value={viewUserId} onChange={setViewUserId} isError={isMembersError} allLabel={EMPTY_SCOPE_LABEL[activeTab]} className="mt-1" />
          )}
        </div>
        {activeTab === 'transactions' && <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => setShowFilters((v) => !v)} className="relative">
            <SlidersHorizontal className="h-4 w-4 sm:mr-2" />
            <span className="hidden sm:inline">Filters</span>
            {activeFilterCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] text-primary-foreground font-bold">
                {activeFilterCount}
              </span>
            )}
          </Button>
          <Button variant="outline" onClick={handleExport} disabled={exporting}>
            <Download className="h-4 w-4 sm:mr-2" />
            <span className="hidden sm:inline">{exporting ? 'Exporting…' : 'Export CSV'}</span>
          </Button>
          <Button variant="outline" onClick={() => setShowImport(true)}>
            <Upload className="h-4 w-4 sm:mr-2" />
            <span className="hidden sm:inline">Import CSV</span>
          </Button>
        </div>}
      </div>

      {/* Tab switcher */}
      <div className="flex border-b border-border">
        {TABS.map((tab) => {
          const Icon = TAB_META[tab].icon;
          return (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={cn(
                'flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
                activeTab === tab
                  ? 'border-primary text-primary-text'
                  : 'border-transparent text-muted-foreground hover:text-foreground hover:border-muted-foreground/30',
              )}
            >
              <Icon className="h-4 w-4" />
              {TAB_META[tab].label}
            </button>
          );
        })}
      </div>

      {activeTab === 'transactions' && (
        <TransactionStats
          fy={selectedFY}
          viewUserId={viewUserId}
          uncategorizedActive={filters.uncategorized}
          onToggleUncategorized={() => {
            // The category dropdown is paused while this is on: close it rather than
            // leave it open-but-hidden, to reappear on its own when this turns off.
            setShowCategoryDropdown(false);
            setFilters((f) => ({ ...f, uncategorized: !f.uncategorized }));
          }}
        />
      )}

      {activeTab === 'recurring' && <RecurringRulesPage viewUserId={viewUserId} />}
      {activeTab === 'subscriptions' && <SubscriptionsPage viewUserId={viewUserId} />}

      {/* Filter bar */}
      {activeTab === 'transactions' && showFilters && (
        <div className="rounded-xl border border-border bg-card p-4 space-y-4">
          {/* Row 1: Search */}
          <div className="relative">
            <Input
              placeholder="Search description or remark…"
              value={filters.search}
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
            />
            {/* The list below is still showing the PREVIOUS term's results while this one
                settles — keepPreviousData is what keeps the input mounted, and that is
                the trade it makes. Say so, rather than let stale rows look current. */}
            {isSearchPending && (
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                Searching…
              </span>
            )}
          </div>

          {/* Row 2: Type chips */}
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground font-medium">Type</Label>
            <div className="flex flex-wrap gap-1.5">
              {TRANSACTION_TYPES.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => toggleFilter('types', value)}
                  className={cn(
                    'px-3 py-1 rounded-full text-xs font-medium transition-colors border',
                    filters.types.includes(value)
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-input bg-background hover:bg-muted text-foreground',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Row 3: Payment mode chips */}
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground font-medium">Payment mode</Label>
            <div className="flex flex-wrap gap-1.5">
              {PAYMENT_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => toggleFilter('paymentModes', mode)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors border',
                    filters.paymentModes.includes(mode)
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-input bg-background hover:bg-muted text-foreground',
                  )}
                >
                  <span className="mr-1.5">{PAYMENT_MODE_ICONS[mode]}</span>
                  {PAYMENT_MODE_LABELS[mode]}
                </button>
              ))}
            </div>
          </div>

          {/* Row 4: Category dropdown + date range */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Category multi-select dropdown */}
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground font-medium">Category</Label>
              <div ref={categoryDropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() => setShowCategoryDropdown(v => !v)}
                  // Kept, not cleared: the picks come back when the toggle is turned off.
                  disabled={filters.uncategorized}
                  aria-describedby={filters.uncategorized ? 'category-filter-paused' : undefined}
                  className="w-full flex items-center justify-between rounded-md border border-input bg-background px-3 py-2 text-sm hover:bg-muted transition-colors disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-background"
                >
                  <span className={filters.categoryIds.length === 0 || filters.uncategorized ? 'text-muted-foreground' : ''}>
                    {filters.uncategorized
                      ? 'Any category'
                      : filters.categoryIds.length === 0
                        ? 'All categories'
                        : `${filters.categoryIds.length} selected`}
                  </span>
                  <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', showCategoryDropdown && 'rotate-180')} />
                </button>
                {filters.uncategorized && (
                  <p id="category-filter-paused" className="mt-1 text-xs text-muted-foreground">
                    Not used while showing transactions that need a category.
                  </p>
                )}
                {showCategoryDropdown && (
                  <div className="absolute top-full left-0 right-0 mt-1 z-20 rounded-md border border-border bg-popover shadow-md max-h-52 overflow-y-auto">
                    {categories.length === 0 ? (
                      <p className="px-3 py-2 text-sm text-muted-foreground">No categories</p>
                    ) : (
                      toCategoryTreeOptions(categories).map(({ category: c, depth }) => (
                        <label
                          key={c.id}
                          className="flex items-center gap-2.5 px-3 py-2 hover:bg-muted cursor-pointer text-sm"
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
            </div>

            {/* From date */}
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground font-medium">From date</Label>
              <Input
                type="date"
                value={filters.startDate}
                onChange={(e) => setFilters((f) => ({ ...f, startDate: e.target.value }))}
                className="text-sm"
              />
            </div>

            {/* To date */}
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground font-medium">To date</Label>
              <Input
                type="date"
                value={filters.endDate}
                onChange={(e) => setFilters((f) => ({ ...f, endDate: e.target.value }))}
                className="text-sm"
              />
            </div>
          </div>

          {activeFilterCount > 0 && (
            <div className="flex">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => { setFilters(EMPTY_FILTERS); setShowCategoryDropdown(false); }}
              >
                <X className="h-3.5 w-3.5 mr-1" /> Clear all
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Bulk action bar */}
      {activeTab === 'transactions' && selectedIds.size > 0 && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 flex items-center gap-3 flex-wrap">
          <span className="text-sm font-medium text-primary">{selectedIds.size} selected</span>
          <div className="flex items-center gap-2 ml-auto flex-wrap">
            <select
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
            {bulkConfirmDelete ? (
              <>
                <span className="text-sm text-destructive font-medium">Delete {selectedIds.size}?</span>
                <Button size="sm" variant="destructive" onClick={handleBulkDelete} disabled={isBulkDeleting}>
                  {isBulkDeleting ? 'Deleting…' : 'Confirm'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setBulkConfirmDelete(false)}>Cancel</Button>
              </>
            ) : (
              <Button size="sm" variant="outline" className="text-destructive hover:text-destructive border-destructive/30" onClick={() => setBulkConfirmDelete(true)}>
                <Trash2 className="h-3.5 w-3.5 mr-1" />Delete
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => { setSelectedIds(new Set()); setBulkConfirmDelete(false); }}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}

      {activeTab === 'transactions' && isLoading && <PageLoader />}
      {activeTab === 'transactions' && !isLoading && (transactions.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="No transactions yet"
          description="Add your first transaction or import a bank statement to start tracking."
          actionLabel="Import Bank Statement"
          onAction={() => setShowImport(true)}
        />
      ) : (<>
        <div className="hidden xl:block rounded-2xl border border-border bg-card overflow-hidden">
          <table className="w-full table-fixed text-xs">
            <colgroup>
              <col className="w-8" />
              <col className="w-[8%]" />
              {showMemberIndicator && <col className="w-16" />}
              <col className={showMemberIndicator ? 'w-[20%]' : 'w-[16%]'} />
              <col className="w-[15%]" />
              <col className="w-[9%]" />
              <col className={showMemberIndicator ? 'w-[18%]' : 'w-[20%]'} />
              <col className="w-[8%]" />
              <col className="w-[10%]" />
              <col className="w-[10%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-border">
                <th className="px-2 py-3">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="rounded"
                    title="Select all"
                  />
                </th>
                <th className="px-2 py-3 text-left font-medium text-muted-foreground">Date</th>
                {showMemberIndicator && (
                  <th className="px-2 py-3 text-center font-medium text-muted-foreground">Member</th>
                )}
                <th className="px-2 py-3 text-left font-medium text-muted-foreground">Description</th>
                <th className="px-2 py-3 text-left font-medium text-muted-foreground">Remark</th>
                <th className="px-2 py-3 text-left font-medium text-muted-foreground">Account</th>
                <th className="px-2 py-3 text-left font-medium text-muted-foreground">Category</th>
                <th className="px-2 py-3 text-left font-medium text-muted-foreground">Mode</th>
                <th className="px-2 py-3 text-right font-medium text-muted-foreground">Amount</th>
                <th className="px-2 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((tx) => (
                <tr key={tx.id} className={cn('border-b border-border last:border-0 hover:bg-muted/30 transition-colors', selectedIds.has(tx.id) && 'bg-primary/5')}>
                  <td className="px-2 py-3 align-middle">
                    {!tx.transferPairId && !tx.sipId && !tx.sipTransactionId && canEdit(tx) && (
                      <input
                        type="checkbox"
                        checked={selectedIds.has(tx.id)}
                        onChange={() => toggleSelect(tx.id)}
                        className="rounded"
                      />
                    )}
                  </td>
                  <td className="px-2 py-3 align-middle text-muted-foreground whitespace-nowrap">
                    {formatDate(tx.date)}
                  </td>
                  {showMemberIndicator && (
                    <td className="px-2 py-3 align-middle text-center">
                      <MemberBadge name={tx.memberName} color={tx.memberColor} fallbackColor={memberFallbackColors.get(tx.userId)} compact />
                    </td>
                  )}
                  <td className="px-2 py-3 align-middle font-medium" title={tx.description}>
                    <div className="truncate">{tx.description}</div>
                    <TagChips tags={tx.tags} />
                  </td>
                  <td className="px-2 py-3 align-middle text-muted-foreground truncate" title={tx.remark || undefined}>{tx.remark || '—'}</td>
                  <td className="px-2 py-3 align-middle">
                    <BankAccountBadge accountName={tx.bankAccountName} />
                  </td>
                  <td className="px-2 py-3 align-middle text-muted-foreground">
                    {tx.transferPairId ? (
                      <TransferCategoryInfo tx={tx} />
                    ) : tx.refundForTransactionId ? (
                      <div className="space-y-1">
                        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-caution/[0.12] text-caution-ink">
                          <Undo2 className="h-3 w-3" />
                          Refund
                        </span>
                        <div className="text-xs text-muted-foreground truncate">
                          For: {tx.refundForDescription ?? 'Original expense'}
                        </div>
                      </div>
                    ) : (tx.sipId || tx.sipTransactionId) ? (
                      <SIPCategoryInfo tx={tx} />
                    ) : tx.insurancePolicyId ? (
                      <div className="space-y-1">
                        <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-cyan/[0.12] text-cyan-ink">
                          <Shield className="h-3 w-3" />
                          Policy{tx.insurancePolicyName ? ` · ${tx.insurancePolicyName}` : ''}
                        </span>
                        {tx.categoryName && (
                          <div className="text-xs text-muted-foreground">
                            {tx.categoryName && (
                              <CategoryIcon name={tx.categoryName} icon={tx.categoryIcon} size={12} className="mr-1 inline-block align-text-bottom" />
                            )}
                            {tx.categoryName}
                          </div>
                        )}
                      </div>
                    ) : tx.transferPairId ? (
                      <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium bg-info/[0.12] text-info-ink">
                        Transfer
                      </span>
                    ) : (
                      <div className="space-y-1">
                        {tx.categoryName && (
                          <CategoryIcon name={tx.categoryName} icon={tx.categoryIcon} size={12} className="mr-1 inline-block align-text-bottom" />
                        )}
                        {tx.categoryName ?? '—'}
                        {(tx.refundedAmount ?? 0) > 0 && (
                          <div>
                            <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-caution/[0.08] text-caution-ink">
                              Refunded <INRDisplay amount={tx.refundedAmount} />
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-2 py-3 align-middle">
                    {tx.paymentMode && (
                      <span className={cn('inline-flex max-w-full items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium', PAYMENT_MODE_COLORS[tx.paymentMode] ?? 'bg-muted text-subtle')}>
                        {PAYMENT_MODE_ICONS[tx.paymentMode]}
                        <span className="truncate">{tx.paymentMode}</span>
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-3 align-middle text-right text-sm font-semibold tabular-nums">
                    {/* Money in is the exception worth colouring; red on every expense is noise. */}
                    <INRDisplay
                      amount={tx.type === 'EXPENSE' ? -tx.amount : tx.amount}
                      positive={tx.type === 'INCOME'}
                      className="whitespace-nowrap"
                    />
                  </td>
                  <td className="px-2 py-3 align-middle text-right">
                    <TransactionActionMenu
                      tx={tx}
                      canControl={canEdit(tx)}
                      canConvertToTransfer={canConvertToTransfer(tx)}
                      canConvertToSIP={canConvertToSIP(tx)}
                      canManageSIPLink={canManageSIPLink(tx)}
                      canManagePolicyLink={canManagePolicyLink(tx)}
                      canManageRefundLink={canManageRefundLink(tx)}
                      onDocuments={() => setDocumentsTx(tx)}
                      onTransfer={() => setConvertingTx(tx)}
                      onSIP={() => setConvertingSIPTx(tx)}
                      onPolicy={() => setLinkingPolicyTx(tx)}
                      onRefund={() => setLinkingRefundTx(tx)}
                      onEdit={() => setEditingTx(tx)}
                      onDelete={() => setDeletingTx(tx)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Compact card list — shown until the table has enough room. */}
        <div className="xl:hidden rounded-xl border border-border bg-card divide-y divide-border">
          {transactions.map((tx) => {
            const isTransfer = !!tx.transferPairId;
            const isSIP = !!(tx.sipId || tx.sipTransactionId);
            const isPolicy = !!tx.insurancePolicyId;
            const isRefund = !!tx.refundForTransactionId;
            const mobileCategoryHex = tx.categoryId ? categoryColorById.get(tx.categoryId) : null;
            return (
              <div key={tx.id} className={cn('p-3 space-y-1.5', selectedIds.has(tx.id) && 'bg-primary/5')}>
                {/* Row 1: description + date */}
                <div className="flex items-start justify-between gap-2">
                  {!isTransfer && !isSIP && canEdit(tx) && (
                    <input
                      type="checkbox"
                      checked={selectedIds.has(tx.id)}
                      onChange={() => toggleSelect(tx.id)}
                      className="rounded mt-0.5 shrink-0"
                    />
                  )}
                  <span className="font-medium text-sm truncate">{tx.description}</span>
                  <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
                    {formatDate(tx.date)}
                  </span>
                </div>
                {tx.remark && (
                  <p className="text-xs text-muted-foreground truncate pl-6">{tx.remark}</p>
                )}
                <TagChips tags={tx.tags} className="pl-6" />
                {/* Row 2: badges */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {showMemberIndicator && (
                    <MemberBadge name={tx.memberName} color={tx.memberColor} fallbackColor={memberFallbackColors.get(tx.userId)} />
                  )}
                  {!isTransfer && (
                    <BankAccountBadge accountName={tx.bankAccountName} compact />
                  )}
                  {isTransfer && <TransferCategoryInfo tx={tx} compact />}
                  {isSIP && <SIPCategoryInfo tx={tx} compact />}
                  {isPolicy && (
                    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-cyan/[0.12] text-cyan-ink">
                      <Shield className="h-3 w-3" />
                      Policy{tx.insurancePolicyName ? ` · ${tx.insurancePolicyName}` : ''}
                    </span>
                  )}
                  {isRefund && (
                    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-caution/[0.12] text-caution-ink">
                      <Undo2 className="h-3 w-3" />
                      Refund{tx.refundForDescription ? ` · ${tx.refundForDescription}` : ''}
                    </span>
                  )}
                  {!isRefund && (tx.refundedAmount ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-caution/[0.08] text-caution-ink">
                      Refunded <INRDisplay amount={tx.refundedAmount} />
                    </span>
                  )}
                  {tx.categoryName && !isSIP ? (
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium',
                        mobileCategoryHex ? 'text-foreground' : 'bg-muted text-muted-foreground',
                      )}
                      style={mobileCategoryHex ? { backgroundColor: `${mobileCategoryHex}22` } : undefined}
                    >
                      {tx.categoryName && (
                        <CategoryIcon name={tx.categoryName} icon={tx.categoryIcon} size={12} />
                      )}
                      {tx.categoryName}
                    </span>
                  ) : !isTransfer && !isSIP && (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                  {tx.paymentMode && (
                    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium', PAYMENT_MODE_COLORS[tx.paymentMode] ?? 'bg-muted text-subtle')}>
                      {PAYMENT_MODE_ICONS[tx.paymentMode]}
                      {tx.paymentMode}
                    </span>
                  )}
                </div>
                {/* Row 3: amount + actions */}
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <TransactionActionMenu
                      tx={tx}
                      compact
                      canControl={canEdit(tx)}
                      canConvertToTransfer={canConvertToTransfer(tx)}
                      canConvertToSIP={canConvertToSIP(tx)}
                      canManageSIPLink={canManageSIPLink(tx)}
                      canManagePolicyLink={canManagePolicyLink(tx)}
                      canManageRefundLink={canManageRefundLink(tx)}
                      onDocuments={() => setDocumentsTx(tx)}
                      onTransfer={() => setConvertingTx(tx)}
                      onSIP={() => setConvertingSIPTx(tx)}
                      onPolicy={() => setLinkingPolicyTx(tx)}
                      onRefund={() => setLinkingRefundTx(tx)}
                      onEdit={() => setEditingTx(tx)}
                      onDelete={() => setDeletingTx(tx)}
                    />
                  </div>
                  <INRDisplay amount={tx.type === 'EXPENSE' ? -tx.amount : tx.amount} colorCode />
                </div>
              </div>
            );
          })}
        </div>
      </>))}

      {activeTab === 'transactions' && hasNextPage && (
        <div className="flex justify-center pt-2">
          {/* Disabled while a new search is settling: hasNextPage/total here still
              describe the PREVIOUS term (keepPreviousData), so paging further would
              append results that do not belong to what is about to be shown. */}
          <Button
            variant="outline"
            onClick={() => fetchNextPage()}
            disabled={isFetchingNextPage || isSearchPending}
          >
            {isFetchingNextPage ? 'Loading…' : `Load more (${transactions.length} of ${total} shown)`}
          </Button>
        </div>
      )}

      {/* Import always targets a concrete owner: the selected member, or the admin's own
          account when viewing "Whole family" — without changing the page's own view scope. */}
      {showImport && <ImportModal onClose={() => setShowImport(false)} targetUserId={viewUserId ?? user?.id} />}
      {showAdd && canCreateForView && (
        <AddTransactionModal
          // The form reads its prefill once, on mount: a new quick add while it is open
          // must re-mount it, or the new draft is ignored.
          key={JSON.stringify(addPrefill)}
          onClose={() => { setShowAdd(false); setAddPrefill({}); }}
          budgetActuals={budgetActuals}
          prefill={addPrefill}
          targetUserId={viewUserId}
          showAccountOwner={isAdmin}
          fallbackAccountOwnerName={selectedMemberName}
        />
      )}
      {documentsTx && <TransactionDocumentsModal tx={documentsTx} onClose={() => setDocumentsTx(null)} />}
      {convertingTx && <ConvertToTransferModal tx={convertingTx} onClose={() => setConvertingTx(null)} />}
      {convertingSIPTx && <ConvertToSIPModal tx={convertingSIPTx} onClose={() => setConvertingSIPTx(null)} />}
      {linkingPolicyTx && <LinkPolicyModal tx={linkingPolicyTx} onClose={() => setLinkingPolicyTx(null)} />}
      {linkingRefundTx && <LinkRefundModal tx={linkingRefundTx} onClose={() => setLinkingRefundTx(null)} />}
      {editingTx && <EditTransactionModal tx={editingTx} onClose={() => setEditingTx(null)} />}
      {deletingTx && <DeleteConfirmModal tx={deletingTx} onClose={() => setDeletingTx(null)} />}
    </div>
  );
}
