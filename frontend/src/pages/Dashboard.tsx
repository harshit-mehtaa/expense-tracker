import { useQuery } from '@tanstack/react-query';
import { keepPreviousFYOf } from '@/lib/queryPlaceholders';
import { toDateInputValue } from '@/lib/dateFormat';
import { EyeOff } from 'lucide-react';
import { useFY } from '@/contexts/FYContext';
import { getCurrentFY } from '@/lib/financialYear';
import { fetchDashboardSummary, fetchCashflow, fetchUpcomingAlerts, fetchNetWorthStatement, fetchNetWorthTrend, fetchFamilyOverview, type CashflowMonth, type UpcomingAlert } from '@/api/dashboard';
import { loansApi } from '@/api/loans';
import { useAuth } from '@/contexts/AuthContext';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { formatINRShort, formatINRHeadline } from '@/lib/indianFormat';
import { fetchRecentTransactions } from '@/api/transactions';
import { firstName as memberFirstName } from '@/lib/memberAvatar';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
import { HomeLoading } from '@/components/home/HomeLoading';
import { FYSelect } from '@/components/shared/FYSelect';
import { SearchField } from '@/components/shared/SearchField';
import {
  assetClassSlices,
  formatLongDate,
  fyMonths,
  fyProgress,
  fyTaxDates,
  greeting,
  monthDay,
  monthName,
  monthPaceNote,
  monthPacing,
  monthlyBudgetTotal,
} from '@/lib/homeMetrics';
import { cn } from '@/lib/utils';
import { useBudgetsVsActuals, type BudgetActualItem } from '@/hooks/useBudgetsVsActuals';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { Link, useNavigate } from 'react-router-dom';
import api from '@/lib/api';
import { isNewFamily, type WelcomeAccount } from '@/lib/welcomeSteps';
import { useNetWorthSnapshots } from '@/components/home/useNetWorthSnapshots';
import { WelcomeHome } from '@/components/home/WelcomeHome';
import { MemberHome } from '@/components/home/MemberHome';
import { alertsQueryKey } from '@/lib/alertMeta';
import { CardHead } from '@/components/ui/card';
import { HomeCard, CardLink } from '@/components/home/homeParts';
import { NetWorthCard, owedLines } from '@/components/home/NetWorthCard';
import { BudgetCard, monthlyEnvelopes } from '@/components/home/BudgetCard';
import { CashFlowCard } from '@/components/home/CashFlowCard';
import { Next30Card } from '@/components/home/Next30Card';
import { RecentCard } from '@/components/home/RecentCard';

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
  RECURRING_INCOME: 'Recurring income',
  RECURRING_EXPENSE: 'Recurring payment',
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
  if (!user) return <HomeLoading />;
  if (user.role === 'MEMBER') return <MemberHome />;
  return <AdminDashboard />;
}

function AdminDashboard() {
  const { user } = useAuth();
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
  if (accounts.isLoading || anyTransaction.isLoading) return <HomeLoading name={user?.name} />;
  // A failed check shows the dashboard: better than a checklist over real data.
  if (accounts.data && anyTransaction.data !== undefined && isNewFamily(accounts.data, anyTransaction.data)) {
    return <WelcomeHome accounts={accounts.data} />;
  }
  return <AdminHome />;
}

