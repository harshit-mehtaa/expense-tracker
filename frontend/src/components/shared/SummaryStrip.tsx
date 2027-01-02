import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface SummaryMetric {
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
  /** Semantic tone for positive (profit/inflow) or critical (deficit/over-budget) figures. */
  tone?: 'default' | 'positive' | 'critical';
}

const VALUE_TONE: Record<NonNullable<SummaryMetric['tone']>, string> = {
  default: 'text-foreground',
  positive: 'text-success-ink',
  critical: 'text-danger-ink',
};

/**
 * Unslopped Signature summary panel: calm tinted wash surface (#f0f4f9 light / #212c44 dark)
 * with hairline vertical dividers on desktop and a responsive 2-column grid on mobile.
 */
export function SummaryStrip({
  items,
  label,
  header,
  className,
}: {
  items: readonly SummaryMetric[];
  /** Accessible group label, e.g. "January at a glance". */
  label?: string;
  /** Optional top bar inside the panel (title + view-all link). */
  header?: ReactNode;
  className?: string;
}) {
  const cols =
    items.length <= 2
      ? 'sm:grid-cols-2'
      : items.length === 3
        ? 'sm:grid-cols-3'
        : 'sm:grid-cols-2 lg:grid-cols-4';

  return (
    <section
      data-summary-strip=""
      aria-label={label}
      className={cn(
        'rounded-[12px] border border-border bg-wash px-4 py-4 sm:px-5 sm:py-4',
        className,
      )}
    >
      {header && <div className="mb-3 flex items-center justify-between gap-3">{header}</div>}
      <div className={cn('grid grid-cols-2 gap-x-4 gap-y-4 sm:gap-x-0 sm:gap-y-0', cols)}>
        {items.map((item, i) => (
          <div
            key={i}
            className={cn(
              'min-w-0',
              i > 0 && 'sm:border-l sm:border-border sm:pl-5',
              i < items.length - 1 && 'sm:pr-5',
              items.length === 3 && i === 2 && 'col-span-2 sm:col-span-1',
            )}
          >
            <p className="text-[12px] font-medium text-muted-foreground sm:text-[12.5px]">{item.label}</p>
            <div
              className={cn(
                'mt-1 truncate font-display text-[18px] font-semibold leading-tight tracking-[-0.025em] tabular-nums sm:text-[21px]',
                VALUE_TONE[item.tone ?? 'default'],
              )}
            >
              {item.value}
            </div>
            {item.note && <div className="mt-1 text-[11.5px] leading-snug text-muted-foreground">{item.note}</div>}
          </div>
        ))}
      </div>
    </section>
  );
}
