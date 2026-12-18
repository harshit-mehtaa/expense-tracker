import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess, sendCreated, sendNoContent, sendPaginated } from '../utils/response';
import { requireAuth } from '../middleware/auth';
import { getCurrentFY, isValidFY } from '../utils/financialYear';
import * as transactionService from '../services/transactionService';
import * as transactionInsightsService from '../services/transactionInsightsService';
import { AppError } from '../utils/AppError';
import { prisma } from '../config/prisma';
import { recordAuditLog } from '../services/auditService';
import { resolveTargetUserId, resolveWriteUserId } from '../utils/resolveTargetUserId';
import { PAYMENT_MODE } from '../constants/paymentModes';
import { ASSET_LINKS, ASSET_LINK_KINDS } from '../utils/transactionLinks';
import { TAGS } from '../constants/tags';
import { suggestForNewTransaction, suggestLinksForTransaction } from '../services/merchantHabitsService';
import {
  commaList, optionalQuery, optionalQueryCuid, optionalQueryDate, optionalQueryFY, optionalQueryInt,
  optionalQueryNumber, optionalQueryString,
} from '../utils/querySchemas';

const CUID_RE = /^[a-z0-9]{20,30}$/i;

const router = Router();
router.use(requireAuth);

const assetLinkSchema = z.object({
  kind: z.enum(ASSET_LINK_KINDS),
  id: z.string().cuid(),
});

const createTransactionSchema = z.object({
  bankAccountId: z.string().cuid().optional(),
  categoryId: z.string().cuid().optional(),
  amount: z.number().positive('Amount must be positive'),
  type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
  paymentMode: PAYMENT_MODE.optional(),
  upiIdUsed: z.string().optional(),
  description: z.string().min(1).max(500),
  remark: z.string().max(1000).optional().nullable(),
  date: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  tags: TAGS.default([]),
  // Which of the above the add dialog filled from history and the user left untouched.
  learnedTags: TAGS.optional(),
  categoryLearned: z.boolean().optional(),
  isRecurring: z.boolean().default(false),
  gstAmount: z.number().nonnegative().optional(),
  transferToAccountId: z.string().cuid().optional(), // Double-entry destination for TRANSFER type
  untrackedAccount: z.boolean().optional(), // One-sided transfer to/from an untracked account
  transferExternalAccount: z.string().trim().max(120).optional().nullable(), // Optional external account name
  loanId: z.string().cuid().optional(), // Linked loan for EMI/payment tracking
  insurancePolicyId: z.string().cuid().optional(), // Linked insurance premium payment
  subscriptionId: z.string().cuid().optional(), // Linked subscription charge
  refundForTransactionId: z.string().cuid().optional(), // Linked refund for original expense
  assetLink: assetLinkSchema.optional(), // Linked holding (EXPENSE = invested, INCOME = capital returned)
}).superRefine((d, ctx) => {
  const hasExternal = Boolean(d.transferExternalAccount);
  if (d.type === 'TRANSFER') {
    if (d.untrackedAccount) {
      const hasFrom = Boolean(d.bankAccountId);
      const hasTo = Boolean(d.transferToAccountId);
      if (hasFrom === hasTo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'One-sided transfer requires either bankAccountId or transferToAccountId, not both',
          path: [hasFrom ? 'transferToAccountId' : 'bankAccountId'],
        });
      }
    } else {
      if (!d.transferToAccountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'transferToAccountId is required for TRANSFER transactions',
          path: ['transferToAccountId'],
        });
      }
      if (hasExternal) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'transferExternalAccount requires untrackedAccount: true',
          path: ['transferExternalAccount'],
        });
      }
    }
  } else {
    if (d.untrackedAccount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'untrackedAccount is only valid for TRANSFER transactions',
        path: ['untrackedAccount'],
      });
    }
    if (hasExternal) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'transferExternalAccount is only valid for TRANSFER transactions',
        path: ['transferExternalAccount'],
      });
    }
  }
});

const TRANSACTION_TYPE = z.enum(['INCOME', 'EXPENSE', 'TRANSFER']);

