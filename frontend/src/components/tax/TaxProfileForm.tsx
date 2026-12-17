import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { taxApi } from '@/api/tax';
import { loansApi } from '@/api/loans';
import { formatINR } from '@/lib/indianFormat';
import { profileKey, summaryKey } from './useTaxPeople';

/**
 * One person's income and tax profile for a year: salary, regime, the old-regime
 * deductions and tax paid. Everything the Tax Centre computes starts here. It lived
 * inline on the old "Tax Summary" tab; it now opens in a dialog from the Overview and
 * the ITR-2 summary, for whichever person the card belongs to.
 */

// `''` (a blank number input) means "clear this field" — preprocessed to `null` so the
// wire payload can tell it apart from `undefined` ("not touched"). This form sends the
// full profile object on every save, so `null` is the only representable clear signal
// (see accounts.ts's backend `.nullable()` precedent). Applied uniformly to every
// numeric field in one pass, rather than field-by-field, since a field-by-field pass has
// previously let a numeric account field slip through unmissed (see Accounts.tsx history).
const optionalAmount = z.preprocess(
  (v) => (v === '' ? null : v),
  z.coerce.number<number>().min(0).nullable().optional(),
);

const profileSchema = z.object({
  regime: z.enum(['OLD', 'NEW']).optional(),
  grossSalary: optionalAmount,
  hraReceived: optionalAmount,
  rentPaidMonthly: optionalAmount,
  // TaxProfile.cityType is a nullable DB column with no default (schema.prisma), and
  // its <select> has a blank `<option value="">Select…</option>` — reachable both by an
  // untouched field (server sent null, toProfileFormValues below maps it to undefined
  // for display) and by the user explicitly re-blanking a previously-set value. Only the
  // latter is a "clear": preprocessing `''` to `null` sends that as an explicit SET NULL,
  // paired with tax.ts's backend `.nullable()` on this column.
  cityType: z.preprocess(
    (v) => (v === '' ? null : v),
    z.enum(['METRO', 'NON_METRO']).nullable().optional(),
  ),
  deduction80C: optionalAmount,
  deduction80D: optionalAmount,
  deduction80E: optionalAmount,
  deduction80G: optionalAmount,
  deduction24B: optionalAmount,
  nps80Ccd1B: optionalAmount,
  otherDeductions: optionalAmount,
  taxPaidAdvance: optionalAmount,
  taxPaidTds: optionalAmount,
  taxPaidSelfAssessment: optionalAmount,
}).superRefine((val, ctx) => {
  // Letting cityType stay unset once HRA is being claimed under the OLD regime is
  // exactly how the silent-null-forever state got created in the first place — an
  // unset/null value here now means the user saw the blank option and pressed save
  // without choosing one (or explicitly cleared a previous choice).
  const isOldRegime = val.regime !== 'NEW';
  const claimsHRA = (val.hraReceived ?? 0) > 0 || (val.rentPaidMonthly ?? 0) > 0;
  if (isOldRegime && claimsHRA && !val.cityType) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cityType'], message: 'Required to compute the HRA exemption' });
  }
});

type ProfileForm = z.infer<typeof profileSchema>;
type ProfileFormInput = z.input<typeof profileSchema>;

// The ONLY hydration site in this repo that fed a raw server row straight into a form
// (`values: profile ?? {}`) — every other edit form null-coalesces per field (see
// Loans.tsx, ScheduleCG.tsx, Settings.tsx). A `Decimal?`/`String?` Prisma column can
// legitimately come back `null`, which a bare `.optional()` zod field does not accept as
// a value — mapping null to undefined here means "leave this field's saved value
// showing" is expressed the same way whether the value was never entered or was cleared
// server-side.
function toProfileFormValues(profile: any): ProfileForm {
  // Typed as Record<keyof ProfileForm, unknown> (not returned directly as ProfileForm)
  // so a future field added to profileSchema but forgotten here is a COMPILE ERROR —
  // every key of ProfileForm must be present in this object literal, or TS rejects it.
  // Without this, every field being optional on ProfileForm would make an incomplete
  // literal silently type-check, quietly re-creating this exact class of bug.
  const mapped: Record<keyof ProfileForm, unknown> = {
    regime: profile.regime ?? undefined,
    grossSalary: profile.grossSalary ?? undefined,
    hraReceived: profile.hraReceived ?? undefined,
    rentPaidMonthly: profile.rentPaidMonthly ?? undefined,
    cityType: profile.cityType ?? undefined,
    deduction80C: profile.deduction80C ?? undefined,
    deduction80D: profile.deduction80D ?? undefined,
    deduction80E: profile.deduction80E ?? undefined,
    deduction24B: profile.deduction24B ?? undefined,
    deduction80G: profile.deduction80G ?? undefined,
    nps80Ccd1B: profile.nps80Ccd1B ?? undefined,
    otherDeductions: profile.otherDeductions ?? undefined,
    taxPaidAdvance: profile.taxPaidAdvance ?? undefined,
    taxPaidTds: profile.taxPaidTds ?? undefined,
    taxPaidSelfAssessment: profile.taxPaidSelfAssessment ?? undefined,
  };
  return mapped as ProfileForm;
}

