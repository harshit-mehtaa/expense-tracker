import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { Segmented } from '@/components/shared/Segmented';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import {
  createRecurringRule, updateRecurringRule, type RecurringFrequency, type RecurringRule,
} from '@/api/recurring';
import { fetchBulkAssetLinkOptions } from '@/api/transactions';
import { formatAssetOptionLabel } from '@/components/transactions/LinkAssetModal';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { formatAccountOption } from '@/lib/accountFormat';
import {
  ASSET_LINKS, ASSET_LINK_KINDS, assetLinkLabel, assetLinkOf, holdingName, type AssetLinkKind,
} from '@/lib/assetLinks';
import { toCategoryTreeOptions, getCategoryTreeOptionLabel } from '@/lib/categoryUtils';
import { toDateInputValue } from '@/lib/dateFormat';
import api from '@/lib/api';

type Money = RecurringRule['type'];
const MONEY: ReadonlyArray<{ value: Money; label: string }> = [
  { value: 'EXPENSE', label: 'Going out' },
  { value: 'INCOME', label: 'Coming in' },
  { value: 'TRANSFER', label: 'Transfer' },
];
const REPEATS: ReadonlyArray<{ value: RecurringFrequency; label: string }> = [
  { value: 'DAILY', label: 'Every day' },
  { value: 'WEEKLY', label: 'Every week' },
  { value: 'MONTHLY', label: 'Every month' },
  { value: 'QUARTERLY', label: 'Every quarter' },
  { value: 'YEARLY', label: 'Every year' },
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ordinal = (d: number) => `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`;

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')));
const ymd = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };

/**
 * The first run on or after `starts` that falls on `on`: a weekday (0 = Sunday) for a
 * weekly rule, a day of the month (clamped to short months) for monthly, quarterly and
 * yearly ones. A daily rule starts when it starts. The server keeps only this date, and
 * every later run steps from it.
 */
export function firstRunOn(starts: string, frequency: RecurringFrequency, on: number): string {
  const d = ymd(starts);
  if (frequency === 'DAILY') return starts;
  if (frequency === 'WEEKLY') {
    d.setDate(d.getDate() + ((on - d.getDay() + 7) % 7));
    return toDateInputValue(d);
  }
  const dayIn = (y: number, m: number) => Math.min(on, new Date(y, m + 1, 0).getDate());
  let y = d.getFullYear();
  let m = d.getMonth();
  if (d.getDate() > dayIn(y, m)) { m += 1; if (m > 11) { m = 0; y += 1; } }
  return toDateInputValue(new Date(y, m, dayIn(y, m)));
}

/**
 * New recurring rule, or one opened to edit. A rule's money, name, amount, category,
 * holding link and account are fixed once made (routes/recurring.ts takes only the schedule
 * and the on/off switch on an update), so editing shows them but changes only Repeats, On
 * and the next run.
 */
