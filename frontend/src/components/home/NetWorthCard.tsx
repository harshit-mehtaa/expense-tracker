import { useId, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { CHART_PALETTE, chartDelay } from '@/lib/chartUtils';
import type { AllocationSlice } from '@/lib/homeMetrics';
import { LOAN_LABEL } from '@/lib/memberNetWorth';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { amountsHidden, formatINRWhole } from '@/lib/indianFormat';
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

/** Clean 4-interval Y-axis bounds for a net-worth series (handles empty, flat, zero, negative & small deltas). */
export function computeTrendAxis(values: readonly number[]): { base: number; step: number; top: number; ticks: number[] } {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) {
    return { base: 0, step: 1, top: 4, ticks: [0, 1, 2, 3, 4] };
  }
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const peak = Math.max(Math.abs(min), Math.abs(max));
  // Ensure consecutive ticks never collapse to duplicate 2-decimal Cr/L labels.
  const minDisplayStep = peak >= 1e7 ? 1e5 : peak >= 1e5 ? 1e3 : 1;
  const niceStep = (raw: number): number => {
    const safe = Math.max(raw, minDisplayStep);
    const pow = 10 ** Math.floor(Math.log10(safe));
    const mult = [1, 2, 2.5, 5, 10].find((m) => m * pow >= safe) ?? 10;
    return mult * pow;
  };
  if (min === max) {
    const step = niceStep(Math.max(1000, Math.abs(min) * 0.05));
    const base = min - 2 * step;
    return {
      base,
      step,
      top: base + 4 * step,
      ticks: [0, 1, 2, 3, 4].map((i) => base + i * step),
    };
  }
  let step = niceStep((max - min) / 4);
  let base = Math.floor(min / step) * step;
  while (base + 4 * step < max) {
    step = niceStep(step * 1.25);
    base = Math.floor(min / step) * step;
  }
  return {
    base,
    step,
    top: base + 4 * step,
    ticks: [0, 1, 2, 3, 4].map((i) => base + i * step),
  };
}

function formatTrendTick(v: number): string {
  if (v === 0) return '0';
  const sign = v < 0 ? '−' : '';
  const abs = Math.abs(v);
  if (abs >= 1e7) return `${sign}₹${+(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}₹${+(abs / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${sign}₹${+(abs / 1e3).toFixed(1)}K`;
  return `${sign}₹${Math.round(abs)}`;
}

function formatTrendMonth(month: string): string {
  const [y, m] = month.split('-');
  return `${MONTH_SHORT[Number(m) - 1] ?? m} ${y}`;
}

