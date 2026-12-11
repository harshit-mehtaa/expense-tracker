import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Bell, Check, Percent, TrendingUp, PiggyBank, Shield, PlayCircle, Repeat, ReceiptText, PieChart,
  type LucideIcon,
} from 'lucide-react';
import { fetchUpcomingAlerts, type UpcomingAlert } from '@/api/dashboard';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { EmptyState } from '@/components/shared/EmptyState';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { formatINRWhole } from '@/lib/indianFormat';
import { getISTMonthKey } from '@/lib/financialYear';
import { cn } from '@/lib/utils';

/** Exhaustive against the FRONTEND's own `UpcomingAlert['type']` union — a Record
 *  literal missing a key fails `tsc` here. That does NOT make this exhaustive against
 *  the backend: `getUpcomingAlerts` (dashboardService.ts) has no return-type annotation,
 *  its type strings are inferred from inline `as const` literals, and this frontend
 *  union is a hand-maintained, unlinked copy (there's also an orphaned, already-drifted
 *  `UpcomingAlert` in shared/types/index.ts with zero importers — needs a dedicated
 *  unification task, not done here). A new backend alert type compiles cleanly without
 *  touching this file, so the lookups below are guarded at runtime, not just typed. */
export const ALERT_TYPE_ROUTE: Record<UpcomingAlert['type'], string> = {
  EMI: '/loans',
  SIP: '/investments',
  FD_MATURITY: '/accounts?tab=deposits',
  RD_MATURITY: '/accounts?tab=deposits',
  INSURANCE_PREMIUM: '/insurance',
  SUBSCRIPTION_TRIAL: '/transactions?tab=subscriptions',
  SUBSCRIPTION_RENEWAL: '/transactions?tab=subscriptions',
  ADVANCE_TAX: '/tax?tab=calendar',
  BUDGET_ALERT: '/budgets',
};

type Kind = 'loans' | 'investments' | 'deposits' | 'insurance' | 'subscriptions' | 'tax' | 'budgets';

const KIND_LABEL: Record<Kind, string> = {
  loans: 'Loans & EMIs', investments: 'SIPs', deposits: 'Deposits', insurance: 'Insurance',
  subscriptions: 'Subscriptions', tax: 'Tax', budgets: 'Budgets',
};

/** How each alert type looks and which "Kind" it files under. */
const TYPE_META: Record<UpcomingAlert['type'], { kind: Kind; label: string; icon: LucideIcon; tone: string }> = {
  EMI: { kind: 'loans', label: 'Loan EMI', icon: Percent, tone: 'bg-primary/10 text-primary-text' },
  SIP: { kind: 'investments', label: 'SIP', icon: TrendingUp, tone: 'bg-violet/[0.12] text-violet-ink' },
  FD_MATURITY: { kind: 'deposits', label: 'Fixed deposit', icon: PiggyBank, tone: 'bg-cyan/[0.12] text-cyan-ink' },
  RD_MATURITY: { kind: 'deposits', label: 'Recurring deposit', icon: PiggyBank, tone: 'bg-cyan/[0.12] text-cyan-ink' },
  INSURANCE_PREMIUM: { kind: 'insurance', label: 'Insurance premium', icon: Shield, tone: 'bg-pink/[0.12] text-pink-ink' },
  SUBSCRIPTION_TRIAL: { kind: 'subscriptions', label: 'Trial ends', icon: PlayCircle, tone: 'bg-warning/[0.13] text-warning-ink' },
  SUBSCRIPTION_RENEWAL: { kind: 'subscriptions', label: 'Subscription', icon: Repeat, tone: 'bg-warning/[0.13] text-warning-ink' },
  ADVANCE_TAX: { kind: 'tax', label: 'Advance tax', icon: ReceiptText, tone: 'bg-violet/[0.12] text-violet-ink' },
  BUDGET_ALERT: { kind: 'budgets', label: 'Budget', icon: PieChart, tone: 'bg-caution/[0.15] text-caution-ink' },
};
const FALLBACK_META = { kind: null, label: 'Reminder', icon: Bell, tone: 'bg-muted text-muted-foreground' };
const metaFor = (type: string) => (TYPE_META as Partial<Record<string, typeof TYPE_META[UpcomingAlert['type']]>>)[type] ?? FALLBACK_META;

/** Money coming back to you rather than going out. */
const INFLOW = new Set<string>(['FD_MATURITY', 'RD_MATURITY']);

