import { cn } from '@/lib/utils';

/**
 * Said under a page title when the sidebar shows "Everyone" but this view can only hold
 * one person's data, so it falls back to the admin's own. Without it, "Showing: Everyone"
 * would claim a family-wide view the numbers don't have.
 */
export function OwnDataNote({ reason, className }: { reason: string; className?: string }) {
  return (
    <p className={cn('text-sm text-muted-foreground', className)}>
      Showing your data only ({reason.replace(/\.$/, '')}). Select a member in the sidebar to switch.
    </p>
  );
}
