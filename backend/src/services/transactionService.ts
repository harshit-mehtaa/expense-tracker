import crypto from 'crypto';
import { PaymentMode, Prisma, TransactionType } from '@prisma/client';
import prisma from '../config/prisma';
import { csvCell } from '../utils/csv';
import { AppError } from '../utils/AppError';
import { ensureCashAccount, lockAccountsForBalanceWrite, reapplyStatementBalances, type StatementBalanceKept } from './accountService';
import { resolveCategoryForTransaction } from './categoryRuleService';
import { assertCategoryMatchesTransactionType } from './categoryService';
import { anchorCutoff, formatISTDate, getFYRange, getISTDateBoundary, isValidFY } from '../utils/financialYear';
import { makeImportHash } from './importService';
import { buildPaginationArgs, processPaginationResult } from '../utils/pagination';
import {
  ASSET_LINKS, ASSET_LINK_SELECT, LINK_FILTER_KEYS, assetLinkOf, clearedAssetLinks, noCategoryLinkNulls, notInvested,
  type AssetLinkFields, type AssetLinkKind,
} from '../utils/transactionLinks';
import { lockHoldingKeyShare, lockSharedHolding } from '../utils/holderLinks';
import { advanceTaxMatchClause } from '../utils/advanceTax';
import { ownerListWhere } from '../utils/resolveTargetUserId';
import {
  fixedDepositName, goldName, investmentName, realEstateName, recurringDepositName,
} from '../utils/holdingNames';

export interface TransactionFilters {
  userId?: string;
  bankAccountId?: string;
  categoryId?: string;
  categoryIds?: string[];
  type?: string;
  types?: string[];
  paymentMode?: string;
  paymentModes?: string[];
  startDate?: string;
  endDate?: string;
  fy?: string;
  search?: string;
  minAmount?: number;
  maxAmount?: number;
  cursor?: string;
  limit?: number;
  sort?: string;
  /** Rows still waiting for a category. Transfers are excluded: they never take one. */
  uncategorized?: boolean;
  /** Rows linked to this loan / SIP / policy / subscription / holding (a Reports drill-down). */
  loanId?: string;
  sipId?: string;
  insurancePolicyId?: string;
  subscriptionId?: string;
  investmentId?: string;
  fixedDepositId?: string;
  recurringDepositId?: string;
  goldHoldingId?: string;
  realEstateId?: string;
  advanceTaxFy?: string;
  /**
   * The refund pickers: `original`, the expenses a refund may be tied to; `refund`, the
   * credits not yet tied to one. Filtered here so the page limit counts only those.
   */
  refundable?: 'original' | 'refund';
}

/**
 * What updateTransactionRefundLink accepts on each side: the original is a plain expense
 * that wasn't invested or advance tax, the refund an unlinked credit that pays nothing else.
 */
const REFUNDABLE_WHERE: Record<'original' | 'refund', Prisma.TransactionWhereInput> = {
  original: { type: 'EXPENSE', transferPairId: null, sipTransactionId: null, advanceTaxFy: null, ...notInvested() },
  refund: {
    type: 'INCOME', transferPairId: null, sipTransactionId: null,
    insurancePolicyId: null, refundForTransactionId: null, advanceTaxFy: null, ...notInvested(),
  },
};


type TransferAccountSummary = {
  bankName: string;
  accountNumberLast4: string | null;
  accountType: string;
};

function buildDateFilter(filters: { fy?: string; startDate?: string; endDate?: string }): Prisma.DateTimeFilter | undefined {
  const date: Prisma.DateTimeFilter = {};

  if (filters.fy) {
    const { start, end } = getFYRange(filters.fy);
    date.gte = start;
    date.lte = end;
  }
  if (filters.startDate) {
    const start = getISTDateBoundary(filters.startDate, 'start');
    date.gte = date.gte && date.gte > start ? date.gte : start;
  }
  if (filters.endDate) {
    const end = getISTDateBoundary(filters.endDate, 'end');
    date.lte = date.lte && date.lte < end ? date.lte : end;
  }

  return Object.keys(date).length ? date : undefined;
}

const MAX_EXTERNAL_ACCOUNT_LENGTH = 120;

function normalizeExternalAccount(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_EXTERNAL_ACCOUNT_LENGTH) {
    throw AppError.badRequest(`External account name must be ${MAX_EXTERNAL_ACCOUNT_LENGTH} characters or fewer`);
  }
  return trimmed;
}

async function attachTransferMetadata<T extends {
  id: string;
  transferPairId?: string | null;
  type?: string;
  bankAccount?: TransferAccountSummary | null;
}>(items: T[]): Promise<Array<T & {
  isCreditCardBillPayment: boolean;
  creditCardAccount: TransferAccountSummary | null;
  transferCounterpartyAccount: TransferAccountSummary | null;
  isOneSidedTransfer: boolean;
}>> {
  const pairIds = [...new Set(items.map((item) => item.transferPairId).filter((id): id is string => Boolean(id)))];
  if (pairIds.length === 0) {
    return items.map((item) => ({
      ...item,
      isCreditCardBillPayment: false,
      creditCardAccount: null,
      transferCounterpartyAccount: null,
      isOneSidedTransfer: false,
    }));
  }

  const transferLegs = await prisma.transaction.findMany({
    where: { transferPairId: { in: pairIds }, deletedAt: null },
    select: {
      id: true,
      transferPairId: true,
      type: true,
      bankAccount: { select: { bankName: true, accountNumberLast4: true, accountType: true } },
    },
  });
  type TransferLeg = (typeof transferLegs)[number];
  const legsByPair = new Map<string, TransferLeg[]>();
  for (const leg of transferLegs) {
    if (!leg.transferPairId) continue;
    const existing = legsByPair.get(leg.transferPairId) ?? [];
    existing.push(leg);
    legsByPair.set(leg.transferPairId, existing);
  }

  return items.map((item) => {
    const legs = item.transferPairId ? (legsByPair.get(item.transferPairId) ?? []) : [];
    const pairedLeg = legs.find((leg) => leg.id !== item.id) ?? null;
    const isOneSidedTransfer = Boolean(item.transferPairId && !pairedLeg);
    const counterparty = pairedLeg?.bankAccount ?? null;
    const creditCardPaymentLeg = isOneSidedTransfer
      ? undefined
      : legs.find((leg) => leg.type === 'INCOME' && leg.bankAccount?.accountType === 'CREDIT_CARD');

    return {
      ...item,
      isCreditCardBillPayment: Boolean(creditCardPaymentLeg),
      creditCardAccount: creditCardPaymentLeg?.bankAccount ?? null,
      transferCounterpartyAccount: counterparty,
      isOneSidedTransfer,
    };
  });
}

type TransferCounterpartCandidate = {
  id: string;
  date: Date;
  description: string;
  remark: string | null;
  amount: Prisma.Decimal;
  type: TransactionType;
  balanceImpactApplied: boolean;
  balanceSupersededByAnchor: boolean;
  bankAccount: TransferAccountSummary | null;
};

