import { useState, type FormEvent } from 'react';
import { Database, FileText, Globe, Lock, TrendingUp, type LucideIcon } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { Segmented } from '@/components/shared/Segmented';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import { investmentsApi } from '@/api/investments';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { invalidateNetWorth } from '@/lib/queryInvalidation';
import { formatAccountOption } from '@/lib/accountFormat';
import { toDateInputValue } from '@/lib/dateFormat';
import { cn } from '@/lib/utils';
import api from '@/lib/api';

/** Every kind but gold, which has its own tracker under Assets › Gold. */
export const INVESTMENT_KINDS = [
  { value: 'MUTUAL_FUND', label: 'Mutual fund' },
  { value: 'STOCKS_INDIA', label: 'Stock' },
  { value: 'STOCKS_FOREIGN', label: 'US stock' },
  { value: 'ELSS', label: 'ELSS' },
  { value: 'EPF', label: 'EPF' },
  { value: 'PPF', label: 'PPF' },
  { value: 'NPS', label: 'NPS' },
  { value: 'BONDS', label: 'Bond' },
  { value: 'CRYPTO', label: 'Crypto' },
  { value: 'OTHER', label: 'Other' },
] as const;
export type InvestmentKind = (typeof INVESTMENT_KINDS)[number]['value'];
const KIND_ICON: Partial<Record<InvestmentKind, LucideIcon>> = {
  MUTUAL_FUND: TrendingUp, STOCKS_INDIA: TrendingUp, STOCKS_FOREIGN: Globe,
  ELSS: Lock, EPF: Lock, PPF: Lock, NPS: Lock, BONDS: FileText, CRYPTO: Database,
};
type How = 'SIP' | 'ONE_TIME' | 'BOTH';
const HOW = [
  { value: 'SIP', label: 'Monthly SIP' },
  { value: 'ONE_TIME', label: 'One-time' },
  { value: 'BOTH', label: 'Both' },
] as const;
/** A monthly SIP is a fund thing; the rest are recorded as what you hold. */
const SIP_KINDS: ReadonlySet<InvestmentKind> = new Set(['MUTUAL_FUND', 'ELSS']);
const ordinal = (d: number) => `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`;

/** The holding was created and the SIP after it was not. */
class PartialSave extends Error {
  constructor(readonly cause: unknown) { super('partial save'); }
}

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')));
const positive = (s: string) => { const n = num(s); return Number.isFinite(n) && n > 0; };

/**
 * Add investment: what kind, its name and owner, then a monthly SIP, a one-time holding
 * or both. A SIP alone creates its holding as the kind picked; with a holding too, the
 * holding is created first and the SIP joins it. The price per unit is what was paid
 * over the units.
 */
