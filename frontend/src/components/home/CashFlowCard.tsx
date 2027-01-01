import { useState } from 'react';
import type { CashflowMonth } from '@/api/dashboard';
import { chartDelay } from '@/lib/chartUtils';
import { amountsHidden } from '@/lib/indianFormat';
import { monthName } from '@/lib/homeMetrics';
import { cn } from '@/lib/utils';
import { Amount, CardError, HomeCard } from './homeParts';

/** A round axis top and step for `max`: 3 or 4 steps of 1, 2, 2.5 or 5 × 10^k. */
export function axisTicks(max: number): number[] {
  if (!(max > 0)) return [0];
  const raw = max / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const ticks = [];
  for (let t = 0; t < max + step; t += step) ticks.push(t);
  return ticks;
}

/** "₹2 L", "₹50K", "₹500", "0". */
export function tickLabel(v: number): string {
  if (v === 0) return '0';
  if (amountsHidden()) return '••';
  if (v >= 1e7) return `₹${+(v / 1e7).toFixed(2)} Cr`;
  if (v >= 1e5) return `₹${+(v / 1e5).toFixed(2)} L`;
  if (v >= 1e3) return `₹${+(v / 1e3).toFixed(1)}K`;
  return `₹${v}`;
}

export function CashFlowCard({ months, totalIn, totalOut, sub, loading, isError, onRetry, summaryError, currentKey, onShowMonth }: {
  /** Months so far in the FY, oldest first. */
  months: CashflowMonth[];
  totalIn: number;
  totalOut: number;
  sub: string;
  loading: boolean;
  isError?: boolean;
  onRetry?: () => void;
  summaryError?: boolean;
  /** `${year}-${monthIndex}` of this month, when the FY is the current one. */
  currentKey: string | null;
  onShowMonth: (m: CashflowMonth) => void;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const sel = picked !== null && picked < months.length ? picked : months.length - 1;
  const kept = totalIn - totalOut;
  const ticks = axisTicks(Math.max(0, ...months.flatMap((m) => [m.income, m.expense])));
  const top = ticks[ticks.length - 1] || 1;
  const d = months[sel];
  const isCurrent = (m: CashflowMonth) => `${m.year}-${m.monthIndex}` === currentKey;
  const label = d ? (isCurrent(d) ? `${monthName(d.monthIndex)} so far` : `${monthName(d.monthIndex)} ${d.year}`) : '';

  return (
    <HomeCard labelledBy="home-cash" className="hidden md:block xl:col-span-7">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="home-cash" className="font-display text-[18px] font-semibold leading-tight tracking-[-0.01em]">Cash flow</h2>
          <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{sub}</p>
        </div>
        <div className="flex items-center gap-3 text-[12.5px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-success" />In</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-warning" />Out</span>
        </div>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-3">
        <div>
          <dt className="text-[12.5px] text-muted-foreground">In this FY</dt>
          <dd className="font-display text-[20px] font-semibold tracking-[-0.01em]">
            {summaryError ? <span className="text-muted-foreground">—</span> : <Amount v={totalIn} short tone="in" />}
          </dd>
        </div>
        <div>
          <dt className="text-[12.5px] text-muted-foreground">Out this FY</dt>
          <dd className="font-display text-[20px] font-semibold tracking-[-0.01em]">
            {summaryError ? <span className="text-muted-foreground">—</span> : <Amount v={totalOut} short tone="out" />}
          </dd>
        </div>
        <div>
          <dt className="text-[12.5px] text-muted-foreground">Kept</dt>
          <dd className="font-display text-[20px] font-semibold tracking-[-0.01em]">
            {summaryError ? (
              <span className="text-muted-foreground">—</span>
            ) : (
              <>
                <Amount v={kept} short />{' '}
                {totalIn > 0 && <span className="font-sans text-[12.5px] font-medium text-muted-foreground">{((kept / totalIn) * 100).toFixed(1)}%</span>}
              </>
            )}
          </dd>
        </div>
      </dl>

      {loading ? (
        <div className="flex h-[196px] items-center justify-center" aria-busy="true">
          <p className="text-sm text-muted-foreground">Loading chart…</p>
        </div>
      ) : isError ? (
        <CardError message="Unable to load cash flow." onRetry={onRetry} className="mt-6" />
      ) : months.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">No income or expenses recorded in this FY.</p>
      ) : (
        <>
          <div className="mt-6 flex gap-3">
            <div className="relative h-[196px] w-12 shrink-0 text-[11.5px] text-muted-foreground" aria-hidden="true">
              {ticks.map((t) => (
                <span key={t} className="absolute right-0 translate-y-1/2 tabular-nums" style={{ bottom: `${(t / top) * 100}%` }}>{tickLabel(t)}</span>
              ))}
            </div>
            <div className="relative h-[196px] flex-1">
              {ticks.map((t) => (
                <div key={t} className={cn('absolute inset-x-0 border-t border-border', t !== 0 && 'border-dashed')} style={{ bottom: `${(t / top) * 100}%` }} />
              ))}
              <div className="absolute inset-0 flex items-stretch gap-1 sm:gap-1.5">
                {months.map((m, i) => (
                  <button
                    key={`${m.year}-${m.monthIndex}`}
                    type="button"
                    onClick={() => setPicked(i)}
                    onMouseEnter={() => setPicked(i)}
                    aria-pressed={sel === i}
                    aria-label={`${monthName(m.monthIndex)} ${m.year}: in ${tickLabel(m.income)}, out ${tickLabel(m.expense)}`}
                    className={cn('flex flex-1 items-end justify-center gap-[3px] rounded-lg pt-2 transition-colors', sel === i ? 'bg-muted' : 'hover:bg-muted/60')}
                  >
                    <span
                      className="chart-bar-y w-[32%] max-w-[15px] rounded-t-[4px] bg-success transition-[height] duration-300 ease-out"
                      style={{ ...chartDelay(i, 35), height: `${(Math.max(0, m.income) / top) * 100}%` }}
                    />
                    <span
                      className={cn('chart-bar-y w-[32%] max-w-[15px] rounded-t-[4px] bg-warning transition-[height] duration-300 ease-out', isCurrent(m) && 'opacity-55')}
                      style={{ ...chartDelay(i + 1, 35), height: `${(Math.max(0, m.expense) / top) * 100}%` }}
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="ml-[60px] mt-2 flex gap-1 sm:gap-1.5" aria-hidden="true">
            {months.map((m, i) => (
              <span key={`${m.year}-${m.monthIndex}`} className={cn('flex-1 text-center text-[12px]', sel === i ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{m.month}</span>
            ))}
          </div>

          {d && (
            <div className="mt-5 grid grid-cols-3 gap-3 rounded-2xl bg-muted px-4 py-3.5" aria-live="polite">
              <div className="col-span-3 flex items-baseline justify-between gap-3">
                <span className="text-[13px] font-semibold">{label}</span>
                <button type="button" onClick={() => onShowMonth(d)} className="text-[12.5px] font-semibold text-primary-text underline-offset-4 hover:underline">
                  View transactions
                </button>
              </div>
              <div><p className="text-[12px] text-muted-foreground">In</p><p className="text-[14.5px] font-semibold"><Amount v={d.income} tone="in" /></p></div>
              <div><p className="text-[12px] text-muted-foreground">Out</p><p className="text-[14.5px] font-semibold"><Amount v={d.expense} tone="out" /></p></div>
              <div><p className="text-[12px] text-muted-foreground">Kept</p><p className="text-[14.5px] font-semibold"><Amount v={d.income - d.expense} /></p></div>
            </div>
          )}
        </>
      )}
      <p className="mt-3 text-[12px] leading-snug text-muted-foreground">
        Out includes spending, EMIs, premiums, and tax (net of refunds). Transfers and SIPs are excluded.
      </p>
    </HomeCard>
  );
}
