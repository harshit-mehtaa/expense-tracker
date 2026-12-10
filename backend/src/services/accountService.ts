import { AccountType, Prisma } from '@prisma/client';
import prisma from '../config/prisma';
import { AppError } from '../utils/AppError';
import { formatINR } from '../utils/indianFormat';
import { anchorCutoff, formatISTDate, getISTDateBoundary, startOfPreviousISTDay } from '../utils/financialYear';

// Prisma's direct-Postgres (non-Data-Proxy) client does not auto-retry a Serializable
// transaction's write-conflict — the caller must. P2034 is the client's error code for
// this (the raw Postgres SQLSTATE 40001 is not observable through the client, which
// re-codes it before the error reaches application code).
const SERIALIZATION_FAILURE_CODE = 'P2034';
const MAX_ANCHOR_RETRIES = 3;

// Serializable isolation alone does NOT protect the anchor invariant: Postgres SSI only
// detects conflicts between transactions that are ALL Serializable, but every other
// balance-mutating transaction in this codebase runs at the connection default (READ
// COMMITTED). Without an explicit lock, a concurrent createTransaction/updateTransaction/
// softDeleteTransaction can read stale anchor state, or applyAnchor's absolute set can
// silently discard a concurrent increment — a real, reachable lost-update, not a
// theoretical one (found by adversarial review, traced end to end).
//
// The fix: every transaction that reads anchor-derived state (openingBalanceDate,
// balanceSupersededByAnchor) to decide a balance write, OR writes currentBalance, must
// take this row lock FIRST — before any such read. Postgres row-level locks are taken
// regardless of isolation level, so this alone serializes every balance-mutating
// transaction against applyAnchor without requiring every caller to also be Serializable.
// Multiple account IDs are locked in sorted order to avoid a deadlock between two
// concurrent transfers that would otherwise lock the same two accounts in opposite order.
export async function lockAccountsForBalanceWrite(
  tx: Prisma.TransactionClient,
  accountIds: Array<string | null | undefined>,
): Promise<void> {
  const ids = Array.from(new Set(accountIds.filter((id): id is string => Boolean(id)))).sort();
  if (ids.length === 0) return;
  await tx.$queryRaw`SELECT id FROM "BankAccount" WHERE id = ANY(${ids}) FOR UPDATE`;
}

