import { FY_MONTHS, FY_MONTHS_LONG, thousands, tint, peakMonth, type CategorySeries } from '@/lib/reportMaths';
import { formatINRShort, formatINRWhole } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';

/**
 * SPENDING BY CATEGORY AND MONTH: a real table (header cells, a totals row), each cell
 * shaded in its row's colour by how large it is within that row, so a category's own
 * peaks stand out whatever its size. Amounts are in thousands of rupees; the exact
 * figure is in each cell's title. On a phone the table scrolls sideways inside its card.
 */
export function SpendingHeatmap({ series, months, partialLast }: {
  series: CategorySeries[];
  /** Columns to show: the FY's elapsed months. */
  months: number;
  partialLast: boolean;
}) {
  const cols = Array.from({ length: months }, (_, i) => i);
  const columnTotals = cols.map((i) => series.reduce((sum, s) => sum + s.months[i], 0));
  const grandTotal = series.reduce((sum, s) => sum + s.total, 0);
  const peak = peakMonth(series, months);

  return (
    <div className="space-y-4">
      <div className="-mx-1 overflow-x-auto px-1">
        <table className="w-full min-w-[720px] border-separate border-spacing-1 text-sm">
          <caption className="sr-only">Spending by category and month, in thousands of rupees</caption>
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="pb-1 text-left font-medium">Category</th>
              {cols.map((i) => (
                <th key={i} scope="col" className="pb-1 text-center font-medium">
                  <abbr title={FY_MONTHS_LONG[i]} className="no-underline">{FY_MONTHS[i]}</abbr>
                  {partialLast && i === months - 1 && <span aria-hidden="true">*</span>}
                </th>
              ))}
              <th scope="col" className="pb-1 text-right font-medium">FY total</th>
            </tr>
          </thead>
          <tbody>
            {series.map((s) => {
              const rowMax = Math.max(...s.months.slice(0, months), 0);
              return (
                <tr key={s.id}>
                  <th scope="row" className="whitespace-nowrap pr-3 text-left font-semibold">
                    <span className="flex items-center gap-2">
                      <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-[2px]" style={{ backgroundColor: s.color }} />
                      {s.name}
                    </span>
                  </th>
                  {cols.map((i) => {
                    const v = s.months[i];
                    // 0.12 keeps the smallest month visible; the strongest reaches 0.85.
                    const share = rowMax > 0 && v > 0 ? v / rowMax : 0;
                    const strong = share > 0.62;
                    return (
                      <td
                        key={i}
                        title={`${s.name}, ${FY_MONTHS_LONG[i]}: ₹${formatINRWhole(v)}`}
                        className={cn(
                          'h-9 rounded-lg px-1 text-center text-xs font-semibold tabular-nums',
                          v === 0 && 'text-muted-foreground',
                          strong ? 'text-white' : 'text-foreground',
                        )}
                        style={{ backgroundColor: v > 0 ? tint(s.color, 0.12 + share * 0.73) : 'hsl(var(--track) / 0.6)' }}
                      >
                        {v === 0 ? '—' : thousands(v)}
                      </td>
                    );
                  })}
                  <td className="whitespace-nowrap pl-2 text-right font-semibold tabular-nums">₹{formatINRWhole(s.total)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="border-t border-border pt-2 text-left font-bold">Total</th>
              {columnTotals.map((t, i) => (
                <td key={i} className="border-t border-border pt-2 text-center text-xs font-bold tabular-nums">{thousands(t)}</td>
              ))}
              <td className="border-t border-border pt-2 text-right font-bold tabular-nums">₹{formatINRWhole(grandTotal)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="text-sm text-muted-foreground">
        {peak
          ? <>{FY_MONTHS_LONG[peak.index]} cost the most, {formatINRShort(peak.total)}{peak.leader ? <>, led by {peak.leader}</> : null}.</>
          : 'No spending recorded yet this financial year.'}
        {partialLast && <> {FY_MONTHS_LONG[months - 1]} is month to date.</>}
      </p>
    </div>
  );
}
