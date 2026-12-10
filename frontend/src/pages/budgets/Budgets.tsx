import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { PlusCircle, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useFY } from '@/contexts/FYContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import api from '@/lib/api';
import { CategoryIcon } from '@/components/shared/CategoryIcon';
import { cn } from '@/lib/utils';
import { getCategoryPath, toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { MemberChips } from '@/components/shared/MemberChips';
import { CHART_PALETTE } from '@/lib/chartUtils';
import { formatINRWhole } from '@/lib/indianFormat';

function useBudgets(fy: string, targetUserId?: string) {
  return useQuery({
    queryKey: ['budgets-actuals', fy, targetUserId],
    queryFn: () => {
      const params: Record<string, string> = { fy };
      if (targetUserId) params.targetUserId = targetUserId;
      return api.get<{ data: any[] }>('/budgets/vs-actuals', { params }).then((r) => r.data.data);
    },
  });
}

function useCategories() {
  return useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<{ data: any[] }>('/categories').then((r) => r.data.data),
  });
}

const budgetSchema = z.object({
  categoryId: z.string().min(1, 'Select a category'),
  amount: z.coerce.number().positive(),
  period: z.enum(['MONTHLY', 'QUARTERLY', 'YEARLY', 'FY']),
  fyYear: z.string().optional(),
});

type BudgetForm = z.infer<typeof budgetSchema>;

const PERIOD_LABEL: Record<string, string> = { MONTHLY: 'Monthly', QUARTERLY: 'Quarterly', YEARLY: 'Yearly', FY: 'Financial year' };

