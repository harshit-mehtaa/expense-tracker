import fs from 'fs';
import { Router, type Request } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { singleFileUpload } from '../middleware/upload';
import { optionalQuery } from '../utils/querySchemas';
import { asyncHandler } from '../utils/asyncHandler';
import { sendCreated, sendSuccess } from '../utils/response';
import { AppError } from '../utils/AppError';
import { env } from '../config/env';
import { resolveWriteUserId } from '../utils/resolveTargetUserId';
import { parseCSV, parsePDF } from '../services/importService';
import { applyCategoryRules } from '../services/categoryRuleService';
import { persistParsedStatement, previewParsedStatement } from '../services/statementImportService';
import { applyMerchantMemory } from '../services/merchantMemoryService';
import { applyMerchantTags } from '../services/merchantHabitsService';
import { recordAuditLog } from '../services/auditService';
import { listRecentImports, undoStatementImport } from '../services/transactionService';

const router = Router();

// env.UPLOADS_DIR rather than a hardcoded '/app/uploads': multer({ dest }) mkdirs at
// CONSTRUCTION time and is externalized CJS, so a non-writable path makes this module
// throw on import and vi.mock('fs') cannot intercept it.
const uploadsDir = env.UPLOADS_DIR;
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const upload = multer({
  dest: uploadsDir,
  limits: {
    fileSize: 15 * 1024 * 1024, // 15MB — PDF bank statements can be larger than CSV
    // multer 2's opt-in hardening, sized to the real form: one file plus at most three
    // text fields (bankAccountId, bank, pdfPassword — Transactions.tsx import dialog).
    files: 1,
    fields: 5,
    parts: 6,
    fieldSize: 1024,
    fieldNestingDepth: 0, // no `a[b]` field names: every field is a flat string
  },
  fileFilter: (_req, file, cb) => {
    const isCSV = ['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel'].includes(file.mimetype)
      || file.originalname.endsWith('.csv');
    const isPDF = ['application/pdf', 'application/x-pdf'].includes(file.mimetype)
      || file.originalname.endsWith('.pdf');
    if (isCSV || isPDF) {
      cb(null, true);
    } else {
      cb(new AppError('Only CSV or PDF files are allowed', 400));
    }
  },
});

// Multipart text fields arrive as strings; a repeated field would arrive as an array
// and crash the parser (bankHint.toUpperCase), so shape them before use.
const importBodySchema = z.object({
  bankAccountId: optionalQuery(z.string().cuid()),
  bank: optionalQuery(z.string().trim().max(50)), // free-form hint; the parser upper-cases it
  pdfPassword: optionalQuery(z.string().max(1024)),
});

/**
 * Shared upload, temp-file cleanup, parsing, and categorization/tagging pipeline
 * used by both dry-run preview (`POST /preview`) and real import (`POST /`).
 */
async function parseAndEnrichUpload(req: Request) {
  if (!req.file) throw AppError.badRequest('No file uploaded');

  const isPDF = req.file.mimetype === 'application/pdf'
    || req.file.mimetype === 'application/x-pdf'
    || req.file.originalname.endsWith('.pdf');

  // The finally starts HERE, before resolveWriteUserId — that call throws on a bad
  // targetUserId, and multer has already written the temp file by this point, so
  // anything that throws between upload and cleanup orphans a file on the volume.
  let buffer: Buffer;
  let ownerUserId: string;
  let body: z.infer<typeof importBodySchema>;
  try {
    // Validated inside the try so a rejected body still unlinks the temp file.
    body = importBodySchema.parse(req.body);
    ownerUserId = await resolveWriteUserId(req);
    buffer = fs.readFileSync(req.file.path);
  } finally {
    // Always clean up the temp file, even if the read or the resolve fails
    try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
  }

  const { bankAccountId: accountId, bank: bankHint, pdfPassword } = body;
  const result = isPDF
    ? await parsePDF(buffer, bankHint, pdfPassword)
    : parseCSV(buffer, bankHint);

  if (result.transactions.length === 0) {
    throw AppError.badRequest(`No transactions parsed. Errors: ${result.errors.slice(0, 3).map((e) => e.message).join(', ')}`);
  }

  const categorized = await applyCategoryRules(ownerUserId, result.transactions);
  // Rules first; whatever they leave uncategorized can still take the category this
  // owner has given the same merchant before.
  // A failure here only costs the suggestions: the statement still imports.
  const remembered = await applyMerchantMemory(ownerUserId, categorized.transactions).catch((err: unknown) => {
    console.error('Merchant memory failed; importing without it:', err);
    return { transactions: categorized.transactions, appliedCount: 0 };
  });

  // And the tags the owner usually gives each merchant. Same failure policy as memory.
  const tagged = await applyMerchantTags(ownerUserId, remembered.transactions).catch((err: unknown) => {
    console.error('Merchant tags failed; importing without them:', err);
    return { transactions: remembered.transactions, appliedCount: 0 };
  });

  return {
    ownerUserId,
    accountId,
    bank: result.bank,
    rowCount: result.transactions.length,
    transactions: tagged.transactions,
    filename: req.file.originalname,
    parseErrors: result.errors.slice(0, 10),
    warnings: [...result.warnings, ...categorized.warnings],
  };
}

