import { ArrowDown, ArrowLeftRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { avatarInitial, MEMBER_AVATAR_COLORS, softAvatarStyle } from '@/lib/memberAvatar';
import type { CSSProperties } from 'react';

/** A steady colour per payee, so the same merchant always gets the same tile. */
export function merchantColor(name: string): string {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return MEMBER_AVATAR_COLORS[Math.abs(h) % MEMBER_AVATAR_COLORS.length];
}

const SOFT = 'bg-[var(--avatar-bg)] text-[color:var(--avatar-ink)] dark:bg-[var(--avatar-bg-dark)] dark:text-[color:var(--avatar-ink-dark)]';

/**
 * The rounded tile in front of a payee: money in is a green down arrow, a transfer a
 * grey two-way arrow, and anything else the payee's initial on its own soft colour.
 */
export function MerchantTile({ name, type, size = 'md' }: {
  name: string;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  size?: 'sm' | 'md';
}) {
  const income = type === 'INCOME';
  const transfer = type === 'TRANSFER';
  const style = income || transfer ? undefined : (softAvatarStyle(merchantColor(name)) ?? undefined);
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center font-bold',
        size === 'sm' ? 'h-8 w-8 rounded-[10px] text-xs' : 'h-10 w-10 rounded-xl text-sm',
        income ? 'bg-success/[0.12] text-success-ink' : transfer ? 'bg-muted text-muted-foreground' : SOFT,
      )}
      style={style as CSSProperties | undefined}
    >
      {income ? <ArrowDown className="h-4 w-4" /> : transfer ? <ArrowLeftRight className="h-4 w-4" /> : avatarInitial(name)}
    </span>
  );
}
