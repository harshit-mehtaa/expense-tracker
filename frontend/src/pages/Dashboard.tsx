import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { keepPreviousFYOf } from '@/lib/queryPlaceholders';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  Legend,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { CHART_PALETTE, useChartGradients, CustomTooltip, AXIS_STYLE, GRID_STYLE, reportCategoryName } from '@/lib/chartUtils';
import { toDateInputValue } from '@/lib/dateFormat';
import { TrendingUp, TrendingDown, ArrowUpRight, ArrowDown, ArrowLeftRight, Plus } from 'lucide-react';
import { useFY } from '@/contexts/FYContext';
import { getISTMonthKey } from '@/lib/financialYear';
import { fetchDashboardSummary, fetchCashflow, fetchUpcomingAlerts, fetchNetWorthHistory, upsertNetWorthSnapshot, fetchFamilyOverview, fetchSpendingByCategory, type CashflowMonth } from '@/api/dashboard';
import { taxApi } from '@/api/tax';
import { insuranceApi } from '@/api/insurance';
import { investmentsApi } from '@/api/investments';
import { loansApi } from '@/api/loans';
import { useAuth } from '@/contexts/AuthContext';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { formatINRShort, formatINRWhole, formatINRHeadline } from '@/lib/indianFormat';
import { fetchRecentTransactions, type RecentTransaction } from '@/api/transactions';
import { avatarInitial } from '@/lib/memberAvatar';
import { PageHeader } from '@/components/shared/PageHeader';
import { FYSelect } from '@/components/shared/FYSelect';
import { SearchField } from '@/components/shared/SearchField';
import {
  allocationSlices,
  dateTile,
  dayGroupLabel,
  formatLongDate,
  fyMonths,
  fyProgress,
  fyTaxDates,
  greeting,
  istDayKey,
  monthName,
  monthPacing,
  monthlyBudgetTotal,
} from '@/lib/homeMetrics';
import { cn } from '@/lib/utils';
import { useBudgetsVsActuals } from '@/hooks/useBudgetsVsActuals';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { AddTransactionModal } from '@/components/transactions/AddTransactionModal';
import { SPENDING_TAB_ID } from '@/pages/admin/Reports';

/**
 * Named + exported (not inlined in the AreaChart's onClick prop) so it can be unit
 * tested directly — Recharts renders at 0x0 under jsdom, so a real coordinate click can
 * never produce activePayload, and Dashboard.tsx renders other, unrelated charts (the
 * net-worth sparkline, the family chart) with no such onClick, so a module-level mock
 * capturing "the" onClick prop would collide between instances. The FY strip's month
 * buttons call it too, with a synthetic payload of the same shape. Calling this function directly with a
 * synthetic payload exercises the exact same runtime closure production uses.
 *
 * monthIndex is 1-indexed (SQL EXTRACT(MONTH...) convention, see
 * backend/src/services/dashboardService.ts's getCashflow) — JS Date's month argument is
 * 0-indexed, hence the -1 on `start` and the bare value on `end` (day 0 = last day of
 * the PRIOR month argument, i.e. this month).
 */
export function handleCashflowClick(
  chartData: { activePayload?: Array<{ payload?: unknown }> } | undefined,
  navigate: (path: string) => void,
) {
  const payload = chartData?.activePayload?.[0]?.payload as CashflowMonth | undefined;
  // Number.isFinite, not typeof — recharts types activePayload as `any[]`, and
  // `typeof NaN === 'number'` would let a NaN slip past this guard, through
  // `new Date(y, NaN, 1)` (Invalid Date), and out as a silent `?startDate=&endDate=`.
  if (!payload || !Number.isFinite(payload.monthIndex) || !Number.isFinite(payload.year)) return;
  const start = new Date(payload.year, payload.monthIndex - 1, 1);
  const end = new Date(payload.year, payload.monthIndex, 0);
  // NOT toISOString(): that converts these LOCAL midnights to UTC, which
  // in any positive-offset zone lands on the previous day — the range came
  // out as 31 Jul -> 30 Aug for "Aug 26".
  navigate(`/transactions?startDate=${toDateInputValue(start)}&endDate=${toDateInputValue(end)}`);
}

/**
 * Named + exported for the same reason as handleCashflowClick above (Recharts renders
 * at 0x0 under jsdom). Simpler than that handler: each <Bar dataKey={member.id}> is
 * rendered inside a per-member .map() closure, so which member was clicked is
 * unambiguous by construction — no Recharts click payload to parse at all.
 *
 * memberId only ever comes from familyOverview.members here, but this function doesn't
 * need to trust that — Reports.tsx's own mount effect is the actual security boundary
 * (admin-gated, and re-validates targetUserId against its OWN loaded members list
 * before calling setViewUserId), not this function.
 */
export function handleFamilyMemberClick(memberId: string, navigate: (path: string) => void) {
  navigate(`/reports?tab=${SPENDING_TAB_ID}&targetUserId=${encodeURIComponent(memberId)}`);
}