// Idempotent: finds the user's existing cash account or creates it. Must be called with
// a transactional client (tx) so "user created but no cash account" can never happen.
// The findFirst-then-create window is not perfectly race-proof under concurrent calls for
// the same userId — a Postgres partial unique index backs this as defense-in-depth, so at
// most one row is ever committed. On a race, the loser's create throws P2002; we do NOT
// attempt to read back the winner's row here, because Postgres aborts the whole
// transaction block on any error (25P02 on every subsequent statement on that connection,
// including a findFirst against the same `tx`) — so that read could never succeed. The
// caller must retry outside this transaction to observe the winner's row.
export async function ensureCashAccount(tx: Prisma.TransactionClient, userId: string) {
  const existing = await tx.bankAccount.findFirst({ where: { userId, isCashAccount: true } });
  if (existing) return existing;

  try {
    return await tx.bankAccount.create({
      data: {
        userId,
        bankName: 'Cash',
        accountType: AccountType.CASH,
        isCashAccount: true,
        currentBalance: 0,
        currency: 'INR',
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw AppError.conflict('Cash account is being provisioned concurrently — please retry');
    }
    throw error;
  }
}

// Each helper below passes an explicit `null` straight through (an intentional clear —
// see accounts.ts's `.nullable()` comment) rather than collapsing it to `undefined`
// (which Prisma treats as "field not provided, leave unchanged"). Losing this
// distinction here would silently no-op a clear even after the route schema accepts it,
// and — for the two derived-value helpers — leave a stale ifscPrefix/accountNumberLast4
// behind after its source field was cleared.
function normalizeAccountNumber(value: string | null | undefined): string | null | undefined {
  if (value === null) return null;
  const normalized = value?.replace(/[\s-]/g, '').trim();
  return normalized || undefined;
}

function normalizeIfscCode(value: string | null | undefined): string | null | undefined {
  if (value === null) return null;
  const normalized = value?.replace(/\s/g, '').trim().toUpperCase();
  return normalized || undefined;
}

function normalizeIfscPrefix(value: string | null | undefined): string | null | undefined {
  if (value === null) return null;
  const normalized = value?.trim().toUpperCase();
  return normalized || undefined;
}

function getIfscPrefix(value: string | null | undefined): string | null | undefined {
  if (value === null) return null;
  return value ? value.slice(0, 4) : undefined;
}

function getLast4(value: string | null | undefined): string | null | undefined {
  if (value === null) return null;
  return value ? value.slice(-4) : undefined;
}

// Live imported rows per account, so the UI can tell an account whose balance came from
// a statement import but was never tied to the statement's figures.
const IMPORTED_ROW_COUNT = {
  _count: { select: { transactions: { where: { importHash: { not: null }, deletedAt: null } } } },
} as const;

function withImportFlag<T extends { _count: { transactions: number } }>({ _count, ...rest }: T) {
  return { ...rest, hasImportedRows: _count.transactions > 0 };
}

export async function getAccounts(userId: string | undefined, requesterId: string, requesterRole: string) {
  // MEMBER: always own accounts only
  if (requesterRole !== 'ADMIN') {
    const accounts = await prisma.bankAccount.findMany({
      where: { userId: requesterId, isActive: true },
      include: IMPORTED_ROW_COUNT,
      orderBy: { bankName: 'asc' },
    });
    return accounts.map(withImportFlag);
  }

  // ADMIN viewing a specific member
  if (userId) {
    const accounts = await prisma.bankAccount.findMany({
      where: { userId, isActive: true },
      include: IMPORTED_ROW_COUNT,
      orderBy: { bankName: 'asc' },
    });
    return accounts.map(withImportFlag);
  }

  // ADMIN family-wide: all accounts for active users, include owner name
  const accounts = await prisma.bankAccount.findMany({
    where: { isActive: true, user: { isActive: true, deletedAt: null } },
    include: { user: { select: { name: true, colorTag: true } }, ...IMPORTED_ROW_COUNT },
    orderBy: [{ user: { name: 'asc' } }, { bankName: 'asc' }],
  });

  return accounts.map(({ user, ...rest }) => ({
    ...withImportFlag(rest),
    userName: user?.name ?? '',
    userColorTag: user?.colorTag ?? null,
  }));
}

export async function getAccountById(accountId: string, requesterId: string, requesterRole: string) {
  const account = await prisma.bankAccount.findUnique({ where: { id: accountId } });
  if (!account) throw AppError.notFound('Account');
  if (requesterRole !== 'ADMIN' && account.userId !== requesterId) {
    throw AppError.forbidden();
  }
  return account;
}

export async function createAccount(
  userId: string,
  data: {
    bankName: string;
    ifscPrefix?: string | null;
    ifscCode?: string | null;
    accountNumber?: string | null;
    accountNumberLast4?: string | null;
    accountType: string;
    currentBalance?: number;
    currency?: string;
    creditLimit?: number | null;
    billingCycleStartDay?: number | null;
    billingCycleEndDay?: number | null;
    paymentDueDay?: number | null;
    maturityDate?: string | null;
    upiId?: string | null;
  },
) {
  if (data.accountType === AccountType.CASH) {
    throw AppError.badRequest('Cash accounts are system-managed and cannot be created manually');
  }
  const accountNumber = normalizeAccountNumber(data.accountNumber);
  const ifscCode = normalizeIfscCode(data.ifscCode);
  return prisma.bankAccount.create({
    data: {
      userId,
      bankName: data.bankName,
      ifscPrefix: getIfscPrefix(ifscCode) ?? normalizeIfscPrefix(data.ifscPrefix),
      ifscCode,
      accountNumber,
      accountNumberLast4: getLast4(accountNumber) ?? data.accountNumberLast4,
      accountType: data.accountType as AccountType,
      currentBalance: data.currentBalance ?? 0,
      currency: data.currency ?? 'INR',
      creditLimit: data.creditLimit,
      billingCycleStartDay: data.billingCycleStartDay,
      billingCycleEndDay: data.billingCycleEndDay,
      paymentDueDay: data.paymentDueDay,
      maturityDate: data.maturityDate ? new Date(data.maturityDate) : undefined,
      upiId: data.upiId,
    },
  });
}

export async function updateAccount(
  accountId: string,
  requesterId: string,
  requesterRole: string,
  data: Partial<{
    bankName: string;
    ifscPrefix: string | null;
    ifscCode: string | null;
    accountNumber: string | null;
    accountNumberLast4: string | null;
    accountType: string;
    currentBalance: number;
    upiId: string | null;
    isActive: boolean;
    creditLimit: number | null;
    billingCycleStartDay: number | null;
    billingCycleEndDay: number | null;
    paymentDueDay: number | null;
    maturityDate: string | null;
  }>,
) {
  const account = await getAccountById(accountId, requesterId, requesterRole);
  if (account.isCashAccount && data.isActive === false) {
    throw AppError.badRequest('The cash account cannot be deactivated');
  }
  if (account.isCashAccount && data.accountType !== undefined && data.accountType !== AccountType.CASH) {
    throw AppError.badRequest('The cash account\'s type cannot be changed');
  }
  if (!account.isCashAccount && data.accountType === AccountType.CASH) {
    throw AppError.badRequest('An existing account cannot be converted to the cash account');
  }
  // Once an anchor is set, currentBalance must only move via applyAnchor (recompute) or
  // reconcileAccount (dated correction transaction) — both preserve the invariant
  // currentBalance == openingBalance + sum(non-superseded deltas). A raw PUT here would
  // silently break that invariant with no correction row and no supersede recompute.
  // Keyed on an actual value change, not mere presence — the account edit form always
  // resends currentBalance unchanged on every save.
  if (
    account.openingBalanceDate
    && data.currentBalance !== undefined
    && !new Prisma.Decimal(data.currentBalance).equals(account.currentBalance)
  ) {
    throw AppError.badRequest(
      'This account has an opening-balance anchor set — use the opening-balance or reconcile endpoint to change its balance, not a direct edit.',
    );
  }
  const accountNumber = data.accountNumber !== undefined ? normalizeAccountNumber(data.accountNumber) : undefined;
  const ifscCode = data.ifscCode !== undefined ? normalizeIfscCode(data.ifscCode) : undefined;

  return prisma.bankAccount.update({
    where: { id: accountId },
    data: {
      ...data,
      accountType: data.accountType as AccountType | undefined,
      ...(data.ifscCode !== undefined && {
        ifscCode,
        ifscPrefix: getIfscPrefix(ifscCode),
      }),
      ...(data.accountNumber !== undefined && {
        accountNumber,
        accountNumberLast4: getLast4(accountNumber),
      }),
      maturityDate: data.maturityDate === null ? null : data.maturityDate ? new Date(data.maturityDate) : undefined,
      updatedAt: new Date(),
    },
  });
}

export async function reconcileAccount(
  accountId: string,
  requesterId: string,
  requesterRole: string,
  actualBalance: number,
  note?: string,
) {
  // Ownership/existence check only — the balance itself is read fresh INSIDE the
  // transaction below. Reading it here and reusing that value inside the transaction
  // (the previous implementation) is a TOCTOU: a concurrent transaction landing between
  // this read and the transaction's write would be silently overwritten by an absolute
  // set computed from a stale balance.
  await getAccountById(accountId, requesterId, requesterRole);
  const actualBalanceDecimal = new Prisma.Decimal(actualBalance);

  return prisma.$transaction(async (tx) => {
    // Lock FIRST, before any read that a balance decision depends on — otherwise a
    // concurrent applyAnchor can commit between this read and this transaction's write,
    // and this absolute set would silently discard it (or vice versa).
    await lockAccountsForBalanceWrite(tx, [accountId]);
    const fresh = await tx.bankAccount.findUniqueOrThrow({ where: { id: accountId } });

    // A correction transaction is always dated `new Date()` (today) — but if the
    // account's anchor cutoff is also today (or later), that correction would itself
    // land in the superseded window: inserted as non-superseded (wrong), and silently
    // reverted the next time applyAnchor recomputes. Reconcile and same-day-anchor are
    // fundamentally in tension ("balance right now" vs "everything today is excluded")
    // — reject rather than silently corrupt the invariant; the opening-balance endpoint
    // is the correct tool for "set today's balance."
    const cutoff = anchorCutoff(fresh.openingBalanceDate);
    if (cutoff && new Date() <= cutoff) {
      throw AppError.badRequest(
        'This account has an opening-balance anchor covering today — use the opening-balance endpoint to update today\'s balance instead.',
      );
    }
    // The same tension with a statement figure for today: the correction row would be on
    // or before the statement day, so the next write would fold it into the opening
    // balance and undo the reconcile. Entering today's statement figure is the way.
    const statementEnd = anchorCutoff(fresh.statementBalanceDate);
    if (statementEnd && new Date() <= statementEnd) {
      throw AppError.badRequest(
        'This account\'s balance is set from a statement dated today — use "Set balance from statement" to change today\'s balance instead.',
      );
    }

    const delta = actualBalanceDecimal.minus(fresh.currentBalance);

    // Create a correction transaction only if there's a discrepancy
    if (!delta.isZero()) {
      await tx.transaction.create({
        data: {
          userId: fresh.userId,
          bankAccountId: accountId,
          amount: delta.abs().toNumber(),
          type: delta.isPositive() ? 'INCOME' : 'EXPENSE',
          description: note ?? 'Balance Reconciliation',
          date: new Date(),
          tags: ['reconciliation'],
        },
      });
    }

    // Set balance directly to the confirmed actual value. The guard above guarantees
    // the correction transaction just created (dated today) is always strictly after
    // the anchor's cutoff, so it naturally falls inside the "since anchor" sum and this
    // absolute set stays consistent with applyAnchor's invariant.
    return tx.bankAccount.update({
      where: { id: accountId },
      data: { currentBalance: actualBalance },
    });
  });
}

// The only read-sum-write in the system: recomputes currentBalance from scratch and
// re-flags every Transaction.balanceSupersededByAnchor on the account, for set, edit,
// AND clear alike (openingBalance/openingBalanceDate both null = clear). Running this
// twice with identical inputs is a no-op. Never write openingBalance/openingBalanceDate
// or balanceSupersededByAnchor directly — always go through this function. (The one
// exception: a row first landing on an account — import, bulk "Set account" — gets its
// initial flag from the same anchorCutoff rule.)
export async function applyAnchor(
  accountId: string,
  requesterId: string,
  requesterRole: string,
  openingBalance: number | null,
  openingBalanceDate: string | null,
) {
  // Both-or-neither and future-date are enforced at the route (Zod), but this is the
  // sole sanctioned writer — a direct service call (script, future caller) must not be
  // able to bypass either rule.
  if ((openingBalance === null) !== (openingBalanceDate === null)) {
    throw AppError.badRequest('openingBalance and openingBalanceDate must both be set, or both be null to clear the anchor');
  }
  await getAccountById(accountId, requesterId, requesterRole);

  const anchorDate = openingBalanceDate ? getISTDateBoundary(openingBalanceDate, 'start') : null;
  if (anchorDate && anchorDate > new Date()) {
    throw AppError.badRequest('Opening-balance date cannot be in the future');
  }

  return runAnchorTransaction(async (tx) => {
    // Lock first — this is what makes every OTHER balance-mutating transaction in
    // the app (which run at READ COMMITTED, not Serializable) safe against this
    // one: a concurrent create/update/delete that also touches this BankAccount
    // row blocks until this transaction commits, so it never reads a state this
    // recompute is about to invalidate, and never writes into a snapshot this
    // recompute is about to overwrite.
    await lockAccountsForBalanceWrite(tx, [accountId]);
    // A hand-set (or cleared) opening balance takes over from any statement figure.
    return recomputeFromAnchor(
      tx,
      accountId,
      openingBalance === null ? null : new Prisma.Decimal(openingBalance),
      anchorDate,
      null,
    );
  });
}

// Signed sum of grouped amounts: INCOME adds; EXPENSE and single-leg TRANSFER rows both
// subtract, matching transactionService.ts's balanceDelta() sign convention.
function netOfTypeSums(sums: Array<{ type: string; _sum: { amount: Prisma.Decimal | null } }>): Prisma.Decimal {
  let net = new Prisma.Decimal(0);
  for (const row of sums) {
    const rowSum = row._sum.amount ?? new Prisma.Decimal(0);
    net = row.type === 'INCOME' ? net.plus(rowSum) : net.minus(rowSum);
  }
  return net;
}

// Runs an anchor write in a Serializable transaction, retrying a write-conflict. The
// caller's callback must take lockAccountsForBalanceWrite as its first statement — the
// lock is the real safety mechanism; Serializable + retry is a belt-and-braces second
// layer against genuine Serializable-vs-Serializable conflicts (e.g. two concurrent
// anchor writes on the same account). Explicit timeout matches statementImportService's
// precedent (commit b6f0d94) for the only other long-running, potentially-full-table-
// scoped transaction.
async function runAnchorTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  attempt = 1,
): Promise<T> {
  try {
    return await prisma.$transaction(fn, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      timeout: 30_000,
      maxWait: 10_000,
    });
  } catch (error) {
    const isSerializationFailure =
      error instanceof Prisma.PrismaClientKnownRequestError && error.code === SERIALIZATION_FAILURE_CODE;
    if (isSerializationFailure && attempt < MAX_ANCHOR_RETRIES) return runAnchorTransaction(fn, attempt + 1);
    if (isSerializationFailure) {
      throw AppError.conflict('This account is being updated concurrently — please retry.');
    }
    throw error;
  }
}

