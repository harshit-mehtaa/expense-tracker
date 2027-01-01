import { Card, CardHead } from '@/components/ui/card';
import { chartDelay } from '@/lib/chartUtils';
import { formatDate } from '@/lib/dateFormat';
import { formatINRHeadline, formatINRWhole } from '@/lib/indianFormat';
import { relativeDays } from '@/lib/homeMetrics';
import { daysUntil } from '@/lib/depositMaths';

export interface LadderDeposit {
  id: string;
  name: string;
  ownerId?: string;
  ownerName?: string;
  maturity: Date;
  amount: number;
}

/**
 * When the running deposits pay out: one column per calendar year from this one to the
 * last maturity (at least three), each stacked by owner, with the next payout under it.
 * An empty year shows as a gap, so a ladder with holes is plain to see.
 */
export function MaturityLadder({ deposits, colorOf, now }: {
  deposits: LadderDeposit[];
  /** The owner's colour, as their avatar has it. */
  colorOf: (ownerId?: string) => string;
  now: Date;
}) {
  const first = now.getFullYear();
  const last = Math.max(first + 2, ...deposits.map((d) => d.maturity.getFullYear()));
  const cols = [];
  for (let yr = first; yr <= last; yr++) {
    const items = deposits.filter((d) => d.maturity.getFullYear() === yr).sort((a, b) => a.maturity.getTime() - b.maturity.getTime());
    cols.push({ yr, items, total: items.reduce((s, d) => s + d.amount, 0) });
  }
  const max = Math.max(...cols.map((c) => c.total), 1);
  const next = [...deposits].sort((a, b) => a.maturity.getTime() - b.maturity.getTime())[0];
  const gaps = cols.filter((c) => c.items.length === 0 && c.yr > first).map((c) => c.yr);
  const owners = [...new Map(deposits.map((d) => [d.ownerId ?? '', d.ownerName ?? ''])).entries()].filter(([, name]) => name);
  const count = (n: number) => `${n} deposit${n === 1 ? '' : 's'}`;

  return (
    <Card role="region" aria-labelledby="ladder-title" className="p-5 sm:p-6">
      <CardHead
        id="ladder-title"
        title="When deposits mature"
        sub={owners.length > 1 ? 'Maturity value by year, stacked by owner' : 'Maturity value by year'}
        action={owners.length > 1 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted-foreground">
            {owners.map(([id, name]) => (
              <span key={id} className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px]" style={{ backgroundColor: colorOf(id) }} />{name}
              </span>
            ))}
          </div>
        )}
      />
      <div className="mt-6 flex h-[170px] items-end gap-2 sm:gap-4">
        {cols.map((c, i) => (
          <div
            key={c.yr}
            role="img"
            aria-label={`${c.yr}: ${c.items.length ? `${count(c.items.length)}, ₹${formatINRWhole(c.total)}` : 'nothing matures'}`}
            className="flex h-full min-w-0 flex-1 flex-col justify-end"
          >
            {c.items.length ? (
              <>
                <p className="mb-1.5 text-center text-[13px] font-semibold tabular-nums">{formatINRHeadline(c.total)}</p>
                <div
                  className="chart-bar-y flex flex-col-reverse gap-[2px] overflow-hidden rounded-t-[8px] transition-[height] duration-300 ease-out"
                  style={{ ...chartDelay(i, 65), height: `${(c.total / max) * 80}%` }}
                >
                  {c.items.map((d) => (
                    <div
                      key={d.id}
                      className="min-h-[6px]"
                      style={{ flexGrow: d.amount, backgroundColor: colorOf(d.ownerId) }}
                      title={`${d.name}, ${formatDate(d.maturity)}: ₹${formatINRWhole(d.amount)}`}
                    />
                  ))}
                </div>
              </>
            ) : (
              <div className="flex h-[28%] items-center justify-center rounded-t-[8px] border border-dashed border-border text-[11.5px] text-muted-foreground">Gap</div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-2 sm:gap-4" aria-hidden="true">
        {cols.map((c) => (
          <div key={c.yr} className="min-w-0 flex-1 text-center">
            <p className="text-[13px] font-semibold">{c.yr}</p>
            <p className="text-[11.5px] text-muted-foreground">{c.items.length ? count(c.items.length) : 'None'}</p>
          </div>
        ))}
      </div>
      {next && (
        <p data-testid="ladder-next" className="mt-4 rounded-2xl bg-muted px-4 py-3 text-[13.5px] leading-snug">
          Next: {next.name}{next.ownerName ? `, ${next.ownerName}` : ''}, pays{' '}
          <span className="font-semibold text-success-ink">₹{formatINRWhole(next.amount)}</span> on {formatDate(next.maturity)}
          {' '}({relativeDays(Math.max(daysUntil(next.maturity, now), 0)).toLowerCase()}).
          {gaps.length > 0 && <> Nothing matures in {gaps.join(' or ')}.</>}
        </p>
      )}
    </Card>
  );
}
