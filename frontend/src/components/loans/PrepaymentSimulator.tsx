import { useId, useMemo, useState } from 'react';
import type { Loan } from '@/api/loans';
import { formatINRWhole, unmasked } from '@/lib/indianFormat';
import { addCalendarMonths, monthYear, nextEmiDate, simulatePrepayment } from '@/lib/loanMaths';
import { cn } from '@/lib/utils';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;
/** What the user is dialling in, so the hide-amounts eye leaves it alone; the results stay masked. */
const entered = (n: number) => `₹${unmasked.formatINRWhole(n)}`;
const QUICK = [
  { label: '₹2L', value: 200_000 },
  { label: '₹5L', value: 500_000 },
  { label: '₹10L', value: 1_000_000 },
];

/** Big loans move in ₹50,000 steps like the design; small ones need a finer slider. */
function stepFor(outstanding: number): number {
  if (outstanding >= 2_000_000) return 50_000;
  if (outstanding >= 200_000) return 10_000;
  return 1_000;
}

const months = (n: number) => `${n} month${n === 1 ? '' : 's'}`;

/**
 * What a one-off prepayment today would do, both ways a lender can apply it. Worked out
 * in the browser (lib/loanMaths) so the figures follow the slider; nothing is saved —
 * "Record prepayment" in the header does that, after the backend's own simulation.
 */
export function PrepaymentSimulator({ loan, now = new Date() }: { loan: Loan; now?: Date }) {
  const inputId = useId();
  const outstanding = loan.outstandingBalance;
  const step = stepFor(outstanding);
  const max = Math.max(step, Math.floor(outstanding / step) * step);
  const [amount, setAmount] = useState(() => Math.min(200_000, Math.floor(outstanding / 2 / step) * step));

  const outcome = useMemo(
    () => simulatePrepayment(outstanding, loan.interestRate, loan.emiAmount, amount),
    [outstanding, loan.interestRate, loan.emiAmount, amount],
  );
  const endsOn = outcome && outcome.keepEmi.months > 0
    ? addCalendarMonths(nextEmiDate(loan.emiDate, now), outcome.keepEmi.months - 1)
    : null;

  return (
    <section data-card="" aria-labelledby={`${inputId}-title`} className="flex min-w-0 flex-col gap-[18px] rounded-3xl border border-border bg-card p-5 sm:p-7">
      <h2 id={`${inputId}-title`} className="eyebrow">Prepayment simulator</h2>
      {!outcome ? (
        <p className="text-sm text-muted-foreground">
          This loan’s EMI does not cover a month’s interest, so there is no schedule to
          simulate. Check its rate and EMI.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-2.5">
            <label htmlFor={inputId} className="flex items-baseline justify-between gap-2.5">
              <span className="text-muted-foreground">One-time prepayment</span>
              <span className="figure text-[28px] tracking-[-0.03em]">{entered(amount)}</span>
            </label>
            <input
              id={inputId}
              type="range"
              min={0}
              max={max}
              step={step}
              value={Math.min(amount, max)}
              aria-valuetext={entered(amount)}
              onChange={(e) => setAmount(Number(e.target.value))}
              className="h-7 w-full accent-[hsl(var(--primary))]"
            />
            <div className="flex flex-wrap gap-2" role="group" aria-label="Quick amounts">
              {QUICK.map((q) => (
                <button
                  key={q.value}
                  type="button"
                  aria-pressed={amount === q.value}
                  disabled={q.value > outstanding}
                  onClick={() => setAmount(q.value)}
                  className={cn(
                    'h-10 rounded-full border px-3.5 text-[13px] font-semibold transition-colors disabled:opacity-40',
                    amount === q.value
                      ? 'border-primary bg-primary/[0.08] text-primary-text'
                      : 'border-border bg-muted/60 text-foreground hover:bg-muted',
                  )}
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-1 rounded-[18px] bg-success/[0.12] p-[18px]" aria-live="polite">
            <span className="text-xs font-semibold text-success-ink">Keep the EMI, finish early</span>
            <span className="figure text-[30px] leading-tight tracking-[-0.03em] text-success-ink">
              {rupees(outcome.keepEmi.interestSaved)} saved
            </span>
            <span className="text-[13px] text-foreground/80">
              {outcome.closesLoan
                ? 'Clears the loan today'
                : `${months(outcome.keepEmi.monthsSooner)} sooner${endsOn ? ` · ends ${monthYear(endsOn)}` : ''}`}
            </span>
          </div>

          <div className="flex flex-col gap-1 rounded-[18px] bg-muted/60 p-[18px]">
            <span className="text-xs font-semibold text-muted-foreground">Or keep the end date, lower the EMI</span>
            <span className="text-xl font-bold">{rupees(outcome.keepTenure.emi)} a month</span>
            <span className="text-[13px] text-muted-foreground">{rupees(outcome.keepTenure.emiDrop)} less</span>
          </div>
        </>
      )}
    </section>
  );
}
