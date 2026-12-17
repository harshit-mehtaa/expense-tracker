import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { normalizeOwnerShares, assertPrimaryOwnerRetained } from '../utils/ownerShares';
import {
  computeEmi, planPrepayment, planRateChange, PLAN_FAILURE_MESSAGES, type LoanState,
} from '../utils/loanMath';
import { getFYRange, istDay } from '../utils/financialYear';
import { replayLoanInterest, type ReplayLoan } from '../utils/loanInterestReplay';
import { prepareTransaction, writeTransactionTx, type NewTransactionInput } from './transactionService';
import { ensureCashAccount, lockAccountsForBalanceWrite } from './accountService';
import { recordAuditLog } from './auditService';
import type { Prisma, LoanType, Loan, RateChangeAdjust, RateChangeReason } from '@prisma/client';
import { hideDemoUsers } from '../config/tenant';
import { lockSharedHolding, unlinkPaymentsOfFormerHolders } from '../utils/holderLinks';

export interface LoanOwnerInput {
  userId: string;
  sharePercent: number;
}

/** Loan types secured against collateral — these must name the asset they're against. */
const SECURED_LOAN_TYPES: LoanType[] = ['HOME', 'AUTO', 'LAP', 'GOLD'];

// ─── Visibility ───────────────────────────────────────────────────────────────
//
// These are file-local ON PURPOSE, exactly as investmentService keeps
// userRealEstateWhere/userRealEstateWriteWhere private rather than promoting them into
// resolveTargetUserId. The shared `ownerScopedWhere` has ~52 call sites across 11
// entities and a flat `{ id, userId? }` shape with no OR; adding a co-owner clause there
// would silently widen visibility for budgets, insurance, capital gains and eight others.
// A loan-shaped predicate belongs to loans.

function userLoanWhere(userId: string): Prisma.LoanWhereInput {
  return {
    OR: [
      { userId },
      { owners: { some: { userId } } },
    ],
  };
}

function userLoanWriteWhere(id: string, requesterId: string, requesterRole: string): Prisma.LoanWhereInput {
  if (requesterRole === 'ADMIN') return { id };
  return {
    id,
    OR: [
      { userId: requesterId },
      { owners: { some: { userId: requesterId } } },
    ],
  };
}

// ─── Owners ───────────────────────────────────────────────────────────────────

function normalizeLoanOwners(defaultUserId: string, owners?: LoanOwnerInput[]) {
  return normalizeOwnerShares(defaultUserId, owners, 'Loan owner');
}

async function assertActiveLoanOwners(owners: LoanOwnerInput[]) {
  const ownerIds = owners.map((owner) => owner.userId);
  const activeUsers = await prisma.user.findMany({
    // Never a demo address in the family's database (see hideDemoUsers).
    where: { id: { in: ownerIds }, isActive: true, deletedAt: null, ...hideDemoUsers() },
    select: { id: true },
  });
  const activeIds = new Set(activeUsers.map((user) => user.id));
  const missing = ownerIds.find((ownerId) => !activeIds.has(ownerId));
  if (missing) throw AppError.validationError('All loan owners must be active family members');
}

/**
 * Secured loans must name their collateral.
 *
 * Enforced here rather than only in the route's Zod schema because the update route
 * parses with `patchOf()` (every field optional), so a PUT body of `{ loanType: 'HOME' }` carries no assetId
 * for a refinement to inspect — the check has to see the MERGED state, which only the
 * service has.
 */
/**
 * The linked asset must belong to the loan's owner.
 *
 * Presence alone is not enough: `loanInclude` returns the asset, so accepting an
 * arbitrary id would let one family member attach another's asset to their loan and
 * read its name, value and notes straight back out. It would also block the real owner
 * from deleting their own asset, since deleteAsset refuses while a loan is attached.
 * Mirrors the bankAccount ownership check in transactionService.
 */
async function assertAssetOwned(userId: string, assetId: string | null | undefined) {
  if (!assetId) return;
  const asset = await prisma.asset.findFirst({ where: { id: assetId, userId }, select: { id: true } });
  if (!asset) throw AppError.notFound('Asset');
}

export function assertAssetRequired(loanType: LoanType, assetId: string | null | undefined) {
  if (SECURED_LOAN_TYPES.includes(loanType) && !assetId) {
    throw AppError.validationError(
      `A ${loanType} loan is secured and must be linked to an asset`,
    );
  }
}

/** Attaches the requesting user's share, plus their proportion of the money figures. */
function decorateLoan(row: any, scopedUserId?: string) {
  const { user, owners = [], ...loan } = row;
  const ownerRows = owners.map((o: any) => ({
    userId: o.userId,
    sharePercent: Number(o.sharePercent),
    userName: o.user?.name ?? '',
  }));

  // When owner rows exist they ARE the source of truth — do NOT also fall back to 100%
  // for the primary. A loan can legitimately have owners:[{B:100}] while Loan.userId is
  // A (A created it, then assigned the whole share to B); crediting A 100% as well made
  // BOTH report the full balance and BOTH claim the full section 24B interest.
  // ownerRows.length === 0 covers loans predating the owners table.
  const sharePercent = scopedUserId
    ? ownerRows.find((o: any) => o.userId === scopedUserId)?.sharePercent
      ?? (ownerRows.length === 0 ? 100 : 0)
    : 100;
  const multiplier = sharePercent / 100;

  return {
    ...loan,
    userName: user?.name ?? '',
    owners: ownerRows,
    sharePercent,
    // Rounded to the paisa so the API never emits 1499999.9999999998.
    outstandingBalanceShare: Math.round(Number(loan.outstandingBalance) * multiplier * 100) / 100,
    emiAmountShare: Math.round(Number(loan.emiAmount) * multiplier * 100) / 100,
  };
}

