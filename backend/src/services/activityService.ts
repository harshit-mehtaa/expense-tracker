import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { csvCell } from '../utils/csv';
import { UNKNOWN_ACCOUNT_ID, type ActivityKind } from './activityRules';

/**
 * The Activity log: audit rows turned into entries a family member can read. The audit
 * snapshots hold whole records (account numbers, PAN, notes), so
 * nothing from them is passed on except through the whitelist below: one label and one
 * amount per kind of record, and a fixed set of counts and flags.
 */

export interface Requester {
  userId: string;
  role: string;
}

export interface ActivityFilters {
  kind?: ActivityKind;
  since?: Date;
}

export interface ActivityDetail {
  rows?: number;
  imported?: number;
  duplicates?: number;
  removed?: number;
  generated?: number;
  bytes?: number;
  newDevice?: boolean;
  reason?: string;
  /** Loan rate changes only: the rates as decimal strings, the day it applies, and its state. */
  fromRate?: string;
  toRate?: string;
  effectiveFrom?: string;
  status?: string;
}

export interface ActivityEntry {
  id: string;
  at: string;
  who: { id: string; name: string; colorTag: string | null } | null;
  kind: string;
  action: string;
  entityType: string;
  subject: string | null;
  amount: string | null;
  previousAmount: string | null;
  detail: ActivityDetail;
  device: string | null;
  /** Admins only: members see null. */
  ipPrefix: string | null;
}

export const ACTIVITY_EXPORT_LIMIT = 10_000;
const ALERT_WINDOW_DAYS = 7;
const LABEL_MAX = 120;

type Snapshot = Record<string, unknown>;

/** Which snapshot field names a record, and which holds its amount. */
interface SubjectRule {
  label?: (snap: Snapshot, entityId: string) => unknown;
  amount?: string;
}

const field = (name: string) => (snap: Snapshot) => snap[name];

const SUBJECTS: Record<string, SubjectRule> = {
  Asset: { label: field('name'), amount: 'value' },
  BankAccount: { label: field('bankName') },
  // Named in toEntries: from the snapshot, or for an undo from the import itself.
  BankStatementImport: {},
  // Budget is named by its category, looked up per page (see categoryNames).
  Budget: { amount: 'amount' },
  CapitalGainEntry: { label: field('assetName') },
  Category: { label: field('name') },
  CategoryRule: { label: field('pattern') },
  DatabaseBackup: { label: (_snap, entityId) => entityId },
  Document: { label: field('fileName') },
  ExchangeRate: {
    label: (snap) =>
      typeof snap.fromCurrency === 'string' && typeof snap.toCurrency === 'string'
        ? `${snap.fromCurrency} → ${snap.toCurrency}`
        : null,
  },
  FixedDeposit: { label: field('bankName'), amount: 'principalAmount' },
  ForeignAssetDisclosure: { label: field('assetDescription') },
  GoldHolding: { label: field('description') },
  HousePropertyDetail: { label: field('propertyName') },
  InsurancePolicy: { label: field('policyName'), amount: 'premiumAmount' },
  Investment: { label: field('name') },
  Loan: { label: field('lenderName'), amount: 'principalAmount' },
  // Named by the holding; who was nominated never reaches the log's page or export.
  Nomination: { label: field('holdingLabel') },
  LoanPrepayment: { label: field('lenderName'), amount: 'amount' },
  LoanRateChange: { label: field('lenderName') },
  OtherSourceIncome: { label: field('description'), amount: 'amount' },
  RealEstate: { label: field('propertyName'), amount: 'currentValue' },
  RecurringDeposit: { label: field('bankName'), amount: 'monthlyInstallment' },
  RecurringRule: { label: field('description'), amount: 'amount' },
  SIP: { label: field('fundName'), amount: 'monthlyAmount' },
  SIPTransaction: { amount: 'amount' },
  Subscription: { label: field('name') },
  TaxProfile: { label: field('fyYear') },
  Transaction: { label: field('description'), amount: 'amount' },
  // User is named from the users table (see userNames), never by email.
  User: {},
  // A will is named by its member, like User; where it is kept stays out.
  Will: {},
};

/** Snapshot keys that may pass, renamed to what the page calls them. */
const COUNTS: [string, keyof ActivityDetail][] = [
  ['rowCount', 'rows'],
  ['rows', 'rows'],
  ['importedCount', 'imported'],
  ['duplicatesSkipped', 'duplicates'],
  ['removed', 'removed'],
  ['generated', 'generated'],
  ['bytes', 'bytes'],
];
const REASONS: ReadonlySet<string> = new Set(['WRONG_PASSWORD', 'UNKNOWN_ACCOUNT', 'DEACTIVATED']);
const RATE_STATUSES: ReadonlySet<string> = new Set(['APPLIED', 'PENDING', 'FAILED', 'CANCELLED']);

