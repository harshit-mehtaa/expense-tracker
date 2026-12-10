import type { InsurancePolicy } from '@/api/insurance';
import { premiumCalendar, settledDue, daysFromToday } from '@/lib/premiumSchedule';
import { formatINRWhole } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type DueState = 'paid' | 'missed' | 'next' | 'upcoming';

/**
 * Twelve bars, April to March: how much in premiums falls due each month of the FY.
 * Only a policy's latest linked payment is known. A due on or before the one it settled
 * shows "Paid" (premiums are paid in order, or the policy would have lapsed); a past due
 * after it shows "No payment linked".
 */
export function PremiumCalendar({ policies, fy, now = new Date() }: {
  policies: InsurancePolicy[];
  fy: string;
  now?: Date;
}) {
  const months = premiumCalendar(policies, fy);
  const settled = new Map(policies.map((p) => [p.id, settledDue(p, p.lastPaidDate)?.getTime()]));
  const all = months.flatMap((m) => m.dues);
  function isSettled(due: { policy: InsurancePolicy; date: Date }): boolean {
    const upTo = settled.get(due.policy.id);
    return upTo !== undefined && due.date.getTime() <= upTo;
  }
  const nextTime = all
    .filter((d) => daysFromToday(d.date, now) >= 0 && !isSettled(d))
    .reduce<number | null>((min, d) => (min === null || d.date.getTime() < min ? d.date.getTime() : min), null);

  const stateOf = (due: { policy: InsurancePolicy; date: Date }): DueState => {
    if (isSettled(due)) return 'paid';
    if (daysFromToday(due.date, now) < 0) return 'missed';
    return due.date.getTime() === nextTime ? 'next' : 'upcoming';
  };
  const max = Math.max(...months.map((m) => m.total), 1);
  const paidCount = all.filter((d) => stateOf(d) === 'paid').length;
  const toGo = all.filter((d) => stateOf(d) === 'next' || stateOf(d) === 'upcoming').reduce((s, d) => s + d.policy.premiumAmount, 0);

  return (
    <section data-card="" aria-labelledby="premium-calendar" className="rounded-3xl border border-border bg-card p-6 sm:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="premium-calendar" className="text-xs font-bold uppercase tracking-[0.08em] text-muted-foreground">
          Premium calendar · FY {fy}
        </h2>
        <p className="text-sm text-muted-foreground">
          {paidCount} of {all.length} paid · ₹{formatINRWhole(toGo)} to go
        </p>
      </div>
      <ol className="mt-6 grid grid-cols-6 gap-x-2 gap-y-6 lg:grid-cols-12">
        {months.map((m) => {
          const states = m.dues.map(stateOf);
          const isNext = states.includes('next');
          const allPaid = states.length > 0 && states.every((s) => s === 'paid');
          const height = m.total ? Math.max(12, Math.round((m.total / max) * 88)) : 0;
          const names = m.dues.map((d) => d.policy.policyName);
          const nextDue = m.dues.find((_, i) => states[i] === 'next');
          return (
            <li key={`${m.year}-${m.month}`} aria-label={`${MONTHS[m.month - 1]} ${m.year}`} className="min-w-0">
              <div className="flex h-24 items-end border-b border-border">
                {height > 0 && (
                  <div
                    className={cn(
                      'w-full rounded-t-md',
                      isNext ? 'border-2 border-dashed border-danger bg-danger/[0.1]' : allPaid ? 'bg-primary' : 'bg-primary/40',
                    )}
                    style={{ height }}
                  />
                )}
              </div>
              <p className={cn('mt-2 text-sm font-semibold', m.total ? 'text-foreground' : 'text-faint')}>{MONTHS[m.month - 1]}</p>
              {m.total > 0 && (
                <>
                  <p className="mt-1 text-xs font-semibold tabular-nums">₹{formatINRWhole(m.total)}</p>
                  <p className="truncate text-xs text-muted-foreground" title={names.join(', ')}>
                    {names[0]}{names.length > 1 ? ` +${names.length - 1}` : ''}
                  </p>
                  <p className={cn(
                    'mt-0.5 text-xs',
                    isNext ? 'font-semibold text-danger-ink' : allPaid ? 'text-success-ink' : 'text-muted-foreground',
                  )}>
                    {isNext
                      ? `${nextDue!.date.getUTCDate()} ${MONTHS[m.month - 1]} · ${daysFromToday(nextDue!.date, now)} days`
                      : allPaid ? 'Paid' : states.includes('missed') ? 'No payment linked' : 'Upcoming'}
                  </p>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
