/**
 * Route integration tests for POST /api/transactions/import.
 *
 * These drive the REAL router with REAL multer and REAL multipart uploads via
 * supertest .attach(). That is only possible because env.UPLOADS_DIR points at a
 * writable temp dir (see __tests__/setup.ts) — multer({ dest }) mkdirs at construction
 * time and, being externalized CJS, cannot be intercepted by vi.mock('fs').
 *
 * This file replaces a previous version that built its own copy of the handler inline
 * and tested that copy, which had silently drifted from production.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { errorHandler } from '../../middleware/errorHandler';

// Own upload dir, not the shared one from setup.ts. Vitest runs test files in parallel
// and this suite both lists and wipes the directory, so sharing it would make these
// assertions flaky the moment another file performs a real upload.
// vi.hoisted: the vi.mock factory below is hoisted above normal const declarations.
const { UPLOAD_DIR } = vi.hoisted(() => ({
  UPLOAD_DIR: require('path').join(
    require('os').tmpdir(),
    `expense-tracker-import-routes-${process.pid}`,
  ) as string,
}));

vi.mock('../../config/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../config/env')>();
  return { ...actual, env: { ...actual.env, UPLOADS_DIR: UPLOAD_DIR } };
});

const ADMIN_USER = { userId: 'admin-id', email: 'admin@example.com', role: 'ADMIN' as const };
const MEMBER_USER = { userId: 'member-id', email: 'member@example.com', role: 'MEMBER' as const };

// ─── Module mocks (hoisted) ────────────────────────────────────────────────────

vi.mock('../../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = (req as any).__testUser ?? ADMIN_USER;
    next();
  },
}));

vi.mock('../../config/prisma', () => {
  const prisma = { user: { findFirst: vi.fn() } };
  return { default: prisma, prisma };
});

vi.mock('../../services/importService', () => ({
  parseCSV: vi.fn(),
  parsePDF: vi.fn(),
}));

vi.mock('../../services/categoryRuleService', () => ({
  applyCategoryRules: vi.fn(),
}));

vi.mock('../../services/merchantMemoryService', () => ({
  applyMerchantMemory: vi.fn(),
}));

vi.mock('../../services/merchantHabitsService', () => ({
  applyMerchantTags: vi.fn(),
}));

vi.mock('../../services/statementImportService', () => ({
  persistParsedStatement: vi.fn(),
  previewParsedStatement: vi.fn(),
}));

vi.mock('../../services/auditService', () => ({
  recordAuditLog: vi.fn(),
}));

vi.mock('../../services/transactionService', () => ({
  listRecentImports: vi.fn(),
  undoStatementImport: vi.fn(),
}));

// ─── Imports (after mocks) ─────────────────────────────────────────────────────

import importRouter from '../../routes/import';
import { prisma } from '../../config/prisma';
import { parseCSV, parsePDF } from '../../services/importService';
import { applyCategoryRules } from '../../services/categoryRuleService';
import { persistParsedStatement, previewParsedStatement } from '../../services/statementImportService';
import { applyMerchantMemory } from '../../services/merchantMemoryService';
import { applyMerchantTags } from '../../services/merchantHabitsService';
import { recordAuditLog } from '../../services/auditService';
import { listRecentImports, undoStatementImport } from '../../services/transactionService';
import { env } from '../../config/env';

const m = (fn: unknown) => fn as ReturnType<typeof vi.fn>;
const userFindFirstMock = (prisma as any).user.findFirst as ReturnType<typeof vi.fn>;

/** Valid CUID-format id (20-30 alphanumeric chars) for the admin-on-behalf-of cases. */
const VALID_TARGET_ID = 'clm1234567890abcdefghij';

function mountImportRouter(user?: typeof MEMBER_USER) {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  if (user) app.use((req: any, _res: any, next: any) => { req.__testUser = user; next(); });
  app.use('/api/transactions/import', importRouter);
  app.use(errorHandler);
  return app;
}

