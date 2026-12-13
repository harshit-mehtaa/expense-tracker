import { Prisma, type InvestmentNominationGroup, type InvestmentType, type NominationStatus } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { fdValueOn } from '../utils/depositValue';
import { holdingPosition } from '../utils/investmentValue';
import { ownerShareMultiplier } from '../utils/ownerShares';

/**
 * The Nominees tab: every holding the family has that passes by nomination, who is
 * nominated on it, and what is missing or stale. The app records only what it is told;
 * the bank's or fund's own record is what counts.
 *
 * A member sees and edits only their own holdings (and, read-only, property they
 * co-own); an admin sees everyone, narrowed by the sidebar's member choice.
 */

export interface Requester {
  userId: string;
  role: string;
}

export const HOLDING_KINDS = [
  'BANK_ACCOUNT', 'FIXED_DEPOSIT', 'RECURRING_DEPOSIT', 'INVESTMENT', 'GOLD_HOLDING',
  'REAL_ESTATE', 'INSURANCE_POLICY', 'ASSET',
] as const;
export type HoldingKind = (typeof HOLDING_KINDS)[number];
export type NominationKind = HoldingKind | 'INVESTMENT_GROUP';

export const INVESTMENT_GROUPS = ['MUTUAL_FUNDS', 'DEMAT', 'FOREIGN_BROKERAGE'] as const satisfies readonly InvestmentNominationGroup[];

export type NominationTarget =
  | { kind: HoldingKind; id: string }
  | { kind: 'INVESTMENT_GROUP'; userId: string; group: InvestmentNominationGroup };

export type NomineeSection = 'BANK' | 'INVESTMENTS' | 'INSURANCE' | 'PROPERTY';
export type LineStatus = NominationStatus | 'MISSING';

export interface NomineeEntry {
  name: string;
  relation: string | null;
  /** Two decimals, as a string: shares are Decimal(5,2) and must total exactly 100. */
  sharePercent: string;
}

interface Holder {
  id: string;
  name: string;
  colorTag: string | null;
}

export interface NomineeLine {
  /** `${kind}:${targetId}` — unique, and the path the edit calls use. */
  key: string;
  kind: NominationKind;
  targetId: string;
  section: NomineeSection;
  /**
   * What the holding is, finer than `kind`: the investment or bank account type, or the
   * group for a grouped line (EPF, DEMAT, FOREIGN_BROKERAGE…). Null where `kind` says it all.
   */
  holdingType: string | null;
  label: string;
  detail: string | null;
  holder: Holder;
  /** Rupees today; null for a policy, which has cover instead. */
  value: number | null;
  cover: number | null;
  /** The viewer's share of a co-owned property, when the value shown is that share. */
  ownSharePercent: number | null;
  status: LineStatus;
  /** True when no nomination is recorded and the status is the holding's default. */
  isDefault: boolean;
  needsUpdateReason: string | null;
  nominatedOn: string | null;
  nominees: NomineeEntry[];
  canEdit: boolean;
}

export interface WillEntry {
  user: Holder;
  madeOn: string | null;
  location: string | null;
  canEdit: boolean;
}

export interface NomineesOverview {
  lines: NomineeLine[];
  summary: {
    covered: number;
    /** Lines that take a nominee: everything except Not applicable. */
    total: number;
    missing: number;
    missingValue: number;
    needsUpdate: number;
    firstNeedsUpdateReason: string | null;
  };
  wills: WillEntry[];
}

// ─── What takes a nominee ─────────────────────────────────────────────────────

const NOMINATED_ACCOUNT_TYPES = ['SAVINGS', 'CURRENT', 'SALARY', 'NRE', 'NRO', 'PPF', 'EPF', 'DEMAT'] as const;
const ACCOUNT_TYPE_LABEL: Record<(typeof NOMINATED_ACCOUNT_TYPES)[number], string> = {
  SAVINGS: 'savings', CURRENT: 'current', SALARY: 'salary', NRE: 'NRE', NRO: 'NRO',
  PPF: 'PPF', EPF: 'EPF', DEMAT: 'demat',
};
/** Account types that are really an investment, listed under Investments. */
const INVESTMENT_ACCOUNT_TYPES: ReadonlySet<string> = new Set(['PPF', 'EPF', 'DEMAT']);

