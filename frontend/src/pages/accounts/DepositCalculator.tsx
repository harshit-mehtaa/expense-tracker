import { useState } from 'react';
import { Card, CardHead } from '@/components/ui/card';
import { Slider, Toggle } from '@/components/shared/Controls';
import { KV } from '@/components/shared/SectionHead';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/dateFormat';
import { quoteMaturity, type DepositKind } from '@/lib/depositMaths';
import { unmasked } from '@/lib/indianFormat';

/** The calculator quotes a what-if, not the user's money, so the hide-amounts eye leaves it alone. */
const rupees = (n: number) => `₹${unmasked.formatINRWhole(n)}`;

// The maturity calculator under the deposits: what a deposit you might open would come
// to. Frontend-only; the arithmetic is lib/depositMaths.

const RANGES: Record<DepositKind, { min: number; max: number; step: number; start: number; label: string }> = {
  FD: { min: 10_000, max: 50_00_000, step: 10_000, start: 5_00_000, label: 'Deposit amount' },
  RD: { min: 500, max: 1_00_000, step: 500, start: 10_000, label: 'Every month' },
};

/** Most banks add half a percent for a depositor aged 60 or more. */
const SENIOR_EXTRA = 0.5;
/** Interest a year above which the bank deducts TDS (s.194A), for others and for seniors. */
const TDS_LIMIT = { regular: 50_000, senior: 1_00_000 };

/** The date `months` from `from`, clamped to the month's last day (31 Jan + 1 month → 28/29 Feb). */
function addMonths(from: Date, months: number): Date {
  const d = new Date(from.getFullYear(), from.getMonth() + months, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(from.getDate(), last));
  return d;
}

export function DepositCalculator() {
  const [kind, setKind] = useState<DepositKind>('FD');
  const [amount, setAmount] = useState(RANGES.FD.start);
  const [rate, setRate] = useState(7.1);
  const [months, setMonths] = useState(24);
  const [senior, setSenior] = useState(false);
  const range = RANGES[kind];
  const rateUsed = rate + (senior ? SENIOR_EXTRA : 0);
  const quote = quoteMaturity(kind, amount, rateUsed, months);
  const perYear = quote.interest / (months / 12);
  const tdsLimit = senior ? TDS_LIMIT.senior : TDS_LIMIT.regular;
  const yieldPa = kind === 'FD' && quote.invested > 0 ? (quote.maturity / quote.invested) ** (12 / months) - 1 : rateUsed / 100;

  const pick = (next: DepositKind) => {
    setKind(next);
    setAmount(RANGES[next].start);
  };

  return (
    <Card role="region" aria-labelledby="calculator-title" className="p-5 sm:p-6">
      <CardHead id="calculator-title" title="Maturity calculator" sub="Quarterly compounding, as Indian banks quote it" />
      <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-5">
          <div role="group" aria-label="Deposit type" className="flex gap-1 self-start rounded-[14px] bg-muted p-1 sm:inline-flex">
            {(['FD', 'RD'] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => pick(k)}
                className={cn(
                  'h-10 rounded-[10px] px-[18px] text-sm font-semibold transition-colors',
                  kind === k ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {k === 'FD' ? 'Fixed deposit' : 'Recurring deposit'}
              </button>
            ))}
          </div>
          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-[13px] font-medium">{range.label}</span>
              <span className="font-display text-[18px] font-semibold tabular-nums" aria-hidden="true">{rupees(amount)}</span>
            </div>
            <Slider label={range.label} value={amount} min={range.min} max={range.max} step={range.step} onChange={setAmount} valueText={rupees(amount)} />
          </div>
          <div>
            <div className="flex items-baseline justify-between">
              <span className="text-[13px] font-medium">Tenure</span>
              <span className="font-display text-[18px] font-semibold tabular-nums" aria-hidden="true">{months} months</span>
            </div>
            <Slider label="Tenure" value={months} min={3} max={120} step={1} onChange={setMonths} valueText={`${months} months`} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">
              Interest rate, % a year
              <input
                type="number"
                step="0.05"
                min="1"
                max="12"
                value={rate}
                onChange={(e) => setRate(Number(e.target.value) || 0)}
                className="h-11 rounded-xl border border-border bg-card px-3.5 text-[14px] font-normal tabular-nums focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </label>
            <div className="flex items-end">
              <div className="flex h-11 w-full items-center justify-between gap-3 rounded-xl border border-border px-3.5 text-[14px]">
                <span id="calc-senior">Senior citizen, +{SENIOR_EXTRA.toFixed(2)}%</span>
                <Toggle checked={senior} onChange={setSenior} labelledBy="calc-senior" />
              </div>
            </div>
          </div>
        </div>
        <div className="rounded-2xl bg-muted p-5" aria-live="polite">
          <p className="text-[13px] text-muted-foreground">Maturity value on {formatDate(addMonths(new Date(), months))}</p>
          <p className="mt-1 font-display text-[32px] font-semibold leading-tight tracking-[-0.02em] tabular-nums" data-testid="calculator-maturity">
            {rupees(quote.maturity)}
          </p>
          <dl className="mt-3 border-t border-border pt-1">
            <KV k={kind === 'FD' ? 'You deposit' : `You deposit over ${months} months`}>{rupees(quote.invested)}</KV>
            <KV k="Interest earned"><span className="text-success-ink">{rupees(quote.interest)}</span></KV>
            <KV k="Rate used">{rateUsed.toFixed(2)}%</KV>
            <KV k="Effective yield">{(yieldPa * 100).toFixed(2)}% a year</KV>
          </dl>
          <p className={cn('mt-3 rounded-xl px-3 py-2.5 text-[12.5px] leading-snug', perYear > tdsLimit ? 'bg-caution/15 text-caution-ink' : 'bg-card text-muted-foreground')}>
            {perYear > tdsLimit
              ? <>About {rupees(perYear)} of interest a year, above {rupees(tdsLimit)}, so the bank deducts 10% TDS unless you are eligible to submit Form {senior ? '15H' : '15G'}.</>
              : <>Interest stays under {rupees(tdsLimit)} a year, so the bank won’t deduct TDS.</>}
          </p>
        </div>
      </div>
    </Card>
  );
}
