import type { CSSProperties } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Pill } from '@/components/shared/Pill';
import type { BudgetActualItem } from '@/hooks/useBudgetsVsActuals';
import { chartDelay } from '@/lib/chartUtils';
import { monthName } from '@/lib/homeMetrics';
import { firstName } from '@/lib/memberAvatar';
import { cn } from '@/lib/utils';
import { Amount, CardLink, HomeCard } from './homeParts';

/** One category's monthly envelope, summed over every member's budget for it. */
export interface Envelope {
  key: string;
  name: string;
  color: string | null;
  spent: number;
  budget: number;
}

/**
 * What one budget counts as spent: its actual, but never below nothing. A month whose
 * refunds outweigh its spending in a category has spent nothing of that budget; letting it
 * go negative would shrink the ring and stop the members' parts adding up to it.
 */
const spentOn = (b: BudgetActualItem): number => Math.max(0, Number(b.actual));

/** Monthly budgets folded by category (a family view holds one per member). */
export function monthlyEnvelopes(items: BudgetActualItem[]): Envelope[] {
  const by = new Map<string, Envelope>();
  for (const b of items) {
    if (b.period !== 'MONTHLY') continue;
    const e = by.get(b.categoryId) ?? { key: b.categoryId, name: b.category.name, color: b.category.color, spent: 0, budget: 0 };
    e.spent += spentOn(b);
    e.budget += Number(b.amount);
    by.set(b.categoryId, e);
  }
  return [...by.values()];
}

/**
 * What the ring paces: spending in the categories with a monthly budget, against those
 * budgets. Only what the envelopes hold, so the ring and the list agree, and EMIs, SIPs
 * or anything else without a budget never count against one. Quarterly and yearly
 * budgets stay out: their spending is for their whole period, not this month's share.
 */
export function envelopeTotals(envelopes: Envelope[]): { spent: number; budget: number } {
  return envelopes.reduce((t, e) => ({ spent: t.spent + e.spent, budget: t.budget + e.budget }), { spent: 0, budget: 0 });
}

const NEUTRAL = 'hsl(var(--muted-foreground))';

/**
 * Each member's part of the ring's spending: the spending against their own monthly
 * budgets, in the family's member order, leaving out members with none. Budgets of
 * people no longer in the family (deactivated) go under Others, so the parts still add
 * up to the ring.
 */
export function budgetedSpendBy(
  items: BudgetActualItem[],
  members: Array<{ id: string; name: string; colorTag?: string | null }>,
): Array<{ id: string; name: string; color: string; amount: number }> {
  const byUser = new Map<string, number>();
  for (const b of items) {
    if (b.period !== 'MONTHLY') continue;
    byUser.set(b.userId, (byUser.get(b.userId) ?? 0) + spentOn(b));
  }
  const known = new Set(members.map((m) => m.id));
  const others = [...byUser].filter(([id]) => !known.has(id)).reduce((t, [, v]) => t + v, 0);
  return [
    ...members.map((m) => ({ id: m.id, name: firstName(m.name), color: m.colorTag ?? NEUTRAL, amount: byUser.get(m.id) ?? 0 })),
    { id: 'others', name: 'Others', color: NEUTRAL, amount: others },
  ].filter((p) => p.amount > 0);
}

/** Ring of the month's budget spent, with a tick where an even pace would be today. */
function Ring({ spent, budget, pace }: { spent: number; budget: number; pace: number }) {
  const r = 56;
  const c = 2 * Math.PI * r;
  const frac = Math.min(Math.max(spent / budget, 0), 1);
  const over = spent > budget;
  const ang = (pace * 360 - 90) * (Math.PI / 180);
  const p1 = [70 + (r - 10) * Math.cos(ang), 70 + (r - 10) * Math.sin(ang)];
  const p2 = [70 + (r + 10) * Math.cos(ang), 70 + (r + 10) * Math.sin(ang)];
  return (
    <svg viewBox="0 0 140 140" width={136} height={136} aria-hidden="true">
      <circle cx="70" cy="70" r={r} fill="none" strokeWidth="14" className="stroke-track" />
      <circle
        cx="70" cy="70" r={r} fill="none" strokeWidth="14" strokeLinecap="round"
        className={cn('chart-ring-sweep transition-[stroke-dasharray] duration-300 ease-out', over ? 'stroke-danger' : 'stroke-primary')}
        strokeDasharray={`${frac * c} ${c}`} transform="rotate(-90 70 70)"
        style={{ '--ring-sweep': `${frac * c}` } as CSSProperties}
      />
      <line x1={p1[0]} y1={p1[1]} x2={p2[0]} y2={p2[1]} strokeWidth="2.5" strokeLinecap="round" className="stroke-foreground" data-testid="pace-tick" />
    </svg>
  );
}