const loanInclude = {
  user: { select: { name: true } },
  owners: { include: { user: { select: { name: true } } } },
  asset: true,
  // Changes not yet in effect: a pending one (the card's "New rate … from …" chip) or
  // one that could not be applied (its notice, until dismissed).
  rateChanges: { where: { appliedAt: null }, orderBy: { effectiveFrom: 'asc' } },
} as const;

// ─── CRUD ─────────────────────────────────────────────────────────────────────

/** The loan and its history in the shape the replay takes. */
function toReplayLoan(
  loan: Loan,
  rateChanges: { effectiveFrom: Date; newRate: unknown; oldRate: unknown; newEmi: unknown; oldEmi: unknown }[],
  prepayments: { date: Date; amount: unknown; reducedEmi: unknown }[],
): ReplayLoan {
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    principalAmount: Number(loan.principalAmount),
    interestRate: Number(loan.interestRate),
    emiAmount: Number(loan.emiAmount),
    emiDate: loan.emiDate,
    tenureMonths: loan.tenureMonths,
    disbursementDate: loan.disbursementDate,
    firstEmiDate: loan.firstEmiDate,
    closedAt: loan.closedAt,
    rateChanges: rateChanges.map((c) => ({
      effectiveFrom: c.effectiveFrom,
      newRate: Number(c.newRate),
      oldRate: num(c.oldRate),
      newEmi: num(c.newEmi),
      oldEmi: num(c.oldEmi),
    })),
    prepayments: prepayments.map((p) => ({ date: p.date, amount: Number(p.amount), reducedEmi: num(p.reducedEmi) })),
  };
}

/**
 * Each loan with `scheduledBalance`: what its repayment schedule says is owed today,
 * replayed from its terms, applied rate changes and prepayments (null when the start
 * data is incomplete). EMI links don't move the stored balance, so this is the figure
 * the Loans page offers to update it to.
 */
export async function getLoans(userId?: string, now: Date = new Date()) {
  await applyDueRateChanges();
  const rows = await prisma.loan.findMany({
    where: userId ? userLoanWhere(userId) : {},
    include: loanInclude,
    orderBy: { emiDate: 'asc' },
  });
  const ids = rows.map((row) => row.id);
  const [applied, prepayments] = ids.length === 0 ? [[], []] : await Promise.all([
    prisma.loanRateChange.findMany({ where: { loanId: { in: ids }, appliedAt: { not: null }, failedReason: null } }),
    prisma.loanPrepayment.findMany({ where: { loanId: { in: ids } } }),
  ]);
  return rows.map((row) => {
    const replay = replayLoanInterest(
      toReplayLoan(row, applied.filter((c) => c.loanId === row.id), prepayments.filter((p) => p.loanId === row.id)),
      now,
      now,
    );
    return { ...decorateLoan(row, userId), scheduledBalance: replay ? replay.balance : null };
  });
}

// ─── Interest paid in a financial year (estimated) ───────────────────────────

export interface LoanInterestPaid {
  fy: string;
  /** Sum over loans with a figure; a loan with incomplete start data adds nothing. */
  total: number;
  byLoan: { loanId: string; lenderName: string; loanType: LoanType; interest: number | null; emis: number }[];
  /** Always true: replayed monthly from the loan's terms, not read from the bank. */
  estimated: true;
}

/**
 * Interest paid so far in `fy` (to today, or the FY's end if it is over), each loan
 * replayed forward from its terms and history (utils/loanInterestReplay). Scope as the
 * loans list: an admin sees the family at full value, or one member at their share; a
 * member sees their own loans at their share.
 */
export async function getInterestPaidInFY(
  userId: string,
  role: string,
  fy: string,
  targetUserId?: string,
  now: Date = new Date(),
): Promise<LoanInterestPaid> {
  await applyDueRateChanges();
  const scopedUserId = role === 'ADMIN' ? targetUserId : userId;
  const loans = await prisma.loan.findMany({
    where: scopedUserId ? userLoanWhere(scopedUserId) : {},
    include: {
      owners: true,
      rateChanges: { where: { appliedAt: { not: null }, failedReason: null } },
      prepayments: true,
    },
    orderBy: { disbursementDate: 'asc' },
  });
  const { start, end } = getFYRange(fy);
  const to = end < now ? end : now;

  const byLoan: LoanInterestPaid['byLoan'] = [];
  let total = 0;
  for (const loan of loans) {
    const share = decorateLoan({ ...loan, owners: loan.owners }, scopedUserId).sharePercent / 100;
    const replay = replayLoanInterest(toReplayLoan(loan, loan.rateChanges, loan.prepayments), start, to);
    if (replay && replay.emis === 0 && replay.interest === 0) continue;
    const interest = replay ? Math.round(replay.interest * share * 100) / 100 : null;
    if (interest !== null) total += interest;
    byLoan.push({ loanId: loan.id, lenderName: loan.lenderName, loanType: loan.loanType, interest, emis: replay?.emis ?? 0 });
  }
  return { fy, total: Math.round(total * 100) / 100, byLoan, estimated: true };
}

