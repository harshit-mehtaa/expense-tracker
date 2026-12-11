import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { PlusCircle, Trash2, Pencil, RefreshCw, ToggleLeft, ToggleRight, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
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
import { formatDate, toDateInputValue } from '@/lib/dateFormat';
import { cn } from '@/lib/utils';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { getCategoryPath, toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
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
export default function RecurringRulesPage({ viewUserId }: { viewUserId: string | undefined }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [showForm, setShowForm] = useState(false);
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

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

  // Reset form/confirm state when the viewed member changes
  useEffect(() => {
    setShowForm(false);
    setEditingRule(null);
    setDeleteConfirmId(null);
    reset();
  }, [viewUserId, reset]);

  const createMutation = useMutation({
    mutationFn: (data: CreateRecurringRuleInput) => createRecurringRule(data, viewUserId),
    onSuccess: () => {
      toast({ title: 'Recurring rule created', variant: 'success' });
      invalidate();
      setShowForm(false);
      reset();
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<{ frequency: RecurringFrequency; nextRunDate: string; isActive: boolean }> }) =>
      updateRecurringRule(id, data),
    onSuccess: () => {
      toast({ title: 'Rule updated', variant: 'success' });
      invalidate();
      setEditingRule(null);
      reset();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteRecurringRule(id),
    onSuccess: () => {
      toast({ title: 'Rule deleted', variant: 'success' });
      invalidate();
      setDeleteConfirmId(null);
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
    const payload: CreateRecurringRuleInput = {
      description: data.description,
      amount: data.amount,
      type: data.type,
      frequency: data.frequency,
      nextRunDate: data.nextRunDate,
      categoryId: data.categoryId || undefined,
      bankAccountId: data.bankAccountId || undefined,
    };

    if (editingRule) {
      updateMutation.mutate({ id: editingRule.id, data: { frequency: data.frequency, nextRunDate: data.nextRunDate } });
    } else {
      createMutation.mutate(payload);
    }
  };

  const startEdit = (rule: RecurringRule) => {
    setEditingRule(rule);
    setValue('description', rule.description);
    setValue('amount', Number(rule.amount));
    setValue('type', rule.type);
    setValue('frequency', rule.frequency);
    setValue('nextRunDate', rule.nextRunDate.slice(0, 10));
    setValue('categoryId', rule.categoryId ?? '');
    setValue('bankAccountId', rule.bankAccountId ?? '');
    setShowForm(true);
  };

  const cancelForm = () => {
    setShowForm(false);
    setEditingRule(null);
    reset();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-tight">Recurring Transactions</h2>
          <p className="text-muted-foreground text-sm">Transactions generated automatically on schedule</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => generateMutation.mutate()}
            disabled={generateMutation.isPending}
          >
            <RefreshCw className={cn('h-4 w-4 mr-1', generateMutation.isPending && 'animate-spin')} />
            Generate Now
          </Button>
          <Button size="sm" onClick={() => { setEditingRule(null); reset(); setShowForm(true); }}>
            <PlusCircle className="h-4 w-4 mr-1" />
            Add Rule
          </Button>
        </div>
      </div>

      {/* Add / Edit form */}
      {showForm && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-4">
          <h2 className="text-base font-semibold">{editingRule ? 'Edit Rule' : 'New Recurring Rule'}</h2>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="description" required>Description</Label>
                <Input id="description" {...register('description')} disabled={!!editingRule} />
                {errors.description && <p className="text-xs text-danger-ink mt-1">{errors.description.message}</p>}
              </div>
              <div>
                <Label htmlFor="amount" required>Amount (₹)</Label>
                <Input id="amount" type="number" step="0.01" {...register('amount')} disabled={!!editingRule} />
                {errors.amount && <p className="text-xs text-danger-ink mt-1">{errors.amount.message}</p>}
              </div>
              <div>
                <Label htmlFor="type" required>Type</Label>
                <select id="type" {...register('type')} disabled={!!editingRule}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                  <option value="EXPENSE">Expense</option>
                  <option value="INCOME">Income</option>
                  <option value="TRANSFER">Transfer</option>
                </select>
              </div>
              <div>
                <Label htmlFor="frequency" required>Frequency</Label>
                <select id="frequency" {...register('frequency')}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  {Object.entries(FREQUENCY_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="nextRunDate" required>Next Run Date</Label>
                <Input id="nextRunDate" type="date" {...register('nextRunDate')} />
                {errors.nextRunDate && <p className="text-xs text-danger-ink mt-1">{errors.nextRunDate.message}</p>}
              </div>
              {!editingRule && (
                <div>
                  <Label htmlFor="categoryId">Category (optional)</Label>
                  <select id="categoryId" {...register('categoryId')}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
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
                  <select id="bankAccountId" {...register('bankAccountId')}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <option value="">— None —</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.bankName}{a.accountNumberLast4 ? ` ···${a.accountNumberLast4}` : ''}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={createMutation.isPending || updateMutation.isPending}>
                {editingRule ? 'Save Changes' : 'Create Rule'}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={cancelForm}>Cancel</Button>
            </div>
          </form>
        </div>
      )}

      {/* Rules list */}
      {isLoading ? (
        <div className="text-sm text-muted-foreground">Loading...</div>
      ) : rules.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <p className="text-muted-foreground text-sm">No recurring rules set up yet.</p>
          <p className="text-muted-foreground text-xs mt-1">Add a rule to auto-generate transactions on a schedule.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {rules.map((rule) => (
            <div key={rule.id} className="rounded-xl border border-border bg-card px-4 py-3 flex items-center justify-between gap-4">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-sm truncate">{rule.description}</span>
                  {!rule.isActive && (
                    <span className="text-xs bg-muted text-muted-foreground rounded px-1.5 py-0.5">Paused</span>
                  )}
                </div>
                <div className="flex items-center gap-3 mt-1 text-xs text-muted-foreground">
                  <INRDisplay amount={Number(rule.amount)} short className="inline font-medium text-foreground" />
                  <span>{rule.type}</span>
                  <span>{FREQUENCY_LABELS[rule.frequency]}</span>
                  {rule.category && (
                    <span className="truncate">{getCategoryPath(rule.category, categories)}</span>
                  )}
                  <span>Next: {formatDate(rule.nextRunDate)}</span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {/* A subscription owns this rule, so pause/edit/delete would 409. The row
                    still belongs here — it is real recurring money — but it is managed
                    on the Subscriptions tab. A Link (not a tab setter) keeps this page
                    free of its parent: same pathname, so the Transactions page stays
                    mounted with its member selection — and Back returns to Recurring. */}
                {rule.subscriptionId ? (
                  <Link
                    to="/transactions?tab=subscriptions"
                    className="text-xs text-primary underline px-2 py-1 whitespace-nowrap"
                    title="Managed as a subscription"
                  >
                    Manage subscription
                  </Link>
                ) : (
                <>
                <button
                  onClick={() => rule.isActive && applyMutation.mutate(rule)}
                  disabled={!rule.isActive || applyMutation.isPending}
                  className={cn(
                    'p-1.5 rounded hover:bg-muted',
                    rule.isActive
                      ? 'text-primary hover:text-primary/80'
                      : 'text-muted-foreground opacity-40 cursor-not-allowed',
                  )}
                  title={rule.isActive ? 'Apply now (create transaction for today)' : 'Rule is paused'}
                >
                  <Zap className="h-4 w-4" />
                </button>
                <button
                  onClick={() => updateMutation.mutate({ id: rule.id, data: { isActive: !rule.isActive } })}
                  className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                  title={rule.isActive ? 'Pause' : 'Resume'}
                >
                  {rule.isActive ? <ToggleRight className="h-4 w-4 text-success-ink" /> : <ToggleLeft className="h-4 w-4" />}
                </button>
                <button
                  onClick={() => startEdit(rule)}
                  className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                  title="Edit"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                {deleteConfirmId === rule.id ? (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => deleteMutation.mutate(rule.id)}
                      className="text-xs text-danger-ink hover:underline px-1"
                    >
                      Confirm
                    </button>
                    <button
                      onClick={() => setDeleteConfirmId(null)}
                      className="text-xs text-muted-foreground hover:underline px-1"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setDeleteConfirmId(rule.id)}
                    className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-danger-ink"
                    title="Delete"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
