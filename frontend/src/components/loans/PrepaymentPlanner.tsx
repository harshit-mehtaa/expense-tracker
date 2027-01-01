import { useId, useMemo, type ReactNode } from 'react';
import type { Loan } from '@/api/loans';
import { Card, CardHead } from '@/components/ui/card';
import { Slider } from '@/components/shared/Controls';
import { Segmented } from '@/components/shared/Segmented';
import { formatINRWhole, unmasked } from '@/lib/indianFormat';
import { addCalendarMonths, monthYear, nextEmiDate, simulatePrepayment, type PrepaymentMode } from '@/lib/loanMaths';
import { loanName } from './loanDisplay';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;
/** What the user is dialling in, so the hide-amounts eye leaves it alone; the results stay masked. */
const entered = (n: number) => `₹${unmasked.formatINRWhole(n)}`;
const months = (n: number) => `${n} month${n === 1 ? '' : 's'}`;

/** Big loans move in ₹50,000 steps like the design; small ones need a finer slider. */
export function prepaymentStep(outstanding: number): number {
  if (outstanding >= 2_000_000) return 50_000;
  if (outstanding >= 200_000) return 10_000;
  return 1_000;
}

/** Where the slider starts: ₹2 lakh, or half the loan if that is less, on a whole step. */
export function startingPrepayment(outstanding: number): number {
  const step = prepaymentStep(outstanding);
  return Math.min(200_000, Math.floor(outstanding / 2 / step) * step);
}

const MODES = [
  { value: 'keepEmi', label: 'Keep EMI, finish sooner' },
  { value: 'keepTenure', label: 'Keep end date, lower EMI' },
] as const;

/**
 * What a one-off prepayment today would do to the selected loan. Controlled: the page
 * holds the amount and the mode, so the interest-by-year chart below draws the same plan.
 * Worked out in the browser (lib/loanMaths) so the figures follow the slider; nothing is
 * saved. "Record prepayment" does that, after the backend's own preview.
 */
export function PrepaymentPlanner({ loan, now = new Date(), amount, mode, onAmount, onMode, headerAction, className }: {
  loan: Loan;
  now?: Date;
  amount: number;
  mode: PrepaymentMode;
  onAmount: (amount: number) => void;
  onMode: (mode: PrepaymentMode) => void;
  headerAction?: ReactNode;
  className?: string;
}) {
  const id = useId();
  const outstanding = loan.outstandingBalance;
  const step = prepaymentStep(outstanding);
  const max = Math.max(step, Math.floor(outstanding / step) * step);
  const outcome = useMemo(
    () => simulatePrepayment(outstanding, loan.interestRate, loan.emiAmount, amount),
    [outstanding, loan.interestRate, loan.emiAmount, amount],
  );
  const saved = outcome ? (mode === 'keepEmi' ? outcome.keepEmi.interestSaved : outcome.keepTenure.interestSaved) : 0;
  const endsOn = outcome && outcome.keepEmi.months > 0
    ? addCalendarMonths(nextEmiDate(loan.emiDate, now), outcome.keepEmi.months - 1)
    : null;

  return (
    <Card role="region" aria-labelledby={`${id}-title`} className={className ?? 'p-5 sm:p-6'}>
      {headerAction && <div className="mb-4">{headerAction}</div>}
      <CardHead id={`${id}-title`} title="Prepayment planner" sub={`Estimate lump-sum impact on ${loanName(loan)}`} />
      {!outcome ? (
        <p className="mt-4 text-sm text-muted-foreground">
          This loan's EMI does not cover monthly interest. Check the rate and EMI.
        </p>
      ) : (
        <>
          <div className="mt-5">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor={`${id}-amount`} className="text-[13px] font-medium">Prepay now</label>
              <span className="font-display text-[24px] font-semibold tabular-nums">{entered(amount)}</span>
            </div>
            <Slider
              id={`${id}-amount`}
              label="Prepayment amount"
              value={Math.min(amount, max)}
              min={0}
              max={max}
              step={step}
              valueText={entered(amount)}
              onChange={onAmount}
            />
            <div className="mt-1 flex justify-between text-[12px] text-muted-foreground">
              <span>₹0</span><span>{entered(max)}</span>
            </div>
          </div>
          <Segmented className="mt-4" label="After prepaying" value={mode} onChange={onMode} options={MODES} />
          <div className="mt-5 grid grid-cols-2 gap-3 rounded-2xl bg-muted p-4" aria-live="polite">
            <div>
              <p className="text-[12.5px] text-muted-foreground">Interest saved</p>
              <p className={saved > 0 ? 'font-display text-[20px] font-semibold text-success-ink' : 'font-display text-[20px] font-semibold'}>
                {rupees(saved)}
              </p>
            </div>
            {mode === 'keepEmi' ? (
              <div>
                <p className="text-[12.5px] text-muted-foreground">Loan ends</p>
                <p className="font-display text-[20px] font-semibold">
                  {outcome.closesLoan ? 'Closed' : endsOn ? monthYear(endsOn) : '—'}
                </p>
                <p className="text-[12px] text-muted-foreground">
                  {outcome.closesLoan ? 'Clears the loan today' : amount > 0 ? `${months(outcome.keepEmi.monthsSooner)} sooner` : 'No change'}
                </p>
              </div>
            ) : (
              <div>
                <p className="text-[12.5px] text-muted-foreground">New EMI</p>
                <p className="font-display text-[20px] font-semibold">{rupees(outcome.keepTenure.emi)}</p>
                <p className="text-[12px] text-muted-foreground">
                  {amount > 0 ? `${rupees(outcome.keepTenure.emiDrop)} less a month` : 'No change'}
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
