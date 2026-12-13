import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Plus, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from './ThemeToggle';
import { RemindersBell } from './RemindersBell';

/** The app's name in the browser tab, after the page's title ("Loans & EMIs | Family Finance"). */
export const APP_NAME = 'Family Finance';

/**
 * A page's header, as the Kosh mock draws it: a sticky 72px bar across the top of the
 * content column (blurred page colour, hairline under it) with the page's title in the
 * display face and a short summary line under it, then on the right the page's own
 * controls (FY select, month), the shared tools (reminders bell, theme toggle) and the
 * page's primary action. The hide-amounts eye lives in the sidebar.
 *
 * Each page renders its own header (it knows its title, its live summary and the dialog
 * its action opens), so there is no app-wide slot to fill or leave blank. It is a real
 * <header>: print keeps it, as a plain title, and drops only its controls.
 *
 * It renders as the page's first child (a fragment, not a wrapper), so it stays stuck for
 * the whole page; the page's own gap spaces it from what follows. `children` render after
 * it, in the page body, for things that belong with the header but should scroll away
 * (the member chips). It also names the browser tab.
 */
export function PageHeader({
  subtitle,
  title,
  titleLabel,
  controls,
  action,
  children,
  className,
}: {
  /** One line under the title (13px, hidden on phones): "4 bank accounts, 2 cards". */
  subtitle?: ReactNode;
  title: ReactNode;
  /** The title's accessible name, and the browser tab's, when the visible title is not plain text. */
  titleLabel?: string;
  /** The page's compact controls (FY select, month select), before the shared tools. */
  controls?: ReactNode;
  /** The page's primary action, last on the right. */
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const sub = subtitle;
  const name = titleLabel ?? (typeof title === 'string' ? title : undefined);
  useEffect(() => {
    if (name) document.title = `${name} | ${APP_NAME}`;
  }, [name]);

  return (
    <>
      <header
        data-page-header=""
        style={{ top: 'env(safe-area-inset-top, 0px)' }}
        className={cn(
          // Full-bleed: the page sits in a centred column, the bar spans the whole content
          // area. The column clips sideways overflow (AppShell), so the wide backdrop
          // never makes the page scroll sideways.
          'sticky z-30 -mx-4 px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8',
          'before:pointer-events-none before:absolute before:inset-y-0 before:left-1/2 before:-z-10 before:w-[100vw] before:-translate-x-1/2',
          'before:border-b before:border-border before:bg-background/90 before:backdrop-blur-md',
          'print:static print:mx-0 print:px-0 print:before:hidden',
          className,
        )}
      >
        {/* One row from sm up: title, the page's controls, the shared tools, the action. On a
            phone the controls drop to a second line of their own (scrolling sideways if they
            must), so they never squeeze the title off the screen. DOM order is the desktop
            order, so the keyboard follows what a desktop shows. */}
        <div className="flex min-h-[72px] flex-wrap items-center gap-x-2 gap-y-2 py-3 sm:flex-nowrap sm:gap-x-2.5">
          <div className="order-1 min-w-0 flex-1">
            <h1 className="truncate font-display text-[22px] font-semibold leading-tight tracking-[-0.02em] sm:text-[26px]" aria-label={titleLabel}>
              {title}
            </h1>
            {sub && <p className="hidden truncate text-[13px] text-muted-foreground sm:block print:block">{sub}</p>}
          </div>
          {controls && (
            <div
              data-header-controls=""
              className="order-3 -mx-4 flex w-[calc(100%+2rem)] items-center gap-2 overflow-x-auto px-4 pb-0.5 sm:order-2 sm:mx-0 sm:w-auto sm:shrink-0 sm:overflow-visible sm:px-0 sm:pb-0 sm:gap-2.5 print:hidden [&>*]:shrink-0"
            >
              {controls}
            </div>
          )}
          <div className="order-2 flex shrink-0 items-center gap-2 sm:order-3 sm:gap-2.5 print:hidden">
            <RemindersBell />
            <ThemeToggle />
            {action}
          </div>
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