const selectClass = 'h-10 w-full rounded-xl border border-border bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring';

export function TaxProfileForm({ fy, target, onSaved }: {
  fy: string;
  /** Whose profile: undefined for the signed-in user's own (see useTaxPeople). */
  target?: string;
  onSaved?: () => void;
}) {
  const qc = useQueryClient();

  const { data: profile } = useQuery({
    queryKey: profileKey(fy, target),
    queryFn: () => taxApi.getProfile(fy, target),
  });

  const { data: summary } = useQuery({
    queryKey: summaryKey(fy, target),
    queryFn: () => taxApi.getSummary(fy, target) as Promise<{ advanceTax?: { linked: number } }>,
  });
  const linkedAdvanceTax = summary?.advanceTax?.linked ?? 0;

  const { data: tracker80C } = useQuery({
    queryKey: ['tax-80c', fy, target],
    queryFn: () => taxApi.get80CTracker(fy, target),
  });

  const { data: loans = [] } = useQuery({
    queryKey: ['loans', target],
    queryFn: () => loansApi.getAll(target),
  });
  // Upper-bound estimate: outstandingBalance × annualRate — actual deductible may be lower
  const sec24bSuggestion = loans
    .filter((l) => l.section24bEligible)
    .reduce((sum, l) => sum + (l.outstandingBalance * l.interestRate) / 100, 0);

  // NOT resetOptions:{keepDirtyValues:true} — tried it to protect an in-flight edit
  // from a same-identity background refetch, but it preserves dirty state by FIELD
  // NAME, not by "whose profile this is": reproduced with a live test that with two
  // members' profiles already cached, dirtying grossSalary as self and switching the
  // member shows and then POSTS the dirty value onto the OTHER member's profile — a
  // real, silent, cross-person data-integrity bug. `values` alone (its default
  // behaviour) resets fully on every change, including an identity switch, which is the
  // correct behaviour here — the narrow case this was meant to guard against (a
  // background refetch mid-edit) is far lower-severity than writing one family
  // member's numbers onto another's permanent tax record.
  const { register, handleSubmit, watch, setValue, formState, reset } = useForm<ProfileFormInput, unknown, ProfileForm>({
    resolver: zodResolver(profileSchema),
    values: profile ? toProfileFormValues(profile) : {},
  });

  const selectedRegime = watch('regime') ?? profile?.regime ?? 'OLD';

  const saveMutation = useMutation({
    mutationFn: (data: ProfileForm) => taxApi.saveProfile(fy, data, target),
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: summaryKey(fy, target) });
      qc.invalidateQueries({ queryKey: profileKey(fy, target) });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      // Adopts the authoritative saved values immediately rather than waiting on the
      // invalidated query's own refetch round trip.
      reset(toProfileFormValues(saved));
      onSaved?.();
    },
  });

  // Auto-dismiss save success after 3 seconds
  const { reset: resetSaveMutation } = saveMutation;
  useEffect(() => {
    if (!saveMutation.isSuccess) return;
    const timer = setTimeout(resetSaveMutation, 3000);
    return () => clearTimeout(timer);
  }, [saveMutation.isSuccess, resetSaveMutation]);

  return (
    <form onSubmit={handleSubmit((data) => saveMutation.mutate(data))} className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
        <div className="col-span-full space-y-1 md:col-span-1">
          <Label htmlFor="tax-regime" required>Tax regime</Label>
          <select id="tax-regime" {...register('regime')} className={selectClass}>
            <option value="OLD">Old regime — with deductions</option>
            <option value="NEW">New regime — lower slabs, fewer deductions</option>
          </select>
        </div>
        {selectedRegime === 'NEW' && (
          <div className="col-span-full rounded-2xl bg-caution/[0.12] px-4 py-2.5 text-sm text-caution-ink">
            <strong>New regime:</strong> only the standard deduction applies. 80C, 80D, HRA, section 24(b) and NPS do <strong>not</strong> lower the tax.
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="tax-gross-salary">Gross salary (₹ a year)</Label>
          <Input id="tax-gross-salary" {...register('grossSalary')} type="number" placeholder="Annual CTC" />
        </div>
        {/* Old-regime-only deductions — hidden when NEW regime selected */}
        {selectedRegime !== 'NEW' && (
          <>
            <div className="space-y-1">
              <Label htmlFor="tax-hra-received">HRA received (₹ a year)</Label>
              <Input id="tax-hra-received" {...register('hraReceived')} type="number" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tax-rent-paid">Rent paid (₹ a month)</Label>
              <Input id="tax-rent-paid" {...register('rentPaidMonthly')} type="number" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tax-city-type" required>City type</Label>
              <select id="tax-city-type" {...register('cityType')} className={selectClass}>
                <option value="">Select…</option>
                <option value="METRO">Metro (Mumbai/Delhi/Kolkata/Chennai)</option>
                <option value="NON_METRO">Non-metro</option>
              </select>
              {formState.errors.cityType && (
                <p className="text-xs text-destructive">{formState.errors.cityType.message}</p>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="tax-80c">80C — investments &amp; insurance (₹)</Label>
              <Input id="tax-80c" {...register('deduction80C')} type="number" max={150000} placeholder="Max ₹1,50,000" />
              {tracker80C && tracker80C.utilized > 0 && (
                <button
                  type="button"
                  onClick={() => setValue('deduction80C', Math.min(tracker80C.utilized, 150000), { shouldDirty: true })}
                  className="mt-0.5 text-xs text-primary-text underline-offset-2 hover:underline"
                >
                  Detected from investments: {formatINR(Math.min(tracker80C.utilized, 150000))} — use this?
                </button>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="tax-80d">80D — health insurance (₹)</Label>
              <Input id="tax-80d" {...register('deduction80D')} type="number" placeholder="Self + parents" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tax-24b">Sec 24(b) — home loan interest (₹)</Label>
              <Input id="tax-24b" {...register('deduction24B')} type="number" max={200000} placeholder="Max ₹2,00,000" />
              {sec24bSuggestion > 0 && (
                <button
                  type="button"
                  onClick={() => setValue('deduction24B', Math.round(sec24bSuggestion), { shouldDirty: true })}
                  className="mt-0.5 text-xs text-primary-text underline-offset-2 hover:underline"
                >
                  Est. from loans: ~{formatINR(Math.round(sec24bSuggestion))} →
                </button>
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="tax-80e">80E — education loan interest (₹)</Label>
              <Input id="tax-80e" {...register('deduction80E')} type="number" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tax-80g">80G — donations (₹)</Label>
              <Input id="tax-80g" {...register('deduction80G')} type="number" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tax-nps">80CCD(1B) — NPS, your own (₹)</Label>
              <Input id="tax-nps" {...register('nps80Ccd1B')} type="number" max={50000} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="tax-other">Other deductions (80TTA / 80TTB, ₹)</Label>
              <Input id="tax-other" {...register('otherDeductions')} type="number" placeholder="80TTA max ₹10K / 80TTB max ₹50K" />
            </div>
          </>
        )}
        {/* Tax paid — applicable for both regimes */}
        <div className="space-y-1">
          <Label htmlFor="tax-tds">TDS deducted (₹)</Label>
          <Input id="tax-tds" {...register('taxPaidTds')} type="number" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tax-advance">Advance tax paid (₹)</Label>
          <Input id="tax-advance" {...register('taxPaidAdvance')} type="number" />
          {linkedAdvanceTax > 0 && (
            <p className="text-xs text-muted-foreground">
              Linked from transactions: ₹{linkedAdvanceTax.toLocaleString('en-IN')} (the higher of this field and linked transactions is counted).
            </p>
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor="tax-self-assessment">Self-assessment tax paid (₹)</Label>
          <Input id="tax-self-assessment" {...register('taxPaidSelfAssessment')} type="number" />
        </div>
      </div>
      {/* Form-level, not per-field: the field that fails validation can be hidden (e.g.
          cityType under NEW regime), so a per-field-only error has nowhere to render.
          This is what makes a rejected submit visible at all — without it, Save silently
          does nothing. */}
      {Object.keys(formState.errors).length > 0 && (
        <div role="alert" className="rounded-2xl bg-danger/[0.08] px-4 py-2.5 text-sm text-danger-ink">
          <p className="font-medium">Fix the following before saving:</p>
          <ul className="list-inside list-disc">
            {Object.entries(formState.errors).map(([field, err]) => (
              <li key={field}>{err?.message?.toString() ?? `${field} is invalid`}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex items-center justify-end gap-3">
        {saveMutation.isSuccess && (
          <span className="flex items-center gap-1 text-sm text-success-ink">
            <CheckCircle className="h-4 w-4" aria-hidden="true" /> Saved
          </span>
        )}
        {saveMutation.isError && (
          <span className="text-sm text-destructive">
            {saveMutation.error instanceof Error ? saveMutation.error.message : 'Save failed'}
          </span>
        )}
        <Button type="submit" disabled={saveMutation.isPending}>
          {saveMutation.isPending ? 'Saving…' : 'Calculate & save'}
        </Button>
      </div>
    </form>
  );
}
