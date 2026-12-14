import { Card, CardHead } from '@/components/ui/card';
import { formatINRShort, formatINRWhole } from '@/lib/indianFormat';
import { monthLabel } from '@/lib/financialYear';

const W = 600;
const H = 200;

/** A round axis top above `v`: 1, 2, 2.5 or 5 times a power of ten. */
function niceMax(v: number): number {
  if (v <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * p >= v) ?? 10;
  return step * p;
}

const rupees = (v: number) => `₹${formatINRWhole(Math.round(v))}`;

/**
 * How a month's spending in budgeted categories has run against their total, day by day:
 * the cumulative line, the budget, an even pace from 0 to the budget, and (for the
 * month under way) where this pace ends the month.
 *
 * `daily[0]` is the 1st. `today` is the last day counted: the day of the month for the
 * month under way, the month's length for one that has ended.
 */
export function BurnDown({ month, budget, daily, today, inProgress }: {
  month: string;
  budget: number;
  daily: number[];
  today: number;
  inProgress: boolean;
}) {
  const [y, m] = month.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cum = [0];
  for (let d = 1; d <= today; d++) cum.push(cum[d - 1] + (daily[d - 1] ?? 0));
  const spent = cum[today];
  const projected = inProgress && today > 0 ? Math.round((spent / today) * days) : spent;
  const pace = (budget * today) / days;
  const under = pace - spent;

  const top = niceMax(Math.max(budget, projected, spent) * 1.08);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * top);
  const x = (d: number) => (d / days) * W;
  const yv = (v: number) => H - (v / top) * H;
  const pctX = (d: number) => `${(d / days) * 100}%`;
  const pctY = (v: number) => `${(yv(v) / H) * 100}%`;
  const line = cum.map((v, d) => `${x(d).toFixed(1)},${yv(v).toFixed(1)}`).join(' ');
  const mm = String(m).padStart(2, '0');
  const dayTicks = [1, 8, 15, 22, days];
  const name = monthLabel(month).split(' ')[0];

  const summary = inProgress
    ? (under >= 0
      ? <>On day {today} an even pace would be <b>{rupees(pace)}</b>, so spending is <b className="text-success-ink">{rupees(under)}</b> under it. At this pace {name} ends near <b>{rupees(projected)}</b>{projected <= budget ? <>, leaving <b>{rupees(budget - projected)}</b> unspent.</> : <>, <b className="text-danger-ink">{rupees(projected - budget)}</b> over the budget.</>}</>
      : <>Spending is <b className="text-danger-ink">{rupees(-under)}</b> ahead of an even pace. At this pace {name} ends near <b>{rupees(projected)}</b>{projected > budget ? <>, <b className="text-danger-ink">{rupees(projected - budget)}</b> over the budget.</> : '.'}</>)
    : (spent <= budget
      ? <>{name} ended <b className="text-success-ink">{rupees(budget - spent)}</b> under the budget.</>
      : <>{name} ended <b className="text-danger-ink">{rupees(spent - budget)}</b> over the budget.</>);

  const legend = (
    <>
      <span className="inline-flex items-center gap-1.5"><span className="h-[3px] w-4 rounded-full bg-warning" />Spent</span>
      {inProgress && <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-warning" />At this pace</span>}
      <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-muted-foreground/60" />Even pace</span>
    </>
  );

  return (
    <Card role="region" aria-labelledby="burn-title">
      <CardHead
        id="burn-title"
        title={inProgress ? `${name} so far` : name}
        sub={`Cumulative spending against the ${rupees(budget)} budget`}
        action={<div className="hidden flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground sm:flex" aria-hidden="true">{legend}</div>}
      />
      <div className="mt-6 flex gap-3">
        <div className="relative h-[200px] w-12 shrink-0 text-[11.5px] text-muted-foreground" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2 tabular-nums" style={{ bottom: `${(t / top) * 100}%` }}>
              {t === 0 ? '0' : formatINRShort(t)}
            </span>
          ))}
        </div>
        <div
          className="relative h-[200px] flex-1"
          role="img"
          aria-label={`Spent ${rupees(spent)} by day ${today} of ${days}; an even pace would be ${rupees(pace)}${inProgress ? `; at this pace the month ends near ${rupees(projected)}` : ''} of ${rupees(budget)}.`}
        >
          {ticks.map((t) => (
            <div key={t} className={`absolute inset-x-0 border-t ${t ? 'border-dashed border-border' : 'border-border'}`} style={{ bottom: `${(t / top) * 100}%` }} />
          ))}
          <div className="absolute inset-x-0 border-t-2 border-danger/70" style={{ top: pctY(budget) }} />
          <span className="absolute left-1 -translate-y-full pb-0.5 text-[11.5px] font-semibold text-danger-ink" style={{ top: pctY(budget) }} aria-hidden="true">
            Budget {rupees(budget)}
          </span>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            <line x1={0} y1={yv(0)} x2={x(days)} y2={yv(budget)} stroke="hsl(var(--muted-foreground) / 0.55)" strokeWidth="1.75" strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
            <polygon points={`0,${H} ${line} ${x(today)},${H}`} fill="hsl(var(--warning) / 0.12)" />
            {inProgress && (
              <line x1={x(today)} y1={yv(spent)} x2={x(days)} y2={yv(projected)} stroke="hsl(var(--warning))" strokeWidth="2" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />
            )}
            <polyline points={line} fill="none" stroke="hsl(var(--warning))" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
          <span className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-warning ring-[3px] ring-card" style={{ left: pctX(today), top: pctY(spent) }} aria-hidden="true" />
          <span
            className={`absolute -translate-y-[calc(100%_+_10px)] whitespace-nowrap rounded-md bg-card px-1.5 text-[12px] font-semibold ${today > days * 0.8 ? '-translate-x-full' : '-translate-x-1/2'}`}
            style={{ left: pctX(today), top: pctY(spent) }}
            aria-hidden="true"
          >
            {inProgress ? 'Today' : 'Total'} {rupees(spent)}
          </span>
          {inProgress && (
            <>
              <span className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-warning bg-card" style={{ left: '100%', top: pctY(projected) }} aria-hidden="true" />
              <span className="absolute -translate-x-full translate-y-[10px] whitespace-nowrap rounded-md bg-card px-1.5 text-[12px] font-semibold text-warning-ink" style={{ left: '100%', top: pctY(projected) }} aria-hidden="true">
                {rupees(projected)} by {days}/{mm}
              </span>
            </>
          )}
        </div>
      </div>
      <div className="relative ml-[60px] mt-2 h-4 text-[11.5px] text-muted-foreground" aria-hidden="true">
        {dayTicks.map((d) => (
          <span key={d} className="absolute top-0 whitespace-nowrap" style={{ left: pctX(d), transform: `translateX(${d === days ? '-100%' : '-50%'})` }}>
            {String(d).padStart(2, '0')}/{mm}
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground sm:hidden" aria-hidden="true">{legend}</div>
      <p data-testid="burn-summary" className="mt-4 rounded-2xl bg-muted px-4 py-3 text-[13.5px] leading-snug [&_b]:font-semibold">{summary}</p>
    </Card>
  );
}