/** A rate that is fixed for a while and then floats must say until when. */
export function assertRateTerms(rateType: Loan['rateType'] | undefined, fixedUntil: Date | null | undefined) {
  if (rateType === 'FIXED_THEN_FLOATING' && !fixedUntil) {
    throw AppError.validationError('Say until when the rate is fixed');
  }
}

export async function createLoan(
  userId: string,
  data: Omit<Prisma.LoanCreateInput, 'user'>,
  owners?: LoanOwnerInput[],
) {
  assertAssetRequired(data.loanType as LoanType, (data as any).assetId);
  assertRateTerms(data.rateType, data.fixedUntil as Date | null | undefined);
  await assertAssetOwned(userId, (data as any).assetId);
  const ownerRows = normalizeLoanOwners(userId, owners);
  await assertActiveLoanOwners(ownerRows);

  const loan = await prisma.loan.create({
    data: {
      ...data,
      userId,
      owners: { create: ownerRows.map((o) => ({ userId: o.userId, sharePercent: o.sharePercent })) },
    } as Prisma.LoanUncheckedCreateInput,
    include: loanInclude,
  });
  return decorateLoan(loan, userId);
}

export async function updateLoan(
  requesterId: string,
  id: string,
  data: Prisma.LoanUpdateInput,
  requesterRole = 'MEMBER',
  owners?: LoanOwnerInput[],
) {
  const loan = await prisma.loan.findFirst({ where: userLoanWriteWhere(id, requesterId, requesterRole) });
  if (!loan) throw AppError.notFound('Loan');

  // Validate against the MERGED state: a partial update changing only loanType must
  // still be checked against the asset already on the row.
  const nextLoanType = (data.loanType as LoanType | undefined) ?? loan.loanType;
  const nextAssetId = 'assetId' in data ? (data as any).assetId : loan.assetId;
  assertAssetRequired(nextLoanType, nextAssetId);
  // Scoped to the loan's owner, not the requester — a co-owner attaching an asset must
  // attach one the loan's owner holds, not one of their own.
  if ('assetId' in data) await assertAssetOwned(loan.userId, nextAssetId);
  assertRateTerms(
    (data.rateType as Loan['rateType'] | undefined) ?? loan.rateType,
    'fixedUntil' in data ? (data.fixedUntil as Date | null) : loan.fixedUntil,
  );
  // Once a loan has rate history, its rate changes only through a recorded rate change —
  // otherwise the history and the loan disagree. Compared by value: the edit form sends
  // the unchanged rate back as 8.5 against a stored "8.50".
  if (data.interestRate !== undefined && Number(data.interestRate) !== Number(loan.interestRate)) {
    const history = await prisma.loanRateChange.count({ where: { loanId: id } });
    if (history > 0) throw AppError.conflict('This loan has rate changes recorded. Record a rate change instead of editing the rate.');
  }

  let ownerRows: ReturnType<typeof normalizeLoanOwners> | undefined;
  if (owners !== undefined) {
    assertPrimaryOwnerRetained(owners, loan.userId, requesterId, requesterRole, 'Loan owner');
    // Default from the ROW's owner, never the requester — otherwise a co-owner could
    // reassign the loan to themselves by sending an empty owners array.
    ownerRows = normalizeLoanOwners(loan.userId, owners);
    await assertActiveLoanOwners(ownerRows);
  }

  return prisma.$transaction(async (ptx) => {
    // Locked before the owners rewrite so a concurrent link can't slip in an EMI by
    // someone being removed (see lockSharedHolding).
    if (ownerRows) await lockSharedHolding(ptx, 'Loan', id, 'UPDATE');
    const updated = await ptx.loan.update({
      where: { id },
      data: {
        ...data,
        ...(ownerRows
          ? { owners: { deleteMany: {}, create: ownerRows.map((o) => ({ userId: o.userId, sharePercent: o.sharePercent })) } }
          : {}),
      },
      include: loanInclude,
    });
    // undefined for an ADMIN, matching the GET path: an admin is not an owner, and
    // decorating with their id would write sharePercent 0 into the audit newValue.
    const decorated = decorateLoan(updated, requesterRole === 'ADMIN' ? undefined : requesterId);
    if (!ownerRows) return decorated;
    // The primary (loan.userId) can't change and always holds the loan.
    const holders = [loan.userId, ...ownerRows.map((o) => o.userId)];
    // The route audits these and reports the count; they are not a loan field.
    const unlinked = await unlinkPaymentsOfFormerHolders(ptx, 'Loan', id, holders);
    return { ...decorated, unlinked };
  });
}

export async function deleteLoan(requesterId: string, id: string, requesterRole = 'MEMBER') {
  const loan = await prisma.loan.findFirst({ where: userLoanWriteWhere(id, requesterId, requesterRole) });
  if (!loan) throw AppError.notFound('Loan');
  return prisma.loan.delete({ where: { id } });
}

