import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * A headline figure with a small label above it: the summary row at the top of most
 * pages. `value` is usually an INRDisplay; the tile sets its size and weight, the value
 * keeps its own colour.
 */
export function StatTile({ label, value, note, dot, className }: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  /** Background utility for the dot before the label, e.g. "bg-success". */
  dot?: string;
  className?: string;
}) {
  return (
    <div data-card="" className={cn('min-w-0 rounded-2xl border border-border bg-card p-5', className)}>
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        {dot && <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', dot)} />}
        {label}
      </p>
      <div className="mt-1.5 truncate font-display text-[26px] font-bold leading-tight tabular-nums">{value}</div>
      {note && <div className="mt-1 text-xs text-muted-foreground">{note}</div>}
    </div>
  );
}