async function findTransferCounterpartCandidates(
  ptx: Prisma.TransactionClient,
  original: { id: string; userId: string; amount: Prisma.Decimal | number; date: Date },
  data: { bankAccountId: string; type: TransactionType },
) {
  return ptx.transaction.findMany({
    where: {
      id: { not: original.id },
      userId: original.userId,
      deletedAt: null,
      transferPairId: null,
      bankAccountId: data.bankAccountId,
      type: data.type,
      amount: original.amount,
      date: original.date,
      sipId: null,
      sipTransactionId: null,
      insurancePolicyId: null,
      subscriptionId: null,
      refundForTransactionId: null,
      loanId: null,
      advanceTaxFy: null,
      ...clearedAssetLinks(),
    },
    select: {
      id: true,
      date: true,
      description: true,
      remark: true,
      amount: true,
      type: true,
      balanceImpactApplied: true,
      balanceSupersededByAnchor: true,
      bankAccount: { select: { bankName: true, accountNumberLast4: true, accountType: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
}

async function resolveTransferCounterpart(
  ptx: Prisma.TransactionClient,
  original: { id: string; userId: string; amount: Prisma.Decimal | number; date: Date },
  data: { bankAccountId: string; type: TransactionType; counterpartTransactionId?: string },
): Promise<TransferCounterpartCandidate | null> {
  const candidates = await findTransferCounterpartCandidates(ptx, original, data);
  if (data.counterpartTransactionId) {
    const selected = candidates.find((candidate) => candidate.id === data.counterpartTransactionId);
    if (!selected) throw AppError.badRequest('Selected transfer counterpart is not a valid match');
    return selected;
  }
  if (candidates.length > 1) {
    throw AppError.conflict(
      'Multiple matching counterparty transactions found. Select the correct matching transaction instead of creating a new transfer leg.',
      'MULTIPLE_TRANSFER_COUNTERPARTS',
    );
  }
  return candidates[0] ?? null;
}

export async function getTransferCounterpartCandidates(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  bankAccountId: string,
) {
  const original = await prisma.transaction.findUnique({ where: { id: transactionId } });
  if (!original || original.deletedAt) throw AppError.notFound('Transaction');
  if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
  if (original.transferPairId) throw AppError.badRequest('Transaction is already marked as a transfer');
  if (original.subscriptionId) throw AppError.badRequest('Subscription-linked transactions cannot be converted to transfers');
  if (original.type !== 'EXPENSE' && original.type !== 'INCOME') {
    throw AppError.badRequest('Only income or expense transactions can be converted to transfers');
  }
  if (!original.bankAccountId) throw AppError.badRequest('Bank account is required to find transfer matches');
  if (original.bankAccountId === bankAccountId) throw AppError.badRequest('Counterparty account must be different');

  // isActive: a deleted account (soft-deleted, still in the table) is never a counterparty.
  const account = await prisma.bankAccount.findFirst({ where: { id: bankAccountId, userId: original.userId, isActive: true } });
  if (!account) throw AppError.notFound('Counterparty bank account');

  return findTransferCounterpartCandidates(prisma, original, {
    bankAccountId,
    type: original.type === 'EXPENSE' ? 'INCOME' : 'EXPENSE',
  });
}

/**
 * The where-clause of the transaction list for `filters`, scoped to what the requester
 * may see: a MEMBER their own rows, an ADMIN one member's (filters.userId) or, with
 * none, the family's. Shared by the list and its summary so the two always agree.
 */
export function buildTransactionWhere(
  requesterId: string,
  requesterRole: string,
  filters: TransactionFilters,
): Prisma.TransactionWhereInput {
  // MEMBER: own data only. ADMIN + userId: specific member. ADMIN + no userId: family-wide.
  const effectiveUserId = requesterRole !== 'ADMIN' ? requesterId : filters.userId;

  const where: Prisma.TransactionWhereInput = {
    ...(effectiveUserId ? { userId: effectiveUserId } : {}),
    deletedAt: null,
  };

  if (filters.bankAccountId) where.bankAccountId = filters.bankAccountId;
  if (filters.uncategorized) {
    // Takes precedence over a category filter: "no category AND in [...]" could never match.
    // Only rows a category can actually be set on: transfers never take one, and a SIP
    // debit's category is cleared on purpose (it shows its SIP instead). A loan EMI, an
    // insurance premium or a payment into a holding is labelled by what it pays, so it
    // doesn't need one either.
    Object.assign(where, noCategoryLinkNulls());
    where.categoryId = null;
    where.transferPairId = null;
    where.type = { not: 'TRANSFER' };
  } else if (filters.categoryIds?.length) {
    where.categoryId = { in: filters.categoryIds };
  } else if (filters.categoryId) {
    where.categoryId = filters.categoryId;
  }
  if (filters.types?.length) {
    where.type = { in: filters.types as TransactionType[] };
  } else if (filters.type) {
    where.type = filters.type as TransactionType;
  }
  if (filters.paymentModes?.length) {
    where.paymentMode = { in: filters.paymentModes as PaymentMode[] };
  } else if (filters.paymentMode) {
    where.paymentMode = filters.paymentMode as PaymentMode;
  }

  if (filters.search) {
    where.OR = [
      { description: { contains: filters.search, mode: 'insensitive' } },
      { remark: { contains: filters.search, mode: 'insensitive' } },
    ];
  }

  const dateFilter = buildDateFilter(filters);
  if (dateFilter) where.date = dateFilter;

  if (filters.minAmount !== undefined || filters.maxAmount !== undefined) {
    where.amount = {};
    if (filters.minAmount !== undefined) where.amount.gte = filters.minAmount;
    if (filters.maxAmount !== undefined) where.amount.lte = filters.maxAmount;
  }

  // In AND, not as top-level keys: with "Needs a category" (loanId: null) the two must
  // both hold, so the list is empty rather than one filter silently replacing the other.
  const links = LINK_FILTER_KEYS.flatMap((key) => {
    const val = filters[key];
    if (!val) return [];
    return [key === 'advanceTaxFy' ? advanceTaxMatchClause(val) : { [key]: val }];
  });
  if (links.length > 0) where.AND = [...links, { transferPairId: null }];
  if (filters.refundable) where.AND = [...((where.AND as Prisma.TransactionWhereInput[] | undefined) ?? []), REFUNDABLE_WHERE[filters.refundable]];

  return where;
}

/** What a listed or fetched row carries (the audit log's before/after reads this too). */
const TRANSACTION_INCLUDE = {
  category: {
    select: {
      id: true,
      name: true,
      color: true,
      icon: true,
      type: true,
      parentId: true,
      parent: { select: { id: true, name: true, icon: true, type: true, parentId: true } },
    },
  },
  bankAccount: { select: { bankName: true, accountNumberLast4: true, accountType: true } },
  sip: { select: { fundName: true, folioNumber: true, monthlyAmount: true, sipDate: true } },
  sipTransaction: {
    select: {
      units: true,
      nav: true,
      amount: true,
      type: true,
      investment: { select: { name: true } },
    },
  },
  insurancePolicy: { select: { id: true, policyName: true, providerName: true, policyNumber: true, policyType: true, premiumAmount: true } },
  loan: { select: { id: true, lenderName: true, loanType: true, closedAt: true } },
  // A prepayment's own payment is locked; the row's menu needs to know.
  prepaymentPayment: { select: { id: true } },
  refundFor: {
    select: {
      id: true,
      description: true,
      amount: true,
      date: true,
      categoryId: true,
      category: { select: { id: true, name: true, icon: true, type: true, parentId: true, parent: { select: { id: true, name: true, icon: true, type: true, parentId: true } } } },
    },
  },
  refunds: {
    where: { deletedAt: null },
    orderBy: { date: 'desc' },
    select: { id: true, amount: true, date: true, description: true },
  },
  user: { select: { name: true, colorTag: true } },
  // A payment into a holding: enough to name it on the row.
  investment: { select: { id: true, name: true } },
  fixedDeposit: { select: { id: true, bankName: true } },
  recurringDeposit: { select: { id: true, bankName: true } },
  goldHolding: { select: { id: true, type: true, description: true } },
  realEstate: { select: { id: true, propertyName: true } },
} satisfies Prisma.TransactionInclude;

export async function getTransactions(
  requesterId: string,
  requesterRole: string,
  filters: TransactionFilters,
) {
  const where = buildTransactionWhere(requesterId, requesterRole, filters);

  const paginationArgs = buildPaginationArgs({
    cursor: filters.cursor,
    limit: filters.limit,
    sort: filters.sort ?? 'date:desc',
  });

  const total = await prisma.transaction.count({ where });
  const items = await prisma.transaction.findMany({
    where,
    ...paginationArgs,
    include: TRANSACTION_INCLUDE,
  });

  const limit = paginationArgs.take - 1;
  const result = processPaginationResult(items, limit, total);
  return { ...result, items: await attachTransferMetadata(result.items) };
}

export async function getTransactionById(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
) {
  const tx = await prisma.transaction.findUnique({
    where: { id: transactionId },
    include: TRANSACTION_INCLUDE,
  });
  if (!tx || tx.deletedAt) throw AppError.notFound('Transaction');
  if (requesterRole !== 'ADMIN' && tx.userId !== requesterId) throw AppError.forbidden();
  return tx;
}

const normalTag = (t: string) => t.trim().toLowerCase();

/** The learned tags still present in `tags` (compared case-insensitively), spelled as in `tags`. */
function keptLearnedTags(tags: string[], learned: string[] | undefined): string[] {
  if (!learned?.length) return [];
  const wanted = new Set(learned.map(normalTag));
  return tags.filter((t) => wanted.has(normalTag(t)));
}

/** Same tags, ignoring case, spacing and order. */
function sameTags(a: string[], b: string[]): boolean {
  const x = new Set(a.map(normalTag).filter(Boolean));
  const y = new Set(b.map(normalTag).filter(Boolean));
  return x.size === y.size && [...x].every((t) => y.has(t));
}

/** What a caller supplies to record one transaction (both legs, for a TRANSFER). */
export type NewTransactionInput = {
  bankAccountId?: string;
  categoryId?: string;
  amount: number;
  type: string;
  paymentMode?: string;
  upiIdUsed?: string;
  description: string;
  remark?: string | null;
  date: string;
  tags?: string[];
  /** Of `tags`, those the add dialog filled from history and the user left as they were. */
  learnedTags?: string[];
  /** The add dialog filled `categoryId` from merchant memory and the user left it. */
  categoryLearned?: boolean;
  isRecurring?: boolean;
  gstAmount?: number;
  transferToAccountId?: string; // Double-entry: destination account for TRANSFER type
  untrackedAccount?: boolean; // One-sided transfer to/from an untracked external account
  transferExternalAccount?: string | null; // Optional label for the untracked external account
  loanId?: string; // Linked loan (EXPENSE only): records the payment, never moves outstandingBalance
  insurancePolicyId?: string; // Linked policy premium payment; remains an EXPENSE
  subscriptionId?: string; // Linked subscription charge; remains an EXPENSE
  refundForTransactionId?: string; // Linked refund income for a previous EXPENSE
  assetLink?: { kind: AssetLinkKind; id: string }; // Linked holding (EXPENSE = invested, INCOME = capital returned)
};

function assertValidAssetLinkInput(data: NewTransactionInput) {
  if (!data.assetLink) return;
  if (data.type !== 'EXPENSE' && data.type !== 'INCOME') {
    throw AppError.badRequest('Only expense or income transactions can be linked to an investment');
  }
  if (data.loanId || data.insurancePolicyId || data.subscriptionId || data.refundForTransactionId) {
    throw AppError.badRequest('Transaction cannot be linked to both an investment and another link');
  }
}

/** A loan the given user holds or co-owns — loanService's visibility rule. */
function loanVisibleTo(loanId: string, userId: string): Prisma.LoanWhereInput {
  return { id: loanId, OR: [{ userId }, { owners: { some: { userId } } }] };
}

export const PREPAYMENT_PAYMENT_LOCKED =
  'This payment recorded a loan prepayment, which lowered the loan balance. It can\'t be changed, unlinked or deleted here.';

/**
 * A prepayment's own payment is the one loan-linked row whose amount DID move the loan
 * (recordLoanPrepayment lowered the balance and rewrote the EMI or tenure). Unlinking,
 * retyping, re-amounting, converting or deleting it would leave all of that behind, and
 * there is no prepayment undo yet, so the row is locked.
 */
async function assertNotPrepaymentPayment(
  ptx: Prisma.TransactionClient,
  original: { id: string; loanId: string | null },
) {
  if (!original.loanId) return;
  const prepayment = await ptx.loanPrepayment.findUnique({ where: { transactionId: original.id }, select: { id: true } });
  if (prepayment) throw AppError.badRequest(PREPAYMENT_PAYMENT_LOCKED);
}

/**
 * The checks and category resolution that run BEFORE any write, outside a database
 * transaction: regex rules can take up to SINGLE_TRANSACTION_BUDGET_MS, which must not
 * be spent holding account row locks. Returns the category to save.
 */
export async function prepareTransaction(userId: string, data: NewTransactionInput): Promise<string | undefined> {
  if (data.type === 'TRANSFER') {
    if (data.untrackedAccount) {
      const hasFrom = Boolean(data.bankAccountId);
      const hasTo = Boolean(data.transferToAccountId);
      if (hasFrom === hasTo) {
        throw AppError.badRequest('One-sided transfer requires exactly one tracked account (bankAccountId or transferToAccountId)');
      }
    } else {
      if (!data.transferToAccountId) {
        throw AppError.badRequest('transferToAccountId is required for TRANSFER transactions');
      }
      if (normalizeExternalAccount(data.transferExternalAccount)) {
        throw AppError.badRequest('transferExternalAccount requires untrackedAccount: true');
      }
    }
  } else if (data.untrackedAccount || normalizeExternalAccount(data.transferExternalAccount)) {
    throw AppError.badRequest('Untracked transfer options are only valid for TRANSFER transactions');
  }
  assertValidAssetLinkInput(data);
  if (data.assetLink) return undefined;

  // A caller-chosen category must exist and match the type — and a TRANSFER can't have
  // one (its two legs are an EXPENSE and an INCOME; no category fits both). Checked
  // before any write, so a rejected loan prepayment (loanService) leaves nothing behind.
  if (data.categoryId) await assertCategoryMatchesTransactionType(data.categoryId, data.type);

  // A category the user chose always wins; otherwise the owner's auto-categorization
  // rules may supply one (always type-matched — matchRules filters on it). Resolved
  // OUTSIDE the $transaction: regex rules can take up to SINGLE_TRANSACTION_BUDGET_MS,
  // which must not be spent holding account row locks. Not for a loan EMI or premium:
  // it is labelled by what it pays and needs no category, so a rule must not add one.
  const needsNoCategory = data.type === 'EXPENSE' && Boolean(data.loanId || data.insurancePolicyId);
  const categoryId = data.categoryId
    ?? (data.type === 'TRANSFER' || needsNoCategory ? undefined : await resolveCategoryForTransaction(userId, {
      type: data.type,
      description: data.description,
    }));
  return categoryId;
}

export async function createTransaction(userId: string, data: NewTransactionInput) {
  const categoryId = await prepareTransaction(userId, data);
  return prisma.$transaction((tx) => writeTransactionTx(tx, userId, data, categoryId));
}

/**
 * Writes the row(s), balances, loan decrement and statement re-derivation inside the
 * caller's transaction, so a larger flow (a loan rate change with its fee, a prepayment
 * with its charge) commits or rolls back as one unit. `categoryId` comes from
 * prepareTransaction.
 */
export async function writeTransactionTx(
  tx: Prisma.TransactionClient,
  userId: string,
  data: NewTransactionInput,
  categoryId: string | undefined,
) {
  assertValidAssetLinkInput(data);
  const txDate = new Date(data.date);

  // Validate source account ownership
  if (data.bankAccountId) {
    // isActive: a deleted account takes no new rows, which no list would show again.
    const account = await tx.bankAccount.findFirst({ where: { id: data.bankAccountId, userId, isActive: true } });
    if (!account) throw AppError.notFound('Bank account');
  }

  // Auto-resolve to the user's cash account for a cash-paid EXPENSE/INCOME with no
  // explicit account chosen. Without this, a CASH-paymentMode transaction had
  // bankAccountId: null and zero balance effect anywhere. TRANSFER is excluded — its
  // source/destination accounts are always explicit (bankAccountId + transferToAccountId).
  // Self-healing rather than a hard failure: every user-creation path provisions a cash
  // account, but ensureCashAccount is idempotent, so falling back to it here also covers
  // any account created before this feature shipped and never backfilled.
  let cashResolvedBankAccountId = data.bankAccountId;
  if (!cashResolvedBankAccountId && data.paymentMode === PaymentMode.CASH && data.type !== 'TRANSFER') {
    const cashAccount = await ensureCashAccount(tx, userId);
    cashResolvedBankAccountId = cashAccount.id;
  }

  // One-sided TRANSFER to/from an untracked external account: single leg with transferPairId
  if (data.type === 'TRANSFER' && data.untrackedAccount) {
    const isOutgoing = Boolean(data.bankAccountId);
    const trackedAccountId = (isOutgoing ? data.bankAccountId : data.transferToAccountId)!;
    if (!isOutgoing) {
      const destAccount = await tx.bankAccount.findFirst({ where: { id: trackedAccountId, userId, isActive: true } });
      if (!destAccount) throw AppError.notFound('Destination bank account');
    }
    await lockAccountsForBalanceWrite(tx, [trackedAccountId]);
    await assertNotBeforeAnchor(tx, trackedAccountId, txDate);

    const pairId = crypto.randomUUID();
    const externalAccount = normalizeExternalAccount(data.transferExternalAccount);
    const legTx = await tx.transaction.create({
      data: {
        userId,
        bankAccountId: trackedAccountId,
        amount: data.amount,
        type: isOutgoing ? 'EXPENSE' : 'INCOME',
        paymentMode: data.paymentMode as PaymentMode | undefined,
        upiIdUsed: data.upiIdUsed,
        description: data.description,
        remark: data.remark,
        date: txDate,
        tags: data.tags ?? [],
        isRecurring: data.isRecurring ?? false,
        gstAmount: data.gstAmount,
        balanceImpactApplied: true,
        transferPairId: pairId,
        transferExternalAccount: externalAccount,
      },
    });

    const delta = isOutgoing ? -data.amount : data.amount;
    await tx.bankAccount.update({
      where: { id: trackedAccountId },
      data: { currentBalance: { increment: delta } },
    });

    const statementBalancesKept = await reapplyStatementBalances(tx, [
      { accountId: trackedAccountId, date: txDate },
    ]);
    return { ...legTx, statementBalancesKept };
  }

  // TRANSFER double-entry: create debit on source + credit on destination
  if (data.type === 'TRANSFER' && data.transferToAccountId) {
    // isActive: no new transfer into a deleted account, which no list would show again.
    const destAccount = await tx.bankAccount.findFirst({ where: { id: data.transferToAccountId, userId, isActive: true } });
    if (!destAccount) throw AppError.notFound('Destination bank account');
    // Lock before the anchor check — otherwise a concurrent applyAnchor could commit
    // a new anchor between this read and the increments below, letting a now-invalid
    // transaction through.
    await lockAccountsForBalanceWrite(tx, [data.bankAccountId, data.transferToAccountId]);
    await assertNotBeforeAnchor(tx, data.bankAccountId, txDate);
    await assertNotBeforeAnchor(tx, data.transferToAccountId, txDate);

    const pairId = crypto.randomUUID();

    // Debit leg (source account)
    const debitTx = await tx.transaction.create({
      data: {
        userId,
        bankAccountId: data.bankAccountId,
        amount: data.amount,
        type: 'EXPENSE',
        paymentMode: data.paymentMode as PaymentMode | undefined,
        description: data.description,
        remark: data.remark,
        date: new Date(data.date),
        tags: data.tags ?? [],
        isRecurring: data.isRecurring ?? false,
        gstAmount: data.gstAmount,
        balanceImpactApplied: true,
        transferPairId: pairId,
      },
    });

    // Credit leg (destination account)
    await tx.transaction.create({
      data: {
        userId,
        bankAccountId: data.transferToAccountId,
        amount: data.amount,
        type: 'INCOME',
        description: data.description,
        remark: data.remark,
        date: new Date(data.date),
        tags: data.tags ?? [],
        isRecurring: false,
        balanceImpactApplied: true,
        transferPairId: pairId,
      },
    });

    // Update balances atomically
    if (data.bankAccountId) {
      await tx.bankAccount.update({
        where: { id: data.bankAccountId },
        data: { currentBalance: { decrement: data.amount } },
      });
    }
    await tx.bankAccount.update({
      where: { id: data.transferToAccountId },
      data: { currentBalance: { increment: data.amount } },
    });

    const statementBalancesKept = await reapplyStatementBalances(tx, [
      { accountId: data.bankAccountId, date: txDate },
      { accountId: data.transferToAccountId, date: txDate },
    ]);
    return { ...debitTx, statementBalancesKept };
  }

  // Special linkages are only valid for EXPENSE transactions.
  const effectiveLoanId = data.loanId && data.type === 'EXPENSE' ? data.loanId : undefined;
  const effectiveInsurancePolicyId = data.insurancePolicyId && data.type === 'EXPENSE' ? data.insurancePolicyId : undefined;
  // Attributing a real charge to a subscription is what makes the "charged more than
  // expected" check meaningful: without it, the only rows carrying a subscriptionId are
  // ones generation created at exactly the recorded price, so the check could never
  // fire on the vendor reality it claims to detect.
  const effectiveSubscriptionId = data.subscriptionId && data.type === 'EXPENSE' ? data.subscriptionId : undefined;
  const effectiveRefundForTransactionId = data.refundForTransactionId && data.type === 'INCOME'
    ? data.refundForTransactionId
    : undefined;
  if (effectiveLoanId && effectiveInsurancePolicyId) {
    throw AppError.badRequest('Transaction can be linked to either a loan or an insurance policy, not both');
  }
  if (effectiveSubscriptionId && (effectiveLoanId || effectiveInsurancePolicyId)) {
    throw AppError.badRequest('Subscription-linked transactions cannot also be linked to a loan or an insurance policy');
  }
  if (data.refundForTransactionId && data.type !== 'INCOME') {
    throw AppError.badRequest('Only incoming transactions can be linked as refunds');
  }

  // Validate loan ownership if loanId provided. A link only records the payment: the
  // balance is the one the user entered from the bank, so no amount check (a closed loan
  // can take a late-posted EMI too). Only recordLoanPrepayment moves outstandingBalance.
  if (effectiveLoanId) {
    // Owner-inclusive, matching loanService's visibility rule. Scoping this to
    // `userId` alone would let a co-owner view and edit a loan but not record an EMI
    // payment against it — requirement 4 half-landing as a confusing "Loan not found".
    // Shared lock: an owners rewrite in flight finishes first (lockSharedHolding).
    await lockSharedHolding(tx, 'Loan', effectiveLoanId, 'KEY SHARE');
    const loan = await tx.loan.findFirst({
      where: loanVisibleTo(effectiveLoanId, userId),
      select: { id: true },
    });
    if (!loan) throw AppError.notFound('Loan');
  }
  if (effectiveInsurancePolicyId) {
    const policy = await tx.insurancePolicy.findFirst({ where: { id: effectiveInsurancePolicyId, userId } });
    if (!policy) throw AppError.notFound('Insurance policy');
  }
  if (effectiveSubscriptionId) {
    // Same ownership rule as the loan and policy links above: attaching another
    // member's subscription would leak its name and price back through any read that
    // includes it.
    const subscription = await tx.subscription.findFirst({
      where: { id: effectiveSubscriptionId, userId, deletedAt: null },
      select: { id: true },
    });
    if (!subscription) throw AppError.notFound('Subscription');
  }
  if (effectiveRefundForTransactionId) {
    // Locked like every link path locks its row, so the original can't be linked to a
    // holding (or turned into a transfer) between this check and the insert.
    await tx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${effectiveRefundForTransactionId} FOR UPDATE`;
    const originalExpense = await tx.transaction.findFirst({
      where: { id: effectiveRefundForTransactionId, userId, deletedAt: null, type: 'EXPENSE' },
      select: { id: true, transferPairId: true, sipId: true, sipTransactionId: true, advanceTaxFy: true, ...ASSET_LINK_SELECT },
    });
    if (!originalExpense) throw AppError.notFound('Original expense transaction');
    if (originalExpense.transferPairId) throw AppError.badRequest('Transfer transactions cannot be refunded');
    assertNotInvestedOriginal(originalExpense);
  }
  let assetLinkData: AssetLinkFields = {};
  if (data.assetLink) {
    await lockHoldingKeyShare(tx, data.assetLink.kind, data.assetLink.id);
    const holding = await findOwnedHolding(tx, data.assetLink.kind, data.assetLink.id, userId);
    if (!holding) throw AppError.notFound(ASSET_LINKS[data.assetLink.kind].label);
    assetLinkData = { [ASSET_LINKS[data.assetLink.kind].column]: holding.id };
  }

  await lockAccountsForBalanceWrite(tx, [cashResolvedBankAccountId]);
  await assertNotBeforeAnchor(tx, cashResolvedBankAccountId, txDate);

  const effectiveCategoryId = data.assetLink ? undefined : categoryId;
  // Single-leg transaction (INCOME or EXPENSE)
  const created = await tx.transaction.create({
    data: {
      userId,
      bankAccountId: cashResolvedBankAccountId,
      categoryId: effectiveCategoryId,
      amount: data.amount,
      type: data.type as TransactionType,
      paymentMode: data.paymentMode as PaymentMode | undefined,
      upiIdUsed: data.upiIdUsed,
      description: data.description,
      remark: data.remark,
      date: new Date(data.date),
      tags: data.tags ?? [],
      // What the app filled in and the user accepted untouched: kept out of learning so
      // it cannot reinforce itself. Only what is actually being saved counts.
      learnedTags: keptLearnedTags(data.tags ?? [], data.learnedTags),
      categoryLearned: !!data.categoryLearned && !!effectiveCategoryId,
      isRecurring: data.isRecurring ?? false,
      gstAmount: data.gstAmount,
      loanId: effectiveLoanId,
      insurancePolicyId: effectiveInsurancePolicyId,
      subscriptionId: effectiveSubscriptionId,
      refundForTransactionId: effectiveRefundForTransactionId,
      ...assetLinkData,
      balanceImpactApplied: true,
      // importHash is null for manual transactions
    },
    include: {
      category: { select: { name: true, color: true } },
      bankAccount: { select: { bankName: true } },
    },
  });

  // Update source account balance (INCOME → +, EXPENSE/TRANSFER → -)
  if (cashResolvedBankAccountId) {
    const delta = data.type === 'INCOME' ? data.amount : -data.amount;
    await tx.bankAccount.update({
      where: { id: cashResolvedBankAccountId },
      data: { currentBalance: { increment: delta } },
    });
  }

  const statementBalancesKept = await reapplyStatementBalances(tx, [
    { accountId: cashResolvedBankAccountId, date: txDate },
  ]);
  return { ...created, statementBalancesKept };
}

/** Returns the balance delta for a transaction type. INCOME → positive, EXPENSE/TRANSFER → negative. */
function balanceDelta(type: string, amount: number): number {
  return type === 'INCOME' ? amount : -amount;
}

// Whether a row's delta is actually reflected in its bankAccount.currentBalance right
// now. False for an unconfirmed transfer counterpart (balanceImpactApplied: false) AND
// for a row dated on/before its account's opening-balance anchor (balanceSupersededByAnchor:
// true) — reversing either on delete/edit would apply a delta that was never counted.
// The single sanctioned check at every balance-reversal site; never inline the two
// conditions separately.
function contributesToBalance(row: { balanceImpactApplied: boolean | null; balanceSupersededByAnchor: boolean }): boolean {
  return row.balanceImpactApplied !== false && !row.balanceSupersededByAnchor;
}

// Throws if `date` falls on/before bankAccountId's opening-balance anchor date. No-op if
// the account has no anchor or bankAccountId is not set, and for an account whose
// opening balance follows a statement figure: there the write re-derives it afterwards
// (reapplyStatementBalances), so an earlier row is folded in rather than refused. Must be called with the same
// transactional client (tx) the mutation runs in, so the anchor check sees a consistent
// snapshot alongside the write it's guarding.
async function assertNotBeforeAnchor(
  tx: Prisma.TransactionClient,
  bankAccountId: string | null | undefined,
  date: Date,
): Promise<void> {
  if (!bankAccountId) return;
  const account = await tx.bankAccount.findUnique({
    where: { id: bankAccountId },
    select: { openingBalanceDate: true, statementBalanceDate: true },
  });
  if (account?.statementBalanceDate) return;
  const cutoff = anchorCutoff(account?.openingBalanceDate ?? null);
  if (cutoff && date <= cutoff) {
    throw AppError.badRequest(
      `Transaction is dated on or before this account's opening-balance date (${formatISTDate(account!.openingBalanceDate!)})`,
    );
  }
}

export async function updateTransaction(
  transactionId: string,
  userId: string,
  requesterRole: string,
  data: Partial<{
    categoryId: string | null;
    amount: number;
    type: string;
    paymentMode: string;
    description: string;
    remark: string | null;
    date: string;
    tags: string[];
    gstAmount: number;
    /**
     * The user saved the row in the Edit dialog, having seen its category and tags:
     * what the app had filled in is now theirs, changed or not. Other callers (bulk
     * re-categorize, API clients) leave it out and confirm only what they change.
     */
    confirmLearned: boolean;
  }>,
) {
  return prisma.$transaction(async (ptx) => {
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== userId) throw AppError.forbidden();
    // Whether amount/type are actually CHANGING — not merely present in the request.
    // editTxSchema (Transactions.tsx) always sends both on every edit (they're required
    // fields on that form, unchanged or not), so a presence check here would reject
    // every edit of a transfer leg, including the description-only edits this guard is
    // explicitly meant to keep allowed.
    const amountChanged = data.amount !== undefined && data.amount !== Number(original.amount);
    const typeChanged = data.type !== undefined && data.type !== original.type;

    // TRANSFER transactions are paired double-entry records; editing a paired leg's
    // amount or type would desync the pair's balance impact. Delete and re-create the
    // transfer instead. Other fields (description/date/tags/etc.) are safe to edit on a
    // leg and stay allowed — only an actual amount/type CHANGE is blocked. (A category
    // can't be set on a leg at all — see the category check below.)
    // NOTE: `original.type === 'TRANSFER'` was the previous guard here and never fired
    // for a PAIRED leg — createTransaction/convertTransactionToTransfer always persist
    // paired legs as EXPENSE/INCOME, never type:'TRANSFER'; `transferPairId` is the
    // actual signal. A single-leg type:'TRANSFER' row CAN exist (recurringService.ts,
    // generated from a rule with type 'TRANSFER', no transferPairId) — that shape is not
    // a paired double-entry record, so it's intentionally NOT covered by this guard.
    if (original.transferPairId && (amountChanged || typeChanged)) {
      throw AppError.badRequest('Transfer-paired transactions cannot have amount or type changed. Delete and re-create the transfer instead.');
    }
    if (amountChanged || typeChanged) await assertNotPrepaymentPayment(ptx, original);
    // A SIP instalment bought units: as income it would keep its SIP and units while
    // counting as money in. Unlink it from the SIP first.
    if (typeChanged && (original.sipId || original.sipTransactionId)) {
      throw AppError.badRequest('A SIP instalment cannot change type. Remove its SIP link first.');
    }

    // Auto-resolve to the user's cash account when a paymentMode edit turns an unlinked
    // transaction into a CASH one — mirrors createTransaction's create-time behavior.
    // Symmetrically, unlink when a paymentMode edit turns an already-cash-linked
    // transaction into a non-CASH one — otherwise the row is left permanently pointing
    // at the cash account under a paymentMode that no longer says so. This applies
    // whether the link was auto-resolved or the user explicitly chose the cash account
    // at create time (the account picker allows it regardless of paymentMode) — a
    // deliberate product decision: "linked to cash account" + "paymentMode says
    // otherwise" is a contradictory state that should self-correct on a paymentMode
    // edit specifically — not on any edit, and not proactively for a row that already
    // sits in that state untouched (no PUT-time trigger exists to detect that case).
    // Gated on paymentModeChanged (a real value change) — this must fire only when
    // paymentMode is ACTUALLY being edited to something different in this request, not
    // whenever the request merely happens to carry the row's already-stored paymentMode
    // (editTxSchema/EditTransactionModal always resend it, so a bare `!== undefined`
    // presence check — the exact class of bug the item-2 guard above was just fixed for
    // — would fire on every edit of an already-cash-linked row, not just a real change).
    // Excludes transfer-paired legs entirely: unlinking one leg of a double-entry pair
    // (and reversing only its own balance impact) would silently corrupt the pair — a
    // transfer leg's account linkage is only ever changed by deleting/re-creating the
    // transfer, same as amount/type above.
    // Any other already-linked transaction (a real, non-cash account) stays untouched —
    // that case remains the existing cosmetic no-op.
    const paymentModeChanged = data.paymentMode !== undefined && data.paymentMode !== original.paymentMode;
    const effectivePaymentMode = data.paymentMode ?? original.paymentMode;
    const effectiveType = data.type ?? original.type;

    // Category ↔ type. Same "changed, not merely present" rule as amount/type above: the
    // edit form resends the stored categoryId on every save, so a presence check would
    // reject description-only edits of any row whose category was since retyped.
    const categoryChanged = data.categoryId !== undefined && data.categoryId !== original.categoryId;
    // A type change that doesn't pick a new category (omitted, or the stored one resent)
    // makes the old one stale only if its type no longer fits — then clear it rather than
    // reject a request the client got right. If it still fits, it's already verified.
    let categoryPatch = data.categoryId;
    let categoryVerified = false;
    if (typeChanged && !categoryChanged && original.categoryId) {
      const current = await ptx.category.findUnique({
        where: { id: original.categoryId },
        select: { type: true },
      });
      if (current?.type === effectiveType) categoryVerified = true;
      else categoryPatch = null;
    }
    const effectiveCategoryId = categoryPatch === undefined ? original.categoryId : categoryPatch;
    if (effectiveCategoryId && (categoryChanged || typeChanged) && !categoryVerified) {
      // A paired leg is stored as EXPENSE/INCOME but is half of a transfer, which is
      // never categorized (createTransaction and convertTransactionToTransfer agree).
      if (original.transferPairId) throw AppError.badRequest('Transfers cannot be categorized');
      // Invested or capital back: never reaches a budget, and the link cleared its category.
      // (Only changing to TRANSFER drops the link, below; EXPENSE <-> INCOME preserves it.)
      if (!(typeChanged && data.type === 'TRANSFER') && assetLinkOf(original)) {
        throw AppError.badRequest('An investment-linked transaction takes no category. Remove the link first.');
      }
      await assertCategoryMatchesTransactionType(effectiveCategoryId, effectiveType, ptx);
    }
    let cashResolvedBankAccountId: string | null = original.bankAccountId;
    let cashAccountNewlyLinked = false;
    let cashAccountUnlinking = false;
    if (!original.bankAccountId && !original.transferPairId && effectivePaymentMode === PaymentMode.CASH && effectiveType !== 'TRANSFER') {
      // original.userId, not the requester's userId — an ADMIN editing a member's
      // transaction must resolve to the MEMBER's cash account, not their own.
      const cashAccount = await ensureCashAccount(ptx, original.userId);
      cashResolvedBankAccountId = cashAccount.id;
      cashAccountNewlyLinked = true;
    } else if (
      original.bankAccountId
      && !original.transferPairId
      && paymentModeChanged
      && effectivePaymentMode !== PaymentMode.CASH
    ) {
      const linkedAccount = await ptx.bankAccount.findUnique({ where: { id: original.bankAccountId } });
      if (linkedAccount?.isCashAccount) {
        cashResolvedBankAccountId = null;
        cashAccountUnlinking = true;
      }
    }

    // Lock before trusting `original`'s balanceSupersededByAnchor/balanceImpactApplied —
    // those were read before this point, and a concurrent applyAnchor could have
    // committed a new anchor state in between. Re-read fresh once the lock is held, so
    // every balance decision below (the date-cross guard and the reversal/net-change
    // block) sees state that can't change out from under it.
    await lockAccountsForBalanceWrite(ptx, [original.bankAccountId, cashResolvedBankAccountId]);
    const freshFlags = await ptx.transaction.findUniqueOrThrow({
      where: { id: transactionId },
      select: { balanceSupersededByAnchor: true, balanceImpactApplied: true },
    });
    original.balanceSupersededByAnchor = freshFlags.balanceSupersededByAnchor;
    original.balanceImpactApplied = freshFlags.balanceImpactApplied;

    // Guard the two ways this edit could cross an opening-balance anchor boundary: (a) a
    // date-only (or date+other) edit moving an already-linked transaction across its
    // account's cutoff in either direction, or (b) a paymentMode edit newly linking this
    // transaction to a cash account whose anchor the transaction's (unchanged) date
    // already falls on/before. Both are rejected — supersession state must never change
    // as a side effect of an edit; delete and re-create instead.
    if (!cashAccountUnlinking && cashResolvedBankAccountId && (data.date !== undefined || cashAccountNewlyLinked)) {
      const targetAccount = await ptx.bankAccount.findUnique({
        where: { id: cashResolvedBankAccountId },
        select: { openingBalanceDate: true, statementBalanceDate: true },
      });
      // A statement-figure account re-derives its opening balance after the edit
      // (reapplyStatementBalances below), so no date can leave it inconsistent.
      const cutoff = targetAccount?.statementBalanceDate ? null : anchorCutoff(targetAccount?.openingBalanceDate ?? null);
      if (cutoff) {
        const effectiveDate = data.date !== undefined ? new Date(data.date) : original.date;
        const willBeSuperseded = effectiveDate <= cutoff;
        const violatesNewLink = cashAccountNewlyLinked && willBeSuperseded;
        const violatesDateCross =
          !cashAccountNewlyLinked && data.date !== undefined && willBeSuperseded !== original.balanceSupersededByAnchor;
        if (violatesNewLink || violatesDateCross) {
          throw AppError.badRequest(
            `Transaction date crosses this account's opening-balance date (${formatISTDate(targetAccount!.openingBalanceDate!)}) — delete and re-create it instead.`,
          );
        }
      }
    }

    // confirmLearned is an instruction, not a column: kept out of the row data.
    const { confirmLearned, ...fields } = data;
    const updated = await ptx.transaction.update({
      where: { id: transactionId },
      data: {
        ...fields,
        categoryId: categoryPatch,
        // The user changing a field makes its value theirs: it now votes when learning.
        // A real change only, as above (callers may resend unchanged values), unless the
        // save itself confirms the row (confirmLearned).
        categoryLearned: confirmLearned || categoryChanged || categoryPatch === null ? false : undefined,
        learnedTags: confirmLearned || (data.tags !== undefined && !sameTags(data.tags, original.tags)) ? [] : undefined,
        type: data.type as TransactionType | undefined,
        date: data.date ? new Date(data.date) : undefined,
        // Links that only fit one direction go when the type CHANGES away from it. Not on
        // presence: the edit form resends the unchanged type on every save.
        insurancePolicyId: typeChanged && data.type !== 'EXPENSE' ? null : undefined,
        // A loan link is for outgoing payments only, like the policy link.
        loanId: typeChanged && data.type !== 'EXPENSE' ? null : undefined,
        subscriptionId: typeChanged && data.type !== 'EXPENSE' ? null : undefined,
        advanceTaxFy: typeChanged && data.type !== 'EXPENSE' ? null : undefined,
        // Both EXPENSE (paid in) and INCOME (capital back) can stay linked to a holding;
        // only converting to TRANSFER clears the holding link.
        ...(typeChanged && data.type === 'TRANSFER' ? clearedAssetLinks() : {}),
        refundForTransactionId: typeChanged && data.type !== 'INCOME' ? null : undefined,
        bankAccountId: cashAccountNewlyLinked ? cashResolvedBankAccountId : (cashAccountUnlinking ? null : undefined),
        balanceSupersededByAnchor: cashAccountUnlinking ? false : undefined,
        updatedAt: new Date(),
      } as Prisma.TransactionUncheckedUpdateInput,
    });

    // Recalculate balance impact if account or financial fields changed
    // (amountChanged/typeChanged already computed above, ahead of the transferPairId guard)

    if (typeChanged) {
      const activeRefundCount = await ptx.transaction.count({
        where: { refundForTransactionId: original.id, deletedAt: null },
      });
      if (activeRefundCount > 0) {
        throw AppError.badRequest('Transactions with refunds cannot change type');
      }
    }

    if (cashAccountUnlinking && contributesToBalance(original)) {
      // Mutually exclusive with the block below: unlinking always fully reverses the
      // transaction's prior impact against the OLD (cash) account, regardless of
      // whether amount/type ALSO changed in this same request — after unlink, nothing
      // is linked to receive a "new" delta, so a simultaneous amount/type change has
      // zero balance effect anywhere (same as any other unlinked, non-CASH transaction).
      // Guarded via contributesToBalance (mirrors softDeleteTransaction's own reversal
      // guard) — an unapplied-impact leg (e.g. an unconfirmed transfer counterpart) or a
      // pre-anchor-superseded leg never affected the account balance, so there's nothing
      // to reverse.
      const reversal = -balanceDelta(original.type, Number(original.amount));
      if (reversal !== 0) {
        await ptx.bankAccount.update({
          where: { id: original.bankAccountId! },
          data: { currentBalance: { increment: reversal } },
        });
      }
    } else if (!cashAccountUnlinking && (amountChanged || typeChanged || cashAccountNewlyLinked) && (original.bankAccountId || cashAccountNewlyLinked)) {
      // Reverse the original delta, apply the new delta. A newly-linked cash account had
      // zero prior balance impact (it was unlinked), regardless of whether amount/type
      // also changed in the same edit — so the "old" delta is 0, not a real reversal. A
      // pre-anchor-superseded original also contributed 0, same reasoning. The guard
      // above (violatesDateCross/violatesNewLink) already forbids this edit from
      // changing supersession state, so the row's post-edit supersede state always
      // equals its pre-edit state (false when newly linked, since that would have
      // thrown) — newDelta is zeroed on that same basis, not recomputed.
      const oldDelta = cashAccountNewlyLinked || !contributesToBalance(original)
        ? 0
        : balanceDelta(original.type, Number(original.amount));
      const newType = data.type ?? original.type;
      const newAmount = data.amount ?? Number(original.amount);
      const postEditSuperseded = cashAccountNewlyLinked ? false : original.balanceSupersededByAnchor;
      const newDelta = postEditSuperseded ? 0 : balanceDelta(newType, newAmount);
      const netChange = newDelta - oldDelta;

      if (netChange !== 0) {
        await ptx.bankAccount.update({
          // Guard above guarantees this is non-null: either original.bankAccountId was
          // already set, or cashAccountNewlyLinked resolved cashResolvedBankAccountId.
          where: { id: cashResolvedBankAccountId! },
          data: { currentBalance: { increment: netChange } },
        });
      }
    }

    // Only an edit that can move a balance: a description or category change leaves
    // every account's rows adding up as before.
    const dateChanged = data.date !== undefined && new Date(data.date).getTime() !== original.date.getTime();
    const statementBalancesKept = amountChanged || typeChanged || dateChanged || cashAccountNewlyLinked || cashAccountUnlinking
      ? await reapplyStatementBalances(ptx, [
          { accountId: original.bankAccountId, date: original.date },
          { accountId: updated.bankAccountId, date: updated.date },
        ])
      : [];
    return { ...updated, statementBalancesKept };
  });
}

export interface AssignAccountResult {
  assigned: number;
  /** Of `assigned`: dated on/before the account's opening balance, so no balance effect. */
  supersededByAnchor: number;
  skipped: {
    /** Already on an account. Moving between accounts is not this operation. */
    alreadyLinked: number;
    /** A transfer leg or a SIP row: their account follows the transfer or the SIP. */
    linked: number;
    /** An admin picked an account that is not the row owner's. */
    otherOwner: number;
    /** Unknown, deleted, or not the requester's to change. */
    notFound: number;
    /** The same statement row is already in that account (imported into it as well). */
    duplicate: number;
  };
  /** The account's balance follows a statement figure that already includes some of these rows. */
  statementBalancesKept: StatementBalanceKept[];
}

/**
 * Bulk "Set account": puts rows that have no account (a statement imported without
 * linking one) into `bankAccountId`, with the balance effect each row would have had if
 * it had been imported into that account. Only unlinked rows: moving a row between
 * accounts would have to reverse its effect elsewhere and is not offered.
 *
 * All or nothing: a row that gains an account or is deleted between the read and the
 * write aborts the batch (409) rather than leave the balance out of step with the rows.
 */
export async function assignAccountToTransactions(
  transactionIds: string[],
  bankAccountId: string,
  requesterId: string,
  requesterRole: string,
): Promise<AssignAccountResult> {
  const ids = Array.from(new Set(transactionIds));
  return prisma.$transaction(async (ptx) => {
    // Lock before reading the opening-balance date that decides the balance write (see
    // lockAccountsForBalanceWrite): a concurrent anchor change must wait for this batch.
    await lockAccountsForBalanceWrite(ptx, [bankAccountId]);
    const account = await ptx.bankAccount.findFirst({
      // isActive: a deleted account takes no new rows, as on every other write path.
      where: { id: bankAccountId, isActive: true },
      select: { id: true, userId: true, isCashAccount: true, openingBalanceDate: true },
    });
    // Another member's account reads as missing to a member, like any other lookup.
    if (!account || (requesterRole !== 'ADMIN' && account.userId !== requesterId)) {
      throw AppError.notFound('Bank account');
    }
    if (account.isCashAccount) {
      // A cash-account row with a non-cash payment mode is a contradiction updateTransaction
      // corrects; the way into the cash account is the payment mode.
      throw AppError.badRequest('To put rows in the cash account, set their payment mode to Cash');
    }

    // And the rows: an amount, type or date edit committed by now is what gets read below,
    // and one arriving later waits for this batch.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
    const rows = await ptx.transaction.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: {
        id: true, userId: true, bankAccountId: true, transferPairId: true, sipId: true, sipTransactionId: true,
        type: true, amount: true, date: true, description: true, importHash: true, balanceImpactApplied: true,
      },
    });

    const skipped = { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: ids.length - rows.length, duplicate: 0 };
    const eligible = rows.filter((row) => {
      if (requesterRole !== 'ADMIN' && row.userId !== requesterId) { skipped.notFound += 1; return false; }
      if (row.bankAccountId) { skipped.alreadyLinked += 1; return false; }
      if (row.transferPairId || row.sipId || row.sipTransactionId) { skipped.linked += 1; return false; }
      if (row.userId !== account.userId) { skipped.otherOwner += 1; return false; }
      return true;
    });

    // An imported row's duplicate check is keyed to where it was imported: the owner, for
    // a statement imported without an account. Re-key it to the account, as if imported
    // there, so importing that statement into the account later recognises the row (the
    // fuzzy check alone misses short narrations). A clash means the account already holds
    // the same statement row: this one is a duplicate and stays where it is.
    const rehash = new Map(eligible.filter((row) => row.importHash).map((row) => [
      row.id,
      makeImportHash(row.date, Number(row.amount), row.type, row.description, account.id),
    ]));
    const taken = rehash.size === 0 ? new Set<string>() : new Set((await ptx.transaction.findMany({
      where: { importHash: { in: [...rehash.values()] } },
      select: { importHash: true },
    })).map((r) => r.importHash));

    const cutoff = anchorCutoff(account.openingBalanceDate);
    let assigned = 0;
    let supersededByAnchor = 0;
    const assignedDates: Date[] = [];
    let delta = new Prisma.Decimal(0);
    for (const row of eligible) {
      const importHash = rehash.get(row.id);
      if (importHash && taken.has(importHash)) { skipped.duplicate += 1; continue; }
      // Same boundary applyAnchor and import use: on/before the cutoff, the opening
      // balance already includes the row. Set here as import sets it for a new row;
      // applyAnchor recomputes it the same way whenever the opening balance changes.
      const isSuperseded = !!cutoff && row.date <= cutoff;
      const { count } = await ptx.transaction.updateMany({
        // bankAccountId: null again — the guard against a row linked since the read.
        where: { id: row.id, bankAccountId: null, deletedAt: null },
        data: { bankAccountId: account.id, balanceSupersededByAnchor: isSuperseded, ...(importHash && { importHash }) },
      });
      if (count !== 1) {
        throw AppError.conflict('Some of these transactions changed while saving. Refresh and try again.');
      }
      assigned += 1;
      assignedDates.push(row.date);
      if (isSuperseded) { supersededByAnchor += 1; continue; }
      // Same sign rule as balanceDelta (INCOME in, everything else out), in Decimal; and
      // the same contributesToBalance rule: a row whose impact is pending adds nothing.
      if (row.balanceImpactApplied !== false) {
        delta = row.type === 'INCOME' ? delta.plus(row.amount) : delta.minus(row.amount);
      }
    }
    if (!delta.isZero()) {
      await ptx.bankAccount.update({
        where: { id: account.id },
        data: { currentBalance: { increment: delta } },
      });
    }

    const statementBalancesKept = await reapplyStatementBalances(
      ptx,
      assignedDates.map((date) => ({ accountId: account.id, date })),
    );
    // A statement-figure account supersedes nothing once re-derived: rows flagged above
    // are on or before the statement day, so the account is in the list, and they count.
    if (statementBalancesKept.length > 0) supersededByAnchor = 0;
    return { assigned, supersededByAnchor, skipped, statementBalancesKept };
  // One update per row (each may carry its own re-keyed hash): a 500-row batch needs more
  // than the 5s default, as the statement import does.
  }, { timeout: 30_000 });
}

export async function convertTransactionToTransfer(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  data: {
    transferToAccountId?: string;
    transferFromAccountId?: string;
    counterpartTransactionId?: string;
    adjustDestinationBalance?: boolean;
    adjustSourceBalance?: boolean;
    untrackedAccount?: boolean;
    transferExternalAccount?: string | null;
  },
) {
  return prisma.$transaction(async (ptx) => {
    // Locked before the link checks, like the SIP, policy, loan and holding links.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (original.transferPairId) throw AppError.badRequest('Transaction is already marked as a transfer');
    await assertNotPrepaymentPayment(ptx, original);
    if (original.sipId || original.sipTransactionId) throw AppError.badRequest('SIP transactions cannot be converted to transfers');
    if (assetLinkOf(original)) throw AppError.badRequest('Investment-linked transactions cannot be converted to transfers');
    if (original.insurancePolicyId) throw AppError.badRequest('Policy-linked transactions cannot be converted to transfers');
    if (original.subscriptionId) throw AppError.badRequest('Subscription-linked transactions cannot be converted to transfers');
    if (original.advanceTaxFy) throw AppError.badRequest('Advance tax transactions cannot be converted to transfers');
    if (original.refundForTransactionId) throw AppError.badRequest('Refund transactions cannot be converted to transfers');
    if (original.type !== 'EXPENSE' && original.type !== 'INCOME') {
      throw AppError.badRequest('Only income or expense transactions can be converted to transfers');
    }
    const refundCount = await ptx.transaction.count({ where: { refundForTransactionId: original.id, deletedAt: null } });
    if (refundCount > 0) throw AppError.badRequest('Transactions with refunds cannot be converted to transfers');

    const externalAccount = normalizeExternalAccount(data.transferExternalAccount);
    if (data.untrackedAccount) {
      if (
        data.transferToAccountId
        || data.transferFromAccountId
        || data.counterpartTransactionId
        || data.adjustDestinationBalance
        || data.adjustSourceBalance
      ) {
        throw AppError.badRequest('Untracked transfers cannot specify a tracked counterparty account or balance adjustment');
      }
      const pairId = crypto.randomUUID();
      const updated = await ptx.transaction.update({
        where: { id: original.id },
        data: {
          transferPairId: pairId,
          transferExternalAccount: externalAccount,
          categoryId: null,
          categoryLearned: false,
          loanId: null,
          insurancePolicyId: null,
          refundForTransactionId: null,
          updatedAt: new Date(),
        },
      });
      return { ...updated, statementBalancesKept: [] as StatementBalanceKept[] };
    }
    if (externalAccount) {
      throw AppError.badRequest('transferExternalAccount requires untrackedAccount: true');
    }

    if (original.type === 'EXPENSE') {
      if (!data.transferToAccountId) throw AppError.badRequest('Destination account is required');
      if (!original.bankAccountId) throw AppError.badRequest('Source bank account is required to convert a transaction to transfer');
      if (original.bankAccountId === data.transferToAccountId) {
        throw AppError.badRequest('Destination account must be different from source account');
      }

      // isActive: a deleted account is refused, as a missing one (it would vanish from view).
      const destination = await ptx.bankAccount.findFirst({
        where: { id: data.transferToAccountId, userId: original.userId, isActive: true },
      });
      if (!destination) throw AppError.notFound('Destination bank account');
      await lockAccountsForBalanceWrite(ptx, [original.bankAccountId, data.transferToAccountId]);
      await assertNotBeforeAnchor(ptx, data.transferToAccountId, original.date);

      const pairId = crypto.randomUUID();
      const existingDestinationLeg = await resolveTransferCounterpart(ptx, original, {
        bankAccountId: data.transferToAccountId,
        type: 'INCOME',
        counterpartTransactionId: data.counterpartTransactionId,
      });
      const updatedSource = await ptx.transaction.update({
        where: { id: original.id },
        data: {
          transferPairId: pairId,
          categoryId: null,
          categoryLearned: false,
          loanId: null,
          insurancePolicyId: null,
          balanceImpactApplied: original.balanceImpactApplied ?? true,
          updatedAt: new Date(),
        },
      });

      if (existingDestinationLeg) {
        await ptx.transaction.update({
          where: { id: existingDestinationLeg.id },
          data: {
            transferPairId: pairId,
            categoryId: null,
            categoryLearned: false,
            loanId: null,
            insurancePolicyId: null,
            refundForTransactionId: null,
            balanceImpactApplied: data.adjustDestinationBalance && !existingDestinationLeg.balanceImpactApplied ? true : undefined,
            updatedAt: new Date(),
          },
        });
      } else {
        await ptx.transaction.create({
          data: {
            userId: original.userId,
            bankAccountId: data.transferToAccountId,
            amount: original.amount,
            type: 'INCOME',
            paymentMode: original.paymentMode,
            upiIdUsed: original.upiIdUsed,
            description: original.description,
            remark: original.remark,
            date: original.date,
            tags: original.tags,
            learnedTags: original.learnedTags,
            isRecurring: false,
            gstAmount: original.gstAmount,
            transferPairId: pairId,
            balanceImpactApplied: data.adjustDestinationBalance ?? false,
          },
        });
      }

      if (
        data.adjustDestinationBalance
        && !existingDestinationLeg?.balanceImpactApplied
        && !existingDestinationLeg?.balanceSupersededByAnchor
      ) {
        await ptx.bankAccount.update({
          where: { id: data.transferToAccountId },
          data: { currentBalance: { increment: Number(original.amount) } },
        });
      }

      const statementBalancesKept = await reapplyStatementBalances(ptx, [
        { accountId: original.bankAccountId, date: original.date },
        { accountId: data.transferToAccountId, date: original.date },
      ]);
      return { ...updatedSource, statementBalancesKept };
    }

    if (!data.transferFromAccountId) throw AppError.badRequest('Source account is required');
    if (!original.bankAccountId) throw AppError.badRequest('Destination bank account is required to convert a transaction to transfer');
    if (original.bankAccountId === data.transferFromAccountId) {
      throw AppError.badRequest('Source account must be different from destination account');
    }

    const source = await ptx.bankAccount.findFirst({
      where: { id: data.transferFromAccountId, userId: original.userId, isActive: true },
    });
    if (!source) throw AppError.notFound('Source bank account');
    await lockAccountsForBalanceWrite(ptx, [original.bankAccountId, data.transferFromAccountId]);
    await assertNotBeforeAnchor(ptx, data.transferFromAccountId, original.date);

    const pairId = crypto.randomUUID();
    const existingSourceLeg = await resolveTransferCounterpart(ptx, original, {
      bankAccountId: data.transferFromAccountId,
      type: 'EXPENSE',
      counterpartTransactionId: data.counterpartTransactionId,
    });
    const updatedDestination = await ptx.transaction.update({
      where: { id: original.id },
      data: {
        transferPairId: pairId,
        categoryId: null,
        categoryLearned: false,
        loanId: null,
        insurancePolicyId: null,
        refundForTransactionId: null,
        balanceImpactApplied: original.balanceImpactApplied ?? true,
        updatedAt: new Date(),
      },
    });

    if (existingSourceLeg) {
      await ptx.transaction.update({
        where: { id: existingSourceLeg.id },
        data: {
          transferPairId: pairId,
          categoryId: null,
          categoryLearned: false,
          loanId: null,
          insurancePolicyId: null,
          refundForTransactionId: null,
          balanceImpactApplied: data.adjustSourceBalance && !existingSourceLeg.balanceImpactApplied ? true : undefined,
          updatedAt: new Date(),
        },
      });
    } else {
      await ptx.transaction.create({
        data: {
          userId: original.userId,
          bankAccountId: data.transferFromAccountId,
          amount: original.amount,
          type: 'EXPENSE',
          paymentMode: original.paymentMode,
          upiIdUsed: original.upiIdUsed,
          description: original.description,
          remark: original.remark,
          date: original.date,
          tags: original.tags,
          learnedTags: original.learnedTags,
          isRecurring: false,
          gstAmount: original.gstAmount,
          transferPairId: pairId,
          balanceImpactApplied: data.adjustSourceBalance ?? false,
        },
      });
    }

    if (
      data.adjustSourceBalance
      && !existingSourceLeg?.balanceImpactApplied
      && !existingSourceLeg?.balanceSupersededByAnchor
    ) {
      await ptx.bankAccount.update({
        where: { id: data.transferFromAccountId },
        data: { currentBalance: { decrement: Number(original.amount) } },
      });
    }

    const statementBalancesKept = await reapplyStatementBalances(ptx, [
      { accountId: original.bankAccountId, date: original.date },
      { accountId: data.transferFromAccountId, date: original.date },
    ]);
    return { ...updatedDestination, statementBalancesKept };
  });
}

/**
 * Removes the transfer mark from a one-sided (untracked) transfer without touching any
 * account balance. Paired two-leg transfers cannot be unmarked here because the two
 * legs are coupled; delete and re-create them instead.
 */
export async function unmarkOneSidedTransfer(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
) {
  return prisma.$transaction(async (ptx) => {
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (!original.transferPairId) throw AppError.badRequest('Transaction is not marked as a transfer');

    const siblingCount = await ptx.transaction.count({
      where: {
        transferPairId: original.transferPairId,
        id: { not: original.id },
        deletedAt: null,
      },
    });
    if (siblingCount > 0) {
      throw AppError.badRequest('Paired transfers cannot be unmarked; delete the transfer instead');
    }

    return ptx.transaction.update({
      where: { id: original.id },
      data: {
        transferPairId: null,
        transferExternalAccount: null,
        updatedAt: new Date(),
      },
    });
  });
}

export async function convertTransactionToSIP(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  data: {
    sipId: string;
    units?: number;
    nav?: number;
  },
) {
  return prisma.$transaction(async (ptx) => {
    // Row locked so a concurrent link of another kind can't land between check and write.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (original.transferPairId) throw AppError.badRequest('Transfer transactions cannot be marked as SIP');
    await assertNotPrepaymentPayment(ptx, original);
    if (original.sipId || original.sipTransactionId) throw AppError.badRequest('Transaction is already marked as SIP');
    if (original.insurancePolicyId) throw AppError.badRequest('Policy-linked transactions cannot be marked as SIP');
    if (original.subscriptionId) throw AppError.badRequest('Subscription-linked transactions cannot be marked as SIP');
    if (original.advanceTaxFy) throw AppError.badRequest('Advance tax transactions cannot be marked as SIP');
    if (assetLinkOf(original)) throw AppError.badRequest('Investment-linked transactions cannot be marked as SIP');
    if (original.refundForTransactionId) throw AppError.badRequest('Refund transactions cannot be marked as SIP');
    if (original.type !== 'EXPENSE') throw AppError.badRequest('Only outgoing expense transactions can be marked as SIP');
    const refundCount = await ptx.transaction.count({ where: { refundForTransactionId: original.id, deletedAt: null } });
    if (refundCount > 0) throw AppError.badRequest('Transactions with refunds cannot be marked as SIP');

    const sip = await ptx.sIP.findFirst({
      where: { id: data.sipId, userId: original.userId },
      select: { id: true, investmentId: true, bankAccountId: true },
    });
    if (!sip) throw AppError.notFound('SIP');
    if (sip.bankAccountId && sip.bankAccountId !== original.bankAccountId) {
      throw AppError.badRequest('Selected SIP is linked to a different bank account');
    }

    let sipTransactionId: string | null = null;
    if (data.units !== undefined && data.nav !== undefined) {
      const sipTransaction = await ptx.sIPTransaction.create({
        data: {
          investmentId: sip.investmentId,
          date: original.date,
          units: data.units,
          nav: data.nav,
          amount: original.amount,
          type: 'BUY',
        },
      });
      sipTransactionId = sipTransaction.id;
    }

    return ptx.transaction.update({
      where: { id: original.id },
      data: {
        sipId: sip.id,
        sipTransactionId,
        categoryId: null,
        categoryLearned: false,
        loanId: null,
        insurancePolicyId: null,
        updatedAt: new Date(),
      },
    });
  });
}

export async function updateTransactionSIPLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  data: {
    sipId: string;
    units?: number;
    nav?: number;
  },
) {
  return prisma.$transaction(async (ptx) => {
    // Row locked so a concurrent link/delete can't race on sipTransactionId.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (original.transferPairId) throw AppError.badRequest('Transfer transactions cannot be linked to SIP');
    if (original.subscriptionId) throw AppError.badRequest('Subscription-linked transactions cannot be linked to SIP');
    if (!original.sipId && !original.sipTransactionId) throw AppError.badRequest('Transaction is not marked as SIP');
    if (original.refundForTransactionId) throw AppError.badRequest('Refund transactions cannot be linked to SIP');
    if (original.type !== 'EXPENSE') throw AppError.badRequest('Only outgoing expense transactions can be linked to SIP');

    const sip = await ptx.sIP.findFirst({
      where: { id: data.sipId, userId: original.userId },
      select: { id: true, investmentId: true, bankAccountId: true },
    });
    if (!sip) throw AppError.notFound('SIP');
    if (sip.bankAccountId && sip.bankAccountId !== original.bankAccountId) {
      throw AppError.badRequest('Selected SIP is linked to a different bank account');
    }

    if (original.sipTransactionId) {
      await ptx.sIPTransaction.delete({ where: { id: original.sipTransactionId } });
    }

    let sipTransactionId: string | null = null;
    if (data.units !== undefined && data.nav !== undefined) {
      const sipTransaction = await ptx.sIPTransaction.create({
        data: {
          investmentId: sip.investmentId,
          date: original.date,
          units: data.units,
          nav: data.nav,
          amount: original.amount,
          type: 'BUY',
        },
      });
      sipTransactionId = sipTransaction.id;
    }

    return ptx.transaction.update({
      where: { id: original.id },
      data: {
        sipId: sip.id,
        sipTransactionId,
        categoryId: null,
        categoryLearned: false,
        loanId: null,
        insurancePolicyId: null,
        updatedAt: new Date(),
      },
    });
  });
}

