/**
 * The Insights tab's cards. Each one is generated only from data the app holds — a card
 * that would need a guess is left out rather than shown with an invented figure.
 */
import { formatINRWhole } from './indianFormat';
import {
  type AdvanceTaxPlan, DEDUCTION_LIMITS, deductionSaving, interestAvoided,
} from './taxPlanning';
import { listNames } from './taxCalendar';

export type InsightTone = 'success' | 'caution' | 'primary' | 'violet' | 'cyan';
export type InsightIcon = 'check' | 'alert' | 'gains' | 'globe' | 'coins' | 'building' | 'piggy';

export interface TaxInsight {
  id: string;
  tone: InsightTone;
  icon: InsightIcon;
  kicker: string;
  title: string;
  body: string;
  /** A Tax Centre tab (with an ITR-2 schedule to open at), or another page. */
  action: { label: string; tab?: string; schedule?: string; to?: string };
}

export interface InsightPerson {
  name: string;
  isSelf: boolean;
  summary?: {
    grossSalary: number;
    electedRegime: 'OLD' | 'NEW';
    oldTax: number;
    newTax: number;
    oldTaxableIncome: number;
    s80C: number;
    s80D: number;
    nps80Ccd1b: number;
  };
  advance?: AdvanceTaxPlan;
  capitalGains?: { stcg: number; ltcg: number; totalTaxableGain: number };
  foreignAssetCount?: number;
  /** Purchase value of sovereign gold bonds still held, by where they're recorded. */
  sgb?: { investments: number; gold: number };
  /** Whether a health policy for parents is marked for 80D, which opens their ₹25,000. */
  parents80D?: boolean;
  /** Kinds of non-salary income on record, for the advance-tax prompt. */
  otherIncome?: string[];
  /** Let-out properties with positive income from house property. */
  rentals?: { propertyName: string; income: number }[];
}

const rupees = (n: number) => `₹${formatINRWhole(n)}`;

/** "You've" / "Ravi has", "your" / "Ravi's" — the cards speak to the reader about themselves. */
function voice(p: InsightPerson) {
  return p.isSelf
    ? { has: 'You’ve', holds: 'You hold', possessive: 'your', is: 'You’re' }
    : { has: `${p.name} has`, holds: `${p.name} holds`, possessive: `${p.name}’s`, is: `${p.name} is` };
}

