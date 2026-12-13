import { cn } from '@/lib/utils';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean;
}

/**
 * A pill of mutually exclusive choices: a labelled group of toggle buttons, the
 * pressed one raised on a card. Buttons, so Tab, Enter and Space work as everywhere.
 */
export function Segmented<T extends string>({
  value, onChange, options, label, labelledBy, fullWidth, className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  label?: string;
  labelledBy?: string;
  fullWidth?: boolean;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      aria-labelledby={labelledBy}
      className={cn('flex rounded-xl bg-muted p-1', fullWidth ? 'w-full' : 'self-start', className)}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            'h-10 rounded-[9px] border px-4 text-[14px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:h-9',
            fullWidth && 'flex-1',
            value === o.value ? 'border-border bg-card text-foreground shadow-sm' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
