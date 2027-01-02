import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { fetchUpcomingAlerts, type UpcomingAlert } from '@/api/dashboard';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { EmptyState } from '@/components/shared/EmptyState';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ChipGroup } from '@/components/shared/Controls';
import { SectionHead } from '@/components/shared/SectionHead';
import { StatTile } from '@/components/shared/StatTile';
import { compactRupees } from '@/components/investments/parts';
import { formatINRWhole } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';
import { KIND_LABEL, signedAmount, alertsQueryKey, metaFor, routeFor, type Kind } from '@/lib/alertMeta';

/** How far ahead the page looks: past the Home card's 30 days, so "Later" has something in it. */
export const REMINDER_DAYS = 90;

const IST = 'Asia/Kolkata';
const dayMonth = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: IST });

type GroupKey = 'week' | 'month' | 'later';

/** This week (anything past or due within 7 days), the next 30 days, then later. */
function groupOf(alert: UpcomingAlert): GroupKey {
  if (alert.daysUntilDue <= 7) return 'week';
  return alert.daysUntilDue <= 30 ? 'month' : 'later';
}

/** "Today", "Tomorrow", "in 12 days", "Overdue". */
function whenText(d: number): string {
  if (d < 0) return 'Overdue';
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  return `in ${d} days`;
}

export default function RemindersPage() {
  const { viewUserId } = useMemberSelector();
  const [kind, setKind] = useState<Kind | 'all'>('all');

  const { data: alerts = [], isLoading, isError } = useQuery({
    queryKey: alertsQueryKey(viewUserId, REMINDER_DAYS),
    queryFn: () => fetchUpcomingAlerts(viewUserId, REMINDER_DAYS),
  });

  const visible = alerts.filter((a) => kind === 'all' || metaFor(a.type).kind === kind);
  const kindsPresent = (Object.keys(KIND_LABEL) as Kind[]).filter((k) => alerts.some((a) => metaFor(a.type).kind === k));
  // Budget alerts carry their limit, not a payment: signedAmount leaves them out.
  const soon = alerts.filter((a) => a.daysUntilDue <= 30).map(signedAmount).filter((v): v is number => v != null);
  const goingOut = soon.filter((v) => v < 0).reduce((sum, v) => sum - v, 0);
  const comingIn = soon.filter((v) => v > 0).reduce((sum, v) => sum + v, 0);

  // The server sends them soonest first; grouping keeps that order inside each group.
  const groups: { key: GroupKey; title: string; items: UpcomingAlert[] }[] = [
    { key: 'week' as const, title: 'This week' },
    { key: 'month' as const, title: 'Next 30 days' },
    { key: 'later' as const, title: 'Later' },
  ].map((g) => ({ ...g, items: visible.filter((a) => groupOf(a) === g.key) }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="space-y-5">
      {/* Not FY-scoped: a rolling window off today's date, so there is no FY select. */}
      <PageHeader subtitle={`Due in the next ${REMINDER_DAYS} days`} title="Reminders" />

      {isLoading ? (
        <PageLoader />
      ) : isError ? (
        <p className="py-12 text-center text-sm text-destructive">
          Failed to load reminders. Please refresh the page.
        </p>
      ) : alerts.length === 0 ? (
        <EmptyState
          card
          icon={Check}
          tone="success"
          title="Nothing due soon"
          description={`No bills, EMIs, premiums or tax dates in the next ${REMINDER_DAYS} days.`}
        />
      ) : (
        <>
          <section aria-label="Reminder summary" className="sig-bento-strip grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-4 lg:gap-0 [&>*]:min-w-0">
            <StatTile label="Open reminders" value={alerts.length} />
            <StatTile label="Due this week" value={alerts.filter((a) => a.daysUntilDue <= 7).length} />
            <StatTile label="Due in 30 days" value={<span className="text-warning-ink">{compactRupees(goingOut)}</span>} />
            <StatTile label="Incoming in 30 days" value={<span className="text-success-ink">{compactRupees(comingIn)}</span>} />
          </section>

          <ChipGroup
            label="Reminder type"
            value={kind}
            onChange={setKind}
            options={[{ value: 'all' as const, label: 'All' }, ...kindsPresent.map((k) => ({ value: k, label: KIND_LABEL[k] }))]}
          />

          {groups.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card py-10 text-center">
              <p className="font-medium">No matching reminders.</p>
              <Button variant="outline" className="mt-3" onClick={() => setKind('all')}>Show all</Button>
            </div>
          ) : groups.map((group) => (
            <section key={group.key} aria-labelledby={`reminders-${group.key}`}>
              <SectionHead
                id={`reminders-${group.key}`}
                title={group.title}
                action={<span className="text-[13px] text-muted-foreground tabular-nums">{group.items.length}</span>}
              />
              <Card className="px-5 py-2 sm:px-6">
                <ul className="divide-y divide-border">
                  {group.items.map((alert) => {
                    const meta = metaFor(alert.type);
                    const Icon = meta.icon;
                    // Runtime-guarded: see the comment on ALERT_TYPE_ROUTE in lib/alertMeta — an
                    // alert type this frontend doesn't know renders as a plain row, never a link
                    // whose `undefined` target React Router would treat as "stay on this page".
                    const href = routeFor(alert.type);
                    const money = signedAmount(alert);
                    const inflow = money != null && money > 0;
                    const d = alert.daysUntilDue;
                    const urgent = d <= 3;
                    const rowClassName = 'flex items-center gap-3 py-3.5';
                    const content = (
                      <>
                        <span aria-hidden="true" className={cn('hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:flex', meta.tone)}>
                          <Icon className="h-[18px] w-[18px]" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{alert.title}</p>
                          <p className="truncate text-[12.5px] text-muted-foreground">{meta.label}</p>
                        </div>
                        <div className="shrink-0 text-right">
                          {money != null && (
                            <p className={cn('font-semibold tabular-nums', inflow && 'text-success-ink')}>
                              {inflow ? '+' : '−'}₹{formatINRWhole(Math.abs(money))}
                            </p>
                          )}
                          <p className="text-[12.5px] text-muted-foreground">
                            <span className="tabular-nums">{dayMonth(new Date(alert.dueDate))}</span>,{' '}
                            <span className={cn(d < 0 ? 'font-semibold text-danger-ink' : urgent && 'font-semibold text-caution-ink')}>{whenText(d)}</span>
                          </p>
                        </div>
                      </>
                    );
                    return (
                      <li key={`${alert.type}:${alert.entityId}`}>
                        {href ? (
                          <Link to={href} className={cn(rowClassName, '-mx-2 rounded-xl px-2 transition-colors hover:bg-muted/40')}>
                            {content}
                          </Link>
                        ) : (
                          <div className={rowClassName}>{content}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