export function buildTaxInsights(people: InsightPerson[]): TaxInsight[] {
  const out: TaxInsight[] = [];
  const earners = people.filter((p) => p.summary && p.summary.grossSalary > 0);

  // 1. Regime choice: praise when everyone is on the cheaper one, otherwise one card per switch.
  const better = (s: NonNullable<InsightPerson['summary']>) => (s.oldTax <= s.newTax ? 'OLD' : 'NEW');
  const onBetter = earners.filter((p) => p.summary!.oldTax === p.summary!.newTax || p.summary!.electedRegime === better(p.summary!));
  const offBetter = earners.filter((p) => !onBetter.includes(p));
  if (earners.length > 0 && offBetter.length === 0) {
    const saved = Math.round(earners.reduce((s, p) => s + Math.abs(p.summary!.oldTax - p.summary!.newTax), 0));
    const regimes = new Set(earners.map((p) => better(p.summary!)));
    const which = regimes.size === 1 ? `The ${[...regimes][0] === 'NEW' ? 'new' : 'old'} regime` : 'The regime each one picked';
    out.push({
      id: 'regime',
      tone: 'success',
      icon: 'check',
      kicker: saved > 0 ? `Saves ${rupees(saved)}` : 'No difference this year',
      title: earners.length > 1 ? 'Every earner is on the better regime' : `${voice(earners[0]).is} on the better regime`,
      body: `${which} costs less for ${listNames(earners.map((p) => (p.isSelf ? 'you' : p.name)))}, with the deductions on record.`,
      action: { label: 'See comparison', tab: 'overview' },
    });
  }
  for (const p of offBetter) {
    const s = p.summary!;
    const target = better(s) === 'NEW' ? 'new' : 'old';
    out.push({
      id: `regime-${p.name}`,
      tone: 'caution',
      icon: 'alert',
      kicker: `Could save ${rupees(Math.abs(s.oldTax - s.newTax))}`,
      title: `Switch ${p.isSelf ? 'to' : `${p.name} to`} the ${target} regime`,
      body: `${p.isSelf ? 'Your' : `${p.name}’s`} profile is set to the ${target === 'new' ? 'old' : 'new'} regime, which costs ${rupees(Math.abs(s.oldTax - s.newTax))} more this year with the deductions on record.`,
      action: { label: 'See comparison', tab: 'overview' },
    });
  }

  // 2. The next advance-tax instalment, for whoever owes one — or, when tax on salary
  // alone is all there is and other income exists, a prompt for the year's total.
  for (const p of people) {
    const plan = p.advance;
    if (plan?.partial && !plan.needed) {
      const v = voice(p);
      const hasOtherIncome = (p.otherIncome?.length ?? 0) > 0;
      const body = hasOtherIncome
        ? `${p.isSelf ? 'You have' : `${p.name} has`} ${listNames(p.otherIncome!)} this year, and the plan here only covers salary. Advance tax is due once the year’s tax beyond TDS reaches ₹10,000.`
        : `${v.has} ${rupees(plan.advancePaid)} of advance tax on record, with no expected total tax entered yet. Enter the expected tax to track quarterly instalments.`;
      out.push({
        id: `advance-unknown-${p.name}`,
        tone: 'caution',
        icon: 'alert',
        kicker: 'Advance tax not worked out',
        title: `Enter ${v.possessive} expected tax for the year`,
        body,
        action: { label: 'Enter expected tax', tab: 'overview' },
      });
      continue;
    }
    const next = plan?.needed && plan.instalments.find((i) => i.status === 'due' || i.status === 'overdue');
    if (!plan || !next) continue;
    const covers = Math.max(next.cumulativeAmount - plan.advancePaid, 0);
    const date = next.dueDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    const who = p.isSelf ? '' : ` · ${p.name}`;
    out.push({
      id: `advance-${p.name}`,
      tone: 'caution',
      icon: 'alert',
      kicker: `Avoids about ${rupees(interestAvoided(next, plan.advancePaid))} interest`,
      title: next.status === 'overdue'
        ? `${next.key} advance tax is past due${who}`
        : `Pay ${next.key} advance tax by ${date}${who}`,
      body: `Missing it adds 1% a month on the shortfall (section 234C). ${rupees(covers)} covers it.`,
      action: { label: 'See advance tax', tab: 'overview' },
    });
  }

  for (const p of people) {
    const v = voice(p);
    const cg = p.capitalGains;
    if (cg && cg.totalTaxableGain > 0) {
      out.push({
        id: `cg-${p.name}`,
        tone: 'violet',
        icon: 'gains',
        kicker: `${rupees(cg.totalTaxableGain)} taxable gains`,
        title: 'Capital gains booked this year',
        body: `${v.has} booked ${rupees(cg.ltcg)} of long-term and ${rupees(cg.stcg)} of short-term gains. They are taxed apart from salary, at the rates in Schedule CG.`,
        action: { label: 'See Schedule CG', tab: 'itr2', schedule: 'cg' },
      });
    }
    if ((p.foreignAssetCount ?? 0) > 0) {
      out.push({
        id: `fa-${p.name}`,
        tone: 'primary',
        icon: 'globe',
        kicker: 'Must file Schedule FA',
        title: `${v.holds} foreign assets`,
        body: 'Foreign assets must be reported even if no tax is due. Missing them can mean a penalty under the black money law.',
        action: { label: 'See Schedule FA', tab: 'itr2', schedule: 'fa' },
      });
    }
    // Gold bonds can be recorded as an investment or as a gold holding; each card links
    // to the page that holds them.
    const sgbSources = [
      { key: 'investments', value: p.sgb?.investments ?? 0, action: { label: 'Open Investments', to: '/investments' } },
      { key: 'gold', value: p.sgb?.gold ?? 0, action: { label: 'Open Gold', to: '/assets?tab=gold' } },
    ];
    for (const src of sgbSources) {
      if (src.value <= 0) continue;
      out.push({
        id: `sgb-${src.key}-${p.name}`,
        tone: 'caution',
        icon: 'coins',
        // SGBs pay a fixed 2.5% a year on the issue price; the purchase value stands in for it.
        kicker: `Taxable about ${rupees(Math.round(src.value * 0.025))}`,
        title: 'Gold bond interest is income',
        body: `Sovereign gold bond interest is taxed at ${v.possessive} slab rate each year, even though the gain at maturity is tax-free. It belongs in Schedule OS.`,
        action: src.action,
      });
    }
    for (const r of p.rentals ?? []) {
      out.push({
        id: `rent-${p.name}-${r.propertyName}`,
        tone: 'cyan',
        icon: 'building',
        kicker: `Taxable ${rupees(r.income)}`,
        title: `Rent from ${r.propertyName} is income`,
        body: `Rent minus municipal tax and the 30% standard deduction goes into ${v.possessive} return under Schedule HP.`,
        action: { label: 'Open Real estate', to: '/assets?tab=real-estate' },
      });
    }
  }

  // 3. Old-regime room left, priced by re-running the slabs without it — a flat marginal
  // rate overstates the saving when the room crosses a slab boundary.
  for (const p of earners) {
    const s = p.summary!;
    if (s.electedRegime !== 'OLD' || s.oldTax <= 0) continue;
    // Parents' ₹25,000 only counts once a policy for them is on record.
    const limit80D = p.parents80D ? DEDUCTION_LIMITS.s80D : DEDUCTION_LIMITS.s80D / 2;
    const room = [
      { label: '80C', left: DEDUCTION_LIMITS.s80C - s.s80C },
      { label: '80D', left: limit80D - s.s80D },
      { label: '80CCD(1B)', left: DEDUCTION_LIMITS.s80CCD1B - s.nps80Ccd1b },
    ].filter((r) => r.left > 0);
    const total = room.reduce((sum, r) => sum + r.left, 0);
    const saves = deductionSaving(s.oldTaxableIncome, total);
    if (room.length === 0 || saves <= 0) continue;
    out.push({
      id: `room-${p.name}`,
      tone: 'success',
      icon: 'piggy',
      kicker: `Saves up to ${rupees(saves)}`,
      title: `Room left in ${p.isSelf ? 'your' : `${p.name}’s`} deductions`,
      body: `${listNames(room.map((r) => `${r.label} ${rupees(r.left)}`))} unused. Filling it before 31 March saves about ${rupees(saves)} under the old regime.`,
      action: { label: 'See deductions', tab: 'deductions' },
    });
  }

  return out;
}
