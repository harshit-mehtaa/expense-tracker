import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * A failed load, said plainly with a way to retry: shown instead of figures that would
 * otherwise read as ₹0.
 */
export function ErrorState({ title, children, onRetry, secondary, onSecondary }: {
  title: string;
  children?: ReactNode;
  onRetry: () => void;
  secondary?: string;
  onSecondary?: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col gap-4 rounded-[17px] border border-danger/35 bg-danger/[0.08] p-5 shadow-card sm:flex-row sm:items-start sm:p-6">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-danger/15 text-danger-ink">
        <AlertTriangle className="h-[22px] w-[22px]" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-display text-[18px] font-semibold text-danger-ink">{title}</h2>
        {children && <div className="mt-1 text-[14px] leading-relaxed text-foreground">{children}</div>}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={onRetry}>Try again</Button>
          {secondary && onSecondary && <Button variant="outline" onClick={onSecondary}>{secondary}</Button>}
        </div>
      </div>
    </div>
  );
}
