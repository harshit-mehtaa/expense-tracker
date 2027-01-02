import { useState, useEffect, useId, useMemo, useRef, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Download, FileSpreadsheet, FileText, Scale, Landmark, Wallet } from 'lucide-react';
import { keepPreviousFYOf } from '@/lib/queryPlaceholders';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { PageHeader } from '@/components/shared/PageHeader';
import { FYSelect, fyShortLabel } from '@/components/shared/FYSelect';
import { StatTile } from '@/components/shared/StatTile';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { EmptyState } from '@/components/shared/EmptyState';
import { Rupees, compactRupees, signedPct } from '@/components/investments/parts';
import { Card, CardHead } from '@/components/ui/card';
import {
  MoneyInOutChart, NetWorthLine, BudgetRunningChart, LegendKey, CategoryBars, SavingsRateBars,
} from '@/components/reports/ReportCharts';
import { SpendingHeatmap, ShadeLegend } from '@/components/reports/SpendingHeatmap';
import { TrialBalancePanel, BalanceSheetPanel, IncomeSourcesPanel } from '@/components/reports/StatementPanels';
import { LinkedPayments } from '@/components/reports/LinkedPayments';
import { useFY } from '@/contexts/FYContext';
import { useAuth } from '@/contexts/AuthContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import {
  fetchProfitAndLoss, fetchDashboardSummary, fetchNetWorthHistory, fetchNetWorthStatement, fetchFlowBreakdown,
} from '@/api/dashboard';
import { fetchSpendingByMonth, fetchBudgets } from '@/api/reports';
import { downloadTransactionsCsv } from '@/api/transactions';
import api from '@/lib/api';
import { saveBlob } from '@/lib/download';
import { getFYFromDate } from '@/lib/financialYear';
import { formatINRShort } from '@/lib/indianFormat';
import { CHART_PALETTE } from '@/lib/chartUtils';
import { cn } from '@/lib/utils';
import {
  FY_MONTHS, FY_MONTHS_LONG, elapsedMonths, categorySeries, topWithOther, budgetRunningTotal,
  spendingByMember, categoryMonthCsv, budgetByCategory, type ReportCategory,
} from '@/lib/reportMaths';

/**
 * The old tab ids, still honoured as deep links (`/reports?tab=spending`): the page is
 * one scrolling report now, so "spending" scrolls to the category-by-month table and
 * the two statements open their READY-MADE REPORTS row.
 */
export const SPENDING_TAB_ID = 'spending';
const SPENDING_SECTION_ID = 'report-spending';

type StatementId = 'trialbalance' | 'balance' | 'income';
const TAB_TO_STATEMENT: Record<string, StatementId> = { trialbalance: 'trialbalance', networth: 'balance' };

/** "11 December": today in India, for the subtitle's date range. */
function todayLabel(now: Date): string {
  return now.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
}