export default function BudgetsPage() {
  const { selectedFY } = useFY();
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const { isAdmin, viewUserId, setViewUserId, members, isMembersLoading, isMembersError } = useMemberSelector();

  const { data: budgets = [], isLoading } = useBudgets(selectedFY, viewUserId);
  const { data: categories = [] } = useCategories();
  const isViewingFamilyWide = isAdmin && !viewUserId;
  const expenseCategories = categories.filter((c: any) => c.type === 'EXPENSE');

  const { register, handleSubmit, reset, formState: { errors } } = useForm<BudgetForm>({
    resolver: zodResolver(budgetSchema),
    defaultValues: { period: 'MONTHLY', fyYear: selectedFY },
  });

  const createMutation = useMutation({
    mutationFn: (data: BudgetForm) => api.post('/budgets', data, {
      params: viewUserId ? { targetUserId: viewUserId } : {},
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['budgets-actuals'] }); setShowForm(false); reset(); },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/budgets/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['budgets-actuals'] }),
  });

  const totalBudgeted = budgets.reduce((s: number, b: any) => s + Number(b.amount), 0);
  const totalActual = budgets.reduce((s: number, b: any) => s + b.actual, 0);
  const sortedBudgets = [...budgets].sort((a: any, b: any) => {
    const aCategory = a.category ? getCategoryPath(a.category, categories) : 'Unknown';
    const bCategory = b.category ? getCategoryPath(b.category, categories) : 'Unknown';
    const categoryCompare = aCategory.localeCompare(bCategory, undefined, {
      sensitivity: 'base',
    });
    if (categoryCompare !== 0) return categoryCompare;
    return (a.userName ?? '').localeCompare(b.userName ?? '', undefined, { sensitivity: 'base' });
  });

  // One stable colour per budget, shared by its card and its slice of the summary bar.
  const colorIndex = new Map(sortedBudgets.map((b: any, i: number) => [b.id, i % CHART_PALETTE.categorical.length]));
  const colorFor = (id: string) => CHART_PALETTE.categorical[colorIndex.get(id) ?? 0];
  const tint = (color: string) => color.replace(/\)$/, ' / 0.14)');
  const spendScale = Math.max(totalBudgeted, totalActual) || 1;
  const spendSlices = sortedBudgets
    .filter((b: any) => b.actual > 0)
    .map((b: any) => ({
      id: b.id as string,
      name: b.category ? getCategoryPath(b.category, categories) : 'Unknown',
      pct: (b.actual / spendScale) * 100,
      color: colorFor(b.id),
    }));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">Budgets</h1>
          <p className="text-muted-foreground text-sm mt-1">
            FY {selectedFY}
            {isAdmin && viewUserId
              ? ` · ${members.find((m) => m.id === viewUserId)?.name ?? 'Member'}`
              : isAdmin ? ' · Whole family' : ''}
          </p>
          {isAdmin && !isMembersLoading && (
            <MemberChips members={members} value={viewUserId} onChange={setViewUserId} isError={isMembersError} className="mt-1" />
          )}
        </div>
        {!isViewingFamilyWide && (
          <Button onClick={() => setShowForm(true)}><PlusCircle className="h-4 w-4 mr-2" /> Add Budget</Button>
        )}
      </div>

      {/* Summary: how much of everything budgeted has gone, split by category. */}
      <section data-card="" aria-label="Budget summary" className="rounded-3xl border border-border bg-card p-6 sm:p-7">
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-muted-foreground">Spent against budgets</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <p className="font-display text-[44px] font-bold leading-none tracking-[-0.02em] tabular-nums">
            ₹{formatINRWhole(totalActual)}
            <span className="ml-2 text-xl font-semibold text-muted-foreground">of ₹{formatINRWhole(totalBudgeted)}</span>
          </p>
          <p className={cn('text-sm', totalActual > totalBudgeted ? 'text-danger-ink' : 'text-muted-foreground')}>
            <span className="font-bold text-foreground">₹{formatINRWhole(Math.abs(totalBudgeted - totalActual))}</span>
            {totalActual > totalBudgeted ? ' over' : ' left'}
          </p>
        </div>
        {totalActual > 0 && (
          <>
            <div className="mt-5 flex h-3 gap-0.5 overflow-hidden rounded-full bg-track" aria-hidden="true">
              {spendSlices.map((s) => (
                <div key={s.id} className="h-full first:rounded-l-full" style={{ width: `${s.pct}%`, backgroundColor: s.color }} />
              ))}
            </div>
            <ul aria-label="Spent by category" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {spendSlices.map((s) => (
                <li key={s.id} className="flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ backgroundColor: s.color }} />
                  {s.name}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* Budget cards */}
      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground">Loading budgets…</div>
      ) : budgets.length === 0 ? (
        <div className="text-center py-12 border rounded-lg">
          <PlusCircle className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
          <p className="font-medium">No budgets set up yet</p>
          <p className="text-sm text-muted-foreground mt-1">Add your first budget to track spending by category</p>
        </div>
      ) : (
        <section aria-labelledby="budget-categories" className="space-y-3">
          <h2 id="budget-categories" className="text-xs font-bold uppercase tracking-[0.08em] text-muted-foreground">Categories</h2>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {sortedBudgets.map((budget: any) => {
            const pct = budget.pctUsed;
            const isOver = pct > 100;
            const name = budget.category ? getCategoryPath(budget.category, categories) : 'Unknown';
            const color = colorFor(budget.id);
            return (
              <div key={budget.id} data-card="" className={cn(
                'group rounded-2xl border bg-card p-5',
                isOver ? 'border-danger/50' : 'border-border',
              )}>
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold"
                    style={{ backgroundColor: tint(color), color }}
                  >
                    {budget.category ? <CategoryIcon name={budget.category.name} icon={budget.category.icon} size={16} /> : '?'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{name}</p>
                    <p className="text-xs text-muted-foreground">
                      ₹{formatINRWhole(budget.actual)} of ₹{formatINRWhole(Number(budget.amount))}
                    </p>
                  </div>
                  <span className={cn('text-sm font-bold tabular-nums', isOver ? 'text-danger-ink' : 'text-foreground')}>
                    {pct.toFixed(0)}%
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Delete ${name} budget`}
                    className="-mr-2 -mt-2 h-8 w-8 text-muted-foreground hover:text-destructive"
                    onClick={() => deleteMutation.mutate(budget.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <div className="mt-4 h-2 overflow-hidden rounded-full bg-track">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{ width: `${Math.min(pct, 100)}%`, backgroundColor: isOver ? 'hsl(var(--danger))' : color }}
                  />
                </div>
                <div className="mt-2 flex justify-between gap-2 text-xs">
                  {isOver
                    ? <span className="font-medium text-danger-ink">₹{formatINRWhole(budget.actual - Number(budget.amount))} over</span>
                    : <span className="text-muted-foreground">₹{formatINRWhole(budget.remaining)} left</span>}
                  <span className="text-muted-foreground">
                    {PERIOD_LABEL[budget.period] ?? budget.period}{isViewingFamilyWide && budget.userName ? ` · ${budget.userName}` : ''}
                  </span>
                </div>
              </div>
            );
          })}
          </div>
        </section>
      )}

      {/* Add Budget Form */}
      {showForm && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-4">Add Budget</h2>
            <form onSubmit={handleSubmit((data) => createMutation.mutate({ ...data, fyYear: selectedFY }))} className="space-y-4">
              <div className="space-y-1">
                <Label required>Category</Label>
                <select {...register('categoryId')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="">— Select category —</option>
                  {toCategoryTreeOptions(expenseCategories).map(({ category: c, depth }) => (
                  <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
                ))}
                </select>
                {errors.categoryId && <p className="text-xs text-destructive">{errors.categoryId.message}</p>}
              </div>
              <div className="space-y-1">
                <Label required>Amount (₹)</Label>
                <Input {...register('amount')} type="number" placeholder="Monthly budget amount" />
              </div>
              <div className="space-y-1">
                <Label required>Period</Label>
                <select {...register('period')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="MONTHLY">Monthly</option>
                  <option value="QUARTERLY">Quarterly</option>
                  <option value="YEARLY">Yearly</option>
                  <option value="FY">Financial Year</option>
                </select>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="outline" onClick={() => { setShowForm(false); reset(); }}>Cancel</Button>
                <Button type="submit" disabled={createMutation.isPending}>Add Budget</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
