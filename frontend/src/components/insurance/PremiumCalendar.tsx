import type { ReactNode } from 'react';
import type { InsurancePolicy } from '@/api/insurance';
import { premiumCalendar, settledDue, daysFromToday } from '@/lib/premiumSchedule';
import { formatINRWhole } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';
import { Card, CardHead } from '@/components/ui/card';
import { typeNoun } from './insuranceDisplay';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type DueState = 'paid' | 'missed' | 'next' | 'upcoming';

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const rupees = (n: number) => `₹${formatINRWhole(n)}`;

/** A premium's chip, tinted by the tax section it counts under, as the design does. */
function chipTint(p: InsurancePolicy): string {
  if (p.is80dEligible) return 'bg-cyan/10';
  if (p.is80cEligible) return 'bg-violet/10';
  return 'bg-muted';
}

/**
 * Twelve month tiles, April to March: each premium that falls due that month, with what
 * it costs and where it stands. Only a policy's latest linked payment is known. A due on
 * or before the one it settled shows "Paid" (premiums are paid in order, or the policy
 * would have lapsed); a past due after it shows "No payment linked".
 */
export function PremiumCalendar({ policies, fy, now = new Date(), labelOf, action }: {
  policies: InsurancePolicy[];
  fy: string;
  now?: Date;
  /** Who and what, "Asha term". Defaults to the type alone, "Term". */
  labelOf?: (policy: InsurancePolicy) => string;
  /** The card head's control: the page's FY picker. */
  action?: ReactNode;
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
  const paidCount = all.filter((d) => stateOf(d) === 'paid').length;
  const toGo = all.filter((d) => stateOf(d) === 'next' || stateOf(d) === 'upcoming').reduce((s, d) => s + d.policy.premiumAmount, 0);

  return (
    <Card role="region" aria-labelledby="premium-calendar" className="p-5 sm:p-6">
      <CardHead
        id="premium-calendar"
        title="Premium calendar"
        sub={`FY ${fy.replace('-', '–')}, April to March`}
        action={action}
      />
      {/* A phone scrolls the year sideways rather than squeezing twelve columns. */}
      <div className="-mx-5 mt-4 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
        <ol className="grid min-w-[880px] grid-cols-12 gap-1.5">
          {months.map((m) => {
            const current = m.year === now.getFullYear() && m.month === now.getMonth() + 1;
            const past = m.year * 12 + m.month < now.getFullYear() * 12 + now.getMonth() + 1;
            return (
              <li
                key={`${m.year}-${m.month}`}
                aria-label={`${MONTHS[m.month - 1]} ${m.year}`}
                aria-current={current ? 'date' : undefined}
                className={cn('flex min-h-[132px] min-w-0 flex-col rounded-2xl border p-2.5', current ? 'border-primary/40 bg-primary/5' : 'border-border')}
              >
                <p className={cn('text-[13px] font-semibold', current ? 'text-primary-text' : past && 'text-muted-foreground')}>
                  {MONTHS[m.month - 1]}
                </p>
                <div className="mt-2 space-y-1.5">
                  {m.dues.map((d, i) => {
                    const state = stateOf(d);
                    const days = daysFromToday(d.date, now);
                    const when = `${d.date.getUTCDate()} ${MONTHS[d.date.getUTCMonth()]}`;
                    return (
                      <div
                        key={`${d.policy.id}-${i}`}
                        title={d.policy.policyName}
                        className={cn('rounded-lg px-2 py-1.5 text-[11.5px] leading-tight', chipTint(d.policy))}
                      >
                        <p className="truncate font-semibold">{label(d.policy)}</p>
                        <p className="tabular-nums">{rupees(d.policy.premiumAmount)}</p>
                        <p className={cn(
                          state === 'paid' && 'text-success-ink',
                          state === 'missed' && 'text-danger-ink',
                          state === 'next' && 'font-bold text-warning-ink',
                          state === 'upcoming' && 'text-muted-foreground',
                        )}>
                          {state === 'paid' ? 'Paid'
                            : state === 'missed' ? 'No payment linked'
                            : state === 'next' ? `${when}, in ${days} day${days === 1 ? '' : 's'}`
                            : when}
                        </p>
                      </div>
                    );
                  })}
                </div>
                {m.dues.length > 1 && (
                  <p className="mt-auto pt-2 text-[11.5px] font-semibold tabular-nums text-muted-foreground">{rupees(m.total)}</p>
                )}
              </li>
            );
          })}
        </ol>
      </div>
      <p className="mt-3 text-[12.5px] text-muted-foreground">
        {all.length === 0
          ? `Nothing falls due in FY ${fy.replace('-', '–')}.`
          : `${paidCount} of ${all.length} premiums paid, ${rupees(toGo)} still to pay this FY.`}
      </p>
    </Card>
  );
}