/** Policies that pay someone else on death. Health, motor, home and travel pay the insured. */
const NOMINATED_POLICY_TYPES = ['TERM_LIFE', 'ENDOWMENT', 'ULIP', 'WHOLE_LIFE', 'PERSONAL_ACCIDENT'] as const;

/** Investments nominated per account (folio set, demat, foreign broker), not per holding. */
const GROUP_OF: Partial<Record<string, InvestmentNominationGroup>> = {
  MUTUAL_FUND: 'MUTUAL_FUNDS',
  ELSS: 'MUTUAL_FUNDS',
  STOCKS_INDIA: 'DEMAT',
  GOLD_ETF: 'DEMAT',
  STOCKS_FOREIGN: 'FOREIGN_BROKERAGE',
};
const TYPES_OF_GROUP = Object.fromEntries(INVESTMENT_GROUPS.map((g) => [
  g, Object.keys(GROUP_OF).filter((t) => GROUP_OF[t] === g) as InvestmentType[],
])) as Record<InvestmentNominationGroup, InvestmentType[]>;
const GROUP_LABEL: Record<InvestmentNominationGroup, string> = {
  MUTUAL_FUNDS: 'Mutual funds',
  DEMAT: 'Demat account',
  FOREIGN_BROKERAGE: 'Foreign brokerage',
};
const INVESTMENT_TYPE_LABEL: Partial<Record<string, string>> = {
  EPF: 'EPF', PPF: 'PPF', NPS: 'NPS', SGB: 'Sovereign gold bonds',
};
const SECTION_ORDER: NomineeSection[] = ['BANK', 'INVESTMENTS', 'INSURANCE', 'PROPERTY'];

// ─── Labels (shared by the list and the audit snapshot) ───────────────────────

function bankLabel(a: { bankName: string; accountType: string }): string {
  // Only nominated account types are ever read (both queries filter on them).
  return `${a.bankName} ${ACCOUNT_TYPE_LABEL[a.accountType as keyof typeof ACCOUNT_TYPE_LABEL]}`;
}
function investmentLabel(i: { type: string; name: string }): string {
  return INVESTMENT_TYPE_LABEL[i.type] ?? i.name;
}
const GOLD_BONDS_LABEL = 'Sovereign gold bonds';

function lastFour(value: string | null | undefined): string | null {
  return value ? `••${value.slice(-4)}` : null;
}
function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

// ─── Reading ──────────────────────────────────────────────────────────────────

const NOMINATION_INCLUDE = {
  nominees: { select: { name: true, relation: true, sharePercent: true }, orderBy: { position: 'asc' } },
} as const satisfies Prisma.NominationInclude;
const WITH_NOMINATION = { nomination: { include: NOMINATION_INCLUDE } } as const;
const HOLDER_SELECT = { select: { id: true, name: true, colorTag: true } } as const;

type NominationRow = {
  status: NominationStatus;
  needsUpdateReason: string | null;
  nominatedOn: Date | null;
  nominees: { name: string; relation: string | null; sharePercent: unknown }[];
};

function nomineesOf(row: NominationRow | null): NomineeEntry[] {
  return (row?.nominees ?? []).map((n) => ({
    name: n.name,
    relation: n.relation,
    sharePercent: new Prisma.Decimal(n.sharePercent as Prisma.Decimal.Value).toFixed(2),
  }));
}

function assertRequester(requester: Requester): void {
  if (!requester.userId) throw new Error('Nominees requester has no user id');
}

const isAdmin = (r: Requester) => r.role === 'ADMIN';

