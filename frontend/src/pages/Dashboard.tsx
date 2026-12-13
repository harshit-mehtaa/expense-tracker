import { useQuery } from '@tanstack/react-query';
import { keepPreviousFYOf } from '@/lib/queryPlaceholders';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { CHART_PALETTE, useChartGradients, CustomTooltip, AXIS_STYLE, reportCategoryName } from '@/lib/chartUtils';
import { toDateInputValue } from '@/lib/dateFormat';
import { ArrowUpRight, ArrowDownRight, Plus, EyeOff } from 'lucide-react';
import { useFY } from '@/contexts/FYContext';
import { getCurrentFY } from '@/lib/financialYear';
import { fetchDashboardSummary, fetchCashflow, fetchUpcomingAlerts, fetchSpendingByCategory, fetchNetWorthStatement, type CashflowMonth, type UpcomingAlert } from '@/api/dashboard';
import { useAuth } from '@/contexts/AuthContext';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { formatINR, formatINRShort, formatINRWhole, formatINRHeadline } from '@/lib/indianFormat';
import { fetchRecentTransactions, type RecentTransaction } from '@/api/transactions';
import { firstName as memberFirstName } from '@/lib/memberAvatar';
import { MerchantTile } from '@/components/transactions/MerchantTile';
import { PageHeader } from '@/components/shared/PageHeader';
import { FYSelect } from '@/components/shared/FYSelect';
import { SearchField } from '@/components/shared/SearchField';
import {
  assetClassSlices,
  dateTile,
  dayGroupLabel,
  formatLongDate,
  fyMonths,
  fyProgress,
  fyTaxDates,
  greeting,
  istDayKey,
  monthName,
  monthPaceNote,
  monthPacing,
  monthlyBudgetTotal,
} from '@/lib/homeMetrics';
import { cn } from '@/lib/utils';
import { useBudgetsVsActuals } from '@/hooks/useBudgetsVsActuals';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import api from '@/lib/api';
import { isNewFamily, type WelcomeAccount } from '@/lib/welcomeSteps';
import { useNetWorthSnapshots } from '@/components/home/useNetWorthSnapshots';
import { WelcomeHome } from '@/components/home/WelcomeHome';
import { MemberHome } from '@/components/home/MemberHome';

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

/** Alerts that take money out; FD/RD maturities pay in, budget alerts are not payments. */
/** How many upcoming and recent rows a phone shows; the rest wait on their own pages. */
const PHONE_ROWS = 3;

const OUTGOING_ALERTS = new Set<UpcomingAlert['type']>([
  'EMI', 'SIP', 'INSURANCE_PREMIUM', 'ADVANCE_TAX', 'SUBSCRIPTION_TRIAL', 'SUBSCRIPTION_RENEWAL',
]);

const ALERT_KIND: Record<UpcomingAlert['type'], string> = {
  EMI: 'Loan EMI',
  SIP: 'SIP auto-debit',
  INSURANCE_PREMIUM: 'Insurance premium',
  FD_MATURITY: 'FD matures',
  RD_MATURITY: 'RD matures',
  ADVANCE_TAX: 'Advance tax',
  BUDGET_ALERT: 'Budget alert',
  SUBSCRIPTION_TRIAL: 'Trial ends',
  SUBSCRIPTION_RENEWAL: 'Subscription renews',
};

/**
 * Home. Three states of one page:
 *   - a MEMBER gets their own Home (MemberHome): their money, what's due, what they can't do;
 *   - an ADMIN of a family with nothing in it yet gets the Welcome checklist — the
 *     trigger is isNewFamily (lib/welcomeSteps): no bank account but the cash wallet,
 *     and no transaction by anyone;
 *   - otherwise an ADMIN gets the dashboard below (AdminHome), unchanged.
 */
export default function DashboardPage() {
  const { user } = useAuth();
  // ProtectedRoute only renders Home with a user; this covers the restore in between.
  if (!user) return <PageLoader />;
  if (user.role === 'MEMBER') return <MemberHome />;
  return <AdminDashboard />;
}

