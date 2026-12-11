import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeftRight, CalendarRange, PlusCircle, Trash2, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useFY } from '@/contexts/FYContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { getCategoryPath, toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { CHART_PALETTE } from '@/lib/chartUtils';
import { formatINRWhole } from '@/lib/indianFormat';
import {
  defaultMonthInFY, fyOfMonth, getISTDateKey, getISTMonthKey, monthLabel, monthsInFY,
  previousMonth, getPreviousFY,
} from '@/lib/financialYear';
import { PageHeader } from '@/components/shared/PageHeader';

type Period = 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'FY';

interface BudgetRow {
  id: string;
  categoryId: string;
  category?: { id: string; name: string; parentId?: string | null; parent?: { id: string; name: string } | null } | null;
  amount: number | string;
  period: Period;
  actual: number;
  remaining: number;
  pctUsed: number;
  userName?: string;
  periodStart?: string;
  periodEnd?: string;
}

/** Budgets measured over the periods around `month` (see the backend's getBudgetPeriodRange). */
function useBudgets(month: string, targetUserId?: string, enabled = true) {
  return useQuery({
    queryKey: ['budgets-actuals', fyOfMonth(month), month, targetUserId],
    queryFn: () => {
      const params: Record<string, string> = { fy: fyOfMonth(month), month };
      if (targetUserId) params.targetUserId = targetUserId;
      return api.get<{ data: BudgetRow[] }>('/budgets/vs-actuals', { params }).then((r) => r.data.data);
    },
    enabled,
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

type ShowFilter = 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'ALL';

const SHOW_LABEL: Record<ShowFilter, string> = {
  MONTHLY: 'Monthly budgets', QUARTERLY: 'Quarterly budgets', YEARLY: 'Yearly budgets', ALL: 'All budgets',
};

const LABELLED_SELECT = 'flex h-11 items-center gap-1.5 rounded-xl border border-border bg-card pl-3.5 pr-2 text-sm focus-within:ring-2 focus-within:ring-ring';
const SELECT = 'h-full cursor-pointer bg-transparent pr-1 font-semibold focus:outline-none';
const EYEBROW = 'text-xs font-bold uppercase tracking-[0.08em] text-muted-foreground';

function matchesShow(period: Period, show: ShowFilter): boolean {
  if (show === 'ALL') return true;
  if (show === 'YEARLY') return period === 'YEARLY' || period === 'FY';
  return period === show;
}

const amountOf = (b: BudgetRow) => Number(b.amount);
const groupOf = (b: BudgetRow) => b.category?.parent?.name ?? b.category?.name ?? 'Unknown';
const tint = (color: string) => color.replace(/\)$/, ' / 0.14)');

/** "Quarterly · Oct–Dec", "Yearly · FY 2026-27": what a non-monthly card is measured over. */
function periodNote(b: BudgetRow, fy: string): string | null {
  if (b.period === 'MONTHLY') return null;
  if (b.period !== 'QUARTERLY') return `Yearly · FY ${fy}`;
  if (!b.periodStart || !b.periodEnd) return 'Quarterly';
  const first = getISTMonthKey(new Date(b.periodStart));
  const last = getISTMonthKey(new Date(new Date(b.periodEnd).getTime() - 1));
  return `Quarterly · ${monthLabel(first, 'short').slice(0, 3)}–${monthLabel(last, 'short').slice(0, 3)}`;
}

/** Where the month stands: "26 days left" for this month, otherwise whether it is over. */
function monthStatus(month: string, now: Date): { isCurrent: boolean; daysLeft: number; note: string } {
  const thisMonth = getISTMonthKey(now);
  if (month !== thisMonth) {
    return { isCurrent: false, daysLeft: 0, note: month < thisMonth ? 'Finished' : 'Not started' };
  }
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const daysLeft = daysInMonth - Number(getISTDateKey(now).slice(8, 10));
  return {
    isCurrent: true,
    daysLeft,
    note: daysLeft === 0 ? 'Last day' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`,
  };
}

export default function BudgetsPage() {
  const { selectedFY } = useFY();
  const qc = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(false);
  const [monthChoice, setMonthChoice] = useState<string | null>(null);
  const [group, setGroup] = useState('all');
  const [showChoice, setShowChoice] = useState<ShowFilter | null>(null);
  const [overOnly, setOverOnly] = useState(false);
  const { isAdmin, viewUserId } = useMemberSelector();
  // Another member has other groups and budgets: a filter kept from the last one could
  // hide everything behind a select that reads "All categories".
  useEffect(() => {
    setGroup('all');
    setOverOnly(false);
    setShowChoice(null);
    setEditing(false);
  }, [viewUserId]);

  // The picker offers the selected FY and the one before it, so last month is always one
  // click away in April. A pick from an FY the sidebar has since left falls back to its
  // default month.
  const monthOptions = [...monthsInFY(getPreviousFY(selectedFY)), ...monthsInFY(selectedFY)];
  const month = monthChoice && monthOptions.includes(monthChoice) ? monthChoice : defaultMonthInFY(selectedFY);
  const fy = fyOfMonth(month);
  const lastMonth = previousMonth(month);
  const status = monthStatus(month, new Date());

  const { data: budgets = [], isLoading } = useBudgets(month, viewUserId);
  const hasMonthly = budgets.some((b) => b.period === 'MONTHLY');
  const { data: lastMonthBudgets } = useBudgets(lastMonth, viewUserId, hasMonthly);
  const { data: categories = [] } = useCategories();
  const isViewingFamilyWide = isAdmin && !viewUserId;
  const expenseCategories = categories.filter((c: any) => c.type === 'EXPENSE');

  const { register, handleSubmit, reset, formState: { errors } } = useForm<BudgetForm>({
    resolver: zodResolver(budgetSchema),
    defaultValues: { period: 'MONTHLY', fyYear: selectedFY },
  });

  // The page and the Dashboard read budgets under two different keys (see queryInvalidation.ts).
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['budgets-actuals'] });
    qc.invalidateQueries({ queryKey: ['budgets'] });
  };

  const createMutation = useMutation({
    mutationFn: (data: BudgetForm) => api.post('/budgets', data, {
      params: viewUserId ? { targetUserId: viewUserId } : {},
    }),
    onSuccess: () => { invalidate(); setShowForm(false); reset(); },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/budgets/${id}`),
    onSuccess: invalidate,
  });

  const nameOf = (b: BudgetRow) => (b.category ? getCategoryPath(b.category, categories) : 'Unknown');
  // Where the money went first: the biggest spend leads, ties by name, then whose.
  const sortedBudgets = [...budgets].sort((a, b) => {
    if (b.actual !== a.actual) return b.actual - a.actual;
    const byName = nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base' });
    if (byName !== 0) return byName;
    return (a.userName ?? '').localeCompare(b.userName ?? '', undefined, { sensitivity: 'base' });
  });

  // One stable colour per budget, shared by its card and its slice of the summary bar,
  // and kept when filters hide its neighbours.
  const colorIndex = new Map(sortedBudgets.map((b, i) => [b.id, i % CHART_PALETTE.categorical.length]));
  const colorFor = (id: string) => CHART_PALETTE.categorical[colorIndex.get(id) ?? 0];

  // Filters. "Show" opens on monthly budgets when there are any, since the page is
  // about a month; with none it shows everything rather than an empty page.
  const show: ShowFilter = showChoice ?? (hasMonthly ? 'MONTHLY' : 'ALL');
  const groups = [...new Set(budgets.map(groupOf))].sort((a, b) => a.localeCompare(b));
  const visible = sortedBudgets.filter((b) =>
    matchesShow(b.period, show)
    && (group === 'all' || groupOf(b) === group)
    && (!overOnly || b.pctUsed > 100));
  const filtersActive = group !== 'all' || showChoice !== null || overOnly;
  const clearFilters = () => { setGroup('all'); setShowChoice(null); setOverOnly(false); };

  // Summary of what is on screen.
  const totalBudgeted = visible.reduce((s, b) => s + amountOf(b), 0);
  const totalActual = visible.reduce((s, b) => s + b.actual, 0);
  const left = totalBudgeted - totalActual;
  const spendScale = Math.max(totalBudgeted, totalActual) || 1;
  const spendSlices = visible
    .filter((b) => b.actual > 0)
    .map((b) => ({ id: b.id, name: nameOf(b), pct: (b.actual / spendScale) * 100, color: colorFor(b.id) }));
  const summaryLabel = show !== 'MONTHLY'
    ? 'Spent against budgets'
    : status.isCurrent ? 'Spent this month' : `Spent in ${monthLabel(month, 'short')}`;
  const perDay = show === 'MONTHLY' && status.isCurrent && left > 0
    ? Math.round(left / Math.max(status.daysLeft, 1))
    : null;

  // Last month's monthly budgets, the biggest overspends first.
  const recap = (lastMonthBudgets ?? [])
    .filter((b) => b.period === 'MONTHLY')
    .sort((a, b) => (b.actual - amountOf(b)) - (a.actual - amountOf(a)))
    .slice(0, 3);
  const recapColor = new Map(sortedBudgets.map((b) => [b.categoryId, colorFor(b.id)]));

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`${monthLabel(month)} · ${status.note}`}
        title="Budgets"
        actions={<>
          <label className="flex h-11 items-center rounded-xl border border-border bg-card px-3.5 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring">
            <span className="sr-only">Month</span>
            <select value={month} onChange={(e) => setMonthChoice(e.target.value)} className="h-full cursor-pointer bg-transparent focus:outline-none">
              {monthOptions.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </label>
          {!isViewingFamilyWide && (budgets.length === 0 || editing
            ? <>
                <Button variant={budgets.length === 0 ? 'default' : 'outline'} className="h-11" onClick={() => setShowForm(true)}>
                  <PlusCircle className="mr-2 h-4 w-4" /> Add budget
                </Button>
                {editing && budgets.length > 0 && <Button className="h-11" onClick={() => setEditing(false)}>Done</Button>}
              </>
            : <Button className="h-11" onClick={() => setEditing(true)}>Edit budgets</Button>)}
        </>}
      />

      {isLoading ? (
        <div className="py-12 text-center text-muted-foreground">Loading budgets…</div>
      ) : budgets.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card py-12 text-center">
          <PlusCircle className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
          <p className="font-medium">No budgets set up yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Add your first budget to track spending by category</p>
        </div>
      ) : (
        <>
          <div data-card="" className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3">
            <label className={LABELLED_SELECT}>
              <span className="text-muted-foreground">Group</span>
              <select value={group} onChange={(e) => setGroup(e.target.value)} className={SELECT}>
                <option value="all">All categories</option>
                {groups.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </label>
            <label className={LABELLED_SELECT}>
              <span className="text-muted-foreground">Show</span>
              <select value={show} onChange={(e) => setShowChoice(e.target.value as ShowFilter)} className={SELECT}>
                {(Object.keys(SHOW_LABEL) as ShowFilter[]).map((s) => <option key={s} value={s}>{SHOW_LABEL[s]}</option>)}
              </select>
            </label>
            <label className="flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 text-sm">
              <input type="checkbox" checked={overOnly} onChange={(e) => setOverOnly(e.target.checked)} className="h-4 w-4 accent-primary" />
              Over budget only
            </label>
            <button
              type="button"
              onClick={clearFilters}
              disabled={!filtersActive}
              className="ml-auto px-2 text-sm font-semibold text-primary-text hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
            >
              Clear
            </button>
          </div>

          {visible.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card py-10 text-center">
              <p className="font-medium">No budgets match these filters.</p>
              <Button variant="outline" className="mt-3" onClick={clearFilters}>Clear filters</Button>
            </div>
          ) : (
            <>
              {/* Summary: how much of what is shown has gone, split by category. */}
              <section data-card="" aria-label="Budget summary" className="rounded-3xl border border-border bg-card p-6 sm:p-7">
                <p className={EYEBROW}>{summaryLabel}</p>
                <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
                  <p className="font-display text-[44px] font-bold leading-none tracking-[-0.02em] tabular-nums">
                    ₹{formatINRWhole(totalActual)}
                    <span className="ml-2 text-xl font-semibold text-muted-foreground">of ₹{formatINRWhole(totalBudgeted)}</span>
                  </p>
                  <p className={cn('text-sm', left < 0 ? 'text-danger-ink' : 'text-muted-foreground')}>
                    <span className="font-bold text-foreground">₹{formatINRWhole(Math.abs(left))}</span>
                    {left < 0 ? ' over' : ' left'}
                    {perDay !== null && <> · about <span className="font-bold text-foreground">₹{formatINRWhole(perDay)}</span> a day</>}
                  </p>
                </div>
                <div className="mt-5 flex h-3 gap-0.5 overflow-hidden rounded-full bg-track" aria-hidden="true">
                  {spendSlices.map((s) => (
                    <div key={s.id} className="h-full first:rounded-l-full" style={{ width: `${s.pct}%`, backgroundColor: s.color }} />
                  ))}
                </div>
                {spendSlices.length > 0 && (
                  <ul aria-label="Spent by category" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {spendSlices.map((s) => (
                      <li key={s.id} className="flex items-center gap-1.5">
                        <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ backgroundColor: s.color }} />
                        {s.name}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="budget-categories" className="space-y-3">
                <h2 id="budget-categories" className={EYEBROW}>Categories</h2>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {visible.map((budget) => {
                    const pct = budget.pctUsed;
                    const isOver = pct > 100;
                    const name = nameOf(budget);
                    const color = colorFor(budget.id);
                    const note = [periodNote(budget, fy), isViewingFamilyWide ? budget.userName : null].filter(Boolean).join(' · ');
                    return (
                      <div key={budget.id} data-card="" className={cn('rounded-2xl border bg-card p-5', isOver ? 'border-danger/50' : 'border-border')}>
                        <div className="flex items-start gap-3">
                          <span
                            aria-hidden="true"
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold"
                            style={{ backgroundColor: tint(color), color }}
                          >
                            {(budget.category?.name ?? '?').charAt(0).toUpperCase()}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold">{name}</p>
                            <p className="text-xs text-muted-foreground">
                              ₹{formatINRWhole(budget.actual)} of ₹{formatINRWhole(amountOf(budget))}
                            </p>
                          </div>
                          <span className={cn('text-sm font-bold tabular-nums', isOver ? 'text-danger-ink' : 'text-foreground')}>
                            {pct.toFixed(0)}%
                          </span>
                          {editing && (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete ${name} budget`}
                              className="-mr-2 -mt-2 h-8 w-8 text-muted-foreground hover:text-destructive"
                              onClick={() => deleteMutation.mutate(budget.id)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                        <div className="mt-4 h-2 overflow-hidden rounded-full bg-track">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${Math.min(pct, 100)}%`, backgroundColor: isOver ? 'hsl(var(--danger))' : color }}
                          />
                        </div>
                        <div className="mt-2 flex justify-between gap-2 text-xs">
                          {isOver
                            ? <span className="font-medium text-danger-ink">₹{formatINRWhole(budget.actual - amountOf(budget))} over</span>
                            : budget.actual === 0
                              ? <span className="text-muted-foreground">Nothing yet</span>
                              : <span className="text-muted-foreground">₹{formatINRWhole(budget.remaining)} left</span>}
                          {note && <span className="text-muted-foreground">{note}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </>
          )}

          <div className={cn('grid gap-4', recap.length > 0 && 'lg:grid-cols-[1.6fr_1fr]')}>
            {recap.length > 0 && (
              <section data-card="" aria-labelledby="budget-recap" className="rounded-3xl border border-border bg-card p-6 sm:p-7">
                <div className="flex items-center justify-between gap-3">
                  <h2 id="budget-recap" className={EYEBROW}>{monthLabel(lastMonth, 'short')} recap</h2>
                  <Link to="/reports" className="text-sm font-semibold text-primary-text hover:underline">Full report</Link>
                </div>
                {recap.every((b) => b.actual === 0) ? (
                  <p className="mt-4 text-sm text-muted-foreground">
                    Nothing was spent against your monthly budgets in {monthLabel(lastMonth, 'short')}.
                  </p>
                ) : (
                  <ul className="mt-4 space-y-5">
                    {recap.map((b) => {
                      const diff = b.actual - amountOf(b);
                      const over = diff > 0;
                      const name = nameOf(b);
                      const color = recapColor.get(b.categoryId) ?? CHART_PALETTE.categorical[0];
                      return (
                        <li key={b.id}>
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold" style={{ backgroundColor: tint(color) }}>
                              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
                              {name}
                            </span>
                            <span className="text-sm font-bold tabular-nums">
                              ₹{formatINRWhole(b.actual)} of ₹{formatINRWhole(amountOf(b))}
                            </span>
                            <span className={cn('ml-auto text-sm font-bold tabular-nums', over ? 'text-danger-ink' : 'text-success-ink')}>
                              {over ? `+₹${formatINRWhole(diff)} over` : `₹${formatINRWhole(-diff)} under`}
                            </span>
                          </div>
                          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-track" aria-hidden="true">
                            <div
                              className={cn('h-full rounded-full', over ? 'bg-danger' : 'bg-success')}
                              style={{ width: `${Math.min(amountOf(b) > 0 ? (b.actual / amountOf(b)) * 100 : 0, 100)}%` }}
                            />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            )}

            <section data-card="" aria-labelledby="budget-rules" className="rounded-3xl border border-border bg-card p-6 sm:p-7">
              <h2 id="budget-rules" className={EYEBROW}>How budgets work here</h2>
              <ul className="mt-4 space-y-4">
                {[
                  {
                    icon: CalendarRange, tone: 'bg-success/15 text-success-ink',
                    title: 'Each budget runs over its own period',
                    body: 'Monthly ones count the month you pick; quarterly and yearly ones count their quarter or financial year',
                  },
                  {
                    icon: ArrowLeftRight, tone: 'bg-warning/15 text-warning-ink',
                    title: 'Refunds come off, transfers don’t count',
                    body: 'Money moved between your own accounts and SIP buys aren’t spending',
                  },
                  {
                    icon: UserRound, tone: 'bg-primary/10 text-primary-text',
                    title: 'Set per person',
                    body: isAdmin
                      ? 'Choose a member in the sidebar to set or change their budgets'
                      : 'Your budgets count what you spend',
                  },
                ].map(({ icon: Icon, tone, title, body }) => (
                  <li key={title} className="flex gap-3">
                    <span aria-hidden="true" className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', tone)}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <div>
                      <p className="text-sm font-semibold">{title}</p>
                      <p className="text-sm text-muted-foreground">{body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </>
      )}

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div role="dialog" aria-modal="true" aria-labelledby="add-budget-title" className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-popover">
            <h2 id="add-budget-title" className="mb-4 text-xl font-semibold">Add budget</h2>
            <form onSubmit={handleSubmit((data) => createMutation.mutate({ ...data, fyYear: fy }))} className="space-y-4">
              <div className="space-y-1">
                <Label required htmlFor="budget-category">Category</Label>
                <select id="budget-category" {...register('categoryId')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="">— Select category —</option>
                  {toCategoryTreeOptions(expenseCategories).map(({ category: c, depth }) => (
                    <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
                  ))}
                </select>
                {errors.categoryId && <p className="text-xs text-destructive">{errors.categoryId.message}</p>}
              </div>
              <div className="space-y-1">
                <Label required htmlFor="budget-amount">Amount (₹)</Label>
                <Input id="budget-amount" {...register('amount')} type="number" placeholder="Budget amount" />
              </div>
              <div className="space-y-1">
                <Label required htmlFor="budget-period">Period</Label>
                <select id="budget-period" {...register('period')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                  <option value="MONTHLY">Monthly</option>
                  <option value="QUARTERLY">Quarterly</option>
                  <option value="YEARLY">Yearly</option>
                  <option value="FY">Financial year</option>
                </select>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="outline" onClick={() => { setShowForm(false); reset(); }}>Cancel</Button>
                <Button type="submit" disabled={createMutation.isPending}>Add budget</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