export default function DashboardPage() {
  const { selectedFY } = useFY();
  const { user } = useAuth();
  const { gradIds, GradDefs } = useChartGradients();
  const navigate = useNavigate();
  const { isAdmin, viewUserId, members, isMembersLoading } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;
  const [quickAddType, setQuickAddType] = useState<'EXPENSE' | 'INCOME' | null>(null);
  const selectedMemberName = viewUserId
    ? members.find((m) => m.id === viewUserId)?.name ?? (viewUserId === user?.id ? user.name : undefined)
    : undefined;

  // Changing the FY must not drop back to the full-page loader, which would unmount the
  // FY select mid-use and lose keyboard focus: keep the last FY's figures meanwhile.
  // Only across FYs of the same member, so one member's numbers never show under another.
  const { data: summary, isLoading: summaryLoading, isPlaceholderData: summaryStale } = useQuery({
    queryKey: ['dashboard', 'summary', selectedFY, viewUserId],
    queryFn: () => fetchDashboardSummary(selectedFY, viewUserId),
    placeholderData: keepPreviousFYOf(viewUserId),
  });

  const { data: cashflow, isLoading: cashflowLoading } = useQuery({
    queryKey: ['dashboard', 'cashflow', selectedFY, viewUserId],
    queryFn: () => fetchCashflow(selectedFY, viewUserId),
  });

  const { data: alerts } = useQuery({
    queryKey: ['dashboard', 'alerts', viewUserId],
    queryFn: () => fetchUpcomingAlerts(viewUserId),
  });

  const { data: budgetActuals } = useBudgetsVsActuals(selectedFY, viewUserId);

  // Shared query key/queryFn with Reports.tsx's Spending Analysis tab — both
  // fetch the identical unfiltered payload; each page's own top-N/sort/slice
  // happens locally, never inside queryFn (a documented, previously-shipped
  // cache-poisoning bug class in this codebase).
  const {
    data: spendingByCat = [],
    isLoading: spendingLoading,
    isError: spendingError,
  } = useQuery({
    queryKey: ['report-spending', selectedFY, viewUserId],
    queryFn: () => fetchSpendingByCategory(selectedFY, isAdmin ? viewUserId : undefined),
  });

  const { data: recent, isError: recentError } = useQuery({
    queryKey: ['dashboard', 'recent', selectedFY, viewUserId],
    queryFn: () => fetchRecentTransactions(selectedFY, viewUserId),
  });

  // Shared query keys/queryFns with TaxCentre.tsx and Tracker80DTab.tsx — byte-identical
  // so the two pages draw from one cache entry each, not a duplicate fetch.
  const { data: taxProfile, isLoading: taxProfileLoading, isError: taxProfileError } = useQuery({
    queryKey: ['tax-profile', selectedFY, viewUserId],
    queryFn: () => taxApi.getProfile(selectedFY, viewUserId),
  });

  const { data: tracker80C, isLoading: tracker80CLoading, isError: tracker80CError } = useQuery({
    queryKey: ['tax-80c', selectedFY, viewUserId],
    queryFn: () => taxApi.get80CTracker(selectedFY, viewUserId),
  });

  // Deliberately no `selectedFY` in the key — the backend's 80D summary has no FY concept
  // at all (sums every eligible policy regardless of date), unlike 80C above.
  const { data: summary80D, isLoading: summary80DLoading, isError: summary80DError } = useQuery({
    queryKey: ['insurance', '80d', viewUserId],
    queryFn: () => insuranceApi.get80D(viewUserId ? { targetUserId: viewUserId } : undefined),
    staleTime: 5 * 60 * 1000,
  });

  // Shared query keys/queryFns with Investments.tsx/Loans.tsx — byte-identical so the
  // two pages draw from one cache entry each. No `selectedFY`: both are live/current
  // (portfolio value has no FY param; a loan's outstandingBalance is a running total).
  const { data: portfolio, isLoading: portfolioLoading, isError: portfolioError } = useQuery({
    queryKey: ['portfolio', viewUserId],
    queryFn: () => investmentsApi.getPortfolioSummary(viewUserId ? { targetUserId: viewUserId } : undefined),
  });

  const { data: loans = [], isLoading: loansLoading, isError: loansError } = useQuery({
    queryKey: ['loans', viewUserId],
    queryFn: () => loansApi.getAll(viewUserId),
  });

  const { data: familyOverview } = useQuery({
    queryKey: ['dashboard', 'family-overview', selectedFY],
    queryFn: () => fetchFamilyOverview(selectedFY),
    enabled: user?.role === 'ADMIN',
  });

  const queryClient = useQueryClient();
  const { data: netWorthHistory } = useQuery({
    queryKey: ['net-worth-history'],
    queryFn: fetchNetWorthHistory,
  });
  // Fire upsert only if the current month snapshot is absent — avoids write-on-read on every load
  const { mutate: triggerSnapshot } = useMutation({
    mutationFn: upsertNetWorthSnapshot,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['net-worth-history'] }),
  });
  // `s.snapshotDate` is always "1st of month 00:00 IST", which serializes to
  // "previous UTC day 18:30 UTC" — a raw ISO slice on either side reads one
  // calendar month early, correctly only ~5.5h/month by coincidence. Both sides
  // must be read via the same IST-aware key, not compared as raw UTC strings.
  const currentMonthKey = getISTMonthKey(new Date());
  const hasCurrentMonthSnapshot = netWorthHistory?.some(
    (s) => getISTMonthKey(new Date(s.snapshotDate)) === currentMonthKey,
  );
  // Fire upsert in an effect (not render body) to avoid React side-effect violations
  useEffect(() => {
    if (netWorthHistory !== undefined && !hasCurrentMonthSnapshot) {
      triggerSnapshot();
    }
    // triggerSnapshot is the mutate fn from useMutation and is referentially stable;
    // including it would add churn without changing behaviour.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [netWorthHistory, hasCurrentMonthSnapshot]);

  const netWorthChartData = (netWorthHistory ?? []).slice(-12).map((s) => ({
    month: new Date(s.snapshotDate).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }),
    netWorth: Number(s.netWorth ?? 0),
  }));

  if (summaryLoading || (isAdmin && isMembersLoading)) return <PageLoader />;

  const now = new Date();
  const firstName = (user?.name ?? '').trim().split(/\s+/)[0];
  const { monthOfFY, daysToGo } = fyProgress(selectedFY, now);
  const fyStart = parseInt(selectedFY.split('-')[0], 10);
  const months = fyMonths(selectedFY, now);
  const cashByMonth = new Map((cashflow ?? []).map((c) => [`${c.year}-${c.monthIndex}`, c]));
  const currentMonth = months.find((m) => m.state === 'current');
  const monthSpent = currentMonth ? cashByMonth.get(`${currentMonth.year}-${currentMonth.monthIndex}`)?.expense ?? 0 : 0;
  const monthBudget = monthlyBudgetTotal(budgetActuals ?? []);
  const pacing = monthPacing(monthSpent, monthBudget, now);
  const taxDates = fyTaxDates(selectedFY, now);
  const nextTaxDate = taxDates.filter((d) => d.daysAway >= 0).sort((a, b) => a.daysAway - b.daysAway)[0];
  const maxMonthSpend = Math.max(0, ...months.map((m) => cashByMonth.get(`${m.year}-${m.monthIndex}`)?.expense ?? 0));
  const slices = allocationSlices(portfolio?.byType);

  const netWorth = summary?.netWorth ?? 0;
  const change = summary?.netWorthChangePct;
  const changeUp = change !== undefined && change >= 0;
  const savingsRate = summary?.savingsRate ?? 0;
  const savingsTone = savingsRate > 30 ? 'text-success-ink' : savingsRate > 10 ? 'text-caution-ink' : 'text-danger-ink';

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<>{formatLongDate(now)} · FY {selectedFY}{monthOfFY ? `, month ${monthOfFY} of 12` : ''}</>}
        title={<>{greeting(now)}{firstName ? `, ${firstName}` : ''}.</>}
        lead={<SearchField className="w-full sm:w-[300px]" />}
        actions={<>
          <FYSelect />
          {/* Moved here from the old app-wide top bar: always available, even family-wide
              (Transactions decides whose row it is). */}
          <Button asChild className="h-11 px-[18px]">
            <Link to="/transactions?add=1" aria-label="Add transaction">
              <Plus className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden="true" />
              Add
            </Link>
          </Button>
          {/* Hidden (not disabled) when viewing family-wide — matches the established
              convention every other resource page uses for its own create action. */}
          {!isViewingFamilyWide && (
            <>
              <Button variant="outline" className="h-11" onClick={() => setQuickAddType('EXPENSE')}>
                <TrendingDown className="h-4 w-4 text-danger-ink" />
                Add Expense
              </Button>
              <Button variant="outline" className="h-11" onClick={() => setQuickAddType('INCOME')}>
                <TrendingUp className="h-4 w-4 text-success-ink" />
                Add Income
              </Button>
            </>
          )}
        </>}
      >
      </PageHeader>

      {/* Net worth + this month. While a newly picked FY loads, the last FY's figures stay
          (so the page doesn't blank) but are dimmed and marked busy, not passed off as the new year's. */}
      <div aria-busy={summaryStale || undefined} className={cn('grid gap-5 transition-opacity lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]', summaryStale && 'opacity-50')}>
        <section data-card="" aria-labelledby="home-net-worth" className="dot-grid rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id="home-net-worth" className="eyebrow">{isViewingFamilyWide ? 'Family net worth' : 'Net worth'}</h2>
            <Link to="/reports" className="text-sm font-semibold text-primary-text hover:underline">Breakdown</Link>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
            <p className="font-display font-semibold leading-none tracking-[-0.045em] text-[3rem] sm:text-[4.25rem]">
              <span className="mr-1 align-top text-[0.42em] text-primary">₹</span>
              {formatINRWhole(netWorth)}
            </p>
            <div className="space-y-1.5 pb-1.5">
              {change !== undefined ? (
                <div className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold',
                  changeUp ? 'bg-success/[0.12] text-success-ink' : 'bg-danger/[0.12] text-danger-ink',
                )}>
                  {changeUp ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}
                  <span>{Math.abs(change).toFixed(1)}% vs last FY</span>
                </div>
              ) : (
                <p className="text-xs text-faint">No snapshot from last FY to compare with yet</p>
              )}
              <p className="text-sm text-muted-foreground">
                <INRDisplay amount={netWorth} headline />
                {summary?.netWorthChange !== undefined && summary.netWorthChange !== 0 && (
                  <> · {summary.netWorthChange > 0 ? 'up' : 'down'} <INRDisplay amount={Math.abs(summary.netWorthChange)} headline /> this financial year</>
                )}
              </p>
            </div>
          </div>

          {netWorthChartData.length > 1 && (
            <div className="mt-5 min-w-0 overflow-hidden" aria-label="Net worth, monthly snapshots" role="img">
              <ResponsiveContainer width="100%" height={130}>
                <AreaChart data={netWorthChartData} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                  <GradDefs />
                  <XAxis dataKey="month" {...AXIS_STYLE} interval="preserveStartEnd" />
                  <YAxis hide domain={['dataMin', 'dataMax']} />
                  <Tooltip content={<CustomTooltip formatter={(v) => formatINRShort(v)} />} />
                  <Area type="monotone" dataKey="netWorth" name="Net worth" stroke={CHART_PALETTE.net}
                    fill={`url(#${gradIds.net})`} strokeWidth={2} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          {slices.length > 0 && !portfolioError && (
            <div className="mt-5">
              <div className="flex h-2.5 gap-1 overflow-hidden rounded-full" aria-hidden="true">
                {slices.map((s, i) => (
                  <div key={s.key} className="h-full rounded-full" style={{ width: `${s.pct}%`, backgroundColor: CHART_PALETTE.categorical[i] }} />
                ))}
              </div>
              <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-muted-foreground" aria-label="Investments by type">
                {slices.map((s, i) => (
                  <li key={s.key} className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: CHART_PALETTE.categorical[i] }} />
                    {s.label} {Math.round(s.pct)}%
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-3 text-xs text-faint">
            Assets <INRDisplay amount={summary?.totalAssets ?? 0} headline /> · Liabilities <INRDisplay amount={-(summary?.totalLiabilities ?? 0)} headline />
          </p>
        </section>

        <section data-card="" aria-labelledby="home-month" className="rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
          <h2 id="home-month" className="eyebrow">
            {currentMonth ? `${monthName(currentMonth.monthIndex)} so far` : 'This month'}
          </h2>
          {!currentMonth ? (
            <p className="mt-4 text-sm text-muted-foreground">
              FY {selectedFY} is not the current financial year. Switch to the current one to see how this month is pacing.
            </p>
          ) : monthBudget > 0 ? (
            <>
              <div className="mt-5 flex items-center gap-5">
                <BudgetRing pct={pacing.pct} />
                <div className="min-w-0">
                  <p className="figure text-[2rem] leading-none"><INRDisplay amount={monthSpent} headline /></p>
                  <p className="mt-1.5 text-sm text-muted-foreground">of <INRDisplay amount={monthBudget} headline /> monthly budget</p>
                </div>
              </div>
              <div className="mt-6 grid grid-cols-2 gap-3">
                <div className="rounded-[18px] bg-muted p-4">
                  <p className="text-xs text-muted-foreground">Left to spend</p>
                  <p className="figure mt-1 text-xl"><INRDisplay amount={pacing.left} headline /></p>
                </div>
                <div className="rounded-[18px] bg-muted p-4">
                  <p className="text-xs text-muted-foreground">Per day, {pacing.daysLeft} {pacing.daysLeft === 1 ? 'day' : 'days'}</p>
                  <p className="figure mt-1 text-xl"><INRDisplay amount={pacing.perDay} headline /></p>
                </div>
              </div>
              <p className="mt-4 text-xs text-faint">
                Monthly budget combines every budget, with quarterly and yearly ones spread evenly.
              </p>
            </>
          ) : (
            <>
              <p className="figure mt-5 text-[2rem] leading-none"><INRDisplay amount={monthSpent} headline /></p>
              <p className="mt-1.5 text-sm text-muted-foreground">spent this month</p>
              <p className="mt-6 text-sm text-muted-foreground">
                <Link to="/budgets" className="font-semibold text-primary-text hover:underline">Set a budget</Link>{' '}
                to see what is left and a per-day pace.
              </p>
            </>
          )}
        </section>
      </div>

      {/* The financial year at a glance */}
      <section data-card="" aria-labelledby="home-fy" className="rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="home-fy" className="eyebrow">Your financial year</h2>
            <p className="mt-1.5 font-display text-2xl font-semibold tracking-[-0.02em]">
              April {fyStart} → March {fyStart + 1}
              {daysToGo !== null && <span className="text-faint"> · {daysToGo} days to go</span>}
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-track" />Monthly spend</span>
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full border-2 border-primary" />Tax dates</span>
          </div>
        </div>
        <div className="mt-6 overflow-x-auto">
          <div className="grid min-w-[720px] grid-cols-12 gap-2">
            {months.map((m) => {
              const row = cashByMonth.get(`${m.year}-${m.monthIndex}`);
              const spend = row?.expense ?? 0;
              const height = maxMonthSpend > 0 ? Math.max(6, (spend / maxMonthSpend) * 100) : 6;
              return (
                <div key={`${m.year}-${m.monthIndex}`} className="flex flex-col">
                  <div className="flex h-24 items-end">
                    {m.state === 'future' ? (
                      <div className="h-full w-full rounded-lg border border-dashed border-border-strong" />
                    ) : (
                      <button
                        type="button"
                        aria-label={`${m.label} ${m.year}: ${formatINRShort(spend)} spent. Show transactions`}
                        onClick={() => handleCashflowClick({ activePayload: [{ payload: { ...row, monthIndex: m.monthIndex, year: m.year } }] }, navigate)}
                        className={cn(
                          'w-full rounded-lg transition-colors',
                          m.state === 'current' ? 'bg-primary hover:bg-primary-hover' : 'bg-track hover:bg-border-strong',
                        )}
                        style={{ height: `${height}%` }}
                      />
                    )}
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-1">
                    <span className={cn('text-sm', m.state === 'current' ? 'font-bold' : 'font-semibold')}>{m.label}</span>
                    {m.state !== 'future' && <span className="text-[11px] text-faint">{spend > 0 ? formatINRHeadline(spend).replace('₹', '') : '—'}</span>}
                  </div>
                </div>
              );
            })}
            {months.map((m) => {
              const t = taxDates.find((d) => d.year === m.year && d.monthIndex === m.monthIndex);
              if (!t) return <div key={`tax-${m.year}-${m.monthIndex}`} />;
              const isNext = t === nextTaxDate;
              return (
                <div
                  key={`tax-${m.year}-${m.monthIndex}`}
                  className={cn(
                    'mt-1 rounded-xl border px-2 py-1.5 text-[11px] leading-tight',
                    isNext ? 'border-primary bg-primary/[0.08] text-primary-text' : t.daysAway < 0 ? 'border-transparent bg-muted text-faint' : 'border-border text-muted-foreground',
                  )}
                >
                  <p className="font-bold">{t.day} {m.label}</p>
                  <p>{t.label}</p>
                  {isNext && (
                    <p className="mt-0.5 font-semibold">
                      {t.daysAway === 0 ? 'Today' : `In ${t.daysAway} ${t.daysAway === 1 ? 'day' : 'days'}`}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Cash flow + coming up */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <section data-card="" aria-labelledby="home-cash" className="rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id="home-cash" className="eyebrow">Cash flow · FY {selectedFY}</h2>
            <Link to="/reports" className="text-sm font-semibold text-primary-text hover:underline">Monthly report</Link>
          </div>
          <dl aria-busy={summaryStale || undefined} className={cn('mt-5 flex flex-wrap gap-x-10 gap-y-4 transition-opacity', summaryStale && 'opacity-50')}>
            <div>
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="h-2 w-2 rounded-sm bg-success" />Money in</dt>
              <dd className="figure mt-1 text-[1.75rem] leading-none"><INRDisplay amount={summary?.totalIncome ?? 0} headline /></dd>
            </div>
            <div>
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="h-2 w-2 rounded-sm bg-warning" />Spent</dt>
              <dd className="figure mt-1 text-[1.75rem] leading-none"><INRDisplay amount={summary?.totalExpense ?? 0} headline /></dd>
            </div>
            <div>
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="h-2 w-2 rounded-sm bg-primary" />Savings Rate</dt>
              <dd className={cn('figure mt-1 text-[1.75rem] leading-none', savingsTone)}>{`${savingsRate.toFixed(1)}%`}</dd>
            </div>
          </dl>
          {cashflowLoading ? (
            <div className="flex h-56 items-center justify-center">
              <div className="animate-pulse text-muted-foreground">Loading chart...</div>
            </div>
          ) : (
            <div className="mt-6 min-w-0 overflow-hidden">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart
                  data={cashflow}
                  margin={{ top: 4, right: 0, left: 0, bottom: 0 }}
                  barGap={4}
                  style={{ cursor: 'pointer' }}
                  onClick={(chartData) => handleCashflowClick(chartData, navigate)}
                >
                  <CartesianGrid {...GRID_STYLE} />
                  <XAxis dataKey="month" {...AXIS_STYLE} />
                  <YAxis hide />
                  <Tooltip content={<CustomTooltip formatter={formatINRShort} />} cursor={{ fill: 'hsl(var(--muted))' }} />
                  <Bar dataKey="income" name="Money in" fill={CHART_PALETTE.income} radius={[4, 4, 0, 0]} maxBarSize={14} />
                  <Bar dataKey="expense" name="Spent" fill={CHART_PALETTE.expense} radius={[4, 4, 0, 0]} maxBarSize={14} />
                </BarChart>
              </ResponsiveContainer>
              <p className="mt-2 text-xs text-faint">Click any month to see its transactions.</p>
            </div>
          )}
        </section>

        <section data-card="" aria-labelledby="home-upcoming" className="rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id="home-upcoming" className="eyebrow">Coming up</h2>
            <Link to="/reminders" className="text-sm font-semibold text-primary-text hover:underline">View all</Link>
          </div>
          {!alerts || alerts.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">Nothing due in the next few days.</p>
          ) : (
            <ul className="mt-4 space-y-4">
              {alerts.slice(0, 5).map((alert) => {
                const tile = dateTile(alert.dueDate);
                const soon = alert.daysUntilDue <= 3;
                return (
                  <li key={alert.entityId} className="flex items-center gap-3">
                    <div className={cn(
                      'flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl leading-none',
                      soon ? 'bg-primary text-primary-foreground' : 'bg-primary/[0.08] text-primary-text',
                    )}>
                      <span className="font-display text-lg font-bold">{tile.day}</span>
                      <span className="mt-0.5 text-[10px] font-semibold uppercase">{tile.month}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{alert.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {alert.daysUntilDue === 0
                          ? 'Due today'
                          : alert.daysUntilDue === 1
                          ? 'Due tomorrow'
                          : `Due in ${alert.daysUntilDue} days`}
                      </p>
                    </div>
                    {alert.amount != null && (
                      <INRDisplay amount={alert.amount} headline className="text-sm font-bold" />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Recent + where the money went */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
        <section data-card="" aria-labelledby="home-recent" className="rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id="home-recent" className="eyebrow">Recent</h2>
            <Link to="/transactions" className="text-sm font-semibold text-primary-text hover:underline">All transactions</Link>
          </div>
          <RecentActivity rows={recent} isError={recentError} showMember={isViewingFamilyWide} now={now} />
        </section>

        <section data-card="" aria-labelledby="home-where" className="rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id="home-where" className="eyebrow">Where FY {selectedFY} went</h2>
            <Link to="/reports" className="text-sm font-semibold text-primary-text hover:underline">View all</Link>
          </div>
          <div className="mt-4">
            {(() => {
              if (spendingLoading) {
                return (
                  <div className="h-44 flex items-center justify-center" data-testid="spend-category-loading">
                    <div className="animate-pulse text-muted-foreground text-sm">Loading spending...</div>
                  </div>
                );
              }
              if (spendingError) {
                // A failed BACKGROUND refetch (e.g. after a quick-add's invalidation)
                // replaces previously-valid rows with this message rather than keeping
                // them on screen — deliberate, matching Reports.tsx's simpler behavior
                // rather than adding a stale-data-preserving special case here too.
                return (
                  <p className="text-sm text-muted-foreground" data-testid="spend-category-error">
                    Unable to load spending data.
                  </p>
                );
              }
              const sorted = [...spendingByCat].sort((a, b) => b.total - a.total);
              const top5 = sorted.slice(0, 5);
              if (top5.length === 0) {
                return (
                  <p className="text-sm text-muted-foreground">
                    No spending recorded for FY {selectedFY} yet.
                  </p>
                );
              }
              // Floored at 0: a category can legitimately have a negative total
              // (a refund posted this FY against an expense from a prior FY), and
              // dividing by a negative or zero denominator would produce
              // negative-width or NaN CSS. A negative-total row renders a 0-width
              // bar — "no share of this FY's spend" — rather than garbage.
              const denominator = Math.max(...top5.map((r) => r.total), 0);
              const rest = sorted.slice(5);
              return (
                <div className="space-y-4">
                  {top5.map((row, i) => {
                    const color = CHART_PALETTE.categorical[i % CHART_PALETTE.categorical.length];
                    const width = denominator > 0 ? (Math.max(0, row.total) / denominator) * 100 : 0;
                    return (
                      <div key={row.categoryId ?? `uncategorized-${i}`} data-testid="spend-category-row">
                        <div className="mb-1.5 flex items-center justify-between gap-3">
                          <span className="truncate text-sm">{reportCategoryName(row)}</span>
                          <INRDisplay amount={row.total} headline className="text-sm font-bold" />
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-track">
                          <div className="h-2 rounded-full transition-all" data-testid="spend-category-bar" style={{ width: `${width}%`, backgroundColor: color }} />
                        </div>
                      </div>
                    );
                  })}
                  {rest.length > 0 && (
                    <p className="text-xs text-faint">
                      + {rest.length} more · <INRDisplay amount={rest.reduce((s, r) => s + r.total, 0)} headline />
                    </p>
                  )}
                </div>
              );
            })()}
          </div>
        </section>
      </div>

      {/* Budgets, tax and balances */}
      <div className="grid gap-5 lg:grid-cols-3">
        <section data-card="" aria-labelledby="home-budgets" className="rounded-3xl border border-border bg-card p-6 min-w-0">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 id="home-budgets" className="eyebrow">Budget Health</h2>
            <Link to="/budgets" className="text-sm font-semibold text-primary-text hover:underline">View all</Link>
          </div>

          {/* Only show FY-period budgets — MONTHLY/QUARTERLY budgets vs FY actuals would give misleading percentages */}
          {(() => {
            const fyBudgets = (budgetActuals ?? [])
              .filter((b) => b.period === 'FY')
              .sort((a, b) => a.category.name.localeCompare(b.category.name, undefined, { sensitivity: 'base' }));
            return fyBudgets.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No FY budgets configured.{' '}
                <Link to="/budgets" className="font-semibold text-primary-text hover:underline">
                  Set up FY budgets
                </Link>{' '}
                to track annual spending here.
              </p>
            ) : (
              <div className="space-y-3">
                {fyBudgets.slice(0, 6).map((b) => {
                  const pct = Math.min(b.pctUsed, 100);
                  const barColor = b.pctUsed >= 100 ? 'hsl(var(--danger))' : b.pctUsed >= 75 ? 'hsl(var(--caution))' : 'hsl(var(--success))';
                  return (
                    <div key={b.id}>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium">{b.category.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          <INRDisplay amount={b.actual} headline /> /{' '}
                          <INRDisplay amount={Number(b.amount)} headline />
                          <span
                            className={cn(
                              'ml-1 font-semibold',
                              b.pctUsed >= 100 ? 'text-danger-ink' : b.pctUsed >= 75 ? 'text-caution-ink' : 'text-success-ink',
                            )}
                          >
                            ({b.pctUsed.toFixed(0)}%)
                          </span>
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-track">
                        <div className="h-2 rounded-full transition-all" style={{ width: `${pct}%`, background: barColor }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </section>

        <section data-card="" aria-labelledby="home-tax" className="rounded-3xl border border-border bg-card p-6 min-w-0">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 id="home-tax" className="eyebrow">Tax Deductions</h2>
            <Link to="/tax" className="text-sm font-semibold text-primary-text hover:underline">View all</Link>
          </div>

          {(() => {
            const taxWidgetLoading = taxProfileLoading || tracker80CLoading || summary80DLoading;
            if (taxWidgetLoading) {
              return null;
            }
            if (taxProfileError) {
              return (
                <p className="text-sm text-muted-foreground" data-testid="tax-widget-regime-unknown">
                  Couldn&apos;t determine your tax regime — visit{' '}
                  <Link to="/tax" className="underline hover:text-foreground">Tax Centre</Link> to check deduction
                  eligibility.
                </p>
              );
            }
            // Missing/never-set-up profile defaults to OLD (matches TaxCentre.tsx's own
            // `profile?.regime ?? 'OLD'`); a failed FETCH is a distinct case above, not
            // silently folded into this default — showing real numbers to a possibly-New-
            // Regime user would misrepresent a dead deduction as usable room.
            const regime = taxProfile?.regime ?? 'OLD';
            if (regime === 'NEW') {
              // Deliberately hides BOTH bars, unlike TaxCentre.tsx's 80C tab (which shows
              // this same notice ABOVE the numbers, not instead of them) — this compact
              // card has no room for a caveat plus numbers, and matches Tracker80DTab.tsx's
              // 80D tab instead, which already replaces its content entirely. Don't "fix"
              // this to match the 80C tab; the two source tabs disagree with each other.
              return (
                <div
                  className="rounded-xl border border-caution/50 bg-caution/[0.08] p-3 text-xs text-caution-ink"
                  data-testid="tax-widget-new-regime-notice"
                >
                  <strong>Not applicable in New Regime.</strong> 80C/80D deductions don&apos;t reduce tax under the New
                  Tax Regime.
                </div>
              );
            }

            const colorFor = (pct: number) => (pct >= 100 ? 'bg-success' : pct >= 75 ? 'bg-caution' : 'bg-danger');

            return (
              <div className="space-y-3">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-sm font-medium">80C — FY {selectedFY}</span>
                    {tracker80C && (
                      <span className="text-xs text-muted-foreground">
                        <INRDisplay amount={tracker80C.utilized} headline /> of{' '}
                        <INRDisplay amount={tracker80C.limit} headline />
                      </span>
                    )}
                  </div>
                  {tracker80CError || !tracker80C ? (
                    <p className="text-xs text-muted-foreground">Unable to load 80C data.</p>
                  ) : (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-track">
                      <div
                        className={cn('h-2 rounded-full transition-all', colorFor(tracker80C.pctUtilized))}
                        style={{ width: `${Math.min(tracker80C.pctUtilized, 100)}%` }}
                      />
                    </div>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-sm font-medium">80D</span>
                    {summary80D && (
                      <span className="text-xs text-muted-foreground">
                        <INRDisplay amount={summary80D.total} headline /> of{' '}
                        <INRDisplay amount={summary80D.selfFamily.limit + summary80D.parents.limit} headline />
                      </span>
                    )}
                  </div>
                  {summary80DError || !summary80D ? (
                    <p className="text-xs text-muted-foreground">Unable to load 80D data.</p>
                  ) : (
                    (() => {
                      const combinedLimit = summary80D.selfFamily.limit + summary80D.parents.limit;
                      const totalPct = combinedLimit > 0 ? Math.min((summary80D.total / combinedLimit) * 100, 100) : 0;
                      return (
                        <div className="h-2 w-full overflow-hidden rounded-full bg-track">
                          <div
                            className={cn('h-2 rounded-full transition-all', colorFor(totalPct))}
                            style={{ width: `${totalPct}%` }}
                          />
                        </div>
                      );
                    })()
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">Lifetime tally, not limited to this FY.</p>
                </div>
              </div>
            );
          })()}
        </section>

        <section data-card="" aria-labelledby="home-balances" className="rounded-3xl border border-border bg-card p-6 min-w-0">
          <h2 id="home-balances" className="eyebrow mb-4">Investments &amp; Loans</h2>

          {portfolioLoading || loansLoading ? null : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Portfolio Value</span>
                {portfolioError ? (
                  <span className="text-xs text-muted-foreground">Unable to load</span>
                ) : (
                  <div className="flex items-center gap-2">
                    <INRDisplay amount={portfolio?.totalCurrentValue ?? 0} headline className="text-sm font-semibold" />
                    <Link to="/investments" className="text-xs text-muted-foreground hover:underline flex items-center gap-1">
                      View all <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">Loan Outstanding</span>
                {loansError ? (
                  <span className="text-xs text-muted-foreground">Unable to load</span>
                ) : (
                  <div className="flex items-center gap-2">
                    {/* Share-aware, matching Loans.tsx's own totalOutstanding exactly — this
                        is deliberately the SAME ground truth as the Loans page, NOT
                        computeTotalLiabilities (dashboardService.ts), which excludes loans
                        past their scheduled end date via a separate, undocumented filter.
                        That same function backs the hero's "Liabilities" figure and its
                        net worth (summary.netWorth) — so this row can legitimately disagree
                        with either on an overdue loan. Anyone fixing that filter should
                        check both call sites, not just one. */}
                    <INRDisplay
                      amount={loans.reduce((s, l) => s + (l.outstandingBalanceShare ?? l.outstandingBalance), 0)}
                      headline
                      className="text-sm font-semibold"
                    />
                    <Link to="/loans" className="text-xs text-muted-foreground hover:underline flex items-center gap-1">
                      View all <ArrowUpRight className="h-3 w-3" />
                    </Link>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Family spending breakdown — admin only */}
      {user?.role === 'ADMIN' && familyOverview && familyOverview.members.length > 1 && (
        <section data-card="" aria-labelledby="home-family" className="rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
          <h2 id="home-family" className="eyebrow mb-4">Family Spending — FY {selectedFY}</h2>
          <div className="min-w-0 overflow-hidden">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={familyOverview.chartData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid {...GRID_STYLE} />
                <XAxis dataKey="month" {...AXIS_STYLE} />
                <YAxis tickFormatter={(v) => formatINRShort(v)} width={70} {...AXIS_STYLE} />
                <Tooltip content={<CustomTooltip formatter={formatINRShort} />} cursor={{ fill: 'hsl(var(--muted))' }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {familyOverview.members.map((member) => (
                  <Bar
                    key={member.id}
                    dataKey={member.id}
                    name={member.name}
                    stackId="members"
                    fill={member.colorTag}
                    cursor="pointer"
                    onClick={() => handleFamilyMemberClick(member.id, navigate)}
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {quickAddType && !isViewingFamilyWide && (
        // key forces a remount (not just a prop update) if viewUserId or quickAddType
        // change while the modal is open — react-hook-form only reads defaultValues at
        // init, and useAccounts(targetUserId) refetching mid-edit would otherwise leave
        // a stale bankAccountId selected against the PREVIOUS member's account list.
        <AddTransactionModal
          key={`${quickAddType}-${viewUserId ?? 'self'}`}
          onClose={() => setQuickAddType(null)}
          budgetActuals={budgetActuals ?? []}
          targetUserId={viewUserId}
          showAccountOwner={isAdmin}
          fallbackAccountOwnerName={selectedMemberName}
          defaultType={quickAddType}
        />
      )}
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

/** Share of the month's budget spent, as a ring. Overspend turns it red. */
function BudgetRing({ pct }: { pct: number }) {
  const r = 46;
  const circumference = 2 * Math.PI * r;
  const shown = Math.min(Math.max(pct, 0), 100);
  return (
    <div className="relative h-[116px] w-[116px] shrink-0">
      <svg viewBox="0 0 116 116" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="58" cy="58" r={r} fill="none" strokeWidth="11" className="stroke-track" />
        <circle
          cx="58" cy="58" r={r} fill="none" strokeWidth="11" strokeLinecap="round"
          className={pct > 100 ? 'stroke-danger' : 'stroke-primary'}
          strokeDasharray={`${(shown / 100) * circumference} ${circumference}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="figure text-2xl leading-none">{Math.round(pct)}%</span>
        <span className="mt-1 text-[11px] text-muted-foreground">of budget</span>
      </div>
    </div>
  );
}

function RecentActivity({ rows, isError, showMember, now }: {
  rows: RecentTransaction[] | undefined;
  isError: boolean;
  showMember: boolean;
  now: Date;
}) {
  if (isError) return <p className="mt-4 text-sm text-muted-foreground">Unable to load recent transactions.</p>;
  if (!rows) return null;
  if (rows.length === 0) {
    return (
      <p className="mt-4 text-sm text-muted-foreground">
        No transactions in this financial year yet.
      </p>
    );
  }
  const groups: Array<{ key: string; label: string; items: RecentTransaction[] }> = [];
  for (const tx of rows) {
    const key = istDayKey(tx.date);
    const last = groups[groups.length - 1];
    if (last?.key === key) last.items.push(tx);
    else groups.push({ key, label: dayGroupLabel(tx.date, now), items: [tx] });
  }
  return (
    <div className="mt-3">
      {groups.map((g) => (
        <div key={g.key}>
          <p className="pb-1 pt-3 text-xs font-semibold text-faint">{g.label}</p>
          <ul className="divide-y divide-border">
            {g.items.map((tx) => {
              const income = tx.type === 'INCOME';
              const transfer = tx.type === 'TRANSFER';
              return (
                <li key={tx.id} className="flex items-center gap-3 py-3">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold',
                      income ? 'bg-success/[0.12] text-success-ink' : transfer ? 'bg-muted text-muted-foreground' : 'bg-primary/[0.08] text-primary-text',
                    )}
                  >
                    {income ? <ArrowDown className="h-4 w-4" /> : transfer ? <ArrowLeftRight className="h-4 w-4" /> : avatarInitial(tx.description)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{tx.description}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[tx.categoryName, tx.accountLabel].filter(Boolean).join(' · ') || '—'}
                    </p>
                  </div>
                  {showMember && tx.memberName && (
                    <span className="hidden w-24 truncate text-sm text-muted-foreground sm:block">{tx.memberName}</span>
                  )}
                  <span className={cn('shrink-0 text-sm font-bold', income && 'text-success-ink')}>
                    {income ? '+' : transfer ? '' : '−'}<INRDisplay amount={Math.abs(tx.amount)} headline />
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
