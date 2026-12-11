import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import api from '@/lib/api';
import { toDateInputValue } from '@/lib/dateFormat';
import { getISTDateKey } from '@/lib/financialYear';
import { toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { useToast } from '@/contexts/ToastContext';
import { type BudgetActualItem } from '@/hooks/useBudgetsVsActuals';
import { useCategories, useAccounts, useLoans } from '@/hooks/useTransactionFormOptions';
import { formatINR } from '@/lib/indianFormat';
import { PAYMENT_MODES } from '@/lib/paymentModes';
import { formatAccountOption } from '@/lib/accountFormat';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import type { QuickAddDraft } from '@/lib/quickAdd';
import { useDebounced } from '@/hooks/useDebounced';
import { fetchTransactionSuggestion } from '@/api/transactions';
import { parseTagInput } from '@/lib/tags';
import { keptBalanceToast, type StatementBalanceKept } from '@/api/imports';

/** Fields the app may fill from the merchant's history, while the user has not set them. */
type FillableField = 'categoryId' | 'paymentMode' | 'tags';

const txSchema = z.object({
  description: z.string().min(1, 'Required'),
  remark: z.string().optional(),
  amount: z.coerce.number().positive(),
  type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
  date: z.string(),
  paymentMode: z.string().optional(),
  categoryId: z.string().optional(),
  bankAccountId: z.string().optional(),
  transferToAccountId: z.string().optional(),
  loanId: z.string().optional(),
  tags: z.string().optional(),
});

type TxForm = z.infer<typeof txSchema>;

/** Stable while categories load or fail: a fresh `[]` each render would re-run effects that depend on it. */
const NO_CATEGORIES: any[] = [];

export function AddTransactionModal({
  onClose,
  budgetActuals,
  targetUserId,
  showAccountOwner = false,
  fallbackAccountOwnerName,
  defaultType = 'EXPENSE',
  prefill,
}: {
  onClose: () => void;
  budgetActuals: BudgetActualItem[];
  targetUserId?: string;
  showAccountOwner?: boolean;
  fallbackAccountOwnerName?: string;
  defaultType?: 'EXPENSE' | 'INCOME';
  /** From quick add ("450 swiggy dinner"): fills the form; the user still reviews and saves. */
  prefill?: Partial<QuickAddDraft>;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data: categories = NO_CATEGORIES } = useCategories();
  const { data: accounts = [] } = useAccounts(targetUserId);
  const { data: loans = [] } = useLoans(targetUserId);

  const { register, handleSubmit, reset, watch, setValue, formState: { errors } } = useForm<TxForm>({
    resolver: zodResolver(txSchema),
    defaultValues: {
      type: prefill?.type ?? defaultType,
      date: toDateInputValue(new Date()),
      // A string, like a typed value: z.coerce turns it into the number on submit.
      ...(prefill?.amount ? { amount: prefill.amount as unknown as number } : {}),
      ...(prefill?.description ? { description: prefill.description } : {}),
    },
  });

  const amount = watch('amount');
  const selectedType = watch('type');
  const description = watch('description') ?? '';

  // Fields the user has set themselves are never overwritten by a suggestion, even if
  // they set one back to blank. Tracked by change events, not by "differs from default".
  const touched = useRef(new Set<FillableField>());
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
  const touch = (field: FillableField) => () => {
    touched.current.add(field);
    setFilled({ ...filledRef.current, [field]: undefined });
  };

  // Reset categoryId when transaction type changes so a stale cross-type category is never submitted
  useEffect(() => {
    setValue('categoryId', '');
    // The user's category choice was for the other type: the new type may be suggested.
    touched.current.delete('categoryId');
    setFilled({ ...filledRef.current, categoryId: undefined });
  }, [selectedType, setValue]);

  // Suggestions follow the description (debounced) and type. React Query answers for the
  // current key only, so a late answer for an earlier description or the other type is
  // never applied.
  const typed = useDebounced(description.trim(), 400);
  const suggestible = (selectedType === 'INCOME' || selectedType === 'EXPENSE') && typed.length >= 2;
  const { data: suggestion } = useQuery({
    queryKey: ['transaction-suggest', typed, selectedType, targetUserId],
    queryFn: () => fetchTransactionSuggestion(typed, selectedType as 'INCOME' | 'EXPENSE', targetUserId),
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
      categoryId: categoryOk ? suggestion.categoryId! : '',
      paymentMode: suggestion.paymentMode ?? '',
      tags: suggestion.tags.join(', '),
    };
    const out = { ...filledRef.current };
    for (const field of Object.keys(next) as FillableField[]) {
      if (touched.current.has(field)) continue;
      // Only take back a value the app put there itself.
      if (!next[field] && out[field] === undefined) continue;
      setValue(field, next[field]);
      out[field] = next[field] || undefined;
      if (field === 'categoryId') filledCategoryFromMemory.current = suggestion.categorySource === 'memory';
    }
    setFilled(out);
  }, [suggestion, suggestible, selectedType, categories, setValue]);

  const filledNote = (field: FillableField) => (filled[field] ? (
    <p className="text-xs text-primary-text">
      {field === 'categoryId' && suggestion?.categorySource === 'rule' ? 'Set by your category rule' : 'Filled from your history'}
    </p>
  ) : null);

  const transactionCategories = categories.filter((c: any) => {
    if (selectedType === 'INCOME') return c.type === 'INCOME';
    if (selectedType === 'EXPENSE') return c.type === 'EXPENSE';
    return false; // TRANSFER — no categories
  });
  const formatModalAccountOption = (account: any) => formatAccountOption(account, {
    showOwner: showAccountOwner,
    fallbackOwnerName: fallbackAccountOwnerName,
  });

  const createMutation = useMutation({
    mutationFn: (data: TxForm) => api.post<{
      data: { userId?: string; categoryId?: string | null; category?: { name: string } | null; statementBalancesKept?: StatementBalanceKept[] };
    }>('/transactions', {
      ...data,
      remark: data.remark?.trim() || undefined,
      tags: parseTagInput(data.tags),
      // What the app filled from history and the user left alone. Stored as learned, so
      // it does not count as the user's own choice when the app learns habits later.
      learnedTags: parseTagInput(filledRef.current.tags),
      categoryLearned: !!filledRef.current.categoryId && filledCategoryFromMemory.current,
      loanId: data.loanId || undefined,
      // These 4 fields are `<select>`s whose empty-choice value is `''`, but the
      // backend's Zod schema types them `z.string().cuid()/.enum().optional()` — which
      // accepts `undefined`, not `''`. A quick-add filling only description+amount
      // (the exact minimal-friction path this feature exists for) would submit `''`
      // for all four and get rejected 422. (EditTransactionModal sends `null` for an empty
      // category instead — there it means "clear it"; on create, omitting it is what lets
      // the owner's auto-categorization rules apply.)
      categoryId: data.categoryId || undefined,
      bankAccountId: data.bankAccountId || undefined,
      transferToAccountId: data.transferToAccountId || undefined,
      paymentMode: data.paymentMode || undefined,
    }, {
      params: targetUserId ? { targetUserId } : {},
    }),
    onSuccess: (res, submittedData) => {
      // Shared with every other transaction-mutating call site (Transactions.tsx,
      // RecurringRules.tsx) — see queryInvalidation.ts for why this can't be a
      // ['budgets']-only invalidation (Budgets.tsx's own page reads ['budgets-actuals'],
      // a disjoint key from useBudgetsVsActuals.ts's Dashboard-widget key).
      invalidateTransactionMutationCaches(qc);
      // Left blank, the category may have been assigned server-side by the user's
      // auto-categorization rules — the response is the source of truth for both the
      // toast and the budget check below.
      const created = res.data?.data;
      const categoryId = submittedData.categoryId || created?.categoryId || undefined;
      const autoCategoryName = !submittedData.categoryId && created?.categoryId ? created.category?.name : undefined;
      toast({
        title: 'Transaction added',
        description: autoCategoryName ? `Auto-categorized as ${autoCategoryName}` : undefined,
        variant: 'success',
      });
      // Dated on or before the day a statement balance was entered for: the statement
      // already includes it, so the opening balance moved instead of the balance.
      const kept = keptBalanceToast(created?.statementBalancesKept);
      if (kept) toast(kept);
      // Check whether this EXPENSE pushes any of its owner's budgets for the category over
      // 80% or 100%. A whole-family list holds every member's budgets, and one category
      // can have several (monthly and quarterly): each of the owner's is checked.
      const ownerId = created?.userId ?? targetUserId;
      if (submittedData.type === 'EXPENSE' && categoryId && ownerId) {
        const budgets = budgetActuals.filter((b) => b.categoryId === categoryId && b.userId === ownerId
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
      reset();
    },
  });

  return (
    <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-semibold">Add Transaction</h2>
          <Button variant="ghost" size="icon" onClick={onClose}><X className="h-4 w-4" /></Button>
        </div>
        <form onSubmit={handleSubmit((data) => createMutation.mutate(data))} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2 space-y-1">
              <Label required>Description</Label>
              <Input {...register('description')} placeholder="e.g. Swiggy order" />
              {errors.description && <p className="text-xs text-destructive">{errors.description.message}</p>}
            </div>
            <div className="col-span-2 space-y-1">
              <Label>Remark (optional)</Label>
              <Input {...register('remark')} placeholder="Bank transaction remark or note" />
            </div>
            <div className="space-y-1">
              <Label required>Amount (₹)</Label>
              <Input {...register('amount')} type="number" step="0.01" />
              {amount && <p className="text-xs text-muted-foreground">{formatINR(Number(amount))}</p>}
            </div>
            <div className="space-y-1">
              <Label required>Type</Label>
              <select {...register('type')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                <option value="EXPENSE">Expense</option>
                <option value="INCOME">Income</option>
                <option value="TRANSFER">Transfer</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label required>Date</Label>
              <Input {...register('date')} type="date" />
            </div>
            <div className="space-y-1">
              <Label>Payment Mode (optional)</Label>
              <select
                {...register('paymentMode', { onChange: touch('paymentMode') })}
                aria-label="Payment Mode"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="">— Select —</option>
                {PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              {filledNote('paymentMode')}
            </div>
            <div className="space-y-1">
              <Label htmlFor="tx-add-categoryId">Category (optional)</Label>
              <select id="tx-add-categoryId" {...register('categoryId', { onChange: touch('categoryId') })} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                <option value="">— Uncategorized —</option>
                {toCategoryTreeOptions(transactionCategories).map(({ category: c, depth }) => (
                  <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
                ))}
              </select>
              {filledNote('categoryId') ?? (selectedType !== 'TRANSFER' && (
                <p className="text-xs text-muted-foreground">Leave blank to auto-assign using matching rules.</p>
              ))}
            </div>
            <div className="col-span-2 space-y-1">
              <Label>{selectedType === 'TRANSFER' ? 'From Account (optional)' : 'Bank Account (optional)'}</Label>
              <select {...register('bankAccountId')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                <option value="">— None —</option>
                {accounts.map((a: any) => <option key={a.id} value={a.id}>{formatModalAccountOption(a)}</option>)}
              </select>
            </div>
            {selectedType === 'TRANSFER' && (
              <div className="col-span-2 space-y-1">
                <Label required>To Account</Label>
                <select {...register('transferToAccountId')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="">— Select destination —</option>
                  {accounts.map((a: any) => <option key={a.id} value={a.id}>{formatModalAccountOption(a)}</option>)}
                </select>
              </div>
            )}
            {selectedType === 'EXPENSE' && loans.length > 0 && (
              <div className="col-span-2 space-y-1">
                <Label>Link to Loan (optional)</Label>
                <select {...register('loanId')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="">— None —</option>
                  {loans.map((l: any) => (
                    <option key={l.id} value={l.id}>
                      {l.lenderName} ({l.loanType}) — {formatINR(Number(l.outstandingBalance))} outstanding
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="col-span-2 space-y-1">
              <Label>Tags (comma-separated, optional)</Label>
              <Input {...register('tags', { onChange: touch('tags') })} aria-label="Tags" placeholder="food, work, travel" />
              {filledNote('tags')}
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={createMutation.isPending}>Add Transaction</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
