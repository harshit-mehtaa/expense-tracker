import {
  Briefcase, Building2, Car, Gem, GraduationCap, Home, Landmark, Wallet, type LucideIcon,
} from 'lucide-react';
import type {
  Loan, LoanRateType, RateBenchmark, RateChangeAdjust, RateChangeReason, RateResetRule,
} from '@/api/loans';
import { monthYear } from '@/lib/loanMaths';

/** Full names, for the form's type picker and the detail card's title. */
export const LOAN_TYPES: Record<string, string> = {
  HOME: 'Home Loan', AUTO: 'Car Loan', PERSONAL: 'Personal Loan',
  EDUCATION: 'Education Loan', GOLD: 'Gold Loan', LAP: 'Loan Against Property',
  BUSINESS: 'Business Loan', OTHER: 'Other',
};

interface LoanTypeLook {
  /** The table's type pill. */
  pill: string;
  /** The word in a loan's name: "SBI home loan", "HDFC car loan". */
  noun: string;
  icon: LucideIcon;
  /** Icon tile and pill background with its ink. */
  soft: string;
  /** The pill's dot and the paid-off bar. */
  solid: string;
}

/**
 * One hue per loan type, as the reskin draws them: home blue, car cyan. Kept here
 * rather than in lib/chipColors because the bar, the dot and the icon tile all have to
 * agree, and AUTO there is orange, the colour this page uses for interest.
 */
const LOOKS: Record<string, LoanTypeLook> = {
  HOME: { noun: 'home', pill: 'Home', icon: Home, soft: 'bg-info/[0.12] text-info-ink', solid: 'bg-info' },
  AUTO: { noun: 'car', pill: 'Auto', icon: Car, soft: 'bg-cyan/[0.12] text-cyan-ink', solid: 'bg-cyan' },
  PERSONAL: { noun: 'personal', pill: 'Personal', icon: Wallet, soft: 'bg-violet/[0.12] text-violet-ink', solid: 'bg-violet' },
  EDUCATION: { noun: 'education', pill: 'Education', icon: GraduationCap, soft: 'bg-success/[0.12] text-success-ink', solid: 'bg-success' },
  GOLD: { noun: 'gold', pill: 'Gold', icon: Gem, soft: 'bg-caution/[0.15] text-caution-ink', solid: 'bg-caution' },
  LAP: { noun: 'property', pill: 'Property', icon: Building2, soft: 'bg-pink/[0.12] text-pink-ink', solid: 'bg-pink' },
  BUSINESS: { noun: 'business', pill: 'Business', icon: Briefcase, soft: 'bg-danger/[0.11] text-danger-ink', solid: 'bg-danger' },
  OTHER: { noun: '', pill: 'Other', icon: Landmark, soft: 'bg-muted text-foreground', solid: 'bg-muted-foreground' },
};

export function loanLook(type: string): LoanTypeLook {
  return LOOKS[type] ?? LOOKS.OTHER;
}

/** "SBI" → "SBI home loan"; a lender name that already says "loan" is left alone. */
export function loanName(loan: Pick<Loan, 'lenderName' | 'loanType'>): string {
  if (/loan/i.test(loan.lenderName)) return loan.lenderName;
  const noun = loanLook(loan.loanType).noun;
  return `${loan.lenderName} ${noun ? `${noun} ` : ''}loan`;
}

/** "Home loan · SBI", the detail card's title. */
export function loanTitle(loan: Pick<Loan, 'lenderName' | 'loanType'>): string {
  const type = LOAN_TYPES[loan.loanType] ?? loan.loanType;
  return `${type.charAt(0)}${type.slice(1).toLowerCase()} · ${loan.lenderName}`;
}

const firstName = (name?: string) => (name ?? '').trim().split(/\s+/)[0] ?? '';

/**
 * Who holds the loan: "Ravi & Asha". With `shares`, each name carries its stake
 * ("Ravi 60% & Asha 40%") — shown on the detail card, where a co-borrower needs to see
 * what part of the loan this view counts.
 */