/**
 * Snapshot fetch for audit logging — not an authorization check. updateLoan/deleteLoan
 * still enforce access via their own userLoanWriteWhere lookup; this only captures the
 * pre-mutation state for `recordAuditLog`.
 */
export async function getLoanForAudit(requesterId: string, id: string, requesterRole = 'MEMBER') {
  // Rate changes and prepayments are deleted with the loan (Cascade): the delete's audit
  // snapshot is the only record of them afterwards.
  return prisma.loan.findFirst({
    where: userLoanWriteWhere(id, requesterId, requesterRole),
    include: { rateChanges: true, prepayments: true },
  });
}

// ─── Amortization Schedule ────────────────────────────────────────────────────

export interface AmortizationRow {
  month: number;
  date: Date;
  openingBalance: number;
  emi: number;
  principal: number;
  interest: number;
  closingBalance: number;
  totalInterestPaid: number;
}

export function buildAmortizationSchedule(
  outstanding: number,
  annualRatePct: number,
  emiAmount: number,
  emiDate: number,
  startDate: Date,
): AmortizationRow[] {
  const monthlyRate = annualRatePct / 100 / 12;

  // Guard: EMI must exceed first month's interest, otherwise balance would grow infinitely
  if (outstanding > 0 && emiAmount <= outstanding * monthlyRate) {
    throw AppError.badRequest(
      `EMI (₹${emiAmount.toFixed(2)}) must be greater than first month's interest (₹${(outstanding * monthlyRate).toFixed(2)})`,
    );
  }

  const rows: AmortizationRow[] = [];
  let balance = outstanding;
  let totalInterest = 0;
  let month = 0;

  const date = new Date(startDate);

  while (balance > 0.5 && rows.length < 360) {
    month++;
    const interest = balance * monthlyRate;
    const principal = Math.min(emiAmount - interest, balance);
    const closingBalance = Math.max(balance - principal, 0);
    totalInterest += interest;

    rows.push({
      month,
      date: new Date(date),
      openingBalance: balance,
      emi: emiAmount,
      principal,
      interest,
      closingBalance,
      totalInterestPaid: totalInterest,
    });

    balance = closingBalance;
    date.setMonth(date.getMonth() + 1);
  }

  return rows;
}

export async function getLoanAmortization(userId: string | undefined, id: string) {
  await applyDueRateChanges(id);
  // Owner-inclusive: a co-owner must be able to see the schedule for a loan they
  // partly hold. `undefined` userId is the ADMIN family-wide path.
  const loan = await prisma.loan.findFirst({ where: userId ? { id, ...userLoanWhere(userId) } : { id } });
  if (!loan) throw AppError.notFound('Loan');

  const schedule = buildAmortizationSchedule(
    Number(loan.outstandingBalance),
    Number(loan.interestRate),
    Number(loan.emiAmount),
    loan.emiDate,
    new Date(),
  );

  const totalInterest = schedule.reduce((s, r) => s + r.interest, 0);
  const remainingMonths = schedule.length;

  return { loan, schedule, summary: { totalInterest, remainingMonths } };
}

// ─── Prepayment Simulation ────────────────────────────────────────────────────

export async function simulatePrepayment(
  userId: string | undefined,
  id: string,
  prepaymentAmount: number,
  mode: 'reduce_tenure' | 'reduce_emi',
) {
  await applyDueRateChanges(id);
  // Owner-inclusive: a co-owner must be able to see the schedule for a loan they
  // partly hold. `undefined` userId is the ADMIN family-wide path.
  const loan = await prisma.loan.findFirst({ where: userId ? { id, ...userLoanWhere(userId) } : { id } });
  if (!loan) throw AppError.notFound('Loan');

  const outstanding = Number(loan.outstandingBalance);
  const rate = Number(loan.interestRate);
  const emi = Number(loan.emiAmount);

  // Current schedule
  const current = buildAmortizationSchedule(outstanding, rate, emi, loan.emiDate, new Date());
  const currentTotalInterest = current.reduce((s, r) => s + r.interest, 0);

  const newOutstanding = Math.max(outstanding - prepaymentAmount, 0);

  let afterSchedule: AmortizationRow[];
  if (mode === 'reduce_emi') {
    // Recalculate EMI for remaining tenure
    const remainingMonths = current.length;
    // Same formula the loan form derives from — shared so the two can never disagree.
    // Falls back to the existing EMI when the prepayment clears the balance entirely
    // (newOutstanding === 0), where there is nothing left to amortise.
    const newEmi = computeEmi(newOutstanding, rate, remainingMonths) ?? Number(loan.emiAmount);
    afterSchedule = buildAmortizationSchedule(newOutstanding, rate, newEmi, loan.emiDate, new Date());
  } else {
    afterSchedule = buildAmortizationSchedule(newOutstanding, rate, emi, loan.emiDate, new Date());
  }

  const newTotalInterest = afterSchedule.reduce((s, r) => s + r.interest, 0);

  return {
    current: { months: current.length, totalInterest: currentTotalInterest },
    after: { months: afterSchedule.length, totalInterest: newTotalInterest },
    savings: {
      interestSaved: currentTotalInterest - newTotalInterest,
      monthsSaved: current.length - afterSchedule.length,
    },
    // A flat fee now, not a percentage of the prepayment — so it no longer scales
    // with how much is being repaid.
    prepaymentCharges: Number(loan.prepaymentChargesAmount ?? 0),
  };
}