// The single recompute: re-flags every row's balanceSupersededByAnchor from scratch and
// absolute-sets currentBalance = opening + net(counted rows after the cutoff). Callers
// must already hold the account lock.
async function recomputeFromAnchor(
  tx: Prisma.TransactionClient,
  accountId: string,
  openingBalance: Prisma.Decimal | null,
  anchorDate: Date | null,
  statement: { balance: Prisma.Decimal; date: Date } | null,
) {
  const cutoff = anchorCutoff(anchorDate);

  // Recompute the supersede flag for every row from scratch — this is what makes
  // set/edit/clear a single idempotent code path (DQ5): moving the cutoff later
  // suppresses more rows, moving it earlier or clearing resurrects them.
  await tx.transaction.updateMany({
    where: { bankAccountId: accountId, deletedAt: null },
    data: { balanceSupersededByAnchor: false },
  });
  let supersededTransactionCount = 0;
  if (cutoff) {
    ({ count: supersededTransactionCount } = await tx.transaction.updateMany({
      where: { bankAccountId: accountId, deletedAt: null, date: { lte: cutoff } },
      data: { balanceSupersededByAnchor: true },
    }));
  }

  const sums = await tx.transaction.groupBy({
    by: ['type'],
    where: {
      bankAccountId: accountId,
      deletedAt: null,
      balanceImpactApplied: true,
      balanceSupersededByAnchor: false,
    },
    _sum: { amount: true },
  });

  const currentBalance = (openingBalance ?? new Prisma.Decimal(0)).plus(netOfTypeSums(sums));

  const account = await tx.bankAccount.update({
    where: { id: accountId },
    data: {
      openingBalance,
      openingBalanceDate: anchorDate,
      statementBalance: statement?.balance ?? null,
      statementBalanceDate: statement?.date ?? null,
      currentBalance,
    },
  });

  return { account, supersededTransactionCount };
}

