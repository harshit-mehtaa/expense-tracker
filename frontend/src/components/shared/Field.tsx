import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** The input look every dialog uses: 44px, rounded, a strong border. */
export const FIELD = 'h-11 w-full rounded-xl border border-border-strong bg-card px-3.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60';

/** A labelled control with an optional hint and error, wired up for screen readers. */
export function Field({ id, label, required, optional, hint, error, className, children }: {
  id: string;
  label: ReactNode;
  required?: boolean;
  optional?: boolean;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-[13px] font-semibold text-subtle">
        {label}
        {required && <span className="text-danger-ink" aria-hidden="true"> *</span>}
        {optional && <span className="font-medium text-muted-foreground"> (optional)</span>}
      </label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** An amount input with a ₹ in front, for money fields. */
export const AmountInput = forwardRef<HTMLInputElement, { id: string; invalid?: boolean } & InputHTMLAttributes<HTMLInputElement>>(
  function AmountInput({ id, invalid, className, ...props }, ref) {
    return (
      <div className="relative">
        <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-semibold text-muted-foreground">₹</span>
        <input
          ref={ref}
          id={id}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={invalid || undefined}
          {...props}
          className={cn(FIELD, 'pl-8 font-semibold tabular-nums', className)}
        />
      </div>
    );
  },
);
