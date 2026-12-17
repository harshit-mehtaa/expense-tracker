import api from '@/lib/api';

export interface LoanOwner {
  userId: string;
  sharePercent: number;
  userName?: string;
}

export interface LoanAsset {
  id: string;
  assetType: string;
  name: string;
  value: number;
}

export type LoanRateType = 'FIXED' | 'FLOATING' | 'FIXED_THEN_FLOATING';
export type RateBenchmark = 'REPO' | 'MCLR' | 'TBILL' | 'OTHER';
export type RateResetRule = 'ON_BENCHMARK_CHANGE' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';
export type RateChangeAdjust = 'KEEP_EMI' | 'KEEP_TENURE';
export type RateChangeReason = 'BENCHMARK_CHANGED' | 'SPREAD_CHANGED' | 'FIXED_PERIOD_ENDED' | 'BANK_RESET' | 'OTHER';

/** A change to a loan's rate: applied (appliedAt set), pending, or one that could not
 *  be applied (failedReason set). */
export interface LoanRateChange {
  id: string;
  loanId: string;
  effectiveFrom: string;
  reason: RateChangeReason;
  adjust: RateChangeAdjust;
  newRate: number;
  oldRate: number | null;
  oldEmi: number | null;
  newEmi: number | null;
  oldTenureMonths: number | null;
  newTenureMonths: number | null;
  oldEndDate: string | null;
  newEndDate: string | null;
  feeAmount: number | null;
  appliedAt: string | null;
  failedReason: string | null;
  createdAt: string;
}

/** What a rate change or a prepayment would do, worked out by the server exactly as
 *  saving it would. */
export interface LoanPlan {
  newEmi: number;
  newTenureMonths: number;
  newEndDate: string;
  remainingBefore: number;
  remainingAfter: number;
  interestBefore: number;
  interestAfter: number;
}

export type RateChangePreview =
  | ({ ok: true; waits: boolean; currentEndDate: string } & LoanPlan)
  | { ok: false; waits: boolean; reason: string; message: string };

export interface RecordRateChangeInput {
  newRate: number;
  effectiveFrom: string;
  reason: RateChangeReason;
  adjust: RateChangeAdjust;
  feeAmount?: number | null;
}

export interface Loan {
  id: string;
  /** The loan's primary owner. A prepayment is always attributed to this user's ledger
   *  and accounts, even when a co-owner is the one recording it. */
  userId: string;
  lenderName: string;
  loanType: string;
  loanAccountNumber?: string;
  principalAmount: number;
  outstandingBalance: number;
  interestRate: number;
  emiAmount: number;
  emiDate: number;
  tenureMonths: number;
  disbursementDate: string;
  endDate: string;
  /** Set exactly once, when a prepayment brings outstandingBalance to 0. Null means
   *  still active. Compare against endDate (the ORIGINAL schedule, never overwritten by
   *  closure) to say how early: closedAt < endDate. */
  closedAt?: string | null;
  /** When full EMIs begin. The gap from disbursementDate is the pre-EMI period. */
  firstEmiDate?: string | null;
  /** Interest accruing across that gap. */
  preEmiAmount?: number | null;
  isTaxDeductible: boolean;
  section24bEligible: boolean;
  /** A flat rupee amount, not a percentage. */
  prepaymentChargesAmount: number;
  assetId?: string | null;
  asset?: LoanAsset | null;
  /** The account the EMIs are paid from. */
  bankAccountId?: string | null;
  /** What the repayment schedule says is owed today, from the loan's terms, rate changes
   *  and prepayments; null when its start data is incomplete. Linking EMIs doesn't move
   *  outstandingBalance, so this is the figure offered to update it to. */
  scheduledBalance?: number | null;
  rateType?: LoanRateType | null;
  rateBenchmark?: RateBenchmark | null;
  /** The bank's margin over the benchmark, in percentage points. */
  rateSpread?: number | null;
  fixedUntil?: string | null;
  rateResetRule?: RateResetRule | null;
  /** What a rate change does by default: keep the EMI, or keep the end date. */
  rateChangeAdjust?: RateChangeAdjust | null;
  /** Changes not yet in effect: pending, or ones that could not be applied. */
  rateChanges?: LoanRateChange[];
  owners?: LoanOwner[];
  /** The requesting user's share, and their proportion of the money figures. */
  sharePercent?: number;
  outstandingBalanceShare?: number;
  emiAmountShare?: number;
  userName?: string;
  /** Set by an update that changed the owners: payments of removed co-owners it unlinked. */
  unlinkedPayments?: number;
}

