import { useEffect, useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useViewMember } from '@/contexts/ViewMemberContext';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { fetchUpcomingAlerts } from '@/api/dashboard';
import { ThemeToggle } from './ThemeToggle';
import { MemberAvatar } from './MemberAvatar';

/** The app's name in the browser tab, after the page's title ("Loans & EMIs | Family Finance"). */
export const APP_NAME = 'Family Finance';

/**
 * A page's header, as the Kosh mock draws it: a sticky 72px bar across the top of the
 * content column (blurred page colour, hairline under it) with the page's title in the
 * display face and a short summary line under it, then on the right the page's own
 * controls (FY select, month), the shared tools (hide-amounts eye, reminders bell, theme
 * toggle) and the page's primary action.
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
            <HideAmountsToggle />
            <RemindersBell />
            <ThemeToggle />
            {action ?? actions}
            <PhoneAvatar />
          </div>
        </div>
      </header>
      {children}
    </>
  );
}

const ICON_BUTTON = 'relative h-11 w-11 flex-none items-center justify-center rounded-xl border border-border bg-card text-foreground transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/**
 * Set as the eye is pressed, read once by the next eye to mount. Pressing it remounts the
 * page (see AppShell), and this header with it, so the button under the user's focus is
 * replaced; the new one takes focus back instead of dropping it to <body>.
 */
let refocusEye = false;

/** The eye: masks every amount on screen for screen-sharing (see HideAmountsContext). */
function HideAmountsToggle() {
  const { hidden, toggle } = useHideAmounts();
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!refocusEye) return;
    refocusEye = false;
    ref.current?.focus();
  }, []);
  const Icon = hidden ? EyeOff : Eye;
  return (
    <button
      ref={ref}
      type="button"
      onClick={() => {
        refocusEye = document.activeElement === ref.current;
        toggle();
      }}
      // One fixed name; aria-pressed carries the state, so a screen reader says
      // "Hide amounts, toggle button, pressed" rather than a name that contradicts it.
      aria-pressed={hidden}
      aria-label="Hide amounts"
      title="Hide amounts for screen-sharing"
      className={cn(ICON_BUTTON, 'flex', hidden && 'border-primary text-primary-text')}
    >
      <Icon className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
    </button>
  );
}

/** Due within this many days counts as "this week" — the same cut as the Reminders page's "This week" filter. */
const WEEK = 7;

/**
 * The reskin's bell: it took Reminders' place in the desktop sidebar, so it shows how
 * many reminders fall due this week and opens the Reminders page. Same query key as that
 * page, so the two share one fetch. A phone keeps Reminders in its tab bar instead.
 */
function RemindersBell() {
  // Only whose money is showing, not useMemberSelector: that also subscribes to the member
  // list, and one more observer on a failed list refetches it on every page.
  const viewUserId = useViewMember()?.viewUserId;
  const { data: alerts = [] } = useQuery({
    queryKey: ['dashboard', 'alerts', viewUserId],
    queryFn: () => fetchUpcomingAlerts(viewUserId),
    // The bell is on every page. A failed query has no data, so each new bell would
    // refetch it on mount, and every failed response raises an error toast: one broken
    // endpoint became toasts on every page. The bell asks once and waits; Home and
    // Reminders, which need the list, still retry when they mount.
    retry: false,
    retryOnMount: false,
  });
  // Overdue ones (negative days) count too, as they do in that filter.
  const due = alerts.filter((a) => a.daysUntilDue <= WEEK).length;
  return (
    <Link
      to="/reminders"
      aria-label={due > 0 ? `Reminders, ${due} due this week` : 'Reminders'}
      title="Reminders"
      className={cn(ICON_BUTTON, 'hidden lg:flex')}
    >
      <Bell className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
      {due > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground">
          {due}
        </span>
      )}
    </Link>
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