const PARSED_TX = {
  date: new Date('2025-04-01T00:00:00.000Z'),
  description: 'Coffee',
  amount: 100,
  type: 'EXPENSE' as const,
};

const PARSE_RESULT = {
  transactions: [PARSED_TX],
  errors: [],
  warnings: [],
  bank: 'HDFC',
};

/** Files sitting in the multer dest dir, used to prove temp cleanup. */
function uploadsDirFiles(): string[] {
  if (!fs.existsSync(env.UPLOADS_DIR)) return [];
  return fs.readdirSync(env.UPLOADS_DIR).filter((f) => fs.statSync(`${env.UPLOADS_DIR}/${f}`).isFile());
}

beforeEach(() => {
  vi.clearAllMocks();
  userFindFirstMock.mockResolvedValue({ id: VALID_TARGET_ID });
  m(parseCSV).mockReturnValue(PARSE_RESULT);
  m(parsePDF).mockResolvedValue(PARSE_RESULT);
  m(applyCategoryRules).mockResolvedValue({ transactions: [PARSED_TX], appliedCount: 0, warnings: [] });
  // Pass-through by default: hands the rules' output on unchanged.
  m(applyMerchantMemory).mockImplementation(async (_u: string, transactions: unknown[]) => ({ transactions, appliedCount: 0 }));
  m(applyMerchantTags).mockImplementation(async (_u: string, transactions: unknown[]) => ({ transactions, appliedCount: 0 }));
  m(persistParsedStatement).mockResolvedValue({
    imported: 1,
    duplicatesSkipped: 0,
    categorizedBy: { rule: 0, memory: 0 },
    importRecord: { id: 'imp-1' },
    warnings: [],
  });
});

// ═══ Parser dispatch (the 7 assertions carried over from the deleted file) ═════

describe('POST /api/transactions/import — parser dispatch', () => {
  it('routes a .csv upload to parseCSV, not parsePDF', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.status).toBe(201);
    expect(parseCSV).toHaveBeenCalledTimes(1);
    expect(parsePDF).not.toHaveBeenCalled();
  });

  it('routes a .pdf upload to parsePDF, not parseCSV', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('%PDF-1.4'), { filename: 'stmt.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(201);
    expect(parsePDF).toHaveBeenCalledTimes(1);
    expect(parseCSV).not.toHaveBeenCalled();
  });

  it('accepts the application/x-pdf mimetype variant', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('%PDF-1.4'), { filename: 'stmt.pdf', contentType: 'application/x-pdf' });

    expect(res.status).toBe(201);
    expect(parsePDF).toHaveBeenCalledTimes(1);
  });

  it('forwards pdfPassword as parsePDF\'s 3rd arg, with bank undefined as the 2nd', async () => {
    await request(mountImportRouter())
      .post('/api/transactions/import')
      .field('pdfPassword', 'hunter2')
      .attach('file', Buffer.from('%PDF-1.4'), { filename: 'stmt.pdf', contentType: 'application/pdf' });

    expect(parsePDF).toHaveBeenCalledWith(expect.any(Buffer), undefined, 'hunter2');
  });

  it('forwards the bank hint to parseCSV when supplied', async () => {
    await request(mountImportRouter())
      .post('/api/transactions/import')
      .field('bank', 'ICICI')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(parseCSV).toHaveBeenCalledWith(expect.any(Buffer), 'ICICI');
  });

  it('returns a body carrying bank and total', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.body.data.bank).toBe('HDFC');
    expect(res.body.data.total).toBe(1);
  });
});

// ═══ fileFilter — the upload security boundary ════════════════════════════════

