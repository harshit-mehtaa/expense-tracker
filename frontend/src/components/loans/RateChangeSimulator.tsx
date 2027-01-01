import { useId, useMemo, type ReactNode } from 'react';
import type { Loan, RateChangeAdjust } from '@/api/loans';
import { Card, CardHead } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/shared/Controls';
import { formatINRWhole } from '@/lib/indianFormat';
import {
  MAX_SIMULATED_RATE, addCalendarMonths, monthYear, nextEmiDate, simulateRateChange,
  type PrepaymentMode,
} from '@/lib/loanMaths';
import { cn } from '@/lib/utils';
import { loanName } from './loanDisplay';

const SLIDER_REACH = 3;
const STEP = 0.05;
const DELTA_STEPS = [-0.5, -0.25, 0.25, 0.5, 1] as const;

const round2 = (n: number) => Math.round(n * 100) / 100;
const rupees = (n: number) => `₹${formatINRWhole(Math.abs(n))}`;
const signedRupees = (n: number) => {
  if (Math.round(n) === 0) return 'No change';
  return `${n > 0 ? '+' : '−'}${rupees(n)}`;
};
const monthsLabel = (n: number) => `${n} month${n === 1 ? '' : 's'}`;

function rateDeltaLabel(from: number, to: number): string {
  const diff = round2(to - from);
  if (diff === 0) return 'No change';
  return `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(2)}%`;
}

function tenureDeltaLabel(delta: number): string {
  if (delta === 0) return 'No change';
  return delta > 0 ? `+${monthsLabel(delta)}` : `${monthsLabel(Math.abs(delta))} sooner`;
}

function failureNote(reason: 'EMI_TOO_LOW' | 'TOO_LONG'): string {
  return reason === 'EMI_TOO_LOW'
    ? 'EMI does not cover monthly interest at this rate.'
    : 'Stretches past 30 years at this rate.';
}

/**
 * Interactive what-if simulator comparing the two ways lenders apply a rate reset:
 * keeping the EMI fixed (changing tenure) vs keeping tenure fixed (changing EMI).
 * Controlled by the Loans page so `InterestByYear` stays in sync with the chosen option.
 */