export function RecurringRuleDialog({ rule, viewUserId, actions, onClose }: {
  /** The rule being edited; none to make a new one. */
  rule?: RecurringRule | null;
  /** Whose rules are in view: a new rule is theirs and is paid from their accounts. */
  viewUserId?: string;
  /** Run now and Delete, for a rule being edited. */
  actions?: ReactNode;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const editing = !!rule;
  const today = toDateInputValue(new Date());

  const [type, setType] = useState<Money>(rule?.type ?? 'EXPENSE');
  const [name, setName] = useState(rule?.description ?? '');
  const [amount, setAmount] = useState(rule ? String(Number(rule.amount)) : '');
  const [categoryId, setCategoryId] = useState(rule?.categoryId ?? '');
  const [accountId, setAccountId] = useState(rule?.bankAccountId ?? '');
  const [assetKind, setAssetKind] = useState<AssetLinkKind | ''>('');
  const [assetId, setAssetId] = useState('');
  const [frequency, setFrequency] = useState<RecurringFrequency>(rule?.frequency ?? 'MONTHLY');
  const [starts, setStarts] = useState(rule ? rule.nextRunDate.slice(0, 10) : today);
  const [pickedOn, setOn] = useState<number>();
  const [submitted, setSubmitted] = useState(false);

  // "On" follows the start date until it is picked.
  const startsDate = starts ? ymd(starts) : null;
  const on = pickedOn ?? (frequency === 'WEEKLY' ? startsDate?.getDay() : startsDate?.getDate()) ?? 1;
  const hasOn = frequency !== 'DAILY';
  const ruleOwnerId = viewUserId ?? user?.id;

  const { data: categories = [] } = useQuery({
    queryKey: ['categories', 'all'],
    queryFn: () => api.get<{ data: Array<{ id: string; name: string; type: string; icon?: string | null; parentId?: string | null }> }>('/categories').then((r) => r.data.data),
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', viewUserId],
    queryFn: () => api.get<{ data: any[] }>('/accounts', { params: viewUserId ? { userId: viewUserId } : {} }).then((r) => r.data.data),
  });
  const { data: assetOptions, isLoading: loadingAssets } = useQuery({
    queryKey: ['asset-link-options', 'scope', ruleOwnerId ?? 'self'],
    queryFn: () => fetchBulkAssetLinkOptions(ruleOwnerId),
    enabled: !editing && type === 'EXPENSE',
  });

  const existingHoldingLabel = rule && assetLinkOf(rule)
    ? assetLinkLabel({ ...rule, holdingName: holdingName(rule) })
    : null;
  const hasAssetLink = !editing && type === 'EXPENSE' && Boolean(assetKind);
  const holdingsForKind = assetKind ? (assetOptions?.[assetKind] ?? []) : [];
  // A category fits only its own kind of money; transfers and holding-linked rules take none.
  const categoryDisabled = editing || type === 'TRANSFER' || hasAssetLink;
  const fitting = type === 'TRANSFER' ? [] : categories.filter((c) => c.type === type);

  const errors: Record<string, string> = {};
  if (!editing) {
    if (!name.trim()) errors.name = 'Enter a name';
    if (!(num(amount) > 0)) errors.amount = 'Enter the amount';
    if (type !== 'TRANSFER' && !hasAssetLink && !categoryId) errors.category = 'Pick a category';
    if (hasAssetLink && !assetId) errors.holding = 'Pick a holding';
    if (!accountId) errors.account = 'Pick the account';
  }
  if (!starts) errors.starts = editing ? 'Pick the next run' : 'Pick when it starts';
  // A rule that is overdue can keep its date; a new date can't be in the past.
  else if (starts < today && starts !== rule?.nextRunDate.slice(0, 10)) errors.starts = 'Pick today or later';
  const shown = (k: string) => (submitted ? errors[k] : undefined);
  const err = (k: string) => (shown(k) ? { 'aria-invalid': true, 'aria-describedby': `rule-${k}-error` } : {});

  const save = useMutation({
    mutationFn: () => {
      const nextRunDate = hasOn ? firstRunOn(starts, frequency, on) : starts;
      return rule
        ? updateRecurringRule(rule.id, { frequency, nextRunDate })
        : createRecurringRule({
          description: name.trim(),
          amount: num(amount),
          type,
          frequency,
          nextRunDate,
          categoryId: type === 'TRANSFER' || hasAssetLink ? undefined : categoryId,
          bankAccountId: accountId,
          assetLink: assetKind && assetId ? { kind: assetKind, id: assetId } : undefined,
        }, viewUserId);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['recurring-rules'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast({ title: editing ? 'Rule updated' : 'Recurring rule created', variant: 'success' });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length === 0) save.mutate();
  };
  const serverError = save.error ? ((save.error as any)?.response?.data?.message as string | undefined) ?? 'Couldn’t save it. Try again.' : undefined;

  return (
    <Dialog
      title={editing ? 'Edit rule' : 'New recurring rule'}
      subtitle={editing ? 'Only the schedule changes once a rule is made' : 'Salary, rent, SIPs, EMIs, bills'}
      onClose={onClose}
      onSubmit={submit}
      footerStart={actions}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>{editing ? 'Save changes' : 'Save rule'}</Button>
      </>}
    >
      <div className="flex flex-col gap-2">
        <span id="rule-money-label" className="text-[13px] font-semibold text-subtle">Money</span>
        {editing ? (
          <p className="text-sm font-semibold">{MONEY.find((m) => m.value === type)?.label}</p>
        ) : (
          <Segmented
            labelledBy="rule-money-label"
            value={type}
            onChange={(t) => { setType(t); setCategoryId(''); setAssetKind(''); setAssetId(''); }}
            options={MONEY}
            className="self-start"
          />
        )}
      </div>

      <div className="grid gap-3.5 sm:grid-cols-3">
        <Field id="rule-name" label="Name" required={!editing} error={shown('name')}>
          <input id="rule-name" className={FIELD} placeholder="e.g. Flat rent" value={name} disabled={editing} onChange={(e) => setName(e.target.value)} {...err('name')} />
        </Field>
        <Field id="rule-amount" label="Amount" required={!editing} error={shown('amount')}>
          <AmountInput id="rule-amount" value={amount} disabled={editing} onChange={(e) => setAmount(e.target.value)} invalid={!!shown('amount')} />
        </Field>
        <Field id="rule-category" label="Category" required={!editing && type !== 'TRANSFER' && !hasAssetLink} error={shown('category')}>
          <select id="rule-category" className={FIELD} value={categoryId} disabled={categoryDisabled} onChange={(e) => setCategoryId(e.target.value)} {...err('category')}>
            <option value="">
              {type === 'TRANSFER'
                ? 'None for a transfer'
                : hasAssetLink || existingHoldingLabel
                  ? 'None for an investment'
                  : 'Pick one'}
            </option>
            {editing && rule?.category && !fitting.some((c) => c.id === rule.categoryId) && <option value={rule.categoryId!}>{rule.category.name}</option>}
            {toCategoryTreeOptions(fitting).map(({ category: c, depth }) => (
              <option key={c.id} value={c.id}>{getCategoryTreeOptionLabel(c, depth)}</option>
            ))}
          </select>
        </Field>
        {!editing && type === 'EXPENSE' && (
          <Field id="rule-holding-kind" label="Pays into (optional)">
            <select
              id="rule-holding-kind"
              className={FIELD}
              value={assetKind}
              onChange={(e) => {
                const next = e.target.value as AssetLinkKind | '';
                setAssetKind(next);
                setAssetId('');
                if (next) setCategoryId('');
              }}
            >
              <option value="">Regular expense (none)</option>
              {ASSET_LINK_KINDS.map((k) => (
                <option key={k} value={k}>{ASSET_LINKS[k].label}</option>
              ))}
            </select>
          </Field>
        )}
        {!editing && type === 'EXPENSE' && assetKind && (
          <Field id="rule-holding" label={ASSET_LINKS[assetKind].label} required error={shown('holding')}>
            <select
              id="rule-holding"
              className={FIELD}
              value={assetId}
              disabled={loadingAssets || holdingsForKind.length === 0}
              onChange={(e) => setAssetId(e.target.value)}
              {...err('holding')}
            >
              <option value="">
                {loadingAssets
                  ? 'Loading…'
                  : holdingsForKind.length === 0
                    ? `No ${ASSET_LINKS[assetKind].label.toLowerCase()} yet`
                    : `Pick ${ASSET_LINKS[assetKind].label.toLowerCase()}`}
              </option>
              {holdingsForKind.map((opt) => (
                <option key={opt.id} value={opt.id}>{formatAssetOptionLabel(assetKind, opt)}</option>
              ))}
            </select>
          </Field>
        )}
        {editing && existingHoldingLabel && (
          <Field id="rule-holding-readonly" label="Pays into">
            <input id="rule-holding-readonly" className={FIELD} value={existingHoldingLabel} disabled readOnly />
          </Field>
        )}
        <Field id="rule-account" label="Account" required={!editing} error={shown('account')}>
          <select id="rule-account" className={FIELD} value={accountId} disabled={editing} onChange={(e) => setAccountId(e.target.value)} {...err('account')}>
            <option value="">{editing ? 'None' : 'Pick one'}</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>)}
          </select>
        </Field>
        <Field id="rule-repeats" label="Repeats">
          <select id="rule-repeats" className={FIELD} value={frequency} onChange={(e) => { setFrequency(e.target.value as RecurringFrequency); setOn(undefined); }}>
            {REPEATS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </Field>
        {hasOn && (
          <Field id="rule-on" label="On">
            <select id="rule-on" className={FIELD} value={on} onChange={(e) => setOn(Number(e.target.value))}>
              {frequency === 'WEEKLY'
                ? WEEKDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)
                : Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{ordinal(d)}</option>)}
            </select>
          </Field>
        )}
        <Field id="rule-starts" label={editing ? 'Next run' : 'Starts'} required error={shown('starts')}>
          <input id="rule-starts" type="date" min={today} className={FIELD} value={starts} onChange={(e) => setStarts(e.target.value)} {...err('starts')} />
        </Field>
      </div>

      {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
    </Dialog>
  );
}
