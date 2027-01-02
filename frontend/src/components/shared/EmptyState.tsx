import type { ReactNode } from 'react';
import { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** The tile's colour says what kind of empty this is: nothing yet, all clear, or broken. */
const TONES = {
  primary: 'bg-primary/10 text-primary-text',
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
  /** Draw it as its own card, as the mock does when a whole page or section is empty. */
  card?: boolean;
}

/**
 * The reskin's shared empty state: a tinted icon tile, a display-face title, one or two
 * lines on what to do, then the actions.
 */
export function EmptyState({ icon: Icon, tone = 'primary', title, description, actionLabel, onAction, children, card }: EmptyStateProps) {
  const hasAction = !!(actionLabel && onAction);
  return (
    <div
      data-card={card ? '' : undefined}
      className={cn(
        'flex flex-col items-center justify-center rounded-[14px] px-6 py-12 text-center',
        card ? 'min-w-0 rounded-[17px] border border-border bg-card shadow-card' : 'bg-wash/70',
      )}
    >
      {Icon && (
        <div data-empty-icon="" className={cn('mb-4 flex h-14 w-14 items-center justify-center rounded-2xl', TONES[tone])}>
          <Icon className="h-[26px] w-[26px]" aria-hidden="true" />
        </div>
      )}
      <h3 className="font-display text-[22px] font-semibold tracking-[-0.015em] text-foreground">{title}</h3>
      {description && (
        <p className="mx-auto mt-2 max-w-[440px] text-[14.5px] leading-relaxed text-muted-foreground">{description}</p>
      )}
      {(hasAction || children) && (
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {hasAction && <Button onClick={onAction}>{actionLabel}</Button>}
          {children}
        </div>
      )}
    </div>
  );
}