describe('POST /api/transactions/import — fileFilter', () => {
  it('rejects image/jpeg with 400', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('\xff\xd8\xff'), { filename: 'photo.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Only CSV or PDF files are allowed');
    expect(parseCSV).not.toHaveBeenCalled();
    expect(parsePDF).not.toHaveBeenCalled();
  });

  it('accepts a CSV identified by EXTENSION alone (mimetype octet-stream)', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), {
        filename: 'stmt.csv', contentType: 'application/octet-stream',
      });

    expect(res.status).toBe(201);
    expect(parseCSV).toHaveBeenCalledTimes(1);
  });

  it('accepts a PDF identified by EXTENSION alone (mimetype octet-stream)', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('%PDF-1.4'), {
        filename: 'stmt.pdf', contentType: 'application/octet-stream',
      });

    expect(res.status).toBe(201);
  });

  it('routes an extension-only PDF to parsePDF (isPDF falls back to the suffix)', async () => {
    await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('%PDF-1.4'), {
        filename: 'stmt.pdf', contentType: 'application/octet-stream',
      });

    expect(parsePDF).toHaveBeenCalledTimes(1);
    expect(parseCSV).not.toHaveBeenCalled();
  });

  it.each([
    ['application/csv', 'a.bin'],
    ['text/plain', 'b.bin'],
    ['application/vnd.ms-excel', 'c.bin'],
  ])('accepts the %s mimetype regardless of extension', async (contentType, filename) => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename, contentType });

    expect(res.status).toBe(201);
  });
});

// ═══ Validation ═══════════════════════════════════════════════════════════════

describe('POST /api/transactions/import — multer limits (real multer)', () => {
  const LIMIT = 15 * 1024 * 1024;

  it('rejects a statement one byte over 15MB with 413 JSON and leaves no temp file', async () => {
    const before = uploadsDirFiles();

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.alloc(LIMIT + 1), { filename: 'big.csv', contentType: 'text/csv' });

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ success: false, message: 'File too large', code: 'FILE_TOO_LARGE' });
    expect(parseCSV).not.toHaveBeenCalled();
    expect(uploadsDirFiles()).toEqual(before);
  });

  it('accepts a statement of exactly 15MB (multer 2 treats the limit as inclusive)', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.alloc(LIMIT), { filename: 'edge.csv', contentType: 'text/csv' });

    expect(res.status).toBe(201);
    expect(parseCSV).toHaveBeenCalledTimes(1);
  });

  it('rejects a file sent under an unexpected field name with 400 UPLOAD_REJECTED', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('other', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UPLOAD_REJECTED');
    expect(parseCSV).not.toHaveBeenCalled();
  });
});

describe('POST /api/transactions/import — form hardening (real multer)', () => {
  const csv = () => [Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' }] as const;

  it('accepts the real form: file + bankAccountId + bank + pdfPassword', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .field('bankAccountId', 'clm0000000000accountid01')
      .field('bank', 'HDFC')
      .field('pdfPassword', 'secret')
      .attach('file', ...csv());
    expect(res.status).toBe(201);
    expect(parseCSV).toHaveBeenCalledWith(expect.any(Buffer), 'HDFC');
  });

  it('rejects a repeated bank field with 422 (was a 500 in the parser) and unlinks the temp file', async () => {
    const before = uploadsDirFiles();
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .field('bank', 'HDFC')
      .field('bank', 'SBI')
      .attach('file', ...csv());
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(parseCSV).not.toHaveBeenCalled();
    expect(uploadsDirFiles()).toEqual(before);
  });

  it('rejects a non-CUID bankAccountId with 422', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .field('bankAccountId', 'acc1')
      .attach('file', ...csv());
    expect(res.status).toBe(422);
  });

  it.each([
    ['a bracketed field name', (r: request.Test) => r.field('bank[x]', 'HDFC')],
    ['too many fields', (r: request.Test) => ['a', 'b', 'c', 'd', 'e', 'f'].reduce((acc, f) => acc.field(f, 'x'), r)],
    ['an oversized field value', (r: request.Test) => r.field('pdfPassword', 'x'.repeat(2000))],
  ])('rejects %s with 400 UPLOAD_REJECTED', async (_label, addFields) => {
    const res = await addFields(request(mountImportRouter()).post('/api/transactions/import')).attach('file', ...csv());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UPLOAD_REJECTED');
    expect(parseCSV).not.toHaveBeenCalled();
  });

  it('rejects a second file with 400 and leaves no temp files', async () => {
    const before = uploadsDirFiles();
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', ...csv())
      .attach('file', ...csv());
    expect(res.status).toBe(400);
    expect(uploadsDirFiles()).toEqual(before);
  });

  it('rejects a multipart body with no boundary with 400, not 500', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .set('Content-Type', 'multipart/form-data')
      .send('xx');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UPLOAD_REJECTED');
  });

  it('rejects a truncated body with 400 and leaves no temp file', async () => {
    const before = uploadsDirFiles();
    const body = '--B\r\nContent-Disposition: form-data; name="file"; filename="s.csv"\r\nContent-Type: text/csv\r\n\r\ndate,amount\n1';
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .set('Content-Type', 'multipart/form-data; boundary=B')
      .send(body);
    expect(res.status).toBe(400);
    expect(uploadsDirFiles()).toEqual(before);
  });
});

