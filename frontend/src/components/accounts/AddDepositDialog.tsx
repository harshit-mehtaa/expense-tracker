import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { BigFigure, Note, PreviewBlock } from '@/components/shared/Preview';
import { Segmented } from '@/components/shared/Segmented';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import { investmentsApi } from '@/api/investments';
import { saveNomination } from '@/api/nominees';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { invalidateNetWorth } from '@/lib/queryInvalidation';
import { addMonths, toDateInputValue } from '@/lib/dateFormat';
import { quoteDeposit, type DepositKind, type InterestPayout } from '@/lib/depositMaths';
import { formatINRWhole } from '@/lib/indianFormat';
import { dateOf, dayMonthYear, tenureLabel } from '@/pages/accounts/display';
import api from '@/lib/api';

const KINDS = [
  { value: 'FD', label: 'Fixed deposit' },
  { value: 'RD', label: 'Recurring deposit' },
] as const;
/** The terms banks offer, in months. */
export const TENURES = [3, 6, 9, 12, 18, 24, 36, 48, 60, 84, 120] as const;
const PAYOUTS: ReadonlyArray<{ value: InterestPayout; label: string }> = [
  { value: 'CUMULATIVE', label: 'At maturity · compounded quarterly' },
  { value: 'QUARTERLY', label: 'Every quarter' },
  { value: 'MONTHLY', label: 'Every month' },
];

/** The deposit was created and its nominee after it was not. */
class PartialSave extends Error {
  constructor(readonly cause: unknown) { super('partial save'); }
}

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')));
const positive = (s: string) => { const n = num(s); return Number.isFinite(n) && n > 0; };
const rupees = (n: number) => `₹${formatINRWhole(n)}`;

/**
 * Add deposit: a fixed or recurring deposit, with what it will come to worked out as you
 * type. The maturity date is the start plus the tenure; the server stores the maturity
 * amount the preview shows. A nominee, if picked, is recorded on the deposit once it is
 * saved.
 */
