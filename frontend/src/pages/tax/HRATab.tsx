import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Rupees } from '@/components/investments/parts';
import { CardHead } from '@/components/ui/card';
import { KV } from '@/components/shared/SectionHead';
import { Segmented } from '@/components/shared/Segmented';
import { MemberScopeSelect, TaxFrame, useTaxTabs } from '@/components/tax/parts';
import { num, profileKey, summaryKey, useTaxPeople, type TaxSummary } from '@/components/tax/useTaxPeople';
import { taxApi } from '@/api/tax';
import { useFY } from '@/contexts/FYContext';
import { unmasked } from '@/lib/indianFormat';
import { deductionSaving, hraExemption } from '@/lib/taxPlanning';
import { cn } from '@/lib/utils';

const INPUT = 'h-11 w-full rounded-xl border border-input bg-background px-3.5 text-[15px] font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-ring';

/** Monthly figures, as on a payslip; the exemption rules work on the year. */
type Inputs = { basic: number; hra: number; rent: number; metro: boolean };

/**
 * HRA calculator: Section 10(13A)'s three-way minimum, live as the monthly figures change.
 * It starts from the person's saved profile (basic + DA taken as half of gross, the same
 * guess the backend's summary makes) and never saves — it's for trying numbers out.
 */
export default function HRATab() {
  const { selectedFY: fy } = useFY();
  const { setTab } = useTaxTabs();
  const { scoped } = useTaxPeople();
  const target = scoped?.target;

  const { data: profile } = useQuery({ queryKey: profileKey(fy, target), queryFn: () => taxApi.getProfile(fy, target), enabled: !!scoped });
  const { data: summary } = useQuery({ queryKey: summaryKey(fy, target), queryFn: () => taxApi.getSummary(fy, target) as Promise<TaxSummary>, enabled: !!scoped });

  // Edits sit on top of the profile's figures, so a late-loading profile still fills
  // the boxes the person hasn't touched.
  const [edits, setEdits] = useState<Partial<Inputs>>({});
  const fromProfile: Inputs = {
    basic: Math.round((num(profile?.grossSalary) * 0.5) / 12),
    hra: Math.round(num(profile?.hraReceived) / 12),
    rent: Math.round(num(profile?.rentPaidMonthly)),
    metro: profile?.cityType === 'METRO',
  };
  const v: Inputs = { ...fromProfile, ...edits };
  const set = (patch: Partial<Inputs>) => setEdits((e) => ({ ...e, ...patch }));

  const result = hraExemption({ basicDa: v.basic * 12, hraReceived: v.hra * 12, rentMonthly: v.rent, metro: v.metro });
  // The saving is old-regime tax with the exemption against tax without it, through the
  // slabs. The summary's taxable income already nets out the saved exemption, so add it
  // back to get income before HRA.
  const beforeHra = summary && summary.grossSalary > 0
    ? summary.oldRegime.taxableIncome + summary.deductions.hraExempt
    : v.basic * 24;
  const saving = deductionSaving(beforeHra, result.exempt);

  const onNew = summary && summary.grossSalary > 0 && summary.electedRegime === 'NEW';
  const who = scoped?.isSelf ? 'You’re' : `${scoped?.firstName ?? 'They'} is`;

  const fields = [
    { key: 'basic' as const, label: 'Basic salary plus DA, a month' },
    { key: 'hra' as const, label: 'HRA received, a month' },
    { key: 'rent' as const, label: 'Rent paid, a month' },
  ];

  return (
    <TaxFrame
      subtitle={<>Tax Centre <span aria-hidden="true">›</span><span className="sr-only">,</span> HRA</>}
      title="HRA calculator"
      controls={<>
        <MemberScopeSelect allowEveryone={false} />
        <Button variant="outline" className="h-11" onClick={() => setTab('overview')}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to Tax Centre
        </Button>
      </>}
    >
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <section data-card="" aria-labelledby="hra-inputs-title" className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-6">
          <CardHead id="hra-inputs-title" title="HRA exemption" sub="Monthly figures from your payslip" />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {fields.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <label htmlFor={`hra-${f.key}`} className="block text-[13px] font-semibold">{f.label}</label>
                <input
                  id={`hra-${f.key}`}
                  inputMode="numeric"
                  // What the user is typing, so the hide-amounts eye leaves it alone.
                  value={unmasked.formatINRWhole(v[f.key])}
                  onChange={(e) => set({ [f.key]: Number(e.target.value.replace(/\D/g, '') || 0) })}
                  className={INPUT}
                />
              </div>
            ))}
            <div className="space-y-1.5">
              <span id="hra-city-label" className="block text-[13px] font-semibold">City</span>
              <Segmented
                labelledBy="hra-city-label"
                value={v.metro ? 'metro' : 'non'}
                onChange={(c) => set({ metro: c === 'metro' })}
                options={[{ value: 'metro', label: 'Metro' }, { value: 'non', label: 'Non-metro' }]}
              />
            </div>
          </div>
          <p className="mt-4 text-[12.5px] leading-snug text-muted-foreground">
            Only Delhi, Mumbai, Kolkata and Chennai count as metros for HRA; everywhere else uses 40% of basic.
            {' '}HRA only lowers tax on the old regime.
            {onNew && <> {who} on the new regime this year, so use this for planning or for a member who rents.</>}
          </p>
        </section>

        <section data-card="" aria-labelledby="hra-exempt-title" className="min-w-0 rounded-3xl border border-border bg-muted/60 p-5 sm:p-6">
          <h2 id="hra-exempt-title" className="text-[13px] text-muted-foreground">Exempt HRA a year</h2>
          <p className="font-display text-[32px] font-semibold tracking-[-0.02em] text-success-ink tabular-nums" aria-live="polite"><Rupees amount={result.exempt} /></p>
          <p className="mt-1 text-[13px] text-muted-foreground">The lowest of these three, for the year:</p>
          <ul className="mt-2 divide-y divide-border">
            {result.limbs.map((l) => {
              const lowest = l.key === result.binding;
              return (
                <li key={l.key} className="flex items-baseline justify-between gap-3 py-2 text-[14px]">
                  <span className="min-w-0">
                    <span className={cn('block', !lowest && 'text-muted-foreground')}>{l.label}</span>
                    {lowest && <span className="block text-xs font-semibold text-success-ink">Lowest — this is exempt</span>}
                  </span>
                  <Rupees amount={l.value} className={lowest ? 'font-semibold' : 'text-muted-foreground'} />
                </li>
              );
            })}
          </ul>
          <dl className="border-t border-border">
            <KV k="Taxable HRA a year"><Rupees amount={result.taxable} /></KV>
            <KV k="Old-regime tax saved"><Rupees amount={saving} className="text-success-ink" /></KV>
          </dl>
          <p className="mt-3 rounded-xl bg-card px-3 py-2.5 text-[12.5px] leading-snug text-muted-foreground">
            {result.needsLandlordPan
              ? 'Rent is over ₹1 lakh a year, so your employer will ask for your landlord’s PAN.'
              : 'Keep rent receipts for your employer.'}
          </p>
        </section>
      </div>
    </TaxFrame>
  );
}