function AdminDashboard() {
  // Family-wide on purpose (no userId): Welcome is about the family being empty, not
  // whichever member the Showing switch is on. ['accounts', undefined] is the Accounts
  // page's family-wide key, so the two share one fetch.
  const accounts = useQuery({
    queryKey: ['accounts', undefined],
    queryFn: () => api.get<{ data: WelcomeAccount[] }>('/accounts').then((r) => r.data.data),
  });
  // Under ['dashboard'], which every transaction write invalidates, so the first
  // transaction (or import) swaps Welcome for the dashboard.
  const anyTransaction = useQuery({
    queryKey: ['dashboard', 'has-transactions'],
    queryFn: () => api.get<{ data: unknown[] }>('/transactions', { params: { limit: 1 } }).then((r) => (r.data.data ?? []).length > 0),
  });
  if (accounts.isLoading || anyTransaction.isLoading) return <PageLoader />;
  // A failed check shows the dashboard: better than a checklist over real data.
  if (accounts.data && anyTransaction.data !== undefined && isNewFamily(accounts.data, anyTransaction.data)) {
    return <WelcomeHome accounts={accounts.data} />;
  }
  return <AdminHome />;
}

function AdminHome() {
  const { selectedFY } = useFY();
  const { user } = useAuth();
  const { gradIds, GradDefs } = useChartGradients();
  const navigate = useNavigate();
  const { isAdmin, viewUserId, isMembersLoading } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;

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

  // One month of spending by category, for "Where December went". The month joins the
  // Reports key (['report-spending', fy, viewUserId]) as a 4th part, so it is a separate
  // entry that every ['report-spending'] invalidation still refreshes.
  const nowForMonth = new Date();
  const thisMonth = fyMonths(selectedFY, nowForMonth).find((m) => m.state === 'current');
  const monthParam = thisMonth ? `${thisMonth.year}-${String(thisMonth.monthIndex).padStart(2, '0')}` : undefined;
  const {
    data: spendingByCat = [],
    isLoading: spendingLoading,
    isError: spendingError,
  } = useQuery({
    queryKey: ['report-spending', selectedFY, viewUserId, monthParam],
    queryFn: () => fetchSpendingByCategory(selectedFY, isAdmin ? viewUserId : undefined, monthParam),
    enabled: !!monthParam,
  });

  // What the family owns, by class, for the net-worth bar. Shared with Reports' Net worth tab.
  const { data: statement } = useQuery({
    queryKey: ['report-networth', viewUserId],
    queryFn: () => fetchNetWorthStatement(isAdmin ? viewUserId : undefined),
  });

  const { data: recent, isError: recentError } = useQuery({
    queryKey: ['dashboard', 'recent', selectedFY, viewUserId],
    queryFn: () => fetchRecentTransactions(selectedFY, viewUserId),
  });

  const netWorthHistory = useNetWorthSnapshots();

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
  const slices = assetClassSlices(statement?.assets);
  const prevMonth = currentMonth ? months[months.indexOf(currentMonth) - 1] : undefined;
  const prevMonthSpent = prevMonth ? cashByMonth.get(`${prevMonth.year}-${prevMonth.monthIndex}`)?.expense ?? 0 : 0;
  const paceNote = currentMonth && prevMonth ? monthPaceNote(monthSpent, prevMonthSpent, prevMonth.monthIndex, now) : null;
  const elapsedCashflow = (cashflow ?? []).filter((c) => {
    const m = months.find((x) => x.year === c.year && x.monthIndex === c.monthIndex);
    return !m || m.state !== 'future';
  });
  const isCurrentFY = monthOfFY !== null;
  const dueTotal = (alerts ?? []).reduce((sum, a) => sum + (OUTGOING_ALERTS.has(a.type) && a.amount != null ? Number(a.amount) : 0), 0);

  const netWorth = summary?.netWorth ?? 0;
  const change = summary?.netWorthChangePct;
  const changeUp = (summary?.netWorthChange ?? change ?? 0) >= 0;
  const savingsRate = summary?.savingsRate ?? 0;
  // Blue like the mock; red only when more went out than came in.
  const savingsTone = savingsRate < 0 ? 'text-danger-ink' : 'text-primary-text';

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<>{formatLongDate(now)}<span className="hidden sm:inline"> · FY {selectedFY}{monthOfFY ? `, month ${monthOfFY} of 12` : ''}</span></>}
        // A phone drops the name so the toggle and avatar stay on the title's row; the
        // heading's name keeps it on every screen.
        title={<>{greeting(now)}{firstName && <span className="hidden sm:inline">, {firstName}</span>}.</>}
        titleLabel={`${greeting(now)}${firstName ? `, ${firstName}` : ''}.`}
        lead={<SearchField className="hidden w-full sm:w-[300px] md:flex" />}
        actions={<>
          {/* A phone hides the year for the current one; another year stays in view so
              the page never shows last year's figures without saying so. */}
          <FYSelect className={selectedFY === getCurrentFY() ? 'hidden md:flex' : 'flex'} />
          {/* Moved here from the old app-wide top bar: always available, even family-wide
              (Transactions decides whose row it is). */}
          <Button asChild className="hidden h-11 px-[18px] md:inline-flex">
            <Link to="/transactions?add=1" aria-label="Add transaction">
              <Plus className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden="true" />
              Add
            </Link>
          </Button>
        </>}
      >
      </PageHeader>

      <HiddenAmountsNote />

      {/* Net worth + this month. While a newly picked FY loads, the last FY's figures stay
          (so the page doesn't blank) but are dimmed and marked busy, not passed off as the new year's. */}
      <div aria-busy={summaryStale || undefined} className={cn('grid gap-5 transition-opacity lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]', summaryStale && 'opacity-50')}>
        <section data-card="" aria-labelledby="home-net-worth" className="dot-grid rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id="home-net-worth" className="eyebrow">{isViewingFamilyWide ? 'Family net worth' : 'Net worth'}</h2>
            <Link to="/reports" className="text-sm font-semibold text-primary-text hover:underline">Breakdown</Link>
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
            <p className="font-display font-semibold leading-none tracking-[-0.045em] text-[2.25rem] sm:text-[4.25rem]">
              <span className="mr-1 align-top text-[0.42em] text-primary-text">₹</span>
              {formatINRWhole(netWorth)}
            </p>
            <div className="space-y-1.5 pb-1.5">
              {summary?.netWorthChange !== undefined ? (
                <div className={cn(
                  'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold',
                  changeUp ? 'bg-success/[0.12] text-success-ink' : 'bg-danger/[0.12] text-danger-ink',
                )}>
                  {changeUp ? <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span><WholeINR amount={Math.abs(summary.netWorthChange)} /> since 1 April</span>
                </div>
              ) : (
                <p className="text-xs text-faint">No snapshot from 1 April to compare with yet</p>
              )}
              <p className="hidden text-sm text-muted-foreground md:block">
                <INRDisplay amount={netWorth} headline />
                {change !== undefined && change !== 0 && (
                  <> · {change > 0 ? 'up' : 'down'} {Math.abs(change).toFixed(1)}% this financial year</>
                )}
              </p>
            </div>
          </div>

          {netWorthChartData.length > 1 && (
            <div className="mt-5 hidden min-w-0 overflow-hidden md:block" aria-label="Net worth, monthly snapshots" role="img">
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

          {slices.length > 0 && (
            <div className="mt-5">
              <div className="flex h-2.5 gap-1 overflow-hidden rounded-full" aria-hidden="true">
                {slices.map((s, i) => (
                  <div key={s.key} className="h-full rounded-full" style={{ width: `${s.pct}%`, backgroundColor: CHART_PALETTE.categorical[i] }} />
                ))}
              </div>
              <ul className="mt-3 hidden flex-wrap gap-x-5 gap-y-1.5 text-sm text-muted-foreground md:flex" aria-label="What the family owns, by class">
                {slices.map((s, i) => (
                  <li key={s.key} className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: CHART_PALETTE.categorical[i] }} />
                    {s.label} {Math.round(s.pct)}%
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-3 hidden text-xs text-faint md:block">
            Assets <WholeINR amount={summary?.totalAssets ?? 0} /> · Loans and card dues <WholeINR amount={-(summary?.totalLiabilities ?? 0)} />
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
                <div className="hidden md:block"><BudgetRing pct={pacing.pct} /></div>
                <div className="min-w-0">
                  <p className="figure text-[2rem] leading-none"><INRDisplay amount={monthSpent} headline /></p>
                  <p className="mt-1.5 text-sm text-muted-foreground">of <INRDisplay amount={monthBudget} headline /> monthly budget</p>
                </div>
              </div>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-track md:hidden" aria-hidden="true">
                <div className={cn('h-full rounded-full', pacing.pct > 100 ? 'bg-danger' : 'bg-primary')} style={{ width: `${Math.min(100, pacing.pct)}%` }} />
              </div>
              <div className="mt-6 hidden grid-cols-2 gap-3 md:grid">
                <div className="rounded-[18px] bg-muted p-4">
                  <p className="text-xs text-muted-foreground">Left to spend</p>
                  <p className="figure mt-1 text-xl"><INRDisplay amount={pacing.left} headline /></p>
                </div>
                <div className="rounded-[18px] bg-muted p-4">
                  <p className="text-xs text-muted-foreground">Per day, {pacing.daysLeft} {pacing.daysLeft === 1 ? 'day' : 'days'}</p>
                  <p className="figure mt-1 text-xl"><INRDisplay amount={pacing.perDay} headline /></p>
                </div>
              </div>
              <p className="mt-4 hidden text-xs text-faint md:block">
                {paceNote ?? 'Monthly budget combines every budget, with quarterly and yearly ones spread evenly.'}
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
      <section data-card="" aria-labelledby="home-fy" className="hidden min-w-0 rounded-3xl border border-border bg-card p-6 md:block md:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="home-fy" className="fy-heading">Your financial year</h2>
            <p className="mt-1.5 font-display text-2xl font-semibold tracking-[-0.02em]">
              April {fyStart} → March {fyStart + 1}
              {daysToGo !== null && <span className="text-faint"> · {daysToGo} days to go</span>}
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[8px] bg-track" />Monthly spend</span>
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
                  <div className="relative flex h-24 items-end">
                    {m.state === 'current' && (
                      <span className="absolute inset-x-0 text-center text-[10px] font-bold uppercase tracking-[0.08em] text-primary-text" style={{ bottom: `calc(${height}% + 6px)` }}>
                        Now
                      </span>
                    )}
                    {m.state === 'future' ? (
                      <div className="h-full w-full rounded-[12px] border border-dashed border-border-strong" />
                    ) : (
                      <button
                        type="button"
                        aria-label={`${m.label} ${m.year}: ${formatINRShort(spend)} spent. Show transactions`}
                        onClick={() => handleCashflowClick({ activePayload: [{ payload: { ...row, monthIndex: m.monthIndex, year: m.year } }] }, navigate)}
                        className={cn(
                          'w-full rounded-[12px] transition-colors',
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
                    'mt-1 rounded-[14px] border px-2 py-1.5 text-[11px] leading-tight',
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
        <section data-card="" aria-labelledby="home-cash" className="hidden min-w-0 rounded-3xl border border-border bg-card p-6 md:block md:p-7">
          <div className="flex items-center justify-between gap-3">
            <h2 id="home-cash" className="eyebrow">Cash flow · {isCurrentFY ? 'this FY' : `FY ${selectedFY}`}</h2>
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
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className="h-2 w-2 rounded-sm bg-primary" />Saved or invested</dt>
              <dd className={cn('figure mt-1 text-[1.75rem] leading-none', savingsTone)}>{`${Math.round(savingsRate)}%`}</dd>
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
                  data={elapsedCashflow}
                  margin={{ top: 4, right: 0, left: 0, bottom: 0 }}
                  barGap={4}
                  style={{ cursor: 'pointer' }}
                  onClick={(chartData) => handleCashflowClick(chartData, navigate)}
                >
                  <XAxis dataKey="month" {...AXIS_STYLE} />
                  <YAxis hide />
                  <Tooltip content={<CustomTooltip formatter={formatINRShort} />} cursor={{ fill: 'hsl(var(--muted))' }} />
                  <Bar dataKey="income" name="Money in" fill={CHART_PALETTE.income} radius={[4, 4, 0, 0]} maxBarSize={14} />
                  <Bar dataKey="expense" name="Spent" fill={CHART_PALETTE.expense} radius={[4, 4, 0, 0]} maxBarSize={14} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section data-card="" aria-labelledby="home-upcoming" className="rounded-3xl border border-border bg-card p-6 md:p-7 min-w-0">
          <div className="flex items-center justify-between gap-3">
            <h2 id="home-upcoming" className="eyebrow">Next 30 days</h2>
            {dueTotal > 0 ? (
              <Link to="/reminders" className="text-sm font-semibold text-muted-foreground hover:underline">
                <WholeINR amount={dueTotal} /> out
              </Link>
            ) : (
              <Link to="/reminders" className="text-sm font-semibold text-primary-text hover:underline">View all</Link>
            )}
          </div>
          {!alerts || alerts.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">Nothing due in the next 30 days.</p>
          ) : (
            <ul className="mt-4 space-y-4">
              {alerts.slice(0, 6).map((alert, i) => {
                const tile = dateTile(alert.dueDate);
                const soon = alert.daysUntilDue <= 3;
                return (
                  <li key={alert.entityId} className={cn('flex items-center gap-3', i >= PHONE_ROWS && 'max-md:hidden')}>
                    <div className={cn(
                      'flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl leading-none',
                      soon ? 'bg-primary text-primary-foreground' : 'bg-primary/[0.08] text-primary-text',
                    )}>
                      <span className="font-display text-lg font-bold">{tile.day}</span>
                      <span className="mt-0.5 text-[10px] font-semibold uppercase">{tile.month}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{alert.title}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {ALERT_KIND[alert.type]} ·{' '}
                        {alert.daysUntilDue === 0
                          ? 'due today'
                          : alert.daysUntilDue === 1
                          ? 'due tomorrow'
                          : `in ${alert.daysUntilDue} days`}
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

        <section data-card="" aria-labelledby="home-where" className="hidden min-w-0 rounded-3xl border border-border bg-card p-6 md:block md:p-7">
          <div className="flex items-center justify-between gap-3">
            <h2 id="home-where" className="eyebrow">
              {currentMonth ? `Where ${monthName(currentMonth.monthIndex)} went` : 'Where the month went'}
            </h2>
            <Link to="/budgets" className="text-sm font-semibold text-primary-text hover:underline">Budgets</Link>
          </div>
          <div className="mt-4">
            {(() => {
              if (!currentMonth) {
                return (
                  <p className="text-sm text-muted-foreground">
                    FY {selectedFY} is not the current financial year. <Link to="/reports" className="font-semibold text-primary-text hover:underline">Reports</Link> has its spending by category.
                  </p>
                );
              }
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
              const top = sorted.slice(0, 6);
              if (top.length === 0) {
                return (
                  <p className="text-sm text-muted-foreground">
                    No spending recorded this month yet.
                  </p>
                );
              }
              // Floored at 0: a category can legitimately have a negative total
              // (a refund posted this FY against an expense from a prior FY), and
              // dividing by a negative or zero denominator would produce
              // negative-width or NaN CSS. A negative-total row renders a 0-width
              // bar — "no share of this FY's spend" — rather than garbage.
              const denominator = Math.max(...top.map((r) => r.total), 0);
              const rest = sorted.slice(6);
              return (
                <div className="space-y-4">
                  {top.map((row, i) => {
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
                      + {reportCategoryName(rest[0])}{rest.length > 1 ? ` and ${rest.length - 1} more` : ''} · <INRDisplay amount={rest.reduce((s, r) => s + r.total, 0)} headline />
                    </p>
                  )}
                </div>
              );
            })()}
          </div>
        </section>
      </div>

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

/** Exact whole rupees ("₹14,26,800", "−₹41,90,722"), paise in the tooltip. */
function WholeINR({ amount }: { amount: number }) {
  return <span title={formatINR(amount)}>{amount < 0 ? '−' : ''}₹{formatINRWhole(Math.abs(amount))}</span>;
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
  const groups: Array<{ key: string; label: string; items: RecentTransaction[]; first: number }> = [];
  rows.forEach((tx, i) => {
    const key = istDayKey(tx.date);
    const last = groups[groups.length - 1];
    if (last?.key === key) last.items.push(tx);
    else groups.push({ key, label: dayGroupLabel(tx.date, now), items: [tx], first: i });
  });
  return (
    <div className="mt-3">
      {groups.map((g) => (
        <div key={g.key} className={cn(g.first >= PHONE_ROWS && 'max-md:hidden')}>
          <p className="pb-1 pt-3 text-xs font-semibold text-faint">{g.label}</p>
          <ul className="divide-y divide-border">
            {g.items.map((tx, j) => {
              const income = tx.type === 'INCOME';
              const transfer = tx.type === 'TRANSFER';
              return (
                <li key={tx.id} className={cn('flex items-center gap-3 py-3', g.first + j >= PHONE_ROWS && 'max-md:hidden')}>
                  <MerchantTile name={tx.description} type={tx.type} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{tx.description}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[tx.categoryName, tx.accountLabel].filter(Boolean).join(' · ') || '—'}
                    </p>
                  </div>
                  {showMember && tx.memberName && (
                    <span className="hidden w-20 truncate text-sm text-muted-foreground sm:block">{memberFirstName(tx.memberName)}</span>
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

/** While amounts are hidden, Home says so — otherwise "₹ ••••" everywhere reads like a fault. */
function HiddenAmountsNote() {
  const { hidden } = useHideAmounts();
  if (!hidden) return null;
  return (
    <div role="status" aria-labelledby="hidden-amounts-note" className="flex items-start gap-3 rounded-2xl bg-info/10 px-[18px] py-4 text-sm text-foreground">
      <EyeOff className="mt-px h-5 w-5 flex-none text-info-ink" aria-hidden="true" />
      <p>
        <strong id="hidden-amounts-note" className="font-semibold">Amounts are hidden.</strong>{' '}
        Percentages and names still show, so you can share your screen or hand the phone over.
        A form you open still shows the real figures. Tap the eye at the top of the page to bring them back.
      </p>
    </div>
  );
}