describe('POST /api/transactions/import — validation', () => {
  it('returns 400 when no file is attached', async () => {
    const res = await request(mountImportRouter()).post('/api/transactions/import');
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('No file uploaded');
  });

  it('returns 400 listing parse errors when nothing could be parsed', async () => {
    m(parseCSV).mockReturnValue({
      transactions: [],
      errors: [
        { row: 1, message: 'bad date', raw: 'x' },
        { row: 2, message: 'bad amount', raw: 'y' },
      ],
      warnings: [],
      bank: 'HDFC',
    });

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('garbage'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.status).toBe(400);
    expect(res.body.message).toContain('No transactions parsed');
    expect(res.body.message).toContain('bad date');
    expect(res.body.message).toContain('bad amount');
    expect(persistParsedStatement).not.toHaveBeenCalled();
  });
});

// ═══ Owner resolution ═════════════════════════════════════════════════════════

describe('POST /api/transactions/import — owner resolution', () => {
  it('an ADMIN with ?targetUserId persists under the TARGET member', async () => {
    await request(mountImportRouter())
      .post(`/api/transactions/import?targetUserId=${VALID_TARGET_ID}`)
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(persistParsedStatement).toHaveBeenCalledWith(
      expect.objectContaining({ ownerUserId: VALID_TARGET_ID }),
    );
    expect(applyCategoryRules).toHaveBeenCalledWith(VALID_TARGET_ID, expect.any(Array));
  });

  it('an ADMIN without targetUserId persists under their own id', async () => {
    await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(persistParsedStatement).toHaveBeenCalledWith(
      expect.objectContaining({ ownerUserId: 'admin-id' }),
    );
  });

  it('a MEMBER passing targetUserId is IGNORED — they cannot import for someone else', async () => {
    await request(mountImportRouter(MEMBER_USER))
      .post(`/api/transactions/import?targetUserId=${VALID_TARGET_ID}`)
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(persistParsedStatement).toHaveBeenCalledWith(
      expect.objectContaining({ ownerUserId: MEMBER_USER.userId }),
    );
  });
});

// ═══ Persistence hand-off & audit ═════════════════════════════════════════════

describe('POST /api/transactions/import — persistence and audit', () => {
  it('hands the parsed statement to the service with the RAW filename (service sanitizes)', async () => {
    await request(mountImportRouter())
      .post('/api/transactions/import')
      .field('bankAccountId', 'clm0000000000accountid01')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(persistParsedStatement).toHaveBeenCalledWith({
      ownerUserId: 'admin-id',
      accountId: 'clm0000000000accountid01',
      bank: 'HDFC',
      rowCount: 1,
      transactions: [expect.objectContaining({ description: 'Coffee' })],
      filename: 'stmt.csv',
    });
  });

  it('records an audit entry against the returned import record', async () => {
    m(persistParsedStatement).mockResolvedValue({
      imported: 5, duplicatesSkipped: 2, categorizedBy: { rule: 0, memory: 0 }, importRecord: { id: 'imp-42' },
      warnings: [],
    });

    await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(recordAuditLog).toHaveBeenCalledWith({
      performedByUserId: 'admin-id',
      action: 'CREATE',
      entityType: 'BankStatementImport',
      entityId: 'imp-42',
      newValue: { id: 'imp-42' },
    });
  });

  it('logs the audit against the ACTING admin even when importing for another member', async () => {
    await request(mountImportRouter())
      .post(`/api/transactions/import?targetUserId=${VALID_TARGET_ID}`)
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(m(recordAuditLog).mock.calls[0][0].performedByUserId).toBe('admin-id');
  });

  it('surfaces a service failure through the error handler', async () => {
    const { AppError } = await import('../../utils/AppError');
    m(persistParsedStatement).mockRejectedValue(
      new AppError('Import failed — no transactions were saved. Please try again.', 500, 'IMPORT_FAILED', true),
    );

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.status).toBe(500);
    // isOperational was forced true, so the curated message reaches the user.
    expect(res.body.message).toBe('Import failed — no transactions were saved. Please try again.');
    expect(recordAuditLog).not.toHaveBeenCalled();
  });
});

