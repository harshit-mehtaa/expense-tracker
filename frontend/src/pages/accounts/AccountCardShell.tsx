import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { BrandLogoBadge } from '@/components/shared/BrandLogoBadge';
import { resolveBrandLogo } from '@/lib/brandLogos';
import { cn } from '@/lib/utils';

/**
 * The reskin's account card: icon tile, name and "Type · ••last4", the owner's avatar,
 * then the balance in the display face and whatever the type adds underneath.
 */
export function AccountCardShell({ icon: Icon, tone, name, sub, owner, menu, figure, figureLabel, aside, closed, children }: {
  icon: LucideIcon;
  tone: string;
  name: string;
  sub: string;
  owner: { name: string; color?: string | null } | null;
  menu?: ReactNode;
  figure: ReactNode;
  /** A caption over the figure ("Due"). */
  figureLabel?: string;
  /** Beside the figure, on the right (a card's "Pay by"). */
  aside?: ReactNode;
  closed?: boolean;
  children?: ReactNode;
}) {
  return (
    <article aria-label={name} data-card="" className={cn('flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-card p-[22px]', closed && 'opacity-60')}>
      <div className="flex items-center gap-3">
        <span data-type-tile="" aria-hidden="true" className={cn('flex h-10 w-10 flex-none items-center justify-center rounded-xl', tone)}>
          <BrandLogoBadge
            logo={resolveBrandLogo(name, 'bank') ?? resolveBrandLogo(sub, 'bank')}
            size="tile"
            className="h-full w-full"
            fallback={<Icon className="h-5 w-5" strokeWidth={1.8} />}
          />
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-bold">{name}</span>
          <span className="truncate text-xs text-muted-foreground">
            {sub}
            {closed && ' · Closed'}
          </span>
        </div>
        {owner && (
          <span title={owner.name} className="flex-none">
            <MemberAvatar name={owner.name} color={owner.color} />
            <span className="sr-only">Belongs to {owner.name}</span>
          </span>
        )}
        {menu}
      </div>
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          {figureLabel && <p className="text-[12.5px] text-muted-foreground">{figureLabel}</p>}
          <p className="font-display text-[30px] font-semibold leading-[1.05] tracking-[-0.03em] tabular-nums">{figure}</p>
        </div>
        {aside}
      </div>
      {children}
    </article>
  );
}