// Derives and records the opening balance that makes the account's live rows add up to
// `balance` at the end of the IST day starting `statementDate`: the opening date is the
// IST day before the earliest live row (or the statement day itself when no row is on or
// before it), so no row is superseded and every row after the opening date counts.
// Callers must already hold the account lock.
async function deriveFromStatement(
  tx: Prisma.TransactionClient,
  accountId: string,
  balance: Prisma.Decimal,
  statementDate: Date,
) {
  const statementEnd = anchorCutoff(statementDate)!;
  const earliest = await tx.transaction.findFirst({
    where: { bankAccountId: accountId, deletedAt: null },
    orderBy: { date: 'asc' },
    select: { date: true },
  });

  let anchorDate = statementDate;
  let openingBalance = balance;
  if (earliest && earliest.date <= statementEnd) {
    anchorDate = startOfPreviousISTDay(earliest.date);
    const between = await tx.transaction.groupBy({
      by: ['type'],
      where: {
        bankAccountId: accountId,
        deletedAt: null,
        balanceImpactApplied: true,
        date: { gt: anchorCutoff(anchorDate)!, lte: statementEnd },
      },
      _sum: { amount: true },
    });
    openingBalance = balance.minus(netOfTypeSums(between));
  }

  const result = await recomputeFromAnchor(tx, accountId, openingBalance, anchorDate, {
    balance,
    date: statementDate,
  });
  return { ...result, openingBalance, openingBalanceDate: anchorDate };
}

