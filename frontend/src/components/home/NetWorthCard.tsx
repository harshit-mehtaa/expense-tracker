import { useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { CHART_PALETTE, chartDelay } from '@/lib/chartUtils';
import type { AllocationSlice } from '@/lib/homeMetrics';
import { LOAN_LABEL } from '@/lib/memberNetWorth';
import type { NetWorthTrend } from '@/api/dashboard';
import { cn } from '@/lib/utils';
import { Amount, CardError, CardLink, HomeCard } from './homeParts';

export interface OwedLine {
  key: string;
  name: string;
  sub: string;
  amount: number;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** What is owed, one line a loan (lender and rate under its type) plus the cards. */
export function owedLines(
  loans: Array<{ id: string; loanType: string; lenderName: string; interestRate: number; outstandingBalance: number; outstandingBalanceShare?: number; closedAt?: string | null }>,
  cards: { debt: number; count: number },
): OwedLine[] {
  const lines: OwedLine[] = loans
    .map((l) => ({ l, amount: Number(l.outstandingBalanceShare ?? l.outstandingBalance) }))
    .filter(({ l, amount }) => !l.closedAt && amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .map(({ l, amount }) => ({
      key: l.id,
      name: LOAN_LABEL[l.loanType] ?? 'Loan',
      sub: `${l.lenderName}, ${Number(l.interestRate).toFixed(2).replace(/\.?0+$/, '')}%`,
      amount,
    }));
  if (cards.debt > 0) {
    lines.push({ key: 'cards', name: 'Credit cards', sub: `${cards.count} ${cards.count === 1 ? 'card' : 'cards'}`, amount: cards.debt });
  }
  return lines;
}

/** "01/12/2026" for the first of the month `YYYY-MM`. */
function firstOf(month: string): string {
  const [y, m] = month.split('-');
  return `01/${m}/${y}`;
}

function Delta({ change, label }: { change: { change: number; complete: boolean } | null; label: string }) {
  if (!change) return null;
  const up = change.change >= 0;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('inline-flex items-center gap-0.5 font-semibold', up ? 'text-success-ink' : 'text-danger-ink')}>
        {up ? <ArrowUpRight className="h-[15px] w-[15px]" aria-hidden="true" /> : <ArrowDownRight className="h-[15px] w-[15px]" aria-hidden="true" />}
        <Amount v={change.change} short signed />
      </span>
      <span className="text-muted-foreground">
        {label}
        {!change.complete && <span title="A member had no snapshot for a month, so their last earlier figure is used"> (partial)</span>}
      </span>
    </span>
  );
}

/** The FY's net worth as a line: snapshots carried forward, today at the end. */
function NetWorthTrendLine({ trend }: { trend: NetWorthTrend }) {
  const points = trend.points.filter((p): p is { month: string; netWorth: number; complete: boolean } => p.netWorth !== null);
  if (points.length < 2) {
    return (
      <div className="mt-6 border-t border-border pt-5">
        <p className="text-[13px] text-muted-foreground">Net worth this FY</p>
        <p className="mt-2 text-[13px] text-muted-foreground">
          Monthly snapshots build this chart automatically.
        </p>
      </div>
    );
  }
  const W = 600;
  const H = 108;
  const pad = 8;
  const values = points.map((p) => p.netWorth);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (v: number) => H - pad - ((v - min) / (max - min || 1)) * (H - pad * 2);
  const pts = points.map((p, i) => `${x(i).toFixed(1)},${y(p.netWorth).toFixed(1)}`).join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <div className="mt-6 border-t border-border pt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-[13px] font-medium text-muted-foreground">Net worth this FY</p>
        <p className="text-[13px] text-muted-foreground">
          <Amount v={first.netWorth} short /> on {firstOf(first.month).slice(0, 5)}{' '}
          <ArrowRight className="inline h-3 w-3 align-[-1px]" aria-hidden="true" />{' '}
          <Amount v={last.netWorth} short className="font-semibold text-foreground" /> today
        </p>
      </div>
      <div className="relative mt-3 h-[108px]" role="img" aria-label={`Net worth by month, ${points.length} months`}>
        {[0, 33, 66, 100].map((pct) => (
          <div key={pct} aria-hidden="true" className="absolute inset-x-0 border-t border-dashed border-border/80" style={{ bottom: `${pct}%` }} />
        ))}
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="chart-reveal-x absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient id="sig-nw-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity="0.24" />
              <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity="0.015" />
            </linearGradient>
          </defs>
          <polygon points={`0,${H} ${pts} ${W},${H}`} fill="url(#sig-nw-fill)" className="chart-area-fade" />
          <polyline points={pts} fill="none" className="stroke-primary" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <span
          aria-hidden="true"
          className="chart-beacon absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-[3px] ring-card"
          style={{ left: '100%', top: `${(y(last.netWorth) / H) * 100}%` }}
        />
      </div>
      <div className="mt-2 flex justify-between text-[11.5px] text-muted-foreground" aria-hidden="true">
        {points.map((p) => <span key={p.month}>{MONTH_SHORT[Number(p.month.slice(5)) - 1]}</span>)}
      </div>
    </div>
  );
}

