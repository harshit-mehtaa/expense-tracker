import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, Building2, CreditCard, Plus, Trash2, Edit2, Eye, EyeOff, RefreshCw, CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { BankLogo } from '@/components/shared/BankLogo';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { ACCOUNT_TYPE_LABELS } from '@/lib/accountFormat';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { BalanceFromStatement } from '@/components/accounts/BalanceFromStatement';
import { balanceWarning } from '@/lib/accountWarnings';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTabs, tabPanelProps, usePanelId, type PageTab } from '@/components/shared/PageTabs';
import { DepositsPanel, useDeposits } from './Deposits';


const ACCOUNT_TYPE_COLORS: Record<string, string> = {
  SAVINGS: 'bg-info/[0.12] text-info-ink',
  CURRENT: 'bg-muted text-foreground',
  SALARY: 'bg-success/[0.12] text-success-ink',
  NRE: 'bg-violet/[0.12] text-violet-ink',
  CREDIT_CARD: 'bg-danger/[0.12] text-danger-ink',
  DEBIT_CARD: 'bg-info/[0.12] text-info-ink',
  PREPAID_CARD: 'bg-violet/[0.12] text-violet-ink',
  NRO: 'bg-info/[0.12] text-info-ink',
  PPF: 'bg-caution/[0.12] text-caution-ink',
  EPF: 'bg-warning/[0.12] text-warning-ink',
  DEMAT: 'bg-cyan/[0.12] text-cyan-ink',
  CASH: 'bg-success/[0.12] text-success-ink',
};

const BANKS = ['HDFC Bank', 'SBI', 'ICICI Bank', 'Axis Bank', 'Kotak Bank', 'PNB', 'Bank of Baroda', 'Canara Bank', 'Yes Bank', 'IDFC First Bank', 'Other'];
const OTHER_BANK = 'Other';
const CARD_ACCOUNT_TYPES = ['CREDIT_CARD', 'DEBIT_CARD', 'PREPAID_CARD'] as const;
const isCardTypeValue = (value?: string | null) => CARD_ACCOUNT_TYPES.includes(value as typeof CARD_ACCOUNT_TYPES[number]);
// CASH is system-managed (auto-provisioned per user) and excluded from both manual
// creation buckets — it must never appear as a selectable type in the Add Account form.
const BANK_ACCOUNT_TYPES = Object.entries(ACCOUNT_TYPE_LABELS).filter(([value]) => !isCardTypeValue(value) && value !== 'CASH');
const CARD_ACCOUNT_TYPE_OPTIONS = Object.entries(ACCOUNT_TYPE_LABELS).filter(([value]) => isCardTypeValue(value));
const BANK_ACCOUNT_ACCENTS: Array<{ match: RegExp; color: string }> = [
  { match: /\bhdfc\b/i, color: '#004C8F' },
  { match: /\b(state bank of india|sbi)\b/i, color: '#0284C7' },
  { match: /\bicici\b/i, color: '#B85B1E' },
  { match: /\baxis\b/i, color: '#97144D' },
  { match: /\bkotak\b/i, color: '#003974' },
  { match: /\b(punjab national bank|pnb)\b/i, color: '#A00000' },
  { match: /\b(bank of baroda|bob)\b/i, color: '#F15A24' },
  { match: /\bcanara\b/i, color: '#006CB5' },
  { match: /\byes\b/i, color: '#003399' },
  { match: /\bidfc\b/i, color: '#9D1D27' },
  { match: /\bindusind\b/i, color: '#8A1538' },
  { match: /\bfederal\b/i, color: '#005BAA' },
  { match: /\bau small|au bank|\bau\b/i, color: '#E87722' },
  { match: /\brbl\b/i, color: '#002F6C' },
  { match: /\bstandard chartered|stanchart\b/i, color: '#0072CE' },
  { match: /\bhsbc\b/i, color: '#DB0011' },
  { match: /\bciti\b/i, color: '#004B8D' },
  { match: /\bamerican express|amex\b/i, color: '#006FCF' },
];

const FALLBACK_BANK_ACCENTS = [
  '#2563EB',
  '#059669',
  '#7C3AED',
  '#D97706',
  '#0F766E',
  '#BE123C',
  '#4338CA',
  '#A16207',
];

const BANK_CARD_SURFACES: Array<{ match: RegExp; surface: string }> = [
  { match: /\bhdfc\b/i, surface: 'linear-gradient(135deg, #003b73 0%, #b91c1c 100%)' },
  { match: /\b(state bank of india|sbi)\b/i, surface: 'linear-gradient(135deg, #0369a1 0%, #0ea5e9 100%)' },
  { match: /\bicici\b/i, surface: 'linear-gradient(135deg, #7c2d12 0%, #ea580c 100%)' },
  { match: /\baxis\b/i, surface: 'linear-gradient(135deg, #701a75 0%, #be123c 100%)' },
  { match: /\bkotak\b/i, surface: 'linear-gradient(135deg, #1e3a8a 0%, #dc2626 100%)' },
  { match: /\b(punjab national bank|pnb)\b/i, surface: 'linear-gradient(135deg, #7f1d1d 0%, #ca8a04 100%)' },
  { match: /\b(bank of baroda|bob)\b/i, surface: 'linear-gradient(135deg, #c2410c 0%, #f97316 100%)' },
  { match: /\bcanara\b/i, surface: 'linear-gradient(135deg, #075985 0%, #eab308 100%)' },
  { match: /\byes\b/i, surface: 'linear-gradient(135deg, #1d4ed8 0%, #dc2626 100%)' },
  { match: /\bidfc\b/i, surface: 'linear-gradient(135deg, #7f1d1d 0%, #b45309 100%)' },
  { match: /\bindusind\b/i, surface: 'linear-gradient(135deg, #581c87 0%, #9f1239 100%)' },
  { match: /\bfederal\b/i, surface: 'linear-gradient(135deg, #1e40af 0%, #047857 100%)' },
  { match: /\bau small|au bank|\bau\b/i, surface: 'linear-gradient(135deg, #b45309 0%, #7c2d12 100%)' },
  { match: /\brbl\b/i, surface: 'linear-gradient(135deg, #1e3a8a 0%, #be123c 100%)' },
  { match: /\bstandard chartered|stanchart\b/i, surface: 'linear-gradient(135deg, #0284c7 0%, #16a34a 100%)' },
  { match: /\bhsbc\b/i, surface: 'linear-gradient(135deg, #991b1b 0%, #111827 100%)' },
  { match: /\bciti\b/i, surface: 'linear-gradient(135deg, #1d4ed8 0%, #be123c 100%)' },
  { match: /\bamerican express|amex\b/i, surface: 'linear-gradient(135deg, #0f766e 0%, #0e7490 100%)' },
];

