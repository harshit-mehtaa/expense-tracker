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

/**
 * A page's title row, as the reskin draws it in place of an app-wide top bar: a muted
 * summary line over the display-face title on the left; on the right the hide-amounts eye,
 * the reminders bell and the theme toggle, then the page's own controls (FY select, primary action). `children` render below the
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
          <HideAmountsToggle />
          <RemindersBell />
          <ThemeToggle />
          {actions}
          <PhoneAvatar />
        </div>
      </div>
      {children}
    </div>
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
