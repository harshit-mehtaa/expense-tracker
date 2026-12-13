import { useQueries } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, Building2, Check, Coins, Globe, PiggyBank, TrendingUp, Lightbulb, type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/EmptyState';
import { TaxFrame, useTaxTabs, type TaxTab } from '@/components/tax/parts';
import { advanceFor, useAdvanceDueDates, usePeopleITR2, usePeopleTax, useTaxPeople } from '@/components/tax/useTaxPeople';
import { taxApi } from '@/api/tax';
import { insuranceApi } from '@/api/insurance';
import { investmentsApi } from '@/api/investments';
import { useFY } from '@/contexts/FYContext';
import type { Policy80D } from '@/lib/taxPlanning';
import { buildTaxInsights, type InsightIcon, type InsightPerson, type InsightTone, type TaxInsight } from '@/lib/taxInsights';
import { cn } from '@/lib/utils';
import type { ForeignAssetSummary } from '@/types/tax';

const ICONS: Record<InsightIcon, LucideIcon> = {
  check: Check, alert: AlertTriangle, gains: TrendingUp, globe: Globe, coins: Coins, building: Building2, piggy: PiggyBank,
};

const TONES: Record<InsightTone, { tile: string; ink: string }> = {
  success: { tile: 'bg-success/[0.12] text-success-ink', ink: 'text-success-ink' },
  caution: { tile: 'bg-caution/[0.15] text-caution-ink', ink: 'text-caution-ink' },
  primary: { tile: 'bg-primary/[0.08] text-primary-text', ink: 'text-primary-text' },
  violet: { tile: 'bg-violet/[0.12] text-violet-ink', ink: 'text-violet-ink' },
  cyan: { tile: 'bg-cyan/[0.12] text-cyan-ink', ink: 'text-cyan-ink' },
};

export default function InsightsTab() {
  const { selectedFY: fy } = useFY();
  const { setTab } = useTaxTabs();
  const navigate = useNavigate();
  const { people } = useTaxPeople();
  const { rows, isLoading } = usePeopleTax(people, fy);
  const dueDates = useAdvanceDueDates(fy);
  const today = new Date();

  const itr2 = usePeopleITR2(people, fy);
  const fa = useQueries({
    queries: people.map((p) => ({
      queryKey: ['fa-summary', fy, p.target],
      queryFn: () => taxApi.getForeignAssetSummary(fy, p.target) as Promise<ForeignAssetSummary>,
    })),
  });
  // Always the person's own id: an admin's unscoped /investments read is family-wide.
  const sgb = useQueries({
    queries: people.map((p) => ({
      queryKey: ['investments', 'every', 'SGB', p.id],
      queryFn: () => investmentsApi.getEvery({ type: 'SGB', targetUserId: p.id }),
    })),
  });
  // Gold bonds recorded on the Gold page instead of as an investment.
  const gold = useQueries({
    queries: people.map((p) => ({
      queryKey: ['investments', 'gold', p.id],
      queryFn: () => investmentsApi.getGold({ targetUserId: p.id }),
    })),
  });
  // Parents' 80D room only exists once a policy for them is on record.
  const cover80D = useQueries({
    queries: people.map((p) => ({
      queryKey: ['insurance', '80d', p.target],
      queryFn: () => insuranceApi.get80D(p.target ? { targetUserId: p.target } : undefined),
      staleTime: 5 * 60 * 1000,
    })),
  });

  const insightPeople: InsightPerson[] = rows.map(({ person, summary, profile }, i) => {
    const advance = advanceFor({ fy, today, dueDates, summary, profile, itr2: itr2[i]?.data });
    const sgbGold = (gold[i]?.data?.holdings ?? [])
      .filter((h) => h.type === 'SGB' && !h.soldAt)
      .reduce((s, h) => s + h.quantityGrams * h.purchasePricePerGram, 0);
    const cg = itr2[i]?.data?.scheduleCG;
    const hp = itr2[i]?.data?.scheduleHP;
    return {
      name: person.firstName,
      isSelf: person.isSelf,
      summary: summary && {
        grossSalary: summary.grossSalary,
        electedRegime: summary.electedRegime,
        oldTax: summary.oldRegime.tax,
        newTax: summary.newRegime.tax,
        oldTaxableIncome: summary.oldRegime.taxableIncome,
        s80C: summary.deductions.s80C,
        s80D: summary.deductions.s80D,
        nps80Ccd1b: summary.deductions.nps80Ccd1b,
      },
      advance: advance?.plan,
      otherIncome: advance?.otherIncome,
      parents80D: ((cover80D[i]?.data?.policies ?? []) as Policy80D[]).some((p) => p.isForParents),
      capitalGains: cg && { stcg: cg.stcg.total, ltcg: cg.ltcg.total, totalTaxableGain: cg.totalTaxableGain },
      foreignAssetCount: fa[i]?.data?.count,
      sgb: {
        investments: (sgb[i]?.data ?? []).reduce((s, inv) => s + Number(inv.investedINR ?? 0), 0),
        gold: sgbGold,
      },
      rentals: (hp?.properties ?? [])
        .filter((p) => p.usage === 'LET_OUT' && p.incomeFromHP > 0)
        .map((p) => ({ propertyName: p.propertyName, income: p.incomeFromHP })),
    };
  });
  const insights = buildTaxInsights(insightPeople);
  const loading = isLoading || itr2.some((q) => q.isLoading);

  const act = (a: TaxInsight['action']) => {
    if (a.to) navigate(a.to);
    else if (a.tab) setTab(a.tab as TaxTab, a.schedule);
  };

  return (
    <TaxFrame subtitle="Tax Centre · what Family Finance noticed this year" title="Tax Centre">
      {loading && insights.length === 0 ? (
        <div data-card="" className="rounded-3xl border border-border bg-card p-7 text-sm text-muted-foreground" aria-busy="true">Looking through this year’s figures…</div>
      ) : insights.length === 0 ? (
        <div data-card="" className="rounded-3xl border border-border bg-card">
          <EmptyState
            icon={Lightbulb}
            title="Nothing to flag yet"
            description="Insights appear once there is a salary, capital gains, foreign assets or rent on record for this year."
          />
        </div>
      ) : (
        <ul className="grid gap-5 md:grid-cols-2">
          {insights.map((ins) => {
            const Icon = ICONS[ins.icon];
            const tone = TONES[ins.tone];
            return (
              <li key={ins.id} data-card="" className="flex min-w-0 flex-col rounded-3xl border border-border bg-card p-5 sm:p-6">
                <div className="flex items-center gap-3">
                  <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', tone.tile)}>
                    <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <p className={cn('text-sm font-bold', tone.ink)}>{ins.kicker}</p>
                </div>
                <h2 className="mt-4 font-display text-lg font-semibold tracking-[-0.01em]">{ins.title}</h2>
                <p className="mt-2 flex-1 text-sm text-muted-foreground">{ins.body}</p>
                <div className="mt-4">
                  <Button variant="outline" className="h-11" onClick={() => act(ins.action)}>{ins.action.label}</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-sm text-muted-foreground">Estimates from the data in Family Finance. Check with your CA before acting on them.</p>
    </TaxFrame>
  );
}