const FALLBACK_CARD_SURFACES = [
  'linear-gradient(135deg, #111827 0%, #0f766e 100%)',
  'linear-gradient(135deg, #1f2937 0%, #7f1d1d 100%)',
  'linear-gradient(135deg, #262626 0%, #a16207 100%)',
  'linear-gradient(135deg, #0f172a 0%, #155e75 100%)',
  'linear-gradient(135deg, #292524 0%, #065f46 100%)',
  'linear-gradient(135deg, #312e81 0%, #0e7490 100%)',
  'linear-gradient(135deg, #4c1d95 0%, #7e22ce 100%)',
  'linear-gradient(135deg, #164e63 0%, #365314 100%)',
];

// `''` (a blank number input) means "clear this field" — preprocessed to `null` so
// cleanAccountPayload can tell it apart from `undefined` ("not touched"/not rendered
// in the current mode). See accounts.ts's backend `.nullable()` precedent.
const optionalDaySchema = z.preprocess(
  (value) => (value === '' ? null : value),
  z.coerce.number().int().min(1, 'Use day 1-31').max(31, 'Use day 1-31').nullable().optional(),
);

const optionalPositiveAmountSchema = z.preprocess(
  (value) => (value === '' ? null : value),
  z.coerce.number().min(0, 'Must be 0 or more').nullable().optional(),
);

const accountSchema = z.object({
  bankName: z.string().min(1, 'Required'),
  customBankName: z.string().trim().optional(),
  accountType: z.string(),
  accountNumber: z.string()
    .trim()
    .regex(/^[A-Za-z0-9 -]*$/, 'Only letters, numbers, spaces, and hyphens')
    .max(34, 'Too long')
    .optional(),
  ifscCode: z.string()
    .trim()
    .regex(/^$|^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, 'Enter a valid IFSC code')
    .optional(),
  currentBalance: z.coerce.number().default(0),
  /** Cards only. Which side of zero the entered amount belongs on. Not sent to the API —
   *  it decides the sign of `currentBalance`. */
  isCreditBalance: z.boolean().default(false),
  upiId: z.string().optional(),
  creditLimit: optionalPositiveAmountSchema,
  billingCycleStartDay: optionalDaySchema,
  billingCycleEndDay: optionalDaySchema,
  paymentDueDay: optionalDaySchema,
}).superRefine((data, ctx) => {
  if (data.bankName === OTHER_BANK && !data.customBankName?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Bank name is required',
      path: ['customBankName'],
    });
  }
});

type AccountForm = z.infer<typeof accountSchema>;
// The wire payload allows explicit `null` on every clearable field — distinct from the
// RHF form-value type above, whose inputs always read back a plain string/number.
type AccountPayload = Omit<AccountForm, 'customBankName' | 'isCreditBalance' | 'accountNumber' | 'ifscCode' | 'upiId'> & {
  accountNumber?: string | null;
  ifscCode?: string | null;
  upiId?: string | null;
};
type AccountFormMode = 'BANK' | 'CREDIT_CARD';

function cleanAccountPayload(
  data: AccountForm,
  mode: AccountFormMode = data.accountType === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'BANK',
): AccountPayload {
  const bankName = data.bankName === OTHER_BANK ? data.customBankName?.trim() : data.bankName.trim();
  const accountType = mode === 'CREDIT_CARD'
    ? isCardTypeValue(data.accountType) ? data.accountType : 'CREDIT_CARD'
    : data.accountType;
  const isCard = isCardTypeValue(accountType);
  // Previously the sign was preserved whenever the stored balance was already positive,
  // to avoid silently rewriting someone's data. That also made a wrongly-signed card
  // impossible to correct through the form: a card holding what was actually owed stayed
  // a positive asset for good, inflating net worth by twice the amount. The user now says
  // which it is.
  const currentBalance = accountType === 'CREDIT_CARD'
    ? (data.isCreditBalance ? 1 : -1) * Math.abs(Number(data.currentBalance) || 0)
    : data.currentBalance;

  // Null clears a field the user actually sees and can edit; undefined leaves untouched
  // whatever the current mode/type doesn't render — mixing the two up either fails to
  // clear a field the user just blanked out, or silently wipes one they never saw.
  return {
    bankName: bankName ?? '',
    accountType,
    accountNumber: data.accountNumber?.trim() || null,
    ifscCode: isCard ? undefined : data.ifscCode?.trim().toUpperCase() || null,
    currentBalance,
    upiId: isCard ? undefined : data.upiId?.trim() || null,
    creditLimit: accountType === 'CREDIT_CARD' ? (Number.isFinite(data.creditLimit) ? data.creditLimit : null) : undefined,
    billingCycleStartDay: isCard ? (data.billingCycleStartDay ?? null) : undefined,
    billingCycleEndDay: isCard ? (data.billingCycleEndDay ?? null) : undefined,
    paymentDueDay: isCard ? (data.paymentDueDay ?? null) : undefined,
  };
}

function useAccounts(viewUserId?: string) {
  return useQuery({
    queryKey: ['accounts', viewUserId],
    queryFn: () =>
      api.get<{ data: any[] }>('/accounts', { params: viewUserId ? { userId: viewUserId } : {} }).then((r) => r.data.data),
  });
}

function isCreditCardAccount(account: any) {
  return account.accountType === 'CREDIT_CARD';
}

function isCardAccount(account: any) {
  return isCardTypeValue(account.accountType);
}

