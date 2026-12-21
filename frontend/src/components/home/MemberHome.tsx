import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
import { HomeLoading } from './HomeLoading';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { fetchCashflow, fetchNetWorthStatement, fetchSpendingByCategory, fetchUpcomingAlerts } from '@/api/dashboard';
import { CHART_PALETTE, reportCategoryName } from '@/lib/chartUtils';
import { alertsQueryKey } from '@/lib/alertMeta';
import { getCurrentFY } from '@/lib/financialYear';
import { dateTile, formatLongDate, fyMonths, monthName } from '@/lib/homeMetrics';
import { formatINR, formatINRWhole } from '@/lib/indianFormat';
import { netWorthLines } from '@/lib/memberNetWorth';
import { cn } from '@/lib/utils';
import { useNetWorthSnapshots } from './useNetWorthSnapshots';
import { CardError } from './homeParts';

/**
 * What the server refuses a Member, so the list can't promise more than it does:
 * resolveTargetUserId ignores a member's targetUserId (other members' money), and
 * /admin/* (people, passwords, audit log, backup) is requireAdmin, as is
 * PUT /investments/exchange-rates.
 */
const MEMBER_LIMITS = [
  'See other members’ own accounts and spending',
  'Add people, change roles or reset passwords',
  'Download a backup or read the audit log',
  'Set currency exchange rates',
];

const CATEGORY_ROWS = 5;
const UPCOMING_ROWS = 6;

/** Exact whole rupees ("₹14,26,800", "−₹41,90,722"), paise in the tooltip. */
function WholeINR({ amount, className }: { amount: number; className?: string }) {
  return <span title={formatINR(amount)} className={className}>{amount < 0 ? '−' : ''}₹{formatINRWhole(Math.abs(amount))}</span>;
}

/**
 * Home for a MEMBER. Everything on it is already scoped to them by the server: their own
 * accounts and assets, plus loans and property they co-own at their share. The keys are
 * the admin Home's with no member picked, so the same invalidations refresh it.
 */