export function RateChangeSimulator({
  loan,
  now = new Date(),
  newRate,
  mode,
  onRate,
  onMode,
  onRecord,
  headerAction,
  className,
}: {
  loan: Loan;
  now?: Date;
  newRate: number;
  mode: PrepaymentMode;
  onRate: (rate: number) => void;
  onMode: (mode: PrepaymentMode) => void;
  onRecord?: (rate: number, adjust: RateChangeAdjust) => void;
  headerAction?: ReactNode;
  className?: string;
}) {
  const id = useId();
  const current = round2(loan.interestRate);
  const min = Math.max(STEP, round2(current - SLIDER_REACH));
  const max = Math.min(MAX_SIMULATED_RATE, round2(current + SLIDER_REACH));
  const clampedRate = Math.min(max, Math.max(min, round2(newRate)));
  const changed = clampedRate !== current;

  const outcome = useMemo(
    () => simulateRateChange(loan.outstandingBalance, loan.interestRate, loan.emiAmount, clampedRate),
    [loan.outstandingBalance, loan.interestRate, loan.emiAmount, clampedRate],
  );

  const effectiveMode: PrepaymentMode = outcome?.keepEmi.ok ? mode : 'keepTenure';
  const firstNext = nextEmiDate(loan.emiDate, now);
  const keepEmiEnd = outcome?.keepEmi.ok && outcome.keepEmi.months > 0
    ? addCalendarMonths(firstNext, outcome.keepEmi.months - 1)
    : null;
  const keepTenureEnd = outcome && outcome.keepTenure.months > 0
    ? addCalendarMonths(firstNext, outcome.keepTenure.months - 1)
    : null;

  const verdict = (() => {
    if (!outcome) return null;
    if (!changed) return 'Move the slider or pick a step to compare keeping your EMI versus keeping your tenure.';
    if (!outcome.keepEmi.ok) return 'Keeping your current EMI is not viable at this rate — adjust the EMI instead.';
    const diff = outcome.keepEmi.totalInterest - outcome.keepTenure.totalInterest;
    if (Math.round(Math.abs(diff)) === 0) return 'Both options carry virtually the same total interest.';
    if (diff > 0) {
      const extra = outcome.keepEmi.monthsDelta > 0 ? ` and avoids ${monthsLabel(outcome.keepEmi.monthsDelta)} of extra tenure` : '';
      return `Adjusting your EMI saves ${rupees(diff)} in interest${extra} compared with keeping the EMI fixed.`;
    }
    const sooner = outcome.keepEmi.monthsDelta < 0 ? ` and finishes ${monthsLabel(Math.abs(outcome.keepEmi.monthsDelta))} sooner` : '';
    return `Keeping your current EMI saves ${rupees(diff)} more in interest${sooner} than lowering the EMI.`;
  })();

  const presets = DELTA_STEPS
    .map((d) => ({ delta: d, target: round2(current + d) }))
    .filter((p) => p.target >= min && p.target <= max);

  return (
    <Card role="region" aria-labelledby={`${id}-title`} className={className ?? 'p-5 sm:p-6'}>
      {headerAction && <div className="mb-4">{headerAction}</div>}
      <CardHead
        id={`${id}-title`}
        title="Rate change simulator"
        sub={`Compare EMI vs tenure on ${loanName(loan)} (now ${current.toFixed(2)}%)`}
      />
      {!outcome ? (
        <p className="mt-4 text-sm text-muted-foreground">
          This loan&apos;s EMI does not cover monthly interest. Check the rate and EMI.
        </p>
      ) : (
        <>
          <div className="mt-5">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor={`${id}-rate`} className="text-[13px] font-medium">Simulated rate</label>
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-medium text-muted-foreground">{rateDeltaLabel(current, clampedRate)}</span>
                <span className="font-display text-[24px] font-semibold tabular-nums">{clampedRate.toFixed(2)}%</span>
              </div>
            </div>
            <Slider
              id={`${id}-rate`}
              label="Simulated interest rate"
              value={clampedRate}
              min={min}
              max={max}
              step={STEP}
              valueText={`${clampedRate.toFixed(2)}%, ${rateDeltaLabel(current, clampedRate)} from ${current.toFixed(2)}%`}
              onChange={(v) => onRate(round2(v))}
            />
            <div className="mt-1 flex justify-between text-[12px] text-muted-foreground">
              <span>{min.toFixed(2)}%</span>
              <span>{max.toFixed(2)}%</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Quick rate steps">
              {presets.map((p) => {
                const active = clampedRate === p.target;
                return (
                  <button
                    key={p.delta}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onRate(p.target)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums transition-colors',
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-muted/50 text-foreground hover:bg-muted',
                    )}
                  >
                    {p.delta > 0 ? `+${p.delta.toFixed(2)}%` : `−${Math.abs(p.delta).toFixed(2)}%`}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Side-by-side EMI vs Tenure comparison — selecting a card drives InterestByYear */}
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2" aria-live="polite">
            <button
              type="button"
              disabled={!outcome.keepEmi.ok}
              aria-pressed={effectiveMode === 'keepEmi'}
              onClick={() => outcome.keepEmi.ok && onMode('keepEmi')}
              className={cn(
                'flex flex-col rounded-2xl border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-65',
                effectiveMode === 'keepEmi'
                  ? 'border-primary bg-primary/[0.06] ring-1 ring-primary'
                  : 'border-border bg-muted/50 hover:bg-muted',
              )}
            >
              <span className="text-[12px] font-semibold text-muted-foreground">Keep EMI · change tenure</span>
              {outcome.keepEmi.ok ? (
                <>
                  <span className="mt-1 font-display text-[19px] font-semibold tabular-nums">
                    {keepEmiEnd ? monthYear(keepEmiEnd) : '—'}
                  </span>
                  <span
                    className={cn(
                      'text-[12px] font-semibold',
                      outcome.keepEmi.monthsDelta > 0
                        ? 'text-warning-ink'
                        : outcome.keepEmi.monthsDelta < 0
                          ? 'text-success-ink'
                          : 'text-muted-foreground',
                    )}
                  >
                    {tenureDeltaLabel(outcome.keepEmi.monthsDelta)}
                  </span>
                  <span className="mt-2.5 text-[11.5px] text-muted-foreground">
                    EMI stays {rupees(loan.emiAmount)}
                  </span>
                  <span className="mt-0.5 text-[11.5px] text-muted-foreground">
                    Interest {rupees(outcome.keepEmi.totalInterest)} ({signedRupees(outcome.keepEmi.interestDelta)})
                  </span>
                </>
              ) : (
                <span className="mt-1.5 text-[12.5px] font-medium text-danger-ink">
                  {failureNote(outcome.keepEmi.reason)}
                </span>
              )}
            </button>

            <button
              type="button"
              aria-pressed={effectiveMode === 'keepTenure'}
              onClick={() => onMode('keepTenure')}
              className={cn(
                'flex flex-col rounded-2xl border p-3.5 text-left transition-colors',
                effectiveMode === 'keepTenure'
                  ? 'border-primary bg-primary/[0.06] ring-1 ring-primary'
                  : 'border-border bg-muted/50 hover:bg-muted',
              )}
            >
              <span className="text-[12px] font-semibold text-muted-foreground">Keep tenure · change EMI</span>
              <span className="mt-1 font-display text-[19px] font-semibold tabular-nums">
                {rupees(outcome.keepTenure.emi)}
              </span>
              <span
                className={cn(
                  'text-[12px] font-semibold',
                  Math.round(outcome.keepTenure.emiDelta) > 0
                    ? 'text-warning-ink'
                    : Math.round(outcome.keepTenure.emiDelta) < 0
                      ? 'text-success-ink'
                      : 'text-muted-foreground',
                )}
              >
                {Math.round(outcome.keepTenure.emiDelta) === 0
                  ? 'No change'
                  : `${signedRupees(outcome.keepTenure.emiDelta)} a month`}
              </span>
              <span className="mt-2.5 text-[11.5px] text-muted-foreground">
                Ends {keepTenureEnd ? monthYear(keepTenureEnd) : '—'}
              </span>
              <span className="mt-0.5 text-[11.5px] text-muted-foreground">
                Interest {rupees(outcome.keepTenure.totalInterest)} ({signedRupees(outcome.keepTenure.interestDelta)})
              </span>
            </button>
          </div>

          {verdict && (
            <p className="mt-3 rounded-xl bg-muted/60 px-3.5 py-2.5 text-[12.5px] leading-snug text-muted-foreground" aria-live="polite">
              {verdict}
            </p>
          )}

          {onRecord && changed && (
            <div className="mt-3.5 flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onRecord(clampedRate, effectiveMode === 'keepEmi' ? 'KEEP_EMI' : 'KEEP_TENURE')}
              >
                Record this rate change
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