// ─── Shared helpers for loan writes ───────────────────────────────────────────

function loanState(loan: Loan): LoanState {
  return {
    outstanding: Number(loan.outstandingBalance),
    rate: Number(loan.interestRate),
    emi: Number(loan.emiAmount),
    tenureMonths: loan.tenureMonths,
    disbursementDate: loan.disbursementDate,
    firstEmiDate: loan.firstEmiDate,
    endDate: loan.endDate,
  };
}

/**
 * Takes the loan's row lock and returns the row as it stands under it. Every write that
 * plans from the loan's figures (prepayment, rate change, applying a pending change)
 * goes through here first, so two of them can never plan from the same stale numbers.
 * Touching `updatedAt` is an UPDATE, which locks the row until the transaction ends.
 */
async function lockLoan(tx: Prisma.TransactionClient, id: string): Promise<Loan> {
  return tx.loan.update({ where: { id }, data: { updatedAt: new Date() } });
}

function todayIST(): string {
  return istDay();
}

function dateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * The latest effective date among the loan's rate changes: applied ones only, or pending
 * ones too. A prepayment only needs the applied ones, since a pending change is worked
 * out again from the balance on its day; a new rate change must follow both.
 */
async function latestRateChangeDate(
  db: Prisma.TransactionClient,
  loanId: string,
  { includePending }: { includePending: boolean },
): Promise<string | null> {
  const last = await db.loanRateChange.findFirst({
    where: { loanId, failedReason: null, ...(includePending ? {} : { appliedAt: { not: null } }) },
    orderBy: { effectiveFrom: 'desc' },
    select: { effectiveFrom: true },
  });
  return last ? dateOnly(last.effectiveFrom) : null;
}

/** A money movement tied to a loan, ready for writeTransactionTx inside the loan's lock. */
async function prepared(userId: string, data: NewTransactionInput) {
  const categoryId = await prepareTransaction(userId, data);
  return { data, categoryId };
}

// ─── Prepayment Recording ──────────────────────────────────────────────────────

export interface RecordPrepaymentInput {
  amount: number;
  date: string;
  mode: 'reduce_tenure' | 'reduce_emi';
  notes?: string | null;
  bankAccountId?: string | null;
  categoryId?: string | null;
  /** The bank's charge for this prepayment, if any; posted as its own expense. */
  chargeAmount?: number | null;
}

/** The checks a prepayment's date must pass, shared by the preview and the save. */
async function assertPrepaymentDate(loan: Loan, date: string) {
  const day = date.slice(0, 10);
  if (day > todayIST()) throw AppError.validationError('A prepayment cannot be dated in the future');
  if (day < dateOnly(loan.disbursementDate)) throw AppError.validationError('A prepayment cannot be dated before the loan was taken');
  // The savings are worked out at the loan's current rate, which is only right from the
  // latest rate change on.
  const last = await latestRateChangeDate(prisma, loan.id, { includePending: false });
  if (last && day < last) throw AppError.validationError('A prepayment cannot be dated before the latest rate change');
}

/**
 * What a prepayment would do, worked out exactly as recording it would — the dialog's
 * live preview, so what the user sees before saving is what gets saved.
 */
export async function previewPrepayment(
  requesterId: string,
  requesterRole: string,
  loanId: string,
  input: { amount: number; mode: 'reduce_tenure' | 'reduce_emi' },
) {
  await applyDueRateChanges(loanId);
  const loan = await prisma.loan.findFirst({ where: userLoanWriteWhere(loanId, requesterId, requesterRole) });
  if (!loan) throw AppError.notFound('Loan');
  if (input.amount > Number(loan.outstandingBalance)) {
    throw AppError.badRequest('Payment amount exceeds outstanding loan balance');
  }
  const result = planPrepayment(loanState(loan), input.amount, input.mode);
  if (!result.ok) throw AppError.validationError(PLAN_FAILURE_MESSAGES[result.reason]);
  return result.plan;
}

/**
 * Records a prepayment that actually happened, as opposed to `simulatePrepayment`'s
 * what-if. Two things must both be true afterward, or the feature is worse than not
 * having it: (1) the loan's numbers reflect it, and (2) net worth still balances — a
 * liability that drops with no matching drop in an asset silently inflates net worth by
 * the prepayment amount.
 *
 * ONE database transaction, under the loan's row lock: the payment (an EXPENSE linked via
 * `loanId` and recorded as the prepayment's `transactionId`), the bank's charge (an
 * EXPENSE NOT linked to the loan: a fee, not a repayment), the LoanPrepayment row, the
 * balance cut and the EMI/tenure update commit together or not at all. This is the only
 * place a payment lowers `outstandingBalance`: an ordinary loan link only records. The
 * plan is made from the row as it stands under the lock, so it is the same maths as the
 * preview (planPrepayment) on figures no one else can change meanwhile.
 */