export default function ReportsPage() {
  const { selectedFY, fyOptions } = useFY();
  const { user } = useAuth();
  const { isAdmin, viewUserId, setViewUserId, members, isMembersLoading } = useMemberSelector();
  const [searchParams, setSearchParams] = useSearchParams();
  const targetUserId = isAdmin ? viewUserId : undefined;

  const [compareFY, setCompareFY] = useState('');
  const effectiveCompareFY = compareFY === selectedFY ? '' : compareFY;
  useEffect(() => {
    if (compareFY === selectedFY) setCompareFY('');
  }, [compareFY, selectedFY]);
  const [openStatement, setOpenStatement] = useState<StatementId | null>(null);
  const [scrollToSpending, setScrollToSpending] = useState(false);
  const [busyExport, setBusyExport] = useState(false);

  // Deep link: /reports?tab=…&targetUserId=X (older Home links). `tab` is navigation, not
  // a permission, so a MEMBER following it still lands in the right place, on their own
  // data. `targetUserId` IS a scope change, so it is admin-only and must name a member in
  // the loaded list: a stale link to a removed member is ignored rather than sent.
  // Nothing here is decidable until both the user and the member list have loaded.
  //
  // Each link is handled once. React Router 7 runs the clearing navigation below in a
  // transition, so renders can commit while it is pending with the old `?tab=` still in
  // searchParams; re-handling it on each of those re-issued the navigation and setters,
  // which kept interrupting the transition — a render loop that never settled.
  const handledLink = useRef<string | null>(null);
  useEffect(() => {
    if (!user || isMembersLoading) return;
    const tab = searchParams.get('tab');
    const linkedUserId = searchParams.get('targetUserId');
    if (!tab && !linkedUserId) {
      handledLink.current = null;
      return;
    }
    const link = searchParams.toString();
    if (handledLink.current === link) return;
    handledLink.current = link;
    if (tab === SPENDING_TAB_ID) setScrollToSpending(true);
    if (tab && Object.prototype.hasOwnProperty.call(TAB_TO_STATEMENT, tab)) setOpenStatement(TAB_TO_STATEMENT[tab]);
    if (isAdmin && linkedUserId && members.some((m) => m.id === linkedUserId)) setViewUserId(linkedUserId);
    setSearchParams(new URLSearchParams(), { replace: true });
  }, [user, isAdmin, isMembersLoading, members, searchParams, setSearchParams, setViewUserId]);

  const { data: pnl, isLoading: isPnLLoading, isError: isPnLError, refetch: refetchPnL, isPlaceholderData: isPnLStale } = useQuery({
    queryKey: ['profit-and-loss', selectedFY, viewUserId],
    queryFn: () => fetchProfitAndLoss(selectedFY, targetUserId),
    // Changing the FY must not drop back to the full-page loader, which would unmount the
    // FY select mid-use; only within one member's scope, so figures never cross members.
    placeholderData: keepPreviousFYOf(viewUserId),
  });
  const pnlErrorId = useId();
  const compareErrorId = useId();
  const { data: comparePnl, isError: isCompareError, refetch: refetchCompare } = useQuery({
    queryKey: ['profit-and-loss', effectiveCompareFY, viewUserId],
    queryFn: () => fetchProfitAndLoss(effectiveCompareFY, targetUserId),
    enabled: effectiveCompareFY !== '',
  });
  // Under the 'report-spending' prefix so invalidateFinancialReports refreshes it with the rest.
  const {
    data: spendRows = [], isLoading: isSpendLoading, isError: isSpendError, refetch: refetchSpend,
  } = useQuery({
    queryKey: ['report-spending', 'by-month', selectedFY, viewUserId],
    queryFn: () => fetchSpendingByMonth(selectedFY, targetUserId),
  });
  const { data: categories = [] } = useQuery<ReportCategory[]>({
    queryKey: ['categories'],
    queryFn: () => api.get<{ data: ReportCategory[] }>('/categories').then((r) => r.data.data),
  });
  // Same key and fetch as Home, so the two never disagree about net worth.
  const { data: summary } = useQuery({
    queryKey: ['dashboard', 'summary', selectedFY, viewUserId],
    queryFn: () => fetchDashboardSummary(selectedFY, targetUserId),
  });
  const { data: budgets = [], isError: isBudgetsError, refetch: refetchBudgets } = useQuery({
    queryKey: ['budgets', 'list', viewUserId],
    queryFn: () => fetchBudgets(targetUserId),
  });
  // Snapshots are kept per signed-in person (GET /snapshots/net-worth has no scope), so
  // the history line is only honest when the page shows that person's own money.
  const ownScope = !isAdmin || (!!viewUserId && viewUserId === user?.id);
  const { data: history = [], isError: isHistoryError, refetch: refetchHistory } = useQuery({
    queryKey: ['net-worth-history'],
    queryFn: fetchNetWorthHistory,
    enabled: ownScope,
  });
  const { data: statement, isError: isStatementError, refetch: refetchStatement } = useQuery({
    queryKey: ['report-networth', viewUserId],
    queryFn: () => fetchNetWorthStatement(targetUserId),
    enabled: !ownScope,
  });

  // EMIs, premiums, advance tax and SIPs for the year: the committed outflows.
  const { data: flow } = useQuery({
    queryKey: ['dashboard', 'flow-breakdown', selectedFY, null, viewUserId ?? null],
    queryFn: () => fetchFlowBreakdown({ fy: selectedFY, targetUserId }),
  });

  const now = useMemo(() => new Date(), []);
  const months = elapsedMonths(selectedFY, now);
  const partialLast = months > 0 && months < 12 && getFYFromDate(now) === selectedFY;
  const series = useMemo(() => categorySeries(spendRows, categories), [spendRows, categories]);
  const running = useMemo(() => budgetRunningTotal(budgets, spendRows, months), [budgets, spendRows, months]);
  const byMember = useMemo(() => spendingByMember(spendRows), [spendRows]);
  const envelopes = useMemo(() => budgetByCategory(budgets, categories), [budgets, categories]);

  const spendingReady = !isSpendLoading && !isSpendError;
  useEffect(() => {
    if (!scrollToSpending || !spendingReady) return;
    document.getElementById(SPENDING_SECTION_ID)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    setScrollToSpending(false);
  }, [scrollToSpending, spendingReady]);

  if (isPnLLoading || (isAdmin && isMembersLoading)) {
    return (
      <div className="space-y-6">
        {/* The same shape as the loaded header's controls (a fragment, FY select first), so
            React keeps the one select element and a focused select stays focused. */}
        <PageHeader title="Reports" controls={<><FYSelect /></>} />
        <PageLoader />
      </div>
    );
  }

  const totals = pnl?.summary;
  const income = totals?.totalIncome ?? 0;
  const spending = totals?.totalExpense ?? 0;
  const saved = totals?.netSavings ?? 0;
  const monthsForAverage = Math.max(months, 1);
  const compareTotals = isCompareError ? undefined : comparePnl?.summary;
  const compareNote = (value: number | undefined) => (effectiveCompareFY && value !== undefined
    ? <>{fyShortLabel(effectiveCompareFY)}: <Rupees amount={value} /></>
    : null);
  const topIncome = [...(pnl?.incomeCategories ?? [])].sort((a, b) => b.total - a.total)[0];

  const fyStart = Number(selectedFY.slice(0, 4));
  const subtitle = months === 0
    ? `Financial year ${selectedFY.replace('-', '–')} · starts 1 April ${fyStart}`
    : `Financial year ${selectedFY.replace('-', '–')} · 1 April to ${partialLast ? todayLabel(now) : '31 March'}`;

  const moneyMonths = (pnl?.monthly ?? []).slice(0, months).map((m, i) => ({ month: FY_MONTHS[i], income: m.income, expense: m.expense }));
  const moneyIn = moneyMonths.reduce((s, m) => s + m.income, 0);
  const moneyOut = moneyMonths.reduce((s, m) => s + m.expense, 0);

  const bars = topWithOther(series, 8);
  const spentTotal = series.reduce((s, c) => s + c.total, 0);

  const fyHistory = history
    .filter((s) => getFYFromDate(new Date(s.snapshotDate)) === selectedFY && s.netWorth != null)
    .map((s) => ({
      label: new Date(s.snapshotDate).toLocaleDateString('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' }),
      value: Number(s.netWorth),
    }));
  const historyChange = fyHistory.length > 1 ? fyHistory[fyHistory.length - 1].value - fyHistory[0].value : null;

  const memberTotal = byMember.reduce((s, m) => s + m.total, 0);
  const showMembers = isAdmin && !viewUserId && byMember.length > 0;

  async function exportTransactions() {
    setBusyExport(true);
    try {
      await downloadTransactionsCsv(selectedFY, targetUserId);
    } catch {
      // The api interceptor has already shown the error as a toast.
    } finally {
      setBusyExport(false);
    }
  }
  function exportCategoryMonths() {
    saveBlob(new Blob([categoryMonthCsv(series, months)], { type: 'text/csv' }), `category-by-month-${selectedFY}.csv`);
  }

  const committed = flow ? flow.premiums + (flow.advanceTax ?? 0) : undefined;
  const lastMonth = months > 0 ? FY_MONTHS_LONG[months - 1] : 'March';

  return (
    <div className="space-y-5">
      <PageHeader
        subtitle={subtitle}
        title="Reports"
        controls={(
          <>
            <FYSelect />
            {/* Puts another FY's figure under each tile; "Nothing" takes it away. */}
            <label className="relative flex h-11 items-center rounded-xl border border-border bg-card px-3.5 text-sm">
              <span className="text-muted-foreground">Compare with</span>
              <select
                value={effectiveCompareFY}
                onChange={(e) => setCompareFY(e.target.value)}
                className="cursor-pointer appearance-none bg-transparent pl-2 pr-6 font-semibold focus:outline-none"
              >
                <option value="">Nothing</option>
                {fyOptions.filter((fy) => fy !== selectedFY).map((fy) => <option key={fy} value={fy}>{fyShortLabel(fy)}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 h-4 w-4 text-muted-foreground transition-transform duration-150" aria-hidden="true" />
            </label>
            {/* The FY's transactions, the only export the server has; there is no PDF. */}
            <button
              type="button"
              onClick={exportTransactions}
              disabled={busyExport}
              aria-label={`Export FY ${selectedFY} transactions as CSV`}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold hover:border-border-strong disabled:opacity-60"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {busyExport ? 'Exporting…' : 'Export CSV'}
            </button>
          </>
        )}
      />

      {isPnLError ? (
        <div role="alert" className="rounded-2xl border border-danger/30 bg-danger/5 p-8 text-center space-y-3">
          <p id={pnlErrorId} className="text-sm font-medium text-danger-ink">Failed to load this year&apos;s income and spending</p>
          <p className="text-xs text-muted-foreground">Check that the backend is running and try again.</p>
          <button type="button" onClick={() => refetchPnL()} aria-describedby={pnlErrorId} className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
            Retry
          </button>
        </div>
      ) : (
        // Last FY's figures stay up while a newly picked FY loads, dimmed and marked busy.
        <div aria-busy={isPnLStale || undefined} className={cn('space-y-5 transition-opacity', isPnLStale && 'opacity-50')}>
          {effectiveCompareFY && isCompareError && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm">
              <p id={compareErrorId} className="font-medium text-danger-ink">
                Failed to load {fyShortLabel(effectiveCompareFY)} for comparison.
              </p>
              <button
                type="button"
                onClick={() => { void refetchCompare(); }}
                aria-describedby={compareErrorId}
                className="rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
              >
                Retry
              </button>
            </div>
          )}
          <section aria-label="Year at a glance" className="sig-bento-strip grid grid-cols-2 gap-x-4 gap-y-4 md:grid-cols-3 xl:grid-cols-6 xl:gap-0 [&>*]:min-w-0">
            <StatTile
              label="Income" value={<span className="text-success-ink">{compactRupees(income)}</span>}
              note={compareNote(compareTotals?.totalIncome) ?? (topIncome && income > 0
                ? `${topIncome.categoryName} is ${Math.round((topIncome.total / income) * 100)}% of it`
                : 'Nothing received yet')}
            />
            <StatTile
              label="Spending" value={<span className="text-warning-ink">{compactRupees(spending)}</span>}
              note={compareNote(compareTotals?.totalExpense) ?? <>{compactRupees(spending / monthsForAverage)} a month</>}
            />
            <StatTile label="EMIs" value={flow ? compactRupees(flow.emi) : '—'} note="Loan EMIs, less prepayments" />
            <StatTile
              label="Premiums and tax" value={committed === undefined ? '—' : compactRupees(committed)}
              note="Insurance premiums and advance tax"
            />
            <StatTile
              label="Invested"
              value={flow ? compactRupees(flow.sipInvested + flow.assetInvested) : '—'}
              note={(flow?.assetReturned ?? 0) > 0
                ? `${compactRupees(flow!.assetReturned!)} returned from holdings`
                : 'SIPs and linked holdings'}
            />
            {summary?.netWorthChange !== undefined ? (
              <StatTile
                label="Net worth change"
                value={<span className={summary.netWorthChange >= 0 ? 'text-success-ink' : 'text-danger-ink'}>{summary.netWorthChange >= 0 ? '+' : '−'}{compactRupees(Math.abs(summary.netWorthChange))}</span>}
                note={`${signedPct(summary.netWorthChangePct ?? 0)} since 1 April`}
              />
            ) : (
              <StatTile
                label="Net worth" value={summary ? compactRupees(summary.netWorth) : '—'}
                note="No 1 April figure to compare with yet"
              />
            )}
          </section>

          <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
            <Card role="region" aria-labelledby="report-money" className="p-5 sm:p-6">
              <CardHead
                id="report-money"
                title="Money in and out"
                sub={months > 0 ? `By month, April to ${lastMonth}` : 'By month'}
                action={(
                  <span className="flex flex-wrap gap-3">
                    <LegendKey color={CHART_PALETTE.income} label="In" />
                    <LegendKey color={CHART_PALETTE.expense} label="Out" />
                  </span>
                )}
              />
              {moneyMonths.some((m) => m.income > 0 || m.expense > 0) ? (
                <div className="mt-5 space-y-3">
                  <MoneyInOutChart
                    months={moneyMonths}
                    partialLast={partialLast}
                    showSaved={false}
                    height={220}
                    summary={`Monthly money in and out, April to ${lastMonth}: ${formatINRShort(moneyIn)} in, ${formatINRShort(moneyOut)} out.`}
                  />
                  {partialLast && <p className="text-[12.5px] text-muted-foreground">* {lastMonth} is month to date.</p>}
                </div>
              ) : (
                <p className="mt-5 py-10 text-center text-sm text-muted-foreground">No income or spending recorded for this financial year</p>
              )}
            </Card>

            <Card role="region" aria-labelledby="report-where" className="p-5 sm:p-6">
              <CardHead
                id="report-where"
                title="Where spending went"
                sub={spentTotal > 0 ? <><Rupees amount={spentTotal} /> across categories this FY</> : 'By category, this FY'}
              />
              <div className="mt-4">
                {isSpendError ? (
                  <SectionRetry title="Failed to load spending" onRetry={() => refetchSpend()} />
                ) : isSpendLoading ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">Loading spending…</p>
                ) : bars.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">No spending recorded for this financial year</p>
                ) : (
                  <CategoryBars series={bars} />
                )}
              </div>
            </Card>

            <Card role="region" aria-labelledby="report-networth" className="p-5 sm:p-6">
              <CardHead
                id="report-networth"
                title="Net worth"
                sub={ownScope ? 'Month ends this financial year' : 'Today'}
                action={ownScope && !isHistoryError && historyChange !== null ? (
                  <span className={cn('text-sm font-semibold', historyChange >= 0 ? 'text-success-ink' : 'text-danger-ink')}>
                    <Rupees amount={historyChange} signed /> this FY
                  </span>
                ) : undefined}
              />
              <div className="mt-5">
                {ownScope ? (
                  isHistoryError ? (
                    <SectionRetry title="Failed to load net worth history" onRetry={() => refetchHistory()} />
                  ) : fyHistory.length > 1 ? (
                    <NetWorthLine
                      points={fyHistory}
                      summary={`Net worth by month this financial year, from ${formatINRShort(fyHistory[0].value)} to ${formatINRShort(fyHistory[fyHistory.length - 1].value)}.`}
                    />
                  ) : (
                    <p className="py-10 text-center text-sm text-muted-foreground">
                      A point is saved each month you open Home. The line appears once this year has two.
                    </p>
                  )
                ) : isStatementError ? (
                  <SectionRetry title="Failed to load net worth" onRetry={() => refetchStatement()} />
                ) : (
                  <div className="space-y-2 py-4">
                    <p className="font-display text-3xl font-bold">{statement ? <Rupees amount={statement.netWorth} /> : '—'}</p>
                    <p className="text-sm text-muted-foreground">
                      Today, assets less loans and card dues. Month-by-month history is kept for each person&apos;s own
                      money, so it shows when Showing is set to you.
                    </p>
                  </div>
                )}
              </div>
            </Card>

            <Card role="region" aria-labelledby="report-savings" className="p-5 sm:p-6">
              <CardHead id="report-savings" title="Savings rate" sub="Share of income kept each month" />
              <div className="mt-5">
                {moneyMonths.some((m) => m.income > 0) ? (
                  <>
                    <SavingsRateBars months={moneyMonths} partialLast={partialLast} />
                    <p className="mt-3 text-[12.5px] text-muted-foreground">
                      {income > 0
                        ? `${((saved / income) * 100).toFixed(1)}% of the year's income kept so far.`
                        : 'No income recorded yet.'}
                      {partialLast && ` ${lastMonth} is so far.`}
                    </p>
                  </>
                ) : (
                  <p className="py-10 text-center text-sm text-muted-foreground">No income recorded for this financial year</p>
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      <Card
        role="region"
        id={SPENDING_SECTION_ID}
        aria-labelledby="report-heatmap"
        className="scroll-mt-6 p-5 sm:p-6"
      >
        <CardHead
          id="report-heatmap"
          title="Category by month"
          sub={envelopes.size > 0
            ? 'Shading shows how much of each budget was used. Red cells went over; categories without a budget are not shaded. In ₹ thousands.'
            : "Darker cells are a category's bigger months. In ₹ thousands."}
        />
        {envelopes.size > 0 && <div className="mt-3"><ShadeLegend /></div>}
        <div className="mt-4">
          {isSpendError ? (
            <SectionRetry title="Failed to load spending" onRetry={() => refetchSpend()} />
          ) : isSpendLoading ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Loading spending…</p>
          ) : series.length === 0 || months === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No spending recorded for this financial year</p>
          ) : (
            <SpendingHeatmap series={series} months={months} partialLast={partialLast} budgets={envelopes} />
          )}
        </div>
      </Card>

      <div className={cn('grid gap-5 [&>*]:min-w-0', showMembers && 'xl:grid-cols-[1.4fr_1fr]')}>
        <Card role="region" aria-labelledby="report-budget" className="p-5 sm:p-6">
          <CardHead
            id="report-budget"
            title="Spending vs budget, running total"
            action={!isSpendError && !isBudgetsError && running ? (
            <span className="flex flex-wrap gap-4">
              <LegendKey color={CHART_PALETTE.expense} label="Spent" line />
              <LegendKey color="hsl(var(--muted-foreground))" label="Budget pace" line dashed />
            </span>
            ) : undefined}
          />
          <div className="mt-5">
            {isSpendError || isBudgetsError ? (
              <SectionRetry
                title="Failed to load spending vs budget"
                onRetry={() => {
                  if (isSpendError) void refetchSpend();
                  if (isBudgetsError) void refetchBudgets();
                }}
              />
            ) : running ? (
              <BudgetVsPace spent={running.spent} pace={running.pace} />
            ) : (
              <EmptyState
                icon={Wallet}
                title={months === 0 ? 'This financial year has not started' : 'No budgets to measure against'}
                description="Set budgets on the Budgets page and this tracks spending in those categories against their pace."
              />
            )}
          </div>
        </Card>

        {showMembers && (
          <Card role="region" aria-labelledby="report-members" className="p-5 sm:p-6">
            <CardHead id="report-members" title="By family member" sub="Share of this FY's spending" />
            <ul className="mt-5 space-y-5">
              {byMember.map((m) => {
                const member = members.find((x) => x.id === m.userId);
                const name = member?.name ?? 'A former member';
                const pct = memberTotal > 0 ? Math.round((m.total / memberTotal) * 100) : 0;
                return (
                  <li key={m.userId} className="space-y-2">
                    <div className="flex items-center gap-3 text-sm">
                      <MemberAvatar name={name} color={member?.colorTag} />
                      <span className="min-w-0 flex-1 truncate font-semibold">{name}</span>
                      <Rupees amount={m.total} className="font-bold" />
                      <span className="w-10 text-right text-xs text-muted-foreground tabular-nums">{pct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-track" aria-hidden="true">
                      <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(pct, 1)}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </div>

      <LinkedPayments fy={selectedFY} fyLabel={fyShortLabel(selectedFY)} targetUserId={targetUserId} viewUserId={viewUserId} />

      <Card role="region" aria-labelledby="report-ready" className="p-5 sm:p-6">
        <CardHead id="report-ready" title="Ready-made reports" sub="Download or open a statement" />
        <ul className="mt-4 divide-y divide-border">
          <ReadyRow
            icon={FileSpreadsheet}
            title="Category by month"
            detail="CSV · the table above"
            action={(
              <IconButton label="Download category by month as CSV" onClick={exportCategoryMonths} disabled={series.length === 0}>
                <Download className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            )}
          />
          <ReadyRow
            icon={FileText}
            title={`Every transaction, ${fyShortLabel(selectedFY)}`}
            detail="CSV · date, account, category, amount"
            action={(
              <IconButton label={`Download FY ${selectedFY} transactions as CSV`} onClick={exportTransactions} disabled={busyExport}>
                <Download className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            )}
          />
          {([
            { id: 'trialbalance', icon: Scale, title: 'Trial balance', detail: 'Income and expense accounts, debits against credits' },
            { id: 'balance', icon: Landmark, title: 'Balance sheet', detail: 'What is owned and owed today, item by item' },
            { id: 'income', icon: Wallet, title: 'Income by source', detail: "Where this year's income came from" },
          ] as const).map((row) => {
            const open = openStatement === row.id;
            const panelId = `ready-${row.id}`;
            return (
              <ReadyRow
                key={row.id}
                icon={row.icon}
                title={row.title}
                detail={row.detail}
                action={(
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={() => setOpenStatement(open ? null : row.id)}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border px-3.5 text-sm font-semibold hover:border-border-strong"
                  >
                    {open ? 'Hide' : 'View'}{' '}
                    <span className="sr-only">{row.title.toLowerCase()}</span>
                    <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
                  </button>
                )}
              >
                {open && (
                  <div id={panelId} className="pb-2 pt-4">
                    {row.id === 'trialbalance' && <TrialBalancePanel fy={selectedFY} targetUserId={targetUserId} />}
                    {row.id === 'balance' && <BalanceSheetPanel targetUserId={targetUserId} />}
                    {row.id === 'income' && <IncomeSourcesPanel categories={pnl?.incomeCategories ?? []} />}
                  </div>
                )}
              </ReadyRow>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}

function SectionRetry({ title, onRetry }: { title: string; onRetry: () => void }) {
  const titleId = useId();
  return (
    <div role="alert" className="rounded-2xl border border-danger/30 bg-danger/5 p-6 text-center space-y-3">
      <p id={titleId} className="text-sm font-medium text-danger-ink">{title}</p>
      <p className="text-xs text-muted-foreground">Check that the backend is running and try again.</p>
      <button type="button" onClick={onRetry} aria-describedby={titleId} className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
        Retry
      </button>
    </div>
  );
}

/** The running-total chart and its verdict: how far over or under the budget's pace. */
function BudgetVsPace({ spent, pace }: { spent: number[]; pace: number[] }) {
  const last = spent.length - 1;
  const gap = spent[last] - pace[last];
  const month = FY_MONTHS_LONG[last];
  return (
    <div className="space-y-3">
      <p className={cn('text-sm font-semibold', gap > 0 ? 'text-danger-ink' : 'text-success-ink')}>
        <Rupees amount={Math.abs(gap)} /> {gap > 0 ? 'over' : 'under'} pace by the end of {month}
      </p>
      <BudgetRunningChart
        spent={spent}
        pace={pace}
        summary={`Spending in budgeted categories reached ${formatINRShort(spent[last])} by ${month}, against a budget pace of ${formatINRShort(pace[last])}.`}
      />
      <p className="text-sm text-muted-foreground">
        Counts spending only where a budget is set, for the person it is set for. Quarterly and yearly budgets are spread evenly over their months.
      </p>
    </div>
  );
}

function ReadyRow({ icon: Icon, title, detail, action, children }: {
  icon: typeof Download;
  title: string;
  detail: string;
  action: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="py-4">
      <div className="flex items-center gap-4">
        <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-primary-text">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{title}</p>
          <p className="text-xs text-muted-foreground">{detail}</p>
        </div>
        {action}
      </div>
      {children}
    </li>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border hover:border-border-strong disabled:opacity-50"
    >
      {children}
    </button>
  );
}
