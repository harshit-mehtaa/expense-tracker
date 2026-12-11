import type { LucideIcon } from 'lucide-react';
import { Heart, ShieldPlus, Car, Home, Plane, Shield, Activity } from 'lucide-react';
import { formatINRWhole, amountsHidden, HIDDEN_AMOUNT } from '@/lib/indianFormat';
import { premiumDueDates, settledDue, type PremiumPolicyLike } from '@/lib/premiumSchedule';

/**
 * How the Insurance page names, colours and summarises a policy. Pure, so the status
 * rules (the part that is easy to get wrong) are unit-tested without rendering.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** A due this close is worth flagging; further out it is just the renewal date. */
export const DUE_SOON_DAYS = 30;

export type CoverGroup = 'life' | 'health' | 'vehicle' | 'home' | 'other';

interface TypeLook {
  group: CoverGroup;
  /** One word for the type: "Asha term", "Car". */
  noun: string;
  icon: LucideIcon;
}

const TYPES: Record<string, TypeLook> = {
  TERM_LIFE: { group: 'life', noun: 'term', icon: Heart },
  ENDOWMENT: { group: 'life', noun: 'endowment', icon: Heart },
  ULIP: { group: 'life', noun: 'ULIP', icon: Heart },
  WHOLE_LIFE: { group: 'life', noun: 'life', icon: Heart },
  HEALTH: { group: 'health', noun: 'health', icon: ShieldPlus },
  SUPER_TOP_UP: { group: 'health', noun: 'top-up', icon: ShieldPlus },
  CRITICAL_ILLNESS: { group: 'health', noun: 'critical illness', icon: ShieldPlus },
  VEHICLE: { group: 'vehicle', noun: 'car', icon: Car },
  HOME: { group: 'home', noun: 'home', icon: Home },
  TRAVEL: { group: 'other', noun: 'travel', icon: Plane },
  PERSONAL_ACCIDENT: { group: 'other', noun: 'accident', icon: Activity },
};

/** Colours per cover group, as in the mock: life violet, health red, vehicle cyan, home amber. */
export const GROUP_LOOK: Record<CoverGroup, { label: string; soft: string; solid: string; dashed: string }> = {
  life: { label: 'Life cover', soft: 'bg-violet/[0.12] text-violet-ink', solid: 'bg-violet', dashed: 'border-violet bg-violet/[0.12]' },
  health: { label: 'Health cover', soft: 'bg-danger/[0.11] text-danger-ink', solid: 'bg-danger', dashed: 'border-danger bg-danger/[0.11]' },
  vehicle: { label: 'Vehicle', soft: 'bg-cyan/[0.12] text-cyan-ink', solid: 'bg-cyan', dashed: 'border-cyan bg-cyan/[0.12]' },
  home: { label: 'Home contents', soft: 'bg-caution/[0.15] text-caution-ink', solid: 'bg-caution', dashed: 'border-caution bg-caution/[0.15]' },
  other: { label: 'Other', soft: 'bg-info/[0.12] text-info-ink', solid: 'bg-info', dashed: 'border-info bg-info/[0.12]' },
};

export function coverGroup(type: string): CoverGroup {
  return TYPES[type]?.group ?? 'other';
}
export function typeNoun(type: string): string {
  return TYPES[type]?.noun ?? 'policy';
}
export function typeIcon(type: string): LucideIcon {
  return TYPES[type]?.icon ?? Shield;
}

/** "₹3 Cr", "₹1.5 Cr", "₹25 lakh", "₹6.4 lakh"; compact gives "₹15L" for the tile splits. */
export function coverAmount(amount: number, compact = false): string {
  const trim = (n: number) => String(Math.round(n * 10) / 10);
  // The shorthand is built here, not by a formatter, so it must honour the eye itself.
  if (amountsHidden()) return `₹${HIDDEN_AMOUNT}`;
  if (amount >= 10_000_000) return `₹${trim(amount / 10_000_000)} Cr`;
  if (amount >= 100_000) return compact ? `₹${trim(amount / 100_000)}L` : `₹${trim(amount / 100_000)} lakh`;
  return `₹${formatINRWhole(amount)}`;
}

