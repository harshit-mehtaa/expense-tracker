import {
  Briefcase, Building2, Car, Gem, GraduationCap, Home, Landmark, Wallet, type LucideIcon,
} from 'lucide-react';
import type { Loan } from '@/api/loans';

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
