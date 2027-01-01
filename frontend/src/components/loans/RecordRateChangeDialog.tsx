import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { Segmented } from '@/components/shared/Segmented';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import {
  loansApi, type Loan, type RateChangeAdjust, type RateChangeReason,
} from '@/api/loans';
import { invalidateNetWorth, invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { useToast } from '@/contexts/ToastContext';
import { useDebounced } from '@/hooks/useDebounced';
import { formatINRWhole } from '@/lib/indianFormat';
import { formatDate, toDateInputValue } from '@/lib/dateFormat';
import { MAX_SIMULATED_RATE, monthYear } from '@/lib/loanMaths';
import { cn } from '@/lib/utils';
import {
  ADJUST_LABELS, RATE_CHANGE_REASONS, loanName, localDay, rateTypeChip, spreadChip,
} from './loanDisplay';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;

/** How far the slider reaches either side of today's rate. */
const SLIDER_REACH = 3;
const STEP = 0.05;

/** Rates compared to the paisa of a percent, as stored (Decimal 5,2). */
const round2 = (n: number) => Math.round(n * 100) / 100;

/** "+0.25%", "−0.50%", or "No change". */
function rateDiff(from: number, to: number): string {
  const d = round2(to - from);
  if (d === 0) return 'No change';
  return `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}%`;
}

/** Whole months between two dates, signed: positive when `to` is later. */
function monthsBetween(from: Date, to: Date): number {
  return (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
}

function monthsPhrase(n: number): string {
  if (n === 0) return 'Same month';
  const abs = Math.abs(n);
  return `${abs} month${abs === 1 ? '' : 's'} ${n > 0 ? 'later' : 'sooner'}`;
}

/** The figures under "What should change?", as the server works them out. */
function Tile({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn(
        'text-lg font-bold tabular-nums',
        tone === 'good' && 'text-success-ink',
        tone === 'bad' && 'text-warning-ink',
      )}
      >
        {value}
      </span>
    </div>
  );
}

const loanOption = (l: Loan) => `${loanName(l)} · ${rupees(l.outstandingBalance)} left`;

/**
 * Record a change to a loan's rate: the bank moved its benchmark, a fixed period ended,
 * or the margin was renegotiated. From today or earlier it applies at once; from a later
 * day it is kept pending and applied on that day. What it does — a new end date at the
 * same EMI, or a new EMI to the same end date — is worked out by the server exactly as
 * saving does, so the preview is what gets saved.
 */
export function RecordRateChangeDialog({ loans, initialLoanId, initialRate, initialAdjust, onSaved, onClose }: {
  /** Loans that are still running. */
  loans: Loan[];
  initialLoanId?: string;
  /** Optional rate pre-filled from the simulator; ignored if `initialLoanId` fell back to another loan. */
  initialRate?: number;
  /** Optional adjustment mode pre-filled from the simulator; ignored on fallback. */
  initialAdjust?: RateChangeAdjust;
  /** Called once a rate change saves cleanly so callers can reset any simulator state. */
  onSaved?: () => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  // A loan not on offer (closed meanwhile) falls back to the first that is.
  const matchedInitial = !!initialLoanId && loans.some((l) => l.id === initialLoanId);
  const initialId = matchedInitial ? initialLoanId : loans[0]?.id ?? '';
  const [loanId, setLoanId] = useState(initialId);
  const loan = loans.find((l) => l.id === loanId);
  const current = round2(Number(loan?.interestRate ?? 0));
  const min = Math.max(STEP, round2(current - SLIDER_REACH));
  const max = Math.min(MAX_SIMULATED_RATE, round2(current + SLIDER_REACH));
  const [rate, setRate] = useState(() => (
    matchedInitial && initialRate != null && Number.isFinite(initialRate)
      ? Math.min(max, Math.max(min, round2(initialRate)))
      : current
  ));
  const [effectiveFrom, setEffectiveFrom] = useState(toDateInputValue(new Date()));
  const [reason, setReason] = useState<RateChangeReason>('BENCHMARK_CHANGED');
  const [fee, setFee] = useState('');
  const [adjust, setAdjust] = useState<RateChangeAdjust>(
    matchedInitial && initialAdjust ? initialAdjust : (loan?.rateChangeAdjust ?? 'KEEP_EMI'),
  );

  // A different loan starts from its own rate and its own default.
  const pickLoan = (id: string) => {
    const next = loans.find((l) => l.id === id);
    setLoanId(id);
    setRate(round2(Number(next?.interestRate ?? 0)));
    setAdjust(next?.rateChangeAdjust ?? 'KEEP_EMI');
  };

  const today = toDateInputValue(new Date());
  const waits = effectiveFrom > today;
  const changed = round2(rate) !== current;
  const feeAmount = Number(fee) > 0 ? Number(fee) : null;
  const feeInvalid = fee.trim() !== '' && !(Number(fee) >= 0);

  // The slider moves in small steps; the preview waits for it to settle. A string, so
  // the debounce sees a change only when an input really changes.
  const key = `${loanId}|${round2(rate)}|${effectiveFrom}|${adjust}`;
  const settled = useDebounced(key, 250) === key;
  const preview = useQuery({
    queryKey: ['loan-rate-preview', key],
    queryFn: () => loansApi.previewRateChange(loanId, { newRate: round2(rate), effectiveFrom, adjust }),
    enabled: !!loan && changed && !!effectiveFrom && settled,
    retry: false,
  });
  const plan = preview.data;
  const previewError = (preview.error as any)?.response?.data?.message as string | undefined;
  const blocker = plan && !plan.ok ? plan.message : previewError;

  const save = useMutation({
    mutationFn: () => loansApi.recordRateChange(loanId, {
      newRate: round2(rate), effectiveFrom, reason, adjust, feeAmount,
    }),
    onSuccess: () => {
      // The loan, its schedule, its history and — when a fee was paid — the ledger.
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['loan-amort', loanId] });
      qc.invalidateQueries({ queryKey: ['loan-rate-changes', loanId] });
      invalidateNetWorth(qc);
      // A fee is a ledger expense from the EMI account (or cash).
      if (feeAmount) invalidateTransactionMutationCaches(qc);
      toast({
        title: waits ? `New rate saved (effective ${formatDate(localDay(effectiveFrom))})` : 'New rate saved',
        variant: 'success',
      });
      onSaved?.();
      onClose();
    },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Could not save the new rate', variant: 'error' }),
  });

  const canSave = !!loan && changed && !!effectiveFrom && !feeInvalid && !!plan?.ok && !preview.isFetching && !save.isPending;
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (canSave) save.mutate();
  };

  const chips = loan ? [rateTypeChip(loan), spreadChip(loan)].filter(Boolean) as string[] : [];
  const currentEnd = plan?.ok ? localDay(plan.currentEndDate) : null;

  return (
    <Dialog
      title="Record rate change"
      subtitle="Recorded from the date it applies"
      onClose={onClose}
      onSubmit={onSubmit}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={!canSave}>{save.isPending ? 'Saving…' : 'Save new rate'}</Button>
      </>}
    >
      <Field id="rate-loan" label="Loan" required>
        <select id="rate-loan" value={loanId} onChange={(e) => pickLoan(e.target.value)} className={FIELD} data-autofocus="">
          {loans.map((l) => <option key={l.id} value={l.id}>{loanOption(l)}</option>)}
        </select>
      </Field>

      {loan && (
        <ul aria-label="Today's rate" className="-mt-1 flex flex-wrap gap-2">
          <li className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary-text">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-primary" />
            Now {current.toFixed(2)}%
          </li>
          {chips.map((c) => (
            <li key={c} className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-subtle">{c}</li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-3">
        <div className="flex items-end justify-between gap-3">
          <label htmlFor="rate-new" className="text-[13px] font-semibold text-subtle">New rate</label>
          <div className="flex items-baseline gap-2">
            <span className="text-xs text-muted-foreground">{rateDiff(current, rate)}</span>
            <output htmlFor="rate-new" className="figure text-[28px] leading-none tracking-[-0.03em]">{round2(rate).toFixed(2)}%</output>
          </div>
        </div>
        <input
          id="rate-new"
          type="range"
          min={min}
          max={max}
          step={STEP}
          value={rate}
          onChange={(e) => setRate(round2(Number(e.target.value)))}
          aria-valuetext={`${round2(rate).toFixed(2)}%, ${changed ? rateDiff(current, rate) : 'no change'} from ${current.toFixed(2)}%`}
          className="w-full accent-primary"
        />
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(200px,100%),1fr))] gap-3.5">
        <Field id="rate-from" label="Effective from" required>
          <input id="rate-from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} className={FIELD} />
        </Field>
        <Field id="rate-reason" label="Why it changed">
          <select id="rate-reason" value={reason} onChange={(e) => setReason(e.target.value as RateChangeReason)} className={FIELD}>
            {Object.entries(RATE_CHANGE_REASONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field
          id="rate-fee"
          label="Fee paid"
          optional
          hint="For switching to a lower spread, if any"
          error={feeInvalid ? 'Enter the fee in rupees' : undefined}
        >
          <AmountInput id="rate-fee" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0" invalid={feeInvalid} />
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <span id="rate-adjust" className="text-[13px] font-semibold text-subtle">What should change?</span>
        <Segmented
          labelledBy="rate-adjust"
          value={adjust}
          onChange={setAdjust}
          options={(Object.keys(ADJUST_LABELS) as RateChangeAdjust[]).map((v) => ({ value: v, label: ADJUST_LABELS[v] }))}
        />
        <p className="text-xs text-muted-foreground">Banks typically adjust tenure by default. Match your lender's notice.</p>
      </div>

      {!changed ? (
        <p className="text-sm text-muted-foreground">Select a new rate to preview the impact.</p>
      ) : blocker ? (
        <p role="alert" className="text-sm font-semibold text-danger-ink">{blocker}</p>
      ) : plan?.ok ? (
        <section aria-label="What this does" aria-live="polite" className="flex flex-col gap-2">
          {plan.waits && (
            <p className="text-xs text-muted-foreground">
              Based on current balance; recalculated on {formatDate(localDay(effectiveFrom))}.
            </p>
          )}
          <div className="grid grid-cols-3 gap-3 rounded-2xl bg-muted/60 p-4">
            {adjust === 'KEEP_EMI' ? <>
              <Tile label="Loan now ends" value={monthYear(localDay(plan.newEndDate))} />
              <Tile
                label={`Compared with ${currentEnd ? monthYear(currentEnd) : 'now'}`}
                value={currentEnd ? monthsPhrase(monthsBetween(currentEnd, localDay(plan.newEndDate))) : '—'}
                tone={currentEnd && monthsBetween(currentEnd, localDay(plan.newEndDate)) > 0 ? 'bad' : 'good'}
              />
              <Tile label="Interest over the loan" value={rupees(plan.interestAfter)} />
            </> : <>
              <Tile label="New EMI" value={rupees(plan.newEmi)} />
              <Tile
                label="Change"
                value={`${plan.newEmi >= Number(loan?.emiAmount) ? '+' : '−'}${rupees(Math.abs(plan.newEmi - Number(loan?.emiAmount)))} a month`}
                tone={plan.newEmi > Number(loan?.emiAmount) ? 'bad' : 'good'}
              />
              <Tile label="Still ends" value={monthYear(localDay(plan.newEndDate))} />
            </>}
          </div>
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">Calculating…</p>
      )}

      <p className="text-[13px] text-muted-foreground">
        Also applies to fixed-rate loans when a fixed term ends or resets.
      </p>
    </Dialog>
  );
}
