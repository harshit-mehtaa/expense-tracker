import {
  Bell, Percent, TrendingUp, PiggyBank, Shield, PlayCircle, Repeat, ReceiptText, PieChart,
  ArrowDownLeft, CalendarClock, type LucideIcon,
} from 'lucide-react';
import type { UpcomingAlert } from '@/api/dashboard';

/**
 * How each upcoming-alert type looks and where it leads. Shared by the Reminders page and
 * the page header's bell, so the two always agree.
 */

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
  RECURRING_INCOME: '/transactions?tab=recurring',
  RECURRING_EXPENSE: '/transactions?tab=recurring',
};

/** How far ahead reminders look unless a page asks for more; the server's default too. */
export const DEFAULT_ALERT_DAYS = 30;

/** The one query key for upcoming alerts, so Home, Reminders and the bell share a fetch
 *  whenever they ask for the same member and window. */
export const alertsQueryKey = (viewUserId: string | undefined, days = DEFAULT_ALERT_DAYS) =>
  ['dashboard', 'alerts', viewUserId, days] as const;

/** Money coming in rather than going out. */
export const INFLOW_TYPES: ReadonlySet<string> = new Set(['FD_MATURITY', 'RD_MATURITY', 'RECURRING_INCOME']);

/**
 * An alert's money: positive coming in, negative going out, null when it is not a
 * payment. A budget alert's `amount` is the budget's limit, not money due, so it has none.
 * The one rule Home, the bell and Reminders all total and sign by.
 */
export function signedAmount(a: Pick<UpcomingAlert, 'type' | 'amount'>): number | null {
  if (a.amount == null || a.type === 'BUDGET_ALERT' || !Number.isFinite(Number(a.amount))) return null;
  return INFLOW_TYPES.has(a.type) ? Number(a.amount) : -Number(a.amount);
}

export type Kind = 'loans' | 'investments' | 'deposits' | 'insurance' | 'subscriptions' | 'recurring' | 'tax' | 'budgets';

export const KIND_LABEL: Record<Kind, string> = {
  loans: 'Loans & EMIs', investments: 'SIPs', deposits: 'Deposits', insurance: 'Insurance',
  subscriptions: 'Subscriptions', recurring: 'Recurring', tax: 'Tax', budgets: 'Budgets',
};

/** How each alert type looks and which "Kind" it files under. */
export const TYPE_META: Record<UpcomingAlert['type'], { kind: Kind; label: string; icon: LucideIcon; tone: string }> = {
  EMI: { kind: 'loans', label: 'Loan EMI', icon: Percent, tone: 'bg-primary/10 text-primary-text' },
  SIP: { kind: 'investments', label: 'SIP', icon: TrendingUp, tone: 'bg-violet/[0.12] text-violet-ink' },
  FD_MATURITY: { kind: 'deposits', label: 'Fixed deposit', icon: PiggyBank, tone: 'bg-cyan/[0.12] text-cyan-ink' },
  RD_MATURITY: { kind: 'deposits', label: 'Recurring deposit', icon: PiggyBank, tone: 'bg-cyan/[0.12] text-cyan-ink' },
  INSURANCE_PREMIUM: { kind: 'insurance', label: 'Insurance premium', icon: Shield, tone: 'bg-pink/[0.12] text-pink-ink' },
  SUBSCRIPTION_TRIAL: { kind: 'subscriptions', label: 'Trial ends', icon: PlayCircle, tone: 'bg-warning/[0.13] text-warning-ink' },
  SUBSCRIPTION_RENEWAL: { kind: 'subscriptions', label: 'Subscription', icon: Repeat, tone: 'bg-warning/[0.13] text-warning-ink' },
  ADVANCE_TAX: { kind: 'tax', label: 'Advance tax', icon: ReceiptText, tone: 'bg-violet/[0.12] text-violet-ink' },
  BUDGET_ALERT: { kind: 'budgets', label: 'Budget', icon: PieChart, tone: 'bg-caution/[0.15] text-caution-ink' },
  RECURRING_INCOME: { kind: 'recurring', label: 'Recurring income', icon: ArrowDownLeft, tone: 'bg-success/[0.12] text-success-ink' },
  RECURRING_EXPENSE: { kind: 'recurring', label: 'Recurring payment', icon: CalendarClock, tone: 'bg-slate/[0.12] text-slate-ink' },
};
export const FALLBACK_META = { kind: null, label: 'Reminder', icon: Bell, tone: 'bg-muted text-muted-foreground' };
export const metaFor = (type: string) => (TYPE_META as Partial<Record<string, typeof TYPE_META[UpcomingAlert['type']]>>)[type] ?? FALLBACK_META;

/** The page an alert's row opens, or undefined for a type this build does not know. */
export const routeFor = (type: string): string | undefined =>
  (ALERT_TYPE_ROUTE as Partial<Record<string, string>>)[type];
