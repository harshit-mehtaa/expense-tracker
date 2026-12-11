import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CalendarClock, Trash2, X, ExternalLink, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatINRWhole } from '@/lib/indianFormat';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { StatTile } from '@/components/shared/StatTile';
import { MerchantTile } from '@/components/transactions/MerchantTile';
import {
  subscriptionsApi, FREQUENCIES,
  type Subscription, type Frequency,
} from '@/api/subscriptions';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { PAYMENT_MODES, paymentModeLabel } from '@/lib/paymentModes';
import { formatAccountOption } from '@/lib/accountFormat';
import { toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { getCurrentFY, getFYFromDate } from '@/lib/financialYear';
import api from '@/lib/api';
import { formatDate, toDateInputValue } from '@/lib/dateFormat';
import { cn } from '@/lib/utils';
import { useToast } from '@/contexts/ToastContext';

const subscriptionSchema = z.object({
  name: z.string().min(1, 'Name is required').max(120),
  vendor: z.string().optional(),
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  frequency: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']),
  startDate: z.string().min(1, 'Start date is required'),
  trialEndDate: z.string().optional(),
  cancellationUrl: z.string().optional(),
  notes: z.string().optional(),
  // How the charge is paid. Optional because plenty of people genuinely do not know
  // offhand which card a subscription sits on, and refusing to record the subscription
  // over it would be worse than recording it without.
  paymentMode: z.string().optional(),
  bankAccountId: z.string().optional(),
  categoryId: z.string().optional(),
});
type SubscriptionForm = z.infer<typeof subscriptionSchema>;

/**
 * Every field, empty. The form stays mounted between "edit" and "add", and react-hook-form
 * leaves any field a reset() does not name holding its last value, so a partial reset
 * after editing one subscription would carry its name and price into the next one.
 */
function blankSubscriptionForm(): SubscriptionForm {
  return {
    name: '', vendor: '',
    // The input is empty, not zero; the schema coerces and rejects it on submit.
    amount: '' as unknown as number,
    frequency: 'MONTHLY', startDate: toDateInputValue(new Date()),
    trialEndDate: '', cancellationUrl: '', notes: '',
    paymentMode: '', bankAccountId: '', categoryId: '',
  };
}

const priceSchema = z.object({
  amount: z.coerce.number().positive('Amount must be greater than 0'),
  effectiveFrom: z.string().min(1, 'Date is required'),
  note: z.string().optional(),
});
type PriceForm = z.infer<typeof priceSchema>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PER_YEAR: Record<Frequency, number> = { DAILY: 365, WEEKLY: 52, MONTHLY: 12, QUARTERLY: 4, YEARLY: 1 };
const UNIT: Record<Frequency, string> = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', QUARTERLY: 'quarter', YEARLY: 'year' };

/** "4 Jan" from an ISO date; the date part is the date (no zone shift). */
function shortDate(iso?: string | null): string {
  if (!iso) return '—';
  const [, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

/** Whole days from today to an ISO date (negative once it has passed). */
function daysUntil(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((new Date(y, m - 1, d).getTime() - start.getTime()) / 86_400_000);
}

/** Prices oldest first, whatever order the API sent them in (it sends newest first). */
const byDate = (s: Subscription) => [...s.prices].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

/** What a subscription costs a year. The API's figure when it has one; a cancelled
 *  subscription has none, so the "saved" tile works it out from the newest price. */
function yearlyCost(s: Subscription): number {
  if (s.annualisedCost !== null) return s.annualisedCost;
  const freq = s.recurringRule?.frequency;
  const prices = byDate(s);
  const price = s.currentPrice ?? prices[prices.length - 1]?.amount ?? 0;
  return freq ? price * PER_YEAR[freq] : 0;
}

const rupees = (n: number) => `₹${formatINRWhole(n)}`;

/** "Up from ₹499 in Jul" when the latest recorded price differs from the one before. */
function priceMove(s: Subscription): { up: boolean; text: string } | null {
  if (s.prices.length < 2) return null;
  const sorted = byDate(s);
  const last = sorted[sorted.length - 1];
  const before = sorted[sorted.length - 2];
  if (last.amount === before.amount) return null;
  const up = last.amount > before.amount;
  const month = MONTHS[Number(last.effectiveFrom.slice(5, 7)) - 1];
  return { up, text: `${up ? 'Up' : 'Down'} from ${rupees(before.amount)} in ${month}` };
}

function StatusPill({ s }: { s: Subscription }) {
  if (s.status === 'CANCELLED') {
    return (
      <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">
        Cancelled{s.cancelledAt ? ` ${shortDate(s.cancelledAt)}` : ''}
      </span>
    );
  }
  const trial = s.status === 'TRIALING';
  let label = 'Active';
  if (trial) {
    const days = s.trialEndDate ? daysUntil(s.trialEndDate) : null;
    label = days === null ? 'Free trial'
      : days < 0 ? 'Trial ended'
      : days === 0 ? 'Trial ends today'
      : days === 1 ? 'Trial ends tomorrow'
      : `Trial ends in ${days} days`;
  }
  return (
    <span className={cn(
      'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
      trial ? 'bg-warning/[0.13] text-warning-ink' : 'bg-success/[0.12] text-success-ink',
    )}>
      <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', trial ? 'bg-warning' : 'bg-success')} />
      {label}
    </span>
  );
}

/**
 * Rendered as the Subscriptions tab of the Transactions page (/subscriptions redirects
 * there). Whose data it shows comes from that page's member selector — `viewUserId` is a
 * required prop, same reasoning as RecurringRulesPage: nothing can mount this without
 * deciding the scope, and there is never a second, disagreeing selector on screen.
 *
 * Its "Add subscription" button sits in that page's header, so whether the add form is
 * open is held there: `creating` / `onCreatingChange` (a state setter, so stable).
 */
export default function SubscriptionsPage({ viewUserId, creating, onCreatingChange }: {
  viewUserId: string | undefined;
  creating: boolean;
  onCreatingChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  // Role only — never the hook's own selection state, which this page must not read in
  // place of the `viewUserId` prop.
  const { isAdmin } = useMemberSelector();
  const [editing, setEditing] = useState<Subscription | null>(null);
  const [pricingFor, setPricingFor] = useState<Subscription | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const showForm = creating || editing !== null;
  const { data: subscriptions = [], isLoading } = useQuery({
    queryKey: ['subscriptions', viewUserId],
    queryFn: () => subscriptionsApi.getAll(viewUserId),
  });

  // Scoped to the member being viewed: the backend rejects an account or category owned
  // by somebody else, so offering the whole family's would only produce a failed save.
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', viewUserId],
    queryFn: () => api.get<{ data: any[] }>('/accounts', {
      params: viewUserId ? { userId: viewUserId } : {},
    }).then((r) => r.data.data),
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['categories', 'all'],
    queryFn: () => api.get<{ data: any[] }>('/categories').then((r) => r.data.data),
  });

  // Same sorted, indented tree the transaction form uses, so a category is in the place
  // you expect on both screens. Expense categories only: a subscription only ever
  // generates expenses, and the backend rejects any other type.
  const categoryOptions = toCategoryTreeOptions(categories.filter((c: any) => c.type === 'EXPENSE'));
  // The rule's current category, when the filter would hide it (e.g. one retyped before
  // retyping in-use categories was blocked): show it rather than read "Not set" while the
  // form silently resubmits its id.
  const editingCategory = editing?.recurringRule?.category;
  const showCurrentCategoryFallback = !!editingCategory
    && !categoryOptions.some(({ category }) => category.id === editingCategory.id);

  const {
    register, handleSubmit, reset, formState: { errors },
  } = useForm<SubscriptionForm>({
    resolver: zodResolver(subscriptionSchema),
    defaultValues: blankSubscriptionForm(),
  });

  const priceForm = useForm<PriceForm>({ resolver: zodResolver(priceSchema) });

  // A subscription owns a recurring rule (created/updated/cancelled with it), and the
  // Recurring tab sits right next to this one — refresh both. Its renewals also show on
  // Home and in Reminders, which read the dashboard alerts.
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['subscriptions'] });
    qc.invalidateQueries({ queryKey: ['recurring-rules'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  /**
   * Without this, every failure is silent. The backend deliberately writes user-facing
   * conflicts ("This subscription is already cancelled", "This rule belongs to a
   * subscription…") that nothing was showing — the user clicked and nothing happened.
   */
  const showError = (fallback: string) => (err: any) =>
    toast({ title: err?.response?.data?.message ?? fallback, variant: 'error' });

  /**
   * A cleared <input> serializes as `""`, not as an absent key, which the backend used
   * to turn into an Invalid Date or a dangling foreign key. The API normalizes these
   * too; stripping here keeps the wire payload honest about what was left blank.
   */
  const stripBlanks = (data: SubscriptionForm) => {
    const out: Record<string, unknown> = { ...data };
    for (const key of [
      'vendor', 'trialEndDate', 'cancellationUrl', 'notes',
      'paymentMode', 'bankAccountId', 'categoryId',
    ]) {
      if (out[key] === '') out[key] = null;
    }
    return out;
  };

  const createMutation = useMutation({
    mutationFn: (data: SubscriptionForm) =>
      subscriptionsApi.create(stripBlanks(data), viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: () => { invalidate(); closeForm(); },
    onError: showError('Failed to add subscription'),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: SubscriptionForm }) =>
      subscriptionsApi.update(id, stripBlanks(data)),
    onSuccess: () => { invalidate(); closeForm(); },
    onError: showError('Failed to update subscription'),
  });

  const priceMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: PriceForm }) =>
      subscriptionsApi.recordPrice(id, { ...data, note: data.note || null }),
    onSuccess: () => { invalidate(); setPricingFor(null); priceForm.reset(); },
    onError: showError('Failed to record the price change'),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => subscriptionsApi.cancel(id),
    onSuccess: () => { invalidate(); closeForm(); },
    onError: showError('Failed to cancel'),
  });

  const resumeMutation = useMutation({
    mutationFn: (id: string) => {
      // F9: today's date satisfies `nextRunDate <= now`, so the next hourly tick bills
      // immediately. Resuming should schedule the next charge, not trigger one.
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      return subscriptionsApi.resume(id, toDateInputValue(tomorrow));
    },
    onSuccess: () => { invalidate(); closeForm(); },
    onError: showError('Failed to resume'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => subscriptionsApi.delete(id),
    onSuccess: () => { invalidate(); closeForm(); },
    onError: showError('Failed to delete'),
  });

  function closeForm() {
    onCreatingChange(false);
    setEditing(null);
    setConfirmingDelete(false);
    reset(blankSubscriptionForm());
  }

  function startEdit(subscription: Subscription) {
    onCreatingChange(false);
    setConfirmingDelete(false);
    setEditing(subscription);
    reset({
      name: subscription.name,
      vendor: subscription.vendor ?? '',
      amount: subscription.currentPrice ?? undefined,
      frequency: (subscription.recurringRule?.frequency ?? 'MONTHLY') as Frequency,
      startDate: subscription.startDate.slice(0, 10),
      trialEndDate: subscription.trialEndDate ? subscription.trialEndDate.slice(0, 10) : '',
      cancellationUrl: subscription.cancellationUrl ?? '',
      notes: subscription.notes ?? '',
      // These live on the owned rule, not on the subscription itself.
      paymentMode: subscription.recurringRule?.paymentMode ?? '',
      bankAccountId: subscription.recurringRule?.bankAccountId ?? '',
      categoryId: subscription.recurringRule?.categoryId ?? '',
    });
  }

  // A different member's list: nothing that was open for the last one stays open.
  useEffect(() => {
    onCreatingChange(false);
    setEditing(null);
    setPricingFor(null);
    setConfirmingDelete(false);
  }, [viewUserId, onCreatingChange]);

  // "Add subscription" pressed while one is open for editing: start a blank form.
  useEffect(() => {
    if (!creating) return;
    setEditing(null);
    setConfirmingDelete(false);
    reset(blankSubscriptionForm());
  }, [creating, reset]);

  function openPriceChange(s: Subscription) {
    setPricingFor(s);
    priceForm.reset({ amount: s.currentPrice ?? 0, effectiveFrom: toDateInputValue(new Date()) });
  }

  // ── Summary ────────────────────────────────────────────────────────────────
  const paying = subscriptions.filter((s) => s.status === 'ACTIVE');
  const trials = subscriptions.filter((s) => s.status === 'TRIALING');
  const perYear = paying.reduce((sum, s) => sum + yearlyCost(s), 0);
  const perMonth = Math.round(perYear / 12);
  const nextTrial = [...trials]
    .filter((s) => s.trialEndDate)
    .sort((a, b) => a.trialEndDate!.localeCompare(b.trialEndDate!))[0];
  const fy = getCurrentFY();
  const cancelledThisYear = subscriptions.filter(
    (s) => s.status === 'CANCELLED' && s.cancelledAt && getFYFromDate(new Date(s.cancelledAt)) === fy,
  );
  const saved = cancelledThisYear.reduce((sum, s) => sum + yearlyCost(s), 0);
  const monthlyWithTrials = perMonth + Math.round(trials.reduce((sum, s) => sum + yearlyCost(s), 0) / 12);

  // No p-6: this renders inside the Transactions page, which the app shell already pads.
  if (isLoading) return <div className="text-muted-foreground">Loading subscriptions…</div>;

  return (
    <div className="space-y-5">
      {/* A new subscription needs exactly one owner, so the family-wide view has no Add
          button in the header. Say why rather than simply leaving it out. */}
      {isAdmin && !viewUserId && (
        <p className="text-sm text-muted-foreground">Choose a member in the sidebar to add a subscription.</p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Per month" dot="bg-violet" value={rupees(perMonth)} note={`${paying.length} active`} />
        <StatTile label="Per year" value={rupees(perYear)} note="If nothing changes" />
        <StatTile
          label="Trial ending"
          dot="bg-warning"
          value={nextTrial ? nextTrial.name : '—'}
          note={nextTrial ? `Turns paid on ${shortDate(nextTrial.trialEndDate)}` : 'No trials running'}
        />
        <StatTile
          label="Cancelled this year"
          dot="bg-success"
          value={cancelledThisYear.length ? `${rupees(saved)} saved` : '—'}
          note={cancelledThisYear.length === 0
            ? 'Nothing cancelled since 1 April'
            : cancelledThisYear.length === 1 ? cancelledThisYear[0].name : `${cancelledThisYear.length} subscriptions`}
        />
      </div>

      <section data-card="" aria-labelledby="subscriptions-title" className="rounded-2xl border border-border bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="subscriptions-title" className="eyebrow">Subscriptions</h2>
          <p className="text-sm text-muted-foreground">Each charge is added to Transactions on its date</p>
        </div>

        {subscriptions.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
            <CalendarClock className="mx-auto mb-2 h-8 w-8 opacity-50" aria-hidden="true" />
            <p>No subscriptions yet.</p>
            <p className="text-sm">Add Netflix, Spotify, iCloud — anything that bills you on a schedule.</p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs font-semibold text-muted-foreground">
                  <th className="py-2.5 pl-3">Subscription</th>
                  <th className="py-2.5 pr-6 text-right">Price</th>
                  <th className="py-2.5 pr-6 text-right">Monthly cost</th>
                  <th className="py-2.5">Next charge</th>
                  <th className="py-2.5">Paid from</th>
                  <th className="py-2.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {subscriptions.map((s) => {
                  const rule = s.recurringRule;
                  const cancelled = s.status === 'CANCELLED';
                  const freq = rule?.frequency;
                  const sub = [s.vendor, s.notes].filter(Boolean).join(' · ') || rule?.category?.name || '';
                  const account = rule?.bankAccount;
                  const move = priceMove(s);
                  return (
                    <tr key={s.id} className={cn('border-b border-border', editing?.id === s.id && 'bg-primary/[0.06]')}>
                      <td className="py-3.5 pl-3">
                        <div className="flex items-center gap-3">
                          <MerchantTile name={s.name} type="EXPENSE" />
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => startEdit(s)}
                              className="max-w-full truncate text-left font-semibold hover:underline"
                              title="Edit, change the price, cancel or delete"
                            >
                              {s.name}
                            </button>
                            {sub && <p className="truncate text-xs text-muted-foreground">{sub}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap py-3.5 pr-6 text-right">
                        {s.currentPrice !== null ? rupees(s.currentPrice) : '—'}
                        {freq && <span> / {UNIT[freq]}</span>}
                      </td>
                      <td className="py-3.5 pr-6 text-right font-semibold tabular-nums">
                        {cancelled ? '—' : rupees(yearlyCost(s) / 12)}
                      </td>
                      <td className="py-3.5">
                        {cancelled ? '—' : shortDate(s.status === 'TRIALING' ? s.trialEndDate : s.nextRenewalDate)}
                      </td>
                      <td className="py-3.5">
                        {cancelled || !account
                          ? <span className="text-muted-foreground">{cancelled ? '—' : 'Not set'}</span>
                          : <>
                              {account.bankName}
                              {account.accountNumberLast4 && ` ··${account.accountNumberLast4}`}
                              {rule?.paymentMode && <span className="text-muted-foreground"> · {paymentModeLabel(rule.paymentMode)}</span>}
                            </>}
                      </td>
                      <td className="py-3.5">
                        <StatusPill s={s} />
                        {move && !cancelled && (
                          <p className={cn('mt-1 text-xs', move.up ? 'text-warning-ink' : 'text-muted-foreground')}>{move.text}</p>
                        )}
                        {/* The honest use of transaction data: it cannot say whether you
                            used the service, but it can say the vendor charged more than
                            you have on record. */}
                        {s.usage.priceMismatch && (
                          <button
                            type="button"
                            onClick={() => openPriceChange(s)}
                            className="mt-1 block text-left text-xs text-caution-ink underline"
                            title={`Charged on ${formatDate(s.usage.priceMismatch.date)}`}
                          >
                            Charged <INRDisplay amount={s.usage.priceMismatch.charged} className="inline" />, not{' '}
                            <INRDisplay amount={s.usage.priceMismatch.expected} className="inline" /> · record the new price
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-border font-semibold">
                  <td className="py-3.5 pl-3">
                    {paying.length} active{trials.length > 0 && ` + ${trials.length} trial${trials.length === 1 ? '' : 's'}`}
                  </td>
                  <td />
                  <td className="py-3.5 pr-6 text-right tabular-nums">{rupees(monthlyWithTrials)}</td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {showForm && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
          <div className="bg-background rounded-lg p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">
                {editing ? 'Edit subscription' : 'Add subscription'}
              </h2>
              <Button variant="ghost" size="icon" aria-label="Close" onClick={closeForm}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <form
              onSubmit={handleSubmit((data) =>
                editing
                  ? updateMutation.mutate({ id: editing.id, data })
                  : createMutation.mutate(data))}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="sub-name">Name</Label>
                <Input {...register('name')} id="sub-name" placeholder="Netflix" />
                {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
              </div>

              <div>
                <Label htmlFor="sub-vendor">Vendor (optional)</Label>
                <Input {...register('vendor')} id="sub-vendor" placeholder="Netflix India" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="sub-amount">Amount (₹)</Label>
                  <Input
                    {...register('amount')}
                    id="sub-amount"
                    type="number"
                    step="0.01"
                    disabled={editing !== null}
                    readOnly={editing !== null}
                  />
                  {errors.amount && <p className="text-xs text-destructive">{errors.amount.message}</p>}
                </div>
                <div>
                  <Label htmlFor="sub-frequency">Billing frequency</Label>
                  <select
                    {...register('frequency')}
                    id="sub-frequency"
                    className="w-full h-10 rounded-md border bg-background px-3 text-sm"
                  >
                    {Object.entries(FREQUENCIES).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="sub-startDate">Start date</Label>
                  <Input
                    {...register('startDate')}
                    id="sub-startDate"
                    type="date"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    {editing
                      ? 'Metadata only — correcting it never changes billing or what you were charged.'
                      : 'When you started paying. Billing begins today — this is for your records.'}
                  </p>
                  {errors.startDate && <p className="text-xs text-destructive">{errors.startDate.message}</p>}
                </div>
                <div>
                  <Label htmlFor="sub-trialEndDate">Trial ends (optional)</Label>
                  <Input {...register('trialEndDate')} id="sub-trialEndDate" type="date" />
                  <p className="text-xs text-muted-foreground mt-1">
                    Nothing is charged until this date.
                  </p>
                </div>
              </div>

              <div>
                <Label htmlFor="sub-cancellationUrl">Cancellation link (optional)</Label>
                <Input
                  {...register('cancellationUrl')}
                  id="sub-cancellationUrl"
                  placeholder="https://…/account/cancel"
                />
                <p className="text-xs text-muted-foreground mt-1">
                  Where to go when you want out — worth saving now, not when you are annoyed.
                </p>
              </div>

              {/* How it is paid. Every generated charge inherits these, so leaving them
                  blank produces an uncategorised transaction attached to no account. */}
              <div className="rounded-md border p-3 space-y-3">
                <p className="text-sm font-medium">How it is paid</p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="sub-paymentMode">Payment type</Label>
                    <select
                      {...register('paymentMode')}
                      id="sub-paymentMode"
                      className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                    >
                      <option value="">— Not set —</option>
                      {PAYMENT_MODES.map((m) => (
                        <option key={m} value={m}>{paymentModeLabel(m)}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <Label htmlFor="sub-bankAccountId">Paid from</Label>
                    <select
                      {...register('bankAccountId')}
                      id="sub-bankAccountId"
                      className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                    >
                      <option value="">— Not set —</option>
                      {accounts.map((a: any) => (
                        <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <Label htmlFor="sub-categoryId">Category</Label>
                  <select
                    {...register('categoryId')}
                    id="sub-categoryId"
                    className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                  >
                    <option value="">— Not set —</option>
                    {showCurrentCategoryFallback && editingCategory && (
                      <option value={editingCategory.id}>{editingCategory.name}</option>
                    )}
                    {categoryOptions.map(({ category, depth }) => (
                      <option key={category.id} value={category.id}>
                        {getCategoryTreeOptionLabel(category, depth)}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground mt-1">
                    Each charge is recorded with these. Without a category the spend will
                    not appear against any budget.
                  </p>
                </div>
              </div>

              <div>
                <Label htmlFor="sub-notes">Notes (optional)</Label>
                <Input {...register('notes')} id="sub-notes" />
              </div>

              {editing && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                  <Button type="button" variant="outline" size="sm" onClick={() => openPriceChange(editing)}>
                    <TrendingUp className="mr-1 h-3 w-3" aria-hidden="true" /> Price change
                  </Button>
                  {editing.status === 'CANCELLED'
                    ? <Button type="button" variant="outline" size="sm" onClick={() => resumeMutation.mutate(editing.id)}>Resume</Button>
                    : <Button type="button" variant="outline" size="sm" onClick={() => cancelMutation.mutate(editing.id)}>Cancel subscription</Button>}
                  {editing.cancellationUrl && (
                    <a
                      href={editing.cancellationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center text-xs text-primary-text underline"
                    >
                      How to cancel <ExternalLink className="ml-1 h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                  {/* Two-step: deleting removes the subscription and its price history. */}
                  <div className="ml-auto flex items-center gap-1">
                    {confirmingDelete ? (
                      <>
                        <Button type="button" variant="destructive" size="sm" onClick={() => deleteMutation.mutate(editing.id)} disabled={deleteMutation.isPending}>
                          Confirm delete
                        </Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmingDelete(false)}>Keep</Button>
                      </>
                    ) : (
                      <Button type="button" variant="ghost" size="sm" className="text-danger-ink" aria-label="Delete subscription" onClick={() => setConfirmingDelete(true)}>
                        <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" /> Delete
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {editing && (
                <p className="text-xs text-muted-foreground">
                  Amount is fixed here on purpose. Use “Price change” to record a new
                  price from a date, so past charges keep the price you actually paid.
                </p>
              )}

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={closeForm}>Cancel</Button>
                <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending}>
                  {editing ? 'Save' : 'Add'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {pricingFor && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 z-50">
          <div className="bg-background rounded-lg p-6 w-full max-w-md">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold">Price change — {pricingFor.name}</h2>
              <Button variant="ghost" size="icon" aria-label="Close" onClick={() => setPricingFor(null)}>
                <X className="h-4 w-4" />
              </Button>
            </div>

            <form
              onSubmit={priceForm.handleSubmit((data) =>
                priceMutation.mutate({ id: pricingFor.id, data }))}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="price-amount">New amount (₹)</Label>
                <Input {...priceForm.register('amount')} id="price-amount" type="number" step="0.01" />
                {priceForm.formState.errors.amount && (
                  <p className="text-xs text-destructive">{priceForm.formState.errors.amount.message}</p>
                )}
              </div>
              <div>
                <Label htmlFor="price-effectiveFrom">Effective from</Label>
                <Input {...priceForm.register('effectiveFrom')} id="price-effectiveFrom" type="date" />
                <p className="text-xs text-muted-foreground mt-1">
                  Charges before this date keep the old price.
                </p>
              </div>
              <div>
                <Label htmlFor="price-note">Note (optional)</Label>
                <Input {...priceForm.register('note')} id="price-note" placeholder="Annual price rise" />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setPricingFor(null)}>Cancel</Button>
                <Button type="submit" disabled={priceMutation.isPending}>Record</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