export interface AmortizationRow {
  month: number;
  date: string;
  openingBalance: number;
  emi: number;
  principal: number;
  interest: number;
  closingBalance: number;
  totalInterestPaid: number;
}

/** What POST /loans/derive returns. Every field may be null when inputs are incomplete. */
export interface DerivedLoanFields {
  emiAmount: number | null;
  endDate: string | null;
  preEmiAmount: number | null;
  monthlyPreEmiAmount: number | null;
  outstandingBalance: number | null;
}

export interface DeriveLoanInput {
  principalAmount: number;
  interestRate: number;
  tenureMonths: number;
  disbursementDate?: string;
  firstEmiDate?: string;
}

export interface LoanPrepayment {
  id: string;
  amount: number;
  date: string;
  notes?: string | null;
  /** Set only when recorded with mode='reduce_emi'. */
  reducedEmi?: number | null;
  /** Months saved; set only when recorded with mode='reduce_tenure'. */
  tenureReduced?: number | null;
  createdAt: string;
}

export interface RecordPrepaymentInput {
  amount: number;
  date: string;
  mode: 'reduce_tenure' | 'reduce_emi';
  notes?: string;
  bankAccountId?: string | null;
  categoryId?: string | null;
  /** The bank's charge for prepaying, posted as its own expense. */
  chargeAmount?: number | null;
}

export type PrepaymentPreview = LoanPlan & { closes: boolean };

const unwrap = <T>(res: { data: { data: T } }): T => res.data.data;

/** Coerce a Decimal-or-null field without turning null into 0. */
const numOrNull = (v: unknown): number | null => (v == null ? null : Number(v));

export function normalizeRateChange(c: LoanRateChange): LoanRateChange {
  return {
    ...c,
    newRate: Number(c.newRate),
    oldRate: numOrNull(c.oldRate),
    oldEmi: numOrNull(c.oldEmi),
    newEmi: numOrNull(c.newEmi),
    feeAmount: numOrNull(c.feeAmount),
  };
}

// Prisma Decimal fields serialize as strings in JSON; coerce to number at the API boundary.
export function normalizeLoan(l: Loan): Loan {
  return {
    ...l,
    principalAmount: Number(l.principalAmount),
    outstandingBalance: Number(l.outstandingBalance),
    interestRate: Number(l.interestRate),
    emiAmount: Number(l.emiAmount),
    prepaymentChargesAmount: Number(l.prepaymentChargesAmount ?? 0),
    preEmiAmount: numOrNull(l.preEmiAmount),
    scheduledBalance: numOrNull(l.scheduledBalance),
    sharePercent: numOrNull(l.sharePercent) ?? undefined,
    outstandingBalanceShare: numOrNull(l.outstandingBalanceShare) ?? undefined,
    emiAmountShare: numOrNull(l.emiAmountShare) ?? undefined,
    owners: l.owners?.map((o) => ({ ...o, sharePercent: Number(o.sharePercent) })),
    asset: l.asset ? { ...l.asset, value: Number(l.asset.value) } : l.asset,
    rateSpread: numOrNull(l.rateSpread),
    rateChanges: l.rateChanges?.map(normalizeRateChange),
  };
}

/** GET /loans/interest-paid: replayed from each loan's terms and history, so always an
 *  estimate; a loan whose start data is incomplete has interest null. */
export interface LoanInterestPaid {
  fy: string;
  total: number;
  byLoan: Array<{ loanId: string; lenderName: string; loanType: string; interest: number | null; emis: number }>;
  estimated: true;
}

