import { useId } from 'react';
import type { AmortizationRow } from '@/api/loans';
import { formatINRWhole } from '@/lib/indianFormat';
import { interestLeadsUntil, monthYear, shortYear, splitByYear } from '@/lib/loanMaths';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;
const BAR_HEIGHT = 170;

/** The one-line reading of the chart under it. */
function takeaway(years: ReturnType<typeof splitByYear>): string {
  const until = interestLeadsUntil(years);
  if (until === null) return 'Most of each EMI already goes to principal.';
  if (until === years[years.length - 1].year) {
    return 'Interest outweighs principal right to the end. Prepaying early cuts the orange the most.';
  }
  return `Interest overtakes principal until ${until}. Prepaying early cuts the orange the most.`;
}

const cardClass = 'flex min-w-0 flex-col gap-[18px] rounded-3xl border border-border bg-card p-5 sm:p-7';

/** Each calendar year's EMIs split into interest and principal, as stacked bars. */
export function YearlySplitCard({ schedule, dates }: { schedule: AmortizationRow[]; dates: Date[] }) {
  const titleId = useId();
  const years = splitByYear(
    schedule.map((r) => ({ principal: Number(r.principal), interest: Number(r.interest) })),
    dates,
  );
  const max = Math.max(...years.map((y) => y.principal + y.interest), 1);

  return (
    <section data-card="" aria-labelledby={titleId} className={cardClass}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id={titleId} className="eyebrow">Where each year’s EMIs go</h2>
        <div className="flex gap-4 text-xs text-muted-foreground" aria-hidden="true">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-warning" />Interest</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-primary" />Principal</span>
        </div>
      </div>
      {years.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing left to repay.</p>
      ) : (
        <>
          <div className="overflow-x-auto" aria-hidden="true">
            <div className="flex min-w-[520px] items-end gap-2.5">
              {years.map((y) => {
                const interest = Math.round((y.interest / max) * BAR_HEIGHT);
                const principal = Math.round((y.principal / max) * BAR_HEIGHT);
                return (
                  <div key={y.year} className="flex flex-1 flex-col items-center gap-2">
                    <div className="flex w-full max-w-10 flex-col justify-end" style={{ height: BAR_HEIGHT }}>
                      {interest > 0 && <div className="rounded-t-md bg-warning" style={{ height: interest }} />}
                      {principal > 0 && <div className="mt-0.5 rounded-b-[3px] bg-primary" style={{ height: principal }} />}
                    </div>
                    <span className="text-[11px] text-muted-foreground">{shortYear(y.year)}</span>
                  </div>
                );
              })}
            </div>
          </div>
          {/* The chart's text alternative: the same figures, for a screen reader. */}
          <table className="sr-only">
            <caption>Interest and principal paid each year</caption>
            <thead><tr><th scope="col">Year</th><th scope="col">Interest</th><th scope="col">Principal</th></tr></thead>
            <tbody>
              {years.map((y) => (
                <tr key={y.year}><th scope="row">{y.year}</th><td>{rupees(y.interest)}</td><td>{rupees(y.principal)}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="text-[13px] text-muted-foreground">{takeaway(years)}</p>
        </>
      )}
    </section>
  );
}

/** The next six EMIs, and the way into every one of them. */
export function NextEmisCard({ schedule, dates, onFullSchedule }: {
  schedule: AmortizationRow[];
  dates: Date[];
  onFullSchedule: () => void;
}) {
  const titleId = useId();
  const rows = schedule.slice(0, 6);
  return (
    <section data-card="" aria-labelledby={titleId} className={cardClass}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id={titleId} className="eyebrow">Next 6 EMIs</h2>
        <button type="button" onClick={onFullSchedule} className="text-[13px] font-semibold text-primary-text hover:underline">
          Full schedule
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No EMIs left on this loan.</p>
      ) : (
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-border text-xs font-semibold text-muted-foreground">
              <th scope="col" className="pb-2.5 text-left font-semibold">Month</th>
              <th scope="col" className="pb-2.5 text-right font-semibold">Principal</th>
              <th scope="col" className="pb-2.5 text-right font-semibold">Interest</th>
              <th scope="col" className="pb-2.5 text-right font-semibold">Balance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.month} className="border-b border-border">
                <th scope="row" className="py-[9px] text-left font-semibold">{dates[i] ? monthYear(dates[i]) : row.month}</th>
                <td className="py-[9px] pl-2 text-right tabular-nums text-info-ink">{rupees(Number(row.principal))}</td>
                <td className="py-[9px] pl-2 text-right tabular-nums text-warning-ink">{rupees(Number(row.interest))}</td>
                <td className="py-[9px] pl-2 text-right tabular-nums">{rupees(Number(row.closingBalance))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
