import { useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { fetchUpcomingAlerts } from '@/api/dashboard';
import { useViewMember } from '@/contexts/ViewMemberContext';
import { useOutsideDismiss } from '@/hooks/useOutsideDismiss';
import { IconButton } from '@/components/ui/button';
import { formatINRWhole } from '@/lib/indianFormat';
import { INFLOW_TYPES, alertsQueryKey, metaFor, routeFor, signedAmount } from '@/lib/alertMeta';
import { cn } from '@/lib/utils';

/** Due within this many days counts as "due soon": the Reminders page's "Next 7 days" cut. */
export const WEEK = 7;
/** The popover lists this many at most; "Open Reminders" has the rest. */
const MAX_ROWS = 6;

const IST = 'Asia/Kolkata';
const dayMonth = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: IST });

function relDays(d: number): string {
  if (d < 0) return 'Overdue';
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  return `in ${d} days`;
}

/**
 * TopUtilityBar's reminders bell: shows a count of reminders due this week and a
 * "Due soon" popover listing them with a way through to the Reminders page. Same
 * query key as that page and Home, so they share one fetch.
 */
export function RemindersBell({ className }: { className?: string } = {}) {
  // Only whose money is showing, not useMemberSelector: that also subscribes to the member
  // list, and one more observer on a failed list refetches it on every page.
  const viewUserId = useViewMember()?.viewUserId;
  const { data: alerts = [] } = useQuery({
    queryKey: alertsQueryKey(viewUserId),
    queryFn: () => fetchUpcomingAlerts(viewUserId),
    // The bell is on every page. A failed query has no data, so each new bell would
    // refetch it on mount, and every failed response raises an error toast: one broken
    // endpoint became toasts on every page. The bell asks once and waits; Home and
    // Reminders, which need the list, still retry when they mount.
    retry: false,
    retryOnMount: false,
  });
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useOutsideDismiss(rootRef, open, () => setOpen(false));

  // Overdue ones (negative days) count too, as they do on the Reminders page. Money
  // coming in (a maturity, salary) is not something to act on, so it is not counted.
  const due = alerts
    .filter((a) => a.daysUntilDue <= WEEK && !INFLOW_TYPES.has(a.type))
    .sort((a, b) => a.daysUntilDue - b.daysUntilDue);
  const close = () => setOpen(false);

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <IconButton
        ref={buttonRef}
        label={due.length > 0 ? `Reminders, ${due.length} due this week` : 'Reminders'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((o) => !o)}
        className={cn(className, open && 'bg-muted text-foreground')}
      >
        <Bell className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
        {due.length > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-bold leading-none text-primary-foreground ring-2 ring-background"
          >
            {due.length}
          </span>
        )}
      </IconButton>

      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Due soon"
          className="fixed inset-x-4 top-[56px] z-50 animate-pop rounded-[17px] border border-border bg-card p-2 shadow-pop sm:absolute sm:inset-x-auto sm:right-0 sm:top-[calc(100%+8px)] sm:w-[380px]"
        >
          <div className="flex items-center justify-between px-3 pb-1 pt-2">
            <p className="font-display text-[16px] font-semibold">Due soon</p>
            <span className="text-[12.5px] text-muted-foreground">
              {due.length === 1 ? '1 reminder' : `${due.length} reminders`}
            </span>
          </div>
          {due.length === 0 ? (
            <p className="px-3 py-4 text-[13.5px] text-muted-foreground">Nothing due in the next 7 days.</p>
          ) : (
            <ul>
              {due.slice(0, MAX_ROWS).map((a) => {
                const meta = metaFor(a.type);
                const Icon = meta.icon;
                const urgent = a.daysUntilDue <= 3;
                return (
                  <li key={`${a.type}-${a.entityId}-${a.dueDate}`}>
                    <Link
                      to={routeFor(a.type) ?? '/reminders'}
                      onClick={close}
                      className="flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-muted"
                    >
                      <span className={cn('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', meta.tone)}>
                        <Icon className="h-[18px] w-[18px]" strokeWidth={1.8} aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium text-foreground">{a.title}</span>
                        <span className="block truncate text-[12.5px] text-muted-foreground">
                          {meta.label}
                          {(signedAmount(a) ?? 0) < 0 && ` · ₹${formatINRWhole(-(signedAmount(a) as number))}`}
                        </span>
                      </span>
                      <span className={cn('shrink-0 text-right text-[12px] leading-snug', urgent ? 'font-semibold text-caution-ink' : 'text-muted-foreground')}>
                        {dayMonth(a.dueDate)}
                        <br />
                        {relDays(a.daysUntilDue)}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          <Link
            to="/reminders"
            onClick={close}
            className="mt-1 flex h-11 items-center justify-center rounded-xl text-[13.5px] font-semibold text-primary-text transition-colors hover:bg-muted"
          >
            Open Reminders
          </Link>
        </div>
      )}
    </div>
  );
}