function AdminHome() {
  const { selectedFY } = useFY();
  const { user } = useAuth();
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
    queryKey: alertsQueryKey(viewUserId),
    queryFn: () => fetchUpcomingAlerts(viewUserId),
  });

  const { data: budgetActuals } = useBudgetsVsActuals(selectedFY, viewUserId);

  // What the family owns, by class, for the net-worth bar. Shared with Reports' Net worth tab.
  const { data: statement } = useQuery({
    queryKey: ['report-networth', viewUserId],
    queryFn: () => fetchNetWorthStatement(isAdmin ? viewUserId : undefined),
  });

  // The month-start and FY-start deltas and the FY line (snapshots, carried forward).
  const { data: trend } = useQuery({
    queryKey: ['dashboard', 'net-worth-trend', selectedFY, viewUserId],
    queryFn: () => fetchNetWorthTrend(selectedFY, viewUserId),
  });

  // Each loan for "What you owe": the Loans page's key, so the two share one fetch.
  const { data: loans } = useQuery({
    queryKey: ['loans', viewUserId],
    queryFn: () => loansApi.getAll(viewUserId),
  });

  const nowForMonth = new Date();
  const fyMonthList = fyMonths(selectedFY, nowForMonth);
  const thisMonth = fyMonthList.find((m) => m.state === 'current');
  const lastMonth = thisMonth ? fyMonthList[fyMonthList.indexOf(thisMonth) - 1] : undefined;
  const lastMonthParam = lastMonth ? `${lastMonth.year}-${String(lastMonth.monthIndex).padStart(2, '0')}` : undefined;
  // Last month's envelopes, for the overspend banner. A 5th key part under the budgets
  // page's ['budgets', 'vs-actuals', fy, user], so every budgets invalidation refreshes it.
  const { data: lastMonthBudgets } = useQuery({
    queryKey: ['budgets', 'vs-actuals', selectedFY, viewUserId, lastMonthParam],
    queryFn: () => api.get<{ data: BudgetActualItem[] }>('/budgets/vs-actuals', {
      params: { fy: selectedFY, month: lastMonthParam, ...(viewUserId ? { targetUserId: viewUserId } : {}) },
    }).then((r) => r.data.data),
    enabled: !!lastMonthParam,
  });

  // "Spent by": each member's spending this month. Admin-only route, family-wide only.
  const { data: family } = useQuery({
    queryKey: ['dashboard', 'family-overview', selectedFY],
    queryFn: () => fetchFamilyOverview(selectedFY),
    enabled: isViewingFamilyWide && !!thisMonth,
  });

  const { data: recent, isError: recentError } = useQuery({
    queryKey: ['dashboard', 'recent', selectedFY, viewUserId],
    queryFn: () => fetchRecentTransactions(selectedFY, viewUserId, 8),
  });

  // Records this month's snapshot for the line (it is what fills the trend in).
  useNetWorthSnapshots();

  if (summaryLoading || (isAdmin && isMembersLoading)) return <HomeLoading name={user?.name} />;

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
  const today = monthDay(now);
  const envelopes = monthlyEnvelopes(budgetActuals ?? []);
  const overLastMonth = lastMonth ? monthlyEnvelopes(lastMonthBudgets ?? []).filter((e) => e.spent > e.budget) : [];
  const lastMonthOver = lastMonth && overLastMonth.length > 0
    ? { monthIndex: lastMonth.monthIndex, names: overLastMonth.map((e) => e.name), by: overLastMonth.reduce((t, e) => t + e.spent - e.budget, 0) }
    : null;
  const familyRow = currentMonth ? family?.chartData.find((r) => r.month === currentMonth.label) : undefined;
  const spentBy = isViewingFamilyWide && family && familyRow
    ? family.members
      .map((m) => ({ id: m.id, name: memberFirstName(m.name), color: m.colorTag, amount: Number(familyRow[m.id] ?? 0) }))
      .filter((m) => m.amount > 0)
    : null;
  const owed = owedLines(loans ?? [], {
    debt: Number(statement?.creditCardDebt ?? 0),
    count: Array.isArray(statement?.creditCardAccounts) ? statement.creditCardAccounts.length : 0,
  });

  const netWorth = summary?.netWorth ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        subtitle={<>{formatLongDate(now)} · FY {selectedFY}{monthOfFY ? `, month ${monthOfFY} of 12` : ''}</>}
        // A phone drops the name so the title stays on one row; the heading's name keeps it
        // on every screen.
        title={<>{greeting(now)}{firstName && <span className="hidden sm:inline">, {firstName}</span>}.</>}
        titleLabel={`${greeting(now)}${firstName ? `, ${firstName}` : ''}.`}
        // A phone hides the year for the current one; another year stays in view so the
        // page never shows last year's figures without saying so.
        controls={<>
          <SearchField compact className="hidden md:inline-flex" />
          <FYSelect className={selectedFY === getCurrentFY() ? 'hidden md:flex' : 'flex'} />
        </>}
        // Always available, even family-wide (Transactions decides whose row it is). A phone
        // has the tab bar's Quick add instead.
        action={<HeaderAction label="Add transaction" to="/transactions?add=1" className="hidden md:inline-flex" />}
      />

      <HiddenAmountsNote />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div aria-busy={summaryStale || undefined} className={cn('grid min-w-0 gap-5 transition-opacity xl:col-span-12 xl:grid-cols-12', summaryStale && 'opacity-50')}>
          <NetWorthCard
            title={isViewingFamilyWide ? 'Family net worth' : 'Net worth'}
            netWorth={netWorth}
            slices={slices}
            totalAssets={summary?.totalAssets ?? 0}
            totalOwed={summary?.totalLiabilities ?? 0}
            owed={owed}
            trend={trend}
          />
          {currentMonth && monthBudget > 0 ? (
            <BudgetCard
              monthIndex={currentMonth.monthIndex}
              spent={monthSpent}
              budget={monthBudget}
              left={pacing.left}
              perDay={pacing.perDay}
              daysLeft={pacing.daysLeft}
              day={today.day}
              daysInMonth={today.daysInMonth}
              scopeLabel={isViewingFamilyWide ? 'Family envelopes' : 'Envelopes'}
              envelopes={envelopes}
              spentBy={spentBy}
              lastMonthOver={lastMonthOver}
            />
          ) : (
            <HomeCard labelledBy="home-month" className="xl:col-span-4">
              <CardHead
                id="home-month"
                title={currentMonth ? `${monthName(currentMonth.monthIndex)} so far` : 'This month'}
                action={<CardLink to="/budgets">Budgets</CardLink>}
              />
              {!currentMonth ? (
                <p className="mt-4 text-sm text-muted-foreground">
                  FY {selectedFY} is not the current financial year. Switch to the current one to see how this month is pacing.
                </p>
              ) : (
                <>
                  <p className="figure mt-5 text-[2rem] leading-none"><INRDisplay amount={monthSpent} headline /></p>
                  <p className="mt-1.5 text-sm text-muted-foreground">spent this month</p>
                  {paceNote && <p className="mt-3 text-[13px] text-muted-foreground">{paceNote}</p>}
                  <p className="mt-6 text-sm text-muted-foreground">
                    <Link to="/budgets" className="font-semibold text-primary-text hover:underline">Set a budget</Link>{' '}
                    to see what is left and a per-day pace.
                  </p>
                </>
              )}
            </HomeCard>
          )}
        </div>

        <div className="min-w-0 xl:col-span-12">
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
        </div>

        <CashFlowCard
          months={elapsedCashflow}
          totalIn={summary?.totalIncome ?? 0}
          totalOut={summary?.totalExpense ?? 0}
          sub={`${isCurrentFY ? `April to ${currentMonth ? monthName(currentMonth.monthIndex) : 'March'}` : `FY ${selectedFY}`}, ${isViewingFamilyWide ? 'whole family' : 'this member'}`}
          loading={cashflowLoading}
          currentKey={currentMonth ? `${currentMonth.year}-${currentMonth.monthIndex}` : null}
          onShowMonth={(m) => handleCashflowClick({ activePayload: [{ payload: m }] }, navigate)}
        />
        <Next30Card alerts={alerts} kind={ALERT_KIND} now={now} />
        <RecentCard rows={recent} isError={recentError} sub={isViewingFamilyWide ? 'Everyone, newest first' : 'Newest first'} />
      </div>
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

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
