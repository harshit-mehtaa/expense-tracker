import { useId } from 'react';
import { Card, CardHead } from '@/components/ui/card';
import { compactRupees } from '@/components/investments/parts';
import { chartDelay } from '@/lib/chartUtils';
import { formatINRWhole } from '@/lib/indianFormat';
import { fyShort, splitByFY, type AmortisationStep } from '@/lib/loanMaths';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;
const totalInterest = (steps: AmortisationStep[]) => steps.reduce((s, x) => s + x.interest, 0);

/**
 * Each financial year's EMIs split into interest and principal, as stacked bars: the plan
 * after the prepayment being tried, over a dashed outline of the loan as it stands. Both
 * schedules come from the same browser maths as the planner, so the two always agree.
 * `dates[i]` is when EMI i falls; it must be at least as long as `base`.
 */
export function InterestByYear({ loanName, homeLoan, base, after, dates, prepayment, className }: {
  loanName: string;
  /** Adds the section 24(b) note, which only a home loan's interest qualifies for. */
  homeLoan?: boolean;
  base: AmortisationStep[];
  /** The schedule after the prepayment; null when nothing is being tried. */
  after: AmortisationStep[] | null;
  dates: Date[];
  prepayment: number;
  className?: string;
}) {
  const id = useId();
  const baseYears = splitByFY(base, dates);
  const afterYears = after ? splitByFY(after, dates) : null;
  const shown = afterYears ?? baseYears;
  const max = Math.max(...baseYears.map((y) => y.principal + y.interest), 1);
  const baseInterest = totalInterest(base);
  const sub = after
    ? `${loanName} after a ${compactRupees(prepayment)} prepayment. Interest left: ${compactRupees(totalInterest(after))} instead of ${compactRupees(baseInterest)}.`
    : `${loanName} as it stands. Interest left: ${compactRupees(baseInterest)}.`;
  const firstFy = baseYears[0];
  const partialFirst = firstFy && dates[0] && dates[0].getMonth() !== 3;
  // A 30-year loan has 30 bars: keep each at least 16px, and label every other one (or
  // every third) when they are that narrow, so the labels never run into each other.
  const n = baseYears.length;
  const labelEvery = n > 32 ? 3 : n > 16 ? 2 : 1;

  return (
    <Card role="region" aria-labelledby={`${id}-title`} className={className ?? 'p-5 sm:p-6'}>
      <CardHead
        id={`${id}-title`}
        title="Interest and principal by year"
        sub={sub}
        action={(
          <div aria-hidden="true" className="flex flex-wrap items-center gap-3 text-[12.5px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-warning" />Interest</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-primary" />Principal</span>
            {after && <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] border border-dashed border-muted-foreground/40 bg-track" />Without prepaying</span>}
          </div>
        )}
      />
      {baseYears.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">Nothing left to repay.</p>
      ) : (
        <>
          <div className="-mx-5 mt-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6" aria-hidden="true">
            <div style={{ minWidth: n * 16 }}>
              <div className="flex h-[200px] items-end gap-1.5">
                {baseYears.map((b, i) => {
                  const y = shown.find((s) => s.fy === b.fy);
                  return (
                    <div
                      key={b.fy}
                      className="chart-bar-y relative flex h-full flex-1 flex-col justify-end"
                      style={chartDelay(i, 25, 380)}
                    >
                      {after && (
                        <div
                          className="absolute inset-x-0 bottom-0 rounded-t-[4px] border border-dashed border-muted-foreground/40 bg-track/60"
                          style={{ height: `${((b.interest + b.principal) / max) * 100}%` }}
                        />
                      )}
                      {y ? (
                        <>
                          <div className="relative rounded-t-[4px] bg-warning transition-[height] duration-300 ease-out motion-reduce:transition-none" style={{ height: `${(y.interest / max) * 100}%` }} />
                          <div className="relative bg-primary transition-[height] duration-300 ease-out motion-reduce:transition-none" style={{ height: `${(y.principal / max) * 100}%` }} />
                        </>
                      ) : (
                        labelEvery === 1 && <span className="relative mb-2 text-center text-[11px] font-semibold text-success-ink">Free</span>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="mt-2 flex gap-1.5 text-center text-[11px] text-muted-foreground">
                {baseYears.map((b, i) => <span key={b.fy} className="min-w-0 flex-1 whitespace-nowrap">{i % labelEvery === 0 ? fyShort(b.fy) : ''}</span>)}
              </div>
            </div>
          </div>
          {/* The chart's text alternative: the same figures, for a screen reader. */}
          <table className="sr-only">
            <caption>Interest and principal paid each financial year{after ? ', after the prepayment' : ''}</caption>
            <thead><tr><th scope="col">Year</th><th scope="col">Interest</th><th scope="col">Principal</th></tr></thead>
            <tbody>
              {shown.map((y) => (
                <tr key={y.fy}><th scope="row">{fyShort(y.fy)}</th><td>{rupees(y.interest)}</td><td>{rupees(y.principal)}</td></tr>
              ))}
            </tbody>
          </table>
          {(partialFirst || homeLoan) && (
            <p className="mt-3 text-[12.5px] text-muted-foreground">
              {partialFirst ? `${fyShort(firstFy.fy)} counts only the EMIs still to come this year. ` : ''}
              {homeLoan && 'Under the old regime each co-owner can claim up to ₹2,00,000 of home-loan interest under section 24(b); the new regime allows none for a self-occupied home.'}
            </p>
          )}
        </>
      )}
    </Card>
  );
}