// ═══ Response shape ═══════════════════════════════════════════════════════════

describe('POST /api/transactions/import — response shape', () => {
  it('reports counts from the service, categorized counts from rows actually inserted (not the passes)', async () => {
    // The rules pass claims 3, but only 2 rule-categorized rows were inserted (the rest
    // were duplicates): the response reports what landed.
    m(applyCategoryRules).mockResolvedValue({ transactions: [PARSED_TX], appliedCount: 3, warnings: [] });
    m(persistParsedStatement).mockResolvedValue({
      imported: 7, duplicatesSkipped: 4, categorizedBy: { rule: 2, memory: 1 }, importRecord: { id: 'imp-1' },
      cashLegsCreated: 2, warnings: [],
    });

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.body.data).toEqual(expect.objectContaining({
      importId: 'imp-1',
      // What undo would remove: the 7 statement rows plus their 2 synthetic cash legs.
      linkedCount: 9,
      bank: 'HDFC',
      total: 1,
      imported: 7,
      duplicatesSkipped: 4,
      categorized: 2,
      rememberedCategories: 1,
      errors: [],
    }));
  });

  it('still imports, with the rules\' output, when merchant memory fails', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ruled = { ...PARSED_TX, categoryId: 'cat-rule', categorySource: 'rule' };
    m(applyCategoryRules).mockResolvedValue({ transactions: [ruled], appliedCount: 1, warnings: [] });
    m(applyMerchantMemory).mockRejectedValue(new Error('db down'));

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.status).toBe(201);
    expect(persistParsedStatement).toHaveBeenCalledWith(expect.objectContaining({ transactions: [ruled] }));
    expect(err).toHaveBeenCalledWith(expect.stringContaining('Merchant memory failed'), expect.any(Error));
    err.mockRestore();
  });

  it('runs merchant memory after the rules, for the same owner, and persists its output', async () => {
    const ruled = { ...PARSED_TX, description: 'ruled' };
    const remembered = { ...PARSED_TX, categoryId: 'cat-dining' };
    m(applyCategoryRules).mockResolvedValue({ transactions: [ruled], appliedCount: 0, warnings: [] });
    m(applyMerchantMemory).mockResolvedValue({ transactions: [remembered], appliedCount: 1 });
    m(persistParsedStatement).mockResolvedValue({
      imported: 1, duplicatesSkipped: 0, categorizedBy: { rule: 0, memory: 1 }, importRecord: { id: 'imp-1' }, warnings: [],
    });

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(applyMerchantMemory).toHaveBeenCalledWith(ADMIN_USER.userId, [ruled]);
    expect(persistParsedStatement).toHaveBeenCalledWith(expect.objectContaining({ transactions: [remembered] }));
    expect(res.body.data.rememberedCategories).toBe(1);
  });

  it('reports the inserted rows\' date range, so the result can point at the right FY', async () => {
    m(persistParsedStatement).mockResolvedValue({
      imported: 2, duplicatesSkipped: 0, cashLegsCreated: 0, categorizedBy: { rule: 0, memory: 0 },
      dateRange: { from: new Date('2025-04-02T00:00:00.000Z'), to: new Date('2026-03-31T00:00:00.000Z') },
      statementEnd: new Date('2026-03-31T00:00:00.000Z'),
      importRecord: { id: 'imp-1' }, warnings: [],
    });
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });
    expect(res.body.data.dateRange).toEqual({ from: '2025-04-02T00:00:00.000Z', to: '2026-03-31T00:00:00.000Z' });
    expect(res.body.data.statementEnd).toBe('2026-03-31T00:00:00.000Z');
  });

  it('sends a null date range when nothing was inserted', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });
    expect(res.body.data.dateRange).toBeNull();
    expect(res.body.data.statementEnd).toBeNull();
  });

  it('reports how many inserted rows got tags from history', async () => {
    m(persistParsedStatement).mockResolvedValue({
      imported: 3, duplicatesSkipped: 0, cashLegsCreated: 0, categorizedBy: { rule: 0, memory: 0 }, tagsLearned: 2,
      importRecord: { id: 'imp-1' }, warnings: [],
    });
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });
    expect(res.body.data.rememberedTags).toBe(2);
  });

  it('applies learned tags after merchant memory, for the same owner, and persists them', async () => {
    const remembered = { ...PARSED_TX, categoryId: 'cat-dining' };
    const tagged = { ...remembered, tags: ['food'] };
    m(applyMerchantMemory).mockResolvedValue({ transactions: [remembered], appliedCount: 1 });
    m(applyMerchantTags).mockResolvedValue({ transactions: [tagged], appliedCount: 1 });

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.status).toBe(201);
    expect(applyMerchantTags).toHaveBeenCalledWith(ADMIN_USER.userId, [remembered]);
    expect(persistParsedStatement).toHaveBeenCalledWith(expect.objectContaining({ transactions: [tagged] }));
  });

  it('still imports, untagged, when learning tags fails', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const remembered = { ...PARSED_TX, categoryId: 'cat-dining' };
    m(applyMerchantMemory).mockResolvedValue({ transactions: [remembered], appliedCount: 1 });
    m(applyMerchantTags).mockRejectedValue(new Error('db down'));

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.status).toBe(201);
    expect(persistParsedStatement).toHaveBeenCalledWith(expect.objectContaining({ transactions: [remembered] }));
    expect(err).toHaveBeenCalledWith(expect.stringContaining('Merchant tags failed'), expect.any(Error));
    err.mockRestore();
  });

  it('merges persist-level warnings (e.g. a fuzzy-duplicate notice) into the response, alongside the parser\'s own', async () => {
    m(persistParsedStatement).mockResolvedValue({
      imported: 0,
      duplicatesSkipped: 1,
      categorizedBy: { rule: 0, memory: 0 },
      importRecord: { id: 'imp-1' },
      warnings: ['1 row matched an existing transaction … and was skipped as a likely duplicate.'],
    });

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    // Route must merge persist-level warnings alongside the parser's own (routes/
    // import.ts previously forwarded only `result.warnings`, the parser's).
    expect(res.body.data.warnings).toContain(
      '1 row matched an existing transaction … and was skipped as a likely duplicate.',
    );
  });

  it('merges skipped-rule warnings from the auto-categorization pass into the response', async () => {
    const skipped = 'Auto-categorization rule /^(a|aa)+$/ was skipped: it took too long to evaluate.';
    m(parseCSV).mockReturnValue({ ...PARSE_RESULT, warnings: ['parser note'] });
    m(applyCategoryRules).mockResolvedValue({ transactions: [PARSED_TX], appliedCount: 0, warnings: [skipped] });

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.body.data.warnings).toEqual(['parser note', skipped]);
  });

  it('always returns an empty errors array (a partial batch failure is impossible)', async () => {
    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.body.data.errors).toEqual([]);
  });

  it('passes through parse errors and warnings, capped at 10', async () => {
    m(parseCSV).mockReturnValue({
      transactions: [PARSED_TX],
      errors: Array.from({ length: 15 }, (_, i) => ({ row: i, message: `e${i}`, raw: '' })),
      warnings: ['heads up'],
      bank: 'HDFC',
    });

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.body.data.parseErrors).toHaveLength(10);
    expect(res.body.data.warnings).toEqual(['heads up']);
  });
});