export interface StatementBalanceKept {
  accountId: string;
  bankName: string;
  statementBalance: Prisma.Decimal;
  statementBalanceDate: Date;
  currentBalance: Prisma.Decimal;
}

// After rows are added to or removed from an account in bulk (an import, an undo), keeps
// the balance on the statement day equal to the figure the user entered, by deriving the
// opening balance again from the rows that are there now. Returns null for an account
// whose opening balance was set by hand, or that has none. Callers must already hold the
// account lock and run inside the transaction that changed the rows.
export async function reapplyStatementBalance(
  tx: Prisma.TransactionClient,
  accountId: string,
): Promise<StatementBalanceKept | null> {
  const account = await tx.bankAccount.findUniqueOrThrow({ where: { id: accountId } });
  if (!account.statementBalanceDate || account.statementBalance === null) return null;
  const statementBalance = new Prisma.Decimal(account.statementBalance);
  const { account: updated } = await deriveFromStatement(tx, accountId, statementBalance, account.statementBalanceDate);
  return {
    accountId,
    bankName: account.bankName,
    statementBalance,
    statementBalanceDate: account.statementBalanceDate,
    currentBalance: new Prisma.Decimal(updated.currentBalance),
  };
}

// One row a write added, removed or changed, on the account it was (or now is) on.
export interface BalanceTouch {
  accountId: string | null | undefined;
  date: Date;
}