export async function removeTransactionSIPLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
) {
  return prisma.$transaction(async (ptx) => {
    // Row locked so a concurrent link/delete can't race on sipTransactionId.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (!original.sipId && !original.sipTransactionId) throw AppError.badRequest('Transaction is not marked as SIP');

    if (original.sipTransactionId) {
      await ptx.sIPTransaction.delete({ where: { id: original.sipTransactionId } });
    }

    return ptx.transaction.update({
      where: { id: original.id },
      data: {
        sipId: null,
        sipTransactionId: null,
        updatedAt: new Date(),
      },
    });
  });
}

export async function updateTransactionInsurancePolicyLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  data: { insurancePolicyId: string },
) {
  return prisma.$transaction(async (ptx) => {
    // Row locked so a concurrent link of another kind can't land between check and write.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (original.transferPairId) throw AppError.badRequest('Transfer transactions cannot be linked to an insurance policy');
    await assertNotPrepaymentPayment(ptx, original);
    if (original.sipId || original.sipTransactionId) throw AppError.badRequest('SIP transactions cannot be linked to an insurance policy');
    if (assetLinkOf(original)) throw AppError.badRequest('Investment-linked transactions cannot be linked to an insurance policy');
    if (original.subscriptionId) throw AppError.badRequest('Subscription-linked transactions cannot be linked to an insurance policy');
    if (original.advanceTaxFy) throw AppError.badRequest('Advance tax transactions cannot be linked to an insurance policy');
    if (original.refundForTransactionId) throw AppError.badRequest('Refund transactions cannot be linked to an insurance policy');
    if (original.type !== 'EXPENSE') throw AppError.badRequest('Only outgoing expense transactions can be linked to an insurance policy');
    const refundCount = await ptx.transaction.count({ where: { refundForTransactionId: original.id, deletedAt: null } });
    if (refundCount > 0) throw AppError.badRequest('Transactions with refunds cannot be linked to an insurance policy');

    const policy = await ptx.insurancePolicy.findFirst({
      where: { id: data.insurancePolicyId, userId: original.userId },
      select: { id: true },
    });
    if (!policy) throw AppError.notFound('Insurance policy');

    return ptx.transaction.update({
      where: { id: original.id },
      data: {
        insurancePolicyId: policy.id,
        loanId: null,
        updatedAt: new Date(),
      },
    });
  });
}

export async function removeTransactionInsurancePolicyLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
) {
  return prisma.$transaction(async (ptx) => {
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (!original.insurancePolicyId) throw AppError.badRequest('Transaction is not linked to an insurance policy');

    return ptx.transaction.update({
      where: { id: original.id },
      data: {
        insurancePolicyId: null,
        updatedAt: new Date(),
      },
    });
  });
}

/**
 * Why a row can't be linked to a loan, or null when it can. The same shape of row the
 * policy link takes: a plain outgoing expense, not part of a transfer, a SIP, a premium
 * or a refund pair. The link only records the payment, so the amount is not checked.
 */
function loanLinkBlocker(row: {
  type: string; transferPairId: string | null; sipId: string | null; sipTransactionId: string | null;
  insurancePolicyId: string | null; subscriptionId: string | null; advanceTaxFy: string | null; refundForTransactionId: string | null;
} & AssetLinkFields, refundCount: number): string | null {
  if (row.transferPairId) return 'Transfer transactions cannot be linked to a loan';
  if (row.sipId || row.sipTransactionId) return 'SIP transactions cannot be linked to a loan';
  if (assetLinkOf(row)) return 'Investment-linked transactions cannot be linked to a loan';
  if (row.insurancePolicyId) return 'Policy-linked transactions cannot be linked to a loan';
  if (row.subscriptionId) return 'Subscription-linked transactions cannot be linked to a loan';
  if (row.advanceTaxFy) return 'Advance tax transactions cannot be linked to a loan';
  if (row.refundForTransactionId) return 'Refund transactions cannot be linked to a loan';
  if (row.type !== 'EXPENSE') return 'Only outgoing expense transactions can be linked to a loan';
  if (refundCount > 0) return 'Transactions with refunds cannot be linked to a loan';
  return null;
}