export async function recordLoanPrepayment(
  requesterId: string,
  requesterRole: string,
  loanId: string,
  input: RecordPrepaymentInput,
) {
  await applyDueRateChanges(loanId);
  const loan = await prisma.loan.findFirst({ where: userLoanWriteWhere(loanId, requesterId, requesterRole) });
  if (!loan) throw AppError.notFound('Loan');
  await assertPrepaymentDate(loan, input.date);

  // Attributed to the loan's primary owner, not the requester: the loan's balance and
  // ledger belong to one owning user, same as every other loan mutation in this codebase.
  const payment = await prepared(loan.userId, {
    bankAccountId: input.bankAccountId ?? undefined,
    categoryId: input.categoryId ?? undefined,
    amount: input.amount,
    type: 'EXPENSE',
    description: `Loan prepayment — ${loan.lenderName}`,
    date: input.date,
    loanId,
  });
  const charge = input.chargeAmount
    ? await prepared(loan.userId, {
      bankAccountId: input.bankAccountId ?? undefined,
      amount: input.chargeAmount,
      type: 'EXPENSE',
      description: `Prepayment charge — ${loan.lenderName}`,
      date: input.date,
    })
    : null;

  return prisma.$transaction(async (tx) => {
    // Accounts before the loan, the order every loan write takes its locks in (rate
    // changes lock only the loan), so two of them can never wait on each other.
    await lockAccountsForBalanceWrite(tx, [input.bankAccountId]);
    const current = await lockLoan(tx, loanId);
    const result = planPrepayment(loanState(current), input.amount, input.mode);
    if (!result.ok) throw AppError.validationError(PLAN_FAILURE_MESSAGES[result.reason]);
    const { plan } = result;

    // Checked here, on the locked row: planPrepayment treats anything at or above the
    // balance as a closure, so an overpayment is refused rather than closing the loan.
    if (input.amount > Number(current.outstandingBalance)) {
      throw AppError.badRequest('Payment amount exceeds outstanding loan balance');
    }
    const transaction = await writeTransactionTx(tx, loan.userId, payment.data, payment.categoryId);
    const chargeTransaction = charge
      ? await writeTransactionTx(tx, loan.userId, charge.data, charge.categoryId)
      : null;

    // A prepayment that clears the whole balance is a CLOSURE, on the day it was paid.
    // `endDate` is deliberately left as it last projected — "closed early" is
    // closedAt < endDate, which only stays exact if endDate is never overwritten on the
    // way out.
    let loanUpdate: Prisma.LoanUpdateInput;
    if (plan.closes) {
      loanUpdate = { closedAt: new Date(input.date) };
    } else if (input.mode === 'reduce_emi') {
      loanUpdate = { emiAmount: plan.newEmi };
    } else {
      loanUpdate = { tenureMonths: plan.newTenureMonths, endDate: plan.newEndDate };
    }

    const prepayment = await tx.loanPrepayment.create({
      data: {
        loanId,
        amount: input.amount,
        date: new Date(input.date),
        notes: input.notes ?? null,
        reducedEmi: input.mode === 'reduce_emi' ? plan.newEmi : null,
        tenureReduced: input.mode === 'reduce_tenure' ? plan.remainingBefore - plan.remainingAfter : null,
        chargeAmount: input.chargeAmount ?? null,
        chargeTransactionId: chargeTransaction?.id ?? null,
        transactionId: transaction.id,
      },
    });
    const updatedLoan = await tx.loan.update({
      where: { id: loanId },
      data: { ...loanUpdate, outstandingBalance: { decrement: input.amount } },
    });
    return { transaction, chargeTransaction, prepayment, loan: updatedLoan, plan };
  });
}

// ─── Rate changes ─────────────────────────────────────────────────────────────

export interface RecordRateChangeInput {
  newRate: number;
  /** YYYY-MM-DD. Today or earlier applies now; later is saved pending until that day. */
  effectiveFrom: string;
  reason: RateChangeReason;
  adjust: RateChangeAdjust;
  feeAmount?: number | null;
}

/**
 * How a new change sits among the loan's others: at most one waits at a time, and none
 * starts before the latest. The save runs this again under the loan's lock, so two saves
 * at once can't both pass it.
 */
async function assertRateChangeOrder(db: Prisma.TransactionClient, loanId: string, day: string) {
  const pending = await db.loanRateChange.findFirst({
    where: { loanId, appliedAt: null, failedReason: null },
    select: { effectiveFrom: true },
  });
  if (pending) {
    throw AppError.conflict(`A rate change from ${dateOnly(pending.effectiveFrom)} is already waiting. Cancel it first.`);
  }
  const last = await latestRateChangeDate(db, loanId, { includePending: true });
  if (last && day < last) throw AppError.validationError('The new rate cannot start before the latest rate change');
}

/** Checks shared by the preview and the save. Returns whether the change waits. */
async function assertRateChange(loan: Loan, input: { newRate: number; effectiveFrom: string }) {
  if (loan.closedAt) throw AppError.badRequest('This loan is closed');
  if (!(Number(loan.outstandingBalance) > 0.5)) throw AppError.badRequest(PLAN_FAILURE_MESSAGES.NOTHING_OWED);
  const day = input.effectiveFrom.slice(0, 10);
  if (day < dateOnly(loan.disbursementDate)) throw AppError.validationError('The new rate cannot start before the loan was taken');
  await assertRateChangeOrder(prisma, loan.id, day);
  const waits = day > todayIST();
  if (!waits && input.newRate === Number(loan.interestRate)) {
    throw AppError.validationError('The new rate is the same as the current one');
  }
  return waits;
}

