import { useId, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { loansApi, type Loan, type AmortizationRow } from '@/api/loans';
import { formatINRShort } from '@/lib/indianFormat';
import { formatDate } from '@/lib/dateFormat';
import { monthYear } from '@/lib/loanMaths';
import { CHART_PALETTE, CHART_ANIMATION, shouldAnimateCharts, AXIS_STYLE, GRID_STYLE, CustomTooltip } from '@/lib/chartUtils';
import { Dialog } from '@/components/shared/Dialog';
import { RATE_CHANGE_REASONS, loanTitle, localDay } from './loanDisplay';

/**
 * Every remaining EMI, plus what the page itself has no room for: the loan's account,
 * pre-EMI and tax details and its prepayment history.
 */
export function ScheduleDialog({ loan, schedule, dates, totalInterest, onClose }: {
  loan: Loan;
  schedule: AmortizationRow[];
  /** The date each row falls due; row i is paid on dates[i]. */
  dates: Date[];
  totalInterest: number;
  onClose: () => void;
}) {
  const gradientId = `loan-balance-${useId().replace(/:/g, '')}`;
  const { data: prepayments = [] } = useQuery({
    queryKey: ['loan-prepayments', loan.id],
    queryFn: () => loansApi.getPrepayments(loan.id),
  });
  const { data: rateChanges = [] } = useQuery({
    queryKey: ['loan-rate-changes', loan.id],
    queryFn: () => loansApi.getRateChanges(loan.id),
  });
  const chart = useMemo(
    () => schedule.map((row, i) => ({ label: dates[i] ? monthYear(dates[i]) : '', balance: Number(row.closingBalance) })),
    [schedule, dates],
  );
  const totalEmi = schedule.reduce((s, r) => s + Number(r.emi), 0);

  const details: Array<[string, ReactNode]> = [];
  if (loan.loanAccountNumber) details.push(['Loan account', `···${loan.loanAccountNumber.slice(-4)}`]);
  if (loan.preEmiAmount != null && loan.preEmiAmount > 0) {
    details.push(['Pre-EMI interest', <INRDisplay key="pre" amount={loan.preEmiAmount} />]);
  }
  if (loan.prepaymentChargesAmount > 0) {
    details.push(['Prepayment charge', <INRDisplay key="charge" amount={loan.prepaymentChargesAmount} />]);
  }
  details.push(['Disbursed', formatDate(loan.disbursementDate)]);
  details.push(['Scheduled to end', formatDate(loan.endDate)]);
  if (loan.section24bEligible) details.push(['Tax', 'Section 24(b) home-loan interest']);
  else if (loan.isTaxDeductible) details.push(['Tax', 'Tax deductible']);

  return (
    <Dialog
      title="Full schedule"
      subtitle={`${loanTitle(loan)} · ${loan.interestRate}% a year`}
      onClose={onClose}
      className="max-w-4xl"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl bg-muted/60 p-4">
          <p className="text-xs text-muted-foreground">Interest still to pay</p>
          <INRDisplay amount={totalInterest} className="font-bold text-warning-ink" />
        </div>
        <div className="rounded-2xl bg-muted/60 p-4">
          <p className="text-xs text-muted-foreground">EMIs left</p>
          <p className="font-bold">{schedule.length}</p>
        </div>
        <div className="rounded-2xl bg-muted/60 p-4">
          <p className="text-xs text-muted-foreground">Still to pay in EMIs</p>
          <INRDisplay amount={totalEmi} className="font-bold" />
        </div>
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {details.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 border-b border-border py-1.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>

      {/* The read half of "record a prepayment": what has been paid early, and what it did. */}
      {prepayments.length > 0 && (
        <section aria-label="Prepayment history">
          <h3 className="sub-heading mb-2">Prepayment history ({prepayments.length})</h3>
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {prepayments.map((p) => (
              <li key={p.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <div>
                  <p className="font-medium">{formatDate(p.date)}</p>
                  {p.notes && <p className="text-xs text-muted-foreground">{p.notes}</p>}
                </div>
                <div className="text-right">
                  <INRDisplay amount={p.amount} className="font-semibold" />
                  <p className="text-xs text-muted-foreground">
                    {p.reducedEmi != null
                      ? <>EMI reduced to <INRDisplay amount={p.reducedEmi} /></>
                      : p.tenureReduced != null
                        ? `${p.tenureReduced} month${p.tenureReduced === 1 ? '' : 's'} saved`
                        : null}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Every change to the rate: applied, waiting, or one that could not be applied. */}
      {rateChanges.length > 0 && (
        <section aria-label="Rate history">
          <h3 className="sub-heading mb-2">Rate history ({rateChanges.length})</h3>
          <ul className="divide-y divide-border rounded-2xl border border-border">
            {rateChanges.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <div>
                  <p className="font-medium">From {formatDate(c.effectiveFrom)}</p>
                  <p className="text-xs text-muted-foreground">{RATE_CHANGE_REASONS[c.reason]}</p>
                </div>
                <div className="text-right">
                  <p className="font-semibold tabular-nums">
                    {c.oldRate != null ? `${c.oldRate.toFixed(2)}% → ` : ''}{c.newRate.toFixed(2)}%
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {c.failedReason
                      ? 'Could not be applied'
                      : !c.appliedAt
                        ? 'Waiting to take effect'
                        : c.newEmi != null && c.oldEmi != null && c.newEmi !== c.oldEmi
                          ? <>EMI now <INRDisplay amount={c.newEmi} /></>
                          : c.newEndDate
                            ? `Now ends ${monthYear(localDay(c.newEndDate))}`
                            : null}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {chart.length > 1 && (
        <div className="min-w-0 overflow-hidden" role="img" aria-label={`Balance falls from ${formatINRShort(Number(schedule[0].openingBalance ?? schedule[0].closingBalance))} to nothing by ${chart[chart.length - 1].label}`}>
          <p className="mb-2 text-sm font-medium text-muted-foreground">Outstanding balance</p>
          <ResponsiveContainer width="100%" height={180}>
            <AreaChart data={chart} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={CHART_PALETTE.net} stopOpacity={0.5} />
                  <stop offset="95%" stopColor={CHART_PALETTE.net} stopOpacity={0.05} />
                </linearGradient>
              </defs>
              <CartesianGrid {...GRID_STYLE} />
              <XAxis dataKey="label" {...AXIS_STYLE} interval={Math.max(1, Math.floor(chart.length / 6) - 1)} />
              <YAxis {...AXIS_STYLE} tickFormatter={formatINRShort} width={56} />
              <Tooltip content={<CustomTooltip formatter={(v) => formatINRShort(Number(v))} />} />
              <Area type="monotone" dataKey="balance" name="Balance" stroke={CHART_PALETTE.net} fill={`url(#${gradientId})`} strokeWidth={2} dot={false} isAnimationActive={shouldAnimateCharts()} {...CHART_ANIMATION} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      <section aria-label="Every EMI">
        <h3 className="sub-heading mb-2">Full schedule ({schedule.length} months)</h3>
        <div className="overflow-x-auto rounded-2xl border border-border">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-card">
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="px-3 py-2 text-left">Month</th>
                <th scope="col" className="px-3 py-2 text-right">EMI</th>
                <th scope="col" className="px-3 py-2 text-right">Principal</th>
                <th scope="col" className="px-3 py-2 text-right">Interest</th>
                <th scope="col" className="px-3 py-2 text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {schedule.map((row, i) => (
                <tr key={row.month} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-1.5 text-left font-medium">{dates[i] ? monthYear(dates[i]) : row.month}</th>
                  <td className="px-3 py-1.5 text-right"><INRDisplay amount={Number(row.emi)} /></td>
                  <td className="px-3 py-1.5 text-right text-info-ink"><INRDisplay amount={Number(row.principal)} /></td>
                  <td className="px-3 py-1.5 text-right text-warning-ink"><INRDisplay amount={Number(row.interest)} /></td>
                  <td className="px-3 py-1.5 text-right"><INRDisplay amount={Number(row.closingBalance)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </Dialog>
  );
}
