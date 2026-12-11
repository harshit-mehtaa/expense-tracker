import api from '@/lib/api';

/** GET /nominees (nomineeService on the server). */
export type NominationKind =
  | 'BANK_ACCOUNT' | 'FIXED_DEPOSIT' | 'RECURRING_DEPOSIT' | 'INVESTMENT' | 'GOLD_HOLDING'
  | 'REAL_ESTATE' | 'INSURANCE_POLICY' | 'ASSET' | 'INVESTMENT_GROUP';
export type NomineeSection = 'BANK' | 'INVESTMENTS' | 'INSURANCE' | 'PROPERTY';
export type NominationStatus = 'SET' | 'NEEDS_UPDATE' | 'NOT_APPLICABLE';
export type LineStatus = NominationStatus | 'MISSING';

export interface Nominee {
  name: string;
  relation: string | null;
  /** Two decimals as a string ("50.00"); the shares on a line total exactly 100. */
  sharePercent: string;
}

export interface Person {
  id: string;
  name: string;
  colorTag: string | null;
}

export interface NomineeLine {
  key: string;
  kind: NominationKind;
  /** A holding's id, or `${userId}.${group}` for an investment group. */
  targetId: string;
  section: NomineeSection;
  /** The investment or account type, or the group (EPF, DEMAT…); null where `kind` says it all. */
  holdingType: string | null;
  label: string;
  detail: string | null;
  holder: Person;
  /** Rupees today; null for a policy, which has cover instead. */
  value: number | null;
  cover: number | null;
  ownSharePercent: number | null;
  status: LineStatus;
  /** No nomination is recorded; the status is the holding's default. */
  isDefault: boolean;
  needsUpdateReason: string | null;
  nominatedOn: string | null;
  nominees: Nominee[];
  canEdit: boolean;
}

export interface WillEntry {
  user: Person;
  madeOn: string | null;
  location: string | null;
  canEdit: boolean;
}

export interface NomineesOverview {
  lines: NomineeLine[];
  summary: {
    covered: number;
    total: number;
    missing: number;
    missingValue: number;
    needsUpdate: number;
    firstNeedsUpdateReason: string | null;
  };
  wills: WillEntry[];
}

export interface NominationInput {
  status: NominationStatus;
  nominees: Nominee[];
  needsUpdateReason: string | null;
  /** "2016-04-01". */
  nominatedOn: string | null;
}

export async function fetchNominees(viewUserId?: string): Promise<NomineesOverview> {
  const res = await api.get<{ data: NomineesOverview }>('/nominees', {
    params: viewUserId ? { userId: viewUserId } : {},
  });
  return res.data.data;
}

const pathOf = (kind: NominationKind, targetId: string) =>
  `/nominees/${encodeURIComponent(kind)}/${encodeURIComponent(targetId)}`;

export async function saveNomination(kind: NominationKind, targetId: string, input: NominationInput): Promise<void> {
  await api.put(pathOf(kind, targetId), input);
}

/** Back to Missing (property: back to "goes by will or law"). */
export async function clearNomination(kind: NominationKind, targetId: string): Promise<void> {
  await api.delete(pathOf(kind, targetId));
}

export async function saveWill(userId: string, input: { madeOn: string | null; location: string | null }): Promise<void> {
  await api.put(`/nominees/will/${encodeURIComponent(userId)}`, input);
}
