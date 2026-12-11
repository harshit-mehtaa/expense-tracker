import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { memberInitials, softAvatarStyle } from '@/lib/memberAvatar';

/**
 * A member's initials in a softly tinted circle, the reskin's avatar ("HM" on a pale
 * blue disc). Decorative: the name always appears beside it, so it is aria-hidden.
 * A missing or invalid colour falls back to the accent's soft tint. The colours come in
 * as CSS variables (softAvatarStyle), so the theme picks its own pair.
 */
export function MemberAvatar({ name, color, className }: { name: string; color?: string | null; className?: string }) {
  const style = softAvatarStyle(color);
  return (
    <span
      aria-hidden="true"
      data-avatar=""
      className={cn(
        'flex h-7 w-7 flex-none items-center justify-center rounded-full text-[11px] font-bold',
        style
          ? 'bg-[var(--avatar-bg)] text-[color:var(--avatar-ink)] dark:bg-[var(--avatar-bg-dark)] dark:text-[color:var(--avatar-ink-dark)]'
          : 'bg-primary/[0.08] text-primary-text',
        className,
      )}
      style={(style ?? undefined) as CSSProperties | undefined}
    >
      {memberInitials(name)}
    </span>
  );
}
