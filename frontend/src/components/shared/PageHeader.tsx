import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Link } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { ThemeToggle } from './ThemeToggle';
import { MemberAvatar } from './MemberAvatar';

/**
 * A page's title row, as the reskin draws it in place of an app-wide top bar: a muted
 * summary line over the display-face title on the left; on the right the theme toggle,
 * then the page's own controls (FY select, primary action). `children` render below the
 * row, for things that belong to the header but not the row (the member chips).
 */
export function PageHeader({
  eyebrow,
  title,
  titleLabel,
  lead,
  actions,
  children,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  /** The title's accessible name, when the visible title drops words on small screens. */
  titleLabel?: string;
  /** Controls placed before the theme toggle (Home's search field, as in the reskin). */
  lead?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-5', className)}>
      {/* A div, not <header>: the print stylesheet hides <header> (the old app bar). */}
      <div data-page-header="" className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          {eyebrow && <p className="text-[13px] text-muted-foreground">{eyebrow}</p>}
          <h1 className="page-title" aria-label={titleLabel}>{title}</h1>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2.5 print:hidden">
          {lead}
          <ThemeToggle />
          {actions}
          <PhoneAvatar />
        </div>
      </div>
      {children}
    </div>
  );
}

/** On a phone the sidebar's user block is out of sight, so the header carries the way to My settings. */
function PhoneAvatar() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <Link to="/me" aria-label="My settings" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden">
      <MemberAvatar name={user.name ?? ''} color={user.colorTag} className="h-10 w-10 text-[13px]" />
    </Link>
  );
}
