import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { formatINR, formatINRHeadline, formatINRWhole } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';

/** A Home card: Signature crisp surface with 17px radius and soft blue elevation. */
export function HomeCard({ labelledBy, className, children }: { labelledBy: string; className?: string; children: ReactNode }) {
  return (
    <section
      data-card=""
      aria-labelledby={labelledBy}
      className={cn('min-w-0 rounded-[17px] border border-border bg-card p-5 shadow-card sm:p-6', className)}
    >
      {children}
    </section>
  );
}

/** The link in a card's heading row. */
export function CardLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="shrink-0 rounded-md text-[13.5px] font-semibold text-primary-text underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}

const TONES = {
  in: 'text-success-ink',
  out: 'text-warning-ink',
  over: 'text-danger-ink',
} as const;

/**
 * A rupee figure as the mock writes it: whole rupees ("₹14,26,800"), or short ("₹3.42 L")
 * with `short`; `signed` puts + on a positive; `tone` colours money in green and money
 * out orange. Paise are in the tooltip. Honours Hide amounts through the formatters.
 */
export function Amount({ v, short, signed, tone, className }: {
  v: number;
  short?: boolean;
  signed?: boolean;
  tone?: keyof typeof TONES | 'auto';
  className?: string;
}) {
  const abs = Math.abs(v);
  const body = short ? formatINRHeadline(abs) : `₹${formatINRWhole(abs)}`;
  const sign = v < 0 && abs >= 0.5 ? '−' : signed && v > 0 && abs >= 0.5 ? '+' : '';
  const toneKey = tone === 'auto' ? (v > 0 ? 'in' : v < 0 ? 'out' : undefined) : tone;
  return (
    <span className={cn('whitespace-nowrap tabular-nums', toneKey && TONES[toneKey], className)} title={formatINR(v)}>
      {sign}{body}
    </span>
  );
}

/** Inline error state for a Home card, replacing misleading ₹0 or empty-state copy. */
export function CardError({ message, onRetry, className }: {
  message: string;
  onRetry?: () => void;
  className?: string;
}) {
  const msgId = useId();
  return (
    <div role="alert" className={cn('mt-4 rounded-2xl border border-danger/30 bg-danger/5 px-4 py-3.5 text-sm', className)}>
      <p id={msgId} className="font-medium text-danger-ink">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          aria-describedby={msgId}
          className="mt-2.5 inline-flex min-h-9 items-center rounded-xl bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Retry
        </button>
      )}
    </div>
  );
}
