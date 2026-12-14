import { Card, CardHead } from '@/components/ui/card';
import { formatINRShort } from '@/lib/indianFormat';
import { niceMax } from '@/lib/chartScale';
import type { InvestedTrendPoint } from '@/api/investments';
import { compactRupees } from './parts';

const W = 600;
const H = 180;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 2024" for "2024-12". */
function monthShort(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/**
 * Invested against current value, month by month (E8). Invested is a cost basis the
 * server rebuilds from purchases and SIP debits, so its line runs the whole way; the
 * current-value line starts at the first month a net-worth snapshot exists, so on a
 * young install it may be short or missing, which the card says rather than hiding.
 */
export function InvestTrend({ points }: { points: InvestedTrendPoint[] }) {
  const n = points.length;
  if (n < 2 || points.every((p) => p.invested <= 0 && (p.current ?? 0) <= 0)) return null;

  const valued = points
    .map((p, i) => ({ i, invested: p.invested, current: p.current }))
    .filter((p): p is { i: number; invested: number; current: number } => p.current !== null);
  const top = niceMax(Math.max(...points.map((p) => Math.max(p.invested, p.current ?? 0))) * 1.08);
  const ticks = [0, 0.5, 1].map((f) => f * top);
  const x = (i: number) => (i / (n - 1)) * W;
  const y = (v: number) => H - (v / top) * H;
  const pct = (i: number) => `${(i / (n - 1)) * 100}%`;
  const investedLine = points.map((p, i) => `${x(i).toFixed(1)},${y(p.invested).toFixed(1)}`).join(' ');
  const currentLine = valued.map((p) => `${x(p.i).toFixed(1)},${y(p.current).toFixed(1)}`).join(' ');
  // The gain is the band between the two lines, over the months both exist.
  const band = valued.length >= 2
    ? `${currentLine} ${[...valued].reverse().map((p) => `${x(p.i).toFixed(1)},${y(p.invested).toFixed(1)}`).join(' ')}`
    : '';
  const last = points[n - 1];
  const labels = points.map((p, i) => (i === n - 1 ? 'Today' : (n - 1 - i) % 6 === 0 ? monthShort(p.month) : ''));

  const first = valued[0];
  const end = valued[valued.length - 1];
  const summary = valued.length >= 2
    ? (
      <>
        Gain went from <b>{compactRupees(first.current - first.invested)}</b> in {monthShort(points[first.i].month)} to{' '}
        <b className={end.current - end.invested >= 0 ? 'text-success-ink' : 'text-danger-ink'}>{compactRupees(end.current - end.invested)}</b> today,
        while <b>{compactRupees(end.invested - first.invested)}</b> of new money went in.
      </>
    )
    : (
      <>
        Invested has grown by <b>{compactRupees(last.invested - points[0].invested)}</b> since {monthShort(points[0].month)}.
        The current-value line fills in month by month: a figure is recorded each month Home is opened.
      </>
    );

  const legend = (
    <>
      <span className="inline-flex items-center gap-1.5"><span className="h-[3px] w-4 rounded-full bg-primary" />Current value</span>
      <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-slate" />Invested</span>
    </>
  );

  return (
    <Card role="region" aria-labelledby="invtrend-title" className="p-5 sm:p-6">
      <CardHead
        id="invtrend-title"
        title="Invested vs current value"
        sub={`Last ${n} months. The gap between the lines is your gain.`}
        action={<div className="hidden flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground sm:flex" aria-hidden="true">{legend}</div>}
      />
      <div className="mt-5 flex gap-3">
        <div className="relative h-[180px] w-12 shrink-0 text-[11.5px] text-muted-foreground" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2 tabular-nums" style={{ bottom: `${(t / top) * 100}%` }}>
              {t === 0 ? '0' : formatINRShort(t)}
            </span>
          ))}
        </div>
        <div
          className="relative h-[180px] flex-1"
          role="img"
          aria-label={`Invested ${compactRupees(last.invested)}${last.current !== null ? `, current value ${compactRupees(last.current)}` : ''} today, over ${n} months.`}
        >
          {ticks.map((t) => (
            <div key={t} className={`absolute inset-x-0 border-t ${t ? 'border-dashed border-border' : 'border-border'}`} style={{ bottom: `${(t / top) * 100}%` }} />
          ))}
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
            {band && <polygon points={band} fill="hsl(var(--primary) / 0.10)" />}
            <polyline points={investedLine} fill="none" stroke="hsl(var(--slate))" strokeWidth="2" strokeDasharray="6 5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            {valued.length >= 2 && (
              <polyline points={currentLine} fill="none" stroke="hsl(var(--primary))" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            )}
          </svg>
          {last.current !== null && (
            <span
              className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-[3px] ring-card"
              style={{ left: '100%', top: `${(y(last.current) / H) * 100}%` }}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      <div className="relative ml-[60px] mt-2 h-4 text-[11.5px] text-muted-foreground" aria-hidden="true">
        {labels.map((l, i) => l && (
          <span key={points[i].month} className="absolute top-0 whitespace-nowrap" style={{ left: pct(i), transform: `translateX(${i === n - 1 ? '-100%' : i === 0 ? '0' : '-50%'})` }}>
            {l}
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground sm:hidden" aria-hidden="true">{legend}</div>
      <p data-testid="invtrend-summary" className="mt-4 rounded-2xl bg-muted px-4 py-3 text-[13.5px] leading-snug [&_b]:font-semibold">{summary}</p>
    </Card>
  );
}
