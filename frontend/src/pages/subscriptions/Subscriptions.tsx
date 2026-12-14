import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, CalendarClock, CheckCircle2, Trash2, ExternalLink, TrendingUp } from 'lucide-react';
import { Button, SmallButton } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatINRWhole } from '@/lib/indianFormat';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { StatTile } from '@/components/shared/StatTile';
import { SectionHead, KV } from '@/components/shared/SectionHead';
import { Card } from '@/components/ui/card';
import { Amount } from '@/components/home/homeParts';
import { firstName } from '@/lib/memberAvatar';
import { Dialog } from '@/components/shared/Dialog';
import { AddSubscriptionDialog } from '@/components/subscriptions/AddSubscriptionDialog';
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
  amount: z.coerce.number<number>().positive('Amount must be greater than 0'),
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
  amount: z.coerce.number<number>().positive('Amount must be greater than 0'),
  effectiveFrom: z.string().min(1, 'Date is required'),
  note: z.string().optional(),
});
type PriceForm = z.infer<typeof priceSchema>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PER_YEAR: Record<Frequency, number> = { DAILY: 365, WEEKLY: 52, MONTHLY: 12, QUARTERLY: 4, YEARLY: 1 };
const UNIT: Record<Frequency, string> = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', QUARTERLY: 'quarter', YEARLY: 'year' };

