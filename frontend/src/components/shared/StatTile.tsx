import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * A headline figure with a small label above it: the summary row at the top of most
 * pages (the mock's StatCard). `value` is usually an INRDisplay; the tile sets its size
 * and weight, the value keeps its own colour.
 */
export function StatTile({ label, value, note, dot, className }: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  /** @deprecated The mock's stat cards have no dot; kept so callers compile until they move. */
  dot?: string;
  className?: string;
}) {
  void dot;
  return (
    <div data-card="" className={cn('min-w-0 rounded-3xl border border-border bg-card p-5', className)}>
      <p className="text-[12.5px] text-muted-foreground">{label}</p>
      <div className="mt-1 truncate font-display text-[22px] font-semibold leading-tight tracking-[-0.015em] tabular-nums">{value}</div>
      {note && <div className="mt-1 text-[12.5px] leading-snug text-muted-foreground">{note}</div>}
    </div>
  );
}