type Due = 'all' | 'week' | 'today';
const DUE_LABEL: Record<Due, string> = { all: 'Next 30 days', week: 'Next 7 days', today: 'Today' };
const DUE_LIMIT: Record<Due, number> = { all: Infinity, week: 7, today: 0 };

const LABELLED_SELECT = 'flex h-11 items-center gap-1.5 rounded-xl border border-border bg-card pl-3.5 pr-2 text-sm focus-within:ring-2 focus-within:ring-ring';
const SELECT = 'h-full cursor-pointer bg-transparent pr-1 font-semibold focus:outline-none';

const IST = 'Asia/Kolkata';
const dayMonth = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: IST });
const shortMonth = (d: Date) => d.toLocaleDateString('en-IN', { month: 'short', timeZone: IST });

type GroupKey = 'today' | 'week' | 'month' | 'later';

/** Today (or already past), the next seven days, the rest of this month, then later. */
function groupOf(alert: UpcomingAlert, thisMonth: string): GroupKey {
  if (alert.daysUntilDue <= 0) return 'today';
  if (alert.daysUntilDue <= 7) return 'week';
  return getISTMonthKey(new Date(alert.dueDate)) === thisMonth ? 'month' : 'later';
}

function DuePill({ alert, group }: { alert: UpcomingAlert; group: GroupKey }) {
  const d = alert.daysUntilDue;
  const [text, tone] = d < 0
    ? ['Overdue', 'bg-danger/[0.11] text-danger-ink']
    : d === 0 ? ['Today', 'bg-warning/[0.13] text-warning-ink']
    : d === 1 ? ['Tomorrow', 'bg-warning/[0.13] text-warning-ink']
    : group === 'later' ? [shortMonth(new Date(alert.dueDate)), 'bg-muted text-muted-foreground']
    : [`${d} days`, d <= 4 ? 'bg-warning/[0.13] text-warning-ink' : 'bg-muted text-muted-foreground'];
  const urgent = tone.includes('warning') || tone.includes('danger');
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold', tone)}>
      {urgent && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
      {text}
    </span>
  );
}