/**
 * What a rate change would do, worked out exactly as saving it would. For a change that
 * starts later, it is worked out from today's balance — and worked out again on the day.
 */
export async function previewRateChange(
  requesterId: string,
  requesterRole: string,
  loanId: string,
  input: { newRate: number; adjust: RateChangeAdjust; effectiveFrom: string },
) {
  await applyDueRateChanges(loanId);
  const loan = await prisma.loan.findFirst({ where: userLoanWriteWhere(loanId, requesterId, requesterRole) });
  if (!loan) throw AppError.notFound('Loan');
  const waits = await assertRateChange(loan, input);
  const result = planRateChange(loanState(loan), input.newRate, input.adjust);
  return result.ok
    ? { ok: true as const, waits, ...result.plan, currentEndDate: loan.endDate }
    : { ok: false as const, waits, reason: result.reason, message: PLAN_FAILURE_MESSAGES[result.reason] };
}

/** The figures written onto a change when it is applied, and the loan update with them. */
function appliedFigures(loan: Loan, newRate: number, adjust: RateChangeAdjust) {
  const result = planRateChange(loanState(loan), newRate, adjust);
  if (!result.ok) return { ok: false as const, reason: result.reason };
  const { plan } = result;
  return {
    ok: true as const,
    plan,
    loanUpdate: {
      interestRate: newRate,
      emiAmount: plan.newEmi,
      tenureMonths: plan.newTenureMonths,
      endDate: plan.newEndDate,
    },
    history: {
      oldRate: loan.interestRate,
      oldEmi: loan.emiAmount,
      newEmi: plan.newEmi,
      oldTenureMonths: loan.tenureMonths,
      newTenureMonths: plan.newTenureMonths,
      oldEndDate: loan.endDate,
      newEndDate: plan.newEndDate,
    },
  };
}

/** The audit snapshot of a rate change: names the loan and files it to its owner. */
function rateChangeSnapshot(loan: Loan, change: { [k: string]: unknown }, status: string) {
  return { ...change, userId: loan.userId, lenderName: loan.lenderName, status };
}

/**
 * Records a change to the loan's rate. From today or earlier, it applies at once: the
 * loan's rate, and its EMI or end date (per `adjust`), move from its balance now, in one
 * transaction with the history row and the fee. From a later day, it is saved pending
 * and applied on that day (applyDueRateChanges); the fee, already paid, is posted now.
 */
export async function recordRateChange(
  requesterId: string,
  requesterRole: string,
  loanId: string,
  input: RecordRateChangeInput,
) {
  await applyDueRateChanges(loanId);
  const loan = await prisma.loan.findFirst({ where: userLoanWriteWhere(loanId, requesterId, requesterRole) });
  if (!loan) throw AppError.notFound('Loan');
  const waits = await assertRateChange(loan, input);

  // Posted from the account the EMIs come from, attributed to the loan's owner. Not
  // linked to the loan: a loan-linked expense would cut the outstanding balance. A loan
  // with no account pays it in cash, so the fee still leaves some balance.
  const fee = input.feeAmount
    ? await prepared(loan.userId, {
      bankAccountId: loan.bankAccountId ?? undefined,
      paymentMode: loan.bankAccountId ? undefined : 'CASH',
      amount: input.feeAmount,
      type: 'EXPENSE',
      description: `Rate change fee — ${loan.lenderName}`,
      date: todayIST(),
    })
    : null;

  const result = await prisma.$transaction(async (tx) => {
    // The fee's account is locked before the loan, the order createTransaction takes them in.
    const feeAccountId = fee ? loan.bankAccountId ?? (await ensureCashAccount(tx, loan.userId)).id : null;
    await lockAccountsForBalanceWrite(tx, [feeAccountId]);
    const current = await lockLoan(tx, loanId);
    await assertRateChangeOrder(tx, loanId, input.effectiveFrom.slice(0, 10));
    let figures: ReturnType<typeof appliedFigures> | null = null;
    if (!waits) {
      figures = appliedFigures(current, input.newRate, input.adjust);
      if (!figures.ok) throw AppError.validationError(PLAN_FAILURE_MESSAGES[figures.reason]);
    }
    const feeTransaction = fee
      ? await writeTransactionTx(tx, loan.userId, { ...fee.data, bankAccountId: feeAccountId! }, fee.categoryId)
      : null;
    const change = await tx.loanRateChange.create({
      data: {
        loanId,
        effectiveFrom: new Date(input.effectiveFrom.slice(0, 10)),
        reason: input.reason,
        adjust: input.adjust,
        newRate: input.newRate,
        feeAmount: input.feeAmount ?? null,
        feeTransactionId: feeTransaction?.id ?? null,
        createdByUserId: requesterId,
        ...(figures?.ok ? { ...figures.history, appliedAt: new Date() } : {}),
      },
    });
    const updatedLoan = figures?.ok
      ? await tx.loan.update({ where: { id: loanId }, data: figures.loanUpdate })
      : current;
    return { change, loan: updatedLoan, feeTransaction };
  });

  await recordAuditLog({
    performedByUserId: requesterId,
    action: 'CREATE',
    entityType: 'LoanRateChange',
    entityId: result.change.id,
    newValue: rateChangeSnapshot(loan, result.change, waits ? 'PENDING' : 'APPLIED'),
  });
  return result;
}