/**
 * Links an existing expense (a statement's EMI debit, say) to a loan, or moves it to
 * another. Record-only: the loan's outstanding balance stays as entered. The loan must be
 * one the ROW's owner holds or co-owns, so an admin can't file a member's payment
 * against a loan that isn't theirs; a closed loan is fine.
 */
export async function updateTransactionLoanLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  data: { loanId: string },
) {
  return prisma.$transaction(async (ptx) => {
    // The loan first, then the row: the same order as an owners rewrite (lockSharedHolding),
    // so the two can't deadlock.
    await lockSharedHolding(ptx, 'Loan', data.loanId, 'KEY SHARE');
    // Row locked so a concurrent policy link or type change can't land between check and write.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    const refundCount = await ptx.transaction.count({ where: { refundForTransactionId: original.id, deletedAt: null } });
    const blocker = loanLinkBlocker(original, refundCount);
    if (blocker) throw AppError.badRequest(blocker);
    if (original.loanId !== data.loanId) await assertNotPrepaymentPayment(ptx, original);

    const loan = await ptx.loan.findFirst({ where: loanVisibleTo(data.loanId, original.userId), select: { id: true } });
    if (!loan) throw AppError.notFound('Loan');

    return ptx.transaction.update({
      where: { id: original.id },
      data: { loanId: loan.id, updatedAt: new Date() },
    });
  });
}