export function MemberHome() {
  const now = new Date();
  const fy = getCurrentFY();
  const thisMonth = fyMonths(fy, now).find((m) => m.state === 'current');
  const monthParam = thisMonth ? `${thisMonth.year}-${String(thisMonth.monthIndex).padStart(2, '0')}` : undefined;

  useNetWorthSnapshots();
  const { data: statement, isLoading, isError: statementError, refetch: refetchStatement } = useQuery({
    queryKey: ['report-networth', undefined],
    queryFn: () => fetchNetWorthStatement(),
  });
  const { data: cashflow, isError: cashflowError, refetch: refetchCashflow } = useQuery({
    queryKey: ['dashboard', 'cashflow', fy, undefined],
    queryFn: () => fetchCashflow(fy),
  });
  const { data: spending = [], isError: spendingError, refetch: refetchSpending } = useQuery({
    queryKey: ['report-spending', fy, undefined, monthParam],
    queryFn: () => fetchSpendingByCategory(fy, undefined, monthParam),
    enabled: !!monthParam,
  });
  const { data: alerts, isError: alertsError, refetch: refetchAlerts } = useQuery({
    queryKey: alertsQueryKey(undefined),
    queryFn: () => fetchUpcomingAlerts(),
  });

  if (isLoading) return <HomeLoading />;

  const lines = netWorthLines(statement);
  const netWorth = Number(statement?.netWorth ?? 0);
  const monthSpent = thisMonth
    ? Number(cashflow?.find((c) => c.year === thisMonth.year && c.monthIndex === thisMonth.monthIndex)?.expense ?? 0)
    : 0;
  const topCategories = [...spending].sort((a, b) => b.total - a.total).slice(0, CATEGORY_ROWS);
  const maxCategory = Math.max(0, ...topCategories.map((c) => c.total));

  return (
    <div className="space-y-5">
      <PageHeader
        subtitle={<>{formatLongDate(now)} · signed in as a Member</>}
        title="Home"
        action={<HeaderAction label="Add transaction" to="/transactions?add=1" className="hidden md:inline-flex" />}
      />

      {/* "Shared" in the design is co-ownership here: the only thing members share. The
          admin isn't named: /users/members doesn't say who the admin is. */}
      <div role="note" className="flex items-start gap-3 rounded-2xl bg-primary/[0.08] px-5 py-4 text-sm">
        <Lock className="mt-0.5 h-[18px] w-[18px] shrink-0 text-primary-text" strokeWidth={1.9} aria-hidden="true" />
        <p>
          <span className="font-semibold">You see your own money, plus loans and property you co-own.</span>{' '}
          A family admin sees everyone’s; other members’ own accounts don’t appear here.
        </p>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section data-card="" aria-labelledby="member-net-worth" className="min-w-0 rounded-3xl border border-border bg-card p-6 md:p-7">
          <div className="flex items-center justify-between gap-3">
            <h2 id="member-net-worth" className="card-title">My net worth</h2>
            <Link to="/reports" className="text-sm font-semibold text-primary-text hover:underline">Details</Link>
          </div>
          {statementError ? (
            <CardError message="Unable to load your net worth." onRetry={() => { void refetchStatement(); }} />
          ) : (
            <>
              <p className="mt-4 font-display text-[2.25rem] font-semibold leading-none tracking-[-0.045em] sm:text-[3rem]">
                <WholeINR amount={netWorth} />
              </p>
              <p className="mt-4 text-sm text-muted-foreground">
                Your accounts, deposits, investments and assets, less what you owe. Co-owned property and loans count at your share.
              </p>
              {lines.length === 0 ? (
                <p className="mt-5 text-sm text-muted-foreground">
                  Nothing in your name yet. <Link to="/accounts" className="font-semibold text-primary-text hover:underline">Add an account</Link> to start.
                </p>
              ) : (
                <ul aria-label="What makes up your net worth" className="mt-5 divide-y divide-border border-t border-border">
                  {lines.map((l) => (
                    <li key={l.key} className="flex items-center justify-between gap-4 py-3.5 text-sm">
                      <span className="min-w-0 truncate">{l.label}</span>
                      <WholeINR amount={l.amount} className={cn('shrink-0 font-bold tabular-nums', l.amount < 0 && 'text-danger-ink')} />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>

        <section data-card="" aria-labelledby="member-month" className="min-w-0 rounded-3xl border border-border bg-card p-6 md:p-7">
          <h2 id="member-month" className="card-title">{thisMonth ? `${monthName(thisMonth.monthIndex)} so far` : 'This month'}</h2>
          {cashflowError ? (
            <CardError message="Unable to load this month’s spending." onRetry={() => { void refetchCashflow(); }} />
          ) : (
            <>
              <p className="figure mt-4 text-[2rem] leading-none"><INRDisplay amount={monthSpent} headline /></p>
              <p className="mt-2 text-sm text-muted-foreground">spent by you this month</p>
            </>
          )}
          <div className="mt-5">
            {spendingError ? (
              <CardError message="Unable to load spending data." onRetry={() => { void refetchSpending(); }} className="mt-0" />
            ) : topCategories.length === 0 ? (
              <p className="text-sm text-muted-foreground">No spending recorded this month yet.</p>
            ) : (
              <ul className="space-y-4" aria-label="Spending by category">
                {topCategories.map((row, i) => {
                  const color = CHART_PALETTE.categorical[i % CHART_PALETTE.categorical.length];
                  const width = maxCategory > 0 ? (Math.max(0, row.total) / maxCategory) * 100 : 0;
                  return (
                    <li key={row.categoryId ?? `uncategorized-${i}`}>
                      <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} aria-hidden="true" />
                          <span className="truncate">{reportCategoryName(row)}</span>
                        </span>
                        <INRDisplay amount={row.total} headline className="font-bold" />
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-track" aria-hidden="true">
                        <div className="h-full rounded-full" style={{ width: `${width}%`, backgroundColor: color }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <section data-card="" aria-labelledby="member-upcoming" className="min-w-0 rounded-3xl border border-border bg-card p-6 md:p-7">
          <div className="flex items-center justify-between gap-3">
            <h2 id="member-upcoming" className="card-title">Coming up for you</h2>
            <Link to="/reminders" className="text-sm font-semibold text-primary-text hover:underline">View all</Link>
          </div>
          {alertsError ? (
            <CardError message="Unable to load upcoming reminders." onRetry={() => { void refetchAlerts(); }} />
          ) : !alerts || alerts.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">Nothing due in the next 30 days.</p>
          ) : (
            <ul className="mt-4 divide-y divide-border border-t border-border">
              {alerts.slice(0, UPCOMING_ROWS).map((a) => {
                const tile = dateTile(a.dueDate);
                return (
                  <li key={`${a.type}-${a.entityId}`} className="flex items-start justify-between gap-4 py-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{a.title}</p>
                      <p className="text-xs text-muted-foreground">{tile.day} {tile.month}</p>
                    </div>
                    {a.amount != null && <WholeINR amount={Number(a.amount)} className="shrink-0 text-sm font-bold tabular-nums" />}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section data-card="" aria-labelledby="member-limits" className="min-w-0 rounded-3xl border border-border bg-card p-6 md:p-7">
          <h2 id="member-limits" className="card-title">What members can’t do</h2>
          <ul className="mt-4 space-y-3 text-sm">
            {MEMBER_LIMITS.map((text) => (
              <li key={text} className="flex items-center gap-3">
                <Lock className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.9} aria-hidden="true" />
                {text}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[13px] text-muted-foreground">Need something changed? Ask a family admin.</p>
        </section>
      </div>
    </div>
  );
}
