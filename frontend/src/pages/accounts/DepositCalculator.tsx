import { useState } from 'react';
import { cn } from '@/lib/utils';
import { quoteMaturity, type DepositKind } from '@/lib/depositMaths';
import { unmasked } from '@/lib/indianFormat';

/** The calculator quotes a what-if, not the user's money, so the hide-amounts eye leaves it alone. */
const rupees = (n: number) => `₹${unmasked.formatINRWhole(n)}`;

// The maturity calculator under Your deposits: what a deposit you might open would come
// to. Frontend-only; the arithmetic is lib/depositMaths.

const RANGES: Record<DepositKind, { min: number; max: number; step: number; start: number; label: string }> = {
  FD: { min: 10_000, max: 50_00_000, step: 10_000, start: 5_00_000, label: 'Deposit amount' },
  RD: { min: 500, max: 1_00_000, step: 500, start: 10_000, label: 'Every month' },
};

/** 24 → "2 yr", 18 → "1 yr 6 mo", 3 → "3 mo". */
function tenureText(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return [years ? `${years} yr` : '', rest ? `${rest} mo` : ''].filter(Boolean).join(' ');
}

const SLIDER = 'h-7 w-full cursor-pointer accent-primary';
const FIGURE = 'font-display text-[22px] font-semibold tabular-nums';

export function DepositCalculator() {
  const [kind, setKind] = useState<DepositKind>('FD');
  const [amount, setAmount] = useState(RANGES.FD.start);
  const [rate, setRate] = useState(7.1);
  const [months, setMonths] = useState(24);
  const range = RANGES[kind];
  const quote = quoteMaturity(kind, amount, rate, months);
  const investedPct = quote.maturity > 0 ? (quote.invested / quote.maturity) * 100 : 100;

  const pick = (next: DepositKind) => {
    setKind(next);
    setAmount(RANGES[next].start);
  };

  return (
    <div className="flex flex-wrap gap-5">
      <section data-card="" aria-labelledby="calculator-title" className="flex min-w-0 flex-[3_1_460px] flex-col gap-[18px] rounded-3xl border border-border bg-card p-5 sm:p-7">
        <h2 id="calculator-title" className="eyebrow">Maturity calculator</h2>
        <div role="group" aria-label="Deposit type" className="flex gap-1 self-start rounded-[14px] bg-muted p-1">
          {(['FD', 'RD'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => pick(k)}
              className={cn(
                'h-10 rounded-[10px] px-[18px] text-sm font-bold transition-colors',
                kind === k ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {k === 'FD' ? 'Fixed deposit' : 'Recurring deposit'}
            </button>
          ))}
        </div>
        <label className="flex flex-col gap-2">
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-[13px] font-semibold text-subtle">{range.label}</span>
            <span className={FIGURE} aria-hidden="true">{rupees(amount)}</span>
          </span>
          <input
            type="range"
            min={range.min}
            max={range.max}
            step={range.step}
            value={amount}
            aria-valuetext={rupees(amount)}
            onChange={(e) => setAmount(Number(e.target.value))}
            className={SLIDER}
          />
        </label>
        <label className="flex flex-col gap-2">
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-[13px] font-semibold text-subtle">Interest rate</span>
            <span className={FIGURE} aria-hidden="true">{rate.toFixed(2)}%</span>
          </span>
          <input
            type="range"
            min={5}
            max={9}
            step={0.05}
            value={rate}
            aria-valuetext={`${rate.toFixed(2)}%`}
            onChange={(e) => setRate(Number(e.target.value))}
            className={SLIDER}
          />
        </label>
        <label className="flex flex-col gap-2">
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-[13px] font-semibold text-subtle">Tenure</span>
            <span className={FIGURE} aria-hidden="true">{tenureText(months)}</span>
          </span>
          <input
            type="range"
            min={3}
            max={120}
            step={3}
            value={months}
            aria-valuetext={tenureText(months)}
            onChange={(e) => setMonths(Number(e.target.value))}
            className={SLIDER}
          />
        </label>
      </section>

      <section data-card="" aria-labelledby="quote-title" className="flex min-w-0 flex-[2_1_320px] flex-col gap-[18px] rounded-3xl border border-border bg-card p-5 sm:p-7">
        <h2 id="quote-title" className="eyebrow">You’ll get</h2>
        <p className="font-display text-[44px] font-semibold leading-none tracking-[-0.03em] tabular-nums" data-testid="calculator-maturity">
          {rupees(quote.maturity)}
        </p>
        <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
          <div className="bg-cyan" style={{ width: `${investedPct}%` }} />
          <div className="bg-success" style={{ width: `${100 - investedPct}%` }} />
        </div>
        <dl className="flex flex-col gap-2.5">
          <div className="flex justify-between gap-3">
            <dt className="flex items-center gap-2 text-subtle"><span className="h-2.5 w-2.5 rounded-[3px] bg-cyan" aria-hidden="true" />You put in</dt>
            <dd className="font-bold tabular-nums">{rupees(quote.invested)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="flex items-center gap-2 text-subtle"><span className="h-2.5 w-2.5 rounded-[3px] bg-success" aria-hidden="true" />Interest earned</dt>
            <dd className="font-bold tabular-nums text-success-ink">{rupees(quote.interest)}</dd>
          </div>
        </dl>
        <p className="text-[13px] text-muted-foreground">
          Compounded quarterly, as most Indian banks do. Interest is taxable at your slab, and the bank may deduct TDS.
        </p>
      </section>
    </div>
  );
}