/** The FY's net worth as a smooth cubic bezier area chart: snapshots carried forward, today at the end. */
function NetWorthTrendLine({ trend }: { trend: NetWorthTrend }) {
  const { hidden } = useHideAmounts();
  const masked = hidden || amountsHidden();
  const [hover, setHover] = useState<number | null>(null);
  const gradId = useId();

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
  if (masked) {
    return (
      <div className="mt-6 border-t border-border pt-5">
        <p className="text-[13px] font-medium text-muted-foreground">Net worth this FY</p>
        <p className="mt-2 text-[13px] text-muted-foreground">Amounts hidden</p>
      </div>
    );
  }

  const W = 600;
  const H = 160;
  const values = points.map((p) => p.netWorth);
  const { base, top, ticks } = computeTrendAxis(values);
  const span = top - base || 1;
  const x = (i: number) => (i / (points.length - 1)) * W;
  const y = (v: number) => H - ((v - base) / span) * H;

  const linePath =
    `M0 ${y(values[0]).toFixed(1)}` +
    values
      .slice(1)
      .map((_, j) => {
        const x0 = x(j);
        const x1 = x(j + 1);
        const mid = (x0 + x1) / 2;
        return ` C${mid.toFixed(1)} ${y(values[j]).toFixed(1)} ${mid.toFixed(1)} ${y(values[j + 1]).toFixed(1)} ${x1.toFixed(1)} ${y(values[j + 1]).toFixed(1)}`;
      })
      .join('');
  const areaPath = `${linePath} L${W} ${H} L0 ${H}Z`;

  const first = points[0];
  const last = points[points.length - 1];
  const activeIdx = hover !== null && hover < points.length ? hover : points.length - 1;
  const activePoint = points[activeIdx];
  const alignRight = activeIdx > (points.length - 1) / 2;
  const fyCrossings = points
    .map((p, i) => ({ p, i }))
    .filter(({ p, i }) => p.month.slice(5, 7) === '04' && i > 0 && points[i - 1].month.slice(5, 7) !== '04');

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
      <div className="mt-5 flex gap-2.5">
        <div className="relative h-[150px] w-14 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground" aria-hidden="true">
          {ticks.map((t, i) => (
            <span key={i} className="absolute right-0 translate-y-1/2 whitespace-nowrap" style={{ bottom: `${i * 25}%` }}>
              {formatTrendTick(t)}
            </span>
          ))}
        </div>
        <div className="relative h-[150px] flex-1" onMouseLeave={() => setHover(null)}>
          {ticks.map((_, i) => (
            <div key={i} aria-hidden="true" className="absolute inset-x-0 border-t border-dashed border-border/80" style={{ bottom: `${i * 25}%` }} />
          ))}
          {fyCrossings.map(({ p, i }) => {
            const yr = Number(p.month.slice(2, 4));
            const fyText = `${String(yr).padStart(2, '0')}–${String((yr + 1) % 100).padStart(2, '0')}`;
            return (
              <span
                key={p.month}
                aria-hidden="true"
                className="pointer-events-none absolute top-0 h-full border-l border-dashed border-muted-foreground/70"
                style={{ left: `${(x(i) / W) * 100}%` }}
              >
                <span className="absolute bottom-[calc(100%+5px)] -translate-x-1/2 whitespace-nowrap text-[10.5px] font-medium text-muted-foreground">
                  Apr · FY {fyText}
                </span>
              </span>
            );
          })}
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Net worth by month, ${points.length} months`}
            className="chart-reveal-x pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity="0.25" />
                <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity="0.015" />
              </linearGradient>
            </defs>
            <path d={areaPath} fill={`url(#${gradId})`} className="chart-area-fade" />
            <path d={linePath} fill="none" className="stroke-primary" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <div className="absolute inset-0 flex">
            {points.map((p, i) => (
              <button
                key={p.month}
                type="button"
                aria-label={`${formatTrendMonth(p.month)}: ${p.netWorth < 0 ? '−' : ''}₹${formatINRWhole(Math.abs(p.netWorth))}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                onKeyDown={(e) => { if (e.key === 'Escape') setHover(null); }}
                onClick={() => setHover(i)}
                className="h-full min-w-0 flex-1 bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              />
            ))}
          </div>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card"
            style={{ left: `${(x(activeIdx) / W) * 100}%`, top: `${(y(activePoint.netWorth) / H) * 100}%` }}
          >
            {hover !== null && (
              <span
                className={cn(
                  'absolute whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-[11.5px] font-semibold text-background shadow-sm',
                  y(activePoint.netWorth) / H < 0.25 ? 'top-4' : 'bottom-4',
                  alignRight ? 'right-0' : 'left-0',
                )}
              >
                {formatTrendMonth(activePoint.month)} · {activePoint.netWorth < 0 ? '−' : ''}₹{formatINRWhole(Math.abs(activePoint.netWorth))}
              </span>
            )}
          </span>
        </div>
      </div>
      <div className="ml-[66px] mt-2 flex justify-between text-[11.5px] text-muted-foreground" aria-hidden="true">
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
    <HomeCard labelledBy="home-net-worth" className="bg-[linear-gradient(155deg,#ffffff_45%,#f3f8ff)] dark:bg-none dark:bg-card xl:col-span-8">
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