// Every write that adds, removes or changes rows calls this under the lock, after its
// own balance updates. For each touched account whose opening balance follows a
// statement figure, it derives the opening balance again from the rows there now (see
// reapplyStatementBalance), so the balance on the statement day stays the figure the
// user entered, whatever order rows arrive or leave in. Returns those accounts where a
// touched row is dated on or before the statement day: rows the statement already
// includes, which therefore moved the opening balance rather than the balance. Other
// accounts are left as the caller's own updates set them.
export async function reapplyStatementBalances(
  tx: Prisma.TransactionClient,
  touches: BalanceTouch[],
): Promise<StatementBalanceKept[]> {
  const datesByAccount = new Map<string, Date[]>();
  for (const { accountId, date } of touches) {
    if (!accountId) continue;
    datesByAccount.set(accountId, [...(datesByAccount.get(accountId) ?? []), date]);
  }
  const kept: StatementBalanceKept[] = [];
  for (const accountId of [...datesByAccount.keys()].sort()) {
    const result = await reapplyStatementBalance(tx, accountId);
    if (!result) continue;
    const statementEnd = anchorCutoff(result.statementBalanceDate)!;
    if (datesByAccount.get(accountId)!.some((date) => date <= statementEnd)) kept.push(result);
  }
  return kept;
}

// "My statement says the balance was `balance` at the end of `asOf`." Instead of
// overwriting currentBalance, records the opening balance that makes the rows already on
// the account add up to `balance` on asOf (see deriveFromStatement), and remembers the
// figure so every later write keeps it true (reapplyStatementBalances). Rows dated after
// asOf still count on top. Another statement's figure, older or newer, replaces it — the
// user entering it is the correction; an opening balance set by hand is refused — moving a checked starting point silently is worse than asking the user to
// reconcile.
export async function setBalanceAsOf(
  accountId: string,
  requesterId: string,
  requesterRole: string,
  balance: number,
  asOf: string,
) {
  await getAccountById(accountId, requesterId, requesterRole);
  const asOfStart = getISTDateBoundary(asOf, 'start');
  if (asOfStart > new Date()) {
    throw AppError.badRequest('The statement date cannot be in the future');
  }
  // Rounded once here so the opening and current balances can't round apart in the
  // Decimal(15,2) columns.
  const target = new Prisma.Decimal(balance).toDecimalPlaces(2);

  return runAnchorTransaction(async (tx) => {
    await lockAccountsForBalanceWrite(tx, [accountId]);
    // Re-read under the lock: the anchor may have been set since the access check.
    const account = await tx.bankAccount.findUniqueOrThrow({ where: { id: accountId } });
    if (!account.isActive) {
      throw AppError.badRequest('This account is inactive');
    }
    if (account.openingBalanceDate && !account.statementBalanceDate) {
      // Display only — the figure is not used for arithmetic.
      const opening = formatINR(Number(account.openingBalance));
      throw AppError.conflict(
        `This account already starts from an opening balance of ${opening} on ${formatISTDate(account.openingBalanceDate)}. ` +
          'If the statement disagrees, use Reconcile in Accounts.',
      );
    }
    return deriveFromStatement(tx, accountId, target, asOfStart);
  });
}

export async function deleteAccount(accountId: string, requesterId: string, requesterRole: string) {
  const account = await getAccountById(accountId, requesterId, requesterRole);
  if (account.isCashAccount) {
    throw AppError.badRequest('The cash account cannot be deactivated');
  }

  // Soft-delete: set isActive = false
  return prisma.bankAccount.update({
    where: { id: accountId },
    data: { isActive: false },
  });
}
