import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Plus, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { MemberSwitch } from '@/components/layout/MemberSwitch';

/** The app's name in the browser tab, after the page's title ("Loans & EMIs | Family Finance"). */
export const APP_NAME = 'Family Finance';

/**
 * A page's heading row, matching the Signature reference: title and subtitle on the left,
 * and the app-wide MemberSwitch, page controls (FYSelect, month), and primary CTA on the
 * right. Global utility icons (Eye, Theme, Reminders bell, Profile avatar) sit directly
 * above in AppShell's TopUtilityBar so toggling Hide amounts keeps focus intact.
 */
export function PageHeader({
  subtitle,
  title,
  titleLabel,
  controls,
  action,
  hideMemberSwitch,
  children,
  className,
}: {
  /** One line under the title (13px, hidden on phones): "4 bank accounts, 2 cards". */
  subtitle?: ReactNode;
  title: ReactNode;
  /** The title's accessible name, and the browser tab's, when the visible title is not plain text. */
  titleLabel?: string;
  /** The page's compact controls (FY select, month select), placed beside MemberSwitch. */
  controls?: ReactNode;
  /** The page's primary action, last on the right. */
  action?: ReactNode;
  /** Omit MemberSwitch on single-user / non-scoped pages (e.g., error fallback). */
  hideMemberSwitch?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const sub = subtitle;
  const name = titleLabel ?? (typeof title === 'string' ? title : undefined);
  const [scrolled, setScrolled] = useState(() => typeof window !== 'undefined' && window.scrollY > 40);

  useEffect(() => {
    if (name) document.title = `${name} | ${APP_NAME}`;
  }, [name]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <>
      <header
        data-page-header=""
        data-scrolled={scrolled ? '' : undefined}
        style={{ top: 'env(safe-area-inset-top, 0px)' }}
        className={cn(
          // Floats cleanly over the atmospheric canvas at rest; activates frosted glass once stuck.
          'sticky z-30 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8',
          'before:pointer-events-none before:absolute before:inset-y-0 before:left-1/2 before:-z-10 before:w-[100vw] before:-translate-x-1/2 before:transition-colors before:duration-150',
          scrolled
            ? 'before:border-b before:border-white/80 before:bg-white/75 before:backdrop-blur-md dark:before:border-border/70 dark:before:bg-background/85'
            : 'before:border-b before:border-transparent before:bg-transparent',
          'print:static print:mx-0 print:px-0 print:before:hidden',
          className,
        )}
      >
        {/* One row from sm up: title left; MemberSwitch, page controls, and primary action right.
            DOM order matches desktop visual order so Tab order follows left-to-right. */}
        <div className="flex min-h-[68px] flex-wrap items-center gap-x-2 gap-y-2 py-2.5 sm:flex-nowrap sm:gap-x-2.5">
          <div className="order-1 min-w-0 flex-1">
            <h1 className="font-display text-[23px] font-semibold leading-tight tracking-[-0.03em] sm:text-[28px]" aria-label={titleLabel}>
              {title}
            </h1>
            {sub && <p className="hidden truncate text-[13.5px] text-muted-foreground sm:block print:block">{sub}</p>}
          </div>
          {!hideMemberSwitch && (
            <div className="order-2 shrink-0 print:hidden">
              <MemberSwitch />
            </div>
          )}
          {controls && (
            <div
              data-header-controls=""
              className="order-4 -mx-4 flex w-[calc(100%+2rem)] items-center gap-2 overflow-x-auto px-4 pb-0.5 sm:order-3 sm:mx-0 sm:w-auto sm:shrink-0 sm:overflow-visible sm:px-0 sm:pb-0 sm:gap-2.5 print:hidden [&>*]:shrink-0"
            >
              {controls}
            </div>
          )}
          {action && (
            <div className="order-3 flex shrink-0 items-center gap-2 sm:order-4 print:hidden">
              {action}
            </div>
          )}
        </div>
      </header>
      {children}
    </>
  );
}

/**
 * A page's primary header action, as the Kosh mock draws it: a "+" and its label, which
 * shrinks to the icon alone on a phone (the label stays its accessible name). Give `to`
 * for a link, or `onClick` (with `type="submit"` and `form` for a form outside the header).
 */
export function HeaderAction({
  label,
  icon: Icon = Plus,
  to,
  onClick,
  disabled,
  type = 'button',
  form,
  className,
}: {
  label: string;
  icon?: LucideIcon | null;
  to?: string;
  onClick?: () => void;
  disabled?: boolean;
  type?: 'button' | 'submit';
  form?: string;
  className?: string;
}) {
  const content = (
    <>
      {Icon && <Icon className="h-[18px] w-[18px]" strokeWidth={2.2} aria-hidden="true" />}
      <span className={cn(Icon && 'hidden sm:inline')}>{label}</span>
    </>
  );
  // Icon-only on a phone: square there, padded from sm up. Without an icon the label shows everywhere.
  const shape = cn('h-11 gap-2 sm:h-10', Icon ? 'w-11 px-0 sm:w-auto sm:px-4' : 'px-4', className);
  if (to) {
    return (
      <Button asChild className={shape}>
        <Link to={to} aria-label={label}>{content}</Link>
      </Button>
    );
  }
  return (
    <Button type={type} form={form} onClick={onClick} disabled={disabled} aria-label={label} className={shape}>
      {content}
    </Button>
  );
}