export function AddInvestmentDialog({ targetUserId, ownerOptions, onClose }: {
  targetUserId?: string;
  ownerOptions: Array<{ id: string; name: string }>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();
  const isAdmin = user?.role === 'ADMIN';
  const self = { id: user?.id ?? '', name: user?.name ?? 'You' };
  const owners = isAdmin && ownerOptions.length ? ownerOptions : [self];
  const today = toDateInputValue(new Date());

  const [kind, setKind] = useState<InvestmentKind>('MUTUAL_FUND');
  const [pickedOwner, setOwnerId] = useState<string>();
  const ownerId = pickedOwner ?? targetUserId ?? self.id;
  const [name, setName] = useState('');
  const [folio, setFolio] = useState('');
  const [pickedHow, setHow] = useState<How>('SIP');
  const how: How = SIP_KINDS.has(kind) ? pickedHow : 'ONE_TIME';
  const [sipAmount, setSipAmount] = useState('');
  const [sipDate, setSipDate] = useState(String(Math.min(new Date().getDate(), 28)));
  const [pickedAccount, setAccount] = useState<string>();
  const [starts, setStarts] = useState(today);
  const [units, setUnits] = useState('');
  const [invested, setInvested] = useState('');
  const [boughtOn, setBoughtOn] = useState('');
  const [priceToday, setPriceToday] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const sip = how !== 'ONE_TIME';
  const holding = how !== 'SIP';
  const fund = SIP_KINDS.has(kind);

  // The SIP is paid from the owner's own accounts.
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', ownerId],
    queryFn: () => api.get<{ data: any[] }>('/accounts', { params: { userId: ownerId } }).then((r) => r.data.data),
    enabled: sip && !!ownerId,
  });
  const accountId = pickedAccount ?? '';

  const errors: Record<string, string> = {};
  if (!name.trim()) errors.name = fund ? 'Enter the fund' : 'Enter the name';
  if (sip) {
    if (!positive(sipAmount)) errors.sipAmount = 'Enter the SIP amount';
    if (!starts) errors.starts = 'Pick when it starts';
  }
  if (holding) {
    if (!positive(units)) errors.units = 'Enter the units you hold';
    if (!positive(invested)) errors.invested = 'Enter what you have put in';
    if (!boughtOn) errors.boughtOn = 'Pick the date';
    else if (boughtOn > today) errors.boughtOn = 'Cannot be in the future';
    if (!positive(priceToday)) errors.priceToday = 'Enter the price of one unit today';
  }
  const shown = (k: string) => (submitted ? errors[k] : undefined);
  const err = (k: string) => (shown(k) ? { 'aria-invalid': true, 'aria-describedby': `${k}-error` } : {});

  const forOwner = isAdmin ? { targetUserId: ownerId } : undefined;
  const save = useMutation({
    mutationFn: async () => {
      const folioNumber = folio.trim() || undefined;
      let investmentId: string | undefined;
      if (holding) {
        const qty = num(units);
        const created = await investmentsApi.create({
          type: kind,
          name: name.trim(),
          currency: 'INR',
          unitsOrQuantity: qty,
          purchasePricePerUnit: Number((num(invested) / qty).toFixed(4)),
          currentPricePerUnit: num(priceToday),
          purchaseDate: boughtOn,
          isTaxSaving: kind === 'ELSS',
          ...(folioNumber ? { folioNumber } : {}),
        }, forOwner);
        investmentId = (created as { id: string }).id;
      }
      if (sip) {
        // The holding is saved by now: a retry would add it twice, so this is told apart.
        await investmentsApi.createSIP({
          fundName: name.trim(),
          monthlyAmount: num(sipAmount),
          sipDate: Number(sipDate),
          startDate: starts,
          status: 'ACTIVE',
          ...(investmentId ? { investmentId } : { investmentType: kind }),
          ...(folioNumber ? { folioNumber } : {}),
          ...(accountId ? { bankAccountId: accountId } : {}),
        }, forOwner).catch((cause) => { throw investmentId ? new PartialSave(cause) : cause; });
      }
    },
    onSuccess: () => done(sip && !holding ? 'SIP added' : 'Investment added'),
    onError: (e) => {
      if (!(e instanceof PartialSave)) return;
      const why = (e.cause as any)?.response?.data?.message ?? 'it could not be saved';
      done(`Investment added, but not its SIP: ${why}. Add it from Manage SIPs.`, 'error');
    },
  });
  function done(title: string, variant: 'success' | 'error' = 'success') {
    qc.invalidateQueries({ queryKey: ['investments'] });
    qc.invalidateQueries({ queryKey: ['investments-all'] });
    qc.invalidateQueries({ queryKey: ['portfolio'] });
    if (sip) qc.invalidateQueries({ queryKey: ['sips'] });
    invalidateNetWorth(qc);
    toast({ title, variant });
    onClose();
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length === 0) save.mutate();
  };
  const serverError = save.error ? ((save.error as any)?.response?.data?.message as string | undefined) ?? 'Could not save investment. Try again.' : undefined;

  return (
    <Dialog
      title="Add investment"
      subtitle="Gold ETFs and SGBs go under Assets › Gold"
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>Add investment</Button>
      </>}
    >
      <div className="flex flex-col gap-2">
        <span id="inv-kind-label" className="text-[13px] font-semibold text-subtle">What kind?</span>
        <div role="group" aria-labelledby="inv-kind-label" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {INVESTMENT_KINDS.map((k) => {
            const Icon = KIND_ICON[k.value];
            return (
            <button
              key={k.value}
              type="button"
              aria-pressed={kind === k.value}
              onClick={() => { setKind(k.value); setSubmitted(false); }}
              className={cn(
                'flex h-11 items-center gap-2 whitespace-nowrap rounded-xl border px-3 text-left text-sm font-semibold',
                kind === k.value ? 'border-primary bg-primary/10 text-primary-text ring-1 ring-primary' : 'border-border-strong text-foreground hover:bg-muted',
              )}
            >{Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden />}{k.label}</button>
            );
          })}
        </div>
      </div>

      <Field id="inv-name" label={fund ? 'Fund' : kind.startsWith('STOCKS') ? 'Stock' : 'Name'} required error={shown('name')}>
        <input
          id="inv-name"
          data-autofocus
          className={FIELD}
          placeholder={fund ? 'e.g. Large and mid cap fund · direct growth' : kind.startsWith('STOCKS') ? 'e.g. Infosys' : 'e.g. Employer EPF'}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={shown('name') ? true : undefined} aria-describedby={shown('name') ? 'inv-name-error' : undefined}
        />
      </Field>

      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field id="inv-owner" label="Owner" required>
          <select id="inv-owner" className={FIELD} value={ownerId} disabled={!isAdmin} onChange={(e) => { setOwnerId(e.target.value); setAccount(undefined); }}>
            {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        {fund && (
          <Field id="inv-folio" label="Folio number" optional>
            <input id="inv-folio" className={FIELD} placeholder="12345678/90" value={folio} onChange={(e) => setFolio(e.target.value)} />
          </Field>
        )}
      </div>

      {fund && (
        <div className="flex flex-col gap-1.5">
          <span id="inv-how-label" className="text-[13px] font-semibold text-subtle">How are you investing?</span>
          <Segmented labelledBy="inv-how-label" value={how} onChange={(v) => { setHow(v); setSubmitted(false); }} options={HOW} />
        </div>
      )}

      {sip && (
        <div className="grid gap-3.5 sm:grid-cols-3">
          <Field id="sipAmount" label="SIP amount" required error={shown('sipAmount')}>
            <AmountInput id="sipAmount" value={sipAmount} onChange={(e) => setSipAmount(e.target.value)} invalid={!!shown('sipAmount')} />
          </Field>
          <Field id="sipDate" label="SIP date" required>
            <select id="sipDate" className={FIELD} value={sipDate} onChange={(e) => setSipDate(e.target.value)}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{ordinal(d)} of each month</option>)}
            </select>
          </Field>
          <Field id="sipAccount" label="Paid from">
            <select id="sipAccount" className={FIELD} value={accountId} onChange={(e) => setAccount(e.target.value)}>
              <option value="">Not set</option>
              {accounts.map((a: any) => <option key={a.id} value={a.id}>{formatAccountOption(a)}</option>)}
            </select>
          </Field>
          <Field id="starts" label="Starts" required error={shown('starts')}>
            <input id="starts" type="date" className={FIELD} value={starts} onChange={(e) => setStarts(e.target.value)} {...err('starts')} />
          </Field>
        </div>
      )}

      {holding && (
        <div className="flex flex-col gap-3.5 border-t border-border pt-[18px]">
          <p className="text-[15px] font-bold">{fund ? 'Existing holdings' : 'Holding details'}</p>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field id="units" label={kind.startsWith('STOCKS') ? 'Shares held' : 'Units held'} required error={shown('units')}>
              <input id="units" inputMode="decimal" className={FIELD} placeholder="0.000" value={units} onChange={(e) => setUnits(e.target.value)} {...err('units')} />
            </Field>
            <Field id="invested" label="Amount invested so far" required error={shown('invested')}>
              <AmountInput id="invested" value={invested} onChange={(e) => setInvested(e.target.value)} invalid={!!shown('invested')} />
            </Field>
            <Field id="boughtOn" label="Bought on" required hint="The first purchase, if more than one" error={shown('boughtOn')}>
              <input id="boughtOn" type="date" max={today} className={FIELD} value={boughtOn} onChange={(e) => setBoughtOn(e.target.value)} {...err('boughtOn')} />
            </Field>
            <Field id="priceToday" label={kind.startsWith('STOCKS') ? 'Share price today' : 'Price of a unit today'} required hint={fund ? 'NAV for a fund' : undefined} error={shown('priceToday')}>
              <AmountInput id="priceToday" value={priceToday} onChange={(e) => setPriceToday(e.target.value)} invalid={!!shown('priceToday')} />
            </Field>
          </div>
        </div>
      )}

      {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
    </Dialog>
  );
}
