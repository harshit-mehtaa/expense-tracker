import crypto from 'crypto';
import { PaymentMode, type Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { sanitizeFilename } from '../utils/sanitizeFilename';
import { makeImportHash, type ParsedTransaction } from './importService';
import { ensureCashAccount, lockAccountsForBalanceWrite, reapplyStatementBalances, type StatementBalanceKept } from './accountService';
import { anchorCutoff, formatISTDate } from '../utils/financialYear';
import { formatINR } from '../utils/indianFormat';

/**
 * Persistence and dry-run preview half of a bank-statement import. The route owns parsing
 * and the audit log; this owns every database read/write, so no Prisma call lives in a
 * route handler.
 *
 * On a total insert failure nothing is persisted at all — no transactions and no
 * `bankStatementImport` row (both are written inside the same $transaction).
 */

interface PersistArgs {
  ownerUserId: string;
  /** Optional linked account. When absent, dedup falls back to user scope. */
  accountId?: string;
  /** Parsed statement metadata — bank name and the pre-categorization row count. */
  bank: string;
  rowCount: number;
  /** Rows after category rules have been applied. */
  transactions: ParsedTransaction[];
  /** Raw, unsanitized upload filename. Sanitized here, at the write boundary. */
  filename: string;
}

interface PreviewArgs {
  ownerUserId: string;
  accountId?: string;
  transactions: ParsedTransaction[];
}

export const PREVIEW_ROW_LIMIT = 50;

export type PreviewRowStatus = 'new' | 'duplicate' | 'fuzzy_duplicate';

export interface PreviewRow {
  date: string;
  description: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  paymentMode: PaymentMode | null;
  categoryId: string | null;
  categorySource: 'rule' | 'memory' | null;
  status: PreviewRowStatus;
  isCashTransfer: boolean;
  supersededByAnchor: boolean;
}

interface StatementBalanceNote {
  accountId: string;
  bankName: string;
  statementBalance: { toString(): string } | number;
  statementBalanceDate: Date;
}

/** Money helper: statement amounts arrive as JS numbers, but the balance column is
 *  Decimal(15,2). Round before comparing to zero and before writing, so a set that
 *  mathematically cancels can't leave a 1e-13 residue and write a bogus increment.
 *
 *  Half-away-from-zero, NOT `Math.round`. `Math.round` breaks ties toward +Infinity, so
 *  it rounds -0.015 to -0.01 while Postgres `numeric` rounds it to -0.02 — the balance
 *  would then disagree with the sum of the very rows it was computed from. */
function round2(n: number): number {
  return Math.sign(n) * Math.round(Math.abs(n) * 100) / 100;
}

/** Strip ALL whitespace (not just collapse runs) and lowercase, for fuzzy description
 *  matching. Full removal, not collapsing, because a PDF narration that visually wraps
 *  across two physical lines in the source document can get a single stray space
 *  inserted mid-token during text extraction — a CSV export of the same real narration
 *  never has that artifact, so any amount of whitespace-position drift must be ignored,
 *  not just runs of 2+ spaces (which is all `cleanDescription` normalizes). */
function normalizeForFuzzyMatch(description: string): string {
  return description.trim().toLowerCase().replace(/\s+/g, '');
}

/** Cap on how much leading text a fuzzy match is allowed to treat as "just a label" —
 *  generous against the 3-8 char real labels observed (payee names / "NACH trxn" /
 *  "Payout"), but bounded so two genuinely different, unrelated narrations that happen
 *  to share a long common suffix can't collide. */
const FUZZY_MAX_DROPPED_PREFIX = 60;
/** A shorter floor makes short generic narrations ("atm wdl", "cash") collide with
 *  unrelated same-day/same-amount rows purely by chance. */
const FUZZY_MIN_MATCH_LENGTH = 12;
/** Cap on the fuzzy candidate query — see its own comment for why this is bounded. */
const FUZZY_CANDIDATE_LIMIT = 2000;
/** Cap on per-row forensic logging — a fully-duplicate large re-import shouldn't write
 *  thousands of narration-bearing log lines. */
const FUZZY_LOG_LIMIT = 20;

/**
 * Two descriptions are a likely duplicate of the SAME real transaction from a
 * different import source if, after normalizing, one is a suffix of the other — this
 * follows directly from the verified pattern that a PDF-parsed description is exactly
 * `"{label} " + csvDescription` (plus, occasionally, a short non-whitespace prefix from
 * a terminator line — the invariant is not absolute, only the dominant real-world
 * shape, so this is a fuzzy safety net, not a replacement for the exact-hash path).
 * Gated on a minimum match length and a maximum dropped-prefix length so it can't
 * collide two genuinely different, short or long, narrations.
 */
function isFuzzyDuplicate(a: string, b: string): boolean {
  const normA = normalizeForFuzzyMatch(a);
  const normB = normalizeForFuzzyMatch(b);
  // The min-length guard applies here too, not just on the suffix path below — without
  // it, two short generic narrations ("atm wdl", "cash") that happen to be byte-
  // identical would collide across different real accounts of the same user (the fuzzy
  // query is deliberately userId-scoped, not accountId-scoped — see the query comment).
  if (normA === normB) return normA.length >= FUZZY_MIN_MATCH_LENGTH;
  const [shorter, longer] = normA.length <= normB.length ? [normA, normB] : [normB, normA];
  if (shorter.length < FUZZY_MIN_MATCH_LENGTH) return false;
  if (!longer.endsWith(shorter)) return false;
  const droppedPrefixLength = longer.length - shorter.length;
  return droppedPrefixLength <= Math.min(shorter.length, FUZZY_MAX_DROPPED_PREFIX);
}

/**
 * Read-only planning stage shared by dry-run preview and real persistence:
 * validates the optional linked account, hashes every row, loads exact + fuzzy
 * duplicate candidates, deduplicates rows, and computes date spans.
 */
async function planStatementImport(args: PreviewArgs) {
  const { ownerUserId, accountId, transactions } = args;

  // Verify the account belongs to the owner before reading/writing anything against it.
  let linkedAccountAnchorCutoff: Date | null = null;
  let linkedAccountStatementNote: StatementBalanceNote | null = null;
  if (accountId) {
    // isActive: a statement is never imported into a deleted account.
    const account = await prisma.bankAccount.findFirst({
      where: { id: accountId, userId: ownerUserId, isActive: true },
    });
    if (!account) throw AppError.notFound('Bank account');
    // A bank statement inherently describes a real account's activity — importing one
    // "into" the cash account itself has no meaningful semantics (a CASH row would need
    // to pair against itself) and isn't offered anywhere in the UI. Reject rather than
    // silently special-case it.
    if (account.isCashAccount) {
      throw AppError.badRequest('Cannot import a bank statement into the cash account');
    }
    linkedAccountAnchorCutoff = anchorCutoff(account.openingBalanceDate);
    if (account.statementBalanceDate && account.statementBalance != null) {
      linkedAccountStatementNote = {
        accountId: account.id,
        bankName: account.bankName,
        statementBalance: account.statementBalance,
        statementBalanceDate: account.statementBalanceDate,
      };
    }
  }

  // scopeId = accountId when linked, userId otherwise — so re-importing the same
  // statement is idempotent even when no account is attached.
  const scopeId = accountId ?? ownerUserId;
  const txsWithHash = transactions.map((tx) => ({
    ...tx,
    hash: makeImportHash(tx.date, tx.amount, tx.type, tx.description, scopeId),
  }));

  // One query for every hash rather than one per row. deletedAt: null so a soft-deleted
  // row's hash doesn't permanently block re-importing that same row — softDeleteTransaction
  // nulls a deleted row's own importHash for the same reason (frees the DB-level
  // @@unique([importHash]) slot; Prisma/Postgres only treat NULL as non-conflicting).
  const hashes = txsWithHash.map((t) => t.hash);
  const existingHashes = new Set(
    (await prisma.transaction.findMany({
      where: { importHash: { in: hashes }, deletedAt: null },
      select: { importHash: true },
    })).map((r) => r.importHash!),
  );

  // Fuzzy safety net — runs alongside (not instead of) the exact-hash check above, and
  // is likewise outside the $transaction below (no timeout budget concern). Catches the
  // SAME real transaction re-imported from a different source (CSV vs PDF produce
  // differently-formatted descriptions for identical narration — see isFuzzyDuplicate)
  // or a different account-link scope (makeImportHash's scopeId is accountId ?? userId,
  // so a linked import and an unlinked import of the same statement never share a hash).
  const dayKey = (d: Date) => d.toISOString().slice(0, 10);
  const uniqueDays = Array.from(new Set(txsWithHash.map((t) => dayKey(t.date))));
  const uniqueAmounts = Array.from(new Set(txsWithHash.map((t) => t.amount.toFixed(2))));
  // Synthetic cash-leg rows (created for linked-CASH import rows) always live on the
  // user's cash account and use the OPPOSITE type of the real row they pair with —
  // excluding them by ID keeps a phantom accounting leg from ever being read as a
  // candidate.
  const cashAccountRow = await prisma.bankAccount.findFirst({
    where: { userId: ownerUserId, isCashAccount: true },
    select: {
      id: true,
      bankName: true,
      openingBalanceDate: true,
      statementBalance: true,
      statementBalanceDate: true,
    },
  });
  const cashAccountId = cashAccountRow?.id ?? null;
  const cashAnchorCutoff = anchorCutoff(cashAccountRow?.openingBalanceDate ?? null);
  const cashAccountStatementNote: StatementBalanceNote | null = (
    cashAccountRow?.statementBalanceDate && cashAccountRow.statementBalance != null
  )
    ? {
      accountId: cashAccountRow.id,
      bankName: cashAccountRow.bankName,
      statementBalance: cashAccountRow.statementBalance,
      statementBalanceDate: cashAccountRow.statementBalanceDate,
    }
    : null;

  const fuzzyCandidates = uniqueDays.length > 0 && uniqueAmounts.length > 0
    ? await prisma.transaction.findMany({
      where: {
        userId: ownerUserId,
        deletedAt: null,
        importHash: { not: null },
        amount: { in: uniqueAmounts },
        OR: uniqueDays.map((day) => {
          const dayStart = new Date(`${day}T00:00:00.000Z`);
          const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
          return { date: { gte: dayStart, lt: dayEnd } };
        }),
      },
      select: { id: true, date: true, amount: true, type: true, description: true, bankAccountId: true },
      orderBy: { date: 'asc' },
      take: FUZZY_CANDIDATE_LIMIT,
    })
    : [];
  const fuzzyCandidatesTruncated = fuzzyCandidates.length === FUZZY_CANDIDATE_LIMIT;
  const fuzzyBucket = new Map<string, { id: string; description: string }[]>();
  for (const c of fuzzyCandidates) {
    if (cashAccountId !== null && c.bankAccountId === cashAccountId) continue; // synthetic leg
    const key = `${dayKey(c.date)}|${c.amount.toFixed(2)}|${String(c.type)}`;
    const bucket = fuzzyBucket.get(key);
    if (bucket) bucket.push({ id: c.id, description: c.description });
    else fuzzyBucket.set(key, [{ id: c.id, description: c.description }]);
  }

  // Dedup against the DB (exact hash, then the fuzzy net above) AND against hashes
  // already accepted earlier in this same batch.
  const seenInBatch = new Set<string>();
  const consumedCandidateIds = new Set<string>();
  const fuzzySkipped: { date: string; amount: string; description: string; matchedId: string }[] = [];
  const toCreate: typeof txsWithHash = [];
  const plannedRows: Array<{ tx: (typeof txsWithHash)[number]; status: PreviewRowStatus }> = [];

  for (const t of txsWithHash) {
    if (existingHashes.has(t.hash) || seenInBatch.has(t.hash)) {
      plannedRows.push({ tx: t, status: 'duplicate' });
      continue;
    }
    const bucketKey = `${dayKey(t.date)}|${t.amount.toFixed(2)}|${t.type}`;
    const candidates = fuzzyBucket.get(bucketKey);
    const match = candidates?.find(
      (c) => !consumedCandidateIds.has(c.id) && isFuzzyDuplicate(t.description, c.description),
    );
    if (match) {
      consumedCandidateIds.add(match.id);
      fuzzySkipped.push({ date: dayKey(t.date), amount: t.amount.toFixed(2), description: t.description, matchedId: match.id });
      plannedRows.push({ tx: t, status: 'fuzzy_duplicate' });
      continue;
    }
    seenInBatch.add(t.hash);
    toCreate.push(t);
    plannedRows.push({ tx: t, status: 'new' });
  }

  const fuzzyDuplicatesSkipped = fuzzySkipped.length;
  const duplicatesSkipped = txsWithHash.length - toCreate.length;
  // The inserted statement rows' span (duplicates excluded): the result screen uses it to
  // say which financial year they landed in, since the list shows one FY at a time.
  const dateRange = toCreate.length === 0 ? null : toCreate.reduce(
    (range, t) => ({
      from: t.date < range.from ? t.date : range.from,
      to: t.date > range.to ? t.date : range.to,
    }),
    { from: toCreate[0].date, to: toCreate[0].date },
  );
  // The statement's own last day, duplicates included: the closing balance printed on
  // a statement is as of its last row, even when overlapping rows were already imported.
  const statementEnd = transactions.length === 0 ? null : transactions.reduce(
    (latest, t) => (t.date > latest ? t.date : latest),
    transactions[0].date,
  );

  return {
    toCreate,
    plannedRows,
    duplicatesSkipped,
    fuzzyDuplicatesSkipped,
    fuzzySkipped,
    fuzzyCandidatesTruncated,
    dateRange,
    statementEnd,
    linkedAccountAnchorCutoff,
    linkedAccountStatementNote,
    cashAccountId,
    cashAnchorCutoff,
    cashAccountStatementNote,
  };
}

function buildImportWarnings(args: {
  fuzzyDuplicatesSkipped: number;
  fuzzySkipped: { date: string; amount: string }[];
  fuzzyCandidatesTruncated: boolean;
  statementBalancesKept: StatementBalanceNote[];
  supersededByAnchorCount: number;
}): string[] {
  const {
    fuzzyDuplicatesSkipped,
    fuzzySkipped,
    fuzzyCandidatesTruncated,
    statementBalancesKept,
    supersededByAnchorCount,
  } = args;

  const warnings: string[] = [];
  if (fuzzyDuplicatesSkipped > 0) {
    const sample = fuzzySkipped.slice(0, 3).map((s) => `${s.date} ₹${s.amount}`).join(', ');
    const more = fuzzySkipped.length > 3 ? ` and ${fuzzySkipped.length - 3} more` : '';
    warnings.push(
      `${fuzzyDuplicatesSkipped} row${fuzzyDuplicatesSkipped === 1 ? '' : 's'} matched an `
      + `existing transaction already imported from a different file or account link `
      + `(${sample}${more}) and ${fuzzyDuplicatesSkipped === 1 ? 'was' : 'were'} skipped `
      + 'as a likely duplicate.',
    );
  }
  if (fuzzyCandidatesTruncated) {
    warnings.push(
      'The duplicate check was limited to the first '
      + `${FUZZY_CANDIDATE_LIMIT} matching existing transactions — for a very large `
      + 'account history, some duplicates may not have been caught.',
    );
  }
  for (const kept of statementBalancesKept) {
    warnings.push(
      `${kept.bankName}'s balance on ${formatISTDate(kept.statementBalanceDate)} stays at the `
      + `${formatINR(Number(kept.statementBalance))} you entered from a statement: rows dated on or before that day `
      + 'were already part of it, so its opening balance was adjusted instead.',
    );
  }
  if (supersededByAnchorCount > 0) {
    warnings.push(
      `${supersededByAnchorCount} row${supersededByAnchorCount === 1 ? '' : 's'} dated on or `
      + `before an account's opening-balance date ${supersededByAnchorCount === 1 ? 'was' : 'were'} `
      + 'imported for the record but excluded from the balance calculation.',
    );
  }
  return warnings;
}

/**
 * Dry-run preview of a parsed statement. Performs zero database writes and mirrors
 * `persistParsedStatement`'s exact deduplication, linked-CASH category stripping,
 * synthetic cash-leg counting, and opening/statement balance anchor rules.
 */
export async function previewParsedStatement(args: PreviewArgs) {
  const { accountId } = args;
  const plan = await planStatementImport(args);

  const categorizedBy = { rule: 0, memory: 0 };
  let tagsLearned = 0;
  let cashLegsToCreate = 0;
  let supersededOnLinked = 0;
  let supersededOnCash = 0;
  let linkedHitsStatementBalance = false;
  let cashHitsStatementBalance = false;

  const linkedStmtCutoff = anchorCutoff(plan.linkedAccountStatementNote?.statementBalanceDate ?? null);
  const cashStmtCutoff = anchorCutoff(plan.cashAccountStatementNote?.statementBalanceDate ?? null);

  const rows: PreviewRow[] = [];

  for (const { tx: t, status } of plan.plannedRows) {
    const isCashRow = t.paymentMode === PaymentMode.CASH;
    const isLinkedCash = Boolean(accountId) && isCashRow;
    const isUnlinkedCash = !accountId && isCashRow;
    const normalRowCutoff = isUnlinkedCash ? plan.cashAnchorCutoff : plan.linkedAccountAnchorCutoff;
    const rowKeptByStatement = isUnlinkedCash
      ? (cashStmtCutoff !== null && t.date <= cashStmtCutoff)
      : (Boolean(accountId) && linkedStmtCutoff !== null && t.date <= linkedStmtCutoff);
    const normalRowSuperseded = status === 'new'
      && !rowKeptByStatement
      && normalRowCutoff !== null
      && t.date <= normalRowCutoff;

    if (status === 'new') {
      if (normalRowSuperseded) {
        if (accountId) supersededOnLinked += 1;
        else supersededOnCash += 1;
      }
      if (accountId && linkedStmtCutoff !== null && t.date <= linkedStmtCutoff) {
        linkedHitsStatementBalance = true;
      }
      if (isCashRow && cashStmtCutoff !== null && t.date <= cashStmtCutoff) {
        cashHitsStatementBalance = true;
      }
      if (isLinkedCash) {
        cashLegsToCreate += 1;
        if (plan.cashAnchorCutoff !== null && t.date <= plan.cashAnchorCutoff) {
          supersededOnCash += 1;
        }
      } else {
        if (t.categoryId && t.categorySource) categorizedBy[t.categorySource] += 1;
        if (t.learnedTags?.length) tagsLearned += 1;
      }
    }

    if (rows.length < PREVIEW_ROW_LIMIT) {
      rows.push({
        date: t.date.toISOString(),
        description: t.description,
        amount: t.amount,
        type: t.type,
        paymentMode: t.paymentMode ?? null,
        // Linked-CASH rows become transfer pairs; transfers are never categorized.
        categoryId: isLinkedCash ? null : (t.categoryId ?? null),
        categorySource: isLinkedCash ? null : (t.categorySource ?? null),
        status,
        isCashTransfer: isLinkedCash,
        supersededByAnchor: normalRowSuperseded,
      });
    }
  }

  const statementBalancesKept: StatementBalanceNote[] = [];
  if (linkedHitsStatementBalance && plan.linkedAccountStatementNote) {
    statementBalancesKept.push(plan.linkedAccountStatementNote);
  }
  if (cashHitsStatementBalance && plan.cashAccountStatementNote) {
    statementBalancesKept.push(plan.cashAccountStatementNote);
  }

  const keptIds = new Set(statementBalancesKept.map((k) => k.accountId));
  const supersededByAnchorCount = (accountId && keptIds.has(accountId) ? 0 : supersededOnLinked)
    + (plan.cashAccountId && keptIds.has(plan.cashAccountId) ? 0 : supersededOnCash);

  const warnings = buildImportWarnings({
    fuzzyDuplicatesSkipped: plan.fuzzyDuplicatesSkipped,
    fuzzySkipped: plan.fuzzySkipped,
    fuzzyCandidatesTruncated: plan.fuzzyCandidatesTruncated,
    statementBalancesKept,
    supersededByAnchorCount,
  });

  return {
    willImport: plan.toCreate.length,
    duplicatesSkipped: plan.duplicatesSkipped,
    fuzzyDuplicatesSkipped: plan.fuzzyDuplicatesSkipped,
    cashLegsToCreate,
    supersededByAnchorCount,
    categorizedBy,
    tagsLearned,
    dateRange: plan.dateRange,
    statementEnd: plan.statementEnd,
    warnings,
    rows,
    rowsTruncated: plan.plannedRows.length > PREVIEW_ROW_LIMIT,
  };
}

export async function persistParsedStatement(args: PersistArgs) {
  const { ownerUserId, accountId, bank, rowCount, transactions, filename } = args;
  const plan = await planStatementImport({ ownerUserId, accountId, transactions });
  const {
    toCreate,
    duplicatesSkipped,
    fuzzyDuplicatesSkipped,
    fuzzySkipped,
    fuzzyCandidatesTruncated,
    dateRange,
    statementEnd,
    cashAccountId,
  } = plan;
  let { linkedAccountAnchorCutoff, cashAnchorCutoff } = plan;

  // A fuzzy skip means a genuine-looking transaction was silently NOT created. If the
  // matcher is ever wrong, this is the only forensic trail — a bare count in a warning
  // is not enough to diagnose or recover from a bad match after the fact. `matchedId`
  // is enough to look up the full row in the DB, so the narration itself is truncated
  // here rather than logged in full.
  for (const s of fuzzySkipped.slice(0, FUZZY_LOG_LIMIT)) {
    console.info('[import] fuzzy duplicate skipped', {
      ownerUserId,
      date: s.date,
      amount: s.amount,
      matchedId: s.matchedId,
      descriptionPreview: s.description.slice(0, 40),
    });
  }

  // Counted only for rows actually inserted with their category kept, so a re-import
  // (all duplicates) or a linked-cash transfer leg never inflates "categorized by rules".
  const categorizedBy = { rule: 0, memory: 0 };
  let tagsLearned = 0;
  let syntheticCashLegsCreated = 0;
  // Counted per account, because an account whose balance was set from a statement has
  // its opening balance re-derived at the end and supersedes nothing after all.
  let supersededOnLinked = 0;
  let supersededOnCash = 0;
  let statementBalancesKept: StatementBalanceKept[] = [];
  const cashDeltas: number[] = [];
  const linkedAccountSupersededHashes = new Set<string>();
  const imported = toCreate.length;
  let importRecord!: Awaited<ReturnType<typeof prisma.bankStatementImport.create>>;

  try {
    // Explicit timeout. Prisma's interactive-transaction default is 5s, and this is the
    // only $transaction in the repo that iterates an unbounded, user-supplied collection.
    await prisma.$transaction(async (tx) => {
      // Written first, inside the transaction, so every row below can carry its id: that
      // link is what lets the whole import be undone as one batch later. `imported`
      // counts STATEMENT rows (toCreate), so `imported + duplicatesSkipped === rowCount`
      // stays a true invariant the UI relies on; synthetic cash legs are reported apart.
      importRecord = await tx.bankStatementImport.create({
        data: {
          userId: ownerUserId,
          bankAccountId: accountId ?? null,
          bankName: bank,
          rowCount,
          importedCount: imported,
          duplicatesSkipped,
          errorsCount: 0,
          filename: sanitizeFilename(filename),
        },
      });
      const importId = importRecord.id;

      // Lock both accounts this import can move, then re-read their anchors under the
      // lock: the reads above ran outside any transaction, so an opening balance set in
      // the meantime would otherwise be missed.
      const lockedIds = [accountId, cashAccountId].filter((id): id is string => Boolean(id));
      if (lockedIds.length > 0) {
        await lockAccountsForBalanceWrite(tx, lockedIds);
        const lockedAnchors = await tx.bankAccount.findMany({
          where: { id: { in: lockedIds } },
          select: { id: true, openingBalanceDate: true },
        });
        const anchorOf = (id: string | null) => lockedAnchors.find((a) => a.id === id)?.openingBalanceDate ?? null;
        if (accountId) linkedAccountAnchorCutoff = anchorCutoff(anchorOf(accountId));
        if (cashAccountId) cashAnchorCutoff = anchorCutoff(anchorOf(cashAccountId));
      }

      // Resolved once per import, not per row — same idempotent helper createTransaction
      // and recurringService use. Only looked up when at least one row needs it.
      const anyCashRows = toCreate.some((t) => t.paymentMode === PaymentMode.CASH);
      const cashAccount = anyCashRows ? await ensureCashAccount(tx, ownerUserId) : null;

      const normalRows: Prisma.TransactionCreateManyInput[] = [];
      const syntheticRows: Prisma.TransactionCreateManyInput[] = [];

      for (const t of toCreate) {
        const isCashRow = cashAccount !== null && t.paymentMode === PaymentMode.CASH;
        const pairId = isCashRow && accountId ? crypto.randomUUID() : undefined;

        const normalRowCutoff = isCashRow && !accountId ? cashAnchorCutoff : linkedAccountAnchorCutoff;
        const normalRowSuperseded = normalRowCutoff !== null && t.date <= normalRowCutoff;
        if (normalRowSuperseded) {
          if (accountId) {
            supersededOnLinked += 1;
            linkedAccountSupersededHashes.add(t.hash);
          } else {
            supersededOnCash += 1;
          }
        }

        if (isCashRow && !accountId && !normalRowSuperseded) {
          cashDeltas.push(round2(t.type === 'INCOME' ? t.amount : -t.amount));
        }

        if (!pairId && t.categoryId && t.categorySource) categorizedBy[t.categorySource] += 1;
        // Counted like categories: a transfer leg is reported as a transfer, not as a tagged row.
        if (!pairId && t.learnedTags?.length) tagsLearned += 1;
        normalRows.push({
          userId: ownerUserId,
          bankAccountId: isCashRow && !accountId ? cashAccount!.id : (accountId ?? null),
          amount: t.amount,
          type: t.type,
          // A linked-CASH row is half of a transfer pair, and transfers are never
          // categorized (same rule as createTransaction/updateTransaction).
          categoryId: pairId ? null : (t.categoryId ?? null),
          description: t.description,
          remark: t.remark ?? null,
          date: t.date,
          paymentMode: t.paymentMode ?? null,
          tags: t.tags ?? [],
          // What the app filled in, so it does not vote for itself next time.
          learnedTags: t.learnedTags ?? [],
          categoryLearned: !pairId && !!t.categoryId && t.categorySource === 'memory',
          balanceImpactApplied: true,
          balanceSupersededByAnchor: normalRowSuperseded,
          importHash: t.hash,
          importId,
          transferPairId: pairId,
        });

        if (isCashRow && accountId) {
          const syntheticType = t.type === 'INCOME' ? 'EXPENSE' : 'INCOME';
          const syntheticHash = crypto.createHash('sha256').update(`${t.hash}|cash-leg`).digest('hex');
          const syntheticSuperseded = cashAnchorCutoff !== null && t.date <= cashAnchorCutoff;
          if (syntheticSuperseded) supersededOnCash += 1;
          syntheticRows.push({
            userId: ownerUserId,
            bankAccountId: cashAccount!.id,
            amount: t.amount,
            type: syntheticType,
            categoryId: null,
            description: t.description,
            date: t.date,
            paymentMode: PaymentMode.CASH,
            balanceImpactApplied: true,
            balanceSupersededByAnchor: syntheticSuperseded,
            importHash: syntheticHash,
            importId,
            transferPairId: pairId,
          });
          if (!syntheticSuperseded) {
            cashDeltas.push(round2(syntheticType === 'INCOME' ? t.amount : -t.amount));
          }
        }
      }

      const allRows = [...normalRows, ...syntheticRows];
      if (allRows.length > 0) await tx.transaction.createMany({ data: allRows });
      syntheticCashLegsCreated = syntheticRows.length;

      if (accountId && toCreate.length > 0) {
        const netDelta = round2(
          toCreate.reduce(
            (sum, t) => (
              linkedAccountSupersededHashes.has(t.hash)
                ? sum
                : sum + round2(t.type === 'INCOME' ? t.amount : -t.amount)
            ),
            0,
          ),
        );
        if (netDelta !== 0) {
          await tx.bankAccount.update({
            where: { id: accountId },
            data: { currentBalance: { increment: netDelta } },
          });
        }
      }

      if (cashAccount) {
        const cashNetDelta = round2(cashDeltas.reduce((sum, d) => sum + d, 0));
        if (cashNetDelta !== 0) {
          await tx.bankAccount.update({
            where: { id: cashAccount.id },
            data: { currentBalance: { increment: cashNetDelta } },
          });
        }
      }

      statementBalancesKept = await reapplyStatementBalances(
        tx,
        allRows.map((row) => ({ accountId: row.bankAccountId, date: new Date(row.date) })),
      );
    }, { timeout: 30_000, maxWait: 10_000 });
  } catch (err) {
    console.error('[import] batch insert failed', {
      ownerUserId,
      accountId: accountId ?? null,
      rowCount: toCreate.length,
      err,
    });
    const timedOut = (err as { code?: string } | null)?.code === 'P2028';
    throw new AppError(
      timedOut
        ? 'Import timed out — no transactions were saved. Try splitting the statement into smaller date ranges.'
        : 'Import failed — no transactions were saved. Please try again.',
      500,
      'IMPORT_FAILED',
      true,
    );
  }

  const keptIds = new Set(statementBalancesKept.map((k) => k.accountId));
  const supersededByAnchorCount = (accountId && keptIds.has(accountId) ? 0 : supersededOnLinked)
    + (cashAccountId && keptIds.has(cashAccountId) ? 0 : supersededOnCash);

  const warnings = buildImportWarnings({
    fuzzyDuplicatesSkipped,
    fuzzySkipped,
    fuzzyCandidatesTruncated,
    statementBalancesKept,
    supersededByAnchorCount,
  });

  return {
    imported,
    duplicatesSkipped,
    fuzzyDuplicatesSkipped,
    supersededByAnchorCount,
    cashLegsCreated: syntheticCashLegsCreated,
    categorizedBy,
    tagsLearned,
    dateRange,
    statementEnd,
    importRecord,
    warnings,
  };
}
