import { cn } from '@/lib/utils';
import { formatINR, formatINRShort, formatINRHeadline } from '@/lib/indianFormat';

interface INRDisplayProps {
  amount: number | null | undefined;
  short?: boolean;        // Use lakh/crore shorthand
  headline?: boolean;     // Summary figure: whole rupees, or lakh/crore shorthand; exact value as a tooltip, never a second line
  forcePaise?: boolean;   // Always show 2 decimal places
  className?: string;
  positive?: boolean;     // Force green color
  negative?: boolean;     // Force red color
  colorCode?: boolean;    // Auto-color: positive=green, negative=red
  fallback?: string;      // Display when amount is null/undefined
  /**
   * The mock's money tones: 'in' green, 'out' orange (spending is not a loss), 'over' red
   * (past a limit), 'auto' green above zero and orange below. Use colorCode instead where
   * a negative number means a loss (returns, P&L), which stays red.
   */
  tone?: 'in' | 'out' | 'over' | 'auto';
}

/**
 * INRDisplay — the only approved way to display monetary amounts in the UI.
 * Never use raw formatINR() in JSX templates. Always use this component.
 */
export function INRDisplay({
  amount,
  short = false,
  headline = false,
  forcePaise = false,
  className,
  positive,
  negative,
  colorCode = false,
  fallback = '—',
  tone,
}: INRDisplayProps) {
  if (amount === null || amount === undefined) {
    return <span className={cn('text-muted-foreground', className)}>{fallback}</span>;
  }

  const formatted = headline ? formatINRHeadline(amount) : short ? formatINRShort(amount) : formatINR(amount, forcePaise);

  const colorClass = cn(
    positive && 'text-success-ink',
    negative && 'text-danger-ink',
    colorCode && amount > 0 && 'text-success-ink',
    colorCode && amount < 0 && 'text-danger-ink',
    colorCode && amount === 0 && 'text-muted-foreground',
    tone === 'in' && 'text-success-ink',
    tone === 'out' && 'text-warning-ink',
    tone === 'over' && 'text-danger-ink',
    tone === 'auto' && amount > 0 && 'text-success-ink',
    tone === 'auto' && amount < 0 && 'text-warning-ink',
  );

  if (headline) {
    return <span className={cn(colorClass, className)} title={formatINR(amount)}>{formatted}</span>;
  }

  // When displaying an abbreviated amount (Cr/L), also show the exact value below.
  const isAbbreviated = short && Math.abs(amount) >= 100_000;

  if (isAbbreviated) {
    return (
      <span className="inline-block">
        <span className={cn(colorClass, className)}>{formatted}</span>
        <span className="block text-xs font-normal text-muted-foreground">{formatINR(amount)}</span>
      </span>
    );
  }

  return <span className={cn(colorClass, className)}>{formatted}</span>;
}
