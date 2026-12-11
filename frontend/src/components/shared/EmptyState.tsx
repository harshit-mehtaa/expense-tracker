import type { ReactNode } from 'react';
import { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The tile's colour says what kind of empty this is: nothing yet, all clear, or broken. */
const TONES = {
  primary: 'bg-primary/[0.08] text-primary-text',
  success: 'bg-success/[0.12] text-success-ink',
  danger: 'bg-danger/[0.11] text-danger-ink',
  caution: 'bg-caution/[0.15] text-caution-ink',
} as const;

interface EmptyStateProps {
  icon?: LucideIcon;
  /** The icon tile's colour. Defaults to the accent, for "nothing here yet". */
  tone?: keyof typeof TONES;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Further actions after the main one, outline buttons or links as the page needs. */
  children?: ReactNode;
}

/**
 * The reskin's shared empty state: a tinted icon tile, a display-face title, one or two
 * lines on what to do, then the actions.
 */
export function EmptyState({ icon: Icon, tone = 'primary', title, description, actionLabel, onAction, children }: EmptyStateProps) {
  const hasAction = !!(actionLabel && onAction);
  return (
    <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
      {Icon && (
        <div data-empty-icon="" className={cn('mb-4 flex h-16 w-16 items-center justify-center rounded-2xl', TONES[tone])}>
          <Icon className="h-6 w-6" aria-hidden="true" />
        </div>
      )}
      <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-foreground">{title}</h3>
      {description && (
        <p className="mt-2 max-w-md text-sm text-muted-foreground">{description}</p>
      )}
      {(hasAction || children) && (
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          {hasAction && <Button className="h-11 px-[18px]" onClick={onAction}>{actionLabel}</Button>}
          {children}
        </div>
      )}
    </div>
  );
}
