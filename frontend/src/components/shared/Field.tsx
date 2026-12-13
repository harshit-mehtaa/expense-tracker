import { forwardRef, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** The input look every form uses, as in the mock: 44px, hairline border, a soft brand ring on focus. */
export const FIELD = 'h-11 w-full rounded-xl border border-border bg-card px-3.5 text-[14.5px] text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-primary focus:ring-4 focus:ring-primary/15 aria-[invalid=true]:border-danger disabled:cursor-not-allowed disabled:opacity-60';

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
      <label htmlFor={id} className="text-[13px] font-medium text-foreground">
        {label}
        {required && <span className="text-danger-ink" aria-hidden="true"> *</span>}
        {optional && <span className="font-medium text-muted-foreground"> (optional)</span>}
      </label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-[12px] leading-snug text-muted-foreground">{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className="text-[12px] leading-snug text-danger-ink">{error}</p>}
    </div>
  );
}

/**
 * An amount input with a ₹ in front, for money fields. `big` is the mock's 64px amount box
 * that leads a form whose amount is the point of it (Add transaction).
 */
export const AmountInput = forwardRef<HTMLInputElement, { id: string; invalid?: boolean; big?: boolean } & InputHTMLAttributes<HTMLInputElement>>(
  function AmountInput({ id, invalid, big, className, ...props }, ref) {
    if (big) {
      return (
        <div className={cn(
          'flex h-16 items-center rounded-2xl border bg-card px-4 transition-colors focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/15',
          invalid ? 'border-danger' : 'border-border',
        )}>
          <span aria-hidden="true" className="font-display text-[28px] font-semibold text-muted-foreground">₹</span>
          <input
            ref={ref}
            id={id}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            aria-invalid={invalid || undefined}
            {...props}
            className={cn('ml-2 w-full min-w-0 bg-transparent font-display text-[30px] font-semibold tracking-[-0.02em] text-foreground tabular-nums outline-none placeholder:text-muted-foreground/50', className)}
          />
        </div>
      );
    }
    return (
      <div className="relative">
        <span aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground">₹</span>
        <input
          ref={ref}
          id={id}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={invalid || undefined}
          {...props}
          className={cn(FIELD, 'pl-8 tabular-nums', className)}
        />
      </div>
    );
  },
);