export async function removeTransactionLoanLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
) {
  return prisma.$transaction(async (ptx) => {
    // Row locked so a concurrent policy link or type change can't land between check and write.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (!original.loanId) throw AppError.badRequest('Transaction is not linked to a loan');
    await assertNotPrepaymentPayment(ptx, original);

    return ptx.transaction.update({
      where: { id: original.id },
      data: { loanId: null, updatedAt: new Date() },
    });
  });
}

/**
 * A refund nets spending; an invested payment (SIP debit, payment into a holding) was never
 * counted as spent, so a refund of one would under-count spending.
 */
function assertNotInvestedOriginal(original: {
  sipId: string | null;
  sipTransactionId: string | null;
  advanceTaxFy?: string | null;
} & AssetLinkFields) {
  if (original.advanceTaxFy) {
    throw AppError.badRequest('Advance tax transactions cannot be refunded');
  }
  if (original.sipId || original.sipTransactionId || assetLinkOf(original)) {
    throw AppError.badRequest('SIP and investment payments cannot be refunded');
  }
}

/**
 * Why a row can't be linked to a holding, or null when it can: a plain outgoing expense
 * that isn't a transfer leg, a refund or refunded, and pays nothing else (a SIP, loan,
 * policy or subscription). A row already on a holding may move to another.
 */
function assetLinkBlocker(row: {
  type: string; transferPairId: string | null; sipId: string | null; sipTransactionId: string | null;
  loanId: string | null; insurancePolicyId: string | null; subscriptionId: string | null;
  advanceTaxFy?: string | null; refundForTransactionId: string | null;
}, refundCount: number): string | null {
  if (row.transferPairId) return 'Transfer transactions cannot be linked to an investment';
  if (row.sipId || row.sipTransactionId) return 'SIP transactions cannot be linked to an investment';
  if (row.loanId) return 'Loan-linked transactions cannot be linked to an investment';
  if (row.insurancePolicyId) return 'Policy-linked transactions cannot be linked to an investment';
  if (row.subscriptionId) return 'Subscription charges cannot be linked to an investment';
  if (row.advanceTaxFy) return 'Advance tax transactions cannot be linked to an investment';
  if (row.refundForTransactionId) return 'Refund transactions cannot be linked to an investment';
  if (row.type !== 'EXPENSE' && row.type !== 'INCOME') return 'Only expense or income transactions can be linked to an investment';
  if (refundCount > 0) return 'Transactions with refunds cannot be linked to an investment';
  return null;
}

/**
 * Why a row can't be marked as advance tax, or null when it can: a plain outgoing expense
 * that isn't a transfer leg, refund, refunded, or paying a loan/SIP/policy/subscription/holding.
 */
function advanceTaxLinkBlocker(row: {
  type: string; transferPairId: string | null; sipId: string | null; sipTransactionId: string | null;
  loanId: string | null; insurancePolicyId: string | null; subscriptionId: string | null;
  refundForTransactionId: string | null;
} & AssetLinkFields, refundCount: number): string | null {
  if (row.transferPairId) return 'Transfer transactions cannot be marked as advance tax';
  if (row.sipId || row.sipTransactionId) return 'SIP transactions cannot be marked as advance tax';
  if (row.loanId) return 'Loan-linked transactions cannot be marked as advance tax';
  if (row.insurancePolicyId) return 'Policy-linked transactions cannot be marked as advance tax';
  if (row.subscriptionId) return 'Subscription charges cannot be marked as advance tax';
  if (assetLinkOf(row)) return 'Investment-linked transactions cannot be marked as advance tax';
  if (row.refundForTransactionId) return 'Refund transactions cannot be marked as advance tax';
  if (row.type !== 'EXPENSE') return 'Only outgoing expense transactions can be marked as advance tax';
  if (refundCount > 0) return 'Transactions with refunds cannot be marked as advance tax';
  return null;
}

/** Marks an outgoing expense as an advance tax payment for `fy` ("YYYY-YY"). */
export async function updateTransactionAdvanceTaxLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  data: { fy: string },
) {
  if (!isValidFY(data.fy)) throw AppError.badRequest('Invalid financial year (expected YYYY-YY)');
  return prisma.$transaction(async (ptx) => {
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    const refundCount = await ptx.transaction.count({ where: { refundForTransactionId: original.id, deletedAt: null } });
    const blocker = advanceTaxLinkBlocker(original, refundCount);
    if (blocker) throw AppError.badRequest(blocker);
    await assertNotPrepaymentPayment(ptx, original);

    return ptx.transaction.update({
      where: { id: original.id },
      data: { advanceTaxFy: data.fy, updatedAt: new Date() },
    });
  });
}

/** Removes the advance tax link from a transaction. */
export async function removeTransactionAdvanceTaxLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
) {
  return prisma.$transaction(async (ptx) => {
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (!original.advanceTaxFy) throw AppError.badRequest('Transaction is not linked to advance tax');

    return ptx.transaction.update({
      where: { id: original.id },
      data: { advanceTaxFy: null, updatedAt: new Date() },
    });
  });
}

/** The holding of `kind` with this id that `ownerId` owns (a property: or co-owns), or null. */
export async function findOwnedHolding(
  ptx: Prisma.TransactionClient | typeof prisma,
  kind: AssetLinkKind,
  id: string,
  ownerId: string,
): Promise<{ id: string } | null> {
  const select = { id: true } as const;
  switch (kind) {
    case 'INVESTMENT': return ptx.investment.findFirst({ where: { id, userId: ownerId }, select });
    case 'FIXED_DEPOSIT': return ptx.fixedDeposit.findFirst({ where: { id, userId: ownerId }, select });
    case 'RECURRING_DEPOSIT': return ptx.recurringDeposit.findFirst({ where: { id, userId: ownerId }, select });
    case 'GOLD': return ptx.goldHolding.findFirst({ where: { id, userId: ownerId }, select });
    case 'REAL_ESTATE': return ptx.realEstate.findFirst({
      where: { id, OR: [{ userId: ownerId }, { owners: { some: { userId: ownerId } } }] },
      select,
    });
  }
}

/**
 * Links an existing expense to an investment, deposit, gold holding or property: money
 * moved into something the owner holds, so it counts as invested (left out of spending,
 * like a SIP debit) and its category is cleared. Record-only: the holding's own figures
 * (principal, instalments paid, units, grams, price) stay as entered. The holding must be
 * the ROW owner's, as with a SIP or loan, so an admin can't file a member's payment
 * against someone else's holding; a matured, closed or sold one is fine.
 */
export async function updateTransactionAssetLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  data: { kind: AssetLinkKind; id: string },
) {
  return prisma.$transaction(async (ptx) => {
    // A property has co-owners: lock it before the row, the same order as an owners
    // rewrite (lockSharedHolding), so a removed co-owner's link can't slip in.
    if (data.kind === 'REAL_ESTATE') await lockSharedHolding(ptx, 'RealEstate', data.id, 'KEY SHARE');
    // Row locked so a concurrent link of another kind or a type change can't land between check and write.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    const refundCount = await ptx.transaction.count({ where: { refundForTransactionId: original.id, deletedAt: null } });
    const blocker = assetLinkBlocker(original, refundCount);
    if (blocker) throw AppError.badRequest(blocker);

    const holding = await findOwnedHolding(ptx, data.kind, data.id, original.userId);
    if (!holding) throw AppError.notFound(ASSET_LINKS[data.kind].label);

    return ptx.transaction.update({
      where: { id: original.id },
      data: {
        ...clearedAssetLinks(),
        [ASSET_LINKS[data.kind].column]: holding.id,
        categoryId: null,
        categoryLearned: false,
        updatedAt: new Date(),
      },
    });
  });
}

