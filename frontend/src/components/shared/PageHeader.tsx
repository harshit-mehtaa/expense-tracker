import { useEffect, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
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
  eyebrow,
  subtitle,
  title,
  titleLabel,
  lead,
  controls,
  actions,
  action,
  children,
  className,
}: {
  /** @deprecated Old name for `subtitle`, kept while pages move. */
  eyebrow?: ReactNode;
  /** One line under the title (13px, hidden on phones): "4 bank accounts, 2 cards". */
  subtitle?: ReactNode;
  title: ReactNode;
  /** The title's accessible name, and the browser tab's, when the visible title is not plain text. */
  titleLabel?: string;
  /** @deprecated Controls before the shared tools (Home's search field); pages are moving them into `controls`. */
  lead?: ReactNode;
  /** The page's compact controls (FY select, month select), before the shared tools. */
  controls?: ReactNode;
  /** @deprecated Old name for `action`, kept while pages move. */
  actions?: ReactNode;
  /** The page's primary action, last on the right. */
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const sub = subtitle ?? eyebrow;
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
        <div className="flex min-h-[72px] items-center gap-2 py-3 sm:gap-2.5">
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-[22px] font-semibold leading-tight tracking-[-0.02em] sm:text-[26px]" aria-label={titleLabel}>
              {title}
            </h1>
            {sub && <p className="hidden truncate text-[13px] text-muted-foreground sm:block print:block">{sub}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:gap-2.5 print:hidden">
            {lead}
            {controls}
            <RemindersBell />
            <ThemeToggle />
            {action ?? actions}
          </div>
        </div>
      </header>
      {children}
    </>
  );
}
