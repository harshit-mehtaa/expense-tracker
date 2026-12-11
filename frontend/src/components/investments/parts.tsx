import type { ReactNode } from 'react';
import { formatINR, formatINRWhole, amountsHidden, HIDDEN_AMOUNT } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';

/**
 * Small pieces the reskinned Investments and Assets pages (Assets, Gold, Real estate)
 * share: whole-rupee figures, the dotted type pill, the card shell and its eyebrow row.
 */

/**
 * Exact whole rupees with Indian grouping ("₹1,30,41,906"), paise in the tooltip. The
 * mock's tiles and tables show full figures, not lakh shorthand. `signed` puts a plus on
 * gains; a loss always gets a true minus sign.
 */
export function Rupees({ amount, signed, className }: { amount: number; signed?: boolean; className?: string }) {
  const whole = formatINRWhole(Math.abs(amount));
  const sign = amount < 0 && whole !== '0' ? '−' : signed && amount > 0 ? '+' : '';
  return <span className={cn('tabular-nums', className)} title={formatINR(amount)}>{sign}₹{whole}</span>;
}

/** The figure in a donut's hole: "₹1.30 Cr", "₹37.4L", "₹82,000". */
export function compactRupees(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '−' : '';
  // The shorthand is built here, not by a formatter, so it must honour the eye itself.
  if (amountsHidden()) return `${sign}₹${HIDDEN_AMOUNT}`;
  if (abs >= 10_000_000) return `${sign}₹${(abs / 10_000_000).toFixed(2)} Cr`;
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(1)}L`;
  return `${sign}₹${formatINRWhole(abs)}`;
}

/** Green for a gain, red for a loss, muted for nothing: the colour every Gain column uses. */
export function gainTone(amount: number): string {
  return amount > 0 ? 'text-success-ink' : amount < 0 ? 'text-danger-ink' : 'text-muted-foreground';
}

/** "+12.4%" / "−3.0%". */
export function signedPct(pct: number, digits = 1): string {
  if (!Number.isFinite(pct)) return '—';
  const fixed = Math.abs(pct).toFixed(digits);
  return `${pct < 0 && Number(fixed) !== 0 ? '−' : pct > 0 ? '+' : ''}${fixed}%`;
}

/** The mock's type pill: a soft tint with a dot in the ink colour before the label. */
export function TypePill({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold', className)}>
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {children}
    </span>
  );
}

/** The reskin's section card: rounded-3xl on a card surface, the eyebrow row on top. */
export function SectionCard({ title, titleId, aside, className, children }: {
  title: ReactNode;
  /** Ties the card's region to its eyebrow for screen readers. */
  titleId: string;
  /** Right side of the eyebrow row: a note or a link. */
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section data-card="" aria-labelledby={titleId} className={cn('min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7', className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id={titleId} className="eyebrow">{title}</h2>
        {aside && <div className="text-sm text-muted-foreground">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** First name only, the way the mock's Owner columns read ("Harshit"). */
export function firstName(name?: string | null): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

/** "Nov 2020": month and year, for purchase dates in a table cell. */
export function monthYear(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

/** "1 Dec": day and short month, for "set on" lines. */
export function dayMonth(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}