const PER_YEAR: Record<string, number> = { MONTHLY: 12, QUARTERLY: 4, HALF_YEARLY: 2, ANNUALLY: 1 };

/** The premium over a year, or null for a single premium, which is paid once and never again. */
export function annualPremium(p: { premiumFrequency: string; premiumAmount: number }): number | null {
  if (p.premiumFrequency === 'SINGLE') return null;
  // An unrecognised frequency is read as yearly, the commonest case.
  return p.premiumAmount * (PER_YEAR[p.premiumFrequency] ?? 1);
}

export function yearlyPremiums(policies: Array<{ premiumFrequency: string; premiumAmount: number }>): number {
  return policies.reduce((s, p) => s + (annualPremium(p) ?? 0), 0);
}

/** A schedule date (UTC midnight) as "18 Dec". */
export function dayMonth(date: Date): string {
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

/** An instant as its IST calendar date at UTC midnight, the form premiumSchedule uses. */
function istDay(value: string | Date): Date {
  const d = new Date(new Date(value).getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

export type StatusKind = 'missed' | 'due' | 'paid' | 'renews' | 'ended';

export interface PolicyStatus {
  kind: StatusKind;
  label: string;
  /** The date the label refers to, if any. */
  date: Date | null;
}

type StatusPolicy = PremiumPolicyLike & { lastPaidDate?: string | null };

/**
 * The one status pill a policy card shows. The API only knows a policy's latest linked
 * payment, so the rules lean on settledDue (payments are made in order):
 * 1. ended: the end date has passed;
 * 2. missed: the latest due on or before today is not covered by that payment;
 * 3. due: the next unpaid due is within DUE_SOON_DAYS;
 * 4. paid: the latest payment fell in the current FY;
 * 5. renews: otherwise, the next due date.
 */
export function policyStatus(policy: StatusPolicy, now: Date): PolicyStatus {
  const today = istDay(now);
  if (policy.endDate && istDay(policy.endDate) < today) return { kind: 'ended', label: 'Ended', date: null };

  const settled = settledDue(policy, policy.lastPaidDate);
  const dues = premiumDueDates(policy, new Date(today.getTime() + 2 * 366 * DAY_MS));
  const past = dues.filter((d) => d <= today);
  const lastPast = past.length ? past[past.length - 1] : null;
  if (lastPast && (!settled || settled < lastPast)) {
    return { kind: 'missed', label: 'No payment linked', date: lastPast };
  }

  // The next due that the latest payment has not already covered (it may have been paid early).
  const next = dues.find((d) => d >= today && (!settled || d > settled)) ?? null;
  if (next && next.getTime() - today.getTime() <= DUE_SOON_DAYS * DAY_MS) {
    return { kind: 'due', label: `Due ${dayMonth(next)}`, date: next };
  }

  if (policy.lastPaidDate) {
    const paid = istDay(policy.lastPaidDate);
    const fyStartYear = today.getUTCMonth() >= 3 ? today.getUTCFullYear() : today.getUTCFullYear() - 1;
    if (paid >= new Date(Date.UTC(fyStartYear, 3, 1))) return { kind: 'paid', label: `Paid ${dayMonth(paid)}`, date: paid };
  }
  if (next) return { kind: 'renews', label: `Renews ${dayMonth(next)}`, date: next };
  return { kind: 'ended', label: 'Ended', date: null };
}

export const STATUS_LOOK: Record<StatusKind, { pill: string; dot: string | null }> = {
  missed: { pill: 'bg-danger/[0.11] text-danger-ink', dot: 'bg-danger' },
  due: { pill: 'bg-warning/[0.14] text-warning-ink', dot: 'bg-warning' },
  paid: { pill: 'bg-success/[0.12] text-success-ink', dot: 'bg-success' },
  renews: { pill: 'bg-track text-muted-foreground', dot: null },
  ended: { pill: 'bg-track text-muted-foreground', dot: null },
};

/** The tax sections a premium counts under; empty means "No tax benefit". */
export function taxChips(p: { is80cEligible: boolean; is80dEligible: boolean }): string[] {
  return [p.is80cEligible && '80C', p.is80dEligible && '80D'].filter((s): s is string => Boolean(s));
}

export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}