export default function RemindersPage() {
  const { viewUserId } = useMemberSelector();
  const [kind, setKind] = useState<Kind | 'all'>('all');
  const [due, setDue] = useState<Due>('all');

  // Byte-identical to Dashboard.tsx's own alerts query — shares one cache entry
  // instead of a duplicate fetch when both pages have been visited this session.
  const { data: alerts = [], isLoading, isError } = useQuery({
    queryKey: ['dashboard', 'alerts', viewUserId],
    queryFn: () => fetchUpcomingAlerts(viewUserId),
  });

  const now = new Date();
  const thisMonth = getISTMonthKey(now);
  const visible = alerts.filter((a) =>
    (kind === 'all' || metaFor(a.type).kind === kind) && a.daysUntilDue <= DUE_LIMIT[due]);
  const kindsPresent = (Object.keys(KIND_LABEL) as Kind[]).filter((k) => alerts.some((a) => metaFor(a.type).kind === k));
  const filtersActive = kind !== 'all' || due !== 'all';
  const clearFilters = () => { setKind('all'); setDue('all'); };

  // The server sends them soonest first; grouping keeps that order inside each group.
  const groups: { key: GroupKey; title: string; items: UpcomingAlert[] }[] = [
    { key: 'today' as const, title: `Today · ${now.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: IST })}` },
    { key: 'week' as const, title: 'This week' },
    { key: 'month' as const, title: 'This month' },
    { key: 'later' as const, title: 'Later' },
  ].map((g) => ({ ...g, items: visible.filter((a) => groupOf(a, thisMonth) === g.key) }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="space-y-6">
      {/* Not FY-scoped — getUpcomingAlerts is a rolling ~30-day window off today's
          date, so there is no FY select. */}
      <PageHeader eyebrow="Everything due in the next 30 days" title="Reminders" />

      {isLoading ? (
        <PageLoader />
      ) : isError ? (
        <p className="py-12 text-center text-sm text-destructive">
          Failed to load reminders. Please refresh the page.
        </p>
      ) : alerts.length === 0 ? (
        <EmptyState
          icon={Check}
          tone="success"
          title="Nothing due soon"
          description="No bills, EMIs, premiums or tax dates in the next 30 days."
        />
      ) : (
        <>
          {/* A phone gets the kinds as one row of chips; the due window and Clear are a
              bigger-screen nicety. */}
          <div role="group" aria-label="Show" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:hidden">
            {(['all', ...kindsPresent] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  'h-10 shrink-0 rounded-full border px-4 text-sm font-semibold',
                  kind === k ? 'border-foreground bg-foreground text-background' : 'border-border bg-card',
                )}
              >
                {k === 'all' ? 'All' : KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <div data-card="" className="hidden flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 md:flex">
            <label className={LABELLED_SELECT}>
              <span className="text-muted-foreground">Kind</span>
              <select value={kind} onChange={(e) => setKind(e.target.value as Kind | 'all')} className={SELECT}>
                <option value="all">All reminders</option>
                {kindsPresent.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </label>
            <label className={LABELLED_SELECT}>
              <span className="text-muted-foreground">Due</span>
              <select value={due} onChange={(e) => setDue(e.target.value as Due)} className={SELECT}>
                {(Object.keys(DUE_LABEL) as Due[]).map((d) => <option key={d} value={d}>{DUE_LABEL[d]}</option>)}
              </select>
            </label>
            <button
              type="button"
              onClick={clearFilters}
              disabled={!filtersActive}
              className="ml-auto px-2 text-sm font-semibold text-primary-text hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
            >
              Clear
            </button>
          </div>

          {groups.length === 0 ? (
            <div className="rounded-2xl border border-border bg-card py-10 text-center">
              <p className="font-medium">Nothing matches these filters.</p>
              <Button variant="outline" className="mt-3" onClick={clearFilters}>Clear filters</Button>
            </div>
          ) : groups.map((group) => (
            <section
              key={group.key}
              aria-labelledby={`reminders-${group.key}`}
              data-card=""
              // On a phone the heading sits above the card, as in the reskin's phone frame.
              className="md:rounded-3xl md:border md:border-border md:bg-card md:px-7 md:pb-3 md:pt-6"
            >
              <div className="flex items-center justify-between px-1 pb-2 md:border-b md:border-border md:px-0 md:pb-4">
                <h2 id={`reminders-${group.key}`} className="text-xs font-semibold text-muted-foreground md:font-bold md:uppercase md:tracking-[0.08em]">
                  {group.title}
                </h2>
                <span className="hidden text-xs text-muted-foreground tabular-nums md:inline">{group.items.length}</span>
              </div>
              <ul className="divide-y divide-border rounded-2xl border border-border bg-card px-4 md:rounded-none md:border-0 md:bg-transparent md:px-0">
                {group.items.map((alert) => {
                  const meta = metaFor(alert.type);
                  const Icon = meta.icon;
                  // Runtime-guarded: see the comment on ALERT_TYPE_ROUTE above — an alert
                  // type this frontend doesn't know about renders as a plain, non-clickable
                  // row instead of a misleading link (an unguarded lookup would silently
                  // pass `undefined` to `Link`'s `to`, which React Router treats as "stay on
                  // this page" — no crash, no console error, no test would catch it).
                  const href = (ALERT_TYPE_ROUTE as Partial<Record<string, string>>)[alert.type];
                  const inflow = INFLOW.has(alert.type);
                  const rowClassName = 'flex items-center gap-4 py-3.5';
                  const content = (
                    <>
                      <span aria-hidden="true" className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', meta.tone)}>
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{alert.title}</p>
                        <p className="truncate text-sm text-muted-foreground">
                          {dayMonth(new Date(alert.dueDate))}<span className="hidden md:inline"> · {meta.label}</span>
                        </p>
                      </div>
                      {/* Stacked on a phone, the pill under the amount; side by side above. */}
                      <div className="flex shrink-0 flex-col items-end gap-1 md:flex-row md:items-center md:gap-4">
                        {alert.amount != null && Number.isFinite(alert.amount) && (
                          <span className={cn('text-sm font-bold tabular-nums', inflow && 'text-success-ink')}>
                            {inflow ? '+' : ''}₹{formatINRWhole(alert.amount)}
                          </span>
                        )}
                        <DuePill alert={alert} group={group.key} />
                      </div>
                      {href && (
                        <span aria-hidden="true" className="hidden h-10 shrink-0 items-center rounded-xl border border-border px-4 text-sm font-semibold sm:inline-flex">
                          Open
                        </span>
                      )}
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
            </section>
          ))}
        </>
      )}
    </div>
  );
}