/** Filters shared by the list and the CSV export. */
const transactionFilterQuery = z.object({
  fy: optionalQueryFY(),
  bankAccountId: optionalQueryCuid(),
  categoryId: commaList(z.string().cuid()),
  type: commaList(TRANSACTION_TYPE),
  paymentMode: commaList(PAYMENT_MODE),
  startDate: optionalQueryDate(),
  endDate: optionalQueryDate(),
});

const listTransactionsQuery = transactionFilterQuery.extend({
  search: optionalQueryString(), // free text: the command palette does not bound it
  minAmount: optionalQueryNumber(),
  maxAmount: optionalQueryNumber(),
  cursor: optionalQueryCuid(),
  // No max: pagination.ts caps at 100 by contract.
  limit: optionalQueryInt(1),
  sort: optionalQuery(z.string().regex(/^(date|amount):(asc|desc)$/, 'Expected date|amount:asc|desc')),
  // "Needs a category": only `true` means anything, so any other value is a typo worth a 422.
  uncategorized: optionalQuery(z.literal('true')).transform((v) => (v ? true : undefined)),
  // A Reports "Linked payments" drill-down: the rows paying one loan, SIP, policy,
  // subscription or holding (investment, deposit, gold, property).
  loanId: optionalQueryCuid(),
  sipId: optionalQueryCuid(),
  insurancePolicyId: optionalQueryCuid(),
  subscriptionId: optionalQueryCuid(),
  investmentId: optionalQueryCuid(),
  fixedDepositId: optionalQueryCuid(),
  recurringDepositId: optionalQueryCuid(),
  goldHoldingId: optionalQueryCuid(),
  realEstateId: optionalQueryCuid(),
  advanceTaxFy: optionalQueryFY(),
  // The refund pickers: only rows that side of a refund link can take.
  refundable: optionalQuery(z.enum(['original', 'refund'])),
});

/**
 * Whose rows the list (and its summary) shows: a member their own; an admin one
 * member's, by ?targetUserId= or ?userId=, or with neither the whole family's.
 */
async function resolveListUserId(req: Request): Promise<string | undefined> {
  if (req.user!.role !== 'ADMIN') return req.user!.userId;
  const rawTarget = (req.query.targetUserId as string) || (req.query.userId as string);
  if (!rawTarget) return undefined;
  if (!CUID_RE.test(rawTarget)) throw AppError.badRequest('Invalid targetUserId format');
  const target = await prisma.user.findFirst({ where: { id: rawTarget, deletedAt: null } });
  if (!target) throw AppError.notFound('User');
  return rawTarget;
}

/** The filters the list and its summary share (everything but paging). */
function listFilters(q: z.infer<typeof listTransactionsQuery>): transactionService.TransactionFilters {
  return {
    bankAccountId: q.bankAccountId,
    categoryIds: q.categoryId,
    types: q.type,
    paymentModes: q.paymentMode,
    startDate: q.startDate,
    endDate: q.endDate,
    fy: q.fy,
    search: q.search,
    minAmount: q.minAmount,
    maxAmount: q.maxAmount,
    uncategorized: q.uncategorized,
    loanId: q.loanId,
    sipId: q.sipId,
    insurancePolicyId: q.insurancePolicyId,
    subscriptionId: q.subscriptionId,
    investmentId: q.investmentId,
    fixedDepositId: q.fixedDepositId,
    recurringDepositId: q.recurringDepositId,
    goldHoldingId: q.goldHoldingId,
    realEstateId: q.realEstateId,
    advanceTaxFy: q.advanceTaxFy,
    refundable: q.refundable,
  };
}

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const effectiveUserId = await resolveListUserId(req);
    const q = listTransactionsQuery.parse(req.query);
    const { items, meta } = await transactionService.getTransactions(
      req.user!.userId,
      req.user!.role,
      {
        ...listFilters(q),
        userId: effectiveUserId,
        cursor: q.cursor,
        limit: q.limit,
        sort: q.sort,
      },
    );
    sendPaginated(res, items, meta);
  }),
);

