import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PlusCircle } from 'lucide-react';
import { Button, SmallButton, textLinkClass } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useToast } from '@/contexts/ToastContext';
import { fetchDailySpend } from '@/api/dashboard';
import { Pill } from '@/components/shared/Pill';
import { SectionHead } from '@/components/shared/SectionHead';
import { StatTile } from '@/components/shared/StatTile';
import { TableWrap, Td, Th } from '@/components/shared/MRow';
import { BurnDown } from '@/components/budgets/BurnDown';
import type { Tone } from '@/lib/chipColors';
import { useFY } from '@/contexts/FYContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { getCategoryPath } from '@/lib/categoryUtils';
import { CHART_PALETTE } from '@/lib/chartUtils';
import { formatINRWhole } from '@/lib/indianFormat';
import {
  defaultMonthInFY, fyOfMonth, getISTDateKey, getISTMonthKey, monthLabel, monthsInFY,
  previousMonth, getPreviousFY,
} from '@/lib/financialYear';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
import { SetBudgetsDialog } from '@/components/budgets/SetBudgetsDialog';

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

type ShowFilter = 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'ALL';

const SHOW_LABEL: Record<ShowFilter, string> = {
  MONTHLY: 'Monthly budgets', QUARTERLY: 'Quarterly budgets', YEARLY: 'Yearly budgets', ALL: 'All budgets',
};

const LABELLED_SELECT = 'flex h-11 items-center gap-1.5 rounded-xl border border-border bg-card pl-3.5 pr-2 text-sm focus-within:ring-2 focus-within:ring-ring';
const SELECT = 'h-full cursor-pointer bg-transparent pr-1 font-semibold focus:outline-none';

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

