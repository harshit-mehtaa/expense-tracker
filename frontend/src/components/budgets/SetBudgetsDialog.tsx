import { useState, type FormEvent } from 'react';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { ChangeRow, Note, PreviewBlock } from '@/components/shared/Preview';
import { fyOfMonth, monthLabel, previousMonth } from '@/lib/financialYear';
import { AmountInput, FIELD } from '@/components/shared/Field';
import { useToast } from '@/contexts/ToastContext';
import { getCategoryPath, toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { formatINRWhole } from '@/lib/indianFormat';
import api from '@/lib/api';

export type BudgetPeriod = 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'FY';
export interface SavedBudget { id: string; categoryId: string; amount: number | string; period: BudgetPeriod }
type Category = { id: string; name: string; type: string; color?: string | null; icon?: string | null; parentId?: string | null };

const PERIODS: ReadonlyArray<{ value: BudgetPeriod; label: string }> = [
  { value: 'MONTHLY', label: 'A month' },
  { value: 'QUARTERLY', label: 'A quarter' },
  { value: 'YEARLY', label: 'A year' },
  { value: 'FY', label: 'The financial year' },
];
const PERIOD_NOTE: Record<BudgetPeriod, string> = { MONTHLY: '', QUARTERLY: 'a quarter', YEARLY: 'a year', FY: 'the financial year' };

/** A budget on screen: saved (with its id) or added here. `removed` is applied on save. */
interface Row { key: string; id?: string; categoryId: string; amount: string; period: BudgetPeriod; was?: string; removed?: boolean }

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')));
const asText = (n: number | string) => String(Number(n));

/**
 * Every budget of one member's, in one place: change an amount, add a category, remove
 * one. Save sends only what changed, one request each. The server has no batch, so a
 * save can half-succeed; what went through stays, and the toast names what didn't.
 */
/**
 * What each category's monthly budget actually spent over the three months before
 * `month`, averaged over the months it was measured. Shares the Budgets page's cache.
 */
function useThreeMonthAverage(month: string, viewUserId?: string) {
  const m1 = previousMonth(month);
  const m2 = previousMonth(m1);
  const months = [m1, m2, previousMonth(m2)];
  const results = useQueries({
    queries: months.map((m) => ({
      queryKey: ['budgets-actuals', fyOfMonth(m), m, viewUserId],
      queryFn: () => {
        const params: Record<string, string> = { fy: fyOfMonth(m), month: m };
        if (viewUserId) params.targetUserId = viewUserId;
        return api.get<{ data: Array<{ categoryId: string; period: BudgetPeriod; actual: number }> }>('/budgets/vs-actuals', { params })
          .then((r) => r.data.data);
      },
    })),
  });
  const ready = results.every((r) => r.isSuccess);
  const sums = new Map<string, { total: number; n: number }>();
  for (const r of results) {
    for (const b of r.data ?? []) {
      if (b.period !== 'MONTHLY') continue;
      const e = sums.get(b.categoryId) ?? { total: 0, n: 0 };
      sums.set(b.categoryId, { total: e.total + b.actual, n: e.n + 1 });
    }
  }
  const averages = new Map([...sums].map(([id, e]) => [id, Math.round(e.total / e.n)]));
  const range = `${monthLabel(months[2], 'short')} to ${monthLabel(months[0], 'short')}`;
  return { ready, averages, range };
}

export function SetBudgetsDialog({ budgets, categories, viewUserId, fy, month, onClose }: {
  budgets: SavedBudget[];
  categories: Category[];
  /** Whose budgets: new ones are theirs. */
  viewUserId?: string;
  /** The financial year a new yearly budget belongs to. */
  fy: string;
  /** The month on screen: the average is over the three before it. */
  month: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>(() => budgets.map((b) => ({
    key: b.id, id: b.id, categoryId: b.categoryId, amount: asText(b.amount), was: asText(b.amount), period: b.period,
  })));
  const [added, setAdded] = useState(0);
  const [submitted, setSubmitted] = useState(false);

  const expense = categories.filter((c) => c.type === 'EXPENSE');
  const byId = new Map(categories.map((c) => [c.id, c]));
  const live = rows.filter((r) => !r.removed);
  const nameOf = (id: string) => { const c = byId.get(id); return c ? getCategoryPath(c, categories) : 'Unknown'; };
  const monthly = live.filter((r) => r.period === 'MONTHLY').reduce((s, r) => s + (num(r.amount) > 0 ? num(r.amount) : 0), 0);
  const savedMonthly = budgets.filter((b) => b.period === 'MONTHLY').reduce((s, b) => s + Number(b.amount), 0);
  const { ready, averages, range } = useThreeMonthAverage(month, viewUserId);
  const tight = live.filter((r) => r.period === 'MONTHLY' && r.categoryId && num(r.amount) > 0
    && (averages.get(r.categoryId) ?? 0) > num(r.amount));

  const set = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const remove = (row: Row) => (row.id ? set(row.key, { removed: true }) : setRows((rs) => rs.filter((r) => r.key !== row.key)));
  const addRow = () => {
    setRows((rs) => [...rs, { key: `new-${added}`, categoryId: '', amount: '', period: 'MONTHLY' }]);
    setAdded((n) => n + 1);
  };

  const errors: Record<string, string> = {};
  for (const r of live) {
    if (!r.id && !r.categoryId) errors[`${r.key}-category`] = 'Pick a category';
    else if (live.some((o) => o !== r && o.categoryId === r.categoryId && o.period === r.period)) {
      errors[`${r.key}-category`] = 'Already has this budget';
    }
    if (!(num(r.amount) > 0)) errors[`${r.key}-amount`] = 'Enter an amount, or remove it';
  }
  const shown = (k: string) => (submitted ? errors[k] : undefined);

  const changes = [
    ...rows.filter((r) => r.id && r.removed).map((r) => ({ name: nameOf(r.categoryId), run: () => api.delete(`/budgets/${r.id}`) })),
    ...live.filter((r) => r.id && num(r.amount) !== num(r.was ?? '')).map((r) => ({
      name: nameOf(r.categoryId), run: () => api.put(`/budgets/${r.id}`, { amount: num(r.amount) }),
    })),
    ...live.filter((r) => !r.id).map((r) => ({
      name: nameOf(r.categoryId),
      run: () => api.post('/budgets', { categoryId: r.categoryId, amount: num(r.amount), period: r.period, fyYear: fy }, {
        params: viewUserId ? { targetUserId: viewUserId } : {},
      }),
    })),
  ];

  const save = useMutation({
    mutationFn: async () => {
      // One at a time: a refusal names the budget it was for.
      const failed: string[] = [];
      for (const c of changes) {
        try { await c.run(); } catch { failed.push(c.name); }
      }
      return failed;
    },
    onSuccess: (failed) => {
      qc.invalidateQueries({ queryKey: ['budgets-actuals'] });
      qc.invalidateQueries({ queryKey: ['budgets'] });
      // The burn-down counts only budgeted categories, so a budget change moves it.
      qc.invalidateQueries({ queryKey: ['dashboard', 'daily-spend'] });
      if (failed.length === 0) toast({ title: 'Budgets saved', variant: 'success' });
      else {
        toast({
          title: `Saved ${changes.length - failed.length} of ${changes.length} changes. Couldn’t save ${failed.join(', ')}. Try again.`,
          variant: 'error',
        });
      }
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length > 0) return;
    if (changes.length === 0) onClose();
    else save.mutate();
  };

  return (
    <Dialog
      title="Set budgets"
      subtitle="Each member keeps their own budgets"
      size="wide"
      preview={<>
        <PreviewBlock title="Monthly total">
          <ChangeRow label="All monthly budgets" from={savedMonthly} to={monthly} />
        </PreviewBlock>
        <PreviewBlock title="Tight budgets">
          {!ready
            ? <p className="text-[13px] text-muted-foreground">Working out the last three months…</p>
            : tight.length > 0
              ? tight.map((r) => (
                <p key={r.key} className="text-[13px]">
                  <span className="font-semibold">{nameOf(r.categoryId)}</span>: average ₹{formatINRWhole(averages.get(r.categoryId) ?? 0)}, budget ₹{formatINRWhole(num(r.amount))}
                </p>
              ))
              : <p className="text-[13px] text-muted-foreground">Every monthly budget is at or above its {range} average.</p>}
        </PreviewBlock>
        <Note>New amounts count from {monthLabel(month, 'short')} on: each budget is measured over its own period.</Note>
      </>}
      onClose={onClose}
      onSubmit={submit}
      footerStart={(
        <button type="button" onClick={addRow} className="inline-flex items-center gap-1 font-semibold text-primary-text hover:underline">
          <Plus className="h-4 w-4" aria-hidden="true" /> Add a category budget
        </button>
      )}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>Save budgets</Button>
      </>}
    >
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left text-xs font-semibold text-subtle">
            <th className="py-2.5 pl-3">Category</th>
            <th className="w-[44%] py-2.5">Budget</th>
            <th className="w-10 py-2.5"><span className="sr-only">Remove</span></th>
          </tr>
        </thead>
        <tbody>
          {live.length === 0 && (
            <tr><td colSpan={3} className="py-6 text-center text-muted-foreground">No budgets yet. Add a category to start.</td></tr>
          )}
          {live.map((r) => {
            const name = r.id ? nameOf(r.categoryId) : undefined;
            const dot = byId.get(r.categoryId)?.color ?? 'hsl(var(--muted-foreground))';
            const catErr = shown(`${r.key}-category`);
            const amtErr = shown(`${r.key}-amount`);
            return (
              <tr key={r.key} className="border-b border-border align-top">
                <td className="py-3 pl-3 pr-3">
                  {name ? (
                    <div className="flex min-h-11 items-center gap-2.5">
                      <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: dot }} />
                      <span className="font-semibold">{name}</span>
                      {r.period !== 'MONTHLY' && <span className="text-xs text-muted-foreground">· {PERIOD_NOTE[r.period]}</span>}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      <select
                        aria-label="Category"
                        className={FIELD}
                        value={r.categoryId}
                        onChange={(e) => set(r.key, { categoryId: e.target.value })}
                        aria-invalid={catErr ? true : undefined}
                        aria-describedby={catErr ? `${r.key}-category-error` : undefined}
                      >
                        <option value="">Pick a category</option>
                        {toCategoryTreeOptions(expense).map(({ category: c, depth }) => (
                          <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
                        ))}
                      </select>
                      {catErr && <p id={`${r.key}-category-error`} role="alert" className="text-xs text-destructive">{catErr}</p>}
                      <select aria-label="Every" className={FIELD} value={r.period} onChange={(e) => set(r.key, { period: e.target.value as BudgetPeriod })}>
                        {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                      </select>
                    </div>
                  )}
                  {r.period === 'MONTHLY' && averages.has(r.categoryId) && (
                    <p className="mt-1 pl-5 text-xs text-muted-foreground">3-month average ₹{formatINRWhole(averages.get(r.categoryId) ?? 0)}</p>
                  )}
                </td>
                <td className="py-3">
                  <AmountInput
                    id={`${r.key}-amount`}
                    aria-label={name ? `${name} budget` : 'Budget'}
                    value={r.amount}
                    onChange={(e) => set(r.key, { amount: e.target.value })}
                    invalid={!!amtErr}
                    aria-describedby={amtErr ? `${r.key}-amount-error` : undefined}
                  />
                  {amtErr && <p id={`${r.key}-amount-error`} role="alert" className="mt-1 text-xs text-destructive">{amtErr}</p>}
                </td>
                <td className="py-3 text-right">
                  <Button type="button" variant="ghost" size="icon" className="h-11 w-10 text-muted-foreground hover:text-destructive" aria-label={`Remove ${name ?? 'this'} budget`} onClick={() => remove(r)}>
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-border font-semibold">
            <td className="py-3.5 pl-3">Total a month</td>
            <td className="py-3.5 tabular-nums" colSpan={2}>₹{formatINRWhole(monthly)}</td>
          </tr>
        </tfoot>
      </table>
    </Dialog>
  );
}