// Totals for the list as filtered: the same query as GET /, minus paging.
// Declared before GET /:id, which would otherwise take "summary" as an id.
router.get(
  '/summary',
  asyncHandler(async (req: Request, res: Response) => {
    const effectiveUserId = await resolveListUserId(req);
    const q = listTransactionsQuery.parse(req.query);
    const summary = await transactionInsightsService.getTransactionSummary(
      req.user!.userId,
      req.user!.role,
      { ...listFilters(q), userId: effectiveUserId },
    );
    sendSuccess(res, summary);
  }),
);

// What to fill in on a transaction being added by hand: the category (a rule first, else
// learned), plus the payment mode and tags this merchant usually gets. For the owner the
// transaction is being added for (an admin may add for a family member), like POST /.
// Declared before GET /:id, which would otherwise take "suggest" as an id.
const suggestQuerySchema = z.object({
  description: z.string().trim().min(1).max(500),
  type: z.enum(['INCOME', 'EXPENSE']),
});
router.get(
  '/suggest',
  asyncHandler(async (req: Request, res: Response) => {
    const q = suggestQuerySchema.parse(req.query);
    const ownerUserId = await resolveWriteUserId(req);
    sendSuccess(res, await suggestForNewTransaction(ownerUserId, q));
  }),
);

