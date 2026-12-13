import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { avatarInitial, softAvatarStyle } from '@/lib/memberAvatar';

/**
 * A member's first initial in a softly tinted circle, as in the mock ("H" on a pale blue
 * disc). Decorative: the name always appears beside it, so it is aria-hidden. A missing
 * or invalid colour falls back to the accent's soft tint. The colours come in as CSS
 * variables (softAvatarStyle), so the theme picks its own pair. Size it with className
 * (h-/w-/text-); the default is 28px with a 12px letter.
 */
export function MemberAvatar({ name, color, className, ring }: {
  name: string;
  color?: string | null;
  className?: string;
  /** A card-coloured ring, for avatars that overlap in an AvatarStack. */
  ring?: boolean;
}) {
  const style = softAvatarStyle(color);
  return (
    <span
      aria-hidden="true"
      data-avatar=""
      className={cn(
        'flex h-7 w-7 flex-none items-center justify-center rounded-full text-[12px] font-semibold',
        style
          ? 'bg-[var(--avatar-bg)] text-[color:var(--avatar-ink)] dark:bg-[var(--avatar-bg-dark)] dark:text-[color:var(--avatar-ink-dark)]'
          : 'bg-primary/15 text-primary-text',
        ring && 'ring-2 ring-card',
        className,
      )}
      style={(style ?? undefined) as CSSProperties | undefined}
    >
      {avatarInitial(name.trim())}
    </span>
  );
}

/** Overlapping avatars for something two or more members share (a joint account, a split). */
export function AvatarStack({ members, className }: {
  members: { name: string; color?: string | null }[];
  className?: string;
}) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center">
      {members.map((m, i) => (
        <span key={`${m.name}-${i}`} className={cn('inline-flex rounded-full bg-card', i > 0 && '-ml-2')}>
          <MemberAvatar name={m.name} color={m.color} ring className={className} />
        </span>
      ))}
    </span>
  );
}
