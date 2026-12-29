import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Car, Heart, Home, PiggyBank, Shield, TrendingUp, AlertTriangle, Upload, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { AmountInput, FIELD, Field } from '@/components/shared/Field';
import { assetsApi } from '@/api/assets';
import { insuranceApi } from '@/api/insurance';
import { saveNomination } from '@/api/nominees';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { formatINRWhole } from '@/lib/indianFormat';
import { toDateInputValue } from '@/lib/dateFormat';
import { PREMIUM_STEP_MONTHS, termStartFor } from '@/lib/premiumSchedule';
import { MAX_DOCUMENT_BYTES, fileTooLargeMessage } from '@/lib/uploadLimits';
import { cn } from '@/lib/utils';
import api from '@/lib/api';

/** The covers people mostly hold, as tiles; the rarer ones sit under Other. */
const COVERS: ReadonlyArray<{ value: string; label: string; icon?: LucideIcon }> = [
  { value: 'TERM_LIFE', label: 'Term life', icon: Heart },
  { value: 'HEALTH', label: 'Health', icon: Shield },
  { value: 'VEHICLE', label: 'Vehicle', icon: Car },
  { value: 'HOME', label: 'Home', icon: Home },
  { value: 'ULIP', label: 'ULIP', icon: TrendingUp },
  { value: 'ENDOWMENT', label: 'Endowment', icon: PiggyBank },
  { value: 'PERSONAL_ACCIDENT', label: 'Personal accident', icon: AlertTriangle },
  { value: 'OTHER', label: 'Other' },
];
export const OTHER_COVERS = [
  { value: 'WHOLE_LIFE', label: 'Whole life' },
  { value: 'SUPER_TOP_UP', label: 'Super top-up' },
  { value: 'CRITICAL_ILLNESS', label: 'Critical illness' },
  { value: 'TRAVEL', label: 'Travel' },
] as const;
const LABEL: Record<string, string> = Object.fromEntries([...COVERS, ...OTHER_COVERS].map((c) => [c.value, c.label]));

/** Life cover's premium counts toward 80C; health cover's toward 80D (taxService). */
const LIFE = new Set(['TERM_LIFE', 'ENDOWMENT', 'ULIP', 'WHOLE_LIFE']);
const HEALTH = new Set(['HEALTH', 'SUPER_TOP_UP', 'CRITICAL_ILLNESS']);
/** taxService caps each 80D bucket (self and family, parents) at this, and 80C at ₹1.5 lakh. */
const CAP_80D = 25_000;
const CAP_80C = 150_000;

const FREQUENCIES = [
  { value: 'ANNUALLY', label: 'Every year' },
  { value: 'HALF_YEARLY', label: 'Every six months' },
  { value: 'QUARTERLY', label: 'Every quarter' },
  { value: 'MONTHLY', label: 'Every month' },
  { value: 'SINGLE', label: 'Once' },
] as const;

const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')));
const positive = (s: string) => { const n = num(s); return Number.isFinite(n) && n > 0; };
const rupees = (n: number) => `₹${formatINRWhole(n)}`;

/**
 * Add policy: the cover, insurer, number and holder, the sum insured and the premium.
 * The mock asks only for the next due date: the premium's day comes from it, and the
 * stored start is the last due date on or before today, so the premium schedule lands on
 * it. Life cover counts toward 80C and health cover toward 80D, as the tax pages read it.
 * A nominee, the policy document and the vehicles a vehicle cover is for, if given, are
 * recorded once the policy is saved.
 */
