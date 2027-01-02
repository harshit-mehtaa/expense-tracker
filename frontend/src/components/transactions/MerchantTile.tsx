import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { MEMBER_AVATAR_COLORS, softAvatarStyle } from '@/lib/memberAvatar';
import { resolveBrandLogo, resolveCategoryTone } from '@/lib/brandLogos';
import { BrandLogoBadge } from '@/components/shared/BrandLogoBadge';

/** A steady colour per payee, so the same merchant always gets the same tile. */
export function merchantColor(name: string): string {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return MEMBER_AVATAR_COLORS[Math.abs(h) % MEMBER_AVATAR_COLORS.length];
}

const SOFT = 'bg-[var(--avatar-bg)] text-[color:var(--avatar-ink)] dark:bg-[var(--avatar-bg-dark)] dark:text-[color:var(--avatar-ink-dark)]';

/**
 * The rounded tile in front of a payee: renders a high-resolution local brand logo
 * (vector SVG or HiDPI PNG) when the merchant or institution matches, falling back to
 * a Signature category-toned Lucide icon tile.
 */
export function MerchantTile({ name, type, categoryName, size = 'md' }: {
  name: string;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  categoryName?: string | null;
  size?: 'sm' | 'md';
}) {
  const logo = resolveBrandLogo(name, 'merchant');
  const tone = resolveCategoryTone(categoryName, type);
  const Icon = tone.icon;
  const soft = softAvatarStyle(tone.hue);

  const fallback = (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center justify-center',
        size === 'sm' ? 'h-8 w-8 rounded-[9px]' : 'h-9 w-9 rounded-[10px]',
        type === 'TRANSFER' ? 'bg-muted text-muted-foreground' : SOFT,
      )}
      style={type === 'TRANSFER' ? undefined : ((soft ?? undefined) as CSSProperties | undefined)}
    >
      <Icon className={size === 'sm' ? 'h-4 w-4' : 'h-[18px] w-[18px]'} strokeWidth={1.85} />
    </span>
  );

  return (
    <BrandLogoBadge
      logo={logo}
      size={size === 'sm' ? 'sm' : 'md'}
      className={size === 'sm' ? 'h-8 w-8 rounded-[9px] p-[4px]' : undefined}
      fallback={fallback}
    />
  );
}
