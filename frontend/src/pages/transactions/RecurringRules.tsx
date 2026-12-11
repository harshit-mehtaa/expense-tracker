import { useState, useEffect, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { RefreshCw, Search, Trash2, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatTile } from '@/components/shared/StatTile';
import { MerchantTile } from '@/components/transactions/MerchantTile';
import { TxAmount } from '@/components/transactions/TxAmount';
import { useToast } from '@/contexts/ToastContext';
import {
  fetchRecurringRules,
  createRecurringRule,
  updateRecurringRule,
  deleteRecurringRule,
  triggerGenerate,
  type RecurringRule,
  type CreateRecurringRuleInput,
  type RecurringFrequency,
} from '@/api/recurring';
import api from '@/lib/api';
import { toDateInputValue } from '@/lib/dateFormat';
import { cn } from '@/lib/utils';
import { formatINRWhole } from '@/lib/indianFormat';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { paymentModeLabel } from '@/lib/paymentModes';
import { useAuth } from '@/contexts/AuthContext';

const FREQUENCY_LABELS: Record<RecurringFrequency, string> = {
  DAILY: 'Daily',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
  QUARTERLY: 'Quarterly',
  YEARLY: 'Yearly',
};

const ruleSchema = z.object({
  description: z.string().min(1, 'Required').max(500),
  amount: z.coerce.number().positive('Must be positive'),
  type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
  frequency: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']),
  categoryId: z.string().optional(),
  bankAccountId: z.string().optional(),
  nextRunDate: z.string().min(1, 'Required'),
});

type RuleForm = z.infer<typeof ruleSchema>;

type Direction = 'all' | 'in' | 'out';
type StatusFilter = 'all' | 'active' | 'paused';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The calendar date a rule next runs on. The form already treats the ISO date part as
 *  the date (startEdit below); parsing the whole string as a Date would shift it by the
 *  zone offset. */
function runDate(rule: RecurringRule): { iso: string; y: number; m: number; d: number } {
  const iso = rule.nextRunDate.slice(0, 10);
  const [y, m, d] = iso.split('-').map(Number);
  return { iso, y, m: m - 1, d };
}

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** "Monthly · 5th", "Yearly · 18 Dec", "Weekly · Fri": the schedule, anchored on the next run. */
function scheduleLabel(rule: RecurringRule): string {
  const { y, m, d } = runDate(rule);
  const base = FREQUENCY_LABELS[rule.frequency];
  switch (rule.frequency) {
    case 'DAILY':
      return base;
    case 'WEEKLY':
      return `${base} · ${WEEKDAYS[new Date(y, m, d).getDay()]}`;
    case 'YEARLY':
      return `${base} · ${d} ${MONTHS[m]}`;
    default:
      return `${base} · ${ordinal(d)}`;
  }
}

/** Runs per month for the schedules that land every month. Quarterly and yearly rules
 *  don't, so the "each month" totals leave them out and the note says how many. */
const PER_MONTH: Partial<Record<RecurringFrequency, number>> = { DAILY: 365 / 12, WEEKLY: 52 / 12, MONTHLY: 1 };

function monthlyTotal(rules: RecurringRule[]) {
  let total = 0;
  let counted = 0;
  const others: Partial<Record<RecurringFrequency, number>> = {};
  for (const r of rules) {
    const factor = PER_MONTH[r.frequency];
    if (factor === undefined) {
      others[r.frequency] = (others[r.frequency] ?? 0) + 1;
    } else {
      total += Number(r.amount) * factor;
      counted += 1;
    }
  }
  return { total: Math.round(total), counted, others };
}

/** "1 rule", or "8 monthly rules + 1 yearly" when some rules sit outside the total. */
function monthlyNote({ counted, others }: ReturnType<typeof monthlyTotal>): string {
  const extra = (Object.entries(others) as [RecurringFrequency, number][])
    .map(([f, n]) => `${n} ${FREQUENCY_LABELS[f].toLowerCase()}`);
  if (counted === 0 && extra.length === 0) return 'No rules';
  const head = `${counted} ${extra.length ? 'monthly ' : ''}rule${counted === 1 ? '' : 's'}`;
  return [head, ...extra].join(' + ');
}

function accountLabel(rule: RecurringRule): string {
  if (!rule.bankAccount) return '—';
  const { bankName, accountNumberLast4 } = rule.bankAccount;
  return accountNumberLast4 ? `${bankName} ··${accountNumberLast4}` : bankName;
}

function subline(rule: RecurringRule): string {
  const parts = [rule.category?.name ?? (rule.type === 'TRANSFER' ? 'Transfer' : 'No category')];
  if (rule.paymentMode) parts.push(rule.paymentMode === 'AUTO_DEBIT' ? 'auto-debit' : paymentModeLabel(rule.paymentMode));
  return parts.join(' · ');
}

/** An on/off switch with its state as a word beside it. */
function StatusSwitch({ rule, disabled, onToggle }: { rule: RecurringRule; disabled: boolean; onToggle: () => void }) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={rule.isActive}
        aria-label={`${rule.description} runs on schedule`}
        disabled={disabled}
        onClick={onToggle}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
          rule.isActive ? 'bg-primary' : 'bg-border-strong',
        )}
      >
        <span
          aria-hidden="true"
          className={cn('inline-block h-5 w-5 rounded-full bg-white shadow transition-transform', rule.isActive ? 'translate-x-[22px]' : 'translate-x-0.5')}
        />
      </button>
      <span className={cn('text-sm', rule.isActive ? 'text-muted-foreground' : 'text-caution-ink')}>
        {rule.isActive ? 'Active' : 'Paused'}
      </span>
    </div>
  );
}