export function AddPolicyDialog({ targetUserId, ownerOptions, onClose }: {
  /** Whose policy this is to start with: the member in view. */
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
  const today = toDateInputValue(new Date());

  const [cover, setCover] = useState('HEALTH');
  const [other, setOther] = useState<string>(OTHER_COVERS[0].value);
  const policyType = cover === 'OTHER' ? other : cover;
  const [insurer, setInsurer] = useState('');
  const [number, setNumber] = useState('');
  const [pickedHolder, setHolder] = useState<string>();
  const holderId = pickedHolder ?? targetUserId ?? self.id;
  const [sum, setSum] = useState('');
  const [parents, setParents] = useState(false);
  const [premium, setPremium] = useState('');
  const [frequency, setFrequency] = useState('ANNUALLY');
  const [nextDue, setNextDue] = useState('');
  const [nominee, setNominee] = useState('');
  const [doc, setDoc] = useState<File | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const nominees = ownerOptions.filter((m) => m.id !== holderId);
  const [vehicleIds, setVehicleIds] = useState<string[]>([]);

  // Vehicle cover names the holder's vehicles it covers; a sold one is no candidate.
  const vehicle = policyType === 'VEHICLE';
  const { data: assets = [], isError: assetsFailed } = useQuery({
    queryKey: ['assets', holderId],
    queryFn: () => assetsApi.getAll(holderId),
    enabled: vehicle && !!holderId,
  });
  const vehicles = assets.filter((a) => a.assetType === 'VEHICLE' && !a.soldAt);
  const toggleVehicle = (id: string) => setVehicleIds((ids) => (ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id]));

  const life = LIFE.has(policyType);
  const health = HEALTH.has(policyType);
  const errors: Record<string, string> = {};
  if (!insurer.trim()) errors.insurer = 'Enter the insurer';
  if (!number.trim()) errors.number = 'Enter the policy number';
  if (!positive(sum)) errors.sum = life ? 'Enter the sum assured' : 'Enter the sum insured';
  if (!positive(premium)) errors.premium = 'Enter the premium';
  if (!nextDue) errors.nextDue = 'Pick when it is next due';
  else if (nextDue < today) errors.nextDue = 'Pick today or later';
  const docError = doc ? fileTooLargeMessage(doc, MAX_DOCUMENT_BYTES) : null;
  if (docError) errors.doc = docError;
  const shown = (k: string) => (submitted ? errors[k] : undefined);
  const err = (k: string) => (shown(k) ? { 'aria-invalid': true, 'aria-describedby': `pol-${k}-error` } : {});

  // A year's premium, for what can be claimed against the cap this year.
  const step = PREMIUM_STEP_MONTHS[frequency];
  const yearly = positive(premium) ? num(premium) * (step ? 12 / step : 1) : null;
  const cap = health ? CAP_80D : CAP_80C;
  const claimable = yearly === null ? cap : Math.min(yearly, cap);

  const save = useMutation({
    mutationFn: async () => {
      const created = await insuranceApi.create({
        policyType,
        providerName: insurer.trim(),
        policyNumber: number.trim(),
        policyName: `${insurer.trim()} ${LABEL[policyType].toLowerCase()}`,
        sumAssured: num(sum),
        premiumAmount: num(premium),
        premiumFrequency: frequency,
        premiumDueDate: Number(nextDue.slice(8, 10)),
        startDate: termStartFor(nextDue, frequency, new Date()),
        is80cEligible: life,
        is80dEligible: health,
        isForParents: health && parents,
      }, isAdmin ? { targetUserId: holderId } : undefined) as { id: string };
      // The policy is saved by now: what fails after it is reported, not retried.
      const missed: string[] = [];
      const name = nominees.find((m) => m.id === nominee)?.name;
      if (name) {
        await saveNomination('INSURANCE_POLICY', created.id, {
          status: 'SET', nominees: [{ name, relation: null, sharePercent: '100' }], needsUpdateReason: null, nominatedOn: null,
        }).catch(() => missed.push('record its nominee'));
      }
      const linking = vehicle ? vehicleIds.filter((id) => vehicles.some((v) => v.id === id)) : [];
      if (linking.length) {
        const results = await Promise.allSettled(linking.map((id) => assetsApi.update(id, { insurancePolicyId: created.id })));
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed) missed.push(`link ${failed} of ${linking.length} vehicles`);
      }
      if (doc) {
        const form = new FormData();
        form.append('file', doc);
        form.append('entityType', 'InsurancePolicy');
        form.append('entityId', created.id);
        // Multipart, not the client's JSON default; the browser adds the boundary.
        await api.post('/documents', form, { headers: { 'Content-Type': 'multipart/form-data' } })
          .catch(() => missed.push('attach its document'));
      }
      return missed;
    },
    onSuccess: (missed) => {
      qc.invalidateQueries({ queryKey: ['insurance'] });
      qc.invalidateQueries({ queryKey: ['tax-80c'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      if (nominee) qc.invalidateQueries({ queryKey: ['nominees'] });
      if (doc) qc.invalidateQueries({ queryKey: ['documents'] });
      if (vehicle && vehicleIds.length) qc.invalidateQueries({ queryKey: ['assets'] });
      toast(missed.length
        ? { title: `Policy added, but could not ${missed.join(' or ')}. Try again from the policy.`, variant: 'error' }
        : { title: 'Policy added' });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length === 0) save.mutate();
  };
  const serverError = save.error ? ((save.error as any)?.response?.data?.message as string | undefined) ?? 'Could not save policy. Try again.' : undefined;

  return (
    <Dialog
      title="Add policy"
      subtitle="Premiums show up in Reminders and the 80C / 80D tracker"
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>Add policy</Button>
      </>}
    >
      <div className="flex flex-col gap-2">
        <span id="policy-cover-label" className="text-[13px] font-semibold text-subtle">Type of cover</span>
        <div role="group" aria-labelledby="policy-cover-label" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {COVERS.map((c) => {
            const Icon = c.icon;
            return (
              <button
                key={c.value}
                type="button"
                aria-pressed={cover === c.value}
                onClick={() => setCover(c.value)}
                className={cn(
                  'flex h-11 items-center gap-2 whitespace-nowrap rounded-xl border px-3 text-left text-sm font-semibold',
                  cover === c.value ? 'border-primary bg-primary/10 text-primary-text ring-1 ring-primary' : 'border-border-strong text-foreground hover:bg-muted',
                )}
              >{Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden />}{c.label}</button>
            );
          })}
        </div>
        {cover === 'OTHER' && (
          <Field id="pol-other-cover" label="Which cover?" className="sm:w-1/2">
            <select id="pol-other-cover" className={FIELD} value={other} onChange={(e) => setOther(e.target.value)}>
              {OTHER_COVERS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </Field>
        )}
      </div>

      <div className="grid gap-3.5 sm:grid-cols-3">
        <Field id="pol-insurer" label="Insurer" required error={shown('insurer')}>
          <input id="pol-insurer" className={FIELD} placeholder="Insurer name" value={insurer} onChange={(e) => setInsurer(e.target.value)} {...err('insurer')} />
        </Field>
        <Field id="pol-number" label="Policy number" required error={shown('number')}>
          <input id="pol-number" className={FIELD} placeholder="As on the policy" value={number} onChange={(e) => setNumber(e.target.value)} {...err('number')} />
        </Field>
        {isAdmin && (
          <Field id="pol-holder" label="Policyholder" required>
            <select id="pol-holder" className={FIELD} value={holderId} onChange={(e) => { setHolder(e.target.value); if (e.target.value === nominee) setNominee(''); }}>
              {holders.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </Field>
        )}
        <Field id="pol-sum" label={life ? 'Sum assured' : 'Sum insured'} required error={shown('sum')}>
          <AmountInput id="pol-sum" value={sum} onChange={(e) => setSum(e.target.value)} invalid={!!shown('sum')} />
        </Field>
      </div>

      {vehicle && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-[13px] font-semibold text-subtle">Which vehicles? <span className="font-medium text-muted-foreground">(optional)</span></legend>
          {assetsFailed ? (
            <p className="text-xs text-destructive">Could not load vehicles. Link them from the policy later.</p>
          ) : vehicles.length === 0 ? (
            <p className="text-xs text-muted-foreground">No vehicles yet. Add one under Assets first.</p>
          ) : vehicles.map((v) => (
            <label key={v.id} className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" checked={vehicleIds.includes(v.id)} onChange={() => toggleVehicle(v.id)} className="mt-0.5 h-4 w-4 accent-primary" />
              <span>
                {v.name}{v.registrationNumber ? ` · ${v.registrationNumber}` : ''}
                {v.insurancePolicyId && (
                  <span className="block text-xs text-muted-foreground">Now on {v.insurancePolicy?.providerName ?? 'another policy'}; ticking moves it here</span>
                )}
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {health && (
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" checked={parents} onChange={(e) => setParents(e.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
          <span>It covers my parents<span className="block text-xs text-muted-foreground">Parents have their own 80D limit</span></span>
        </label>
      )}

      <div className="grid gap-3.5 sm:grid-cols-3">
        <Field id="pol-premium" label="Premium" required error={shown('premium')}>
          <AmountInput id="pol-premium" value={premium} onChange={(e) => setPremium(e.target.value)} invalid={!!shown('premium')} />
        </Field>
        <Field id="pol-frequency" label="Paid">
          <select id="pol-frequency" className={FIELD} value={frequency} onChange={(e) => setFrequency(e.target.value)}>
            {FREQUENCIES.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </Field>
        <Field id="pol-nextDue" label="Next due" required error={shown('nextDue')}>
          <input id="pol-nextDue" type="date" min={today} className={FIELD} value={nextDue} onChange={(e) => setNextDue(e.target.value)} {...err('nextDue')} />
        </Field>
      </div>

      {(life || health) && (
        <div role="status" aria-label="Tax benefit" className="flex flex-wrap gap-x-10 gap-y-3 rounded-2xl bg-violet/[0.12] px-[18px] py-4 text-violet-ink">
          <div>
            <p className="text-xs font-medium">Tax benefit</p>
            <p className="font-display text-[22px] font-semibold">{health ? `80D · ${parents ? 'parents' : 'self & family'}` : '80C'}</p>
          </div>
          <div>
            <p className="text-xs font-medium">Claimable this year</p>
            <p className="font-display text-[22px] font-semibold tabular-nums">up to {rupees(claimable)}</p>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3.5 border-t border-border pt-[18px]">
        <p className="text-[15px] font-bold">Optional</p>
        <div className="grid gap-3.5 sm:grid-cols-2">
          <Field id="pol-nominee" label="Nominee" optional>
            <select id="pol-nominee" className={FIELD} value={nominee} onChange={(e) => setNominee(e.target.value)}>
              <option value="">Not set</option>
              {nominees.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </Field>
          <Field id="pol-doc" label="Policy document" optional error={shown('doc')}>
            <label className="flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border-strong px-3.5 text-sm text-foreground hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
              <Upload className="h-4 w-4 shrink-0" aria-hidden />
              <span className="truncate">{doc ? doc.name : 'Upload PDF'}</span>
              <input id="pol-doc" type="file" accept="application/pdf,image/*" className="sr-only" onChange={(e) => setDoc(e.target.files?.[0] ?? null)} {...err('doc')} />
            </label>
          </Field>
        </div>
      </div>

      {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
    </Dialog>
  );
}