// ═══ Temp file cleanup ════════════════════════════════════════════════════════

describe('POST /api/transactions/import — temp file cleanup', () => {
  it('unlinks the uploaded temp file after a successful read', async () => {
    const before = uploadsDirFiles();

    await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    // multer wrote a temp file; the finally block must have removed it.
    expect(uploadsDirFiles()).toEqual(before);
  });

  it('swallows an unlink failure so a locked temp file cannot fail the import', async () => {
    // The cleanup is best-effort: on Windows/NFS the handle can still be busy. If that
    // threw, a perfectly good import would 500 after the rows were already parsed.
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    });

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(unlinkSpy).toHaveBeenCalled();
    expect(res.status).toBe(201); // the throw was caught and ignored
    unlinkSpy.mockRestore();

    // Clean up the file the mocked unlink skipped.
    for (const f of uploadsDirFiles()) fs.rmSync(`${env.UPLOADS_DIR}/${f}`, { force: true });
  });

  it('unlinks the temp file even when parsing throws', async () => {
    m(parseCSV).mockImplementation(() => { throw new Error('parser exploded'); });
    const before = uploadsDirFiles();

    const res = await request(mountImportRouter())
      .post('/api/transactions/import')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.status).toBe(500);
    expect(uploadsDirFiles()).toEqual(before);
  });
});

