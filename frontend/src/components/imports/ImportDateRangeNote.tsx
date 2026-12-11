import { CalendarRange } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useFY } from '@/contexts/FYContext';
import { formatDate } from '@/lib/dateFormat';
import { getFYFromDate, getNextFY } from '@/lib/financialYear';

export interface ImportDateRange {
  from: string;
  to: string;
}

/** Every FY from `first` to `last`, oldest first. */
function fyRange(first: string, last: string): string[] {
  const years = [first];
  while (years[years.length - 1] !== last && years.length < 50) years.push(getNextFY(years[years.length - 1]));
  return years;
}

function yearsLabel(years: string[]): string {
  if (years.length === 1) return `FY ${years[0]}`;
  if (years.length === 2) return `FY ${years[0]} and ${years[1]}`;
  return `FY ${years[0]} to ${years[years.length - 1]}`;
}

/**
 * Where an import's rows landed in time. The transaction list shows one financial year
 * at a time, so a statement for last year imports "successfully" and then seems to
 * vanish: say which year the rows are in, and offer to switch to it.
 */
export function ImportDateRangeNote({ range, onViewYear }: {
  range?: ImportDateRange | null;
  /** Called after "View FY" switches the year, e.g. to leave the Import tab for the list. */
  onViewYear?: () => void;
}) {
  const { selectedFY, setSelectedFY, fyOptions } = useFY();
  if (!range) return null;

  const years = fyRange(getFYFromDate(new Date(range.from)), getFYFromDate(new Date(range.to)));
  const viewing = years.includes(selectedFY);
  // The latest year is where most people look first; the others are named above.
  const target = years[years.length - 1];

  return (
    <div
      role="status"
      aria-label="Imported rows' dates"
      className={viewing ? 'text-sm text-muted-foreground' : 'rounded-lg border border-warning/40 bg-warning/[0.08] p-3 text-sm'}
    >
      <p className="flex items-center gap-2">
        <CalendarRange className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          Dated {formatDate(range.from)} – {formatDate(range.to)}, in {yearsLabel(years)}.
        </span>
      </p>
      {viewing ? (
        years.length > 1 && (
          <p className="mt-1 pl-6 text-xs">Rows in other years show when you switch the year on the Transactions list.</p>
        )
      ) : (
        <div className="mt-2 space-y-2 pl-6">
          <p>You're viewing FY {selectedFY}, so these rows aren't in your transactions list.</p>
          {fyOptions.includes(target) ? (
            <Button size="sm" variant="outline" onClick={() => { setSelectedFY(target); onViewYear?.(); }}>
              View FY {target}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">That year is older than the year picker goes back.</p>
          )}
        </div>
      )}
    </div>
  );
}
