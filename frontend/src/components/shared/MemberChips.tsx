import { cn } from '@/lib/utils';
import { avatarInitial, resolveAvatarColor } from '@/lib/memberAvatar';

interface Member {
  id: string;
  name: string;
  colorTag?: string | null;
}

/**
 * Whose numbers a page shows: the whole family, or one member. Admin-only on every page
 * that has it, so callers gate rendering on `isAdmin`.
 *
 * A radio group of chips rather than a <select>: the family is a handful of people, and
 * every choice stays visible at once. `undefined` means the whole family, matching
 * useMemberSelector's viewUserId.
 */
export function MemberChips({
  members,
  value,
  onChange,
  isError = false,
  allLabel = 'Whole family',
  className,
}: {
  members: Member[];
  value: string | undefined;
  onChange: (userId: string | undefined) => void;
  isError?: boolean;
  /** The label for `undefined`. Most pages mean the whole family; Tax Centre means "my own data". */
  allLabel?: string;
  className?: string;
}) {
  if (isError) return <p className={cn('text-xs text-destructive', className)}>Could not load members</p>;
  return (
    <div role="radiogroup" aria-label="View" className={cn('flex flex-wrap gap-2', className)}>
      <Chip label={allLabel} checked={!value} onSelect={() => onChange(undefined)} />
      {members.map((m) => (
        <Chip key={m.id} label={m.name} color={m.colorTag ?? null} checked={value === m.id} onSelect={() => onChange(m.id)} />
      ))}
    </div>
  );
}

function Chip({ label, color, checked, onSelect }: {
  label: string;
  /** Omitted for "Whole family", which has no avatar; null means a member with no colour set. */
  color?: string | null;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={cn(
        'inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors',
        color !== undefined && 'pl-1.5',
        checked ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground hover:border-border-strong',
      )}
    >
      {color !== undefined && (
        <span
          aria-hidden="true"
          className="flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold text-white"
          style={{ backgroundColor: resolveAvatarColor(color, 'hsl(var(--primary))') }}
        >
          {avatarInitial(label)}
        </span>
      )}
      {label}
    </button>
  );
}
