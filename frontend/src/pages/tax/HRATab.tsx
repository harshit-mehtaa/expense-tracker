import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Rupees } from '@/components/investments/parts';
import { MemberScopeSelect, TaxFrame, useTaxTabs } from '@/components/tax/parts';
import { num, profileKey, summaryKey, useTaxPeople, type TaxSummary } from '@/components/tax/useTaxPeople';
import { taxApi } from '@/api/tax';
import { useFY } from '@/contexts/FYContext';
import { unmasked } from '@/lib/indianFormat';
import { deductionSaving, hraExemption } from '@/lib/taxPlanning';
import { cn } from '@/lib/utils';

const SLIDER = 'h-7 w-full cursor-pointer accent-primary';
const FIGURE = 'font-display text-[22px] font-semibold tabular-nums';
/** What the user is dialling in, so the hide-amounts eye leaves it alone; the results stay masked. */
const entered = (n: number) => `₹${unmasked.formatINRWhole(n)}`;

type Inputs = { basic: number; hra: number; rent: number; metro: boolean };

/**
 * HRA calculator: Section 10(13A)'s three-way minimum, live as the sliders move. It
 * starts from the person's saved profile (basic + DA taken as half of gross, the same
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
  // the sliders the person hasn't touched.
  const [edits, setEdits] = useState<Partial<Inputs>>({});
  const fromProfile: Inputs = {
    basic: Math.round(num(profile?.grossSalary) * 0.5),
    hra: Math.round(num(profile?.hraReceived)),
    rent: Math.round(num(profile?.rentPaidMonthly)),
    metro: profile?.cityType === 'METRO',
  };
  const v: Inputs = { ...fromProfile, ...edits };
  const set = (patch: Partial<Inputs>) => setEdits((e) => ({ ...e, ...patch }));

  const result = hraExemption({ basicDa: v.basic, hraReceived: v.hra, rentMonthly: v.rent, metro: v.metro });
  // The saving is old-regime tax with the exemption against tax without it, through the
  // slabs. The summary's taxable income already nets out the saved exemption, so add it
  // back to get income before HRA.
  const beforeHra = summary && summary.grossSalary > 0
    ? summary.oldRegime.taxableIncome + summary.deductions.hraExempt
    : v.basic * 2;
  const saving = deductionSaving(beforeHra, result.exempt);

  const onNew = summary && summary.grossSalary > 0 && summary.electedRegime === 'NEW';
  const who = scoped?.isSelf ? 'You’re' : `${scoped?.firstName ?? 'They'} is`;

  const sliders = [
    { key: 'basic' as const, label: 'Basic salary + DA, per year', max: 50_00_000, step: 10_000 },
    { key: 'hra' as const, label: 'HRA received, per year', max: 25_00_000, step: 10_000 },
    { key: 'rent' as const, label: 'Rent you pay, per month', max: 2_00_000, step: 1_000 },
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
      <p className="flex items-start gap-3 rounded-2xl bg-caution/[0.15] px-4 py-3.5 text-sm text-caution-ink">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          HRA only lowers tax on the old regime.
          {onNew && <> {who} on the new regime this year, so use this for planning or for a member who rents.</>}
        </span>
      </p>

      <div className="flex flex-wrap gap-5">
        <section data-card="" aria-labelledby="hra-inputs-title" className="flex min-w-0 flex-[3_1_420px] flex-col gap-[18px] rounded-3xl border border-border bg-card p-5 sm:p-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="hra-inputs-title" className="eyebrow">Your numbers</h2>
            <span className="text-sm text-muted-foreground">From your salary slip</span>
          </div>
          {sliders.map((s) => (
            <label key={s.key} className="flex flex-col gap-2">
              <span className="flex items-baseline justify-between gap-3">
                <span className="text-[13px] font-semibold text-subtle">{s.label}</span>
                <span className={FIGURE} aria-hidden="true">{entered(v[s.key])}</span>
              </span>
              <input
                type="range"
                min={0}
                // A saved figure above the usual range still fits on the slider.
                max={Math.max(s.max, v[s.key])}
                step={s.step}
                value={v[s.key]}
                aria-valuetext={entered(v[s.key])}
                onChange={(e) => set({ [s.key]: Number(e.target.value) })}
                className={SLIDER}
              />
            </label>
          ))}
          <div className="flex flex-col gap-2">
            <span id="hra-city-label" className="text-[13px] font-semibold text-subtle">Where you live</span>
            <div role="group" aria-labelledby="hra-city-label" className="flex flex-wrap gap-1 self-start rounded-[14px] bg-muted p-1">
              {([false, true] as const).map((metro) => (
                <button
                  key={String(metro)}
                  type="button"
                  aria-pressed={v.metro === metro}
                  onClick={() => set({ metro })}
                  className={cn(
                    'h-10 rounded-[10px] px-4 text-sm font-bold transition-colors',
                    v.metro === metro ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {metro ? 'Metro · Delhi, Mumbai, Kolkata, Chennai' : 'Non-metro · e.g. Pune'}
                </button>
              ))}
            </div>
          </div>
        </section>

        <section data-card="" aria-labelledby="hra-exempt-title" className="flex min-w-0 flex-[2_1_340px] flex-col gap-4 rounded-3xl border border-border bg-card p-5 sm:p-7">
          <h2 id="hra-exempt-title" className="eyebrow">Exempt from tax</h2>
          <p className="font-display text-[40px] font-semibold leading-none tabular-nums" aria-live="polite"><Rupees amount={result.exempt} /></p>
          <p className="text-sm text-muted-foreground">HRA exemption is the lowest of these three:</p>
          <ul className="flex flex-col gap-2">
            {result.limbs.map((l) => {
              const lowest = l.key === result.binding;
              return (
                <li
                  key={l.key}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-[14px] px-4 py-3.5',
                    lowest ? 'bg-success/[0.12] ring-2 ring-inset ring-success' : 'bg-muted',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">{l.label}</span>
                    {lowest && <span className="block text-xs font-semibold text-success-ink">Lowest — this is exempt</span>}
                  </span>
                  <Rupees amount={l.value} className="font-semibold" />
                </li>
              );
            })}
          </ul>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-[14px] bg-muted p-4">
              <p className="text-xs font-semibold text-muted-foreground">Still taxable HRA</p>
              <p className="mt-1 text-lg font-semibold"><Rupees amount={result.taxable} /></p>
            </div>
            <div className="rounded-[14px] bg-muted p-4">
              <p className="text-xs font-semibold text-muted-foreground">Old-regime tax saved</p>
              <p className="mt-1 text-lg font-semibold text-success-ink"><Rupees amount={saving} /></p>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            {result.needsLandlordPan
              ? 'Rent is over ₹1 lakh a year, so your employer will ask for your landlord’s PAN.'
              : 'Keep rent receipts for your employer.'}
          </p>
        </section>
      </div>
    </TaxFrame>
  );
}