router.post(
  '/preview',
  requireAuth,
  singleFileUpload(upload, 'file'),
  asyncHandler(async (req, res) => {
    const parsed = await parseAndEnrichUpload(req);
    const preview = await previewParsedStatement({
      ownerUserId: parsed.ownerUserId,
      accountId: parsed.accountId,
      transactions: parsed.transactions,
    });

    sendSuccess(res, {
      bank: parsed.bank,
      total: parsed.rowCount,
      willImport: preview.willImport,
      duplicatesSkipped: preview.duplicatesSkipped,
      fuzzyDuplicatesSkipped: preview.fuzzyDuplicatesSkipped,
      cashLegsToCreate: preview.cashLegsToCreate,
      categorized: preview.categorizedBy.rule,
      rememberedCategories: preview.categorizedBy.memory,
      rememberedTags: preview.tagsLearned,
      supersededByAnchorCount: preview.supersededByAnchorCount,
      dateRange: preview.dateRange,
      statementEnd: preview.statementEnd,
      parseErrors: parsed.parseErrors,
      warnings: [...parsed.warnings, ...preview.warnings],
      rows: preview.rows,
      rowsTruncated: preview.rowsTruncated,
    });
  }),
);

router.post(
  '/',
  requireAuth,
  singleFileUpload(upload, 'file'),
  asyncHandler(async (req, res) => {
    const parsed = await parseAndEnrichUpload(req);
    const {
      imported,
      duplicatesSkipped,
      cashLegsCreated,
      categorizedBy,
      tagsLearned,
      dateRange,
      statementEnd,
      importRecord,
      warnings: persistWarnings,
    } = await persistParsedStatement({
      ownerUserId: parsed.ownerUserId,
      accountId: parsed.accountId,
      bank: parsed.bank,
      rowCount: parsed.rowCount,
      transactions: parsed.transactions,
      filename: parsed.filename,
    });

    await recordAuditLog({
      performedByUserId: req.user!.userId,
      action: 'CREATE',
      entityType: 'BankStatementImport',
      entityId: importRecord.id,
      newValue: importRecord,
    });

    sendCreated(res, {
      // Lets the result screen offer "Undo this import" straight away; `linkedCount` is
      // what undo would remove (statement rows plus any synthetic cash legs).
      importId: importRecord.id,
      linkedCount: imported + cashLegsCreated,
      bank: parsed.bank,
      total: parsed.rowCount,
      imported,
      duplicatesSkipped,
      // Inserted rows only: duplicates and transfer legs are not counted.
      categorized: categorizedBy.rule,
      rememberedCategories: categorizedBy.memory,
      rememberedTags: tagsLearned,
      // First and last date of the inserted rows; null when nothing was inserted.
      dateRange: dateRange ?? null,
      statementEnd: statementEnd ?? null,
      // Retained for API stability. Always [] now: a partial batch failure is impossible
      // ($transaction is atomic) and a total failure throws before reaching here.
      errors: [],
      parseErrors: parsed.parseErrors,
      warnings: [...parsed.warnings, ...persistWarnings],
    });
  }),
);

// The latest imports, with how many of each one's rows undo would remove.
router.get('/history', requireAuth, asyncHandler(async (req, res) => {
  sendSuccess(res, await listRecentImports(req.user!.userId, req.user!.role));
}));

// Undo a whole import: its rows are deleted as if each were deleted by hand.
router.post('/:id/undo', requireAuth, asyncHandler(async (req, res) => {
  const id = z.string().cuid().parse(req.params.id);
  const result = await undoStatementImport(id, req.user!.userId, req.user!.role);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'DELETE',
    entityType: 'BankStatementImport',
    entityId: id,
    newValue: result,
  });
  sendSuccess(res, {
    removed: result.removed,
    partnersRemoved: result.partnersRemoved,
    statementBalancesKept: result.statementBalancesKept.map((k) => ({
      bankName: k.bankName,
      statementBalance: k.statementBalance,
      statementBalanceDate: k.statementBalanceDate,
      currentBalance: k.currentBalance,
    })),
  });
}));

export default router;
