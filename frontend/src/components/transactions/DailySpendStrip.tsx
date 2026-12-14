import { Amount } from '@/components/home/homeParts';
import { formatINRWhole } from '@/lib/indianFormat';
import { dayKeyLabel } from '@/lib/txDays';
import { cn } from '@/lib/utils';

/**
 * One bar per day of a month's net spending (GET /dashboard/daily-spend). Pressing a
 * day narrows the list below to it; pressing it again shows every day. Days still to
 * come in the current month are stubs. The dashed line is an even pace through the
 * month's budget, when one is set.
 */
export function DailySpendStrip({ month, days, total, today, selectedDay, onDay, scope, evenDaily }: {
  /** "YYYY-MM". */
  month: string;
  /** Spending per day, `days[0]` the 1st. */
  days: number[];
  total: number;
  /** Today's IST day key ("YYYY-MM-DD"): days after it are not drawn as bars. */
  today: string;
  selectedDay: string | null;
  onDay: (day: string | null) => void;
  /** "whole family", or the member's name. */
  scope: string;
  /** The month's budget spread evenly over its days; null hides the line. */
  evenDaily: number | null;
}) {
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dayKey = (d: number) => `${month}-${String(d).padStart(2, '0')}`;
  const thisMonth = today.slice(0, 7) === month;
  const lastDay = thisMonth ? Number(today.slice(8, 10)) : today < `${month}-01` ? 0 : daysInMonth;
  const values = days.slice(0, daysInMonth);
  const max = Math.max(...values, evenDaily ?? 0, 1) * 1.08;
  const paceTop = evenDaily ? (1 - evenDaily / max) * 100 : null;
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'long', timeZone: 'UTC' });
  const ticks = new Set([1, 8, 15, 22, 29, thisMonth ? lastDay : 0]);

  return (
    <section data-card="" aria-labelledby="daily-spend-title" className="min-w-0 rounded-[24px] border border-border bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div>
          <h2 id="daily-spend-title" className="font-display text-[18px] font-semibold leading-tight tracking-[-0.01em]">Daily spending</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">{monthName}, {scope}. Tap a day to see its transactions.</p>
        </div>
        {lastDay > 0 && (
          <p className="text-[13px] text-muted-foreground">
            Average <Amount v={total / lastDay} className="font-semibold text-foreground" /> a day
          </p>
        )}
      </div>
      <div className="relative mt-5 h-[96px]">
        {paceTop !== null && (
          <>
            <div data-testid="even-pace" className="absolute inset-x-0 border-t border-dashed border-muted-foreground/50" style={{ top: `${paceTop}%` }} aria-hidden="true" />
            <span className="absolute right-0 -translate-y-full bg-card pb-0.5 pl-1.5 text-[11px] text-muted-foreground" style={{ top: `${paceTop}%` }}>
              Even pace ₹{formatINRWhole(evenDaily!)}
            </span>
          </>
        )}
        <div className="absolute inset-0 flex items-end gap-[2px] sm:gap-[3px]">
          {values.map((v, k) => {
            const d = k + 1;
            const key = dayKey(d);
            if (d > lastDay) return <span key={d} className="h-1 flex-1 rounded-full bg-track" aria-hidden="true" />;
            const on = selectedDay === key;
            return (
              <button
                key={d}
                type="button"
                onClick={() => onDay(on ? null : key)}
                aria-pressed={on}
                aria-label={`${dayKeyLabel(key)}: spent ₹${formatINRWhole(v)}`}
                className="group flex h-full flex-1 items-end rounded-[3px] focus-visible:outline-offset-1"
              >
                <span
                  className={cn(
                    'w-full rounded-t-[3px] transition-opacity',
                    v > 0 ? 'bg-warning' : 'bg-track',
                    selectedDay && !on ? 'opacity-35' : 'group-hover:opacity-80',
                  )}
                  style={{ height: v > 0 ? `${Math.max((v / max) * 100, 4)}%` : '4px' }}
                />
              </button>
            );
          })}
        </div>
      </div>
      <div className="mt-1.5 flex gap-[2px] text-[11px] text-muted-foreground sm:gap-[3px]" aria-hidden="true">
        {values.map((_, k) => {
          const d = k + 1;
          return <span key={d} className={cn('flex-1 text-center', thisMonth && d === lastDay && 'font-semibold text-foreground')}>{ticks.has(d) ? d : ''}</span>;
        })}
      </div>
    </section>
  );
}