export function ownersLabel(loan: Pick<Loan, 'owners' | 'userName'>, shares = false): string {
  const owners = (loan.owners ?? []).filter((o) => o.userName);
  if (owners.length === 0) return firstName(loan.userName);
  const names = owners.map((o) => {
    const name = firstName(o.userName);
    return shares && owners.length > 1 ? `${name} ${Number(o.sharePercent)}%` : name;
  });
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

/** "Flat 3B · Ravi & Asha": what secures the loan and who holds it. */
export function loanSubline(loan: Loan, shares = false): string {
  const owners = ownersLabel(loan, shares);
  const coBorrowers = shares && (loan.owners?.length ?? 0) > 1 ? `${owners}, co-borrowers` : owners;
  return [loan.asset?.name, coBorrowers].filter(Boolean).join(' · ');
}

/** The first EMI: stored, or one month after disbursement as every older loan assumes. */
export function firstEmiOf(loan: Pick<Loan, 'firstEmiDate' | 'disbursementDate'>): Date {
  if (loan.firstEmiDate) return localDay(loan.firstEmiDate);
  const d = localDay(loan.disbursementDate);
  return new Date(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** A stored timestamp as the local calendar day it names. */
export function localDay(value: string): Date {
  const d = new Date(value);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export const RATE_TYPE_LABELS: Record<LoanRateType, string> = {
  FIXED: 'Fixed',
  FLOATING: 'Floating',
  FIXED_THEN_FLOATING: 'Fixed, then floating',
};

/** REPO is the external benchmark (EBLR) most floating home loans follow. */
export const BENCHMARK_LABELS: Record<RateBenchmark, string> = {
  REPO: 'Repo rate (EBLR)',
  MCLR: 'Bank’s MCLR',
  TBILL: 'T-bill rate',
  OTHER: 'Something else',
};

/** The benchmark's short name, for "Repo + 2.75%". */
const BENCHMARK_SHORT: Record<RateBenchmark, string> = {
  REPO: 'Repo', MCLR: 'MCLR', TBILL: 'T-bill', OTHER: 'Benchmark',
};

export const RESET_LABELS: Record<RateResetRule, string> = {
  ON_BENCHMARK_CHANGE: 'When the benchmark changes',
  QUARTERLY: 'Every 3 months',
  HALF_YEARLY: 'Every 6 months',
  YEARLY: 'Every year',
};

export const ADJUST_LABELS: Record<RateChangeAdjust, string> = {
  KEEP_EMI: 'Keep EMI, change end date',
  KEEP_TENURE: 'Keep end date, change EMI',
};

export const RATE_CHANGE_REASONS: Record<RateChangeReason, string> = {
  BENCHMARK_CHANGED: 'Benchmark (repo) rate changed',
  SPREAD_CHANGED: 'Bank changed its margin',
  FIXED_PERIOD_ENDED: 'Fixed period ended',
  BANK_RESET: 'Bank reset the rate',
  OTHER: 'Something else',
};

/** "Floating · repo-linked", "Fixed till Dec 2029": the rate's terms in a chip. Null when
 *  the loan predates rate types (it was never asked). */
export function rateTypeChip(loan: Pick<Loan, 'rateType' | 'rateBenchmark' | 'fixedUntil'>): string | null {
  if (!loan.rateType) return null;
  if (loan.rateType === 'FIXED') return 'Fixed';
  if (loan.rateType === 'FIXED_THEN_FLOATING') {
    return loan.fixedUntil ? `Fixed till ${monthYear(localDay(loan.fixedUntil))}` : 'Fixed, then floating';
  }
  return loan.rateBenchmark && loan.rateBenchmark !== 'OTHER'
    ? `Floating · ${BENCHMARK_SHORT[loan.rateBenchmark].toLowerCase()}-linked`
    : 'Floating';
}

/** "Repo + 2.75%", when the loan names both its benchmark and the bank's margin. */
export function spreadChip(loan: Pick<Loan, 'rateBenchmark' | 'rateSpread'>): string | null {
  if (!loan.rateBenchmark || loan.rateSpread == null) return null;
  return `${BENCHMARK_SHORT[loan.rateBenchmark]} + ${Number(loan.rateSpread).toFixed(2)}%`;
}

/** The change waiting to take effect, if any (at most one per loan). */
export const pendingRateChange = (loan: Pick<Loan, 'rateChanges'>) =>
  loan.rateChanges?.find((c) => !c.appliedAt && !c.failedReason);

/** Changes that could not be applied, until dismissed. */
export const failedRateChanges = (loan: Pick<Loan, 'rateChanges'>) =>
  (loan.rateChanges ?? []).filter((c) => !c.appliedAt && c.failedReason);