describe('GET /api/transactions/import/history', () => {
  it("returns the requester's recent imports, scoped by their id and role", async () => {
    m(listRecentImports).mockResolvedValue([{ id: 'imp-1' }]);
    const res = await request(mountImportRouter(MEMBER_USER)).get('/api/transactions/import/history');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ id: 'imp-1' }]);
    expect(listRecentImports).toHaveBeenCalledWith('member-id', 'MEMBER');
  });
});

describe('POST /api/transactions/import/:id/undo', () => {
  it('undoes the import and records it in the audit log', async () => {
    const result = {
      removed: 4, partnersRemoved: 1, transactionIds: ['t1', 't2', 't3', 't4', 'p1'],
      statementBalancesKept: [{
        accountId: 'acc-1', bankName: 'ICICI', statementBalance: '900', statementBalanceDate: new Date('2026-11-29T18:30:00.000Z'), currentBalance: '850',
      }],
    };
    m(undoStatementImport).mockResolvedValue(result);
    const res = await request(mountImportRouter(MEMBER_USER)).post(`/api/transactions/import/${VALID_TARGET_ID}/undo`);
    expect(res.status).toBe(200);
    // The ids go to the audit log (so the undo can be traced row by row), not to the client.
    expect(res.body.data).toEqual({
      removed: 4,
      partnersRemoved: 1,
      statementBalancesKept: [{ bankName: 'ICICI', statementBalance: '900', statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance: '850' }],
    });
    expect(undoStatementImport).toHaveBeenCalledWith(VALID_TARGET_ID, 'member-id', 'MEMBER');
    expect(recordAuditLog).toHaveBeenCalledWith({
      performedByUserId: 'member-id',
      action: 'DELETE',
      entityType: 'BankStatementImport',
      entityId: VALID_TARGET_ID,
      newValue: result,
    });
  });

  it('rejects a malformed id without touching the service', async () => {
    const res = await request(mountImportRouter(MEMBER_USER)).post('/api/transactions/import/not-an-id!/undo');
    expect(res.status).toBe(422);
    expect(undoStatementImport).not.toHaveBeenCalled();
  });

  it('passes a refusal from the service through, with no audit entry', async () => {
    const { AppError } = await import('../../utils/AppError');
    m(undoStatementImport).mockRejectedValue(AppError.conflict('This import has already been undone', 'IMPORT_ALREADY_UNDONE'));
    const res = await request(mountImportRouter(MEMBER_USER)).post(`/api/transactions/import/${VALID_TARGET_ID}/undo`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('IMPORT_ALREADY_UNDONE');
    expect(recordAuditLog).not.toHaveBeenCalled();
  });
});

describe('POST /api/transactions/import/preview', () => {
  const PREVIEW_RESULT = {
    willImport: 1,
    duplicatesSkipped: 0,
    fuzzyDuplicatesSkipped: 0,
    cashLegsToCreate: 0,
    supersededByAnchorCount: 0,
    categorizedBy: { rule: 1, memory: 0 },
    tagsLearned: 0,
    dateRange: { from: new Date('2025-04-01T00:00:00.000Z'), to: new Date('2025-04-01T00:00:00.000Z') },
    statementEnd: new Date('2025-04-01T00:00:00.000Z'),
    warnings: ['preview warning'],
    rows: [{
      date: '2025-04-01T00:00:00.000Z',
      description: 'Coffee',
      amount: 100,
      type: 'EXPENSE' as const,
      paymentMode: 'UPI' as const,
      categoryId: 'cat-1',
      categorySource: 'rule' as const,
      status: 'new' as const,
      isCashTransfer: false,
      supersededByAnchor: false,
    }],
    rowsTruncated: false,
  };

  it('returns HTTP 200 dry-run preview with zero persistence/audit calls and unlinks temp file', async () => {
    m(previewParsedStatement).mockResolvedValue(PREVIEW_RESULT);
    m(parseCSV).mockReturnValue({
      bank: 'ICICI',
      transactions: [PARSED_TX],
      errors: [{ row: 2, message: 'Bad date', raw: 'x' }],
      warnings: ['parser warning'],
    });
    const before = uploadsDirFiles();

    const res = await request(mountImportRouter())
      .post('/api/transactions/import/preview')
      .field('bankAccountId', VALID_TARGET_ID)
      .field('bank', 'ICICI')
      .attach('file', Buffer.from('date,amount\n'), { filename: 'stmt.csv', contentType: 'text/csv' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(expect.objectContaining({
      bank: 'ICICI',
      total: 1,
      willImport: 1,
      duplicatesSkipped: 0,
      categorized: 1,
      rememberedCategories: 0,
      rememberedTags: 0,
      parseErrors: [{ row: 2, message: 'Bad date', raw: 'x' }],
      warnings: ['parser warning', 'preview warning'],
      rows: PREVIEW_RESULT.rows,
      rowsTruncated: false,
    }));
    expect(previewParsedStatement).toHaveBeenCalledWith({
      ownerUserId: 'admin-id',
      accountId: VALID_TARGET_ID,
      transactions: [PARSED_TX],
    });
    expect(persistParsedStatement).not.toHaveBeenCalled();
    expect(recordAuditLog).not.toHaveBeenCalled();
    expect(uploadsDirFiles()).toEqual(before);
  });

  it('forwards PDF password and respects targetUserId for ADMIN, cleaning up temp file on error', async () => {
    m(previewParsedStatement).mockResolvedValue(PREVIEW_RESULT);
    m(prisma.user.findFirst).mockResolvedValue({ id: VALID_TARGET_ID });
    const before = uploadsDirFiles();

    const res = await request(mountImportRouter())
      .post(`/api/transactions/import/preview?targetUserId=${VALID_TARGET_ID}`)
      .field('pdfPassword', 'secret-pw')
      .attach('file', Buffer.from('%PDF-1.4'), { filename: 'stmt.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(200);
    expect(parsePDF).toHaveBeenCalledWith(expect.any(Buffer), undefined, 'secret-pw');
    expect(previewParsedStatement).toHaveBeenCalledWith(expect.objectContaining({ ownerUserId: VALID_TARGET_ID }));
    expect(uploadsDirFiles()).toEqual(before);

    // Error path: missing file -> 400
    const noFile = await request(mountImportRouter()).post('/api/transactions/import/preview');
    expect(noFile.status).toBe(400);
    expect(noFile.body.message).toBe('No file uploaded');
    expect(uploadsDirFiles()).toEqual(before);
  });
});
