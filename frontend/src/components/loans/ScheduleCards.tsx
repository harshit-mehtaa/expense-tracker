import { useId } from 'react';
import type { AmortizationRow } from '@/api/loans';
import { Card, CardHead } from '@/components/ui/card';
import { textLinkClass } from '@/components/ui/button';
import { formatINRWhole } from '@/lib/indianFormat';
import { monthYear } from '@/lib/loanMaths';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;

/** The next six EMIs from the backend's schedule, and the way into every one of them. */
export function NextEmisCard({ schedule, dates, onFullSchedule, className }: {
  schedule: AmortizationRow[];
  dates: Date[];
  onFullSchedule: () => void;
  className?: string;
}) {
  const titleId = useId();
  const rows = schedule.slice(0, 6);
  return (
    <Card role="region" aria-labelledby={titleId} className={className ?? 'p-5 sm:p-6'}>
      <CardHead
        id={titleId}
        title="Next 6 EMIs"
        sub="Principal and interest split"
        action={<button type="button" onClick={onFullSchedule} className={textLinkClass}>Full schedule</button>}
      />
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No EMIs left on this loan.</p>
      ) : (
        <table className="mt-3 w-full text-[13px]">
          <thead>
            <tr className="border-b border-border text-[12.5px] text-muted-foreground">
              <th scope="col" className="pb-2.5 text-left font-medium">Month</th>
              <th scope="col" className="pb-2.5 text-right font-medium">Principal</th>
              <th scope="col" className="pb-2.5 text-right font-medium">Interest</th>
              <th scope="col" className="pb-2.5 text-right font-medium">Balance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.month} className="border-b border-border last:border-0">
                <th scope="row" className="py-[9px] text-left font-medium">{dates[i] ? monthYear(dates[i]) : row.month}</th>
                <td className="py-[9px] pl-2 text-right tabular-nums text-primary-text">{rupees(Number(row.principal))}</td>
                <td className="py-[9px] pl-2 text-right tabular-nums text-warning-ink">{rupees(Number(row.interest))}</td>
                <td className="py-[9px] pl-2 text-right tabular-nums">{rupees(Number(row.closingBalance))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
