import type { InsurancePolicy } from '@/api/insurance';
import { premiumCalendar, settledDue, daysFromToday } from '@/lib/premiumSchedule';
import { formatINRWhole } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';
import { GROUP_LOOK, coverGroup, typeNoun } from './insuranceDisplay';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** The tallest month's bar, in px; the column itself is 100px. */
const BAR_MAX = 90;

type DueState = 'paid' | 'missed' | 'next' | 'upcoming';

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Twelve columns, April to March: what falls due each month of the FY, one bar segment
 * per premium in its policy type's colour, a dashed outline for ones still to come.
 * Only a policy's latest linked payment is known. A due on or before the one it settled
 * shows "Paid" (premiums are paid in order, or the policy would have lapsed); a past due
 * after it shows "No payment linked".
 */
export function PremiumCalendar({ policies, fy, now = new Date(), labelOf }: {
  policies: InsurancePolicy[];
  fy: string;
  now?: Date;
  /** Who and what, "Asha term". Defaults to the type alone, "Term". */
  labelOf?: (policy: InsurancePolicy) => string;
}) {
  const label = labelOf ?? ((p: InsurancePolicy) => capitalise(typeNoun(p.policyType)));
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
    <section data-card="" aria-labelledby="premium-calendar" className="flex min-w-0 flex-col gap-[18px] rounded-3xl border border-border bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="premium-calendar" className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
          Premium calendar · FY {fy.replace('-', '–')}
        </h2>
        <p className="text-[13px] text-muted-foreground">
          {paidCount} of {all.length} paid · ₹{formatINRWhole(toGo)} to go
        </p>
      </div>
      {/* A phone scrolls the year sideways rather than squeezing twelve columns. */}
      <div className="overflow-x-auto">
        <ol className="grid min-w-[880px] grid-cols-12 gap-2">
          {months.map((m) => {
            const states = m.dues.map(stateOf);
            const isNext = states.includes('next');
            const allPaid = states.length > 0 && states.every((s) => s === 'paid');
            const labels = m.dues.map((d) => label(d.policy));
            const nextDue = m.dues.find((_, i) => states[i] === 'next');
            return (
              <li key={`${m.year}-${m.month}`} aria-label={`${MONTHS[m.month - 1]} ${m.year}`} className="flex min-w-0 flex-col gap-2">
                <div aria-hidden="true" className="flex h-[100px] flex-col-reverse border-b border-border">
                  {m.dues.map((d, i) => {
                    const look = GROUP_LOOK[coverGroup(d.policy.policyType)];
                    const upcoming = states[i] === 'upcoming';
                    return (
                      <div
                        key={`${d.policy.id}-${i}`}
                        className={cn(
                          'w-full',
                          // Only the top segment gets the rounded cap.
                          i === m.dues.length - 1 ? 'rounded-t-lg rounded-b-sm' : '',
                          upcoming ? cn('border-[1.5px] border-dashed', look.dashed) : look.solid,
                        )}
                        style={{ height: Math.max(4, Math.round((d.policy.premiumAmount / max) * BAR_MAX)) }}
                      />
                    );
                  })}
                </div>
                <p className={cn(m.total ? (isNext ? 'font-bold' : 'font-semibold') : 'font-semibold text-faint')}>
                  {MONTHS[m.month - 1]}
                </p>
                {m.total > 0 && (
                  <>
                    <p className="text-xs font-semibold tabular-nums">₹{formatINRWhole(m.total)}</p>
                    <p className="truncate text-[11px] text-muted-foreground" title={labels.join(', ')}>
                      {labels[0]}{labels.length > 1 ? ` +${labels.length - 1}` : ''}
                    </p>
                    <p className={cn('text-[11px]', isNext ? 'font-bold text-warning-ink' : states.includes('missed') ? 'text-danger-ink' : 'text-muted-foreground')}>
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
      </div>
    </section>
  );
}