/** "Direction  In and out ▾": the field's name inside the control, as in the reskin. */
const LABELLED_SELECT = 'flex h-11 items-center gap-1.5 rounded-xl border border-border bg-card pl-3.5 pr-2 text-sm focus-within:ring-2 focus-within:ring-ring';
const SELECT = 'h-full cursor-pointer bg-transparent pr-1 font-semibold focus:outline-none';
const FIELD = 'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50';

function useCategories() {
  return useQuery({
    queryKey: ['categories', 'all'],
    queryFn: () =>
      api.get<{ data: { id: string; name: string; type: string; icon?: string | null; parentId?: string | null; parent?: any }[] }>('/categories')
        .then((r) => r.data.data),
  });
}

function useBankAccounts(targetUserId?: string) {
  return useQuery({
    queryKey: ['accounts', targetUserId],
    queryFn: () =>
      api.get<{ data: { id: string; bankName: string; accountNumberLast4: string | null }[] }>('/accounts', {
        params: targetUserId ? { userId: targetUserId } : {},
      }).then((r) => r.data.data),
  });
}

// Unlike Gold.tsx/RealEstate.tsx, this prop is REQUIRED, not optional: there is no
// standalone route (App.tsx redirects /recurring -> /transactions?tab=recurring) and no
// standalone test file, so nothing needs `<RecurringRulesPage />` to compile with zero
// props — and letting it compile that way would silently produce a page an admin could
// never re-scope. No isViewingFamilyWide-style create-gate either: unlike Gold/RealEstate,
// this page's "no selection" state always resolves to a well-defined owner (the admin's
// own data, per recurring.ts's `targetUserId ?? userId` fallback) rather than an ambiguous
// family-wide case with no natural owner to attribute a new rule to.
/**
 * The Recurring tab. Its "New recurring rule" button sits in the Transactions page
 * header, so whether the create form is open is held there: `creating` /
 * `onCreatingChange` (a state setter, so stable).
 */
