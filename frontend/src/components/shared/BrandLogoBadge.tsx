import { useEffect, useState, type ReactNode } from 'react';
import type { BrandLogo } from '@/lib/brandLogos';
import { cn } from '@/lib/utils';

type BadgeSize = 'xs' | 'sm' | 'md' | 'tile';

const BOX_SIZE: Record<BadgeSize, string> = {
  xs: 'h-[17px] w-[17px] rounded-[4px] p-[2px]',
  sm: 'h-[24px] w-[24px] rounded-[6px] p-[3px]',
  md: 'h-9 w-9 rounded-[10px] p-[5px]',
  tile: 'h-10 w-10 rounded-xl p-[6px]',
};

/**
 * Renders a high-resolution local BrandLogo (vector SVG or HiDPI PNG) inside a crisp
 * white frame so both light and dark logos stay razor-sharp in light and dark themes.
 * Strictly decorative (`alt=""`, `aria-hidden="true"`, zero textContent).
 */
export function BrandLogoBadge({
  logo,
  size = 'md',
  className,
  fallback = null,
}: {
  logo: BrandLogo | null | undefined;
  size?: BadgeSize;
  className?: string;
  fallback?: ReactNode;
}) {
  const imgSrc = logo?.kind === 'img' ? logo.src : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [imgSrc]);

  if (!logo || (logo.kind === 'img' && failedSrc === logo.src)) {
    return <>{fallback}</>;
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center bg-white ring-1 ring-border/75',
        BOX_SIZE[size],
        className,
      )}
    >
      {logo.kind === 'svg' ? (
        <svg viewBox="0 0 24 24" className="h-full w-full" fill={`#${logo.hex}`} aria-hidden="true">
          <path d={logo.path} />
        </svg>
      ) : (
        <img
          src={logo.src}
          alt=""
          decoding="async"
          onError={() => setFailedSrc(logo.src)}
          className="h-full w-full object-contain"
        />
      )}
    </span>
  );
}