function asSnapshot(value: unknown): Snapshot | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Snapshot) : null;
}

function label(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text.slice(0, LABEL_MAX) : null;
}

/** A decimal string, exactly: snapshots store Decimals as strings, older ones as numbers. */
function amountOf(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  try {
    return new Prisma.Decimal(value).toString();
  } catch {
    return null;
  }
}

function detailOf(snap: Snapshot | null): ActivityDetail {
  const detail: ActivityDetail = {};
  if (!snap) return detail;
  for (const [from, to] of COUNTS) {
    const n = snap[from];
    if (typeof n === 'number' && Number.isInteger(n) && n >= 0) (detail as Record<string, number>)[to] = n;
  }
  if (typeof snap.newDevice === 'boolean') detail.newDevice = snap.newDevice;
  if (typeof snap.reason === 'string' && REASONS.has(snap.reason)) detail.reason = snap.reason;
  return detail;
}

/**
 * A rate change's figures, whitelisted: two rates, a YYYY-MM-DD day and a known state.
 * A cancelled one is a DELETE, so its figures are in the old snapshot.
 */
function rateDetail(snap: Snapshot): ActivityDetail {
  const detail: ActivityDetail = {};
  const from = amountOf(snap.oldRate);
  const to = amountOf(snap.newRate);
  if (from !== null) detail.fromRate = from;
  if (to !== null) detail.toRate = to;
  if (typeof snap.effectiveFrom === 'string' && /^\d{4}-\d{2}-\d{2}/.test(snap.effectiveFrom)) {
    detail.effectiveFrom = snap.effectiveFrom.slice(0, 10);
  }
  if (typeof snap.status === 'string' && RATE_STATUSES.has(snap.status)) detail.status = snap.status;
  return detail;
}

const auditSelect = {
  id: true,
  createdAt: true,
  action: true,
  entityType: true,
  entityId: true,
  kind: true,
  deviceLabel: true,
  ipPrefix: true,
  oldValueJson: true,
  newValueJson: true,
  performedBy: { select: { id: true, name: true, colorTag: true } },
} satisfies Prisma.AuditLogSelect;

type AuditRow = Prisma.AuditLogGetPayload<{ select: typeof auditSelect }>;

/**
 * A member's scope is built from their id; without one, `{ performedByUserId: undefined }`
 * would match every row (Prisma drops undefined filters). Fail closed instead.
 */
function assertRequester(requester: Requester): void {
  if (!requester.userId) throw new Error('Activity requester has no user id');
}

function scopeWhere(requester: Requester, filters: ActivityFilters): Prisma.AuditLogWhereInput {
  assertRequester(requester);
  return {
    ...(filters.kind ? { kind: filters.kind } : {}),
    ...(filters.since ? { createdAt: { gte: filters.since } } : {}),
    ...(requester.role === 'ADMIN'
      ? {}
      : { OR: [{ performedByUserId: requester.userId }, { subjectUserId: requester.userId }] }),
  };
}