export function AddDepositDialog({ targetUserId, ownerOptions, onClose }: {
  /** Whose deposit this is to start with: the member in view. */
  targetUserId?: string;
  /** The family: an admin picks the holder from them; anyone picks a nominee. */
  ownerOptions: Array<{ id: string; name: string }>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'ADMIN';
  const self = { id: user?.id ?? '', name: user?.name ?? 'You' };
  const holders = isAdmin && ownerOptions.length ? ownerOptions : [self];

  const [kind, setKind] = useState<DepositKind>('FD');
  const [pickedHolder, setHolder] = useState<string>();
  const holderId = pickedHolder ?? targetUserId ?? self.id;
  const [bank, setBank] = useState('');
  const [amount, setAmount] = useState('');
  const [rate, setRate] = useState('');
  const [tenure, setTenure] = useState('12');
  const [start, setStart] = useState(toDateInputValue(new Date()));
  const [payout, setPayout] = useState<InterestPayout>('CUMULATIVE');
  const [taxSaver, setTaxSaver] = useState(false);
  const [nominee, setNominee] = useState('');
  const [submitted, setSubmitted] = useState(false);

  // The holder's own banks, offered as they type.
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', holderId],
    queryFn: () => api.get<{ data: Array<{ bankName: string }> }>('/accounts', { params: { userId: holderId } }).then((r) => r.data.data),
    enabled: !!holderId,
  });
  const banks = [...new Set(accounts.map((a) => a.bankName).filter(Boolean))];
  // Anyone in the family but the holder can be the nominee.
  const nominees = ownerOptions.filter((m) => m.id !== holderId);

  const months = Number(tenure);
  const errors: Record<string, string> = {};
  if (!bank.trim()) errors.bank = 'Enter the bank';
  if (!positive(amount)) errors.amount = kind === 'FD' ? 'Enter the amount' : 'Enter the monthly amount';
  if (!positive(rate)) errors.rate = 'Enter the rate';
  else if (num(rate) > 99) errors.rate = 'Enter a rate below 100%';
  if (!start) errors.start = 'Pick the start date';
  const shown = (k: string) => (submitted ? errors[k] : undefined);
  const err = (k: string) => (shown(k) ? { 'aria-invalid': true, 'aria-describedby': `dep-${k}-error` } : {});

  const maturesOn = start ? addMonths(dateOf(start), months) : null;
  const quote = positive(amount) && positive(rate) && !errors.rate
    ? quoteDeposit(kind, num(amount), num(rate), months, kind === 'FD' ? payout : 'CUMULATIVE')
    : null;

  const save = useMutation({
    mutationFn: async () => {
      const forHolder = isAdmin ? { targetUserId: holderId } : undefined;
      const common = {
        bankName: bank.trim(),
        interestRate: num(rate),
        tenureMonths: months,
        startDate: start,
        maturityDate: toDateInputValue(maturesOn),
        status: 'ACTIVE',
      };
      const created = (kind === 'FD'
        ? await investmentsApi.createFD({ ...common, principalAmount: num(amount), interestPayoutType: payout, isTaxSaver: taxSaver }, forHolder)
        : await investmentsApi.createRD({ ...common, monthlyInstallment: num(amount) }, forHolder)) as { id: string };
      const name = nominees.find((m) => m.id === nominee)?.name;
      if (name) {
        // The deposit is saved by now: a retry would add it twice, so this is told apart.
        await saveNomination(kind === 'FD' ? 'FIXED_DEPOSIT' : 'RECURRING_DEPOSIT', created.id, {
          status: 'SET', nominees: [{ name, relation: null, sharePercent: '100' }], needsUpdateReason: null, nominatedOn: null,
        }).catch((cause) => { throw new PartialSave(cause); });
      }
    },
    onSuccess: () => done('Deposit added'),
    onError: (e) => {
      if (!(e instanceof PartialSave)) return;
      const why = (e.cause as any)?.response?.data?.message ?? 'it could not be saved';
      done(`Deposit added, but not its nominee: ${why}. Set it from Nominees.`, 'error');
    },
  });
  function done(title: string, variant: 'success' | 'error' = 'success') {
    qc.invalidateQueries({ queryKey: [kind === 'FD' ? 'fds' : 'rds'] });
    if (kind === 'FD') qc.invalidateQueries({ queryKey: ['tax-80c'] });
    qc.invalidateQueries({ queryKey: ['nominees'] });
    invalidateNetWorth(qc);
    toast({ title, variant });
    onClose();
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length === 0) save.mutate();
  };
  const serverError = save.error && !(save.error instanceof PartialSave)
    ? ((save.error as any)?.response?.data?.message as string | undefined) ?? 'Could not save deposit. Try again.'
    : undefined;

  return (
    <Dialog
      title="Add deposit"
      subtitle="Maturity reminders are set automatically"
      size="wide"
      preview={(
        <div role="status" aria-label="At maturity" className="space-y-3">
          <BigFigure label="Maturity value">{quote ? rupees(quote.maturity) : '—'}</BigFigure>
          <PreviewBlock title="At maturity">
            <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
              <span className="text-muted-foreground">Matures on</span>
              <span className="font-semibold tabular-nums">{maturesOn ? dayMonthYear(maturesOn) : '—'}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
              <span className="text-muted-foreground">Interest</span>
              <span className="font-semibold tabular-nums text-success-ink">{quote ? rupees(quote.interest) : '—'}</span>
            </div>
          </PreviewBlock>
          <Note>Interest is taxed at your slab rate. A reminder is set before maturity.</Note>
        </div>
      )}
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>Add deposit</Button>
      </>}
    >
      <div className="flex flex-col gap-2">
        <span id="dep-kind-label" className="text-[13px] font-semibold text-subtle">Kind</span>
        <Segmented labelledBy="dep-kind-label" value={kind} onChange={(k) => { setKind(k); setSubmitted(false); }} options={KINDS} className="self-start" />
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field id="dep-bank" label="Bank" required error={shown('bank')}>
          <input id="dep-bank" list="dep-bank-options" className={FIELD} placeholder="e.g. SBI" value={bank} onChange={(e) => setBank(e.target.value)} {...err('bank')} />
          <datalist id="dep-bank-options">{banks.map((b) => <option key={b} value={b} />)}</datalist>
        </Field>
        {isAdmin && (
          <Field id="dep-holder" label="Holder" required>
            <select id="dep-holder" className={FIELD} value={holderId} onChange={(e) => { setHolder(e.target.value); if (e.target.value === nominee) setNominee(''); }}>
              {holders.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </Field>
        )}
        <Field id="dep-amount" label={kind === 'FD' ? 'Amount' : 'Every month'} required error={shown('amount')}>
          <AmountInput id="dep-amount" value={amount} onChange={(e) => setAmount(e.target.value)} invalid={!!shown('amount')} aria-describedby={shown('amount') ? 'dep-amount-error' : undefined} />
        </Field>
        <Field id="dep-rate" label="Interest rate" required error={shown('rate')}>
          <input id="dep-rate" inputMode="decimal" className={FIELD} placeholder="7.10" value={rate} onChange={(e) => setRate(e.target.value)} {...err('rate')} />
        </Field>
        <Field id="dep-tenure" label="Tenure" required>
          <select id="dep-tenure" className={FIELD} value={tenure} onChange={(e) => setTenure(e.target.value)}>
            {TENURES.map((m) => <option key={m} value={m}>{tenureLabel(m)}</option>)}
          </select>
        </Field>
        <Field id="dep-start" label="Start date" required error={shown('start')}>
          <input id="dep-start" type="date" className={FIELD} value={start} onChange={(e) => setStart(e.target.value)} {...err('start')} />
        </Field>
        {kind === 'FD' && (
          <Field id="dep-payout" label="Interest paid" className="sm:col-span-2">
            <select id="dep-payout" className={FIELD} value={payout} onChange={(e) => setPayout(e.target.value as InterestPayout)}>
              {PAYOUTS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </Field>
        )}
      </div>

      <div className="flex flex-col gap-3.5 border-t border-border pt-[18px]">
        <p className="text-[15px] font-bold">Optional</p>
        {kind === 'FD' && (
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" checked={taxSaver} onChange={(e) => setTaxSaver(e.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
            <span>Tax-saver FD (80C)<span className="block text-xs text-muted-foreground">Locked in for five years</span></span>
          </label>
        )}
        <Field id="dep-nominee" label="Nominee" optional>
          <select id="dep-nominee" className={FIELD} value={nominee} onChange={(e) => setNominee(e.target.value)}>
            <option value="">None</option>
            {nominees.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </Field>
      </div>

      {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
    </Dialog>
  );
}