/**
 * Cancels a rate change that has not started yet, or dismisses one that could not be
 * applied. A fee already posted stays.
 */
export async function cancelRateChange(
  requesterId: string,
  requesterRole: string,
  loanId: string,
  changeId: string,
) {
  const loan = await prisma.loan.findFirst({ where: userLoanWriteWhere(loanId, requesterId, requesterRole) });
  if (!loan) throw AppError.notFound('Loan');
  // Never an applied change: deleteMany with that condition, so a change the scheduler
  // applied a moment ago is never deleted out from under the loan.
  const change = await prisma.loanRateChange.findFirst({ where: { id: changeId, loanId } });
  if (!change) throw AppError.notFound('Rate change');
  const removed = await prisma.loanRateChange.deleteMany({
    where: { id: changeId, loanId, appliedAt: null },
  });
  if (removed.count === 0) throw AppError.conflict('This rate change has already taken effect');
  await recordAuditLog({
    performedByUserId: requesterId,
    action: 'DELETE',
    entityType: 'LoanRateChange',
    entityId: changeId,
    oldValue: rateChangeSnapshot(loan, change, 'CANCELLED'),
  });
}

/** Rate history, newest first. Visibility mirrors the amortization schedule. */
export async function listRateChanges(userId: string | undefined, id: string) {
  await applyDueRateChanges(id);
  const loan = await prisma.loan.findFirst({ where: userId ? { id, ...userLoanWhere(userId) } : { id } });
  if (!loan) throw AppError.notFound('Loan');
  return prisma.loanRateChange.findMany({ where: { loanId: id }, orderBy: { effectiveFrom: 'desc' } });
}

/**
 * Applies every pending rate change whose day has come (all loans, or one), oldest first.
 * Each is worked out from the loan's balance at that moment, under its row lock, so a
 * prepayment made while it waited is counted. One that cannot be applied — the loan
 * closed or paid off meanwhile, or the EMI would no longer cover the interest — is marked
 * failed with the reason and left for the person to see; it is never retried.
 *
 * Called hourly by the scheduler and before every loan read and write, so the loan never
 * shows a rate that has already been replaced. Never throws: a read must not fail
 * because a change could not be applied. Returns how many were applied.
 */
export async function applyDueRateChanges(loanId?: string): Promise<number> {
  let applied = 0;
  try {
    const due = await prisma.loanRateChange.findMany({
      where: {
        appliedAt: null,
        failedReason: null,
        effectiveFrom: { lte: new Date(todayIST()) },
        ...(loanId ? { loanId } : {}),
      },
      orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
    });
    for (const pending of due) {
      try {
        const outcome = await prisma.$transaction(async (tx) => {
          const loan = await lockLoan(tx, pending.loanId);
          // Claimed under the loan's lock: another runner that got here first already
          // applied or failed it.
          const still = await tx.loanRateChange.findFirst({
            where: { id: pending.id, appliedAt: null, failedReason: null },
          });
          if (!still) return null;
          const figures = loan.closedAt
            ? { ok: false as const, reason: 'NOTHING_OWED' as const }
            : appliedFigures(loan, Number(pending.newRate), pending.adjust);
          if (!figures.ok) {
            const change = await tx.loanRateChange.update({
              where: { id: pending.id },
              data: { failedReason: PLAN_FAILURE_MESSAGES[figures.reason] },
            });
            return { loan, change, status: 'FAILED' };
          }
          const change = await tx.loanRateChange.update({
            where: { id: pending.id },
            data: { ...figures.history, appliedAt: new Date() },
          });
          await tx.loan.update({ where: { id: loan.id }, data: figures.loanUpdate });
          return { loan, change, status: 'APPLIED' };
        });
        if (!outcome) continue;
        if (outcome.status === 'APPLIED') applied += 1;
        await recordAuditLog({
          performedByUserId: null,
          action: 'UPDATE',
          entityType: 'LoanRateChange',
          entityId: pending.id,
          newValue: rateChangeSnapshot(outcome.loan, outcome.change, outcome.status),
        });
      } catch (err) {
        console.error('[loans] could not apply a rate change', pending.id, err);
      }
    }
  } catch (err) {
    console.error('[loans] could not look for rate changes to apply', err);
  }
  return applied;
}

/**
 * Prepayment history. Visibility mirrors `getLoanAmortization` — same read-scope, not
 * the write-scope `recordLoanPrepayment` uses. A writer with no reader anywhere is the
 * exact defect this whole feature exists to fix (see DQ1); this exists so recording one
 * is not itself the same mistake in miniature.
 */
export async function listLoanPrepayments(userId: string | undefined, id: string) {
  const loan = await prisma.loan.findFirst({ where: userId ? { id, ...userLoanWhere(userId) } : { id } });
  if (!loan) throw AppError.notFound('Loan');
  return prisma.loanPrepayment.findMany({ where: { loanId: id }, orderBy: { date: 'desc' } });
}
