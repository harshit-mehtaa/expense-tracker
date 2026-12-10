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
