import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import { subscriptionsApi, type Frequency } from '@/api/subscriptions';
import { useToast } from '@/contexts/ToastContext';
import { PAYMENT_MODES, paymentModeLabel } from '@/lib/paymentModes';
import { formatAccountOption } from '@/lib/accountFormat';
import { toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { formatINRWhole } from '@/lib/indianFormat';
import { toDateInputValue } from '@/lib/dateFormat';
import api from '@/lib/api';

const BILLED: ReadonlyArray<{ value: Frequency; label: string }> = [
  { value: 'MONTHLY', label: 'Every month' },
  { value: 'QUARTERLY', label: 'Every quarter' },
  { value: 'YEARLY', label: 'Every year' },
  { value: 'WEEKLY', label: 'Every week' },
  { value: 'DAILY', label: 'Every day' },
];
const PER_YEAR: Record<Frequency, number> = { DAILY: 365, WEEKLY: 52, MONTHLY: 12, QUARTERLY: 4, YEARLY: 1 };

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')));
const rupees = (n: number) => `₹${formatINRWhole(n)}`;

type Category = { id: string; name: string; type: string; icon?: string | null; parentId?: string | null };

/**
 * A new subscription. Its first charge is "Next charge": the server makes the rule that
 * bills it from that date. A free trial is the same date read as the day it turns paid,
 * so it is sent as the trial's end too. When you began paying is the opening price's
 * date, and that has to be today or earlier for the price to count as current.
 */
export function AddSubscriptionDialog({ viewUserId, monthlyNow, onClose }: {
  /** Whose subscription it is: theirs, paid from their accounts. */
  viewUserId?: string;
  /** What every subscription already costs a month, trials included. */
  monthlyNow: number;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const today = toDateInputValue(new Date());

  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [frequency, setFrequency] = useState<Frequency>('MONTHLY');
  const [nextCharge, setNextCharge] = useState(today);
  const [accountId, setAccountId] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [pickedCategory, setCategory] = useState<string>();
  const [trial, setTrial] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', viewUserId],
    queryFn: () => api.get<{ data: any[] }>('/accounts', { params: viewUserId ? { userId: viewUserId } : {} }).then((r) => r.data.data),
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories', 'all'],
    queryFn: () => api.get<{ data: Category[] }>('/categories').then((r) => r.data.data),
  });
  // A subscription only ever makes expenses. One called "Subscriptions" is the
  // obvious home for it until another is picked.
  const expense = categories.filter((c) => c.type === 'EXPENSE');
  const categoryId = pickedCategory ?? expense.find((c) => /^subscriptions?$/i.test(c.name.trim()))?.id ?? '';

  const amount = num(price);
  const perYear = amount > 0 ? amount * PER_YEAR[frequency] : 0;
  const perMonth = perYear / 12;

  const errors: Record<string, string> = {};
  if (!name.trim()) errors.service = 'Enter the service';
  if (!(amount > 0)) errors.price = 'Enter the price';
  if (!nextCharge) errors.next = 'Pick the next charge';
  else if (nextCharge < today) errors.next = 'Pick today or later';
  // The trial would already be over: it turns paid today.
  else if (trial && nextCharge === today) errors.next = 'A trial ends after today';
  const shown = (k: string) => (submitted ? errors[k] : undefined);
  const err = (k: string) => (shown(k) ? { 'aria-invalid': true, 'aria-describedby': `sub-${k}-error` } : {});

  const save = useMutation({
    mutationFn: () => subscriptionsApi.create({
      name: name.trim(),
      amount,
      frequency,
      startDate: today,
      nextRunDate: nextCharge,
      trialEndDate: trial ? nextCharge : null,
      bankAccountId: accountId || null,
      categoryId: categoryId || null,
      paymentMode: paymentMode || null,
    }, viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: () => {
      // A subscription owns a recurring rule, and its renewals show in Reminders.
      qc.invalidateQueries({ queryKey: ['subscriptions'] });
      qc.invalidateQueries({ queryKey: ['recurring-rules'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast({ title: 'Subscription added', variant: 'success' });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length === 0) save.mutate();
  };
  const serverError = save.error ? ((save.error as any)?.response?.data?.message as string | undefined) ?? 'Could not save subscription. Try again.' : undefined;

  return (
    <Dialog
      title="Add subscription"
      subtitle="Each charge is added to Transactions on its date"
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>Add subscription</Button>
      </>}
    >
      <Field id="sub-service" label="Service" required error={shown('service')}>
        <input id="sub-service" className={FIELD} placeholder="e.g. Apple iCloud+" value={name} onChange={(e) => setName(e.target.value)} {...err('service')} />
      </Field>

      <div className="grid gap-3.5 sm:grid-cols-3">
        <Field id="sub-price" label="Price" required error={shown('price')}>
          <AmountInput id="sub-price" value={price} onChange={(e) => setPrice(e.target.value)} invalid={!!shown('price')} />
        </Field>
        <Field id="sub-billed" label="Billed">
          <select id="sub-billed" className={FIELD} value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
            {BILLED.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
          </select>
        </Field>
        <Field id="sub-next" label="Next charge" required error={shown('next')}>
          <input id="sub-next" type="date" min={today} className={FIELD} value={nextCharge} onChange={(e) => setNextCharge(e.target.value)} {...err('next')} />
        </Field>
        <Field id="sub-account" label="Paid from">
          <select id="sub-account" className={FIELD} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Not set</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>)}
          </select>
        </Field>
        <Field id="sub-category" label="Category">
          <select id="sub-category" className={FIELD} value={categoryId} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Not set</option>
            {toCategoryTreeOptions(expense).map(({ category: c, depth }) => (
              <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
            ))}
          </select>
        </Field>
        <Field id="sub-mode" label="Payment type">
          <select id="sub-mode" className={FIELD} value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)}>
            <option value="">Not set</option>
            {PAYMENT_MODES.map((m) => <option key={m} value={m}>{paymentModeLabel(m)}</option>)}
          </select>
        </Field>
      </div>

      <label className="flex items-start gap-2.5 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={trial} onChange={(e) => setTrial(e.target.checked)} aria-describedby="sub-trial-hint" />
        <span>
          Free trial
          <span id="sub-trial-hint" className="block text-xs text-muted-foreground">Nothing is charged until the next charge. Reminders shows it the week before it turns paid</span>
        </span>
      </label>

      <div role="status" aria-label="What it costs" className="flex flex-wrap gap-x-8 gap-y-3 rounded-xl bg-violet/[0.12] px-4 py-3.5">
        <div>
          <p className="text-xs text-subtle">Per month</p>
          <p className="font-display text-xl font-semibold text-violet-ink tabular-nums">{rupees(perMonth)}</p>
        </div>
        <div>
          <p className="text-xs text-subtle">Per year</p>
          <p className="font-display text-xl font-semibold text-violet-ink tabular-nums">{rupees(perYear)}</p>
        </div>
        <div>
          <p className="text-xs text-subtle">All subscriptions after this</p>
          <p className="font-display text-xl font-semibold text-violet-ink tabular-nums">{rupees(monthlyNow + perMonth)} / month</p>
        </div>
      </div>

      {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
    </Dialog>
  );
}