// The backend validates the opening-balance date against the IST calendar day
// (getISTDateBoundary), not UTC — new Date().toISOString() would block "today" for
// roughly 00:00-05:30 IST, since the UTC date is still "yesterday" in that window.
function todayInIST(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

function hashString(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

type AccountsTab = 'accounts' | 'deposits';
const ACCOUNT_TABS: readonly PageTab<AccountsTab>[] = [
  { id: 'accounts', label: 'Accounts' },
  { id: 'deposits', label: 'Fixed & recurring deposits' },
];

export default function AccountsPage() {
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [formMode, setFormMode] = useState<AccountFormMode>('BANK');
  const [editing, setEditing] = useState<any>(null);
  const [maskedBalances, setMaskedBalances] = useState(true);
  const [visibleAccountNumbers, setVisibleAccountNumbers] = useState<Set<string>>(() => new Set());
  const [visibleIfscCodes, setVisibleIfscCodes] = useState<Set<string>>(() => new Set());
  const [reconciling, setReconciling] = useState<any>(null);
  const [reconcileBalance, setReconcileBalance] = useState('');
  const [reconcileNote, setReconcileNote] = useState('');

  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;
  // ?tab=deposits opens Fixed & recurring deposits (it used to be FD/RD on Investments).
  const [searchParams, setSearchParams] = useSearchParams();
  const panelId = usePanelId();
  const tab: AccountsTab = searchParams.get('tab') === 'deposits' ? 'deposits' : 'accounts';
  // Counted for the header on the deposits tab; the panel shares these queries.
  const deposits = useDeposits(viewUserId, tab === 'deposits');
  const setTab = (next: AccountsTab) => setSearchParams((prev) => {
    const params = new URLSearchParams(prev);
    if (next === 'accounts') params.delete('tab');
    else params.set('tab', next);
    return params;
  }, { replace: true });

  const { data: accounts = [], isLoading } = useAccounts(viewUserId);

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<AccountForm>({
    resolver: zodResolver(accountSchema),
    defaultValues: { bankName: BANKS[0], accountType: 'SAVINGS', currentBalance: 0, isCreditBalance: false },
  });
  const selectedBankName = watch('bankName');
  const selectedCustomBankName = watch('customBankName');
  const selectedAccountType = watch('accountType');
  const previewBankName = selectedBankName === OTHER_BANK ? selectedCustomBankName?.trim() : selectedBankName;

  const invalidateAccounts = () => qc.invalidateQueries({ queryKey: ['accounts'] });

  const createMutation = useMutation({
    mutationFn: (data: AccountForm) =>
      api.post('/accounts', cleanAccountPayload(data, formMode), { params: viewUserId ? { userId: viewUserId } : {} }),
    onSuccess: () => { invalidateAccounts(); setShowForm(false); reset(); },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: AccountForm }) => api.put(
      `/accounts/${id}`,
      cleanAccountPayload(data, formMode),
    ),
    onSuccess: () => { invalidateAccounts(); setEditing(null); setShowForm(false); reset(); },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/accounts/${id}`),
    onSuccess: () => invalidateAccounts(),
  });

  const reconcileMutation = useMutation({
    mutationFn: ({ id, actualBalance, note }: { id: string; actualBalance: number; note?: string }) =>
      api.post(`/accounts/${id}/reconcile`, { actualBalance, note }),
    onSuccess: () => {
      // Reconciling can move money, same as any other transaction mutation — was
      // missing dashboard/reports/budgets invalidation before this fix (adjacent bug
      // found while wiring the opening-balance anchor mutation below, which needs the
      // same shared helper).
      invalidateTransactionMutationCaches(qc);
      setReconciling(null);
      setReconcileBalance('');
      setReconcileNote('');
    },
  });

  const [settingAnchor, setSettingAnchor] = useState<any>(null);
  const [anchorBalance, setAnchorBalance] = useState('');
  const [anchorDate, setAnchorDate] = useState('');
  const [anchorIsCreditBalance, setAnchorIsCreditBalance] = useState(false);
  const [statementAccount, setStatementAccount] = useState<any>(null);
  const [anchorResult, setAnchorResult] = useState<{ supersededTransactionCount: number } | null>(null);

  const openingBalanceMutation = useMutation({
    mutationFn: ({ id, openingBalance, openingBalanceDate }: { id: string; openingBalance: number | null; openingBalanceDate: string | null }) =>
      api.put(`/accounts/${id}/opening-balance`, { openingBalance, openingBalanceDate }),
    onSuccess: (res: any) => {
      invalidateTransactionMutationCaches(qc);
      // Stay open and show the result rather than closing immediately — same-day
      // supersession is a non-obvious rule (DQ10), so the user should see how many
      // transactions were affected before dismissing, not find out later on Dashboard.
      setAnchorResult({ supersededTransactionCount: res?.data?.data?.supersededTransactionCount ?? 0 });
    },
  });

  function closeAnchorDialog() {
    setSettingAnchor(null);
    setAnchorBalance('');
    setAnchorDate('');
    setAnchorIsCreditBalance(false);
    setAnchorResult(null);
    openingBalanceMutation.reset();
  }

  function startEdit(account: any) {
    const mode: AccountFormMode = isCardAccount(account) ? 'CREDIT_CARD' : 'BANK';
    const isKnownBank = BANKS.includes(account.bankName) && account.bankName !== OTHER_BANK;
    setEditing(account);
    setFormMode(mode);
    setValue('bankName', isKnownBank ? account.bankName : OTHER_BANK);
    setValue('customBankName', isKnownBank ? '' : account.bankName);
    setValue('accountType', mode === 'CREDIT_CARD' ? account.accountType : account.accountType);
    setValue('accountNumber', account.accountNumber ?? '');
    setValue('ifscCode', mode === 'CREDIT_CARD' ? '' : account.ifscCode ?? '');
    setValue('currentBalance', account.accountType === 'CREDIT_CARD' ? Math.max(Math.abs(Number(account.currentBalance)), 0) : account.currentBalance);
    setValue('isCreditBalance', account.accountType === 'CREDIT_CARD' && Number(account.currentBalance) > 0);
    setValue('upiId', mode === 'CREDIT_CARD' ? '' : account.upiId ?? '');
    setValue('creditLimit', account.creditLimit ?? undefined);
    setValue('billingCycleStartDay', account.billingCycleStartDay ?? undefined);
    setValue('billingCycleEndDay', account.billingCycleEndDay ?? undefined);
    setValue('paymentDueDay', account.paymentDueDay ?? undefined);
    setShowForm(true);
  }

  function openAnchorDialog(account: any) {
    setSettingAnchor(account);
    setAnchorBalance(account.openingBalance !== null && account.openingBalance !== undefined ? String(Math.abs(Number(account.openingBalance))) : '');
    setAnchorDate(account.openingBalanceDate ? String(account.openingBalanceDate).slice(0, 10) : '');
    setAnchorIsCreditBalance(account.accountType === 'CREDIT_CARD' && Number(account.openingBalance ?? 0) > 0);
  }

  function openAddBankAccount() {
    setEditing(null);
    setFormMode('BANK');
    reset({ bankName: BANKS[0], accountType: 'SAVINGS', currentBalance: 0, isCreditBalance: false });
    setShowForm(true);
  }

  function openAddCreditCard() {
    setEditing(null);
    setFormMode('CREDIT_CARD');
    reset({ bankName: BANKS[0], accountType: 'CREDIT_CARD', currentBalance: 0, isCreditBalance: false });
    setShowForm(true);
  }

  function closeAccountForm() {
    setShowForm(false);
    setEditing(null);
    reset();
  }

  const bankAccounts = accounts.filter((account: any) => !isCardAccount(account));
  const cardAccounts = accounts.filter(isCardAccount);
  const creditCardAccounts = cardAccounts.filter(isCreditCardAccount);
  const bankBalance = bankAccounts.reduce((sum: number, account: any) => sum + Number(account.currentBalance), 0);
  const otherCardBalance = cardAccounts
    .filter((account: any) => !isCreditCardAccount(account))
    .reduce((sum: number, account: any) => sum + Number(account.currentBalance), 0);
  const creditCardOutstanding = creditCardAccounts.reduce(
    (sum: number, account: any) => sum + Math.max(-Number(account.currentBalance), 0),
    0,
  );
  const creditCardCreditBalance = creditCardAccounts.reduce(
    (sum: number, account: any) => sum + Math.max(Number(account.currentBalance), 0),
    0,
  );
  const netPosition = bankBalance + otherCardBalance - creditCardOutstanding + creditCardCreditBalance;

  function toggleAccountNumber(accountId: string) {
    setVisibleAccountNumbers((current) => {
      const next = new Set(current);
      if (next.has(accountId)) next.delete(accountId);
      else next.add(accountId);
      return next;
    });
  }

  function toggleIfscCode(accountId: string) {
    setVisibleIfscCodes((current) => {
      const next = new Set(current);
      if (next.has(accountId)) next.delete(accountId);
      else next.add(accountId);
      return next;
    });
  }

  function formatAccountNumber(account: any): string {
    if (visibleAccountNumbers.has(account.id) && account.accountNumber) return account.accountNumber;
    if (account.accountNumberLast4) return `•••• ${account.accountNumberLast4}`;
    return 'Account number not saved';
  }

  function formatIfscCode(account: any): string {
    if (visibleIfscCodes.has(account.id) && account.ifscCode) return account.ifscCode;
    if (account.ifscCode) return `IFSC •••• ${account.ifscCode.slice(-4)}`;
    if (account.ifscPrefix) return `IFSC ${account.ifscPrefix}••••`;
    return 'IFSC not saved';
  }

  function formatCardNumber(account: any): string {
    if (visibleAccountNumbers.has(account.id) && account.accountNumber) {
      const compact = String(account.accountNumber).replace(/[^A-Za-z0-9]/g, '');
      return compact.match(/.{1,4}/g)?.join(' ') ?? account.accountNumber;
    }
    if (account.accountNumberLast4) return `•••• •••• •••• ${account.accountNumberLast4}`;
    return '•••• •••• •••• ••••';
  }

  function getCardSurface(account: any) {
    const bankName = String(account.bankName ?? '').trim();
    const bankSurface = BANK_CARD_SURFACES.find((item) => item.match.test(bankName));
    if (bankSurface) return bankSurface.surface;
    return FALLBACK_CARD_SURFACES[hashString(bankName.toLowerCase()) % FALLBACK_CARD_SURFACES.length];
  }

  function getBankAccentColor(account: any) {
    const bankName = String(account.bankName ?? '').trim();
    const bankAccent = BANK_ACCOUNT_ACCENTS.find((item) => item.match.test(bankName));
    if (bankAccent) return bankAccent.color;
    return FALLBACK_BANK_ACCENTS[hashString(bankName.toLowerCase()) % FALLBACK_BANK_ACCENTS.length];
  }

  function submitAccount(data: AccountForm) {
    if (editing) updateMutation.mutate({ id: editing.id, data });
    else createMutation.mutate(data);
  }

  const formTitle = editing
    ? formMode === 'CREDIT_CARD' ? 'Edit Card' : 'Edit Bank Account'
    : formMode === 'CREDIT_CARD' ? 'Add Card' : 'Add Bank Account';
  const issuerLabel = formMode === 'CREDIT_CARD' ? 'Issuer' : 'Bank Name';
  const numberLabel = formMode === 'CREDIT_CARD' ? 'Card Number (optional)' : 'Account Number (optional)';
  const numberPlaceholder = formMode === 'CREDIT_CARD' ? 'Full card number or last 4 digits' : 'Full account number';
  const isSelectedCreditCard = selectedAccountType === 'CREDIT_CARD';
  const isEditingCreditBalance = watch('isCreditBalance') === true;
  const balanceLabel = formMode === 'CREDIT_CARD'
    ? isSelectedCreditCard
      ? isEditingCreditBalance ? 'Current Credit Balance (₹)' : 'Current Outstanding (₹)'
      : 'Current Balance (₹)'
    : 'Current Balance (₹)';
  const balanceHelp = formMode === 'CREDIT_CARD' && isSelectedCreditCard && !isEditingCreditBalance
    ? 'Enter the amount currently due. It is stored as what you owe and counts as a liability.'
    : isSelectedCreditCard && isEditingCreditBalance
    ? 'A credit balance is money the issuer owes you, so it counts as an asset.'
    : formMode === 'CREDIT_CARD'
    ? 'Use 0 when the card balance is already tracked by a linked bank account.'
    : null;

  function renderOwnerChip(account: any) {
    if (!isViewingFamilyWide || !account.userName) return null;

    return (
      <span
        className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-foreground"
        title={`Owner: ${account.userName}`}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: account.userColorTag ?? '#64748b' }}
          aria-hidden="true"
        />
        <span className="truncate">{account.userName}</span>
      </span>
    );
  }

  function renderBalanceWarning(account: any) {
    // A warning about a hidden figure would reveal it; the eye toggle brings it back.
    if (maskedBalances) return null;
    const warning = balanceWarning(account);
    if (!warning) return null;
    return (
      <div role="note" aria-label="Balance check" className="mt-3 flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning-ink" aria-hidden="true" />
        <div className="space-y-1.5">
          <p>{warning.message}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => (warning.fixWithStatement ? setStatementAccount(account) : openAnchorDialog(account))}
          >
            {warning.fixWithStatement ? 'Set balance from statement' : 'Check opening balance'}
          </Button>
        </div>
      </div>
    );
  }

  function renderAccountCard(account: any) {
    const balance = Number(account.currentBalance);
    const accentColor = getBankAccentColor(account);
    const accountNumber = formatAccountNumber(account);
    const ifscCode = formatIfscCode(account);

    return (
      <div key={account.id} className={cn('relative overflow-hidden rounded-lg border bg-card p-4 pl-5 shadow-sm', !account.isActive && 'opacity-60')}>
        <span
          className="absolute inset-y-0 left-0 w-1.5"
          style={{ backgroundColor: accentColor }}
          aria-hidden="true"
        />
        <div className="flex items-start justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <BankLogo bankName={account.bankName} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', ACCOUNT_TYPE_COLORS[account.accountType] ?? 'bg-muted text-foreground')}>
                  {ACCOUNT_TYPE_LABELS[account.accountType] ?? account.accountType}
                </span>
                {!account.isActive && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Inactive</span>
                )}
              </div>
              <h3 className="mt-2 truncate font-semibold">{account.bankName}</h3>
              {renderOwnerChip(account)}
            </div>
          </div>
          <div className="flex shrink-0 gap-1">
            <Button variant="ghost" size="icon" title="Reconcile balance" aria-label="Reconcile balance" onClick={() => { setReconciling(account); setReconcileBalance(String(balance)); setReconcileNote(''); }}><RefreshCw className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" title="Set opening balance" aria-label="Set opening balance" onClick={() => openAnchorDialog(account)}><CalendarClock className="h-4 w-4" /></Button>
            {!account.isCashAccount && (
              <>
                <Button variant="ghost" size="icon" title="Edit account" aria-label="Edit account" onClick={() => startEdit(account)}><Edit2 className="h-4 w-4" /></Button>
                <Button variant="ghost" size="icon" title="Delete account" aria-label="Delete account" onClick={() => deleteMutation.mutate(account.id)}><Trash2 className="h-4 w-4 text-destructive" /></Button>
              </>
            )}
          </div>
        </div>

        <div className="mt-5">
          <p className="text-xs text-muted-foreground">Available Balance</p>
          {maskedBalances ? (
            <p className="text-2xl font-bold leading-tight">₹ ••••••</p>
          ) : (
            <INRDisplay amount={balance} className="text-2xl font-bold leading-tight" colorCode />
          )}
          {renderBalanceWarning(account)}
        </div>

        {/* Account number / IFSC / UPI / interest are all bank-specific — a cash wallet
            has none of them, so showing this grid for isCashAccount is just four
            "not saved" boxes with no meaningful content. */}
        {!account.isCashAccount && (
          <div className="mt-5 grid grid-cols-2 gap-3 text-sm">
            <div className="min-w-0 border-t pt-3">
              <p className="text-[11px] font-medium uppercase text-muted-foreground">Account</p>
              <div className="mt-1 flex min-w-0 items-center gap-1.5">
                <p className="min-w-0 truncate font-mono font-medium" title={accountNumber}>{accountNumber}</p>
                {account.accountNumber && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0"
                    aria-label={visibleAccountNumbers.has(account.id) ? 'Hide account number' : 'Show account number'}
                    title={visibleAccountNumbers.has(account.id) ? 'Hide account number' : 'Show account number'}
                    onClick={() => toggleAccountNumber(account.id)}
                  >
                    {visibleAccountNumbers.has(account.id) ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </Button>
                )}
              </div>
            </div>

            <div className="min-w-0 border-t pt-3">
              <p className="text-[11px] font-medium uppercase text-muted-foreground">IFSC</p>
              <div className="mt-1 flex min-w-0 items-center gap-1.5">
                <p className="min-w-0 truncate font-mono font-medium" title={ifscCode}>{ifscCode}</p>
                {account.ifscCode && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0"
                    aria-label={visibleIfscCodes.has(account.id) ? 'Hide IFSC code' : 'Show IFSC code'}
                    title={visibleIfscCodes.has(account.id) ? 'Hide IFSC code' : 'Show IFSC code'}
                    onClick={() => toggleIfscCode(account.id)}
                  >
                    {visibleIfscCodes.has(account.id) ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </Button>
                )}
              </div>
            </div>

            <div className="min-w-0 border-t pt-3">
              <p className="text-[11px] font-medium uppercase text-muted-foreground">UPI</p>
              <p className="mt-1 truncate font-medium" title={account.upiId || 'Not saved'}>
                {account.upiId || 'Not saved'}
              </p>
            </div>
          </div>
        )}
      </div>
    );
  }

  function renderPhysicalCard(account: any) {
    const balance = Number(account.currentBalance);
    const isCard = isCreditCardAccount(account);
    const cardOutstanding = Math.max(-balance, 0);
    const cardCredit = Math.max(balance, 0);
    const hasBillingDetails = (
      account.billingCycleStartDay
      || account.billingCycleEndDay
      || account.paymentDueDay
      || Number(account.creditLimit) > 0
    );
    const billingCycle = account.billingCycleStartDay || account.billingCycleEndDay
      ? `${account.billingCycleStartDay ? `Day ${account.billingCycleStartDay}` : 'Start not set'} - ${account.billingCycleEndDay ? `Day ${account.billingCycleEndDay}` : 'Statement not set'}`
      : 'Cycle not set';

    return (
      <div key={account.id} className={cn('space-y-2', !account.isActive && 'opacity-60')}>
        <div
          className="relative flex aspect-[1.586/1] min-h-[208px] flex-col overflow-hidden rounded-lg p-4 text-white shadow-sm"
          style={{ background: getCardSurface(account) }}
        >
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_80%_15%,rgba(255,255,255,0.18),transparent_34%)]" />
          <div className="relative flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <BankLogo bankName={account.bankName} size="sm" className="ring-white/30" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{account.bankName}</p>
                <p className="text-[11px] uppercase tracking-normal text-white/70">
                  {ACCOUNT_TYPE_LABELS[account.accountType] ?? account.accountType}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-white hover:bg-white/15 hover:text-white"
                title="Reconcile balance"
                aria-label="Reconcile balance"
                onClick={() => { setReconciling(account); setReconcileBalance(String(balance)); setReconcileNote(''); }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-white hover:bg-white/15 hover:text-white"
                title="Set opening balance"
                aria-label="Set opening balance"
                onClick={() => openAnchorDialog(account)}
              >
                <CalendarClock className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-white hover:bg-white/15 hover:text-white"
                title="Edit card"
                aria-label="Edit card"
                onClick={() => startEdit(account)}
              >
                <Edit2 className="h-3.5 w-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-white hover:bg-white/15 hover:text-white"
                title="Delete card"
                aria-label="Delete card"
                onClick={() => deleteMutation.mutate(account.id)}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          <div className="relative mt-5 h-8 w-11 rounded-md border border-white/40 bg-[linear-gradient(135deg,#f8fafc,#a3a3a3)] shadow-inner" />

          <div className="relative mt-auto space-y-3">
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate font-mono text-lg font-semibold tracking-normal">
                {formatCardNumber(account)}
              </p>
              {account.accountNumber && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 shrink-0 text-white hover:bg-white/15 hover:text-white"
                  aria-label={visibleAccountNumbers.has(account.id) ? 'Hide card number' : 'Show card number'}
                  title={visibleAccountNumbers.has(account.id) ? 'Hide card number' : 'Show card number'}
                  onClick={() => toggleAccountNumber(account.id)}
                >
                  {visibleAccountNumbers.has(account.id) ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </Button>
              )}
            </div>

            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-normal text-white/60">Cardholder</p>
                <p className="truncate text-sm font-medium">{account.userName ?? 'Family Member'}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase tracking-normal text-white/60">Due</p>
                <p className="text-sm font-medium">{account.paymentDueDay ? `Day ${account.paymentDueDay}` : '--'}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-md border bg-card p-2">
            <p className="text-muted-foreground">{isCard && balance < 0 ? 'Outstanding' : 'Card Balance'}</p>
            {maskedBalances ? (
              <p className="font-semibold">₹ ••••</p>
            ) : isCard && balance < 0 ? (
              <INRDisplay amount={cardOutstanding} className="font-semibold text-danger-ink" />
            ) : isCard && balance > 0 ? (
              <INRDisplay amount={cardCredit} className="font-semibold text-success-ink" />
            ) : (
              <INRDisplay amount={balance} className="font-semibold" />
            )}
          </div>
          <div className="rounded-md border bg-card p-2">
            <p className="text-muted-foreground">Credit Limit</p>
            {Number(account.creditLimit) > 0 ? (
              <INRDisplay amount={Number(account.creditLimit)} className="font-semibold" />
            ) : (
              <p className="font-semibold">Not set</p>
            )}
          </div>
          <div className="rounded-md border bg-card p-2">
            <p className="text-muted-foreground">Billing Cycle</p>
            <p className="font-semibold">{billingCycle}</p>
          </div>
          <div className="rounded-md border bg-card p-2">
            <p className="text-muted-foreground">Status</p>
            <p className="font-semibold">
              {!account.isActive ? 'Inactive' : hasBillingDetails ? 'Tracked' : 'Details pending'}
            </p>
          </div>
        </div>
        {renderBalanceWarning(account)}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={<>
          {tab === 'deposits'
            ? `${deposits.fds.length} fixed deposit${deposits.fds.length !== 1 ? 's' : ''} · ${deposits.rds.length} recurring deposit${deposits.rds.length !== 1 ? 's' : ''}`
            : `${accounts.length} account${accounts.length !== 1 ? 's' : ''}`}
          {isAdmin && viewUserId ? ` · ${members.find((m) => m.id === viewUserId)?.name ?? 'Member'}` : isAdmin ? ' · Whole family' : ''}
        </>}
        title="Accounts & deposits"
        actions={tab === 'accounts' && <>
          <Button variant="outline" className="h-11" onClick={() => setMaskedBalances(!maskedBalances)}>
            <Eye className="h-4 w-4 mr-1" /> {maskedBalances ? 'Show' : 'Hide'} Balances
          </Button>
          {!isViewingFamilyWide && (
            <>
              <Button variant="outline" className="h-11" onClick={openAddCreditCard}>
                <CreditCard className="h-4 w-4 mr-2" /> Add Card
              </Button>
              <Button className="h-11" onClick={openAddBankAccount}>
                <Plus className="h-4 w-4 mr-2" /> Add Bank Account
              </Button>
            </>
          )}
        </>}
      >
      </PageHeader>

      <PageTabs label="Accounts and deposits sections" tabs={ACCOUNT_TABS} value={tab} onChange={setTab} panelId={panelId} />

      <div {...tabPanelProps(panelId, tab)} className="space-y-6">
      {tab === 'deposits' && <DepositsPanel viewUserId={viewUserId} isViewingFamilyWide={isViewingFamilyWide} />}

      {tab === 'accounts' && (<>

      <div className="grid gap-4 md:grid-cols-3">
        <div data-card="" className="rounded-[18px] border border-border bg-card p-5">
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-primary" />
            {isViewingFamilyWide ? 'Bank balance · whole family' : 'Bank & Savings Balance'}
          </p>
          {maskedBalances ? (
            <p className="mt-2 font-display text-[28px] font-bold leading-tight tabular-nums">₹ ••••••</p>
          ) : (
            <INRDisplay amount={bankBalance} className="mt-2 font-display text-[28px] font-bold leading-tight tabular-nums" />
          )}
        </div>
        <div data-card="" className="rounded-[18px] border border-border bg-card p-5">
          <p className="flex items-center gap-2 text-xs text-muted-foreground"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-violet" />Credit Card Outstanding</p>
          {maskedBalances ? (
            <p className="mt-2 font-display text-[28px] font-bold leading-tight tabular-nums">₹ ••••••</p>
          ) : (
            <INRDisplay amount={creditCardOutstanding} className="mt-2 font-display text-[28px] font-bold leading-tight tabular-nums text-danger-ink" />
          )}
          {!maskedBalances && creditCardCreditBalance > 0 && (
            <p className="text-xs text-success-ink mt-1">
              Credit balance: <INRDisplay amount={creditCardCreditBalance} />
            </p>
          )}
        </div>
        <div data-card="" className="rounded-[18px] border border-border bg-card p-5">
          <p className="flex items-center gap-2 text-xs text-muted-foreground"><span aria-hidden="true" className="h-2 w-2 rounded-full bg-success" />Net Position</p>
          {maskedBalances ? (
            <p className="mt-2 font-display text-[28px] font-bold leading-tight tabular-nums">₹ ••••••</p>
          ) : (
            <INRDisplay amount={netPosition} className="mt-2 font-display text-[28px] font-bold leading-tight tabular-nums" />
          )}
        </div>
      </div>

      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading accounts…</div>
      ) : accounts.length === 0 ? (
        <div className="text-center py-12 border rounded-lg">
          <Building2 className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
          <p className="font-medium">No accounts added yet</p>
          <p className="text-sm text-muted-foreground mt-1">Add savings, salary, investment, or credit card accounts</p>
        </div>
      ) : (
        <div className="space-y-8">
          {bankAccounts.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Building2 className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-muted-foreground">Bank & Savings Accounts</h2>
                    <p className="text-xs text-muted-foreground">Savings, salary, current, deposits, and investment-linked accounts</p>
                  </div>
                </div>
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                  {bankAccounts.length}
                </span>
              </div>
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {bankAccounts.map(renderAccountCard)}
              </div>
            </section>
          )}

          {cardAccounts.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-5 w-5 text-muted-foreground" />
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-muted-foreground">Cards</h2>
                    <p className="text-xs text-muted-foreground">Credit, debit, prepaid cards, billing cycles, and payment tracking</p>
                  </div>
                </div>
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                  {cardAccounts.length}
                </span>
              </div>
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {cardAccounts.map(renderPhysicalCard)}
              </div>
            </section>
          )}
        </div>
      )}
      </>)}
      </div>

      {/* Set balance from statement */}
      {statementAccount && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="statement-balance-title" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <h2 id="statement-balance-title" className="text-xl font-semibold">Set balance from statement</h2>
            <p className="text-sm text-muted-foreground">
              {statementAccount.bankName} {statementAccount.accountNumberLast4 ? `•••• ${statementAccount.accountNumberLast4}` : ''}
            </p>
            <BalanceFromStatement account={statementAccount} />
            <div className="flex justify-end pt-2">
              <Button variant="outline" onClick={() => setStatementAccount(null)}>Close</Button>
            </div>
          </div>
        </div>
      )}

      {/* Reconcile Modal */}
      {reconciling && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <h2 className="text-xl font-semibold">Reconcile Balance</h2>
            <p className="text-sm text-muted-foreground">
              {reconciling.bankName} {reconciling.accountNumberLast4 ? `•••• ${reconciling.accountNumberLast4}` : ''}
            </p>
            <div className="space-y-1">
              <Label required>Actual Balance (₹)</Label>
              <Input
                type="number"
                step="0.01"
                value={reconcileBalance}
                onChange={(e) => setReconcileBalance(e.target.value)}
                placeholder="Enter your actual bank balance"
              />
            </div>
            <div className="space-y-1">
              <Label>Note (optional)</Label>
              <Input
                value={reconcileNote}
                onChange={(e) => setReconcileNote(e.target.value)}
                placeholder="e.g. Monthly bank statement check"
              />
            </div>
            {reconcileMutation.isError && (
              <p className="text-sm text-destructive">
                {(reconcileMutation.error as any)?.response?.data?.message ?? 'Reconciliation failed'}
              </p>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <Button
                variant="outline"
                onClick={() => { setReconciling(null); setReconcileBalance(''); setReconcileNote(''); }}
              >
                Cancel
              </Button>
              <Button
                onClick={() => reconcileMutation.mutate({
                  id: reconciling.id,
                  actualBalance: parseFloat(reconcileBalance),
                  note: reconcileNote || undefined,
                })}
                disabled={reconcileMutation.isPending || !reconcileBalance || isNaN(parseFloat(reconcileBalance))}
              >
                {reconcileMutation.isPending ? 'Reconciling…' : 'Reconcile'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Opening Balance Modal */}
      {settingAnchor && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <h2 className="text-xl font-semibold">Opening Balance</h2>
            <p className="text-sm text-muted-foreground">
              {settingAnchor.bankName} {settingAnchor.accountNumberLast4 ? `•••• ${settingAnchor.accountNumberLast4}` : ''}
            </p>
            {anchorResult ? (
              <>
                <p className="text-sm">
                  Balance updated.
                  {anchorResult.supersededTransactionCount > 0 ? (
                    <> {anchorResult.supersededTransactionCount} transaction{anchorResult.supersededTransactionCount === 1 ? '' : 's'} dated on or
                    before this date {anchorResult.supersededTransactionCount === 1 ? 'is' : 'are'} now excluded from this account's
                    balance (still visible in your transaction list).</>
                  ) : ' No existing transactions were affected.'}
                </p>
                <div className="flex justify-end pt-2">
                  <Button onClick={closeAnchorDialog}>Done</Button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Assert what this account's balance was at the end of a specific date. Every
                  transaction dated on or before that date will be excluded from the balance
                  going forward (they stay visible everywhere else).
                </p>
                <div className="space-y-1">
                  <Label required>Balance as of that date (₹)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    value={anchorBalance}
                    onChange={(e) => setAnchorBalance(e.target.value)}
                    placeholder="e.g. 50000"
                  />
                </div>
                {settingAnchor.accountType === 'CREDIT_CARD' && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={anchorIsCreditBalance}
                      onChange={(e) => setAnchorIsCreditBalance(e.target.checked)}
                    />
                    This is a credit balance (card owed you money), not an amount you owed
                  </label>
                )}
                <div className="space-y-1">
                  <Label required>As of date</Label>
                  <Input
                    type="date"
                    value={anchorDate}
                    max={todayInIST()}
                    onChange={(e) => setAnchorDate(e.target.value)}
                  />
                </div>
                {openingBalanceMutation.isError && (
                  <p className="text-sm text-destructive">
                    {(openingBalanceMutation.error as any)?.response?.data?.message ?? 'Failed to set opening balance'}
                  </p>
                )}
                <div className="flex justify-between gap-3 pt-2">
                  {settingAnchor.openingBalanceDate && (
                    <Button
                      type="button"
                      variant="outline"
                      className="text-destructive"
                      onClick={() => {
                        if (!window.confirm(
                          "Clearing recomputes this account's balance from its FULL transaction history — "
                          + 'if that history predates this app, the result may look wrong. Continue?',
                        )) return;
                        openingBalanceMutation.mutate({ id: settingAnchor.id, openingBalance: null, openingBalanceDate: null });
                      }}
                      disabled={openingBalanceMutation.isPending}
                    >
                      Clear anchor
                    </Button>
                  )}
                  <div className="flex flex-1 justify-end gap-3">
                    <Button type="button" variant="outline" onClick={closeAnchorDialog}>Cancel</Button>
                    <Button
                      onClick={() => openingBalanceMutation.mutate({
                        id: settingAnchor.id,
                        openingBalance: settingAnchor.accountType === 'CREDIT_CARD'
                          ? (anchorIsCreditBalance ? 1 : -1) * Math.abs(parseFloat(anchorBalance))
                          : parseFloat(anchorBalance),
                        openingBalanceDate: anchorDate,
                      })}
                      disabled={openingBalanceMutation.isPending || !anchorBalance || isNaN(parseFloat(anchorBalance)) || !anchorDate}
                    >
                      {openingBalanceMutation.isPending ? 'Saving…' : 'Set Balance'}
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Add/Edit Form */}
      {showForm && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-4">{formTitle}</h2>
            <form onSubmit={handleSubmit(submitAccount)} className="space-y-4">
              <div className="space-y-1">
                <Label htmlFor="account-bank-name" required>{issuerLabel}</Label>
                <select id="account-bank-name" {...register('bankName')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  {BANKS.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
                {errors.bankName && <p className="text-xs text-destructive">{errors.bankName.message}</p>}
              </div>
              {selectedBankName === OTHER_BANK && (
                <div className="space-y-1">
                  <Label htmlFor="account-custom-bank-name" required>Custom Bank Name</Label>
                  <Input id="account-custom-bank-name" {...register('customBankName')} placeholder="Enter bank name" autoComplete="organization" />
                  {errors.customBankName && <p className="text-xs text-destructive">{errors.customBankName.message}</p>}
                </div>
              )}
              {previewBankName && (
                <div className="flex items-center gap-3 rounded-md border bg-muted/30 px-3 py-2">
                  <BankLogo bankName={previewBankName} size="sm" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{previewBankName}</p>
                    <p className="text-xs text-muted-foreground">{formMode === 'CREDIT_CARD' ? 'Issuer logo preview' : 'Logo preview'}</p>
                  </div>
                </div>
              )}
              {formMode === 'BANK' && (
                <div className="space-y-1">
                  <Label htmlFor="account-type" required>Account Type</Label>
                  <select id="account-type" {...register('accountType')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                    {BANK_ACCOUNT_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              )}
              {formMode === 'CREDIT_CARD' && (
                <div className="space-y-1">
                  <Label htmlFor="card-type" required>Card Type</Label>
                  <select id="card-type" {...register('accountType')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                    {CARD_ACCOUNT_TYPE_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="account-number">{numberLabel}</Label>
                <Input id="account-number" {...register('accountNumber')} inputMode="numeric" autoComplete="off" placeholder={numberPlaceholder} />
                {errors.accountNumber && <p className="text-xs text-destructive">{errors.accountNumber.message}</p>}
              </div>
              {formMode === 'BANK' && (
                <div className="space-y-1">
                  <Label htmlFor="account-ifsc-code">IFSC Code (optional)</Label>
                  <Input id="account-ifsc-code" {...register('ifscCode')} maxLength={11} autoCapitalize="characters" placeholder="HDFC0001234" />
                  {errors.ifscCode && <p className="text-xs text-destructive">{errors.ifscCode.message}</p>}
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="account-current-balance" required>{balanceLabel}</Label>
                <Input id="account-current-balance" {...register('currentBalance')} type="number" step="0.01" />
                {balanceHelp && <p className="text-xs text-muted-foreground">{balanceHelp}</p>}
                {/* Which side of zero the amount belongs on. The form used to infer this
                    from the stored sign, which meant a card holding what was actually
                    owed could never be corrected — it stayed an asset for good. */}
                {isSelectedCreditCard && (
                  <label className="flex items-start gap-2 text-sm pt-1">
                    <input
                      id="account-is-credit-balance"
                      type="checkbox"
                      {...register('isCreditBalance')}
                      className="mt-1 rounded"
                    />
                    <span>
                      This is a credit balance, not an amount owed
                      <span className="block text-xs text-muted-foreground">
                        Tick only if the card is overpaid or holds a refund.
                      </span>
                    </span>
                  </label>
                )}
              </div>
              {formMode === 'BANK' && (
                <div className="space-y-1">
                  <Label htmlFor="account-upi-id">UPI ID (optional)</Label>
                  <Input id="account-upi-id" {...register('upiId')} placeholder="name@upi" />
                </div>
              )}
              {formMode === 'CREDIT_CARD' && (
                <div className="space-y-3 rounded-md border bg-muted/20 p-3">
                  <div>
                    <p className="text-sm font-medium">Billing Cycle</p>
                    <p className="text-xs text-muted-foreground">Use monthly day numbers from 1 to 31.</p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="billing-cycle-start-day">Start Day</Label>
                      <Input id="billing-cycle-start-day" {...register('billingCycleStartDay')} type="number" min={1} max={31} inputMode="numeric" placeholder="1" />
                      {errors.billingCycleStartDay && <p className="text-xs text-destructive">{errors.billingCycleStartDay.message}</p>}
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="billing-cycle-end-day">Statement Day</Label>
                      <Input id="billing-cycle-end-day" {...register('billingCycleEndDay')} type="number" min={1} max={31} inputMode="numeric" placeholder="30" />
                      {errors.billingCycleEndDay && <p className="text-xs text-destructive">{errors.billingCycleEndDay.message}</p>}
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="payment-due-day">Due Day</Label>
                      <Input id="payment-due-day" {...register('paymentDueDay')} type="number" min={1} max={31} inputMode="numeric" placeholder="15" />
                      {errors.paymentDueDay && <p className="text-xs text-destructive">{errors.paymentDueDay.message}</p>}
                    </div>
                  </div>
                  {isSelectedCreditCard && (
                    <div className="space-y-1">
                      <Label htmlFor="credit-limit">Credit Limit (optional)</Label>
                      <Input id="credit-limit" {...register('creditLimit')} type="number" step="0.01" min={0} placeholder="Card limit" />
                      {errors.creditLimit && <p className="text-xs text-destructive">{errors.creditLimit.message}</p>}
                    </div>
                  )}
                </div>
              )}
              {(createMutation.isError || updateMutation.isError) && (
                <p className="text-sm text-destructive">
                  {((createMutation.error ?? updateMutation.error) as any)?.response?.data?.message ?? 'Account could not be saved'}
                </p>
              )}
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="outline" onClick={closeAccountForm}>Cancel</Button>
                <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                  {editing ? 'Update' : 'Add'} {formMode === 'CREDIT_CARD' ? 'Card' : 'Bank Account'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