function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Where the month stands: "26 days left" for this month, otherwise whether it is over. */
function monthStatus(month: string, now: Date): { isCurrent: boolean; daysLeft: number; note: string } {
  const thisMonth = getISTMonthKey(now);
  if (month !== thisMonth) {
    return { isCurrent: false, daysLeft: 0, note: month < thisMonth ? 'Finished' : 'Not started' };
  }
  const daysLeft = daysInMonth(month) - Number(getISTDateKey(now).slice(8, 10));
  return {
    isCurrent: true,
    daysLeft,
    note: daysLeft === 0 ? 'Last day' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`,
  };
}

export default function BudgetsPage() {
  const { selectedFY } = useFY();
  const [setting, setSetting] = useState(false);
  const [monthChoice, setMonthChoice] = useState<string | null>(null);
  const [group, setGroup] = useState('all');
  const [showChoice, setShowChoice] = useState<ShowFilter | null>(null);
  const [overOnly, setOverOnly] = useState(false);
  const { isAdmin, viewUserId } = useMemberSelector();
  const qc = useQueryClient();
  const { toast } = useToast();
  // Another member has other groups and budgets: a filter kept from the last one could
  // hide everything behind a select that reads "All categories".
  useEffect(() => {
    setGroup('all');
    setOverOnly(false);
    setShowChoice(null);
    setSetting(false);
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
  const lastById = new Map((lastMonthBudgets ?? []).map((b) => [b.id, b]));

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
  const monthOnly = show === 'MONTHLY';
  const perDay = monthOnly && status.isCurrent && left > 0
    ? Math.round(left / Math.max(status.daysLeft, 1))
    : null;
  const daysIn = daysInMonth(month);
  const dayOfMonth = status.isCurrent ? daysIn - status.daysLeft : daysIn;
  const projected = status.isCurrent && dayOfMonth > 0 ? Math.round((totalActual / dayOfMonth) * daysIn) : totalActual;
  const monthName = monthLabel(month, 'short');
  // An envelope is "ahead of pace" when it has used more than the month so far, with slack.
  const elapsed = status.isCurrent ? dayOfMonth / daysIn : month < getISTMonthKey(new Date()) ? 1 : 0;

  // The burn-down: every monthly budget, whatever the filters, against daily spending in
  // their categories. Not for a month that hasn't started.
  const monthlyTotal = budgets.filter((b) => b.period === 'MONTHLY').reduce((s, b) => s + amountOf(b), 0);
  const showBurn = hasMonthly && monthlyTotal > 0 && elapsed > 0;
  const { data: daily } = useQuery({
    queryKey: ['dashboard', 'daily-spend', month, 'budgeted', viewUserId ?? null],
    queryFn: () => fetchDailySpend({ month, budgeted: true, targetUserId: viewUserId }),
    enabled: showBurn,
  });

  // Last month's monthly budgets, the biggest overspends first.
  const recap = (lastMonthBudgets ?? [])
    .filter((b) => b.period === 'MONTHLY')
    .sort((a, b) => (b.actual - amountOf(b)) - (a.actual - amountOf(a)));
  const recapOver = recap.filter((b) => b.actual > amountOf(b));
  const recapBudget = recap.reduce((s, b) => s + amountOf(b), 0);
  const recapSpent = recap.reduce((s, b) => s + b.actual, 0);
  const recapColor = new Map(sortedBudgets.map((b) => [b.categoryId, colorFor(b.id)]));
  const [ly, lm] = lastMonth.split('-').map(Number);
  const lastMonthRange = `01/${String(lm).padStart(2, '0')}/${ly} to ${daysInMonth(lastMonth)}/${String(lm).padStart(2, '0')}/${ly}`;
  const raiseTo = (b: BudgetRow) => Math.ceil(b.actual / 1000) * 1000;

  const raise = useMutation({
    mutationFn: ({ id, amount }: { id: string; amount: number }) => api.put(`/budgets/${id}`, { amount }),
    onSuccess: (_r, { amount }) => {
      qc.invalidateQueries({ queryKey: ['budgets-actuals'] });
      qc.invalidateQueries({ queryKey: ['budgets'] });
      // The burn-down counts only budgeted categories, so a budget change moves it.
      qc.invalidateQueries({ queryKey: ['dashboard', 'daily-spend'] });
      toast({ title: `Budget raised to ₹${formatINRWhole(amount)}`, variant: 'success' });
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        subtitle={`${monthLabel(month)} · ${status.note}`}
        title="Budgets"
        controls={
          <label className="flex h-11 items-center rounded-xl border border-border bg-card px-3.5 text-sm font-semibold focus-within:ring-2 focus-within:ring-ring">
            <span className="sr-only">Month</span>
            <select value={month} onChange={(e) => setMonthChoice(e.target.value)} className="h-full cursor-pointer bg-transparent focus:outline-none">
              {monthOptions.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </label>
        }
        // Not before they load: the dialog starts from the budgets already set.
        action={!isViewingFamilyWide && <HeaderAction label="Set budgets" disabled={isLoading} onClick={() => setSetting(true)} />}
      />

      {isLoading ? (
        <div className="py-12 text-center text-muted-foreground">Loading budgets…</div>
      ) : budgets.length === 0 ? (
        <Card className="py-12 text-center">
          <PlusCircle className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
          <p className="font-medium">No budgets set up yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Add your first budget to track spending by category</p>
        </Card>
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
            <Card className="py-10 text-center">
              <p className="font-medium">No budgets match these filters.</p>
              <Button variant="outline" className="mt-3" onClick={clearFilters}>Clear filters</Button>
            </Card>
          ) : (
            <>
              <section aria-label="Budget summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatTile label={monthOnly ? `${monthName} budget` : 'Budgeted'} value={`₹${formatINRWhole(totalBudgeted)}`} note={monthOnly ? undefined : SHOW_LABEL[show]} />
                <StatTile
                  label={status.isCurrent && monthOnly ? 'Spent so far' : 'Spent'}
                  value={<span className="text-warning-ink">₹{formatINRWhole(totalActual)}</span>}
                  note={monthOnly && status.isCurrent ? `Day ${dayOfMonth} of ${daysIn}` : monthOnly ? status.note : 'Over each budget’s own period'}
                />
                <StatTile
                  label={left < 0 ? 'Over budget' : 'Left to spend'}
                  value={<span className={left < 0 ? 'text-danger-ink' : undefined}>₹{formatINRWhole(Math.abs(left))}</span>}
                  note={perDay !== null ? `About ₹${formatINRWhole(perDay)} a day` : left < 0 ? `${((totalActual / Math.max(totalBudgeted, 1)) * 100).toFixed(0)}% of the budget` : undefined}
                />
                {monthOnly && status.isCurrent ? (
                  <StatTile
                    label="Month-end estimate"
                    value={<span className={projected > totalBudgeted ? 'text-danger-ink' : undefined}>₹{formatINRWhole(projected)}</span>}
                    note="At the current pace"
                  />
                ) : (
                  <StatTile
                    label="Envelopes over"
                    value={`${visible.filter((b) => b.pctUsed > 100).length} of ${visible.length}`}
                    note={visible.some((b) => b.pctUsed > 100) ? 'Shown first below' : 'None went over'}
                  />
                )}
              </section>

              {showBurn && daily && (
                <BurnDown month={month} budget={monthlyTotal} daily={daily.days} today={dayOfMonth} inProgress={status.isCurrent} />
              )}

              <section aria-labelledby="budget-envelopes">
                <SectionHead
                  id="budget-envelopes"
                  title={monthOnly ? `${monthName} envelopes` : 'Envelopes'}
                  sub={`Each envelope shows spending against its limit. Monthly ones count ${status.isCurrent ? 'this month' : monthName}; quarterly and yearly ones count their quarter or financial year. Refunds come off; transfers between your accounts and SIP buys don’t count.${isAdmin ? ' Choose a member to set their budgets.' : ''}`}
                />
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {visible.map((budget) => {
                    const amount = amountOf(budget);
                    const pct = budget.pctUsed;
                    const f = pct / 100;
                    const name = nameOf(budget);
                    const color = colorFor(budget.id);
                    const isMonthly = budget.period === 'MONTHLY';
                    const pill: [Tone, string] = budget.actual <= 0 ? ['slate', 'Untouched']
                      : f > 1 ? ['red', 'Over']
                        : f >= 0.85 ? ['amber', 'Close to limit']
                          : isMonthly && f > elapsed + 0.15 ? ['amber', 'Ahead of pace']
                            : ['green', 'On track'];
                    const note = [periodNote(budget, fy), isViewingFamilyWide ? budget.userName : null].filter(Boolean).join(' · ');
                    const prev = isMonthly ? lastById.get(budget.id) : undefined;
                    return (
                      <Card key={budget.id} role="article" aria-label={name} className={cn('!p-5', f > 1 && 'border-danger/50')}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: tint(color) }}>
                              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate font-semibold">{name}</p>
                              {note && <p className="truncate text-xs text-muted-foreground">{note}</p>}
                            </div>
                          </div>
                          <Pill tone={pill[0]}>{pill[1]}</Pill>
                        </div>
                        <p className="mt-4 text-[13.5px] text-muted-foreground">
                          <span className="font-display text-[22px] font-semibold tabular-nums text-foreground">₹{formatINRWhole(budget.actual)}</span>
                          {' '}of ₹{formatINRWhole(amount)}
                          <span className={cn('ml-2 text-xs font-semibold tabular-nums', f > 1 ? 'text-danger-ink' : 'text-muted-foreground')}>{pct.toFixed(0)}%</span>
                        </p>
                        <div className="relative mt-3">
                          <div className="h-2.5 overflow-hidden rounded-full bg-track">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${Math.min(pct, 100)}%`, backgroundColor: f > 1 ? 'hsl(var(--danger))' : color }}
                            />
                          </div>
                          {isMonthly && elapsed > 0 && elapsed < 1 && (
                            <span
                              data-testid="today-tick"
                              aria-hidden="true"
                              className="absolute top-[-3px] h-4 w-0.5 rounded-full bg-foreground/60"
                              style={{ left: `${elapsed * 100}%` }}
                            />
                          )}
                        </div>
                        <div className="mt-3 flex justify-between gap-2 text-[12.5px] text-muted-foreground">
                          {f > 1
                            ? <span className="font-semibold text-danger-ink">₹{formatINRWhole(budget.actual - amount)} over</span>
                            : budget.actual === 0
                              ? <span>Nothing yet</span>
                              : <span><span className="font-medium text-foreground">₹{formatINRWhole(budget.remaining)}</span> left</span>}
                          {prev && (
                            <span>
                              {monthLabel(lastMonth, 'short')}{' '}
                              <span className={cn('tabular-nums', prev.actual > amountOf(prev) && 'font-semibold text-danger-ink')}>₹{formatINRWhole(prev.actual)}</span>
                            </span>
                          )}
                        </div>
                      </Card>
                    );
                  })}
                </div>
              </section>
            </>
          )}

          {recap.length > 0 && (
            <section aria-labelledby="budget-recap">
              <SectionHead
                id="budget-recap"
                title={`${monthLabel(lastMonth, 'short')} recap`}
                sub={lastMonthRange}
                action={<Link to="/reports" className={textLinkClass}>Full report</Link>}
              />
              <Card className="p-5 sm:p-6">
                {recapSpent === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nothing was spent against your monthly budgets in {monthLabel(lastMonth, 'short')}.
                  </p>
                ) : (
                  <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
                    <div>
                      <p className="text-[14px] text-muted-foreground">Total spent</p>
                      <p className="font-display text-[30px] font-semibold tracking-[-0.02em] tabular-nums">
                        ₹{formatINRWhole(recapSpent)}{' '}
                        <span className="text-[16px] font-medium text-muted-foreground">of ₹{formatINRWhole(recapBudget)}</span>
                      </p>
                      <p className="mt-2 text-[14px]">
                        {recapSpent <= recapBudget
                          ? <>The month stayed <span className="font-semibold text-success-ink">₹{formatINRWhole(recapBudget - recapSpent)}</span> under budget overall</>
                          : <>The month went <span className="font-semibold text-danger-ink">₹{formatINRWhole(recapSpent - recapBudget)}</span> over budget overall</>}
                        {recapOver.length === 0 ? ', and no envelope went over.' : `, and ${recapOver.length} ${recapOver.length === 1 ? 'envelope' : 'envelopes'} went over.`}
                      </p>
                      {recapOver.length > 0 && (
                        <ul className="mt-4 space-y-3">
                          {recapOver.map((b) => (
                            <li key={b.id} className="rounded-2xl bg-danger/10 p-4">
                              <div className="flex items-baseline justify-between gap-3">
                                <p className="font-semibold">{nameOf(b)}</p>
                                <p className="font-semibold text-danger-ink">+₹{formatINRWhole(b.actual - amountOf(b))} over</p>
                              </div>
                              <p className="mt-1 text-[13px] text-muted-foreground">
                                Spent ₹{formatINRWhole(b.actual)} of ₹{formatINRWhole(amountOf(b))}.
                              </p>
                              {!isViewingFamilyWide && raiseTo(b) > amountOf(b) && (
                                <SmallButton
                                  className="mt-3"
                                  disabled={raise.isPending}
                                  onClick={() => raise.mutate({ id: b.id, amount: raiseTo(b) })}
                                >
                                  Raise to ₹{formatINRWhole(raiseTo(b))}
                                </SmallButton>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <TableWrap min={420}>
                      <thead><tr><Th>Envelope</Th><Th right>Budget</Th><Th right>Spent</Th><Th right>Difference</Th></tr></thead>
                      <tbody>
                        {recap.map((b) => {
                          const diff = b.actual - amountOf(b);
                          return (
                            <tr key={b.id}>
                              <Td>
                                <span className="inline-flex items-center gap-2">
                                  <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: recapColor.get(b.categoryId) ?? CHART_PALETTE.categorical[0] }} />
                                  {nameOf(b)}
                                </span>
                              </Td>
                              <Td right className="text-muted-foreground">₹{formatINRWhole(amountOf(b))}</Td>
                              <Td right>₹{formatINRWhole(b.actual)}</Td>
                              <Td right className={cn('font-semibold', diff > 0 ? 'text-danger-ink' : 'text-success-ink')}>
                                {diff > 0 ? `+₹${formatINRWhole(diff)}` : `−₹${formatINRWhole(-diff)}`}
                              </Td>
                            </tr>
                          );
                        })}
                        <tr>
                          <Td className="font-semibold">Total</Td>
                          <Td right className="font-semibold">₹{formatINRWhole(recapBudget)}</Td>
                          <Td right className="font-semibold">₹{formatINRWhole(recapSpent)}</Td>
                          <Td right className={cn('font-semibold', recapSpent > recapBudget ? 'text-danger-ink' : 'text-success-ink')}>
                            {recapSpent > recapBudget ? `+₹${formatINRWhole(recapSpent - recapBudget)}` : `−₹${formatINRWhole(recapBudget - recapSpent)}`}
                          </Td>
                        </tr>
                      </tbody>
                    </TableWrap>
                  </div>
                )}
              </Card>
            </section>
          )}
        </>
      )}

      {setting && (
        <SetBudgetsDialog budgets={budgets} categories={categories} viewUserId={viewUserId} fy={fy} month={month} onClose={() => setSetting(false)} />
      )}
    </div>
  );
}