// GET /export must be declared before GET /:id — "export" is not a valid CUID cursor value
router.get(
  '/export',
  asyncHandler(async (req: Request, res: Response) => {
    const q = transactionFilterQuery.parse(req.query);
    const fy = q.fy ?? getCurrentFY();
    const targetUserId = await resolveTargetUserId(req);
    const effectiveUserId = req.user!.role === 'ADMIN' ? targetUserId : req.user!.userId;
    const rows = await transactionService.getAllTransactionsForExport(
      req.user!.userId,
      req.user!.role,
      {
        userId: effectiveUserId,
        fy: q.fy,
        startDate: q.startDate,
        endDate: q.endDate,
        types: q.type,
        categoryIds: q.categoryId,
        paymentModes: q.paymentMode,
        bankAccountId: q.bankAccountId,
      },
    );
    // A download of financial data is never invisible: how many rows and whose, not the rows.
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'EXPORT',
      entityType: 'Transaction',
      entityId: 'export',
      newValue: { rows: rows.length, fy, ...(effectiveUserId ? { userId: effectiveUserId } : {}) },
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="transactions-${fy}.csv"`);
    res.send(transactionService.buildCsv(rows));
  }),
);

// What the same owner has paid this transaction's merchant over the last year.
router.get(
  '/:id/payee-history',
  asyncHandler(async (req: Request, res: Response) => {
    const history = await transactionInsightsService.getPayeeHistory(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    sendSuccess(res, history);
  }),
);

// How many payments and recurring rules are linked to one holding: its delete confirmation
// warns they will lose their link. Registered before GET '/:id', which would otherwise take it.
router.get(
  '/asset-link-count',
  asyncHandler(async (req: Request, res: Response) => {
    const { kind, id } = assetLinkSchema.parse(req.query);
    const counts = await transactionService.countAssetLinkedPayments(kind, id, req.user!.userId, req.user!.role);
    sendSuccess(res, counts);
  }),
);

// Holdings the bulk link picker offers for the caller's scope (member's own, one member
// for an admin, or Everyone). Registered before GET '/:id', which would otherwise take it.
router.get(
  '/asset-link-options',
  asyncHandler(async (req: Request, res: Response) => {
    const targetUserId = await resolveTargetUserId(req);
    const effectiveUserId = req.user!.role === 'ADMIN' ? targetUserId : req.user!.userId;
    sendSuccess(res, await transactionService.listAssetLinkOptions(effectiveUserId, req.user!.role));
  }),
);

router.get(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const tx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    sendSuccess(res, tx);
  }),
);

router.post(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const body = createTransactionSchema.parse(req.body);
    const ownerUserId = await resolveWriteUserId(req);
    const tx = await transactionService.createTransaction(ownerUserId, body);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'CREATE',
      entityType: 'Transaction',
      entityId: tx.id,
      newValue: tx,
    });
    sendCreated(res, tx, 'Transaction created');
  }),
);

const updateTransactionSchema = z.object({
  description: z.string().min(1).max(500).optional(),
  remark: z.string().max(1000).optional().nullable(),
  amount: z.number().positive().optional(),
  type: z.enum(['INCOME', 'EXPENSE']).optional(), // TRANSFER edits are not supported
  date: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  paymentMode: PAYMENT_MODE.optional(),
  categoryId: z.string().cuid().optional().nullable(),
  tags: TAGS.optional(),
  gstAmount: z.number().nonnegative().optional(),
  /** Sent by the Edit dialog: saving it confirms the row's learned category and tags. */
  confirmLearned: z.boolean().optional(),
});

const convertToTransferSchema = z.object({
  transferToAccountId: z.string().cuid().optional(),
  transferFromAccountId: z.string().cuid().optional(),
  counterpartTransactionId: z.string().cuid().optional(),
  adjustDestinationBalance: z.boolean().default(false),
  adjustSourceBalance: z.boolean().default(false),
  untrackedAccount: z.boolean().optional(),
  transferExternalAccount: z.string().trim().max(120).optional().nullable(),
}).superRefine((d, ctx) => {
  if (d.untrackedAccount) {
    if (d.transferToAccountId || d.transferFromAccountId || d.counterpartTransactionId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Untracked transfer cannot specify a tracked counterparty account or counterpart transaction',
        path: ['untrackedAccount'],
      });
    }
    if (d.adjustDestinationBalance || d.adjustSourceBalance) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Untracked transfer cannot adjust a counterparty balance',
        path: ['untrackedAccount'],
      });
    }
  } else if (d.transferExternalAccount) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'transferExternalAccount requires untrackedAccount: true',
      path: ['transferExternalAccount'],
    });
  }
});

const convertToSIPSchema = z.object({
  sipId: z.string().cuid(),
  units: z.number().positive().optional(),
  nav: z.number().positive().optional(),
}).refine(
  (d) => (d.units === undefined && d.nav === undefined) || (d.units !== undefined && d.nav !== undefined),
  { message: 'units and nav must be provided together', path: ['units'] },
);

const policyLinkSchema = z.object({
  insurancePolicyId: z.string().cuid(),
});

const loanLinkSchema = z.object({
  loanId: z.string().cuid(),
});

const bulkLoanLinkSchema = z.object({
  ids: z.array(z.string().cuid()).min(1).max(500),
  loanId: z.string().cuid(),
});

const bulkAssetLinkSchema = z.object({
  ids: z.array(z.string().cuid()).min(1).max(500),
  kind: z.enum(ASSET_LINK_KINDS),
  id: z.string().cuid(),
});

const refundLinkSchema = z.object({
  refundForTransactionId: z.string().cuid(),
});

const advanceTaxLinkSchema = z.object({
  fy: z.string().refine(isValidFY, 'Invalid financial year (expected YYYY-YY)'),
});

// Bulk "Set account": rows with no account (an unlinked statement import) go into one.
const assignAccountSchema = z.object({
  ids: z.array(z.string().cuid()).min(1).max(500),
  bankAccountId: z.string().cuid(),
});

router.post(
  '/bulk/assign-account',
  asyncHandler(async (req: Request, res: Response) => {
    const { ids, bankAccountId } = assignAccountSchema.parse(req.body);
    const result = await transactionService.assignAccountToTransactions(
      ids,
      bankAccountId,
      req.user!.userId,
      req.user!.role,
    );
    // One entry per batch (not per row): the account it went into, and what moved.
    // Nothing moved, nothing to record.
    if (result.assigned > 0) {
      await recordAuditLog({
        performedByUserId: req.user!.userId,
        action: 'ASSIGN_TRANSACTIONS',
        entityType: 'BankAccount',
        entityId: bankAccountId,
        newValue: { transactionIds: ids, ...result },
      });
    }
    sendSuccess(res, result, 'Account set');
  }),
);

router.post(
  '/bulk/loan-link',
  asyncHandler(async (req: Request, res: Response) => {
    const { ids, loanId } = bulkLoanLinkSchema.parse(req.body);
    const result = await transactionService.linkTransactionsToLoan(ids, loanId, req.user!.userId, req.user!.role);
    // One entry per batch, under the loan: which rows were asked for and what happened.
    if (result.linked > 0) {
      await recordAuditLog({
        performedByUserId: req.user!.userId,
        action: 'LINK_TRANSACTIONS',
        entityType: 'Loan',
        entityId: loanId,
        newValue: { transactionIds: ids, ...result },
      });
    }
    sendSuccess(res, result, 'Linked to loan');
  }),
);

router.post(
  '/bulk/asset-link',
  asyncHandler(async (req: Request, res: Response) => {
    const { ids, kind, id } = bulkAssetLinkSchema.parse(req.body);
    const result = await transactionService.linkTransactionsToAsset(ids, { kind, id }, req.user!.userId, req.user!.role);
    // One entry per batch, under the holding: which rows were asked for and what happened.
    if (result.linked > 0) {
      await recordAuditLog({
        performedByUserId: req.user!.userId,
        action: 'LINK_TRANSACTIONS',
        entityType: ASSET_LINKS[kind].entityType,
        entityId: id,
        newValue: { transactionIds: ids, kind, ...result },
      });
    }
    sendSuccess(res, result, 'Linked to investment');
  }),
);

router.put(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const body = updateTransactionSchema.parse(req.body);
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.updateTransaction(
      req.params.id,
      req.user!.userId,
      req.user!.role,
      body,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Transaction updated');
  }),
);

router.post(
  '/:id/convert-to-transfer',
  asyncHandler(async (req: Request, res: Response) => {
    const body = convertToTransferSchema.parse(req.body);
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.convertTransactionToTransfer(
      req.params.id,
      req.user!.userId,
      req.user!.role,
      body,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Transaction marked as transfer');
  }),
);

router.delete(
  '/:id/transfer-link',
  asyncHandler(async (req: Request, res: Response) => {
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.unmarkOneSidedTransfer(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Transfer mark removed');
  }),
);

// What the transfer / SIP / policy dialogs should offer first for this row, learned
// from the owner's history with the merchant. Same access rule as reading the row.
router.get(
  '/:id/suggestion',
  asyncHandler(async (req: Request, res: Response) => {
    const tx = await transactionService.getTransactionById(req.params.id, req.user!.userId, req.user!.role);
    sendSuccess(res, await suggestLinksForTransaction(tx));
  }),
);

router.get(
  '/:id/transfer-counterpart-candidates',
  asyncHandler(async (req: Request, res: Response) => {
    const bankAccountId = z.string().cuid().parse(req.query.bankAccountId);
    const candidates = await transactionService.getTransferCounterpartCandidates(
      req.params.id,
      req.user!.userId,
      req.user!.role,
      bankAccountId,
    );
    sendSuccess(res, candidates);
  }),
);

router.post(
  '/:id/convert-to-sip',
  asyncHandler(async (req: Request, res: Response) => {
    const body = convertToSIPSchema.parse(req.body);
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.convertTransactionToSIP(
      req.params.id,
      req.user!.userId,
      req.user!.role,
      body,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Transaction marked as SIP');
  }),
);

router.put(
  '/:id/sip-link',
  asyncHandler(async (req: Request, res: Response) => {
    const body = convertToSIPSchema.parse(req.body);
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.updateTransactionSIPLink(
      req.params.id,
      req.user!.userId,
      req.user!.role,
      body,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'SIP link updated');
  }),
);

router.delete(
  '/:id/sip-link',
  asyncHandler(async (req: Request, res: Response) => {
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.removeTransactionSIPLink(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'SIP link removed');
  }),
);

router.put(
  '/:id/policy-link',
  asyncHandler(async (req: Request, res: Response) => {
    const body = policyLinkSchema.parse(req.body);
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.updateTransactionInsurancePolicyLink(
      req.params.id,
      req.user!.userId,
      req.user!.role,
      body,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Policy link updated');
  }),
);

router.delete(
  '/:id/policy-link',
  asyncHandler(async (req: Request, res: Response) => {
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.removeTransactionInsurancePolicyLink(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Policy link removed');
  }),
);

router.put(
  '/:id/loan-link',
  asyncHandler(async (req: Request, res: Response) => {
    const body = loanLinkSchema.parse(req.body);
    const oldTx = await transactionService.getTransactionById(req.params.id, req.user!.userId, req.user!.role);
    const tx = await transactionService.updateTransactionLoanLink(req.params.id, req.user!.userId, req.user!.role, body);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Loan link updated');
  }),
);

router.delete(
  '/:id/loan-link',
  asyncHandler(async (req: Request, res: Response) => {
    const oldTx = await transactionService.getTransactionById(req.params.id, req.user!.userId, req.user!.role);
    const tx = await transactionService.removeTransactionLoanLink(req.params.id, req.user!.userId, req.user!.role);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Loan link removed');
  }),
);

// The holdings this row can be linked to (its owner's), by kind. Same access rule as reading the row.
router.get(
  '/:id/asset-link-options',
  asyncHandler(async (req: Request, res: Response) => {
    sendSuccess(res, await transactionService.getAssetLinkOptions(req.params.id, req.user!.userId, req.user!.role));
  }),
);

router.put(
  '/:id/asset-link',
  asyncHandler(async (req: Request, res: Response) => {
    const body = assetLinkSchema.parse(req.body);
    const oldTx = await transactionService.getTransactionById(req.params.id, req.user!.userId, req.user!.role);
    const tx = await transactionService.updateTransactionAssetLink(req.params.id, req.user!.userId, req.user!.role, body);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Investment link updated');
  }),
);

router.delete(
  '/:id/asset-link',
  asyncHandler(async (req: Request, res: Response) => {
    const oldTx = await transactionService.getTransactionById(req.params.id, req.user!.userId, req.user!.role);
    const tx = await transactionService.removeTransactionAssetLink(req.params.id, req.user!.userId, req.user!.role);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Investment link removed');
  }),
);

router.put(
  '/:id/advance-tax-link',
  asyncHandler(async (req: Request, res: Response) => {
    const body = advanceTaxLinkSchema.parse(req.body);
    const oldTx = await transactionService.getTransactionById(req.params.id, req.user!.userId, req.user!.role);
    const tx = await transactionService.updateTransactionAdvanceTaxLink(req.params.id, req.user!.userId, req.user!.role, body);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Advance tax link updated');
  }),
);

router.delete(
  '/:id/advance-tax-link',
  asyncHandler(async (req: Request, res: Response) => {
    const oldTx = await transactionService.getTransactionById(req.params.id, req.user!.userId, req.user!.role);
    const tx = await transactionService.removeTransactionAdvanceTaxLink(req.params.id, req.user!.userId, req.user!.role);
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Advance tax link removed');
  }),
);

router.put(
  '/:id/refund-link',
  asyncHandler(async (req: Request, res: Response) => {
    const body = refundLinkSchema.parse(req.body);
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.updateTransactionRefundLink(
      req.params.id,
      req.user!.userId,
      req.user!.role,
      body,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Refund link updated');
  }),
);

router.delete(
  '/:id/refund-link',
  asyncHandler(async (req: Request, res: Response) => {
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.removeTransactionRefundLink(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: tx.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendSuccess(res, tx, 'Refund link removed');
  }),
);

router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const oldTx = await transactionService.getTransactionById(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    const tx = await transactionService.softDeleteTransaction(
      req.params.id,
      req.user!.userId,
      req.user!.role,
    );
    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'DELETE',
      entityType: 'Transaction',
      entityId: tx?.id ?? req.params.id,
      oldValue: oldTx,
      newValue: tx,
    });
    sendNoContent(res);
  }),
);

export default router;