export function NetWorthCard({ title, netWorth, slices, totalAssets, totalOwed, owed, trend, isError, onRetry, statementError, onRetryStatement, loansError, onRetryLoans }: {
  title: string;
  netWorth: number;
  slices: AllocationSlice[];
  totalAssets: number;
  totalOwed: number;
  owed: OwedLine[];
  trend: NetWorthTrend | undefined;
  isError?: boolean;
  onRetry?: () => void;
  statementError?: boolean;
  onRetryStatement?: () => void;
  loansError?: boolean;
  onRetryLoans?: () => void;
}) {
  const [focus, setFocus] = useState<string | null>(null);
  const thisMonth = trend?.points[trend.points.length - 1]?.month;
  return (
    <HomeCard labelledBy="home-net-worth" className="xl:col-span-8">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <h2 id="home-net-worth" className="text-[15px] font-medium text-muted-foreground">{title}</h2>
        <CardLink to="/accounts">See accounts</CardLink>
      </div>
      {isError ? (
        <CardError message="Unable to load net worth." onRetry={onRetry} />
      ) : (
        <>
          <p className="mt-2 font-display text-[36px] font-semibold leading-none tracking-[-0.045em] sm:text-[46px]">
            <Amount v={netWorth} />
          </p>
          {trend && (trend.sinceMonthStart || trend.sinceFyStart) ? (
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13.5px]">
              {thisMonth && <Delta change={trend.sinceMonthStart} label={`since ${firstOf(thisMonth)}`} />}
              <Delta change={trend.sinceFyStart} label="since FY start" />
            </div>
          ) : (
            <p className="mt-3 text-[13px] text-muted-foreground">No prior month data yet.</p>
          )}

          {trend && <NetWorthTrendLine trend={trend} />}

          {statementError ? (
            <CardError message="Unable to load asset breakdown." onRetry={onRetryStatement} className="mt-6" />
          ) : slices.length > 0 && (
            <div className="mt-6 border-t border-border pt-5">
              <div
                className="flex h-2.5 w-full gap-[3px]"
                role="img"
                aria-label={`Asset mix: ${slices.map((s) => `${s.label} ${Math.round(s.pct)}%`).join(', ')}`}
              >
                {slices.map((s, i) => (
                  <div
                    key={s.key}
                    onMouseEnter={() => setFocus(s.key)}
                    onMouseLeave={() => setFocus(null)}
                    className={cn('chart-bar-x h-full min-w-[4px] rounded-[2px] transition-[opacity,width] duration-200', focus && focus !== s.key && 'opacity-30')}
                    style={{ ...chartDelay(i, 35), width: `${s.pct}%`, backgroundColor: CHART_PALETTE.categorical[i % CHART_PALETTE.categorical.length] }}
                  />
                ))}
              </div>
              <ul className="mt-3 divide-y divide-border" aria-label="Assets by class">
                {slices.map((s, i) => (
                  <li
                    key={s.key}
                    className={cn('flex min-w-0 items-center justify-between gap-4 py-2 transition-opacity', focus && focus !== s.key && 'opacity-45')}
                    onMouseEnter={() => setFocus(s.key)}
                    onMouseLeave={() => setFocus(null)}
                  >
                    <div className="flex min-w-0 items-center gap-2 text-[14px] text-foreground">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" aria-hidden="true" style={{ backgroundColor: CHART_PALETTE.categorical[i % CHART_PALETTE.categorical.length] }} />
                      <span className="truncate">{s.label}</span>
                    </div>
                    <div className="flex shrink-0 items-baseline gap-3">
                      <span className="font-display text-[15px] font-semibold tracking-[-0.01em]"><Amount v={s.value} short /></span>
                      <span className="w-10 text-right text-[13px] text-muted-foreground">{Math.round(s.pct)}%</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-4 grid gap-5 border-t border-foreground/75 pt-4 sm:grid-cols-2">
            <div>
              <p className="text-[12.5px] font-medium text-muted-foreground">Assets</p>
              <p className="mt-1 font-display text-[20px] font-semibold tracking-[-0.02em]"><Amount v={totalAssets} /></p>
              <p className="mt-1.5 text-[12.5px] leading-snug text-muted-foreground">Accounts, deposits, investments, gold, and property.</p>
            </div>
            <div>
              <p className="text-[12.5px] font-medium text-muted-foreground">Liabilities</p>
              <p className="mt-1 font-display text-[20px] font-semibold tracking-[-0.02em]"><Amount v={-totalOwed} /></p>
              {owed.length > 0 && (
                <ul className="mt-2 space-y-1.5 text-[13px]">
                  {owed.map((l) => (
                    <li key={l.key} className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate"><span className="text-foreground">{l.name}</span> <span className="text-muted-foreground">{l.sub}</span></span>
                      <Amount v={l.amount} className="font-medium" />
                    </li>
                  ))}
                </ul>
              )}
              {loansError && (
                <CardError message="Unable to load loan breakdown." onRetry={onRetryLoans} className="mt-2" />
              )}
              {owed.length === 0 && !loansError && !statementError && (
                <p className="mt-2 text-[13px] text-muted-foreground">No liabilities.</p>
              )}
            </div>
          </div>
        </>
      )}
    </HomeCard>
  );
}