async function namesById(
  ids: string[],
  find: (args: { where: { id: { in: string[] } }; select: { id: true; name: true } }) => Promise<{ id: string; name: string }[]>,
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const found = await find({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(found.map((r) => [r.id, r.name]));
}

async function toEntries(rows: AuditRow[], isAdmin: boolean): Promise<ActivityEntry[]> {
  const namedByUser = (r: AuditRow) => (r.entityType === 'User' || r.entityType === 'Will') && r.entityId !== UNKNOWN_ACCOUNT_ID;
  const userIds = rows.filter(namedByUser).map((r) => r.entityId);
  const categoryIds = rows
    .filter((r) => r.entityType === 'Budget')
    .map((r) => (asSnapshot(r.newValueJson) ?? asSnapshot(r.oldValueJson))?.categoryId)
    .filter((id): id is string => typeof id === 'string');
  // An undo's snapshot is its result, which has no file name: take it from the import.
  const unnamedImportIds = rows
    .filter((r) => r.entityType === 'BankStatementImport' && typeof (asSnapshot(r.newValueJson) ?? asSnapshot(r.oldValueJson))?.filename !== 'string')
    .map((r) => r.entityId);
  const [userNames, categoryNames, importFiles] = await Promise.all([
    namesById(userIds, (args) => prisma.user.findMany(args)),
    namesById(categoryIds, (args) => prisma.category.findMany(args)),
    namesById(unnamedImportIds, async ({ where }) =>
      (await prisma.bankStatementImport.findMany({ where, select: { id: true, filename: true } })).map((i) => ({ id: i.id, name: i.filename }))),
  ]);

  return rows.map((r) => {
    const next = asSnapshot(r.newValueJson);
    const prev = asSnapshot(r.oldValueJson);
    const snap = next ?? prev ?? {};
    const rule = SUBJECTS[r.entityType];

    let subject: string | null = null;
    if (namedByUser(r)) subject = userNames.get(r.entityId) ?? null;
    else if (r.entityType === 'Budget') subject = typeof snap.categoryId === 'string' ? categoryNames.get(snap.categoryId) ?? null : null;
    else if (r.entityType === 'BankStatementImport') subject = label(snap.filename) ?? label(importFiles.get(r.entityId));
    else if (rule?.label) subject = label(rule.label(snap, r.entityId));

    const amount = rule?.amount ? amountOf(snap[rule.amount]) : null;
    let previousAmount: string | null = null;
    if (rule?.amount && r.action === 'UPDATE' && next && prev) {
      const before = amountOf(prev[rule.amount]);
      if (before !== null && amount !== null && !new Prisma.Decimal(before).equals(amount)) previousAmount = before;
    }

    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      who: r.performedBy ? { id: r.performedBy.id, name: r.performedBy.name, colorTag: r.performedBy.colorTag } : null,
      kind: r.kind,
      action: r.action,
      entityType: r.entityType,
      subject,
      amount,
      previousAmount,
      detail: r.entityType === 'LoanRateChange' ? rateDetail(snap) : detailOf(next),
      device: r.deviceLabel,
      ipPrefix: isAdmin ? r.ipPrefix : null,
    };
  });
}

export async function listActivity(
  requester: Requester,
  query: ActivityFilters & { page: number; limit: number },
): Promise<{ rows: ActivityEntry[]; total: number; page: number; limit: number }> {
  const where = scopeWhere(requester, query);
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      select: auditSelect,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { rows: await toEntries(rows, requester.role === 'ADMIN'), total, page: query.page, limit: query.limit };
}

/** The newest entries in scope, up to ACTIVITY_EXPORT_LIMIT, for the CSV. */
export async function listActivityForExport(requester: Requester, filters: ActivityFilters): Promise<ActivityEntry[]> {
  const rows = await prisma.auditLog.findMany({
    where: scopeWhere(requester, filters),
    select: auditSelect,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: 0,
    take: ACTIVITY_EXPORT_LIMIT,
  });
  return toEntries(rows, requester.role === 'ADMIN');
}

/**
 * Failed sign-ins of the last week, by account: what the banner on the Activity tab
 * warns about. A member sees only their own account; nobody is locked out.
 */
export async function activityAlerts(requester: Requester): Promise<{
  total: number;
  accounts: { userId: string | null; name: string | null; count: number; lastAt: string }[];
}> {
  assertRequester(requester);
  const since = new Date(Date.now() - ALERT_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  // Grouped in the database, so a burst of failures is counted in full rather than cut
  // off at a read limit. kind leads the filter for the (kind, createdAt) index.
  const groups = await prisma.auditLog.groupBy({
    by: ['entityId'],
    where: {
      kind: 'SECURITY',
      action: 'SIGN_IN_FAILED',
      createdAt: { gte: since },
      ...(requester.role === 'ADMIN' ? {} : { subjectUserId: requester.userId }),
    },
    _count: { _all: true },
    _max: { createdAt: true },
  });

  const accounts = groups
    .map((g) => ({ id: g.entityId, count: g._count._all, lastAt: g._max.createdAt ?? since }))
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());
  const names = await namesById(
    accounts.map((a) => a.id).filter((id) => id !== UNKNOWN_ACCOUNT_ID),
    (args) => prisma.user.findMany(args),
  );

  return {
    total: accounts.reduce((sum, a) => sum + a.count, 0),
    accounts: accounts.map(({ id, count, lastAt }) => ({
      userId: id === UNKNOWN_ACCOUNT_ID ? null : id,
      name: names.get(id) ?? null,
      count,
      lastAt: lastAt.toISOString(),
    })),
  };
}

/** The log as CSV. Amounts are written in full: hiding them is a screen setting. */
export function buildActivityCsv(entries: ActivityEntry[], isAdmin: boolean): string {
  const headers = ['When', 'Who', 'Kind', 'Action', 'Item type', 'Item', 'Amount', 'Previous amount', 'Details', 'Device'];
  if (isAdmin) headers.push('Address');
  const lines = [headers.join(',')];
  for (const e of entries) {
    const details = Object.entries(e.detail).map(([k, v]) => `${k}=${String(v)}`).join('; ');
    const cells = [
      e.at,
      csvCell(e.who?.name ?? 'System'),
      csvCell(e.kind),
      csvCell(e.action),
      csvCell(e.entityType),
      csvCell(e.subject),
      e.amount ?? '',
      e.previousAmount ?? '',
      csvCell(details),
      csvCell(e.device),
    ];
    if (isAdmin) cells.push(csvCell(e.ipPrefix));
    lines.push(cells.join(','));
  }
  return lines.join('\r\n');
}
