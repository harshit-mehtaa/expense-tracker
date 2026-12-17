/**
 * Pure tax-planning maths for the Tax Centre: the regime verdict, the advance-tax
 * instalments, the old-regime marginal rate, the 80D split and the HRA exemption.
 *
 * Everything here works on figures the backend already computed (/tax/summary) or the
 * user typed; nothing re-derives a tax. Dates are calendar days in local time — the app
 * runs in India, and a deadline is a day, not an instant.
 */

export type Regime = 'OLD' | 'NEW';

/** Section limits as the backend applies them (taxService.getTaxSummary). */
export const DEDUCTION_LIMITS = {
  s80C: 150_000,
  /** ₹25,000 self & family + ₹25,000 parents: the backend's flat cap, no senior uplift. */
  s80D: 50_000,
  s80CCD1B: 50_000,
  s24b: 200_000,
} as const;

/** Advance tax is only owed once the year's tax beyond TDS reaches this (Sec 208). */
export const ADVANCE_TAX_THRESHOLD = 10_000;

// ─── Dates ────────────────────────────────────────────────────────────────────

/** A calendar day at local midnight. Strings use their YYYY-MM-DD prefix, so a deadline
 *  stored as UTC midnight never slips to the previous day. */
export function toDay(value: Date | string): Date {
  if (typeof value === 'string') {
    const [y, m, d] = value.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: Date, to: Date): number {
  return Math.round((toDay(to).getTime() - toDay(from).getTime()) / 86_400_000);
}

/** "2026-27" → 2026. */
export function fyStartYear(fy: string): number {
  return parseInt(fy.split('-')[0], 10);
}

// ─── Regime verdict ───────────────────────────────────────────────────────────

export interface RegimeEarner {
  oldTax: number;
  newTax: number;
}

export type RegimeVerdict =
  | { kind: 'none' }
  | { kind: 'same' }
  /** Every earner pays less (or equal) on one regime. */
  | { kind: 'new' | 'old'; amount: number }
  /** Some earners are better off on each: the saving is from picking per earner. */
  | { kind: 'mixed'; amount: number };

/** Which regime wins across the earners, and by how much in total. */
export function regimeVerdict(earners: RegimeEarner[]): RegimeVerdict {
  if (earners.length === 0) return { kind: 'none' };
  const diffs = earners.map((e) => e.oldTax - e.newTax); // > 0: the new regime is cheaper
  const amount = Math.round(diffs.reduce((s, d) => s + Math.abs(d), 0));
  if (amount < 1) return { kind: 'same' };
  if (diffs.every((d) => d >= 0)) return { kind: 'new', amount };
  if (diffs.every((d) => d <= 0)) return { kind: 'old', amount };
  return { kind: 'mixed', amount };
}

/**
 * The Overview headline, split around the amount so the page can colour it. `who` is
 * "your family", "you" or a first name. Returns null when there is nothing to compare.
 */
export function regimeHeadline(verdict: RegimeVerdict, who: string): { before: string; amount?: number; after: string } | null {
  switch (verdict.kind) {
    case 'none': return null;
    case 'same': return { before: `Both regimes cost ${who} the same this year.`, after: '' };
    case 'new': return { before: `The new regime saves ${who} `, amount: verdict.amount, after: ' this year.' };
    case 'old': return { before: `The old regime saves ${who} `, amount: verdict.amount, after: ' this year.' };
    case 'mixed': return { before: `Picking the better regime for each earner saves ${who} `, amount: verdict.amount, after: ' this year.' };
  }
}

// ─── Advance tax ──────────────────────────────────────────────────────────────

/**
 * `unknown`: the only figure is tax on salary, it comes to nothing, but the person has
 * other income — so whether advance tax is due can't be said without their total.
 */
export type InstalmentStatus = 'paid' | 'due' | 'overdue' | 'upcoming' | 'not-needed' | 'unknown';

export interface AdvanceInstalment {
  key: 'Q1' | 'Q2' | 'Q3' | 'Q4';
  dueDate: Date;
  /** Cumulative share of the year's advance tax due by this date (15/45/75/100). */
  cumulativePct: number;
  /** Cumulative rupees due by this date. */
  cumulativeAmount: number;
  /** This instalment's own share. */
  amount: number;
  status: InstalmentStatus;
  daysLeft: number;
}

export interface AdvanceTaxPlan {
  /** The year's tax not covered by TDS. */
  beyondTds: number;
  /** Whether advance tax is owed at all (beyond TDS ≥ ₹10,000). */
  needed: boolean;
  advancePaid: number;
  /** Planned from tax on salary alone while other income exists: the figure is a floor. */
  partial: boolean;
  instalments: AdvanceInstalment[];
}

const INSTALMENTS = [
  { key: 'Q1', pct: 15, month: 5, inEndYear: false },
  { key: 'Q2', pct: 45, month: 8, inEndYear: false },
  { key: 'Q3', pct: 75, month: 11, inEndYear: false },
  { key: 'Q4', pct: 100, month: 2, inEndYear: true },
] as const;

/**
 * The four statutory instalments for one person. An instalment counts as paid once the
 * advance tax recorded on their profile covers its cumulative share — the profile keeps
 * one running total, not a row per payment. The first unpaid future date is "due".
 *
 * `dueDates` (by cumulative %) come from the seeded AdvanceTaxEvent rows when present, so
 * a CBDT extension entered there moves the date here too.
 */
export function advanceTaxPlan(opts: {
  fy: string;
  tax: number;
  tds: number;
  advancePaid: number;
  today: Date;
  dueDates?: Partial<Record<number, Date | string>>;
  partial?: boolean;
}): AdvanceTaxPlan {
  const { fy, tax, tds, advancePaid, today, partial = false } = opts;
  const start = fyStartYear(fy);
  const beyondTds = Math.max(Math.round(tax - tds), 0);
  const needed = beyondTds >= ADVANCE_TAX_THRESHOLD;

  let previous = 0;
  let dueAssigned = false;
  const instalments = INSTALMENTS.map((q) => {
    const given = opts.dueDates?.[q.pct];
    const dueDate = given ? toDay(given) : new Date(q.inEndYear ? start + 1 : start, q.month, 15);
    const cumulativeAmount = needed ? Math.round((beyondTds * q.pct) / 100) : 0;
    const amount = cumulativeAmount - previous;
    previous = cumulativeAmount;
    const daysLeft = daysBetween(today, dueDate);

    let status: InstalmentStatus;
    if (!needed) status = partial ? 'unknown' : 'not-needed';
    // A rupee of slack: the profile stores paise, the plan rounds to rupees.
    else if (advancePaid >= cumulativeAmount - 1) status = 'paid';
    else if (daysLeft < 0) status = 'overdue';
    else if (!dueAssigned) { status = 'due'; dueAssigned = true; }
    else status = 'upcoming';

    return { key: q.key, dueDate, cumulativePct: q.pct, cumulativeAmount, amount, status, daysLeft };
  });

  return { beyondTds, needed, advancePaid, partial, instalments };
}

/**
 * Rough Sec 234C interest avoided by paying an instalment on time: 1% a month on the
 * shortfall, for three months (one for the March instalment). An estimate for a nudge,
 * not the statutory computation.
 */
export function interestAvoided(inst: AdvanceInstalment, advancePaid: number): number {
  const shortfall = Math.max(inst.cumulativeAmount - advancePaid, 0);
  return Math.round(shortfall * 0.01 * (inst.key === 'Q4' ? 1 : 3));
}

/**
 * One person's advance-tax plan, from the best figure there is. The summary's tax is on
 * salary only, so a person with gains, interest or rent who hasn't entered an expected
 * total gets a plan marked partial — never a "Not needed" read off salary alone. Null
 * when there's nothing to plan: no salary, no other income, no expected figure.
 */
export function personAdvancePlan(opts: {
  fy: string;
  today: Date;
  dueDates?: Partial<Record<number, Date | string>>;
  /** Tax on salary for the elected regime, from the summary. */
  salaryTax: number;
  hasSalary?: boolean;
  /** The person's own estimate of the year's total tax; null when not entered. */
  expected: number | null;
  /** Kinds of non-salary income on record ("capital gains", "rent", …). */
  otherIncome: string[];
  tds: number;
  advancePaid: number;
}): { plan: AdvanceTaxPlan; source: 'expected' | 'salary' } | null {
  const { expected, otherIncome, salaryTax } = opts;
  const hasSalary = opts.hasSalary ?? salaryTax > 0;
  if (!hasSalary && otherIncome.length === 0 && expected === null && opts.advancePaid <= 0) return null;
  const source = expected !== null ? 'expected' : 'salary';
  const plan = advanceTaxPlan({
    fy: opts.fy,
    tax: source === 'expected' ? expected! : salaryTax,
    tds: opts.tds,
    advancePaid: opts.advancePaid,
    today: opts.today,
    dueDates: opts.dueDates,
    partial: source === 'salary' && (otherIncome.length > 0 || (!hasSalary && opts.advancePaid > 0)),
  });
  return { plan, source };
}

// ─── Old-regime tax ───────────────────────────────────────────────────────────

/**
 * Old-regime tax with the 87A rebate (taxable up to ₹5L) and 4% cess, as the backend's
 * summary computes it. No surcharge: it only starts above ₹50L of income.
 */
export function oldRegimeTax(taxableIncome: number): number {
  const t = Math.max(taxableIncome, 0);
  let tax = 0;
  if (t > 1_000_000) tax = 112_500 + (t - 1_000_000) * 0.3;
  else if (t > 500_000) tax = 12_500 + (t - 500_000) * 0.2;
  else if (t > 250_000) tax = (t - 250_000) * 0.05;
  if (t <= 500_000) tax = Math.max(tax - 12_500, 0);
  return Math.round(tax * 1.04);
}

/**
 * What a deduction of `amount` saves on the old regime: the tax before it less the tax
 * after it. Slabs and the rebate make this smaller than amount × top rate near a slab
 * edge, and it can never exceed the tax itself.
 */
export function deductionSaving(taxableIncome: number, amount: number): number {
  return oldRegimeTax(taxableIncome) - oldRegimeTax(taxableIncome - Math.max(amount, 0));
}

// ─── 80D ──────────────────────────────────────────────────────────────────────

export interface Policy80D {
  id: string;
  policyName?: string | null;
  providerName?: string | null;
  policyType: string;
  premiumAmount: number | string;
  premiumFrequency: string;
  isForParents?: boolean | null;
}

export interface Row80D {
  id: string;
  name: string;
  bucket: 'self' | 'parents';
  paid: number;
  claimable: number;
  /** The bucket's cap cut this policy's claim short. */
  capped: boolean;
  /** Not a health policy, so the backend counts none of it under 80D. */
  notHealth: boolean;
}

const HEALTH_TYPES = new Set(['HEALTH', 'SUPER_TOP_UP', 'CRITICAL_ILLNESS']);

/** A premium as a yearly figure (Decimal strings from the API included). */
export function annualPremium(p: Pick<Policy80D, 'premiumAmount' | 'premiumFrequency'>): number {
  const amt = Number(p.premiumAmount);
  switch (p.premiumFrequency) {
    case 'MONTHLY': return amt * 12;
    case 'QUARTERLY': return amt * 4;
    case 'HALF_YEARLY': return amt * 2;
    default: return amt;
  }
}

/**
 * What each 80D policy can claim, mirroring insuranceService.get80DSummary: health
 * policies only, ₹25,000 for self & family and ₹25,000 for parents, filled in list order.
 */
export function allocate80D(policies: Policy80D[], limits = { self: 25_000, parents: 25_000 }): Row80D[] {
  const room = { self: limits.self, parents: limits.parents };
  return policies.map((p) => {
    const bucket = p.isForParents ? 'parents' : 'self';
    const paid = annualPremium(p);
    const name = p.policyName || p.providerName || 'Health policy';
    if (!HEALTH_TYPES.has(p.policyType)) {
      return { id: p.id, name, bucket, paid, claimable: 0, capped: false, notHealth: true };
    }
    const claimable = Math.min(paid, room[bucket]);
    room[bucket] -= claimable;
    return { id: p.id, name, bucket, paid, claimable, capped: claimable < paid, notHealth: false };
  });
}

// ─── HRA ──────────────────────────────────────────────────────────────────────

export type HraLimbKey = 'received' | 'rent' | 'cap';

export interface HraResult {
  exempt: number;
  taxable: number;
  limbs: { key: HraLimbKey; label: string; value: number }[];
  /** The limb that sets the exemption (the lowest). */
  binding: HraLimbKey;
  /** Rent above ₹1,00,000 a year needs the landlord's PAN on the claim. */
  needsLandlordPan: boolean;
}

/**
 * Section 10(13A): the exemption is the lowest of the HRA received, rent paid minus 10%
 * of basic + DA, and 50% (metro) or 40% of basic + DA. Same rule as the backend's
 * calcHRAExemption, which feeds the old-regime figure on the summary.
 */
export function hraExemption({ basicDa, hraReceived, rentMonthly, metro }: {
  basicDa: number;
  hraReceived: number;
  rentMonthly: number;
  metro: boolean;
}): HraResult {
  const basic = Math.max(basicDa, 0);
  const received = Math.max(hraReceived, 0);
  const rentYear = Math.max(rentMonthly, 0) * 12;
  const limbs: HraResult['limbs'] = [
    { key: 'received', label: 'HRA you received', value: received },
    { key: 'rent', label: 'Rent paid minus 10% of basic + DA', value: Math.max(rentYear - basic * 0.1, 0) },
    { key: 'cap', label: `${metro ? '50' : '40'}% of basic + DA (${metro ? 'metro' : 'non-metro'})`, value: basic * (metro ? 0.5 : 0.4) },
  ];
  const exempt = Math.round(Math.min(...limbs.map((l) => l.value)));
  const binding = limbs.reduce((low, l) => (l.value < low.value ? l : low)).key;
  return {
    exempt,
    taxable: Math.round(Math.max(received - exempt, 0)),
    limbs: limbs.map((l) => ({ ...l, value: Math.round(l.value) })),
    binding,
    needsLandlordPan: rentYear > 100_000,
  };
}