/** Unlinks a payment from its holding: it is spending again, and needs a category. */
export async function removeTransactionAssetLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
) {
  return prisma.$transaction(async (ptx) => {
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ${transactionId} FOR UPDATE`;
    const original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== requesterId) throw AppError.forbidden();
    if (!assetLinkOf(original)) throw AppError.badRequest('Transaction is not linked to an investment');

    return ptx.transaction.update({
      where: { id: original.id },
      data: { ...clearedAssetLinks(), updatedAt: new Date() },
    });
  });
}

/**
 * How many live payments and recurring rules are linked to this holding: what its delete
 * confirmation warns will lose their link. A member asks only about a holding they own
 * (a property: or co-own); an admin about any.
 */
export async function countAssetLinkedPayments(
  kind: AssetLinkKind,
  id: string,
  requesterId: string,
  requesterRole: string,
): Promise<{ count: number; recurringRuleCount: number }> {
  if (requesterRole !== 'ADMIN' && !(await findOwnedHolding(prisma, kind, id, requesterId))) {
    throw AppError.notFound(ASSET_LINKS[kind].label);
  }
  const column = ASSET_LINKS[kind].column;
  const [count, recurringRuleCount] = await Promise.all([
    prisma.transaction.count({ where: { [column]: id, deletedAt: null } }),
    prisma.recurringRule.count({ where: { [column]: id } }),
  ]);
  return { count, recurringRuleCount };
}

/** One holding the link picker offers. `closed`: matured, closed or sold (still linkable). */
export interface AssetLinkOption { id: string; name: string; detail: string | null; closed: boolean; ownerName?: string }

async function loadAssetLinkOptions(
  userId: string | undefined,
  requesterRole: string,
): Promise<Record<AssetLinkKind, AssetLinkOption[]>> {
  const ownerWhere = ownerListWhere(userId, requesterRole);
  const userSelect = !userId ? { user: { select: { name: true } } } : {};
  const withOwner = <T extends { user?: { name: string } }>(row: T, option: AssetLinkOption): AssetLinkOption =>
    row.user ? { ...option, ownerName: row.user.name } : option;

  const [investments, fds, rds, gold, properties] = await Promise.all([
    prisma.investment.findMany({ where: ownerWhere, select: { id: true, name: true, type: true, ...userSelect }, orderBy: { name: 'asc' } }),
    prisma.fixedDeposit.findMany({
      where: ownerWhere, select: { id: true, bankName: true, principalAmount: true, status: true, ...userSelect }, orderBy: { startDate: 'desc' },
    }),
    prisma.recurringDeposit.findMany({
      where: ownerWhere, select: { id: true, bankName: true, monthlyInstallment: true, status: true, ...userSelect }, orderBy: { startDate: 'desc' },
    }),
    prisma.goldHolding.findMany({
      where: ownerWhere, select: { id: true, type: true, description: true, soldAt: true, ...userSelect }, orderBy: { purchaseDate: 'desc' },
    }),
    prisma.realEstate.findMany({
      where: userId ? { OR: [{ userId }, { owners: { some: { userId } } }] } : ownerWhere,
      select: { id: true, propertyName: true, location: true, soldAt: true, ...userSelect },
      orderBy: { purchaseDate: 'desc' },
    }),
  ]);

  // Stable: open first, then closed, each in the order fetched.
  const openFirst = (options: AssetLinkOption[]) => [...options.filter((o) => !o.closed), ...options.filter((o) => o.closed)];
  return {
    INVESTMENT: investments.map((r) => withOwner(r, { id: r.id, ...investmentName(r), closed: false })),
    FIXED_DEPOSIT: openFirst(fds.map((r) => withOwner(r, { id: r.id, ...fixedDepositName(r), closed: r.status !== 'ACTIVE' }))),
    RECURRING_DEPOSIT: openFirst(rds.map((r) => withOwner(r, { id: r.id, ...recurringDepositName(r), closed: r.status !== 'ACTIVE' }))),
    GOLD: openFirst(gold.map((r) => withOwner(r, { id: r.id, ...goldName(r), closed: r.soldAt !== null }))),
    REAL_ESTATE: openFirst(properties.map((r) => withOwner(r, { id: r.id, ...realEstateName(r), closed: r.soldAt !== null }))),
  };
}

/**
 * The holdings a row can be linked to, by kind: the row owner's (a property: also one
 * they co-own), open ones first. Exactly what updateTransactionAssetLink accepts.
 */
export async function getAssetLinkOptions(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
): Promise<Record<AssetLinkKind, AssetLinkOption[]>> {
  const tx = await prisma.transaction.findUnique({ where: { id: transactionId }, select: { userId: true, deletedAt: true } });
  if (!tx || tx.deletedAt) throw AppError.notFound('Transaction');
  if (requesterRole !== 'ADMIN' && tx.userId !== requesterId) throw AppError.forbidden();
  return loadAssetLinkOptions(tx.userId, requesterRole);
}

/**
 * The holdings the bulk link picker offers for a list scope: one member's (plus co-owned
 * properties), or every active family member's for an admin viewing Everyone (with ownerName).
 */
export async function listAssetLinkOptions(
  userId: string | undefined,
  requesterRole: string,
): Promise<Record<AssetLinkKind, AssetLinkOption[]>> {
  return loadAssetLinkOptions(userId, requesterRole);
}

/** Holding id and every userId who holds (or co-owns, for a property) it, or null. */
async function findHoldingHolders(
  ptx: Prisma.TransactionClient,
  kind: AssetLinkKind,
  id: string,
): Promise<{ id: string; holders: Set<string> } | null> {
  if (kind === 'REAL_ESTATE') {
    const prop = await ptx.realEstate.findFirst({
      where: { id },
      select: { id: true, userId: true, owners: { select: { userId: true } } },
    });
    return prop ? { id: prop.id, holders: new Set([prop.userId, ...prop.owners.map((o) => o.userId)]) } : null;
  }
  const select = { id: true, userId: true } as const;
  let holding: { id: string; userId: string } | null;
  switch (kind) {
    case 'INVESTMENT': holding = await ptx.investment.findFirst({ where: { id }, select }); break;
    case 'FIXED_DEPOSIT': holding = await ptx.fixedDeposit.findFirst({ where: { id }, select }); break;
    case 'RECURRING_DEPOSIT': holding = await ptx.recurringDeposit.findFirst({ where: { id }, select }); break;
    case 'GOLD': holding = await ptx.goldHolding.findFirst({ where: { id }, select }); break;
  }
  return holding ? { id: holding.id, holders: new Set([holding.userId]) } : null;
}

/** What bulk "Link to investment" did, row by row. */
export interface LinkAssetResult {
  linked: number;
  skipped: {
    /** Missing, deleted, or another member's row (to a member). */
    notFound: number;
    /** Already linked to this exact holding. */
    alreadyLinked: number;
    /** Not a plain expense or income: a transfer, a SIP, a loan EMI, a premium, a subscription, a refund, or refunded. */
    notEligible: number;
    /** The row's owner does not hold (or co-own, for a property) this holding. */
    notOwned: number;
  };
}

/**
 * Bulk "Link to investment": e.g. a year of RD instalments or lump-sum deposits imported
 * from a statement. Moves from another holding are allowed (matching updateTransactionAssetLink):
 * every linked row clears all holding columns, sets the target, and clears its category.
 */
export async function linkTransactionsToAsset(
  transactionIds: string[],
  data: { kind: AssetLinkKind; id: string },
  requesterId: string,
  requesterRole: string,
): Promise<LinkAssetResult> {
  const ids = Array.from(new Set(transactionIds));
  return prisma.$transaction(async (ptx) => {
    // A property has co-owners: lock it before the rows, matching updateTransactionAssetLink
    // and co-owner rewrites (lockSharedHolding).
    if (data.kind === 'REAL_ESTATE') await lockSharedHolding(ptx, 'RealEstate', data.id, 'KEY SHARE');
    const target = await findHoldingHolders(ptx, data.kind, data.id);
    if (!target || (requesterRole !== 'ADMIN' && !target.holders.has(requesterId))) {
      throw AppError.notFound(ASSET_LINKS[data.kind].label);
    }

    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
    const rows = await ptx.transaction.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: {
        id: true, userId: true, type: true, transferPairId: true, sipId: true, sipTransactionId: true,
        loanId: true, insurancePolicyId: true, subscriptionId: true, advanceTaxFy: true, refundForTransactionId: true, ...ASSET_LINK_SELECT,
      },
    });
    const refunded = new Set((await ptx.transaction.findMany({
      where: { refundForTransactionId: { in: ids }, deletedAt: null },
      select: { refundForTransactionId: true },
    })).map((r) => r.refundForTransactionId));

    const column = ASSET_LINKS[data.kind].column;
    const skipped = { notFound: ids.length - rows.length, alreadyLinked: 0, notEligible: 0, notOwned: 0 };
    const eligible = rows.filter((row) => {
      if (requesterRole !== 'ADMIN' && row.userId !== requesterId) { skipped.notFound += 1; return false; }
      if (row[column] === target.id) { skipped.alreadyLinked += 1; return false; }
      if (assetLinkBlocker(row, refunded.has(row.id) ? 1 : 0)) { skipped.notEligible += 1; return false; }
      if (!target.holders.has(row.userId)) { skipped.notOwned += 1; return false; }
      return true;
    });

    if (eligible.length > 0) {
      await ptx.transaction.updateMany({
        where: { id: { in: eligible.map((row) => row.id) } },
        data: {
          ...clearedAssetLinks(),
          [column]: target.id,
          categoryId: null,
          categoryLearned: false,
          updatedAt: new Date(),
        },
      });
    }
    return { linked: eligible.length, skipped };
  });
}

/** What bulk "Link to loan" did, row by row. */
export interface LinkLoanResult {
  linked: number;
  skipped: {
    /** Missing, deleted, or another member's row (to a member). */
    notFound: number;
    /** Already on this loan. */
    alreadyLinked: number;
    /** Not a plain expense: income, a transfer, a SIP, a premium, a refund, or refunded. */
    notEligible: number;
    /** A loan prepayment's own payment, on another loan. */
    prepayment: number;
    /** Already linked to a different loan: moved only one at a time, from the row's menu. */
    linkedElsewhere: number;
    /** The row's owner neither holds nor co-owns the loan. */
    loanNotOwned: number;
  };
}

/**
 * Bulk "Link to loan": e.g. a year of EMI debits imported from a statement. Each row is
 * linked when it could be linked on its own and skipped otherwise, with a count per
 * reason, so a mixed selection links what it can. Record-only, like the single link.
 */
export async function linkTransactionsToLoan(
  transactionIds: string[],
  loanId: string,
  requesterId: string,
  requesterRole: string,
): Promise<LinkLoanResult> {
  const ids = Array.from(new Set(transactionIds));
  return prisma.$transaction(async (ptx) => {
    // Before the rows, the same order as an owners rewrite (lockSharedHolding).
    await lockSharedHolding(ptx, 'Loan', loanId, 'KEY SHARE');
    const loan = await ptx.loan.findFirst({
      where: { id: loanId },
      select: { id: true, userId: true, owners: { select: { userId: true } } },
    });
    const holders = new Set(loan ? [loan.userId, ...loan.owners.map((o) => o.userId)] : []);
    // A member sees only loans they hold; an admin, any of the family's.
    if (!loan || (requesterRole !== 'ADMIN' && !holders.has(requesterId))) throw AppError.notFound('Loan');

    // Rows locked so a concurrent edit (a type change, a policy link) lands before or after
    // this batch, never between the check and the write.
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
    const rows = await ptx.transaction.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: {
        id: true, userId: true, type: true, loanId: true, transferPairId: true, sipId: true, sipTransactionId: true,
        insurancePolicyId: true, subscriptionId: true, advanceTaxFy: true, refundForTransactionId: true, ...ASSET_LINK_SELECT,
      },
    });
    const refunded = new Set((await ptx.transaction.findMany({
      where: { refundForTransactionId: { in: ids }, deletedAt: null },
      select: { refundForTransactionId: true },
    })).map((r) => r.refundForTransactionId));
    const prepaymentPayments = new Set((await ptx.loanPrepayment.findMany({
      where: { transactionId: { in: ids } },
      select: { transactionId: true },
    })).map((p) => p.transactionId));

    const skipped = {
      notFound: ids.length - rows.length, alreadyLinked: 0, notEligible: 0, prepayment: 0, linkedElsewhere: 0, loanNotOwned: 0,
    };
    const eligible = rows.filter((row) => {
      if (requesterRole !== 'ADMIN' && row.userId !== requesterId) { skipped.notFound += 1; return false; }
      if (row.loanId === loan.id) { skipped.alreadyLinked += 1; return false; }
      if (loanLinkBlocker(row, refunded.has(row.id) ? 1 : 0)) { skipped.notEligible += 1; return false; }
      if (prepaymentPayments.has(row.id)) { skipped.prepayment += 1; return false; }
      if (row.loanId) { skipped.linkedElsewhere += 1; return false; }
      if (!holders.has(row.userId)) { skipped.loanNotOwned += 1; return false; }
      return true;
    });

    if (eligible.length > 0) {
      await ptx.transaction.updateMany({
        where: { id: { in: eligible.map((row) => row.id) } },
        data: { loanId: loan.id, updatedAt: new Date() },
      });
    }
    return { linked: eligible.length, skipped };
  });
}

export async function updateTransactionRefundLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
  data: { refundForTransactionId: string },
) {
  return prisma.$transaction(async (ptx) => {
    // Lock both rows in deterministic order so a concurrent holding/transfer link on
    // either row serializes cleanly without deadlock.
    const lockIds = [...new Set([transactionId, data.refundForTransactionId])].sort();
    await ptx.$queryRaw`SELECT id FROM "Transaction" WHERE id = ANY(${lockIds}) ORDER BY id FOR UPDATE`;

    const refund = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!refund || refund.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && refund.userId !== requesterId) throw AppError.forbidden();
    if (refund.transferPairId) throw AppError.badRequest('Transfer transactions cannot be linked as refunds');
    if (refund.sipId || refund.sipTransactionId) throw AppError.badRequest('SIP transactions cannot be linked as refunds');
    if (refund.insurancePolicyId) throw AppError.badRequest('Policy-linked transactions cannot be linked as refunds');
    if (assetLinkOf(refund)) throw AppError.badRequest('Investment-linked transactions cannot be linked as refunds');
    if (refund.type !== 'INCOME') throw AppError.badRequest('Only incoming transactions can be linked as refunds');
    if (refund.id === data.refundForTransactionId) throw AppError.badRequest('A transaction cannot refund itself');

    const originalExpense = await ptx.transaction.findFirst({
      where: { id: data.refundForTransactionId, userId: refund.userId, deletedAt: null, type: 'EXPENSE' },
      select: { id: true, transferPairId: true, sipId: true, sipTransactionId: true, advanceTaxFy: true, ...ASSET_LINK_SELECT },
    });
    if (!originalExpense) throw AppError.notFound('Original expense transaction');
    if (originalExpense.transferPairId) throw AppError.badRequest('Transfer transactions cannot be refunded');
    assertNotInvestedOriginal(originalExpense);

    return ptx.transaction.update({
      where: { id: refund.id },
      data: {
        refundForTransactionId: originalExpense.id,
        updatedAt: new Date(),
      },
    });
  });
}

export async function removeTransactionRefundLink(
  transactionId: string,
  requesterId: string,
  requesterRole: string,
) {
  return prisma.$transaction(async (ptx) => {
    const refund = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!refund || refund.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && refund.userId !== requesterId) throw AppError.forbidden();
    if (!refund.refundForTransactionId) throw AppError.badRequest('Transaction is not linked as a refund');

    return ptx.transaction.update({
      where: { id: refund.id },
      data: {
        refundForTransactionId: null,
        updatedAt: new Date(),
      },
    });
  });
}

export async function softDeleteTransaction(
  transactionId: string,
  userId: string,
  requesterRole: string,
) {
  return prisma.$transaction(async (ptx) => {
    let original = await ptx.transaction.findUnique({ where: { id: transactionId } });
    if (!original || original.deletedAt) throw AppError.notFound('Transaction');
    if (requesterRole !== 'ADMIN' && original.userId !== userId) throw AppError.forbidden();
    await assertNotPrepaymentPayment(ptx, original);
    const activeRefundCount = await ptx.transaction.count({
      where: { refundForTransactionId: original.id, deletedAt: null },
    });
    if (activeRefundCount > 0) {
      throw AppError.badRequest('Remove refund links before deleting the original expense');
    }

    // Look up the paired leg (if any) for its account id only, then lock every
    // involved BankAccount BEFORE trusting original's balanceSupersededByAnchor — it
    // was read before the lock and a concurrent applyAnchor could have committed in
    // between. Re-read original fresh once the lock is held. (The paired leg's own flag
    // carries the same narrower residual risk — a transfer-pair delete racing a
    // concurrent anchor change on specifically the OTHER leg's account — accepted here
    // rather than adding a second, differently-keyed re-read.)
    const paired = original.transferPairId
      ? await ptx.transaction.findFirst({
          where: { transferPairId: original.transferPairId, id: { not: transactionId }, deletedAt: null },
        })
      : null;
    await lockAccountsForBalanceWrite(ptx, [original.bankAccountId, paired?.bankAccountId]);
    original = await ptx.transaction.findUniqueOrThrow({ where: { id: transactionId } });

    const deleted = await ptx.transaction.update({
      where: { id: transactionId },
      // Free the importHash slot on delete: @@unique([importHash]) is enforced even for
      // soft-deleted rows (Prisma/Postgres only treat NULL as non-conflicting), so
      // without this a re-import of the same statement after deleting this row would
      // hard-fail the whole batch on the unique constraint instead of recreating it.
      data: { deletedAt: new Date(), importHash: original.importHash ? null : undefined },
    });

    // Reverse the balance impact of this transaction
    if (original.bankAccountId && contributesToBalance(original)) {
      const reversal = -balanceDelta(original.type, Number(original.amount));
      await ptx.bankAccount.update({
        where: { id: original.bankAccountId },
        data: { currentBalance: { increment: reversal } },
      });
    }

    // Cascade to paired TRANSFER leg (atomically in the same $transaction)
    if (paired) {
      await ptx.transaction.update({
        where: { id: paired.id },
        data: { deletedAt: new Date(), importHash: paired.importHash ? null : undefined },
      });
      if (paired.bankAccountId && contributesToBalance(paired)) {
        const pairedReversal = -balanceDelta(paired.type, Number(paired.amount));
        await ptx.bankAccount.update({
          where: { id: paired.bankAccountId },
          data: { currentBalance: { increment: pairedReversal } },
        });
      }
    }

    if (original.sipTransactionId) {
      await ptx.sIPTransaction.delete({ where: { id: original.sipTransactionId } });
    }

    const statementBalancesKept = await reapplyStatementBalances(ptx, [
      { accountId: original.bankAccountId, date: original.date },
      { accountId: paired?.bankAccountId, date: original.date },
    ]);
    return { ...deleted, statementBalancesKept };
  });
}

/** How many recent statement imports the "Recent imports" list shows. */
export const RECENT_IMPORTS_LIMIT = 10;

/**
 * The latest statement imports with what undo would do to each: `activeCount` is how many
 * of its rows are still present, and `linkedCount` how many it ever recorded. An import
 * with importedCount > 0 but linkedCount 0 predates the importId link and cannot be
 * undone. A member sees their own imports; an admin sees the whole family's.
 */
export async function listRecentImports(requesterId: string, requesterRole: string) {
  const records = await prisma.bankStatementImport.findMany({
    where: requesterRole === 'ADMIN' ? {} : { userId: requesterId },
    orderBy: { importedAt: 'desc' },
    take: RECENT_IMPORTS_LIMIT,
    include: { user: { select: { name: true } } },
  });
  const ids = records.map((r) => r.id);
  const [active, linked] = ids.length === 0
    ? [[], []]
    : await Promise.all([
      prisma.transaction.groupBy({ by: ['importId'], where: { importId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
      prisma.transaction.groupBy({ by: ['importId'], where: { importId: { in: ids } }, _count: { _all: true } }),
    ]);
  const countOf = (rows: { importId: string | null; _count: { _all: number } }[], id: string) =>
    rows.find((r) => r.importId === id)?._count._all ?? 0;
  return records.map((r) => ({
    id: r.id,
    filename: r.filename,
    bankName: r.bankName,
    importedAt: r.importedAt,
    importedCount: r.importedCount,
    undoneAt: r.undoneAt,
    memberName: r.user.name,
    activeCount: countOf(active, r.id),
    linkedCount: countOf(linked, r.id),
  }));
}

/** The fields undo needs from every row it removes. */
const UNDO_ROW_SELECT = {
  id: true, bankAccountId: true, type: true, amount: true, date: true,
  balanceImpactApplied: true, balanceSupersededByAnchor: true, sipTransactionId: true,
} as const;

interface UndoRow {
  id: string;
  bankAccountId: string | null;
  type: string;
  amount: Prisma.Decimal;
  date: Date;
  balanceImpactApplied: boolean | null;
  balanceSupersededByAnchor: boolean;
  sipTransactionId: string | null;
}

/** A transfer partner from outside the import: the other leg of one of its rows. */
interface UndoPartner extends UndoRow {
  importId: string | null;
  importHash: string | null;
}

/**
 * Undo a whole statement import in one step: every row it created that is still present
 * is soft-deleted, with exactly the effects deleting each row by hand would have
 * (softDeleteTransaction above): the balance it moved is reversed, a transfer partner is
 * removed with it, its import hash is freed so the statement can be imported again, and
 * a SIP allocation it created is deleted. Rows edited since the import are removed too;
 * the UI says so before asking.
 *
 * All or nothing, and refused when:
 * - a row still has a refund linked to it (the same rule as a single delete);
 * - a row was paired as a transfer with a row from a bank statement (another import):
 *   that row is a real statement line of its own, and bulk-undoing this file must not
 *   silently delete it. A partner created by hand is removed, as a single delete would.
 *
 * Every query filters by importId, never by a list of ids, so an import of any size can
 * be undone (Postgres caps a statement at 32,767 bind parameters).
 */
export async function undoStatementImport(importId: string, requesterId: string, requesterRole: string) {
  return prisma.$transaction(async (ptx) => {
    const record = await ptx.bankStatementImport.findUnique({ where: { id: importId } });
    if (!record) throw AppError.notFound('Import');
    if (requesterRole !== 'ADMIN' && record.userId !== requesterId) throw AppError.forbidden();
    if (record.importedCount === 0) {
      throw AppError.badRequest('Nothing was imported from this statement, so there is nothing to undo.', 'IMPORT_NOTHING_TO_UNDO');
    }

    // Claim the import before anything else. The UPDATE row-locks it, so a concurrent
    // undo of the same import waits here, then finds undoneAt set and stops. A refusal
    // further down rolls the claim back with everything else.
    const now = new Date();
    const claimed = await ptx.bankStatementImport.updateMany({
      where: { id: importId, undoneAt: null },
      data: { undoneAt: now },
    });
    if (claimed.count === 0) throw AppError.conflict('This import has already been undone', 'IMPORT_ALREADY_UNDONE');

    const read = async () => ({
      rows: await ptx.transaction.findMany({ where: { importId, deletedAt: null }, select: UNDO_ROW_SELECT }) as UndoRow[],
      partners: await ptx.$queryRaw<UndoPartner[]>`
        SELECT p.id, p."bankAccountId", p.type::text AS type, p.amount, p.date, p."balanceImpactApplied",
               p."balanceSupersededByAnchor", p."sipTransactionId", p."importId", p."importHash"
        FROM "Transaction" p
        WHERE p."deletedAt" IS NULL
          AND p."importId" IS DISTINCT FROM ${importId}
          AND p."transferPairId" IN (
            SELECT r."transferPairId" FROM "Transaction" r
            WHERE r."importId" = ${importId} AND r."deletedAt" IS NULL AND r."transferPairId" IS NOT NULL
          )`,
    });
    const accountsOf = (snap: { rows: UndoRow[]; partners: UndoPartner[] }) =>
      [...snap.rows, ...snap.partners].flatMap((r) => (r.bankAccountId ? [r.bankAccountId] : []));

    // Lock every account involved, THEN read the rows that decide the reversal, so a
    // concurrent edit (a convert-to-transfer, an anchor change) either lands before the
    // read or waits for this undo. One lock call only: it takes the locks in sorted order,
    // as every other balance write does, so it cannot deadlock against them. Locking a
    // second batch later would break that order. If the fresh read names an account that
    // is not locked (a row moved in between), refuse: the throw rolls the claim back and
    // a retry starts clean.
    const firstRead = await read();
    const locked = new Set(accountsOf(firstRead));
    await lockAccountsForBalanceWrite(ptx, [...locked]);
    const snap = await read();
    if (!accountsOf(snap).every((id) => locked.has(id))) {
      throw AppError.conflict('Transactions from this import changed while undoing it. Please try again.', 'IMPORT_CHANGED');
    }
    const { rows, partners } = snap;

    if (rows.length === 0) {
      const everLinked = await ptx.transaction.count({ where: { importId } });
      throw AppError.badRequest(
        everLinked === 0
          ? 'This import was made before undo was available, so its transactions are not linked to it.'
          : 'Every transaction from this import has already been deleted.',
        'IMPORT_NOTHING_TO_UNDO',
      );
    }

    const fromStatements = partners.filter((p) => p.importId !== null || p.importHash !== null).length;
    if (fromStatements > 0) {
      throw AppError.badRequest(
        `${fromStatements} transaction${fromStatements === 1 ? ' from this import is' : 's from this import are'} `
        + 'paired as a transfer with a transaction from another bank statement. Delete '
        + `${fromStatements === 1 ? 'that transfer' : 'those transfers'} first, then undo again.`,
        'IMPORT_PAIRED_WITH_STATEMENT',
      );
    }

    // Refunds pointing at a row about to go, from a row that stays. A refund that is
    // itself in this import (or a partner) goes too, so it doesn't block.
    const partnerIds = partners.map((p) => p.id);
    const linkedRefunds = await ptx.transaction.count({
      where: {
        deletedAt: null,
        OR: [{ importId: null }, { importId: { not: importId } }],
        ...(partnerIds.length > 0 ? { id: { notIn: partnerIds } } : {}),
        refundFor: {
          is: {
            deletedAt: null,
            OR: [{ importId }, ...(partnerIds.length > 0 ? [{ id: { in: partnerIds } }] : [])],
          },
        },
      },
    });
    if (linkedRefunds > 0) {
      throw AppError.badRequest(
        'Some transactions from this import have refunds linked to them. Remove those refund links, then undo again.',
        'IMPORT_HAS_REFUNDS',
      );
    }

    // Summed per account in Decimal, the column's own type, so many rows add up exactly.
    const victims: UndoRow[] = [...rows, ...partners];
    const reversals = new Map<string, Prisma.Decimal>();
    for (const v of victims) {
      if (!v.bankAccountId || !contributesToBalance(v)) continue;
      const reversal = new Prisma.Decimal(v.amount).times(-balanceDelta(v.type, 1));
      reversals.set(v.bankAccountId, (reversals.get(v.bankAccountId) ?? new Prisma.Decimal(0)).plus(reversal));
    }

    await ptx.transaction.updateMany({
      where: {
        deletedAt: null,
        OR: [{ importId }, ...(partnerIds.length > 0 ? [{ id: { in: partnerIds } }] : [])],
      },
      data: { deletedAt: now, importHash: null },
    });
    for (const [accountId, reversal] of reversals) {
      if (reversal.isZero()) continue;
      await ptx.bankAccount.update({ where: { id: accountId }, data: { currentBalance: { increment: reversal } } });
    }
    const sipTransactionIds = victims.flatMap((v) => (v.sipTransactionId ? [v.sipTransactionId] : []));
    if (sipTransactionIds.length > 0) {
      await ptx.sIPTransaction.deleteMany({ where: { id: { in: sipTransactionIds } } });
    }

    // An account whose balance was set from a statement had its opening balance derived
    // assuming these rows; derive it again from what is left, so the balance on the
    // statement day stays the figure the user read off the statement (and re-importing
    // the same statement lands on it again). Accounts are already locked above.
    const statementBalancesKept = await reapplyStatementBalances(
      ptx,
      victims.map((v) => ({ accountId: v.bankAccountId, date: v.date })),
    );

    return {
      removed: rows.length,
      partnersRemoved: partners.length,
      statementBalancesKept,
      /** For the audit log: exactly which rows went. */
      transactionIds: victims.map((v) => v.id),
      /** For the audit log: whose import it was, when an admin undoes someone else's. */
      userId: record.userId,
    };
  }, { timeout: 30_000, maxWait: 10_000 });
}

export interface ExportFilters {
  userId?: string;
  fy?: string;
  startDate?: string;
  endDate?: string;
  type?: string;
  types?: string[];
  categoryId?: string;
  categoryIds?: string[];
  paymentMode?: string;
  paymentModes?: string[];
  bankAccountId?: string;
}

export async function getAllTransactionsForExport(
  requesterId: string,
  requesterRole: string,
  filters: ExportFilters,
) {
  const userId = requesterRole === 'ADMIN' ? filters.userId : requesterId;
  const where: Prisma.TransactionWhereInput = {
    ...(userId ? { userId } : {}),
    deletedAt: null,
  };

  if (filters.bankAccountId) where.bankAccountId = filters.bankAccountId;
  if (filters.categoryIds?.length) {
    where.categoryId = { in: filters.categoryIds };
  } else if (filters.categoryId) {
    where.categoryId = filters.categoryId;
  }
  if (filters.types?.length) {
    where.type = { in: filters.types as TransactionType[] };
  } else if (filters.type) {
    where.type = filters.type as TransactionType;
  }
  if (filters.paymentModes?.length) {
    where.paymentMode = { in: filters.paymentModes as PaymentMode[] };
  } else if (filters.paymentMode) {
    where.paymentMode = filters.paymentMode as PaymentMode;
  }

  const dateFilter = buildDateFilter(filters);
  if (dateFilter) where.date = dateFilter;

  return prisma.transaction.findMany({
    where,
    orderBy: { date: 'desc' },
    take: 10_000, // safety cap
    include: {
      category: { select: { name: true } },
      bankAccount: { select: { bankName: true, accountNumberLast4: true } },
      sip: { select: { fundName: true } },
      insurancePolicy: { select: { policyName: true, providerName: true, policyNumber: true } },
      refundFor: { select: { description: true, amount: true, date: true } },
      // The LinkedTo and Subscription columns.
      loan: { select: { lenderName: true } },
      subscription: { select: { name: true } },
      investment: { select: { name: true, type: true } },
      fixedDeposit: { select: { bankName: true, principalAmount: true } },
      recurringDeposit: { select: { bankName: true, monthlyInstallment: true } },
      goldHolding: { select: { type: true, description: true } },
      realEstate: { select: { propertyName: true, location: true } },
    },
  });
}

type ExportRow = Awaited<ReturnType<typeof getAllTransactionsForExport>>[number];

/** A linked holding's name, from the relation getAllTransactionsForExport includes for it. */
const EXPORT_HOLDING_NAME: Record<AssetLinkKind, (r: ExportRow) => string> = {
  INVESTMENT: (r) => investmentName(r.investment!).name,
  FIXED_DEPOSIT: (r) => fixedDepositName(r.fixedDeposit!).name,
  RECURRING_DEPOSIT: (r) => recurringDepositName(r.recurringDeposit!).name,
  GOLD: (r) => goldName(r.goldHolding!).name,
  REAL_ESTATE: (r) => realEstateName(r.realEstate!).name,
};

/**
 * The one thing an exported payment pays, as "Kind · name": a loan, SIP, policy or holding
 * (the database allows at most one). A subscription has its own column: it isn't exclusive.
 */
function linkedToCell(r: ExportRow): string {
  if (r.transferExternalAccount) return `Transfer · ${r.transferExternalAccount}`;
  if (r.loan) return `Loan · ${r.loan.lenderName}`;
  if (r.sip) return `SIP · ${r.sip.fundName}`;
  if (r.insurancePolicy) return `Policy · ${r.insurancePolicy.providerName} · ${r.insurancePolicy.policyName}`;
  if (r.advanceTaxFy) return `Advance tax · FY ${r.advanceTaxFy}`;
  const kind = assetLinkOf(r);
  return kind ? `${ASSET_LINKS[kind].label} · ${EXPORT_HOLDING_NAME[kind](r)}` : '';
}

export function buildCsv(rows: Awaited<ReturnType<typeof getAllTransactionsForExport>>): string {
  // New columns go on the end, so a spreadsheet reading columns by position keeps working.
  const headers = ['Date', 'Description', 'Remark', 'Type', 'Amount', 'Category', 'SIP', 'Policy', 'RefundFor', 'Account', 'PaymentMode', 'Tags', 'LinkedTo', 'Subscription'];
  const lines: string[] = [headers.join(',')];
  for (const r of rows) {
    lines.push([
      r.date.toISOString().slice(0, 10),
      csvCell(r.description),
      csvCell(r.remark ?? ''),
      r.type,
      Number(r.amount).toFixed(2),
      csvCell(r.category?.name ?? ''),
      csvCell(r.sip?.fundName ?? ''),
      csvCell(r.insurancePolicy ? `${r.insurancePolicy.providerName} · ${r.insurancePolicy.policyName}` : ''),
      csvCell(r.refundFor ? `${r.refundFor.description} (${r.refundFor.date.toISOString().slice(0, 10)}, ₹${Number(r.refundFor.amount).toFixed(2)})` : ''),
      csvCell(r.bankAccount ? `${r.bankAccount.bankName} ····${r.bankAccount.accountNumberLast4 ?? ''}` : ''),
      csvCell(r.paymentMode ?? ''),
      csvCell(r.tags.join(';')),
      csvCell(linkedToCell(r)),
      csvCell(r.subscription?.name ?? ''),
    ].join(','));
  }
  return lines.join('\r\n');
}