export async function listNominees(requester: Requester, viewUserId?: string): Promise<NomineesOverview> {
  assertRequester(requester);
  // Whose holdings: a member's own; an admin's pick, else everyone's.
  const scope = isAdmin(requester) ? viewUserId : requester.userId;
  const owned = { ...(scope ? { userId: scope } : {}), user: { deletedAt: null } };
  const today = new Date();

  const [accounts, fds, rds, investments, groupNominations, gold, policies, properties, vehicles, rates, users] =
    await Promise.all([
      prisma.bankAccount.findMany({
        where: { ...owned, isActive: true, accountType: { in: [...NOMINATED_ACCOUNT_TYPES] } },
        select: {
          id: true, bankName: true, accountType: true, accountNumberLast4: true, currentBalance: true,
          user: HOLDER_SELECT, ...WITH_NOMINATION,
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.fixedDeposit.findMany({
        where: { ...owned, status: 'ACTIVE' },
        select: {
          id: true, bankName: true, principalAmount: true, interestRate: true, interestPayoutType: true,
          startDate: true, maturityDate: true, maturityAmount: true, user: HOLDER_SELECT, ...WITH_NOMINATION,
        },
        orderBy: { startDate: 'asc' },
      }),
      prisma.recurringDeposit.findMany({
        where: { ...owned, status: 'ACTIVE' },
        select: { id: true, bankName: true, totalDeposited: true, user: HOLDER_SELECT, ...WITH_NOMINATION },
        orderBy: { startDate: 'asc' },
      }),
      prisma.investment.findMany({
        where: owned,
        select: {
          id: true, type: true, name: true, unitsOrQuantity: true, purchasePricePerUnit: true, currentPricePerUnit: true, currency: true,
          sipTransactions: { select: { units: true, nav: true, amount: true, type: true, date: true } },
          user: HOLDER_SELECT, ...WITH_NOMINATION,
        },
        orderBy: { purchaseDate: 'asc' },
      }),
      prisma.nomination.findMany({
        where: { investmentGroup: { not: null }, ...owned },
        include: NOMINATION_INCLUDE,
      }),
      prisma.goldHolding.findMany({
        where: { ...owned, type: 'SGB', soldAt: null },
        select: { id: true, quantityGrams: true, currentPricePerGram: true, user: HOLDER_SELECT, ...WITH_NOMINATION },
        orderBy: { purchaseDate: 'asc' },
      }),
      prisma.insurancePolicy.findMany({
        where: {
          ...owned,
          AND: [
            { OR: [{ endDate: null }, { endDate: { gte: today } }] },
            // A policy of another type is still listed once it names someone, so a nominee
            // carried over from the old free-text field never goes out of sight.
            { OR: [{ policyType: { in: [...NOMINATED_POLICY_TYPES] } }, { nomination: { isNot: null } }] },
          ],
        },
        select: {
          id: true, policyType: true, policyName: true, providerName: true, policyNumber: true, sumAssured: true,
          user: HOLDER_SELECT, ...WITH_NOMINATION,
        },
        orderBy: { startDate: 'asc' },
      }),
      prisma.realEstate.findMany({
        where: {
          soldAt: null,
          user: { deletedAt: null },
          ...(scope ? { OR: [{ userId: scope }, { owners: { some: { userId: scope } } }] } : {}),
        },
        select: {
          id: true, propertyName: true, location: true, currentValue: true, userId: true,
          user: HOLDER_SELECT, owners: { select: { userId: true, sharePercent: true } }, ...WITH_NOMINATION,
        },
        orderBy: { purchaseDate: 'asc' },
      }),
      prisma.asset.findMany({
        where: { ...owned, assetType: 'VEHICLE', soldAt: null },
        select: { id: true, name: true, registrationNumber: true, value: true, user: HOLDER_SELECT, ...WITH_NOMINATION },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.exchangeRate.findMany({ where: { toCurrency: 'INR' }, select: { fromCurrency: true, rate: true } }),
      prisma.user.findMany({
        // The same members as the holdings above (not deleted), deactivated ones included.
        where: { deletedAt: null, ...(scope ? { id: scope } : {}) },
        select: { id: true, name: true, colorTag: true, willMadeOn: true, willLocation: true },
        orderBy: { name: 'asc' },
      }),
    ]);

  const rateMap: Record<string, number> = {};
  for (const r of rates) rateMap[r.fromCurrency] = Number(r.rate);

  const canEdit = (holderId: string) => isAdmin(requester) || holderId === requester.userId;
  // Who receives a holding is its holder's to know: a co-owner (read-only) sees the status only.
  const reveal = (n: NominationRow | null, holderId: string) => (canEdit(holderId) ? n : n && { ...n, nominees: [], needsUpdateReason: null, nominatedOn: null });
  const line = (
    kind: NominationKind,
    targetId: string,
    section: NomineeSection,
    holding: { label: string; detail: string | null; holder: Holder; value: number | null; cover?: number | null; ownSharePercent?: number | null; holdingType?: string },
    nomination: NominationRow | null,
    defaultStatus: LineStatus = 'MISSING',
  ): NomineeLine => ({
    key: `${kind}:${targetId}`,
    kind,
    targetId,
    section,
    holdingType: holding.holdingType ?? null,
    label: holding.label,
    detail: holding.detail,
    holder: holding.holder,
    value: holding.value,
    cover: holding.cover ?? null,
    ownSharePercent: holding.ownSharePercent ?? null,
    status: nomination?.status ?? defaultStatus,
    isDefault: !nomination,
    needsUpdateReason: reveal(nomination, holding.holder.id)?.needsUpdateReason ?? null,
    nominatedOn: reveal(nomination, holding.holder.id)?.nominatedOn?.toISOString() ?? null,
    nominees: nomineesOf(reveal(nomination, holding.holder.id)),
    canEdit: canEdit(holding.holder.id),
  });

  // What a PPF, EPF or demat bank account folds into: an investment line of that kind
  // (`${userId}:${type or group}`). The account is then not listed on its own.
  const heldKinds = new Set(investments.map((i) => `${i.user.id}:${GROUP_OF[i.type] ?? i.type}`));
  const folds = (a: (typeof accounts)[number]) => INVESTMENT_ACCOUNT_TYPES.has(a.accountType) && heldKinds.has(`${a.user.id}:${a.accountType}`);
  // A nominee recorded on a folded account before the investment was added stays in view:
  // the investment line shows it, and edits it there, unless it has a nomination of its own.
  const foldedAccount = new Map(accounts.filter((a) => folds(a) && a.nomination).map((a) => [`${a.user.id}:${a.accountType}`, a]));
  const withFolded = (
    holderId: string,
    kindKey: string,
    own: { kind: NominationKind; targetId: string; nomination: NominationRow | null },
  ) => {
    const account = own.nomination ? undefined : foldedAccount.get(`${holderId}:${kindKey}`);
    return account ? { kind: 'BANK_ACCOUNT' as const, targetId: account.id, nomination: account.nomination } : own;
  };

  // Investment rows: one line each, unless nominated per account (a group per holder).
  const rows: NomineeLine[] = [];
  const groups = new Map<string, { holder: Holder; group: InvestmentNominationGroup; count: number; value: number }>();
  for (const i of investments) {
    // The same value net worth gives it (debits without units add no value, so none here).
    const value = holdingPosition(i, rateMap).current ?? 0;
    const group = GROUP_OF[i.type];
    if (group) {
      const key = `${i.user.id}.${group}`;
      const g = groups.get(key) ?? { holder: i.user, group, count: 0, value: 0 };
      g.count += 1;
      g.value += value;
      groups.set(key, g);
      continue;
    }
    const at = withFolded(i.user.id, i.type, { kind: 'INVESTMENT', targetId: i.id, nomination: i.nomination });
    rows.push(line(at.kind, at.targetId, 'INVESTMENTS', {
      label: investmentLabel(i),
      detail: INVESTMENT_TYPE_LABEL[i.type] ? i.name : null,
      holder: i.user,
      value,
      holdingType: i.type,
    }, at.nomination));
  }
  const groupNomination = new Map(groupNominations.map((n) => [`${n.userId}.${n.investmentGroup}`, n]));
  const groupLines = [...groups.entries()].map(([key, g]) => {
    const at = withFolded(g.holder.id, g.group, { kind: 'INVESTMENT_GROUP', targetId: key, nomination: groupNomination.get(key) ?? null });
    return line(at.kind, at.targetId, 'INVESTMENTS', {
      label: GROUP_LABEL[g.group],
      detail: g.group === 'MUTUAL_FUNDS' ? plural(g.count, 'fund', 'funds') : plural(g.count, 'holding', 'holdings'),
      holder: g.holder,
      value: Math.round(g.value * 100) / 100,
      holdingType: g.group,
    }, at.nomination);
  });

  // A PPF, EPF or demat account is listed only when no investment line stands for it.
  const accountLines = accounts
    .filter((a) => !folds(a))
    .map((a) => line('BANK_ACCOUNT', a.id, INVESTMENT_ACCOUNT_TYPES.has(a.accountType) ? 'INVESTMENTS' : 'BANK', {
      label: bankLabel(a),
      detail: lastFour(a.accountNumberLast4),
      holder: a.user,
      value: Number(a.currentBalance),
      holdingType: a.accountType,
    }, a.nomination));

  const all: NomineeLine[] = [
    ...accountLines,
    ...fds.map((f) => line('FIXED_DEPOSIT', f.id, 'BANK', {
      label: `${f.bankName} fixed deposit`,
      detail: null,
      holder: f.user,
      value: Math.round(fdValueOn({
        principal: Number(f.principalAmount),
        ratePct: Number(f.interestRate),
        payout: f.interestPayoutType,
        start: f.startDate,
        maturity: f.maturityDate,
        maturityAmount: Number(f.maturityAmount),
      }, today) * 100) / 100,
    }, f.nomination)),
    ...rds.map((r) => line('RECURRING_DEPOSIT', r.id, 'BANK', {
      label: `${r.bankName} recurring deposit`, detail: null, holder: r.user, value: Number(r.totalDeposited),
    }, r.nomination)),
    ...rows,
    ...groupLines,
    ...gold.map((g) => line('GOLD_HOLDING', g.id, 'INVESTMENTS', {
      label: GOLD_BONDS_LABEL,
      detail: `${Number(g.quantityGrams)} g`,
      holder: g.user,
      value: Math.round(Number(g.quantityGrams) * Number(g.currentPricePerGram) * 100) / 100,
    }, g.nomination)),
    ...policies.map((p) => line('INSURANCE_POLICY', p.id, 'INSURANCE', {
      label: p.policyName,
      detail: [p.providerName, lastFour(p.policyNumber)].filter(Boolean).join(' · '),
      holder: p.user,
      value: null,
      cover: Number(p.sumAssured),
    }, p.nomination)),
    ...properties.map((p) => {
      const share = ownerShareMultiplier(p.owners, scope);
      return line('REAL_ESTATE', p.id, 'PROPERTY', {
        label: p.propertyName,
        detail: p.location,
        holder: p.user,
        value: Number(p.currentValue) * share,
        ownSharePercent: scope && p.owners.length > 0 ? share * 100 : null,
      }, p.nomination, 'NOT_APPLICABLE'); // property passes by will or law by default
    }),
    ...vehicles.map((v) => line('ASSET', v.id, 'PROPERTY', {
      label: v.name, detail: v.registrationNumber, holder: v.user, value: Number(v.value),
    }, v.nomination)),
  ];
  const lines = all
    .map((l, index) => ({ l, index }))
    .sort((a, b) => SECTION_ORDER.indexOf(a.l.section) - SECTION_ORDER.indexOf(b.l.section) || a.index - b.index)
    .map(({ l }) => l);

  const counted = lines.filter((l) => l.status !== 'NOT_APPLICABLE');
  const missing = counted.filter((l) => l.status === 'MISSING');
  const stale = counted.filter((l) => l.status === 'NEEDS_UPDATE');
  return {
    lines,
    summary: {
      covered: counted.filter((l) => l.status === 'SET').length,
      total: counted.length,
      missing: missing.length,
      // What the missing nominations hold; an overdrawn account holds nothing to pass on.
      missingValue: Math.round(missing.reduce((s, l) => s + Math.max(0, l.value ?? 0), 0) * 100) / 100,
      needsUpdate: stale.length,
      firstNeedsUpdateReason: stale[0]?.needsUpdateReason ?? null,
    },
    wills: users.map((u) => ({
      user: { id: u.id, name: u.name, colorTag: u.colorTag },
      madeOn: u.willMadeOn?.toISOString() ?? null,
      location: u.willLocation,
      canEdit: canEdit(u.id),
    })),
  };
}

// ─── Writing ──────────────────────────────────────────────────────────────────

/** Reads the `:kind/:targetId` of an edit call. A group's id is `${userId}.${group}`. */
export function parseTarget(kind: string, targetId: string): NominationTarget {
  if (kind === 'INVESTMENT_GROUP') {
    const [userId, group, ...rest] = targetId.split('.');
    if (!userId || rest.length > 0 || !(INVESTMENT_GROUPS as readonly string[]).includes(group)) {
      throw AppError.notFound('Holding');
    }
    return { kind, userId, group: group as InvestmentNominationGroup };
  }
  if (!(HOLDING_KINDS as readonly string[]).includes(kind)) throw AppError.notFound('Holding');
  return { kind: kind as HoldingKind, id: targetId };
}

/** Each holding kind's own unique column on Nomination: a holding has at most one. */
const UNIQUE_BY_KIND = {
  BANK_ACCOUNT: (id: string) => ({ bankAccountId: id }),
  FIXED_DEPOSIT: (id: string) => ({ fixedDepositId: id }),
  RECURRING_DEPOSIT: (id: string) => ({ recurringDepositId: id }),
  INVESTMENT: (id: string) => ({ investmentId: id }),
  GOLD_HOLDING: (id: string) => ({ goldHoldingId: id }),
  REAL_ESTATE: (id: string) => ({ realEstateId: id }),
  INSURANCE_POLICY: (id: string) => ({ insurancePolicyId: id }),
  ASSET: (id: string) => ({ assetId: id }),
} satisfies Record<HoldingKind, (id: string) => Prisma.NominationWhereUniqueInput>;

interface ResolvedTarget {
  holderId: string;
  label: string;
  unique: Prisma.NominationWhereUniqueInput;
  /** The columns a new nomination is created with, to point it at the holding. */
  link: Partial<Pick<Prisma.NominationUncheckedCreateInput,
    'userId' | 'investmentGroup' | 'bankAccountId' | 'fixedDepositId' | 'recurringDepositId' | 'investmentId'
    | 'goldHoldingId' | 'realEstateId' | 'insurancePolicyId' | 'assetId'>>;
}

const liveHolder = { user: { deletedAt: null } };

/** Finds the holding, its holder and label. 404 when it is gone or not the member's. */
async function resolveTarget(requester: Requester, target: NominationTarget): Promise<ResolvedTarget> {
  assertRequester(requester);
  const mine = (holderId: string) => isAdmin(requester) || holderId === requester.userId;

  if (target.kind === 'INVESTMENT_GROUP') {
    if (!mine(target.userId)) throw AppError.notFound('Holding');
    const user = await prisma.user.findFirst({ where: { id: target.userId, deletedAt: null }, select: { id: true, name: true } });
    // Only a group the list shows: one the member holds something of.
    const holds = user && await prisma.investment.findFirst({
      where: { userId: target.userId, type: { in: TYPES_OF_GROUP[target.group] } },
      select: { id: true },
    });
    if (!user || !holds) throw AppError.notFound('Holding');
    return {
      holderId: target.userId,
      // Whose: the activity log has no other way to tell one member's funds from another's.
      label: `${GROUP_LABEL[target.group]} · ${user.name.split(' ')[0]}`,
      unique: { userId_investmentGroup: { userId: target.userId, investmentGroup: target.group } },
      link: { userId: target.userId, investmentGroup: target.group },
    };
  }

  const { id } = target;
  let found: { userId: string; label: string } | null = null;
  switch (target.kind) {
    case 'BANK_ACCOUNT': {
      const a = await prisma.bankAccount.findFirst({
        where: { id, isActive: true, accountType: { in: [...NOMINATED_ACCOUNT_TYPES] }, ...liveHolder },
        select: { userId: true, bankName: true, accountType: true },
      });
      found = a && { userId: a.userId, label: bankLabel(a) };
      break;
    }
    case 'FIXED_DEPOSIT': {
      const f = await prisma.fixedDeposit.findFirst({ where: { id, status: 'ACTIVE', ...liveHolder }, select: { userId: true, bankName: true } });
      found = f && { userId: f.userId, label: `${f.bankName} fixed deposit` };
      break;
    }
    case 'RECURRING_DEPOSIT': {
      const r = await prisma.recurringDeposit.findFirst({ where: { id, status: 'ACTIVE', ...liveHolder }, select: { userId: true, bankName: true } });
      found = r && { userId: r.userId, label: `${r.bankName} recurring deposit` };
      break;
    }
    case 'INVESTMENT': {
      const i = await prisma.investment.findFirst({ where: { id, ...liveHolder }, select: { userId: true, type: true, name: true } });
      // Funds and stocks are nominated per group (the folio or demat account), not one by one.
      found = i && !GROUP_OF[i.type] ? { userId: i.userId, label: investmentLabel(i) } : null;
      break;
    }
    case 'GOLD_HOLDING': {
      const g = await prisma.goldHolding.findFirst({ where: { id, type: 'SGB', soldAt: null, ...liveHolder }, select: { userId: true } });
      found = g && { userId: g.userId, label: GOLD_BONDS_LABEL };
      break;
    }
    case 'REAL_ESTATE': {
      // The recorded owner decides; a co-owner sees the line read-only.
      const p = await prisma.realEstate.findFirst({ where: { id, soldAt: null, ...liveHolder }, select: { userId: true, propertyName: true } });
      found = p && { userId: p.userId, label: p.propertyName };
      break;
    }
    case 'INSURANCE_POLICY': {
      const p = await prisma.insurancePolicy.findFirst({
        where: { id, OR: [{ endDate: null }, { endDate: { gte: new Date() } }], ...liveHolder }, select: { userId: true, policyName: true } });
      found = p && { userId: p.userId, label: p.policyName };
      break;
    }
    case 'ASSET': {
      const a = await prisma.asset.findFirst({ where: { id, assetType: 'VEHICLE', soldAt: null, ...liveHolder }, select: { userId: true, name: true } });
      found = a && { userId: a.userId, label: a.name };
      break;
    }
  }
  if (!found || !mine(found.userId)) throw AppError.notFound('Holding');

  const unique = UNIQUE_BY_KIND[target.kind](id);
  return { holderId: found.userId, label: found.label, unique, link: unique };
}

export interface NominationInput {
  status: NominationStatus;
  nominees: { name: string; relation: string | null; sharePercent: string }[];
  needsUpdateReason: string | null;
  nominatedOn: Date | null;
}

export const MAX_NOMINEES = 3;

function validate(input: NominationInput): void {
  if (input.nominees.length > MAX_NOMINEES) throw AppError.validationError(`At most ${MAX_NOMINEES} nominees`);
  if (input.status === 'SET' && input.nominees.length === 0) {
    throw AppError.validationError('Name at least one nominee, or choose another status');
  }
  if (input.status === 'NEEDS_UPDATE' && !input.needsUpdateReason?.trim()) {
    throw AppError.validationError('Give a reason it needs updating');
  }
  if (input.status === 'NOT_APPLICABLE' && input.nominees.length > 0) {
    throw AppError.validationError('A holding that is not applicable has no nominees');
  }
  if (input.nominees.length > 0) {
    const total = input.nominees.reduce((sum, n) => sum.plus(n.sharePercent), new Prisma.Decimal(0));
    if (!total.equals(100)) throw AppError.validationError(`Shares must add up to 100% (they add up to ${total.toFixed(2)}%)`);
  }
}

/** What the audit log keeps of a nomination: the holder (for the member's Activity) and the holding. */
function snapshot(row: NominationRow, target: ResolvedTarget) {
  return {
    userId: target.holderId,
    holdingLabel: target.label,
    status: row.status,
    needsUpdateReason: row.needsUpdateReason,
    nominatedOn: row.nominatedOn?.toISOString() ?? null,
    nominees: nomineesOf(row),
  };
}
export type NominationSnapshot = ReturnType<typeof snapshot>;

export async function saveNomination(
  requester: Requester,
  target: NominationTarget,
  input: NominationInput,
): Promise<{ id: string; before: NominationSnapshot | null; after: NominationSnapshot }> {
  validate(input);
  const resolved = await resolveTarget(requester, target);
  const fields = {
    status: input.status,
    needsUpdateReason: input.status === 'NEEDS_UPDATE' ? input.needsUpdateReason!.trim() : null,
    nominatedOn: input.nominatedOn,
  };

  try {
    return await writeNomination(resolved, fields, input);
  } catch (err) {
    // Two first saves of the same holding at once: the unique key lets one through.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw AppError.conflict('Someone saved this nominee at the same moment. Reload and try again.');
    }
    throw err;
  }
}

function writeNomination(
  resolved: ResolvedTarget,
  fields: { status: NominationStatus; needsUpdateReason: string | null; nominatedOn: Date | null },
  input: NominationInput,
) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.nomination.findUnique({ where: resolved.unique, include: NOMINATION_INCLUDE });
    let id: string;
    if (existing) {
      id = existing.id;
      await tx.nomination.update({ where: { id }, data: fields });
    } else {
      id = (await tx.nomination.create({ data: { ...fields, ...resolved.link } })).id;
    }
    await tx.nominee.deleteMany({ where: { nominationId: id } });
    if (input.nominees.length > 0) {
      await tx.nominee.createMany({
        data: input.nominees.map((n, position) => ({
          nominationId: id,
          name: n.name.trim(),
          relation: n.relation?.trim() || null,
          sharePercent: n.sharePercent,
          position,
        })),
      });
    }
    const saved = await tx.nomination.findUnique({ where: { id }, include: NOMINATION_INCLUDE });
    return {
      id,
      before: existing ? snapshot(existing, resolved) : null,
      after: snapshot(saved!, resolved),
    };
  });
}

/** Back to Missing (or, for property, its by-law default). Null when nothing was recorded. */
export async function clearNomination(
  requester: Requester,
  target: NominationTarget,
): Promise<{ id: string; before: NominationSnapshot } | null> {
  const resolved = await resolveTarget(requester, target);
  const existing = await prisma.nomination.findUnique({ where: resolved.unique, include: NOMINATION_INCLUDE });
  if (!existing) return null;
  // deleteMany, not delete: a clear that raced another finds nothing, rather than throwing.
  const { count } = await prisma.nomination.deleteMany({ where: { id: existing.id } });
  if (count === 0) return null;
  return { id: existing.id, before: snapshot(existing, resolved) };
}

// ─── Wills ────────────────────────────────────────────────────────────────────

function willSnapshot(u: { id: string; willMadeOn: Date | null; willLocation: string | null }) {
  return { userId: u.id, madeOn: u.willMadeOn?.toISOString() ?? null, location: u.willLocation };
}

export async function saveWill(
  requester: Requester,
  userId: string,
  input: { madeOn: Date | null; location: string | null },
) {
  assertRequester(requester);
  if (!isAdmin(requester) && userId !== requester.userId) throw AppError.notFound('Member');
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null },
    select: { id: true, willMadeOn: true, willLocation: true },
  });
  if (!user) throw AppError.notFound('Member');
  const updated = await prisma.user.update({
    where: { id: userId },
    data: { willMadeOn: input.madeOn, willLocation: input.location?.trim() || null },
    select: { id: true, willMadeOn: true, willLocation: true },
  });
  return { before: willSnapshot(user), after: willSnapshot(updated) };
}
