import api from '@/lib/api';

/** Deliberately minimal — mirrors assetService's own insurancePolicy select on the
 *  Asset side. `registrationNumber`/`soldAt` are explicitly nullable, not just
 *  optional: Prisma returns `null`, not an absent key, for these. */
export interface PolicyAssetRef {
  id: string;
  name: string;
  registrationNumber?: string | null;
  soldAt?: string | null;
}

export interface PolicyNomination {
  status: 'SET' | 'NEEDS_UPDATE' | 'NOT_APPLICABLE';
  nominees: { name: string; sharePercent: string }[];
}

export interface InsurancePolicy {
  id: string;
  userId: string;
  policyType: string;
  providerName: string;
  policyNumber: string;
  policyName: string;
  sumAssured: number;
  premiumAmount: number;
  premiumFrequency: string;
  premiumDueDate?: number;
  startDate: string;
  endDate?: string;
  /**
   * The policy's nominee, kept on Family settings → Nominees (the one place it is edited).
   * Absent on create/update responses; null when none is recorded.
   */
  nomination?: PolicyNomination | null;
  agentName?: string;
  agentContact?: string;
  is80cEligible: boolean;
  is80dEligible: boolean;
  isForParents: boolean;
  notes?: string;
  userName?: string;
  isPaid?: boolean;
  lastPaidTransactionId?: string | null;
  lastPaidDate?: string | null;
  lastPaidAmount?: number | null;
  /** Vehicle assets linked to this policy. Absent on create/update/premium-calendar responses. */
  assets?: PolicyAssetRef[];
  lastPaidDescription?: string | null;
}

const unwrap = <T>(res: { data: { data: T } }): T => res.data.data;

// Prisma Decimal fields serialize as strings in JSON; coerce to number at the API boundary.
export function normalizePolicy(p: InsurancePolicy): InsurancePolicy {
  return {
    ...p,
    sumAssured: Number(p.sumAssured),
    premiumAmount: Number(p.premiumAmount),
    lastPaidAmount: p.lastPaidAmount == null ? null : Number(p.lastPaidAmount),
  };
}

export const insuranceApi = {
  getAll: (opts?: { targetUserId?: string }) =>
    api.get<{ data: InsurancePolicy[] }>('/insurance', {
      params: opts?.targetUserId ? { userId: opts.targetUserId } : {},
    }).then(unwrap).then((policies) => policies.map(normalizePolicy)),
  getPremiumCalendar: () => api.get<{ data: Record<string, InsurancePolicy[]> }>('/insurance/premium-calendar').then(unwrap)
    .then((cal) => Object.fromEntries(Object.entries(cal).map(([k, ps]) => [k, ps.map(normalizePolicy)]))),
  get80D: (opts?: { targetUserId?: string }) =>
    api.get<{ data: any }>('/insurance/80d-summary', {
      params: opts?.targetUserId ? { userId: opts.targetUserId } : {},
    }).then(unwrap),
  create: (data: object, opts?: { targetUserId?: string }) =>
    api.post<{ data: InsurancePolicy }>('/insurance', data, { params: opts?.targetUserId ? { targetUserId: opts.targetUserId } : {} }).then(unwrap).then(normalizePolicy),
  update: (id: string, data: object) => api.put<{ data: InsurancePolicy }>(`/insurance/${id}`, data).then(unwrap).then(normalizePolicy),
  delete: (id: string) => api.delete(`/insurance/${id}`),
};