export default function RecurringRulesPage({ viewUserId, creating, onCreatingChange }: {
  viewUserId: string | undefined;
  creating: boolean;
  onCreatingChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState<Direction>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const showForm = creating || editingRule !== null;

  const { data: rules = [], isLoading } = useQuery({
    queryKey: ['recurring-rules', viewUserId],
    queryFn: () => fetchRecurringRules(viewUserId),
  });

  const { data: categories = [] } = useCategories();
  const { data: accounts = [] } = useBankAccounts(viewUserId);

  const { register, handleSubmit, reset, setValue, watch, formState: { errors } } = useForm<RuleForm>({
    resolver: zodResolver(ruleSchema),
    defaultValues: {
      type: 'EXPENSE',
      frequency: 'MONTHLY',
      nextRunDate: toDateInputValue(new Date()),
    },
  });

  // A category fits only its own type, and a transfer takes none — the backend rejects
  // anything else. The category can't be edited on an existing rule (hidden below), so
  // the reset only runs while creating; startEdit's setValue calls must not trip it.
  const selectedType = watch('type');
  const ruleCategories = categories.filter((c) => c.type === selectedType);
  const previousType = useRef(selectedType);
  useEffect(() => {
    if (previousType.current === selectedType) return;
    previousType.current = selectedType;
    if (!editingRule) setValue('categoryId', '');
  }, [selectedType, editingRule, setValue]);

  const invalidate = () => qc.invalidateQueries({ queryKey: ['recurring-rules', viewUserId] });

  const closeForm = () => {
    onCreatingChange(false);
    setEditingRule(null);
    setDeleteConfirm(false);
    reset();
  };

  // Reset form/confirm state when the viewed member changes.
  useEffect(() => {
    onCreatingChange(false);
    setEditingRule(null);
    setDeleteConfirm(false);
    reset();
  }, [viewUserId, reset, onCreatingChange]);

  // "New recurring rule" pressed while a rule is open for editing: start a blank form.
  useEffect(() => {
    if (!creating) return;
    setEditingRule(null);
    setDeleteConfirm(false);
    reset();
  }, [creating, reset]);

  const createMutation = useMutation({
    mutationFn: (data: CreateRecurringRuleInput) => createRecurringRule(data, viewUserId),
    onSuccess: () => {
      toast({ title: 'Recurring rule created', variant: 'success' });
      invalidate();
      closeForm();
    },
  });

  // The form's save, which closes the form.
  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: { frequency: RecurringFrequency; nextRunDate: string } }) =>
      updateRecurringRule(id, data),
    onSuccess: () => {
      toast({ title: 'Rule updated', variant: 'success' });
      invalidate();
      closeForm();
    },
  });

  // The list's switch: a separate mutation, so flipping one row neither closes a form
  // that is open nor disables the save button.
  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => updateRecurringRule(id, { isActive }),
    onSuccess: (_, { isActive }) => {
      toast({ title: isActive ? 'Rule resumed' : 'Rule paused', variant: 'success' });
      invalidate();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteRecurringRule(id),
    onSuccess: () => {
      toast({ title: 'Rule deleted', variant: 'success' });
      invalidate();
      closeForm();
    },
  });

  const generateMutation = useMutation({
    mutationFn: () => triggerGenerate(viewUserId),
    onSuccess: (result) => {
      toast({
        title: `Generated ${result.generated} transaction${result.generated !== 1 ? 's' : ''}`,
        variant: result.generated > 0 ? 'success' : 'default',
      });
      invalidateTransactionMutationCaches(qc);
    },
  });

  const applyMutation = useMutation({
    mutationFn: (rule: RecurringRule) => {
      return api.post('/transactions', {
        description: rule.description,
        amount: Number(rule.amount),
        type: rule.type,
        date: toDateInputValue(new Date()),
        categoryId: rule.categoryId ?? undefined,
        bankAccountId: rule.bankAccountId ?? undefined,
        paymentMode: rule.paymentMode ?? undefined,
        tags: rule.tags ?? [],
      }, {
        params: isAdmin ? { targetUserId: rule.userId } : {},
      });
    },
    onSuccess: (_, rule) => {
      toast({ title: `Applied: ${rule.description}`, variant: 'success' });
      invalidateTransactionMutationCaches(qc);
    },
    onError: (err: any) => {
      toast({ title: err?.response?.data?.message ?? 'Failed to apply rule', variant: 'error' });
    },
  });

  const onSubmit = (data: RuleForm) => {
    if (editingRule) {
      updateMutation.mutate({ id: editingRule.id, data: { frequency: data.frequency, nextRunDate: data.nextRunDate } });
      return;
    }
    createMutation.mutate({
      description: data.description,
      amount: data.amount,
      type: data.type,
      frequency: data.frequency,
      nextRunDate: data.nextRunDate,
      categoryId: data.categoryId || undefined,
      bankAccountId: data.bankAccountId || undefined,
    });
  };

  const startEdit = (rule: RecurringRule) => {
    onCreatingChange(false);
    setDeleteConfirm(false);
    setEditingRule(rule);
    setValue('description', rule.description);
    setValue('amount', Number(rule.amount));
    setValue('type', rule.type);
    setValue('frequency', rule.frequency);
    setValue('nextRunDate', rule.nextRunDate.slice(0, 10));
    setValue('categoryId', rule.categoryId ?? '');
    setValue('bankAccountId', rule.bankAccountId ?? '');
  };

  // ── Summary tiles ──────────────────────────────────────────────────────────
  const today = toDateInputValue(new Date());
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrow = toDateInputValue(tomorrowDate);
  const active = rules.filter((r) => r.isActive);
  const incoming = monthlyTotal(active.filter((r) => r.type === 'INCOME'));
  const outgoing = monthlyTotal(active.filter((r) => r.type !== 'INCOME'));
  const paused = rules.filter((r) => !r.isActive);
  const nextIso = active.map((r) => runDate(r).iso).sort()[0];
  const nextRules = nextIso ? active.filter((r) => runDate(r).iso === nextIso) : [];

  function dayLabel(iso: string): string {
    const [, m, d] = iso.split('-').map(Number);
    const short = `${d} ${MONTHS[m - 1]}`;
    if (iso === today) return `Today, ${short}`;
    if (iso === tomorrow) return `Tomorrow, ${short}`;
    return short;
  }

  // ── Filtered list ──────────────────────────────────────────────────────────
  const filtersActive = search.trim() !== '' || direction !== 'all' || status !== 'all';
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rules.filter((r) => {
      if (direction === 'in' && r.type !== 'INCOME') return false;
      if (direction === 'out' && r.type === 'INCOME') return false;
      if (status === 'active' && !r.isActive) return false;
      if (status === 'paused' && r.isActive) return false;
      if (!term) return true;
      return [r.description, r.category?.name, r.bankAccount?.bankName].some((v) => v?.toLowerCase().includes(term));
    });
  }, [rules, search, direction, status]);

  const clearFilters = () => {
    setSearch('');
    setDirection('all');
    setStatus('all');
  };

  return (
    <div className="space-y-5">
      <div data-card="" className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Search rules"
            placeholder="Search rules"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 rounded-xl pl-10"
          />
        </div>
        <label className={LABELLED_SELECT}>
          <span className="text-muted-foreground">Direction</span>
          <select value={direction} onChange={(e) => setDirection(e.target.value as Direction)} className={SELECT}>
            <option value="all">In and out</option>
            <option value="in">Coming in</option>
            <option value="out">Going out</option>
          </select>
        </label>
        <label className={LABELLED_SELECT}>
          <span className="text-muted-foreground">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className={SELECT}>
            <option value="all">Active and paused</option>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
          </select>
        </label>
        <button
          type="button"
          onClick={clearFilters}
          disabled={!filtersActive}
          className="px-2 text-sm font-semibold text-primary-text hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
        >
          Clear
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Coming in each month" dot="bg-success" value={`₹${formatINRWhole(incoming.total)}`} note={monthlyNote(incoming)} />
        <StatTile label="Going out each month" dot="bg-warning" value={`₹${formatINRWhole(outgoing.total)}`} note={monthlyNote(outgoing)} />
        <StatTile
          label="Next run"
          dot="bg-primary"
          value={nextIso ? dayLabel(nextIso) : '—'}
          note={nextRules.length === 0 ? 'Nothing scheduled' : nextRules.length === 1 ? nextRules[0].description : `${nextRules.length} rules`}
        />
        <StatTile
          label="Paused"
          dot="bg-caution"
          value={paused.length}
          note={paused.length === 0 ? 'Every rule is running' : paused.length === 1 ? paused[0].description : 'Switch one back on below'}
        />
      </div>

      {showForm && (
        <div data-card="" className="space-y-4 rounded-2xl border border-border bg-card p-5">
          <h2 className="text-base font-semibold">{editingRule ? 'Edit rule' : 'New recurring rule'}</h2>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="description" required>Description</Label>
                <Input id="description" {...register('description')} disabled={!!editingRule} />
                {errors.description && <p className="mt-1 text-xs text-danger-ink">{errors.description.message}</p>}
              </div>
              <div>
                <Label htmlFor="amount" required>Amount (₹)</Label>
                <Input id="amount" type="number" step="0.01" {...register('amount')} disabled={!!editingRule} />
                {errors.amount && <p className="mt-1 text-xs text-danger-ink">{errors.amount.message}</p>}
              </div>
              <div>
                <Label htmlFor="type" required>Type</Label>
                <select id="type" {...register('type')} disabled={!!editingRule} className={FIELD}>
                  <option value="EXPENSE">Expense</option>
                  <option value="INCOME">Income</option>
                  <option value="TRANSFER">Transfer</option>
                </select>
              </div>
              <div>
                <Label htmlFor="frequency" required>Frequency</Label>
                <select id="frequency" {...register('frequency')} className={FIELD}>
                  {Object.entries(FREQUENCY_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="nextRunDate" required>Next Run Date</Label>
                <Input id="nextRunDate" type="date" {...register('nextRunDate')} />
                {errors.nextRunDate && <p className="mt-1 text-xs text-danger-ink">{errors.nextRunDate.message}</p>}
              </div>
              {!editingRule && (
                <div>
                  <Label htmlFor="categoryId">Category (optional)</Label>
                  <select id="categoryId" {...register('categoryId')} className={FIELD}>
                    <option value="">— None —</option>
                    {toCategoryTreeOptions(ruleCategories).map(({ category: c, depth }) => (
                      <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
                    ))}
                  </select>
                </div>
              )}
              {!editingRule && (
                <div>
                  <Label htmlFor="bankAccountId">Bank Account (optional)</Label>
                  <select id="bankAccountId" {...register('bankAccountId')} className={FIELD}>
                    <option value="">— None —</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.bankName}{a.accountNumberLast4 ? ` ···${a.accountNumberLast4}` : ''}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="submit" size="sm" disabled={createMutation.isPending || updateMutation.isPending}>
                {editingRule ? 'Save Changes' : 'Create Rule'}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={closeForm}>Cancel</Button>
              {editingRule && (
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => applyMutation.mutate(editingRule)}
                    disabled={!editingRule.isActive || applyMutation.isPending}
                    title={editingRule.isActive ? 'Create this rule’s transaction for today' : 'Rule is paused'}
                  >
                    <Zap className="mr-1 h-4 w-4" aria-hidden="true" />
                    Run now
                  </Button>
                  {deleteConfirm ? (
                    <>
                      <Button type="button" variant="destructive" size="sm" onClick={() => deleteMutation.mutate(editingRule.id)} disabled={deleteMutation.isPending}>
                        Confirm delete
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => setDeleteConfirm(false)}>Keep it</Button>
                    </>
                  ) : (
                    <Button type="button" variant="ghost" size="sm" className="text-danger-ink" onClick={() => setDeleteConfirm(true)}>
                      <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" />
                      Delete
                    </Button>
                  )}
                </div>
              )}
            </div>
          </form>
        </div>
      )}

      <section data-card="" aria-labelledby="recurring-rules-title" className="rounded-2xl border border-border bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="recurring-rules-title" className="eyebrow">Rules</h2>
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span>Each run creates a transaction you can still edit</span>
            <button
              type="button"
              onClick={() => generateMutation.mutate()}
              disabled={generateMutation.isPending}
              className="inline-flex items-center gap-1 font-semibold text-primary-text hover:underline disabled:opacity-60"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', generateMutation.isPending && 'animate-spin')} aria-hidden="true" />
              Run due rules now
            </button>
          </div>
        </div>

        {isLoading ? (
          <p className="mt-4 text-sm text-muted-foreground">Loading...</p>
        ) : rules.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-border p-8 text-center">
            <p className="text-sm text-muted-foreground">No recurring rules set up yet.</p>
            <p className="mt-1 text-xs text-muted-foreground">Add a rule to auto-generate transactions on a schedule.</p>
          </div>
        ) : visible.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-border p-8 text-center">
            <p className="text-sm text-muted-foreground">No rules match these filters.</p>
            <button type="button" onClick={clearFilters} className="mt-2 text-sm font-semibold text-primary-text hover:underline">Clear filters</button>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs font-semibold text-muted-foreground">
                  <th className="py-2.5 pl-3">Rule</th>
                  <th className="py-2.5 pr-6 text-right">Amount</th>
                  <th className="py-2.5">How often</th>
                  <th className="py-2.5">Next</th>
                  <th className="py-2.5">Account</th>
                  <th className="py-2.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((rule) => {
                  const next = runDate(rule);
                  const dueToday = rule.isActive && next.iso <= today;
                  return (
                    <tr key={rule.id} className={cn('border-b border-border last:border-0', editingRule?.id === rule.id && 'bg-primary/[0.06]')}>
                      <td className="py-3.5 pl-3">
                        <div className="flex items-center gap-3">
                          <MerchantTile name={rule.description} type={rule.type} />
                          <div className="min-w-0">
                            {/* A subscription owns this rule, so edit/delete would 409: it
                                is managed on the Subscriptions tab instead. */}
                            {rule.subscriptionId ? (
                              <p className="truncate font-semibold">{rule.description}</p>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startEdit(rule)}
                                className="max-w-full truncate text-left font-semibold hover:underline"
                                title="Edit, run now or delete"
                              >
                                {rule.description}
                              </button>
                            )}
                            <p className="truncate text-xs text-muted-foreground">{subline(rule)}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 pr-6 text-right">
                        <TxAmount amount={Number(rule.amount)} type={rule.type} className="font-semibold" />
                      </td>
                      <td className="py-3.5">{scheduleLabel(rule)}</td>
                      <td className={cn('py-3.5', dueToday && 'font-semibold')}>
                        {!rule.isActive ? '—' : dueToday ? 'Today' : `${next.d} ${MONTHS[next.m]}`}
                      </td>
                      <td className="py-3.5">{accountLabel(rule)}</td>
                      <td className="py-3.5">
                        {rule.subscriptionId ? (
                          /* A Link (not a tab setter) keeps this page free of its parent:
                             same pathname, so the Transactions page stays mounted with its
                             member selection — and Back returns to Recurring. */
                          <Link
                            to="/transactions?tab=subscriptions"
                            className="whitespace-nowrap text-xs text-primary-text underline"
                            title="Managed as a subscription"
                          >
                            Manage subscription
                          </Link>
                        ) : (
                          <StatusSwitch
                            rule={rule}
                            disabled={toggleMutation.isPending}
                            onToggle={() => toggleMutation.mutate({ id: rule.id, isActive: !rule.isActive })}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