export const loansApi = {
  /** Interest paid so far in `fy` (default: the current FY), estimated. */
  getInterestPaid: (opts?: { fy?: string; targetUserId?: string }) =>
    api.get<{ data: LoanInterestPaid }>('/loans/interest-paid', {
      params: { ...(opts?.fy ? { fy: opts.fy } : {}), ...(opts?.targetUserId ? { targetUserId: opts.targetUserId } : {}) },
    }).then(unwrap),
  getAll: (targetUserId?: string) => api.get<{ data: Loan[] }>('/loans', { params: targetUserId ? { targetUserId } : {} }).then(unwrap).then((loans) => loans.map(normalizeLoan)),
  create: (data: object, opts?: { targetUserId?: string }) =>
    api.post<{ data: Loan }>('/loans', data, { params: opts?.targetUserId ? { targetUserId: opts.targetUserId } : {} }).then(unwrap).then(normalizeLoan),
  update: (id: string, data: object) => api.put<{ data: Loan }>(`/loans/${id}`, data).then(unwrap).then(normalizeLoan),
  delete: (id: string) => api.delete(`/loans/${id}`),
  getAmortization: (id: string) => api.get<{ data: { loan: Loan; schedule: AmortizationRow[]; summary: any } }>(`/loans/${id}/amortization-schedule`).then(unwrap).then((r) => ({ ...r, loan: normalizeLoan(r.loan) })),
  simulatePrepayment: (id: string, data: { prepaymentAmount: number; mode: string }) =>
    api.post<{ data: any }>(`/loans/${id}/prepayment-simulation`, data).then(unwrap),
  /** Records a prepayment that actually happened — as opposed to simulatePrepayment's
   *  what-if. Returns the updated loan, so callers can refresh without a second fetch. */
  recordPrepayment: (id: string, data: RecordPrepaymentInput) =>
    api.post<{ data: { transaction: unknown; prepayment: LoanPrepayment; loan: Loan } }>(
      `/loans/${id}/prepayments`, data,
    ).then(unwrap).then((r) => ({ ...r, loan: normalizeLoan(r.loan) })),
  /** What a prepayment would do, worked out as recording it would. */
  previewPrepayment: (id: string, data: { amount: number; mode: RecordPrepaymentInput['mode'] }) =>
    api.post<{ data: PrepaymentPreview }>(`/loans/${id}/prepayments/preview`, data).then(unwrap),
  previewRateChange: (id: string, data: Pick<RecordRateChangeInput, 'newRate' | 'effectiveFrom' | 'adjust'>) =>
    api.post<{ data: RateChangePreview }>(`/loans/${id}/rate-changes/preview`, data).then(unwrap),
  recordRateChange: (id: string, data: RecordRateChangeInput) =>
    api.post<{ data: { change: LoanRateChange; loan: Loan } }>(`/loans/${id}/rate-changes`, data)
      .then(unwrap).then((r) => ({ change: normalizeRateChange(r.change), loan: normalizeLoan(r.loan) })),
  getRateChanges: (id: string) =>
    api.get<{ data: LoanRateChange[] }>(`/loans/${id}/rate-changes`).then(unwrap).then((rows) => rows.map(normalizeRateChange)),
  cancelRateChange: (id: string, changeId: string) => api.delete(`/loans/${id}/rate-changes/${changeId}`),
  getPrepayments: (id: string) =>
    api.get<{ data: LoanPrepayment[] }>(`/loans/${id}/prepayments`).then(unwrap)
      .then((rows) => rows.map((r) => ({
        ...r,
        amount: Number(r.amount),
        reducedEmi: numOrNull(r.reducedEmi),
      }))),
  /**
   * Ask the backend for the fields a user shouldn't have to compute.
   * The formulas live server-side only — duplicating financial maths across two
   * codebases that must agree was deliberately rejected.
   */
  derive: (input: DeriveLoanInput) =>
    api.post<{ data: DerivedLoanFields }>('/loans/derive', input).then(unwrap).then((d) => ({
      ...d,
      emiAmount: numOrNull(d.emiAmount),
      preEmiAmount: numOrNull(d.preEmiAmount),
      monthlyPreEmiAmount: numOrNull(d.monthlyPreEmiAmount),
      outstandingBalance: numOrNull(d.outstandingBalance),
    })),
};
