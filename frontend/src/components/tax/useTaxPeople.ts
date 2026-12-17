import { useQueries, useQuery } from '@tanstack/react-query';
import { useAuth } from '@/contexts/AuthContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { taxApi } from '@/api/tax';
import { personAdvancePlan } from '@/lib/taxPlanning';
import type { ITR2Summary } from '@/types/tax';

/**
 * Whose tax a Tax Centre tab shows.
 *
 * A tax return is one person's, so /tax/summary answers for one person at a time. For
 * the whole-family view an admin's tabs ask once per member (targetUserId); a member, or
 * an admin who picked someone, gets one person.
 *
 * `target` is what goes on the wire and in query keys: undefined for the signed-in
 * user's own data (the shape every older key used, so caches stay shared), the member's
 * id otherwise.
 */
export interface TaxPerson {
  id: string;
  name: string;
  firstName: string;
  colorTag?: string | null;
  target?: string;
  isSelf: boolean;
}

export interface TaxSummary {
  fy: string;
  grossSalary: number;
  deductions: {
    standardDeduction: number;
    hraExempt: number;
    s80C: number;
    s80D: number;
    s80E: number;
    s80G: number;
    section24B: number;
    nps80Ccd1b: number;
    other: number;
  };
  oldRegime: { taxableIncome: number; tax: number; taxAfterPaid: number; refund: number };
  newRegime: { taxableIncome: number; tax: number; taxAfterPaid: number; refund: number };
  taxPaid: number;
  advanceTax?: { manual: number; linked: number; effective: number };
  electedRegime: 'OLD' | 'NEW';
  recommendedRegime: 'OLD' | 'NEW';
  savings: number;
}

/** Reconciled advance tax paid: prefers the server summary (which includes linked bank
 *  transactions even with no TaxProfile row), falling back to the raw profile column. */
export function effectiveAdvancePaid(
  summary?: Pick<TaxSummary, 'advanceTax'> | null,
  profile?: Record<string, unknown> | null,
): number {
  if (summary?.advanceTax) return summary.advanceTax.effective;
  return num(profile?.taxPaidAdvance);
}

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export function useTaxPeople() {
  const { user } = useAuth();
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const familyWide = isAdmin && !viewUserId;

  const toPerson = (id: string, name: string, colorTag?: string | null): TaxPerson => {
    const isSelf = id === user?.id;
    return { id, name, firstName: first(name), colorTag, isSelf, target: isSelf ? undefined : id };
  };

  // The one person a per-person tab shows: the picked member, else the signed-in user.
  const scopedId = (isAdmin && viewUserId) || user?.id;
  const scopedMember = members.find((m) => m.id === scopedId);
  const scoped: TaxPerson | undefined = scopedId
    ? toPerson(scopedId, scopedMember?.name ?? (scopedId === user?.id ? user?.name ?? 'You' : 'Member'), scopedMember?.colorTag ?? (scopedId === user?.id ? user?.colorTag : null))
    : undefined;

  // Signed-in user first, so "you" leads a family list.
  const everyone = members
    .map((m) => toPerson(m.id, m.name, m.colorTag))
    .sort((a, b) => Number(b.isSelf) - Number(a.isSelf));
  const people: TaxPerson[] = familyWide ? everyone : scoped ? [scoped] : [];

  return { people, scoped, familyWide, isAdmin };
}

export const summaryKey = (fy: string, target?: string) => ['tax-summary', fy, target] as const;
export const profileKey = (fy: string, target?: string) => ['tax-profile', fy, target] as const;

/** Each person's summary and profile for a year, in `people` order. */
export function usePeopleTax(people: TaxPerson[], fy: string, enabled = true) {
  const summaries = useQueries({
    queries: people.map((p) => ({
      queryKey: summaryKey(fy, p.target),
      queryFn: () => taxApi.getSummary(fy, p.target) as Promise<TaxSummary>,
      enabled,
    })),
  });
  const profiles = useQueries({
    queries: people.map((p) => ({
      queryKey: profileKey(fy, p.target),
      queryFn: () => taxApi.getProfile(fy, p.target),
      enabled,
    })),
  });
  const rows = people.map((person, i) => ({
    person,
    summary: summaries[i]?.data as TaxSummary | undefined,
    profile: profiles[i]?.data as Record<string, unknown> | null | undefined,
  }));
  const isLoading = summaries.some((q) => q.isLoading) || profiles.some((q) => q.isLoading);
  // A failed summary must not read as "no salary on record".
  const isError = summaries.some((q) => q.isError);
  return { rows, isLoading, isError };
}

/** The seeded advance-tax due dates for a year (not per person), keyed by cumulative %. */
export function useAdvanceDueDates(fy: string) {
  const { data = [] } = useQuery({
    queryKey: ['advance-tax', fy],
    queryFn: () => taxApi.getAdvanceTaxCalendar(fy),
  });
  const byPct: Record<number, string> = {};
  for (const e of data as { percentageDue: number; dueDate: string }[]) byPct[e.percentageDue] = e.dueDate;
  return byPct;
}

/** A profile money field (Decimal string or number) as a number; blank is 0. */
export const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Each person's ITR-2 summary for a year, in `people` order (shared key with the ITR-2 tab). */
export function usePeopleITR2(people: TaxPerson[], fy: string) {
  return useQueries({
    queries: people.map((p) => ({
      queryKey: ['itr2-summary', fy, p.target],
      queryFn: () => taxApi.getITR2Summary(fy, p.target) as Promise<ITR2Summary>,
    })),
  });
}

/** Non-salary income on record, in words: what the summary's salary-only tax leaves out. */
export function otherIncomeKinds(itr2?: ITR2Summary | null): string[] {
  if (!itr2) return [];
  const kinds: string[] = [];
  if (itr2.scheduleCG.totalTaxableGain > 0) kinds.push('capital gains');
  if (itr2.scheduleOS.grossTotal > 0) kinds.push('interest and dividends');
  if (itr2.scheduleHP.totalHPIncome > 0) kinds.push('rent');
  return kinds;
}

/**
 * One person's advance-tax plan, the same way on every tab. The summary's tax is on
 * salary only, so the plan uses the person's own estimate of the year's tax when they
 * entered one; otherwise it is salary-only and marked partial when other income exists.
 * Null for someone with no salary, no other income and no estimate.
 */
export function advanceFor(opts: {
  fy: string;
  today: Date;
  dueDates?: Record<number, string>;
  summary?: TaxSummary;
  profile?: Record<string, unknown> | null;
  itr2?: ITR2Summary | null;
}) {
  const { summary, profile } = opts;
  const salaryTax = summary
    ? (summary.electedRegime === 'NEW' ? summary.newRegime.tax : summary.oldRegime.tax)
    : 0;
  const hasSalary = (summary?.grossSalary ?? 0) > 0;
  const estimate = profile?.estimatedTaxLiability;
  const otherIncome = otherIncomeKinds(opts.itr2);
  const advancePaid = effectiveAdvancePaid(summary, profile);
  const result = personAdvancePlan({
    fy: opts.fy,
    today: opts.today,
    dueDates: opts.dueDates,
    salaryTax,
    hasSalary,
    expected: estimate === null || estimate === undefined || estimate === '' ? null : num(estimate),
    otherIncome,
    tds: num(profile?.taxPaidTds),
    advancePaid,
  });
  return result && {
    ...result,
    otherIncome,
    hasSalary,
    advanceTaxLinked: summary?.advanceTax?.linked ?? 0,
    advanceTaxManual: summary?.advanceTax?.manual ?? num(profile?.taxPaidAdvance),
  };
}
