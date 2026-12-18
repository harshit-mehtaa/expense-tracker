import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { Segmented } from '@/components/shared/Segmented';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import api from '@/lib/api';
import { toDateInputValue } from '@/lib/dateFormat';
import { getISTDateKey } from '@/lib/financialYear';
import { toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { useToast } from '@/contexts/ToastContext';
import { useAuth } from '@/contexts/AuthContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { type BudgetActualItem } from '@/hooks/useBudgetsVsActuals';
import { useCategories, useAccounts, useLoans } from '@/hooks/useTransactionFormOptions';
import { formatINR } from '@/lib/indianFormat';
import { PAYMENT_MODES } from '@/lib/paymentModes';
import { formatAccountShort } from '@/lib/accountFormat';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import type { QuickAddDraft } from '@/lib/quickAdd';
import { useDebounced } from '@/hooks/useDebounced';
import { fetchTransactionSuggestion } from '@/api/transactions';
import { createRecurringRule } from '@/api/recurring';
import { parseTagInput } from '@/lib/tags';
import { nextMonthlyAfter } from '@/lib/monthly';
import { keptBalanceToast, type StatementBalanceKept } from '@/api/imports';
import { AddTransactionPreview } from '@/components/transactions/AddTransactionPreview';

/** Fields the app may fill from the merchant's history, while the user has not set them. */
type FillableField = 'categoryId' | 'paymentMode' | 'tags';
type Kind = 'EXPENSE' | 'INCOME' | 'TRANSFER';

/**
 * "Cash in hand" in Paid from: no account is sent, the payment mode is CASH, and the
 * server books it to the member's cash account (creating it on first use).
 */
export const CASH = '__cash__';

/**
 * "Untracked / external account" in Transfer From or To: sends `untrackedAccount: true`
 * with only the tracked side's account id so the server creates a single transfer leg.
 */
export const UNTRACKED = '__untracked__';

const KINDS = [
  { value: 'EXPENSE', label: 'Expense' },
  { value: 'INCOME', label: 'Income' },
  { value: 'TRANSFER', label: 'Transfer' },
] as const;
const CTA: Record<Kind, string> = { EXPENSE: 'Save expense', INCOME: 'Save income', TRANSFER: 'Save transfer' };

const txSchema = z.object({
  description: z.string().optional(),
  remark: z.string().optional(),
  amount: z.coerce.number<number>({ error: 'Enter an amount' }).positive('Enter an amount'),
  type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
  date: z.string().min(1, 'Pick a date'),
  paymentMode: z.string().optional(),
  categoryId: z.string().optional(),
  bankAccountId: z.string().optional(),
  transferToAccountId: z.string().optional(),
  transferExternalAccount: z.string().max(120, 'Keep it under 120 characters').optional(),
  loanId: z.string().optional(),
  tags: z.string().optional(),
  repeat: z.boolean().optional(),
}).superRefine((v, ctx) => {
  if (v.type === 'TRANSFER') {
    if (!v.bankAccountId) ctx.addIssue({ code: 'custom', path: ['bankAccountId'], message: 'Pick the account it left' });
    if (!v.transferToAccountId) ctx.addIssue({ code: 'custom', path: ['transferToAccountId'], message: 'Pick the account it went to' });
    if (v.bankAccountId === UNTRACKED && v.transferToAccountId === UNTRACKED) {
      ctx.addIssue({ code: 'custom', path: ['transferToAccountId'], message: 'At least one side must be a tracked account' });
    }
    if (v.bankAccountId && v.bankAccountId === v.transferToAccountId && v.bankAccountId !== UNTRACKED) {
      ctx.addIssue({ code: 'custom', path: ['transferToAccountId'], message: 'Pick two different accounts' });
    }
    return;
  }
  // A loan EMI is labelled by its loan, so it needs no category (one can still be picked).
  const loanPayment = v.type === 'EXPENSE' && !!v.loanId;
  if (!v.categoryId && !loanPayment) ctx.addIssue({ code: 'custom', path: ['categoryId'], message: 'Pick a category' });
  if (!v.bankAccountId || v.bankAccountId === UNTRACKED) {
    ctx.addIssue({ code: 'custom', path: ['bankAccountId'], message: 'Pick an account, or Cash in hand' });
  }
});

type TxForm = z.infer<typeof txSchema>;

/** Stable while categories load or fail: a fresh `[]` each render would re-run effects that depend on it. */
const NO_CATEGORIES: any[] = [];
const NO_ACCOUNTS: any[] = [];

export interface AddTransactionPrefill extends Partial<QuickAddDraft> {
  /** Copying a row: the same category, account and member. */
  categoryId?: string | null;
  bankAccountId?: string | null;
  paymentMode?: string | null;
  remark?: string | null;
}

export function AddTransactionModal({
  onClose,
  budgetActuals,
  targetUserId,
  defaultType = 'EXPENSE',
  prefill,
}: {
  onClose: () => void;
  budgetActuals: BudgetActualItem[];
  /** The member the page is showing; an admin can still pick someone else under For. */
  targetUserId?: string;
  defaultType?: 'EXPENSE' | 'INCOME';
  /** From quick add ("450 swiggy dinner") or a copied row: fills the form; the user still reviews and saves. */
  prefill?: AddTransactionPrefill;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user } = useAuth();
  const { isAdmin, members } = useMemberSelector();
  // Whose transaction this is. Members only ever add their own; an admin picks, starting
  // from the member being viewed, or themselves in the whole-family view.
  const [chosenFor, setChosenFor] = useState<string>();
  const forUserId = isAdmin ? (chosenFor ?? targetUserId ?? user?.id) : undefined;
  // Sent as ?targetUserId only when it is someone else, like every other admin write.
  const writeFor = isAdmin && forUserId && forUserId !== user?.id ? forUserId : undefined;

  const { data: categories = NO_CATEGORIES } = useCategories();
  const { data: allAccounts = NO_ACCOUNTS } = useAccounts(isAdmin ? forUserId : targetUserId);
  const { data: loans = [] } = useLoans(isAdmin ? forUserId : targetUserId);
  const accounts = allAccounts.filter((a: any) => a.isActive !== false);
  const bankAccounts = accounts.filter((a: any) => !a.isCashAccount);

  const { register, handleSubmit, watch, setValue, clearErrors, trigger, formState: { errors, isSubmitted } } = useForm<TxForm>({
    resolver: zodResolver(txSchema),
    defaultValues: {
      type: prefill?.type ?? defaultType,
      date: toDateInputValue(new Date()),
      // A string, like a typed value: z.coerce turns it into the number on submit.
      ...(prefill?.amount ? { amount: prefill.amount as unknown as number } : {}),
      description: prefill?.description ?? '',
      remark: prefill?.remark ?? '',
      categoryId: prefill?.categoryId ?? '',
      bankAccountId: prefill?.bankAccountId ?? '',
      paymentMode: prefill?.paymentMode ?? '',
      transferToAccountId: '',
      transferExternalAccount: '',
      loanId: '',
      tags: '',
      repeat: false,
    },
  });
  // Selects whose options arrive later are controlled, so a value set before then shows.
  const pick = (field: 'categoryId' | 'bankAccountId' | 'transferToAccountId' | 'loanId' | 'paymentMode', value: string) =>
    setValue(field, value, { shouldValidate: isSubmitted, shouldDirty: true });

  const selectedType = watch('type') as Kind;
  const description = watch('description') ?? '';
  const categoryId = watch('categoryId') ?? '';
  const bankAccountId = watch('bankAccountId') ?? '';
  const transferToAccountId = watch('transferToAccountId') ?? '';
  const transferExternalAccount = watch('transferExternalAccount') ?? '';
  const paymentMode = watch('paymentMode') ?? '';
  const loanId = watch('loanId') ?? '';
  const repeat = watch('repeat');
  const isTransfer = selectedType === 'TRANSFER';
  const fromUntracked = isTransfer && bankAccountId === UNTRACKED;
  const toUntracked = isTransfer && transferToAccountId === UNTRACKED;
  const isUntrackedTransfer = fromUntracked || toUntracked;
  const loanPayment = selectedType === 'EXPENSE' && !!loanId;

  const [attach, setAttach] = useState(false);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  // A copied row's account may be the cash account: in this form that is Cash in hand.
  useEffect(() => {
    if (bankAccountId && accounts.some((a: any) => a.id === bankAccountId && a.isCashAccount) && selectedType !== 'TRANSFER') {
      setValue('bankAccountId', CASH);
    }
  }, [accounts, bankAccountId, selectedType, setValue]);

  // Fields the user has set themselves are never overwritten by a suggestion, even if
  // they set one back to blank. Tracked by change events, not by "differs from default".
  const touched = useRef(new Set<FillableField>(prefill?.categoryId ? ['categoryId'] : []));
  // What the app last filled into each field, to label it and to take it back when the
  // description changes to a merchant with no such habit. Mirrored in a ref so effects
  // read the latest value without re-running on it.
  const [filled, setFilledState] = useState<Partial<Record<FillableField, string>>>({});
  const filledRef = useRef(filled);
  const setFilled = (next: Partial<Record<FillableField, string>>) => {
    const prev = filledRef.current;
    const fields = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<FillableField>;
    if ([...fields].every((f) => prev[f] === next[f])) return; // no change: no re-render
    filledRef.current = next;
    setFilledState(next);
  };
  // Whether the category the app filled came from merchant memory (not a rule). Kept with
  // the fill rather than read off `suggestion` at submit, which may be for another key.
  const filledCategoryFromMemory = useRef(false);
  const touch = (field: FillableField) => {
    touched.current.add(field);
    setFilled({ ...filledRef.current, [field]: undefined });
  };

  // Reset the category when the kind changes so a stale cross-type category is never
  // submitted. Skipped on mount, so a copied row keeps its category.
  const firstType = useRef(true);
  useEffect(() => {
    if (firstType.current) { firstType.current = false; return; }
    setValue('categoryId', '');
    // The user's category choice was for the other type: the new type may be suggested.
    touched.current.delete('categoryId');
    setFilled({ ...filledRef.current, categoryId: undefined });
    // Cash in hand is not an account a transfer can name.
    if (selectedType === 'TRANSFER' && watch('bankAccountId') === CASH) setValue('bankAccountId', '');
    // Scrub untracked transfer sentinel/label whenever switching away from TRANSFER.
    if (selectedType !== 'TRANSFER') {
      if (watch('bankAccountId') === UNTRACKED) setValue('bankAccountId', '');
      if (watch('transferToAccountId') === UNTRACKED) setValue('transferToAccountId', '');
      setValue('transferExternalAccount', '');
    }
    // The other kind asks for other fields: its messages go, and once the user has tried
    // to save, this kind's own are shown straight away.
    clearErrors();
    if (isSubmitted) void trigger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedType, setValue]);

  // Suggestions follow the payee (debounced), the kind and the member. React Query answers
  // for the current key only, so a late answer for an earlier description, the other type
  // or another member is never applied.
  const typed = useDebounced(description.trim(), 400);
  const suggestFor = isAdmin ? writeFor : targetUserId;
  const suggestible = !isTransfer && typed.length >= 2;
  const { data: suggestion, isFetching: suggesting } = useQuery({
    queryKey: ['transaction-suggest', typed, selectedType, suggestFor],
    queryFn: () => fetchTransactionSuggestion(typed, selectedType as 'INCOME' | 'EXPENSE', suggestFor),
    enabled: suggestible,
    staleTime: 60_000,
  });

  // Declared after the type-reset effect so, when both run, the suggestion lands last.
  useEffect(() => {
    if (!suggestible) {
      // No merchant to go on any more (description cleared, or a transfer): take back
      // what the app filled, so an earlier merchant's values are not saved by mistake.
      const out = { ...filledRef.current };
      for (const field of Object.keys(out) as FillableField[]) {
        if (out[field] === undefined || touched.current.has(field)) continue;
        setValue(field, '');
        out[field] = undefined;
      }
      setFilled(out);
      return;
    }
    if (!suggestion) return;
    const categoryOk = categories.some((c: any) => c.id === suggestion.categoryId && c.type === selectedType);
    const next: Record<FillableField, string> = {
      // A loan payment is labelled by its loan and needs no category: none is filled, and
      // one filled before the loan was picked is taken back (the server skips rules too).
      categoryId: categoryOk && !loanPayment ? suggestion.categoryId! : '',
      paymentMode: suggestion.paymentMode ?? '',
      tags: suggestion.tags.join(', '),
    };
    const out = { ...filledRef.current };
    for (const field of Object.keys(next) as FillableField[]) {
      if (touched.current.has(field)) continue;
      // Only take back a value the app put there itself.
      if (!next[field] && out[field] === undefined) continue;
      setValue(field, next[field], { shouldValidate: isSubmitted });
      out[field] = next[field] || undefined;
      if (field === 'categoryId') filledCategoryFromMemory.current = suggestion.categorySource === 'memory';
    }
    setFilled(out);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestion, suggestible, selectedType, categories, loanPayment, setValue]);

  // Whether the suggestion for the description as typed has arrived and been filled in.
  // Set after the fill effect above, in the same commit, so true means the values are in.
  const suggestionSettled = useRef(true);
  useEffect(() => {
    const now = description.trim();
    suggestionSettled.current = isTransfer || now.length < 2 || (typed === now && !suggesting);
  });

  // The account this member last paid from (or Cash in hand) starts Paid from, once per
  // member, unless the form came with one. Kept in this browser only.
  const owner = forUserId ?? targetUserId ?? user?.id;
  const defaultedFor = useRef<string | undefined>(prefill?.bankAccountId ? owner : undefined);
  useEffect(() => {
    if (!owner || defaultedFor.current === owner || accounts.length === 0) return;
    defaultedFor.current = owner;
    if (watch('bankAccountId')) return;
    const last = readLastAccount(owner);
    if (last === CASH ? selectedType !== 'TRANSFER' : bankAccounts.some((a: any) => a.id === last)) {
      setValue('bankAccountId', last!);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, accounts]);

  const filledNote = (field: FillableField) => (filled[field]
    ? field === 'categoryId' && suggestion?.categorySource === 'rule' ? 'Set by your category rule' : 'Filled from your history'
    : undefined);

  const transactionCategories = categories.filter((c: any) => c.type === selectedType);

  // A new member has other accounts and habits: start their money fields afresh.
  const changeFor = (id: string) => {
    setChosenFor(id);
    setValue('bankAccountId', '');
    setValue('transferToAccountId', '');
    setValue('transferExternalAccount', '');
    setValue('loanId', '');
  };

  const createMutation = useMutation({
    mutationFn: async (data: TxForm) => {
      const cash = data.bankAccountId === CASH;
      const isFromUntracked = data.type === 'TRANSFER' && data.bankAccountId === UNTRACKED;
      const isToUntracked = data.type === 'TRANSFER' && data.transferToAccountId === UNTRACKED;
      const untrackedTransfer = isFromUntracked || isToUntracked;
      const externalName = untrackedTransfer ? data.transferExternalAccount?.trim() || undefined : undefined;
      const categoryName = categories.find((c: any) => c.id === data.categoryId)?.name as string | undefined;
      const toAccount = !isToUntracked ? accounts.find((a: any) => a.id === data.transferToAccountId) : undefined;
      const payee = data.description?.trim()
        || (data.type === 'TRANSFER'
          ? isFromUntracked
            ? `Transfer from ${externalName ?? 'external account'}`
            : isToUntracked
              ? `Transfer to ${externalName ?? 'external account'}`
              : `Transfer to ${toAccount?.bankName ?? 'account'}`
          : categoryName ?? 'Transaction');
      const paymentModeSent = cash ? 'CASH' : data.paymentMode || undefined;
      const tags = parseTagInput(data.tags);
      const res = await api.post<{
        data: { id?: string; userId?: string; categoryId?: string | null; statementBalancesKept?: StatementBalanceKept[] };
      }>('/transactions', {
        description: payee,
        remark: data.remark?.trim() || undefined,
        amount: data.amount,
        type: data.type,
        date: data.date,
        tags,
        // What the app filled from history and the user left alone. Stored as learned, so
        // it does not count as the user's own choice when the app learns habits later.
        learnedTags: parseTagInput(filledRef.current.tags),
        categoryLearned: !!filledRef.current.categoryId && filledCategoryFromMemory.current,
        // Empty selects are omitted, not sent as '': the API's cuid/enum fields take
        // undefined, never an empty string.
        loanId: data.type === 'EXPENSE' && data.loanId ? data.loanId : undefined,
        categoryId: data.type === 'TRANSFER' ? undefined : data.categoryId || undefined,
        bankAccountId: cash || isFromUntracked ? undefined : data.bankAccountId || undefined,
        transferToAccountId: data.type === 'TRANSFER' && !isToUntracked ? data.transferToAccountId || undefined : undefined,
        untrackedAccount: untrackedTransfer ? true : undefined,
        transferExternalAccount: externalName,
        paymentMode: paymentModeSent,
      }, { params: writeFor ? { targetUserId: writeFor } : {} });
      const created = res.data?.data ?? {};

      // Follow-ups. The transaction is saved whatever happens here; a failure is reported.
      let ruleFailed = false;
      let receiptFailed = false;
      if (data.repeat && data.type !== 'TRANSFER') {
        try {
          await createRecurringRule({
            description: payee,
            amount: Number(data.amount),
            type: data.type,
            categoryId: data.categoryId || undefined,
            bankAccountId: cash ? undefined : data.bankAccountId || undefined,
            paymentMode: paymentModeSent,
            tags,
            frequency: 'MONTHLY',
            // The first one after both this entry and today: the rule must neither repeat
            // this entry nor back-fill the months before it.
            nextRunDate: firstRepeat(data.date),
          }, writeFor);
        } catch {
          ruleFailed = true;
        }
      }
      if (receipt && created.id) {
        try {
          const form = new FormData();
          form.append('file', receipt);
          form.append('entityType', 'Transaction');
          form.append('entityId', created.id);
          // Multipart, not the client's JSON default; the browser adds the boundary.
          await api.post('/documents', form, { headers: { 'Content-Type': 'multipart/form-data' } });
        } catch {
          receiptFailed = true;
        }
      }
      return { created, ruleFailed, receiptFailed };
    },
    onSuccess: ({ created, ruleFailed, receiptFailed }, submittedData) => {
      if (owner && submittedData.bankAccountId && submittedData.bankAccountId !== UNTRACKED) {
        writeLastAccount(owner, submittedData.bankAccountId);
      }
      // Shared with every other transaction-mutating call site — see queryInvalidation.ts.
      invalidateTransactionMutationCaches(qc);
      if (submittedData.repeat) qc.invalidateQueries({ queryKey: ['recurring'] });
      if (receipt) qc.invalidateQueries({ queryKey: ['documents'] });
      const failed = [ruleFailed && 'create the repeat rule', receiptFailed && 'attach the receipt'].filter(Boolean);
      toast(failed.length
        ? { title: 'Transaction added', description: `But it couldn’t ${failed.join(' or ')}. Try that again from the transaction.`, variant: 'warning' }
        : { title: 'Transaction added', variant: 'success' });
      // Dated on or before the day a statement balance was entered for: the statement
      // already includes it, so the opening balance moved instead of the balance.
      const kept = keptBalanceToast(created.statementBalancesKept);
      if (kept) toast(kept);
      // Check whether this EXPENSE pushes any of its owner's budgets for the category over
      // 80% or 100%. A whole-family list holds every member's budgets, and one category
      // can have several (monthly and quarterly): each of the owner's is checked.
      const ownerId = created.userId ?? forUserId ?? targetUserId;
      const category = submittedData.categoryId;
      if (submittedData.type === 'EXPENSE' && category && ownerId) {
        const budgets = budgetActuals.filter((b) => b.categoryId === category && b.userId === ownerId
          // `actual` covers the budget's current period only, so a backdated (or future)
          // expense outside it neither adds to that figure nor tips it over.
          && (!b.periodStart || !b.periodEnd || (
            submittedData.date >= getISTDateKey(b.periodStart)
            && submittedData.date < getISTDateKey(b.periodEnd))));
        for (const budget of budgets) {
          const projectedActual = budget.actual + Number(submittedData.amount);
          const projectedPct = (projectedActual / Number(budget.amount)) * 100;
          if (projectedPct >= 100) {
            toast({
              title: `Budget exceeded: ${budget.category.name}`,
              description: `${formatINR(projectedActual)} spent of ${formatINR(Number(budget.amount))} budget`,
              variant: 'error',
            });
          } else if (projectedPct >= 80) {
            toast({
              title: `Budget warning: ${budget.category.name}`,
              description: `${projectedPct.toFixed(0)}% used — ${formatINR(Number(budget.amount) - projectedActual)} remaining`,
              variant: 'warning',
            });
          }
        }
      }
      onClose();
    },
  });

  const save = handleSubmit((data) => {
    if (attach && !receipt) { setReceiptError('Choose the receipt to attach, or untick Attach a receipt'); return; }
    createMutation.mutate(data);
  });
  // "450 swiggy" then Enter: the category rule's answer may still be on its way. Wait for
  // it (a second at most) so it fills Category before the form is checked.
  const waiting = useRef(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // A second Enter while waiting would save it twice.
    if (waiting.current || createMutation.isPending) return;
    waiting.current = true;
    try {
      const until = Date.now() + 1000;
      while (!suggestionSettled.current && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 50));
      }
      await save();
    } finally {
      waiting.current = false;
    }
  };

  const accountLabel = (a: any) => formatAccountShort(a) || a.bankName;
  const paidLabel = selectedType === 'INCOME' ? 'Received in' : 'Paid from';
  const categoryOptional = loanPayment;
  const categoryNote = filledNote('categoryId') ?? (categoryOptional ? 'Optional for a loan payment' : undefined);

  // The live preview's inputs: the account as chosen (Cash in hand is the member's cash
  // account, when they have one yet) and the owner's budgets.
  const findAccount = (id: string) => (id === CASH
    ? allAccounts.find((a: any) => a.isCashAccount)
    : accounts.find((a: any) => a.id === id));
  const previewAmount = Number(watch('amount'));
  const previewDate = watch('date') || toDateInputValue(new Date());
  const ownerBudgets = budgetActuals.filter((b) => b.userId === owner);

  return (
    <Dialog
      title="Add transaction"
      subtitle="Or press ⌘K and type “450 swiggy dinner”"
      size="wide"
      onClose={onClose}
      onSubmit={submit}
      footerStart={(
        <Link to="/transactions?tab=import" onClick={onClose} className="font-semibold text-primary-text hover:underline">
          Import a statement instead
        </Link>
      )}
      preview={(
        <AddTransactionPreview
          kind={selectedType}
          amount={previewAmount}
          date={previewDate}
          categoryId={categoryId}
          categoryName={categories.find((c: any) => c.id === categoryId)?.name}
          account={bankAccountId && bankAccountId !== UNTRACKED ? findAccount(bankAccountId) : undefined}
          toAccount={transferToAccountId && transferToAccountId !== UNTRACKED ? findAccount(transferToAccountId) : undefined}
          fromUntracked={fromUntracked}
          toUntracked={toUntracked}
          externalAccountName={transferExternalAccount}
          budgets={ownerBudgets}
        />
      )}
      footer={(
        <>
          <Button type="button" variant="outline" className="h-11" onClick={onClose}>Cancel</Button>
          <Button type="submit" className="h-11 px-[18px]" disabled={createMutation.isPending}>{CTA[selectedType]}</Button>
        </>
      )}
    >
      <Segmented<Kind>
        label="Kind"
        value={selectedType}
        onChange={(v) => setValue('type', v)}
        options={KINDS}
      />

      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field id="tx-amount" label="Amount" required error={errors.amount?.message}>
          <AmountInput id="tx-amount" {...register('amount')} placeholder="0" invalid={!!errors.amount} data-autofocus />
        </Field>
        <Field id="tx-date" label="Date" required error={errors.date?.message}>
          <input id="tx-date" type="date" {...register('date')} className={FIELD} />
        </Field>
      </div>

      {!isTransfer && (
        <div className="grid gap-3.5 sm:grid-cols-3">
          <Field id="tx-payee" label="Payee">
            <input id="tx-payee" {...register('description')} placeholder="e.g. Swiggy order" autoComplete="off" className={FIELD} />
          </Field>
          <Field id="tx-category" label="Category" required={!categoryOptional} error={errors.categoryId?.message} hint={categoryNote}>
            <select
              id="tx-category"
              name="categoryId"
              value={categoryId}
              onChange={(e) => { touch('categoryId'); pick('categoryId', e.target.value); }}
              aria-invalid={!!errors.categoryId || undefined}
              className={FIELD}
            >
              <option value="">Choose…</option>
              {toCategoryTreeOptions(transactionCategories).map(({ category: c, depth }) => (
                <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
              ))}
            </select>
          </Field>
          <Field id="tx-account" label={paidLabel} required error={errors.bankAccountId?.message}>
            <select
              id="tx-account"
              name="bankAccountId"
              value={bankAccountId}
              onChange={(e) => pick('bankAccountId', e.target.value)}
              aria-invalid={!!errors.bankAccountId || undefined}
              className={FIELD}
            >
              <option value="">Choose…</option>
              <option value={CASH}>Cash in hand</option>
              {bankAccounts.map((a: any) => <option key={a.id} value={a.id}>{accountLabel(a)}</option>)}
            </select>
          </Field>
          {isAdmin && (
            <Field id="tx-for" label="For">
              <select id="tx-for" value={forUserId ?? ''} onChange={(e) => changeFor(e.target.value)} className={FIELD}>
                {members.map((m) => <option key={m.id} value={m.id}>{m.id === user?.id ? `${m.name} (you)` : m.name}</option>)}
              </select>
            </Field>
          )}
        </div>
      )}

      {isTransfer && (
        <div className="flex flex-col gap-1.5">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field id="tx-from" label="From" required error={errors.bankAccountId?.message}>
              <select
                id="tx-from"
                name="bankAccountId"
                value={bankAccountId}
                onChange={(e) => {
                  pick('bankAccountId', e.target.value);
                  if (e.target.value === transferToAccountId) setValue('transferToAccountId', '');
                }}
                className={FIELD}
              >
                <option value="">Choose…</option>
                <option value={UNTRACKED}>Untracked / external account</option>
                {accounts.map((a: any) => <option key={a.id} value={a.id}>{a.isCashAccount ? 'Cash in hand' : accountLabel(a)}</option>)}
              </select>
            </Field>
            <Field id="tx-to" label="To" required error={errors.transferToAccountId?.message}>
              <select
                id="tx-to"
                name="transferToAccountId"
                value={transferToAccountId}
                onChange={(e) => pick('transferToAccountId', e.target.value)}
                className={FIELD}
              >
                <option value="">Choose…</option>
                {bankAccountId !== UNTRACKED && (
                  <option value={UNTRACKED}>Untracked / external account</option>
                )}
                {accounts.filter((a: any) => a.id !== bankAccountId).map((a: any) => (
                  <option key={a.id} value={a.id}>{a.isCashAccount ? 'Cash in hand' : accountLabel(a)}</option>
                ))}
              </select>
            </Field>
          </div>
          {isUntrackedTransfer && (
            <Field id="tx-external-account" label="External account name" optional error={errors.transferExternalAccount?.message}>
              <input
                id="tx-external-account"
                {...register('transferExternalAccount')}
                maxLength={120}
                placeholder="e.g. Zerodha, Foreign bank, Spouse's account"
                autoComplete="off"
                className={FIELD}
              />
            </Field>
          )}
          <p className="text-xs text-muted-foreground">
            {isUntrackedTransfer
              ? 'One-sided transfer: updates only your tracked account and stays out of spending and income.'
              : 'Transfers between your own accounts don’t count as spending or income.'}
          </p>
          {isAdmin && (
            <Field id="tx-for" label="For" className="sm:w-1/2 sm:pr-2">
              <select id="tx-for" value={forUserId ?? ''} onChange={(e) => changeFor(e.target.value)} className={FIELD}>
                {members.map((m) => <option key={m.id} value={m.id}>{m.id === user?.id ? `${m.name} (you)` : m.name}</option>)}
              </select>
            </Field>
          )}
        </div>
      )}

      <Field id="tx-note" label="Note" optional>
        <input id="tx-note" {...register('remark')} placeholder="Dinner with Ananya" autoComplete="off" className={FIELD} />
      </Field>

      <section aria-labelledby="tx-more" className="flex flex-col gap-3 border-t border-border pt-[18px]">
        <h3 id="tx-more" className="text-sm font-bold">More options</h3>
        {!isTransfer && (
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" {...register('repeat')} className="mt-0.5 h-4 w-4 accent-primary" />
            <span>
              Repeat this
              <span className="block text-xs text-muted-foreground">
                {repeat ? `Every month from ${nextLabel(watch('date'))}` : 'Creates a recurring rule'}
              </span>
            </span>
          </label>
        )}
        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={attach}
            onChange={(e) => { setAttach(e.target.checked); setReceiptError(null); if (!e.target.checked) setReceipt(null); }}
            className="mt-0.5 h-4 w-4 accent-primary"
          />
          <span>Attach a receipt</span>
        </label>
        {attach && (
          <div className="flex flex-col gap-1 pl-6">
            <input
              type="file"
              aria-label="Receipt file"
              accept="image/*,application/pdf"
              onChange={(e) => { setReceipt(e.target.files?.[0] ?? null); setReceiptError(null); }}
              className="text-sm"
            />
            {receiptError && <p role="alert" className="text-xs text-destructive">{receiptError}</p>}
          </div>
        )}

        <details className="group">
          <summary className="cursor-pointer text-sm font-semibold text-subtle">More details</summary>
          <div className="mt-3 grid gap-3.5 sm:grid-cols-2">
            <Field id="tx-mode" label="Payment mode" optional hint={filledNote('paymentMode')}>
              <select
                id="tx-mode"
                name="paymentMode"
                aria-label="Payment Mode"
                value={bankAccountId === CASH ? 'CASH' : paymentMode}
                disabled={bankAccountId === CASH}
                onChange={(e) => { touch('paymentMode'); pick('paymentMode', e.target.value); }}
                className={FIELD}
              >
                <option value="">— Select —</option>
                {PAYMENT_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </Field>
            <Field id="tx-tags" label="Tags" optional hint={filledNote('tags') ?? 'Comma-separated'}>
              <input
                id="tx-tags"
                {...register('tags', { onChange: () => touch('tags') })}
                aria-label="Tags"
                placeholder="food, work, travel"
                className={FIELD}
              />
            </Field>
            {selectedType === 'EXPENSE' && loans.length > 0 && (
              <Field id="tx-loan" label="Link to loan" optional className="sm:col-span-2">
                <select id="tx-loan" name="loanId" value={loanId} onChange={(e) => pick('loanId', e.target.value)} className={FIELD}>
                  <option value="">— None —</option>
                  {loans.map((l: any) => (
                    <option key={l.id} value={l.id}>
                      {l.lenderName} ({l.loanType}){l.closedAt ? ' · closed' : ''}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
        </details>
      </section>

      {createMutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {(createMutation.error as any)?.response?.data?.message ?? 'The transaction could not be saved'}
        </p>
      )}
    </Dialog>
  );
}

const LAST_ACCOUNT_KEY = 'add-transaction:last-account:';

function readLastAccount(owner: string): string | null {
  try { return localStorage.getItem(LAST_ACCOUNT_KEY + owner); } catch { return null; }
}

function writeLastAccount(owner: string, accountId: string) {
  try { localStorage.setItem(LAST_ACCOUNT_KEY + owner, accountId); } catch { /* private mode: not remembered */ }
}

/** The repeat's first date: the month after this entry, or after today if that is later. */
function firstRepeat(date: string): string {
  const today = getISTDateKey(new Date());
  return nextMonthlyAfter(date, date > today ? date : today);
}

/** "05/01/2027", the repeat's first date, for the hint under Repeat this. */
function nextLabel(date: string): string {
  if (!date) return 'next month';
  return firstRepeat(date).split('-').reverse().join('/');
}
