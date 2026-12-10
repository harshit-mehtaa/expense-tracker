import { useState, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { FileText, TrendingDown, Calendar, CheckCircle, AlertCircle } from 'lucide-react';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { useFY } from '@/contexts/FYContext';
import { taxApi } from '@/api/tax';
import { loansApi } from '@/api/loans';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/dateFormat';
import { formatINR } from '@/lib/indianFormat';
import { CHART_PALETTE, CustomTooltip } from '@/lib/chartUtils';
import InsightsTab from './InsightsTab';
import FYHistoryTab from './FYHistoryTab';
import Tracker80DTab from './Tracker80DTab';
import TaxCalendarTab from './TaxCalendarTab';
import ScheduleCG from './ScheduleCG';
import ScheduleOS from './ScheduleOS';
import ScheduleHP from './ScheduleHP';
import ScheduleFA from './ScheduleFA';
import ITR2Summary from './ITR2Summary';

function ProgressBar({ value, max, color = 'bg-success', label }: { value: number; max: number; color?: string; label?: string }) {
  const pct = Math.min((value / max) * 100, 100);
  return (
    <div className="space-y-1">
      {label && <div className="flex justify-between text-sm"><span>{label}</span><span className="text-muted-foreground">{pct.toFixed(0)}%</span></div>}
      <div className="h-3 bg-muted rounded-full overflow-hidden">
        <div className={cn('h-full rounded-full transition-all', color)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// `''` (a blank number input) means "clear this field" — preprocessed to `null` so the
// wire payload can tell it apart from `undefined` ("not touched"). This form sends the
// full profile object on every save, so `null` is the only representable clear signal
// (see accounts.ts's backend `.nullable()` precedent). Applied uniformly to every
// numeric field in one pass, rather than field-by-field, since a field-by-field pass has
// previously let a numeric account field slip through unmissed (see Accounts.tsx history).
const optionalAmount = z.preprocess(
  (v) => (v === '' ? null : v),
  z.coerce.number().min(0).nullable().optional(),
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

// The ONLY hydration site in this repo that fed a raw server row straight into a form
// (`values: profile ?? {}`) — every other edit form null-coalesces per field (see
// Loans.tsx, ScheduleCG.tsx, Settings.tsx, and this file's own HRA pre-fill below at
// `profile.cityType ?? 'METRO'`). A `Decimal?`/`String?` Prisma column can legitimately
// come back `null`, which a bare `.optional()` zod field does not accept as a value —
// mapping null to undefined here means "leave this field's saved value showing" is
// expressed the same way whether the value was never entered or was cleared server-side.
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

export default function TaxCentrePage() {
  const { selectedFY, fyOptions } = useFY();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<'summary' | '80c' | 'insights' | 'advance' | 'fyhistory' | 'hra' | 'cg' | 'os' | 'hp' | 'fa' | 'itr2' | '80dtracker' | 'taxcalendar'>('summary');
  const [hraParams, setHraParams] = useState({ basicSalary: '', hraReceived: '', rentPaid: '', city: 'METRO' });
  // Projected tax override for advance tax installment calculator (null = use profile tax)
  const [projectedTax, setProjectedTax] = useState<number | null>(null);
  const [hraResult, setHraResult] = useState<{ exempt: number; taxable: number } | null>(null);
  const [hraError, setHraError] = useState<string | null>(null);

  const { isAdmin, viewUserId, setViewUserId, members, isMembersLoading } = useMemberSelector();

  // For tax, viewUserId = undefined means "my own data" (admin defaults to self, not family aggregate)
  // Only changes the display text below (":240,:318") — the edit form itself is NOT
  // gated by this; an admin can and does save another member's profile (backend
  // permits the write via resolveWriteUserId, routes/tax.ts).
  const isViewingOther = isAdmin && viewUserId !== undefined;

  const { data: summary, isLoading: loadingSummary } = useQuery({
    queryKey: ['tax-summary', selectedFY, viewUserId],
    queryFn: () => taxApi.getSummary(selectedFY, viewUserId),
  });

  const { data: tracker80C } = useQuery({
    queryKey: ['tax-80c', selectedFY, viewUserId],
    queryFn: () => taxApi.get80CTracker(selectedFY, viewUserId),
  });

  const { data: advanceTax = [] } = useQuery({
    queryKey: ['advance-tax', selectedFY],
    queryFn: () => taxApi.getAdvanceTaxCalendar(selectedFY),
  });

  // Income breakdown chart queries — only fetched when the Tax Summary tab is active
  const { data: cgSummary } = useQuery({
    queryKey: ['cg-summary', selectedFY, viewUserId],
    queryFn: () => taxApi.getCapitalGainsSummary(selectedFY, viewUserId),
    enabled: activeTab === 'summary',
    staleTime: 5 * 60 * 1000,
  });
  const { data: osSummary } = useQuery({
    queryKey: ['os-summary', selectedFY, viewUserId],
    queryFn: () => taxApi.getOtherIncomeSummary(selectedFY, viewUserId),
    enabled: activeTab === 'summary',
    staleTime: 5 * 60 * 1000,
  });
  const { data: hpSummary } = useQuery({
    queryKey: ['hp-summary', selectedFY, viewUserId],
    queryFn: () => taxApi.getHousePropertySummary(selectedFY, viewUserId),
    enabled: activeTab === 'summary',
    staleTime: 5 * 60 * 1000,
  });

  const { data: profile } = useQuery({
    queryKey: ['tax-profile', selectedFY, viewUserId],
    queryFn: () => taxApi.getProfile(selectedFY, viewUserId),
  });

  const { data: loans = [] } = useQuery({
    queryKey: ['loans', viewUserId],
    queryFn: () => loansApi.getAll(viewUserId),
  });
  // Upper-bound estimate: outstandingBalance × annualRate — actual deductible may be lower
  const sec24bSuggestion = loans
    .filter((l) => l.section24bEligible)
    .reduce((sum, l) => sum + (l.outstandingBalance * l.interestRate) / 100, 0);

  // NOT resetOptions:{keepDirtyValues:true} — tried it to protect an in-flight edit
  // from a same-identity background refetch, but it preserves dirty state by FIELD
  // NAME, not by "whose profile this is": reproduced with a live test that with two
  // members' profiles already cached, dirtying grossSalary as self and switching the
  // member selector shows and then POSTS the dirty value onto the OTHER member's
  // profile — a real, silent, cross-person data-integrity bug. `values` alone (its
  // default behaviour) resets fully on every change, including an identity switch,
  // which is the correct behaviour here — the narrow case this was meant to guard
  // against (a background refetch mid-edit) is far lower-severity than writing one
  // family member's numbers onto another's permanent tax record.
  const { register, handleSubmit, watch, setValue, formState, reset } = useForm<ProfileForm>({
    resolver: zodResolver(profileSchema),
    values: profile ? toProfileFormValues(profile) : {},
  });

  const selectedRegime = watch('regime') ?? profile?.regime ?? 'OLD';

  const saveMutation = useMutation({
    mutationFn: (data: ProfileForm) => taxApi.saveProfile(selectedFY, data, viewUserId),
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: ['tax-summary', selectedFY, viewUserId] });
      qc.invalidateQueries({ queryKey: ['tax-profile', selectedFY, viewUserId] });
      // Adopts the authoritative saved values immediately rather than waiting on the
      // invalidated query's own refetch round trip.
      reset(toProfileFormValues(saved));
    },
  });

  // Auto-dismiss save success after 3 seconds
  const { reset: resetSaveMutation } = saveMutation;
  useEffect(() => {
    if (!saveMutation.isSuccess) return;
    const timer = setTimeout(resetSaveMutation, 3000);
    return () => clearTimeout(timer);
  }, [saveMutation.isSuccess, resetSaveMutation]);

  // Reset projected tax override when FY or member changes
  useEffect(() => { setProjectedTax(null); }, [selectedFY, viewUserId]);

  // Effective tax for advance installment cards: user override or live summary tax
  const advanceSummaryTax = summary
    ? (summary.electedRegime === 'NEW' ? summary.newRegime.tax : summary.oldRegime.tax)
    : 0;
  const effectiveTaxForAdvance = projectedTax ?? advanceSummaryTax;

  // Tracks which profile ID has already been pre-filled into the HRA calculator
  const hraHydratedForProfileId = useRef<string | null>(null);

  // Reset HRA params and hydration state when member changes so new member profile pre-fills
  useEffect(() => {
    setHraParams({ basicSalary: '', hraReceived: '', rentPaid: '', city: 'METRO' });
    hraHydratedForProfileId.current = null;
  }, [viewUserId]);

  // Pre-fill HRA calculator from saved profile (one-shot per profile ID)
  useEffect(() => {
    if (!profile?.id || hraHydratedForProfileId.current === profile.id) return;
    if (hraParams.basicSalary !== '') return; // user already entered data — don't overwrite
    hraHydratedForProfileId.current = profile.id;
    setHraParams({
      basicSalary: profile.grossSalary ? String(Math.round(Number(profile.grossSalary) * 0.5)) : '',
      hraReceived: profile.hraReceived ? String(Number(profile.hraReceived)) : '',
      rentPaid: profile.rentPaidMonthly ? String(Number(profile.rentPaidMonthly)) : '',
      city: profile.cityType ?? 'METRO',
    });
  }, [profile, hraParams.basicSalary]);

  const calcHRA = async () => {
    if (!hraParams.basicSalary) return;
    setHraError(null);
    try {
      const result = await taxApi.calcHRA({
        basicSalary: Number(hraParams.basicSalary),
        hraReceived: Number(hraParams.hraReceived),
        rentPaid: Number(hraParams.rentPaid),
        city: hraParams.city,
      });
      setHraResult(result);
    } catch (err) {
      setHraError(err instanceof Error ? err.message : 'Calculation failed');
    }
  };

  const tabs = [
    { id: 'summary', label: 'Tax Summary' },
    { id: '80c', label: '80C Tracker' },
    { id: '80dtracker', label: '80D Tracker' },
    { id: 'insights', label: 'Insights' },
    { id: 'advance', label: 'Advance Tax' },
    { id: 'taxcalendar', label: 'Tax Calendar' },
    { id: 'fyhistory', label: 'FY History' },
    { id: 'hra', label: 'HRA Calculator' },
    { id: 'cg', label: 'Capital Gains' },
    { id: 'os', label: 'Other Sources' },
    { id: 'hp', label: 'House Property' },
    { id: 'fa', label: 'Foreign Assets (FA)' },
    { id: 'itr2', label: 'ITR-2 Overview' },
  ] as const;

  const selectedMemberName = viewUserId
    ? members.find((m) => m.id === viewUserId)?.name ?? 'Member'
    : undefined;

  // Banner: elected regime's effective tax rate + refund/due
  const bannerRegime = summary
    ? (summary.electedRegime === 'NEW' ? summary.newRegime : summary.oldRegime)
    : null;
  const effectiveTaxRate = summary && bannerRegime && summary.grossSalary > 0
    ? ((bannerRegime.tax / summary.grossSalary) * 100).toFixed(1)
    : null;

  // Income breakdown chart: filter out zero-value segments
  const incomeSegments = summary ? [
    { name: 'Salary', value: summary.grossSalary, color: CHART_PALETTE.categorical[0] },
    { name: 'Capital Gains', value: cgSummary?.totalTaxableGain ?? 0, color: CHART_PALETTE.categorical[1] },
    { name: 'House Property', value: hpSummary?.taxableHPIncome ?? 0, color: CHART_PALETTE.categorical[2] },
    { name: 'Other Sources', value: osSummary?.grossTotal ?? 0, color: CHART_PALETTE.categorical[3] },
  ].filter((s) => s.value > 0) : [];
  const incomeTotal = incomeSegments.reduce((s, r) => s + r.value, 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="page-title">Tax Centre</h1>
          <p className="text-muted-foreground text-sm mt-1">
            FY {selectedFY} · {isViewingOther ? `Viewing: ${selectedMemberName}` : 'Indian Tax Planning'}
          </p>
          {isAdmin && !isMembersLoading && (
            <div className="flex items-center gap-2 mt-2 print:hidden">
              <label htmlFor="tax-member-select" className="text-sm font-medium text-muted-foreground">View:</label>
              <select
                id="tax-member-select"
                value={viewUserId ?? ''}
                onChange={(e) => setViewUserId(e.target.value || undefined)}
                className="rounded-md border bg-background px-3 py-1.5 text-sm"
              >
                <option value="">My Data</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b print:hidden overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id)}
            className={cn(
              'px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
              activeTab === t.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tax Summary Tab */}
      {activeTab === 'summary' && (
        <div className="space-y-6">
          <div className="flex justify-end print:hidden">
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              <FileText className="h-4 w-4 mr-2" /> Print / Save PDF
            </Button>
          </div>
          <h1 className="hidden print:block text-xl font-bold">Tax Summary — FY {selectedFY}</h1>
          {/* Effective tax rate + refund/due banner */}
          {effectiveTaxRate && bannerRegime && (
            <div className="flex flex-wrap gap-3">
              <div className="flex-1 min-w-[140px] rounded-lg border bg-card px-4 py-3 flex items-center gap-3">
                <TrendingDown className="h-5 w-5 text-muted-foreground shrink-0" />
                <div>
                  <p className="text-xs text-muted-foreground">Effective Tax Rate</p>
                  <p className="text-xl font-bold">{effectiveTaxRate}%</p>
                </div>
              </div>
              <div className={cn(
                'flex-1 min-w-[140px] rounded-lg border px-4 py-3 flex items-center gap-3',
                bannerRegime.refund > 0 ? 'border-success/50 bg-success/[0.08]' : 'border-warning/50 bg-warning/[0.08]',
              )}>
                {bannerRegime.refund > 0
                  ? <CheckCircle className="h-5 w-5 text-success-ink shrink-0" />
                  : <AlertCircle className="h-5 w-5 text-warning-ink shrink-0" />
                }
                <div>
                  <p className="text-xs text-muted-foreground">{bannerRegime.refund > 0 ? 'Refund Due' : 'Tax Due'}</p>
                  <INRDisplay
                    amount={bannerRegime.refund > 0 ? bannerRegime.refund : bannerRegime.taxAfterPaid}
                    className={cn('text-xl font-bold', bannerRegime.refund > 0 ? 'text-success-ink' : 'text-warning-ink')}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Profile Form */}
          <div data-card="" className="rounded-3xl border border-border bg-card p-6">
            <h2 className="font-semibold mb-4">
              {isViewingOther ? `${selectedMemberName}'s Income & Tax Profile` : 'Income & Tax Profile'}
            </h2>
            <form onSubmit={handleSubmit((data) => saveMutation.mutate(data))} className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                  <div className="space-y-1 col-span-full md:col-span-1">
                    <Label htmlFor="tax-regime" required>Tax Regime</Label>
                    <select id="tax-regime" {...register('regime')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      <option value="OLD">Old Regime — with deductions</option>
                      <option value="NEW">New Regime — lower slabs, fewer deductions</option>
                    </select>
                  </div>
                  {selectedRegime === 'NEW' && (
                    <div className="col-span-full rounded-md border border-caution/50 bg-caution/[0.08] px-4 py-2.5 text-sm text-caution-ink">
                      <strong>New Regime:</strong> Only ₹75,000 standard deduction applies. Deductions like 80C, 80D, HRA, Section 24(b), and NPS are <strong>not available</strong>.
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="tax-gross-salary">Gross Salary (₹)</Label>
                    <Input id="tax-gross-salary" {...register('grossSalary')} type="number" placeholder="Annual CTC" />
                  </div>
                  {/* Old-regime-only deductions — hidden when NEW regime selected */}
                  {selectedRegime !== 'NEW' && (
                    <>
                      <div className="space-y-1">
                        <Label htmlFor="tax-hra-received">HRA Received (₹)</Label>
                        <Input id="tax-hra-received" {...register('hraReceived')} type="number" />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="tax-rent-paid">Rent Paid / Month (₹)</Label>
                        <Input id="tax-rent-paid" {...register('rentPaidMonthly')} type="number" />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="tax-city-type" required>City Type</Label>
                        <select id="tax-city-type" {...register('cityType')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                          <option value="">Select…</option>
                          <option value="METRO">Metro (Mumbai/Delhi/Kolkata/Chennai)</option>
                          <option value="NON_METRO">Non-Metro</option>
                        </select>
                        {formState.errors.cityType && (
                          <p className="text-xs text-destructive">{formState.errors.cityType.message}</p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label>80C — Investments &amp; Ins. (₹)</Label>
                        <Input {...register('deduction80C')} type="number" max={150000} placeholder="Max ₹1,50,000" />
                        {tracker80C && tracker80C.utilized > 0 && (
                          <button
                            type="button"
                            onClick={() => setValue('deduction80C', Math.min(tracker80C.utilized, 150000), { shouldDirty: true })}
                            className="text-xs text-primary underline-offset-2 hover:underline mt-0.5"
                          >
                            Detected from investments: {formatINR(Math.min(tracker80C.utilized, 150000))} — use this?
                          </button>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label>80D — Health Insurance (₹)</Label>
                        <Input {...register('deduction80D')} type="number" placeholder="Self + parents" />
                      </div>
                      <div className="space-y-1">
                        <Label>Sec 24(b) — Home Loan Int. (₹)</Label>
                        <Input {...register('deduction24B')} type="number" max={200000} placeholder="Max ₹2,00,000" />
                        {sec24bSuggestion > 0 && (
                          <button
                            type="button"
                            onClick={() => setValue('deduction24B', Math.round(sec24bSuggestion), { shouldDirty: true })}
                            className="text-xs text-primary underline-offset-2 hover:underline mt-0.5"
                          >
                            Est. from loans: ~{formatINR(Math.round(sec24bSuggestion))} →
                          </button>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label>80E — Education Loan Int. (₹)</Label>
                        <Input {...register('deduction80E')} type="number" />
                      </div>
                      <div className="space-y-1">
                        <Label>80G — Donations (₹)</Label>
                        <Input {...register('deduction80G')} type="number" />
                      </div>
                      <div className="space-y-1">
                        <Label>80CCD(1B) — NPS Extra (₹)</Label>
                        <Input {...register('nps80Ccd1B')} type="number" max={50000} />
                      </div>
                      <div className="space-y-1">
                        <Label>Other Deductions (80TTA / 80TTB, ₹)</Label>
                        <Input {...register('otherDeductions')} type="number" placeholder="Self-apply limits: 80TTA max ₹10K / 80TTB max ₹50K" />
                      </div>
                    </>
                  )}
                  {/* Tax paid — applicable for both regimes */}
                  <div className="space-y-1">
                    <Label>TDS Deducted (₹)</Label>
                    <Input {...register('taxPaidTds')} type="number" />
                  </div>
                  <div className="space-y-1">
                    <Label>Advance Tax Paid (₹)</Label>
                    <Input {...register('taxPaidAdvance')} type="number" />
                  </div>
                  <div className="space-y-1">
                    <Label>Self Assessment Tax Paid (₹)</Label>
                    <Input {...register('taxPaidSelfAssessment')} type="number" />
                  </div>
                </div>
                {/* Form-level, not per-field: the field that fails validation can be
                    hidden (e.g. cityType under NEW regime), so a per-field-only error
                    has nowhere to render. This is what makes a rejected submit visible
                    at all — without it, Save silently does nothing. */}
                {Object.keys(formState.errors).length > 0 && (
                  <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/5 px-4 py-2.5 text-sm text-destructive">
                    <p className="font-medium">Fix the following before saving:</p>
                    <ul className="list-disc list-inside">
                      {Object.entries(formState.errors).map(([field, err]) => (
                        <li key={field}>{err?.message?.toString() ?? `${field} is invalid`}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="flex items-center justify-end gap-3">
                  {saveMutation.isSuccess && (
                    <span className="flex items-center gap-1 text-sm text-success-ink">
                      <CheckCircle className="h-4 w-4" /> Saved
                    </span>
                  )}
                  {saveMutation.isError && (
                    <span className="text-sm text-destructive">
                      {saveMutation.error instanceof Error ? saveMutation.error.message : 'Save failed'}
                    </span>
                  )}
                  <Button type="submit" disabled={saveMutation.isPending}>
                    {saveMutation.isPending ? 'Saving…' : 'Calculate & Save'}
                  </Button>
                </div>
              </form>
          </div>

          {/* Old vs New Regime Comparison */}
          {summary && !loadingSummary && (
            <div className="grid md:grid-cols-2 gap-6">
              <div className={cn(
                'rounded-lg border p-6 space-y-4',
                summary.recommendedRegime === 'OLD' ? 'border-success bg-success/[0.08]' : 'bg-card',
              )}>
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-lg">Old Regime</h3>
                  {summary.recommendedRegime === 'OLD' && (
                    <span className="text-xs font-semibold bg-success/[0.12] text-success-ink px-2 py-0.5 rounded-full flex items-center gap-1">
                      <CheckCircle className="h-3 w-3" /> Recommended
                    </span>
                  )}
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between"><span>Gross Salary</span><INRDisplay amount={summary.grossSalary} /></div>
                  <div className="flex justify-between"><span>Standard Deduction</span><INRDisplay amount={summary.deductions.standardDeduction} className="text-success-ink" /></div>
                  <div className="flex justify-between"><span>HRA Exempt</span><INRDisplay amount={summary.deductions.hraExempt} className="text-success-ink" /></div>
                  <div className="flex justify-between"><span>80C</span><INRDisplay amount={summary.deductions.s80C} className="text-success-ink" /></div>
                  <div className="flex justify-between"><span>80D</span><INRDisplay amount={summary.deductions.s80D} className="text-success-ink" /></div>
                  <div className="flex justify-between"><span>Section 24(b)</span><INRDisplay amount={summary.deductions.section24B} className="text-success-ink" /></div>
                  {summary.deductions.other > 0 && (
                    <div className="flex justify-between"><span>Other (80TTA/TTB)</span><INRDisplay amount={summary.deductions.other} className="text-success-ink" /></div>
                  )}
                  <div className="border-t pt-2 flex justify-between font-medium"><span>Taxable Income</span><INRDisplay amount={summary.oldRegime.taxableIncome} /></div>
                  <div className="flex justify-between font-bold text-lg border-t pt-2"><span>Tax + Cess</span><INRDisplay amount={summary.oldRegime.tax} className="text-danger-ink" /></div>
                  {summary.oldRegime.refund > 0
                    ? <div className="flex justify-between text-success-ink font-medium"><span>Refund Due</span><INRDisplay amount={summary.oldRegime.refund} positive /></div>
                    : <div className="flex justify-between text-warning-ink font-medium"><span>Tax Due</span><INRDisplay amount={summary.oldRegime.taxAfterPaid} /></div>
                  }
                </div>
              </div>

              <div className={cn(
                'rounded-lg border p-6 space-y-4',
                summary.recommendedRegime === 'NEW' ? 'border-success bg-success/[0.08]' : 'bg-card',
              )}>
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-lg">New Regime</h3>
                  {summary.recommendedRegime === 'NEW' && (
                    <span className="text-xs font-semibold bg-success/[0.12] text-success-ink px-2 py-0.5 rounded-full flex items-center gap-1">
                      <CheckCircle className="h-3 w-3" /> Recommended
                    </span>
                  )}
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between"><span>Gross Salary</span><INRDisplay amount={summary.grossSalary} /></div>
                  <div className="flex justify-between"><span>Standard Deduction</span><INRDisplay amount={75000} className="text-success-ink" /></div>
                  <p className="text-xs text-muted-foreground">Most deductions not available in new regime</p>
                  <div className="border-t pt-2 flex justify-between font-medium"><span>Taxable Income</span><INRDisplay amount={summary.newRegime.taxableIncome} /></div>
                  <div className="flex justify-between font-bold text-lg border-t pt-2"><span>Tax + Cess</span><INRDisplay amount={summary.newRegime.tax} className="text-danger-ink" /></div>
                  {summary.newRegime.refund > 0
                    ? <div className="flex justify-between text-success-ink font-medium"><span>Refund Due</span><INRDisplay amount={summary.newRegime.refund} positive /></div>
                    : <div className="flex justify-between text-warning-ink font-medium"><span>Tax Due</span><INRDisplay amount={summary.newRegime.taxAfterPaid} /></div>
                  }
                </div>
              </div>

              <div className="md:col-span-2 rounded-lg border bg-card p-4 text-center">
                <p className="text-sm text-muted-foreground">You save</p>
                <INRDisplay amount={summary.savings} className="text-3xl font-bold text-success-ink" />
                <p className="text-sm text-muted-foreground mt-1">by choosing the {summary.recommendedRegime === 'OLD' ? 'Old' : 'New'} Regime</p>
              </div>
            </div>
          )}

          {/* Gross Income Components chart — rendered when at least one income source is loaded */}
          {incomeSegments.length > 0 && (
            <div data-card="" className="rounded-3xl border border-border bg-card p-6 space-y-4">
              <h2 className="font-semibold">Gross Income Components</h2>
              <div className="flex flex-col md:flex-row items-center gap-6">
                <div className="w-full md:w-52 h-52 shrink-0 min-w-0 overflow-hidden">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={incomeSegments} dataKey="value" cx="50%" cy="50%" outerRadius={80} innerRadius={35}>
                        {incomeSegments.map((entry, i) => (
                          <Cell key={i} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip content={<CustomTooltip formatter={(v) => formatINR(Number(v))} />} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex-1 space-y-2.5 w-full">
                  {incomeSegments.map((seg) => (
                    <div key={seg.name} className="flex items-center justify-between text-sm">
                      <div className="flex items-center gap-2">
                        <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: seg.color }} />
                        <span>{seg.name}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <INRDisplay amount={seg.value} className="font-medium" />
                        <span className="text-xs text-muted-foreground w-10 text-right">
                          {incomeTotal > 0 ? `${((seg.value / incomeTotal) * 100).toFixed(1)}%` : '—'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Salary shown is gross CTC. Capital gains, house property, and other sources reflect gross amounts for FY {selectedFY}.
              </p>
            </div>
          )}
        </div>
      )}

      {/* 80C Tracker Tab */}
      {activeTab === '80c' && tracker80C && (
        <div className="space-y-6">
          {selectedRegime === 'NEW' && (
            <div className="rounded-lg border border-caution/50 bg-caution/[0.08] p-4 text-sm text-caution-ink">
              <strong>Not applicable in New Regime.</strong> Section 80C deductions are not available under the New Tax Regime.
              Switch to Old Regime in your tax profile to benefit from these deductions.
            </div>
          )}
          <div data-card="" className="rounded-3xl border border-border bg-card p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold">80C Deduction Tracker</h2>
              <div className="text-right">
                <INRDisplay amount={tracker80C.utilized} className="text-2xl font-bold" />
                <p className="text-xs text-muted-foreground">of ₹1,50,000 limit</p>
              </div>
            </div>
            <ProgressBar
              value={tracker80C.utilized}
              max={tracker80C.limit}
              color={tracker80C.pctUtilized >= 100 ? 'bg-success' : tracker80C.pctUtilized >= 75 ? 'bg-caution' : 'bg-danger'}
            />
            <p className="text-sm text-muted-foreground mt-2">
              {tracker80C.remaining > 0
                ? <><INRDisplay amount={tracker80C.remaining} className="text-warning-ink font-medium" /> still available — invest to save more tax!</>
                : <span className="text-success-ink font-medium">80C limit fully utilized ✓</span>
              }
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            {Object.entries(tracker80C.breakdown).map(([key, amount]) => {
              const labels: Record<string, string> = {
                elss: 'ELSS Mutual Funds', ppf: 'PPF', nps: 'NPS (80C)',
                epf: 'EPF (Employee)', fdTaxSaver: '5-Year Tax Saver FD', licPremiums: 'LIC / Insurance Premiums', others: 'Others',
              };
              return (
                <div key={key} data-card="" className="rounded-[18px] border border-border bg-card p-4">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-sm font-medium">{labels[key] ?? key}</span>
                    <INRDisplay amount={amount as number} className="font-semibold" />
                  </div>
                  <ProgressBar value={amount as number} max={150000} color="bg-info" />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Insights Tab */}
      {activeTab === 'insights' && (
        <InsightsTab summary={summary} tracker80C={tracker80C} profile={profile} />
      )}

      {/* Advance Tax Tab */}
      {activeTab === 'advance' && (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">Advance tax installments for FY {selectedFY}. Pay on time to avoid interest under Sec 234B/234C.</p>

          {/* Projected tax override — useful for mid-year income changes */}
          <div data-card="" className="rounded-[18px] border border-border bg-card p-4 flex flex-wrap items-end gap-4">
            <div className="space-y-1 flex-1 min-w-[200px]">
              <Label>Projected Annual Tax (₹)</Label>
              <Input
                type="number"
                value={projectedTax ?? ''}
                onChange={(e) => setProjectedTax(e.target.value ? Number(e.target.value) : null)}
                placeholder={`${formatINR(Math.round(advanceSummaryTax))} (from profile)`}
              />
            </div>
            <div className="pb-1 space-y-1">
              <p className="text-xs text-muted-foreground">Override to recalculate installments for mid-year income changes.</p>
              {projectedTax !== null && (
                <button type="button" onClick={() => setProjectedTax(null)} className="text-xs text-primary hover:underline">
                  Reset to profile tax
                </button>
              )}
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            {advanceTax.map((event: any) => {
              const due = new Date(event.dueDate);
              const today = new Date();
              const isPast = due < today;
              const daysLeft = Math.ceil((due.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
              return (
                <div key={event.id} className={cn(
                  'rounded-lg border p-5 space-y-2',
                  isPast ? 'border-muted opacity-60' : daysLeft <= 30 ? 'border-warning/50 bg-warning/[0.08]' : 'bg-card',
                )}>
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold">{event.description}</h3>
                    {isPast
                      ? <span className="text-xs text-muted-foreground flex items-center gap-1"><CheckCircle className="h-3 w-3" /> Past</span>
                      : daysLeft <= 30
                        ? <span className="text-xs text-warning-ink flex items-center gap-1"><AlertCircle className="h-3 w-3" /> {daysLeft}d left</span>
                        : <span className="text-xs text-muted-foreground flex items-center gap-1"><Calendar className="h-3 w-3" /> {daysLeft}d</span>
                    }
                  </div>
                  <p className="text-2xl font-bold">{event.percentageDue}%</p>
                  <p className="text-sm text-muted-foreground">Due: {formatDate(due)}</p>
                  {(summary || projectedTax !== null) && (
                    <p className="text-sm">
                      Est. amount: <INRDisplay
                        amount={effectiveTaxForAdvance * event.percentageDue / 100}
                        className="font-semibold"
                      />
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* FY History Tab */}
      {activeTab === 'fyhistory' && (
        <FYHistoryTab fyOptions={fyOptions} viewUserId={viewUserId} />
      )}

      {/* HRA Calculator Tab */}
      {activeTab === 'hra' && (
        <div className="space-y-6">
          <div data-card="" className="rounded-3xl border border-border bg-card p-6 space-y-4">
            <h2 className="font-semibold">HRA Exemption Calculator</h2>
            <p className="text-sm text-muted-foreground">Minimum of: (a) Actual HRA received, (b) Rent paid − 10% of basic, (c) 50%/40% of basic (metro/non-metro)</p>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label required>Basic Salary (₹ / year)</Label>
                <Input
                  type="number"
                  value={hraParams.basicSalary}
                  onChange={(e) => setHraParams((p) => ({ ...p, basicSalary: e.target.value }))}
                  placeholder="e.g., 600000"
                />
              </div>
              <div className="space-y-1">
                <Label>HRA Received (₹ / year)</Label>
                <Input
                  type="number"
                  value={hraParams.hraReceived}
                  onChange={(e) => setHraParams((p) => ({ ...p, hraReceived: e.target.value }))}
                  placeholder="e.g., 240000"
                />
              </div>
              <div className="space-y-1">
                <Label>Rent Paid (₹ / month)</Label>
                <Input
                  type="number"
                  value={hraParams.rentPaid}
                  onChange={(e) => setHraParams((p) => ({ ...p, rentPaid: e.target.value }))}
                  placeholder="e.g., 25000"
                />
              </div>
              <div className="space-y-1">
                <Label required>City</Label>
                <select
                  value={hraParams.city}
                  onChange={(e) => setHraParams((p) => ({ ...p, city: e.target.value }))}
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                >
                  <option value="METRO">Metro (Mumbai/Delhi/Kolkata/Chennai)</option>
                  <option value="NON_METRO">Non-Metro</option>
                </select>
              </div>
            </div>
            <Button onClick={calcHRA}>Calculate HRA Exemption</Button>

            {hraError && (
              <div className="rounded-lg bg-destructive/10 text-destructive p-3 text-sm">{hraError}</div>
            )}

            {hraResult && !hraError && (
              <div className="rounded-lg bg-success/[0.08] p-4 space-y-2">
                <div className="flex justify-between font-semibold">
                  <span>HRA Exempt (tax-free)</span>
                  <INRDisplay amount={hraResult.exempt} className="text-success-ink text-xl" />
                </div>
                <div className="flex justify-between text-sm text-muted-foreground">
                  <span>Taxable HRA</span>
                  <INRDisplay amount={hraResult.taxable} />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Capital Gains Tab */}
      {activeTab === 'cg' && (
        <div data-card="" className="rounded-3xl border border-border bg-card p-6">
          <h2 className="font-semibold mb-4">Schedule CG — Capital Gains</h2>
          <ScheduleCG fy={selectedFY} viewUserId={viewUserId} />
        </div>
      )}

      {/* Other Sources Tab */}
      {activeTab === 'os' && (
        <div data-card="" className="rounded-3xl border border-border bg-card p-6">
          <h2 className="font-semibold mb-4">Schedule OS — Income from Other Sources</h2>
          <ScheduleOS fy={selectedFY} viewUserId={viewUserId} />
        </div>
      )}

      {/* House Property Tab */}
      {activeTab === 'hp' && (
        <div data-card="" className="rounded-3xl border border-border bg-card p-6">
          <h2 className="font-semibold mb-4">Schedule HP — House Property</h2>
          <ScheduleHP fy={selectedFY} viewUserId={viewUserId} />
        </div>
      )}

      {/* Foreign Assets Tab */}
      {activeTab === 'fa' && (
        <div data-card="" className="rounded-3xl border border-border bg-card p-6">
          <h2 className="font-semibold mb-4">Schedule FA — Foreign Assets</h2>
          <ScheduleFA fy={selectedFY} viewUserId={viewUserId} />
        </div>
      )}

      {/* 80D Tracker Tab */}
      {activeTab === '80dtracker' && (
        <Tracker80DTab viewUserId={viewUserId} selectedRegime={selectedRegime} />
      )}

      {/* Tax Calendar Tab */}
      {activeTab === 'taxcalendar' && (
        <TaxCalendarTab fyYear={selectedFY} advanceTax={advanceTax} />
      )}

      {/* ITR-2 Overview Tab */}
      {activeTab === 'itr2' && (
        <div data-card="" className="rounded-3xl border border-border bg-card p-6 print:border-0 print:p-0">
          <div className="flex items-center justify-between mb-4 print:hidden">
            <h2 className="font-semibold">ITR-2 Schedule Overview</h2>
            <Button variant="outline" size="sm" onClick={() => window.print()}>
              Print / Save PDF
            </Button>
          </div>
          <h2 className="font-semibold mb-4 hidden print:block">
            ITR-2 Schedule Overview — FY {selectedFY}
          </h2>
          <ITR2Summary fy={selectedFY} viewUserId={viewUserId} />
        </div>
      )}
    </div>
  );
}