export function BudgetCard({
  monthIndex, spent, budget, left, perDay, daysLeft, day, daysInMonth, scopeLabel,
  envelopes, spentBy, lastMonthOver,
}: {
  monthIndex: number;
  spent: number;
  budget: number;
  left: number;
  perDay: number;
  daysLeft: number;
  day: number;
  daysInMonth: number;
  scopeLabel: string;
  envelopes: Envelope[];
  /** Family-wide admin only: each member's spending this month. */
  spentBy: Array<{ id: string; name: string; color: string; amount: number }> | null;
  /** Last month's envelopes that went over, and by how much in all. */
  lastMonthOver: { monthIndex: number; names: string[]; by: number } | null;
}) {
  const month = monthName(monthIndex);
  const pace = day / daysInMonth;
  const onPace = spent / budget <= pace;
  const top = [...envelopes].sort((a, b) => b.spent - a.spent).slice(0, 4);
  const spentByTotal = (spentBy ?? []).reduce((s, p) => s + p.amount, 0);
  return (
    <HomeCard labelledBy="home-month" className="flex flex-col xl:col-span-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="home-month" className="font-display text-[18px] font-semibold leading-tight tracking-[-0.01em]">{month} budget</h2>
          <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{scopeLabel}</p>
        </div>
        <CardLink to="/budgets">Budgets</CardLink>
      </div>
      <div className="mt-4 flex items-center gap-5">
        <div className="relative shrink-0" role="img" aria-label={`${Math.round((spent / budget) * 100)}% of the ${month} budget spent by day ${day} of ${daysInMonth}`}>
          <Ring spent={spent} budget={budget} pace={pace} />
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="font-display text-[19px] font-semibold leading-none tracking-[-0.01em]"><Amount v={spent} short /></span>
            <span className="mt-1 text-[12px] text-muted-foreground">of <Amount v={budget} short /></span>
          </div>
        </div>
        <div className="min-w-0 space-y-2.5">
          <div>
            <p className="text-[12.5px] text-muted-foreground">Left to spend</p>
            <p className="font-display text-[24px] font-semibold leading-tight tracking-[-0.015em]"><Amount v={left} /></p>
          </div>
          <p className="text-[13px] leading-snug text-muted-foreground">
            <Amount v={perDay} className="font-medium text-foreground" /> a day for the remaining {daysLeft} {daysLeft === 1 ? 'day' : 'days'}
          </p>
          {onPace
            ? <Pill tone="green"><Check className="h-[13px] w-[13px]" aria-hidden="true" />On pace</Pill>
            : <Pill tone="red"><AlertTriangle className="h-[13px] w-[13px]" aria-hidden="true" />Ahead of pace</Pill>}
        </div>
      </div>
      <p className="mt-3 text-[12px] text-muted-foreground">Pace marker: day {day} of {daysInMonth}</p>

      {top.length > 0 && (
        <ul className="mt-5 space-y-3.5" aria-label="Biggest envelopes this month">
          {top.map((e, i) => {
            const f = e.budget > 0 ? e.spent / e.budget : 0;
            return (
              <li key={e.key}>
                <div className="flex items-baseline justify-between gap-3 text-[13.5px]">
                  <span className="truncate font-medium">{e.name}</span>
                  <span className="whitespace-nowrap text-muted-foreground"><Amount v={e.spent} className="font-medium text-foreground" /> of <Amount v={e.budget} /></span>
                </div>
                <div className="mt-1.5 h-[5px] overflow-hidden rounded-full bg-track">
                  <div
                    className={cn('chart-bar-x h-full rounded-full transition-[width] duration-300 ease-out', f > 1 ? 'bg-danger' : !e.color && 'bg-primary')}
                    style={{ ...chartDelay(i, 45), width: `${Math.min(Math.max(f, 0), 1) * 100}%`, ...(f <= 1 && e.color ? { backgroundColor: e.color } : {}) }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {spentBy && spentByTotal > 0 && (
        <div className="mt-5">
          <p className="text-[12.5px] text-muted-foreground">Budgeted spending by</p>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full" aria-hidden="true">
            <div className="chart-bar-x flex h-full w-full gap-[2px]">
              {spentBy.map((p) => (
                <div key={p.id} className="h-full" style={{ width: `${(p.amount / spentByTotal) * 100}%`, backgroundColor: p.color }} />
              ))}
            </div>
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
            {spentBy.map((p) => (
              <li key={p.id} className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} aria-hidden="true" />
                <span className="text-muted-foreground">{p.name}</span>
                <Amount v={p.amount} className="font-medium" />
              </li>
            ))}
          </ul>
        </div>
      )}

      {lastMonthOver && (
        <Link
          to="/budgets"
          className="mt-5 flex items-start gap-2.5 rounded-2xl bg-danger/10 px-3.5 py-3 text-[13px] leading-snug text-danger-ink hover:bg-danger/15 xl:mt-auto"
        >
          <AlertTriangle className="mt-px h-[17px] w-[17px] shrink-0" aria-hidden="true" />
          <span>
            {monthName(lastMonthOver.monthIndex)}: {joinAnd(lastMonthOver.names)} exceeded budget by{' '}
            <Amount v={lastMonthOver.by} className="font-semibold" />.
          </span>
        </Link>
      )}
    </HomeCard>
  );
}

/** "Food", "Food and Fuel", "Food, Fuel and Rent". */
export function joinAnd(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
