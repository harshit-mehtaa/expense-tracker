import { ChevronDown } from 'lucide-react';
import { useFY } from '@/contexts/FYContext';
import { cn } from '@/lib/utils';

/** "2026-27" → "FY 2026–27", the reskin's label (en dash). */
export function fyShortLabel(fy: string, prefix = 'FY'): string {
  return `${prefix} ${fy.replace('-', '–')}`;
}

/**
 * The financial-year picker for a page's title row. It moved here from the old top bar,
 * and appears only on pages whose numbers depend on the FY.
 */
export function FYSelect({ prefix = 'FY', className }: { prefix?: string; className?: string }) {
  const { selectedFY, setSelectedFY, fyOptions } = useFY();
  return (
    <div className={cn('relative flex items-center', className)}>
      <select
        value={selectedFY}
        onChange={(e) => setSelectedFY(e.target.value)}
        aria-label="Financial year"
        className={cn(
          'h-11 cursor-pointer appearance-none rounded-xl border border-border bg-card pl-3.5 pr-9 text-sm font-semibold text-foreground sm:h-10',
          'transition-colors hover:border-border-strong focus:outline-none focus:ring-2 focus:ring-ring',
        )}
      >
        {fyOptions.map((fy) => <option key={fy} value={fy}>{fyShortLabel(fy, prefix)}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 h-4 w-4 text-muted-foreground transition-transform duration-150" aria-hidden="true" />
    </div>
  );
}
