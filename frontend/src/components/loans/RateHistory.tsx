import { useQuery } from '@tanstack/react-query';
import { loansApi, type Loan, type LoanRateChange } from '@/api/loans';
import { formatDate } from '@/lib/dateFormat';
import { formatINRWhole } from '@/lib/indianFormat';
import { RATE_CHANGE_REASONS, localDay } from './loanDisplay';

interface RatePoint { date: Date; rate: number; note: string }

const W = 600;
const H = 110;
const PAD = 8;

/**
 * The rate the loan has carried since it started: the rate it opened at, then each change
 * that took effect. The opening rate is the first applied change's old rate (or today's,
 * if the rate never changed), dated at disbursement.
 */
export function ratePoints(loan: Pick<Loan, 'interestRate' | 'disbursementDate'>, changes: LoanRateChange[]): RatePoint[] {
  const applied = changes
    .filter((c) => c.appliedAt)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const opening = applied[0]?.oldRate ?? (applied.length ? null : loan.interestRate);
  const points: RatePoint[] = [];
  if (opening != null) points.push({ date: localDay(loan.disbursementDate), rate: opening, note: 'Loan taken' });
  for (const c of applied) {
    points.push({ date: localDay(c.effectiveFrom), rate: c.newRate, note: RATE_CHANGE_REASONS[c.reason] ?? 'Rate changed' });
  }
  return points;
}

/** A step line of the rate over time, with a dot at each change. Decorative: the list under it says the same. */
function RateLine({ points }: { points: RatePoint[] }) {
  const rates = points.map((p) => p.rate);
  const lo = Math.min(...rates) - 0.25;
  const hi = Math.max(...rates) + 0.25;
  const x = (i: number) => PAD + (i / Math.max(points.length - 1, 1)) * (W - PAD * 2);
  const y = (r: number) => PAD + ((hi - r) / (hi - lo)) * (H - PAD * 2);
  const path = points.map((p, i) => (i === 0 ? `M${x(i)},${y(p.rate)}` : `H${x(i)} V${y(p.rate)}`)).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-[110px] w-full" preserveAspectRatio="none" aria-hidden="true">
      <path d={path} fill="none" stroke="hsl(var(--cyan))" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
      {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.rate)} r={4} fill="hsl(var(--cyan))" />)}
    </svg>
  );
}

/** The detail card's rate history and prepayments so far. */
export function RateHistory({ loan }: { loan: Loan }) {
  const { data: changes = [] } = useQuery({
    queryKey: ['loan-rate-changes', loan.id],
    queryFn: () => loansApi.getRateChanges(loan.id),
  });
  const { data: prepayments = [] } = useQuery({
    queryKey: ['loan-prepayments', loan.id],
    queryFn: () => loansApi.getPrepayments(loan.id),
  });
  const points = ratePoints(loan, changes);
  const recent = [...points].reverse().slice(0, 4);

  return (
    <section aria-label="Rate history" className="mt-6">
      <p className="text-[13px] font-semibold">Rate history</p>
      {points.length < 2 ? (
        <p className="mt-2 text-[13px] text-muted-foreground">
          {loan.interestRate.toFixed(2)}% since the loan was taken. Use Record rate change when the bank resets it.
        </p>
      ) : (
        <>
          <div className="mt-3"><RateLine points={points} /></div>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {recent.map((p) => (
              <li key={`${p.date.getTime()}-${p.rate}`} className="flex justify-between gap-3 rounded-xl bg-muted px-3 py-2 text-[13px]">
                <span className="truncate text-muted-foreground tabular-nums">{formatDate(p.date)}, {p.note}</span>
                <span className="font-semibold">{p.rate.toFixed(2)}%</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {prepayments.length > 0 && (
        <p className="mt-3 text-[12.5px] text-muted-foreground">
          Prepaid so far: {prepayments.map((p) => `₹${formatINRWhole(p.amount)} on ${formatDate(p.date)}`).join(' and ')}.
        </p>
      )}
    </section>
  );
}