/** dd/mm/yyyy from an ISO date; the date part is the date (no zone shift). */
function shortDate(iso?: string | null): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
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
  const { isAdmin, members } = useMemberSelector();
  const showOwner = isAdmin && !viewUserId;
  const [editing, setEditing] = useState<Subscription | null>(null);
  const [pricingFor, setPricingFor] = useState<Subscription | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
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
  }, [creating]);

  function openPriceChange(s: Subscription) {
    setPricingFor(s);
    priceForm.reset({ amount: s.currentPrice ?? 0, effectiveFrom: toDateInputValue(new Date()) });
  }

  // ── Summary ────────────────────────────────────────────────────────────────
  const paying = subscriptions.filter((s) => s.status === 'ACTIVE');
  const trials = subscriptions.filter((s) => s.status === 'TRIALING');
  const perYear = paying.reduce((sum, s) => sum + yearlyCost(s), 0);
  const perMonth = Math.round(perYear / 12);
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

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile label="Per month" value={<Amount v={perMonth} />} note={`${paying.length} active`} />
        <StatTile label="Per year" value={<Amount v={perYear} />} note="If nothing changes" />
        <StatTile
          label="Active subscriptions"
          className="col-span-2 lg:col-span-1"
          value={paying.length}
          note={trials.length === 0 ? 'No trials running' : `+ ${trials.length} on a free trial`}
        />
      </div>

      {/* The mock's amber "idle" banners need a last-used date the app does not record.
          The same banner carries what the app does know and can act on: a free trial
          about to turn into a charge. */}
      {trials.filter((t) => t.trialEndDate).sort((a, b) => a.trialEndDate!.localeCompare(b.trialEndDate!)).map((t) => {
        const freq = t.recurringRule?.frequency;
        return (
          <div key={t.id} role="note" className="flex flex-col gap-3 rounded-[20px] border border-caution/50 bg-caution/10 p-4 sm:flex-row sm:items-center">
            <AlertTriangle className="h-5 w-5 shrink-0 text-caution-ink" aria-hidden="true" />
            <p className="flex-1 text-[14px]">
              <span className="font-semibold">{t.name}</span>’s free trial ends {shortDate(t.trialEndDate)}.
              {t.currentPrice !== null && freq && (
                <> After that it costs <Amount v={t.currentPrice} className="font-semibold" /> a {UNIT[freq]}.</>
              )}
            </p>
            <SmallButton type="button" onClick={() => startEdit(t)}>Review {t.name}</SmallButton>
          </div>
        );
      })}
      {cancelledThisYear.length > 0 && (
        <div role="note" className="flex items-center gap-3 rounded-[20px] border border-success/40 bg-success/10 p-4">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-success-ink" aria-hidden="true" />
          <p className="flex-1 text-[14px]">
            Cancelled this year: <span className="font-semibold">{cancelledThisYear.map((c) => c.name).join(', ')}</span>, saving{' '}
            <Amount v={saved} className="font-semibold" /> a year.
          </p>
        </div>
      )}

      <section aria-labelledby="subscriptions-title">
        <SectionHead
          id="subscriptions-title"
          title="Subscriptions"
          sub={subscriptions.length === 0
            ? 'Each charge is added to Transactions on its date'
            : <span data-testid="subscriptions-total">{paying.length} active{trials.length > 0 && ` + ${trials.length} trial${trials.length === 1 ? '' : 's'}`}, <Amount v={monthlyWithTrials} /> a month. Each charge is added to Transactions on its date.</span>}
        />

        {subscriptions.length === 0 ? (
          <Card className="p-10 text-center text-muted-foreground">
            <CalendarClock className="mx-auto mb-2 h-8 w-8 opacity-50" aria-hidden="true" />
            <p>No subscriptions yet.</p>
            <p className="text-sm">Add Netflix, Spotify, iCloud — anything that bills you on a schedule.</p>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {subscriptions.map((s) => {
              const rule = s.recurringRule;
              const cancelled = s.status === 'CANCELLED';
              const freq = rule?.frequency;
              const sub = [s.vendor, s.notes].filter(Boolean).join(' · ') || rule?.category?.name || '';
              const account = rule?.bankAccount;
              const move = priceMove(s);
              const owner = showOwner ? members.find((m) => m.id === s.userId) : undefined;
              const titleId = `sub-${s.id}-name`;
              return (
                <Card
                  key={s.id}
                  role="article"
                  aria-labelledby={titleId}
                  className={cn('p-5', editing?.id === s.id && 'ring-2 ring-primary/40', cancelled && 'opacity-75')}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet/10 text-[15px] font-semibold text-violet-ink">
                        {[...s.name][0]?.toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <button
                          id={titleId}
                          type="button"
                          onClick={() => startEdit(s)}
                          className="max-w-full truncate text-left font-medium hover:underline"
                          title="Edit, change the price, cancel or delete"
                        >
                          {s.name}
                        </button>
                        {(owner || sub) && (
                          <p className="truncate text-[12.5px] text-muted-foreground">
                            {[owner ? firstName(owner.name) : null, sub || null].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>
                    <p className="shrink-0 text-right" data-price="">
                      {s.currentPrice !== null
                        ? <Amount v={s.currentPrice} className="font-display text-[18px] font-semibold" />
                        : <span className="font-display text-[18px] font-semibold">—</span>}
                      {freq && <span className="block text-[12px] text-muted-foreground">a {UNIT[freq]}</span>}
                    </p>
                  </div>
                  <dl className="mt-4 border-t border-border pt-2">
                    <KV k={cancelled ? 'Renews' : s.status === 'TRIALING' ? 'Trial ends' : 'Renews'}>
                      <span className="tabular-nums">{cancelled ? '—' : shortDate(s.status === 'TRIALING' ? s.trialEndDate : s.nextRenewalDate)}</span>
                    </KV>
                    {!cancelled && freq && freq !== 'MONTHLY' && (
                      <KV k="Works out to"><Amount v={yearlyCost(s) / 12} /> a month</KV>
                    )}
                    <KV k="Charged to">
                      {cancelled || !account
                        ? <span className="text-muted-foreground">{cancelled ? '—' : 'Not set'}</span>
                        : <>
                            {account.bankName}
                            {account.accountNumberLast4 && ` ··${account.accountNumberLast4}`}
                            {rule?.paymentMode && <span className="font-normal text-muted-foreground"> · {paymentModeLabel(rule.paymentMode)}</span>}
                          </>}
                    </KV>
                    <KV k="Status">
                      <StatusPill s={s} />
                      {move && !cancelled && (
                        <span className={cn('mt-1 block text-xs font-normal', move.up ? 'text-warning-ink' : 'text-muted-foreground')}>{move.text}</span>
                      )}
                    </KV>
                  </dl>
                  {/* The honest use of transaction data: it cannot say whether you used
                      the service, but it can say the vendor charged more than you have on
                      record. */}
                  {s.usage.priceMismatch && (
                    <button
                      type="button"
                      onClick={() => openPriceChange(s)}
                      className="mt-2 block text-left text-xs text-caution-ink underline"
                      title={`Charged on ${formatDate(s.usage.priceMismatch.date)}`}
                    >
                      Charged <INRDisplay amount={s.usage.priceMismatch.charged} className="inline" />, not{' '}
                      <INRDisplay amount={s.usage.priceMismatch.expected} className="inline" /> · record the new price
                    </button>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {creating && (
        <AddSubscriptionDialog viewUserId={viewUserId} monthlyNow={monthlyWithTrials} onClose={() => onCreatingChange(false)} />
      )}

      {editing && (
        <Dialog
          title="Edit subscription"
          subtitle={editing.name}
          onClose={closeForm}
          onSubmit={handleSubmit((data) => updateMutation.mutate({ id: editing.id, data }))}
          footer={<>
            <Button type="button" variant="outline" onClick={closeForm}>Cancel</Button>
            <Button type="submit" disabled={updateMutation.isPending}>Save</Button>
          </>}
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
                disabled
                readOnly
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

          <p className="text-xs text-muted-foreground">
            Amount is fixed here on purpose. Use “Price change” to record a new
            price from a date, so past charges keep the price you actually paid.
          </p>
        </Dialog>
      )}

      {pricingFor && (
        <Dialog
          title={`Price change — ${pricingFor.name}`}
          size="md"
          onClose={() => setPricingFor(null)}
          onSubmit={priceForm.handleSubmit((data) => priceMutation.mutate({ id: pricingFor.id, data }))}
          footer={<>
            <Button type="button" variant="outline" onClick={() => setPricingFor(null)}>Cancel</Button>
            <Button type="submit" disabled={priceMutation.isPending}>Record</Button>
          </>}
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
        </Dialog>
      )}
    </div>
  );
}
