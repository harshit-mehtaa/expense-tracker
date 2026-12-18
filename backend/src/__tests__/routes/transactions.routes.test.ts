/**
 * Route integration tests for /api/transactions.
 * Services and Prisma are fully mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';

// ── Auth middleware mock ──────────────────────────────────────────────────────
const ADMIN_USER = { userId: 'admin-id', email: 'admin@example.com', role: 'ADMIN' as const };
const MEMBER_USER = { userId: 'member-id', email: 'member@example.com', role: 'MEMBER' as const };

vi.mock('../../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = (req as any).__testUser ?? ADMIN_USER;
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

// ── Mock transactionService ───────────────────────────────────────────────────
vi.mock('../../services/transactionService', () => ({
  getTransactions: vi.fn(),
  getAllTransactionsForExport: vi.fn(),
  buildCsv: vi.fn(),
  getTransactionById: vi.fn(),
  createTransaction: vi.fn(),
  updateTransaction: vi.fn(),
  convertTransactionToTransfer: vi.fn(),
  unmarkOneSidedTransfer: vi.fn(),
  convertTransactionToSIP: vi.fn(),
  updateTransactionSIPLink: vi.fn(),
  removeTransactionSIPLink: vi.fn(),
  updateTransactionInsurancePolicyLink: vi.fn(),
  removeTransactionInsurancePolicyLink: vi.fn(),
  updateTransactionLoanLink: vi.fn(),
  removeTransactionLoanLink: vi.fn(),
  linkTransactionsToLoan: vi.fn(),
  updateTransactionAssetLink: vi.fn(),
  removeTransactionAssetLink: vi.fn(),
  updateTransactionAdvanceTaxLink: vi.fn(),
  removeTransactionAdvanceTaxLink: vi.fn(),
  getAssetLinkOptions: vi.fn(),
  listAssetLinkOptions: vi.fn(),
  linkTransactionsToAsset: vi.fn(),
  countAssetLinkedPayments: vi.fn(),
  updateTransactionRefundLink: vi.fn(),
  removeTransactionRefundLink: vi.fn(),
  softDeleteTransaction: vi.fn(),
  getTransferCounterpartCandidates: vi.fn(),
  assignAccountToTransactions: vi.fn(),
}));

vi.mock('../../services/transactionInsightsService', () => ({
  getTransactionSummary: vi.fn(),
  getPayeeHistory: vi.fn(),
}));

vi.mock('../../services/merchantHabitsService', () => ({
  suggestForNewTransaction: vi.fn(),
  suggestLinksForTransaction: vi.fn(),
}));

vi.mock('../../services/auditService', () => ({
  recordAuditLog: vi.fn(),
}));

// ── Mock prisma (for targetUserId lookup in GET /) ────────────────────────────
vi.mock('../../config/prisma', () => {
  const prisma = { user: { findFirst: vi.fn() } };
  return { default: prisma, prisma };
});

import transactionsRouter from '../../routes/transactions';
import * as txSvc from '../../services/transactionService';
import * as insightsSvc from '../../services/transactionInsightsService';
import { recordAuditLog } from '../../services/auditService';
import { suggestForNewTransaction, suggestLinksForTransaction } from '../../services/merchantHabitsService';
import { prisma } from '../../config/prisma';
import { errorHandler } from '../../middleware/errorHandler';

const getTransactionsMock = txSvc.getTransactions as ReturnType<typeof vi.fn>;
const getAllForExportMock = txSvc.getAllTransactionsForExport as ReturnType<typeof vi.fn>;
const buildCsvMock = txSvc.buildCsv as ReturnType<typeof vi.fn>;
const getByIdMock = txSvc.getTransactionById as ReturnType<typeof vi.fn>;
const createMock = txSvc.createTransaction as ReturnType<typeof vi.fn>;
const updateMock = txSvc.updateTransaction as ReturnType<typeof vi.fn>;
const convertMock = txSvc.convertTransactionToTransfer as ReturnType<typeof vi.fn>;
const unmarkTransferMock = txSvc.unmarkOneSidedTransfer as ReturnType<typeof vi.fn>;
const convertToSIPMock = txSvc.convertTransactionToSIP as ReturnType<typeof vi.fn>;
const updateSIPLinkMock = txSvc.updateTransactionSIPLink as ReturnType<typeof vi.fn>;
const removeSIPLinkMock = txSvc.removeTransactionSIPLink as ReturnType<typeof vi.fn>;
const updatePolicyLinkMock = txSvc.updateTransactionInsurancePolicyLink as ReturnType<typeof vi.fn>;
const removePolicyLinkMock = txSvc.removeTransactionInsurancePolicyLink as ReturnType<typeof vi.fn>;
const updateRefundLinkMock = txSvc.updateTransactionRefundLink as ReturnType<typeof vi.fn>;
const removeRefundLinkMock = txSvc.removeTransactionRefundLink as ReturnType<typeof vi.fn>;
const softDeleteMock = txSvc.softDeleteTransaction as ReturnType<typeof vi.fn>;
const counterpartCandidatesMock = txSvc.getTransferCounterpartCandidates as ReturnType<typeof vi.fn>;
const assignMock = txSvc.assignAccountToTransactions as ReturnType<typeof vi.fn>;
const updateLoanLinkMock = txSvc.updateTransactionLoanLink as ReturnType<typeof vi.fn>;
const removeLoanLinkMock = txSvc.removeTransactionLoanLink as ReturnType<typeof vi.fn>;
const updateAssetLinkMock = txSvc.updateTransactionAssetLink as ReturnType<typeof vi.fn>;
const removeAssetLinkMock = txSvc.removeTransactionAssetLink as ReturnType<typeof vi.fn>;
const updateAdvanceTaxLinkMock = txSvc.updateTransactionAdvanceTaxLink as ReturnType<typeof vi.fn>;
const removeAdvanceTaxLinkMock = txSvc.removeTransactionAdvanceTaxLink as ReturnType<typeof vi.fn>;
const assetOptionsMock = txSvc.getAssetLinkOptions as ReturnType<typeof vi.fn>;
const listAssetOptionsMock = txSvc.listAssetLinkOptions as ReturnType<typeof vi.fn>;
const bulkAssetLinkMock = txSvc.linkTransactionsToAsset as ReturnType<typeof vi.fn>;
const assetCountMock = txSvc.countAssetLinkedPayments as ReturnType<typeof vi.fn>;
const bulkLoanLinkMock = txSvc.linkTransactionsToLoan as ReturnType<typeof vi.fn>;
const auditMock = recordAuditLog as ReturnType<typeof vi.fn>;
const userFindFirstMock = (prisma as any).user.findFirst as ReturnType<typeof vi.fn>;

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/transactions', transactionsRouter);
  app.use(errorHandler);
  return app;
}

/** App that injects MEMBER_USER so the else-branch (line 57) is exercised. */
function makeMemberApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req: any, _res: any, next: any) => { req.__testUser = MEMBER_USER; next(); });
  app.use('/api/transactions', transactionsRouter);
  app.use(errorHandler);
  return app;
}

const MOCK_TX = { id: 'tx-1', amount: 1000, type: 'EXPENSE', description: 'Coffee', date: new Date().toISOString() };
const MOCK_META = { total: 1, limit: 20, hasMore: false, nextCursor: null };

const summaryMock = insightsSvc.getTransactionSummary as ReturnType<typeof vi.fn>;
const payeeHistoryMock = insightsSvc.getPayeeHistory as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  summaryMock.mockResolvedValue({ count: 3, spent: 100, received: 0, byDay: [] });
  payeeHistoryMock.mockResolvedValue({ merchant: 'swiggy', thisFY: 0, last6Months: [], monthsSeen: 0, recent: [] });
  getTransactionsMock.mockResolvedValue({ items: [MOCK_TX], meta: MOCK_META });
  getByIdMock.mockResolvedValue(MOCK_TX);
  createMock.mockResolvedValue({ ...MOCK_TX, id: 'tx-new' });
  updateMock.mockResolvedValue(MOCK_TX);
  convertMock.mockResolvedValue({ ...MOCK_TX, transferPairId: 'pair-1' });
  unmarkTransferMock.mockResolvedValue({ ...MOCK_TX, transferPairId: null, transferExternalAccount: null });
  convertToSIPMock.mockResolvedValue({ ...MOCK_TX, sipId: 'clm1234567890abcdefghij' });
  updateSIPLinkMock.mockResolvedValue({ ...MOCK_TX, sipId: 'clm1234567890abcdefghij' });
  removeSIPLinkMock.mockResolvedValue({ ...MOCK_TX, sipId: null, sipTransactionId: null });
  updatePolicyLinkMock.mockResolvedValue({ ...MOCK_TX, insurancePolicyId: 'clm1234567890abcdefghij' });
  removePolicyLinkMock.mockResolvedValue({ ...MOCK_TX, insurancePolicyId: null });
  updateLoanLinkMock.mockResolvedValue({ ...MOCK_TX, loanId: 'clm1234567890abcdefghij' });
  removeLoanLinkMock.mockResolvedValue({ ...MOCK_TX, loanId: null });
  updateAssetLinkMock.mockResolvedValue({ ...MOCK_TX, fixedDepositId: 'clm1234567890abcdefghij', categoryId: null });
  removeAssetLinkMock.mockResolvedValue({ ...MOCK_TX, fixedDepositId: null });
  updateRefundLinkMock.mockResolvedValue({ ...MOCK_TX, refundForTransactionId: 'clm1234567890abcdefghij' });
  removeRefundLinkMock.mockResolvedValue({ ...MOCK_TX, refundForTransactionId: null });
  softDeleteMock.mockResolvedValue(undefined);
  counterpartCandidatesMock.mockResolvedValue([]);
  userFindFirstMock.mockResolvedValue({ id: 'user-2' });
});

// ─── GET /api/transactions ────────────────────────────────────────────────────

describe('GET /api/transactions', () => {
  it('returns 200 with paginated data', async () => {
    const res = await request(makeApp()).get('/api/transactions');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.pagination).toBeDefined();
  });

  it('passes query filters to transactionService.getTransactions', async () => {
    await request(makeApp()).get('/api/transactions?fy=2025-26&search=coffee');
    expect(getTransactionsMock).toHaveBeenCalledWith(
      expect.any(String),
      'ADMIN',
      expect.objectContaining({ fy: '2025-26', search: 'coffee' }),
    );
  });

  it('returns 400 for invalid targetUserId format', async () => {
    const res = await request(makeApp()).get('/api/transactions?targetUserId=not-a-cuid');
    expect(res.status).toBe(400);
  });

  it('returns 404 when targetUserId does not exist', async () => {
    userFindFirstMock.mockResolvedValue(null);
    const res = await request(makeApp()).get('/api/transactions?targetUserId=clm1234567890abcdefghij');
    expect(res.status).toBe(404);
  });

  it('ADMIN with valid targetUserId found — forwards resolved userId to service', async () => {
    // userFindFirstMock returns { id: 'user-2' } from beforeEach
    const res = await request(makeApp()).get('/api/transactions?targetUserId=clm1234567890abcdefghij');
    expect(res.status).toBe(200);
    expect(getTransactionsMock).toHaveBeenCalledWith(
      'admin-id',
      'ADMIN',
      expect.objectContaining({ userId: 'clm1234567890abcdefghij' }),
    );
  });

  it('MEMBER role — scopes to own userId (else branch)', async () => {
    const res = await request(makeMemberApp()).get('/api/transactions');
    expect(res.status).toBe(200);
    // MEMBER path: effectiveUserId = req.user.userId = 'member-id'
    expect(getTransactionsMock).toHaveBeenCalledWith(
      'member-id',
      'MEMBER',
      expect.objectContaining({ userId: 'member-id' }),
    );
  });

  it('parses comma-separated type filter into array', async () => {
    await request(makeApp()).get('/api/transactions?type=INCOME,EXPENSE');
    expect(getTransactionsMock).toHaveBeenCalledWith(
      expect.any(String),
      'ADMIN',
      expect.objectContaining({ types: ['INCOME', 'EXPENSE'] }),
    );
  });

  it('treats an empty type filter as no filter', async () => {
    // ?type= → commaList drops empty items → nothing left → undefined
    await request(makeApp()).get('/api/transactions?type=');
    expect(getTransactionsMock).toHaveBeenCalledWith(
      expect.any(String),
      'ADMIN',
      expect.objectContaining({ types: undefined }),
    );
  });

  it('treats a commas-only type filter as no filter', async () => {
    // ?type=,,, → split(',') = ['','','',''] → empty items dropped → undefined
    await request(makeApp()).get('/api/transactions?type=,,,');
    expect(getTransactionsMock).toHaveBeenCalledWith(
      expect.any(String),
      'ADMIN',
      expect.objectContaining({ types: undefined }),
    );
  });

  it('passes undefined for absent minAmount and maxAmount filters', async () => {
    await request(makeApp()).get('/api/transactions');
    const call = getTransactionsMock.mock.calls[0][2];
    expect(call.minAmount).toBeUndefined();
    expect(call.maxAmount).toBeUndefined();
  });

  it('passes minAmount, maxAmount and limit as numbers when provided', async () => {
    await request(makeApp()).get('/api/transactions?minAmount=500&maxAmount=5000&limit=50');
    const call = getTransactionsMock.mock.calls[0][2];
    expect(call.minAmount).toBe(500);
    expect(call.maxAmount).toBe(5000);
    expect(call.limit).toBe(50);
  });

  it('passes uncategorized: true only for ?uncategorized=true, undefined otherwise', async () => {
    await request(makeApp()).get('/api/transactions?uncategorized=true');
    expect(getTransactionsMock.mock.calls[0][2].uncategorized).toBe(true);
    await request(makeApp()).get('/api/transactions');
    expect(getTransactionsMock.mock.calls[1][2].uncategorized).toBeUndefined();
  });

  it('passes the refund pickers\' refundable filter through, and refuses any other value', async () => {
    await request(makeApp()).get('/api/transactions?refundable=original&search=flight');
    expect(getTransactionsMock.mock.calls[0][2]).toMatchObject({ refundable: 'original', search: 'flight' });
    await request(makeApp()).get('/api/transactions?refundable=refund');
    expect(getTransactionsMock.mock.calls[1][2].refundable).toBe('refund');
    const bad = await request(makeApp()).get('/api/transactions?refundable=yes');
    expect(bad.status).toBe(422);
  });

  it('passes the link filters of a Reports drill-down through, and refuses a malformed id', async () => {
    const id = 'cmxomg13x001wd0ge66hrvjvl';
    await request(makeApp()).get(`/api/transactions?loanId=${id}&sipId=${id}&insurancePolicyId=${id}&subscriptionId=${id}`);
    expect(getTransactionsMock.mock.calls[0][2]).toMatchObject({ loanId: id, sipId: id, insurancePolicyId: id, subscriptionId: id });
    const holdings = { investmentId: id, fixedDepositId: id, recurringDepositId: id, goldHoldingId: id, realEstateId: id };
    await request(makeApp()).get(`/api/transactions?${new URLSearchParams(holdings)}`);
    expect(getTransactionsMock.mock.calls[1][2]).toMatchObject(holdings);
    const bad = await request(makeApp()).get('/api/transactions?loanId=abc');
    expect(bad.status).toBe(422);
  });
});

describe('GET /api/transactions — query validation (bad values are 422, never 500)', () => {
  it.each([
    ['type=BOGUS', 'type'],
    ['type=EXPENSE,BOGUS', 'type'],
    ['paymentMode=CHEQUE_BOUNCE', 'paymentMode'],
    ['categoryId=not-a-cuid', 'categoryId'],
    ['bankAccountId=not-a-cuid', 'bankAccountId'],
    ['cursor=not-a-cuid', 'cursor'],
    ['minAmount=abc', 'minAmount'],
    ['maxAmount=1e999', 'maxAmount'],
    ['limit=abc', 'limit'],
    ['limit=0', 'limit'],
    ['limit=-1', 'limit'],
    ['limit=2.5', 'limit'],
    ['startDate=garbage', 'startDate'],
    ['endDate=2025-13-45', 'endDate'],
    ['fy=garbage', 'fy'],
    ['fy=9999-99', 'fy'], // shape-valid but unstorable: FY end would be year 10000
    ['fy=2025-99', 'fy'],
    ['sort=zzz', 'sort'],
    ['endDate=0001-01-01', 'endDate'], // outside the supported 1900–2200 range
    ['startDate=9999-12-31', 'startDate'],
    ['sort=password:asc', 'sort'],
    ['uncategorized=false', 'uncategorized'], // only "true" is meaningful; anything else is a typo
    ['uncategorized=1', 'uncategorized'],
  ])('?%s → 422 naming %s, service not called', async (qs, field) => {
    const res = await request(makeApp()).get(`/api/transactions?${qs}`);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    // List items report by index ("type.1"), scalars by name ("limit").
    expect(Object.keys(res.body.errors).some((k) => k === field || k.startsWith(`${field}.`))).toBe(true);
    expect(getTransactionsMock).not.toHaveBeenCalled();
  });

  it('accepts every value the frontend actually sends (fetchTransactions + refund pickers)', async () => {
    const qs = [
      'fy=2025-26', 'limit=50', 'cursor=clm1234567890abcdefghij', 'search=coffee',
      'type=EXPENSE,INCOME', 'categoryId=clm1234567890abcdefghij,clm0987654321abcdefghij',
      'paymentMode=UPI', 'startDate=2025-04-01', 'endDate=2025-04-30',
    ].join('&');
    const res = await request(makeApp()).get(`/api/transactions?${qs}`);
    expect(res.status).toBe(200);
    expect(getTransactionsMock).toHaveBeenCalledWith(expect.any(String), 'ADMIN', expect.objectContaining({
      fy: '2025-26', limit: 50, search: 'coffee', types: ['EXPENSE', 'INCOME'], paymentModes: ['UPI'],
      categoryIds: ['clm1234567890abcdefghij', 'clm0987654321abcdefghij'],
      startDate: '2025-04-01', endDate: '2025-04-30',
    }));
  });

  it('keeps the limit contract: limit=500 (refund pickers) is accepted and left to pagination to cap', async () => {
    const res = await request(makeApp()).get('/api/transactions?type=EXPENSE&limit=500&sort=date:desc');
    expect(res.status).toBe(200);
    expect(getTransactionsMock.mock.calls[0][2]).toMatchObject({ limit: 500, sort: 'date:desc' });
  });

  it('accepts an ISO datetime date bound and amount sort', async () => {
    const res = await request(makeApp()).get('/api/transactions?startDate=2025-04-01T00:00:00.000Z&sort=amount:asc');
    expect(res.status).toBe(200);
  });

  it('treats a whitespace-only number as absent, not as 0', async () => {
    const res = await request(makeApp()).get('/api/transactions?minAmount=%20%20&limit=%20');
    expect(res.status).toBe(200);
    expect(getTransactionsMock.mock.calls[0][2]).toMatchObject({ minAmount: undefined, limit: undefined });
  });

  it('accepts a long search string (the command palette search box is unbounded)', async () => {
    const res = await request(makeApp()).get(`/api/transactions?search=${'a'.repeat(1000)}`);
    expect(res.status).toBe(200);
  });

  it('treats empty values as absent (?minAmount=&limit=&search=)', async () => {
    const res = await request(makeApp()).get('/api/transactions?minAmount=&limit=&search=&fy=');
    expect(res.status).toBe(200);
    expect(getTransactionsMock.mock.calls[0][2]).toMatchObject({
      minAmount: undefined, limit: undefined, search: undefined, fy: undefined,
    });
  });
});

describe('GET /api/transactions/export — query validation', () => {
  it('rejects a bad type filter with 422 instead of reaching Prisma', async () => {
    const res = await request(makeApp()).get('/api/transactions/export?type=BOGUS');
    expect(res.status).toBe(422);
    expect(getAllForExportMock).not.toHaveBeenCalled();
  });

  it('rejects a malformed date with 422', async () => {
    const res = await request(makeApp()).get('/api/transactions/export?startDate=garbage');
    expect(res.status).toBe(422);
  });

  it('rejects an invalid fy with 422 — same contract as the list, not a silent current-FY export', async () => {
    const res = await request(makeApp()).get('/api/transactions/export?fy=garbage');
    expect(res.status).toBe(422);
    expect(getAllForExportMock).not.toHaveBeenCalled();
  });
});

// ─── GET /api/transactions/export ─────────────────────────────────────────────

/** Valid CUID-format id for the admin-on-behalf-of export cases below. */
const EXPORT_TARGET_ID = 'clm1234567890abcdefghij';

describe('GET /api/transactions/export', () => {
  it('returns CSV content-type', async () => {
    getAllForExportMock.mockResolvedValue([MOCK_TX]);
    buildCsvMock.mockReturnValue('date,amount,description\n2025-01-01,1000,Coffee');
    const res = await request(makeApp()).get('/api/transactions/export?fy=2025-26');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
  });

  it('calls getAllTransactionsForExport and buildCsv', async () => {
    getAllForExportMock.mockResolvedValue([MOCK_TX]);
    buildCsvMock.mockReturnValue('csv-content');
    await request(makeApp()).get('/api/transactions/export?fy=2025-26');
    expect(getAllForExportMock).toHaveBeenCalled();
    expect(buildCsvMock).toHaveBeenCalled();
  });

  it('passes fy=undefined when fy param is absent (false branch, line 93)', async () => {
    getAllForExportMock.mockResolvedValue([]);
    buildCsvMock.mockReturnValue('');
    await request(makeApp()).get('/api/transactions/export');
    const call = getAllForExportMock.mock.calls[0];
    // args: (userId, role, filters) — filters.fy should be undefined
    expect(call[2]).toEqual(expect.objectContaining({ fy: undefined }));
  });

  it('a MEMBER exports only their own rows, ignoring any targetUserId', async () => {
    getAllForExportMock.mockResolvedValue([]);
    buildCsvMock.mockReturnValue('');
    await request(makeMemberApp()).get(`/api/transactions/export?targetUserId=${EXPORT_TARGET_ID}`);
    // MEMBER arm of the role ternary: effectiveUserId is forced to the requester's own id,
    // never the resolved targetUserId — a member must not be able to export another member.
    expect(getAllForExportMock.mock.calls[0][2]).toEqual(
      expect.objectContaining({ userId: MEMBER_USER.userId }),
    );
  });

  it('records the export: how many rows and whose, never the rows themselves', async () => {
    getAllForExportMock.mockResolvedValue([MOCK_TX, MOCK_TX]);
    buildCsvMock.mockReturnValue('csv');
    await request(makeApp()).get(`/api/transactions/export?fy=2025-26&targetUserId=${EXPORT_TARGET_ID}`);
    expect(recordAuditLog).toHaveBeenCalledWith({
      performedByUserId: 'admin-id',
      action: 'EXPORT',
      entityType: 'Transaction',
      entityId: 'export',
      newValue: { rows: 2, fy: '2025-26', userId: EXPORT_TARGET_ID },
    });
  });

  it("records an admin's whole-family export with no owner", async () => {
    getAllForExportMock.mockResolvedValue([]);
    buildCsvMock.mockReturnValue('');
    await request(makeApp()).get('/api/transactions/export');
    expect(vi.mocked(recordAuditLog).mock.calls.at(-1)![0].newValue).toEqual({ rows: 0, fy: expect.any(String) });
  });

  it('an ADMIN with targetUserId exports that member\'s rows', async () => {
    getAllForExportMock.mockResolvedValue([]);
    buildCsvMock.mockReturnValue('');
    await request(makeApp()).get(`/api/transactions/export?targetUserId=${EXPORT_TARGET_ID}`);
    expect(getAllForExportMock.mock.calls[0][2]).toEqual(
      expect.objectContaining({ userId: EXPORT_TARGET_ID }),
    );
  });
});

// ─── GET /api/transactions/:id ────────────────────────────────────────────────

describe('GET /api/transactions/:id', () => {
  it('returns 200 with the transaction', async () => {
    const res = await request(makeApp()).get('/api/transactions/tx-1');
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe('tx-1');
  });

  it('propagates AppError (e.g. 404 not found)', async () => {
    const { AppError } = await import('../../utils/AppError');
    getByIdMock.mockRejectedValue(AppError.notFound('Transaction'));
    const res = await request(makeApp()).get('/api/transactions/nonexistent');
    expect(res.status).toBe(404);
  });
});

// ─── POST /api/transactions ───────────────────────────────────────────────────

describe('POST /api/transactions', () => {
  const VALID_INCOME = {
    amount: 50000,
    type: 'INCOME',
    description: 'Salary',
    date: '2025-04-01',
  };

  it('returns 201 on valid INCOME transaction', async () => {
    const res = await request(makeApp()).post('/api/transactions').send(VALID_INCOME);
    expect(res.status).toBe(201);
    expect(createMock).toHaveBeenCalled();
  });

  it('accepts optional transaction remark', async () => {
    const res = await request(makeApp()).post('/api/transactions').send({ ...VALID_INCOME, remark: 'NEFT salary credit' });
    expect(res.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith('admin-id', { ...VALID_INCOME, remark: 'NEFT salary credit', tags: [], isRecurring: false });
  });

  it('passes on which tags and category the add dialog filled from history', async () => {
    createMock.mockResolvedValue({ id: 'tx-1' });
    await request(makeApp()).post('/api/transactions')
      .send({ ...VALID_INCOME, tags: ['Food'], learnedTags: [' food '], categoryLearned: true });
    expect(createMock).toHaveBeenCalledWith('admin-id', expect.objectContaining({
      tags: ['Food'], learnedTags: ['food'], categoryLearned: true,
    }));
  });

  it('returns 422 when amount is negative', async () => {
    const res = await request(makeApp()).post('/api/transactions').send({ ...VALID_INCOME, amount: -100 });
    expect(res.status).toBe(422);
  });

  it('returns 422 when type is invalid', async () => {
    const res = await request(makeApp()).post('/api/transactions').send({ ...VALID_INCOME, type: 'INVALID' });
    expect(res.status).toBe(422);
  });

  it('returns 422 for TRANSFER without transferToAccountId', async () => {
    const res = await request(makeApp()).post('/api/transactions').send({
      ...VALID_INCOME,
      type: 'TRANSFER',
    });
    expect(res.status).toBe(422);
    expect(res.body.errors?.['transferToAccountId']).toBeDefined();
  });

  it('returns 422 when description is empty', async () => {
    const res = await request(makeApp()).post('/api/transactions').send({ ...VALID_INCOME, description: '' });
    expect(res.status).toBe(422);
  });
});

// ─── PUT /api/transactions/:id ────────────────────────────────────────────────

describe('PUT /api/transactions/:id', () => {
  it('returns 200 with updated transaction', async () => {
    const res = await request(makeApp()).put('/api/transactions/tx-1').send({ description: 'Updated', remark: 'Updated remark' });
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', { description: 'Updated', remark: 'Updated remark' });
  });

  it('passes confirmLearned through to the service, and rejects a non-boolean', async () => {
    const res = await request(makeApp()).put('/api/transactions/tx-1').send({ description: 'Updated', confirmLearned: true });
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', { description: 'Updated', confirmLearned: true });
    expect((await request(makeApp()).put('/api/transactions/tx-1').send({ confirmLearned: 'yes' })).status).toBe(422);
  });

  it('returns 422 when type TRANSFER is passed (TRANSFER edits not supported)', async () => {
    const res = await request(makeApp()).put('/api/transactions/tx-1').send({ type: 'TRANSFER' });
    expect(res.status).toBe(422);
  });
});

// ─── POST /api/transactions/bulk/assign-account ─────────────────────────────

describe('POST /api/transactions/bulk/assign-account', () => {
  const ACC = 'clm1234567890abcdefghij';
  const IDS = ['clm1234567890abcdefgh01', 'clm1234567890abcdefgh02'];
  const RESULT = { assigned: 2, supersededByAnchor: 0, skipped: { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 0 } };

  it('assigns the rows as the requester and returns the counts', async () => {
    assignMock.mockResolvedValue(RESULT);
    const res = await request(makeMemberApp())
      .post('/api/transactions/bulk/assign-account')
      .send({ ids: IDS, bankAccountId: ACC });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(RESULT);
    expect(assignMock).toHaveBeenCalledWith(IDS, ACC, 'member-id', 'MEMBER');
  });

  it('records one audit entry for the batch, against the account', async () => {
    assignMock.mockResolvedValue(RESULT);
    await request(makeApp()).post('/api/transactions/bulk/assign-account').send({ ids: IDS, bankAccountId: ACC });
    expect(auditMock).toHaveBeenCalledTimes(1);
    expect(auditMock).toHaveBeenCalledWith({
      performedByUserId: 'admin-id',
      action: 'ASSIGN_TRANSACTIONS',
      entityType: 'BankAccount',
      entityId: ACC,
      newValue: { transactionIds: IDS, ...RESULT },
    });
  });

  it('records nothing when nothing moved', async () => {
    assignMock.mockResolvedValue({ ...RESULT, assigned: 0 });
    const res = await request(makeApp()).post('/api/transactions/bulk/assign-account').send({ ids: IDS, bankAccountId: ACC });
    expect(res.status).toBe(200);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it.each([
    ['no ids', { ids: [], bankAccountId: ACC }],
    ['more than 500 ids', { ids: Array.from({ length: 501 }, () => IDS[0]), bankAccountId: ACC }],
    ['a malformed id', { ids: ['nope'], bankAccountId: ACC }],
    ['no account', { ids: IDS }],
  ])('rejects %s with 422, before touching anything', async (_label, body) => {
    const res = await request(makeApp()).post('/api/transactions/bulk/assign-account').send(body);
    expect(res.status).toBe(422);
    expect(assignMock).not.toHaveBeenCalled();
  });
});

// ─── POST /api/transactions/:id/convert-to-transfer ──────────────────────────

describe('POST /api/transactions/:id/convert-to-transfer', () => {
  it('returns 200 and converts transaction to transfer', async () => {
    const body = {
      transferToAccountId: 'clm1234567890abcdefghij',
      adjustDestinationBalance: false,
    };
    const res = await request(makeApp()).post('/api/transactions/tx-1/convert-to-transfer').send(body);
    expect(res.status).toBe(200);
    expect(convertMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', {
      ...body,
      adjustSourceBalance: false,
    });
  });

  it('defaults adjustDestinationBalance to false', async () => {
    const res = await request(makeApp())
      .post('/api/transactions/tx-1/convert-to-transfer')
      .send({ transferToAccountId: 'clm1234567890abcdefghij' });
    expect(res.status).toBe(200);
    expect(convertMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', {
      transferToAccountId: 'clm1234567890abcdefghij',
      adjustDestinationBalance: false,
      adjustSourceBalance: false,
    });
  });

  it('accepts source account for incoming credit card payment conversion', async () => {
    const body = {
      transferFromAccountId: 'clm1234567890abcdefghij',
      adjustSourceBalance: true,
    };
    const res = await request(makeApp()).post('/api/transactions/tx-1/convert-to-transfer').send(body);
    expect(res.status).toBe(200);
    expect(convertMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', {
      ...body,
      adjustDestinationBalance: false,
    });
  });
});

// ─── POST /api/transactions/:id/convert-to-sip ───────────────────────────────

describe('POST /api/transactions/:id/convert-to-sip', () => {
  it('returns 200 and marks transaction as SIP without units/nav', async () => {
    const body = { sipId: 'clm1234567890abcdefghij' };
    const res = await request(makeApp()).post('/api/transactions/tx-1/convert-to-sip').send(body);
    expect(res.status).toBe(200);
    expect(convertToSIPMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', body);
  });

  it('returns 200 and forwards units/nav when provided together', async () => {
    const body = { sipId: 'clm1234567890abcdefghij', units: 12.3456, nav: 81 };
    const res = await request(makeApp()).post('/api/transactions/tx-1/convert-to-sip').send(body);
    expect(res.status).toBe(200);
    expect(convertToSIPMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', body);
  });

  it('returns 422 when only units is provided', async () => {
    const res = await request(makeApp())
      .post('/api/transactions/tx-1/convert-to-sip')
      .send({ sipId: 'clm1234567890abcdefghij', units: 12.3456 });
    expect(res.status).toBe(422);
    expect(convertToSIPMock).not.toHaveBeenCalled();
  });
});

// ─── PUT/DELETE /api/transactions/:id/sip-link ───────────────────────────────

describe('PUT /api/transactions/:id/sip-link', () => {
  it('returns 200 and updates a mistaken SIP link', async () => {
    const body = { sipId: 'clm1234567890abcdefghij', units: 10, nav: 100 };
    const res = await request(makeApp()).put('/api/transactions/tx-1/sip-link').send(body);
    expect(res.status).toBe(200);
    expect(updateSIPLinkMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', body);
  });

  it('returns 422 when only nav is provided', async () => {
    const res = await request(makeApp())
      .put('/api/transactions/tx-1/sip-link')
      .send({ sipId: 'clm1234567890abcdefghij', nav: 100 });
    expect(res.status).toBe(422);
    expect(updateSIPLinkMock).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/transactions/:id/sip-link', () => {
  it('returns 200 and removes SIP link', async () => {
    const res = await request(makeApp()).delete('/api/transactions/tx-1/sip-link');
    expect(res.status).toBe(200);
    expect(removeSIPLinkMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN');
  });
});

// ─── PUT/DELETE /api/transactions/:id/policy-link ────────────────────────────

describe('PUT /api/transactions/:id/policy-link', () => {
  it('returns 200 and links transaction to an insurance policy', async () => {
    const body = { insurancePolicyId: 'clm1234567890abcdefghij' };
    const res = await request(makeApp()).put('/api/transactions/tx-1/policy-link').send(body);
    expect(res.status).toBe(200);
    expect(updatePolicyLinkMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', body);
  });

  it('returns 422 when insurancePolicyId is invalid', async () => {
    const res = await request(makeApp()).put('/api/transactions/tx-1/policy-link').send({ insurancePolicyId: 'bad' });
    expect(res.status).toBe(422);
    expect(updatePolicyLinkMock).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/transactions/:id/policy-link', () => {
  it('returns 200 and removes policy link', async () => {
    const res = await request(makeApp()).delete('/api/transactions/tx-1/policy-link');
    expect(res.status).toBe(200);
    expect(removePolicyLinkMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN');
  });
});

// ─── Loan links: PUT/DELETE /:id/loan-link, POST /bulk/loan-link ─────────────

describe('PUT /api/transactions/:id/loan-link', () => {
  it('links the row as the requester and records the change', async () => {
    const body = { loanId: 'clm1234567890abcdefghij' };
    const res = await request(makeApp()).put('/api/transactions/tx-1/loan-link').send(body);
    expect(res.status).toBe(200);
    expect(updateLoanLinkMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', body);
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'UPDATE', entityType: 'Transaction', newValue: expect.objectContaining({ loanId: body.loanId }),
    }));
  });

  it('returns 422 for a malformed loan id', async () => {
    const res = await request(makeApp()).put('/api/transactions/tx-1/loan-link').send({ loanId: 'bad' });
    expect(res.status).toBe(422);
    expect(updateLoanLinkMock).not.toHaveBeenCalled();
  });
});

describe('holding links: /:id/asset-link, /:id/asset-link-options, /asset-link-count', () => {
  const HOLDING = 'clm1234567890abcdefghij';

  it('PUT links the row as the requester and records the change', async () => {
    const body = { kind: 'FIXED_DEPOSIT', id: HOLDING };
    const res = await request(makeApp()).put('/api/transactions/tx-1/asset-link').send(body);
    expect(res.status).toBe(200);
    expect(updateAssetLinkMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', body);
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'UPDATE', entityType: 'Transaction', oldValue: MOCK_TX,
      newValue: expect.objectContaining({ fixedDepositId: HOLDING }),
    }));
  });

  it('PUT refuses an unknown kind or a malformed id with 422', async () => {
    expect((await request(makeApp()).put('/api/transactions/tx-1/asset-link').send({ kind: 'CAR', id: HOLDING })).status).toBe(422);
    expect((await request(makeApp()).put('/api/transactions/tx-1/asset-link').send({ kind: 'GOLD', id: 'bad' })).status).toBe(422);
    expect(updateAssetLinkMock).not.toHaveBeenCalled();
  });

  it('DELETE unlinks the row and records the change', async () => {
    const res = await request(makeMemberApp()).delete('/api/transactions/tx-1/asset-link');
    expect(res.status).toBe(200);
    expect(removeAssetLinkMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER');
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ newValue: expect.objectContaining({ fixedDepositId: null }) }));
  });

  it('PUT and DELETE /:id/advance-tax-link validate FY, delegate, and audit; GET ?advanceTaxFy= filters', async () => {
    updateAdvanceTaxLinkMock.mockResolvedValue({ ...MOCK_TX, advanceTaxFy: '2026-27' });
    removeAdvanceTaxLinkMock.mockResolvedValue({ ...MOCK_TX, advanceTaxFy: null });

    const putRes = await request(makeMemberApp()).put('/api/transactions/tx-1/advance-tax-link').send({ fy: '2026-27' });
    expect(putRes.status).toBe(200);
    expect(updateAdvanceTaxLinkMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER', { fy: '2026-27' });
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'UPDATE', entityType: 'Transaction', newValue: expect.objectContaining({ advanceTaxFy: '2026-27' }),
    }));

    expect((await request(makeMemberApp()).put('/api/transactions/tx-1/advance-tax-link').send({ fy: '2026-99' })).status).toBe(422);

    const delRes = await request(makeMemberApp()).delete('/api/transactions/tx-1/advance-tax-link');
    expect(delRes.status).toBe(200);
    expect(removeAdvanceTaxLinkMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER');

    const listRes = await request(makeMemberApp()).get('/api/transactions?advanceTaxFy=2026-27');
    expect(listRes.status).toBe(200);
    expect(getTransactionsMock).toHaveBeenCalledWith('member-id', 'MEMBER', expect.objectContaining({ advanceTaxFy: '2026-27' }));
  });

  it('GET options returns what the row can be linked to', async () => {
    assetOptionsMock.mockResolvedValue({ GOLD: [] });
    const res = await request(makeMemberApp()).get('/api/transactions/tx-1/asset-link-options');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ GOLD: [] });
    expect(assetOptionsMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER');
  });

  it('GET count answers for one holding (not taken by GET /:id) and validates the query', async () => {
    assetCountMock.mockResolvedValue({ count: 4, recurringRuleCount: 2 });
    const res = await request(makeMemberApp()).get(`/api/transactions/asset-link-count?kind=GOLD&id=${HOLDING}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ count: 4, recurringRuleCount: 2 });
    expect(assetCountMock).toHaveBeenCalledWith('GOLD', HOLDING, 'member-id', 'MEMBER');
    expect(getByIdMock).not.toHaveBeenCalled();
    expect((await request(makeMemberApp()).get('/api/transactions/asset-link-count?kind=GOLD')).status).toBe(422);
  });

  it('GET /asset-link-options (registered before /:id) scopes MEMBER to self and ADMIN to target or Everyone', async () => {
    listAssetOptionsMock.mockResolvedValue({ INVESTMENT: [], FIXED_DEPOSIT: [], RECURRING_DEPOSIT: [], GOLD: [], REAL_ESTATE: [] });

    const memberRes = await request(makeMemberApp()).get(`/api/transactions/asset-link-options?targetUserId=${HOLDING}`);
    expect(memberRes.status).toBe(200);
    expect(listAssetOptionsMock).toHaveBeenCalledWith('member-id', 'MEMBER');
    expect(getByIdMock).not.toHaveBeenCalled();

    const adminAll = await request(makeApp()).get('/api/transactions/asset-link-options');
    expect(adminAll.status).toBe(200);
    expect(listAssetOptionsMock).toHaveBeenLastCalledWith(undefined, 'ADMIN');

    userFindFirstMock.mockResolvedValueOnce({ id: HOLDING });
    const adminOne = await request(makeApp()).get(`/api/transactions/asset-link-options?targetUserId=${HOLDING}`);
    expect(adminOne.status).toBe(200);
    expect(listAssetOptionsMock).toHaveBeenLastCalledWith(HOLDING, 'ADMIN');

    expect((await request(makeApp()).get('/api/transactions/asset-link-options?targetUserId=bad')).status).toBe(400);
    userFindFirstMock.mockResolvedValueOnce(null);
    expect((await request(makeApp()).get(`/api/transactions/asset-link-options?targetUserId=${HOLDING}`)).status).toBe(404);
  });
});

describe('POST /api/transactions/bulk/asset-link', () => {
  const HOLDING = 'clm1234567890abcdefghij';
  const IDS = ['clm1234567890abcdefgh01', 'clm1234567890abcdefgh02'];
  const RESULT = { linked: 2, skipped: { notFound: 0, alreadyLinked: 0, notEligible: 0, notOwned: 0 } };

  it('links as the requester, returns the counts and records one audit entry under the holding entityType', async () => {
    bulkAssetLinkMock.mockResolvedValue(RESULT);
    const res = await request(makeMemberApp())
      .post('/api/transactions/bulk/asset-link')
      .send({ ids: IDS, kind: 'FIXED_DEPOSIT', id: HOLDING });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(RESULT);
    expect(bulkAssetLinkMock).toHaveBeenCalledWith(IDS, { kind: 'FIXED_DEPOSIT', id: HOLDING }, 'member-id', 'MEMBER');
    expect(auditMock).toHaveBeenCalledTimes(1);
    expect(auditMock).toHaveBeenCalledWith({
      performedByUserId: 'member-id',
      action: 'LINK_TRANSACTIONS',
      entityType: 'FixedDeposit',
      entityId: HOLDING,
      newValue: { transactionIds: IDS, kind: 'FIXED_DEPOSIT', ...RESULT },
    });
  });

  it('records no audit log when nothing was linked', async () => {
    bulkAssetLinkMock.mockResolvedValue({ ...RESULT, linked: 0 });
    const res = await request(makeApp())
      .post('/api/transactions/bulk/asset-link')
      .send({ ids: IDS, kind: 'GOLD', id: HOLDING });
    expect(res.status).toBe(200);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it.each([
    ['no ids', { ids: [], kind: 'GOLD', id: HOLDING }],
    ['more than 500 ids', { ids: Array.from({ length: 501 }, () => IDS[0]), kind: 'GOLD', id: HOLDING }],
    ['unknown kind', { ids: IDS, kind: 'CAR', id: HOLDING }],
    ['malformed holding id', { ids: IDS, kind: 'GOLD', id: 'bad' }],
  ])('returns 422 for %s', async (_label, body) => {
    const res = await request(makeApp()).post('/api/transactions/bulk/asset-link').send(body);
    expect(res.status).toBe(422);
    expect(bulkAssetLinkMock).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/transactions/:id/loan-link', () => {
  it('unlinks the row and records the change', async () => {
    const res = await request(makeMemberApp()).delete('/api/transactions/tx-1/loan-link');
    expect(res.status).toBe(200);
    expect(removeLoanLinkMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER');
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ newValue: expect.objectContaining({ loanId: null }) }));
  });
});

describe('POST /api/transactions/bulk/loan-link', () => {
  const LOAN = 'clm1234567890abcdefghij';
  const IDS = ['clm1234567890abcdefgh01', 'clm1234567890abcdefgh02'];
  const RESULT = { linked: 2, skipped: { notFound: 0, alreadyLinked: 0, notEligible: 0, prepayment: 0, loanNotOwned: 0 } };

  it('links as the requester, returns the counts and records one entry under the loan', async () => {
    bulkLoanLinkMock.mockResolvedValue(RESULT);
    const res = await request(makeMemberApp()).post('/api/transactions/bulk/loan-link').send({ ids: IDS, loanId: LOAN });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(RESULT);
    expect(bulkLoanLinkMock).toHaveBeenCalledWith(IDS, LOAN, 'member-id', 'MEMBER');
    expect(auditMock).toHaveBeenCalledTimes(1);
    expect(auditMock).toHaveBeenCalledWith({
      performedByUserId: 'member-id',
      action: 'LINK_TRANSACTIONS',
      entityType: 'Loan',
      entityId: LOAN,
      newValue: { transactionIds: IDS, ...RESULT },
    });
  });

  it('records nothing when nothing was linked', async () => {
    bulkLoanLinkMock.mockResolvedValue({ ...RESULT, linked: 0 });
    const res = await request(makeApp()).post('/api/transactions/bulk/loan-link').send({ ids: IDS, loanId: LOAN });
    expect(res.status).toBe(200);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it.each([
    ['no ids', { ids: [], loanId: LOAN }],
    ['more than 500 ids', { ids: Array.from({ length: 501 }, () => IDS[0]), loanId: LOAN }],
    ['a malformed loan id', { ids: IDS, loanId: 'bad' }],
  ])('returns 422 for %s', async (_label, body) => {
    const res = await request(makeApp()).post('/api/transactions/bulk/loan-link').send(body);
    expect(res.status).toBe(422);
    expect(bulkLoanLinkMock).not.toHaveBeenCalled();
  });
});

// ─── PUT/DELETE /api/transactions/:id/refund-link ────────────────────────────

describe('PUT /api/transactions/:id/refund-link', () => {
  it('returns 200 and links income transaction to original expense', async () => {
    const body = { refundForTransactionId: 'clm1234567890abcdefghij' };
    const res = await request(makeApp()).put('/api/transactions/tx-1/refund-link').send(body);
    expect(res.status).toBe(200);
    expect(updateRefundLinkMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', body);
  });

  it('returns 422 when refundForTransactionId is invalid', async () => {
    const res = await request(makeApp()).put('/api/transactions/tx-1/refund-link').send({ refundForTransactionId: 'bad' });
    expect(res.status).toBe(422);
    expect(updateRefundLinkMock).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/transactions/:id/refund-link', () => {
  it('returns 200 and removes refund link', async () => {
    const res = await request(makeApp()).delete('/api/transactions/tx-1/refund-link');
    expect(res.status).toBe(200);
    expect(removeRefundLinkMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN');
  });
});

// ─── DELETE /api/transactions/:id ─────────────────────────────────────────────

describe('DELETE /api/transactions/:id', () => {
  it('returns 204 on successful soft delete', async () => {
    const res = await request(makeApp()).delete('/api/transactions/tx-1');
    expect(res.status).toBe(204);
    expect(softDeleteMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN');
  });

  it('propagates AppError 403 when user does not own transaction', async () => {
    const { AppError } = await import('../../utils/AppError');
    softDeleteMock.mockRejectedValue(AppError.forbidden());
    const res = await request(makeApp()).delete('/api/transactions/tx-99');
    expect(res.status).toBe(403);
  });

  it('audits with the URL param for entityId when the soft delete resolves falsy', async () => {
    softDeleteMock.mockResolvedValue(undefined);
    await request(makeApp()).delete('/api/transactions/tx-1');
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DELETE',
      entityType: 'Transaction',
      entityId: 'tx-1',
    }));
  });

  it('prefers the deleted row\'s own id for entityId when the service returns a record', async () => {
    // id deliberately differs from the URL param so this proves the left arm ran.
    softDeleteMock.mockResolvedValue({ id: 'deleted-tx-id' });
    await request(makeApp()).delete('/api/transactions/tx-1');
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'deleted-tx-id' }));
  });
});

// ─── GET /api/transactions/:id/transfer-counterpart-candidates ────────────────

describe('GET /api/transactions/:id/transfer-counterpart-candidates', () => {
  const VALID_ACCOUNT_ID = 'clm1234567890abcdefghij';

  it('returns 200 with the candidate list', async () => {
    counterpartCandidatesMock.mockResolvedValue([{ id: 'tx-2', amount: 1000 }]);
    const res = await request(makeApp())
      .get(`/api/transactions/tx-1/transfer-counterpart-candidates?bankAccountId=${VALID_ACCOUNT_ID}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('forwards the transaction id, requester identity and account filter to the service', async () => {
    await request(makeApp())
      .get(`/api/transactions/tx-1/transfer-counterpart-candidates?bankAccountId=${VALID_ACCOUNT_ID}`);
    expect(counterpartCandidatesMock).toHaveBeenCalledWith('tx-1', 'admin-id', 'ADMIN', VALID_ACCOUNT_ID);
  });

  it('scopes to the requesting MEMBER rather than trusting the URL', async () => {
    await request(makeMemberApp())
      .get(`/api/transactions/tx-1/transfer-counterpart-candidates?bankAccountId=${VALID_ACCOUNT_ID}`);
    expect(counterpartCandidatesMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER', VALID_ACCOUNT_ID);
  });

  it('returns 422 when bankAccountId is not a CUID', async () => {
    const res = await request(makeApp())
      .get('/api/transactions/tx-1/transfer-counterpart-candidates?bankAccountId=not-a-cuid');
    expect(res.status).toBe(422);
    expect(counterpartCandidatesMock).not.toHaveBeenCalled();
  });

  it('returns 422 when bankAccountId is missing entirely', async () => {
    const res = await request(makeApp())
      .get('/api/transactions/tx-1/transfer-counterpart-candidates');
    expect(res.status).toBe(422);
  });
});

describe('GET /api/transactions/suggest', () => {
  const suggestMock = suggestForNewTransaction as unknown as ReturnType<typeof vi.fn>;
  const SUGGESTION = { categoryId: 'cat-1', categorySource: 'memory', paymentMode: 'UPI', tags: ['food'] };

  it("suggests for the requester's own transaction (not routed to GET /:id)", async () => {
    suggestMock.mockResolvedValue(SUGGESTION);
    const res = await request(makeMemberApp()).get('/api/transactions/suggest?description=%20Swiggy%20order&type=EXPENSE');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(SUGGESTION);
    expect(suggestMock).toHaveBeenCalledWith('member-id', { description: 'Swiggy order', type: 'EXPENSE' });
    expect(getByIdMock).not.toHaveBeenCalled();
  });

  it("uses the family member's history when an admin adds for them", async () => {
    suggestMock.mockResolvedValue(SUGGESTION);
    userFindFirstMock.mockResolvedValue({ id: 'clm1234567890abcdefghij' });
    const res = await request(makeApp())
      .get('/api/transactions/suggest?description=Swiggy&type=INCOME&targetUserId=clm1234567890abcdefghij');
    expect(res.status).toBe(200);
    expect(suggestMock).toHaveBeenCalledWith('clm1234567890abcdefghij', { description: 'Swiggy', type: 'INCOME' });
  });

  it('rejects a missing description or a transfer', async () => {
    expect((await request(makeApp()).get('/api/transactions/suggest?description=%20&type=EXPENSE')).status).toBe(422);
    expect((await request(makeApp()).get('/api/transactions/suggest?description=x&type=TRANSFER')).status).toBe(422);
    expect(suggestMock).not.toHaveBeenCalled();
  });
});

describe('GET /api/transactions/:id/suggestion', () => {
  const linksMock = suggestLinksForTransaction as unknown as ReturnType<typeof vi.fn>;
  const LINKS = { transfer: { accountId: 'acc-2', count: 5, total: 6 }, sip: null, policy: null };

  it('loads the row with the requester\'s access check and suggests from it', async () => {
    const row = { id: 'tx-1', userId: 'member-id' };
    getByIdMock.mockResolvedValue(row);
    linksMock.mockResolvedValue(LINKS);
    const res = await request(makeMemberApp()).get('/api/transactions/tx-1/suggestion');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(LINKS);
    expect(getByIdMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER');
    expect(linksMock).toHaveBeenCalledWith(row);
  });

  it('suggests nothing for a row the requester may not read', async () => {
    const { AppError } = await import('../../utils/AppError');
    getByIdMock.mockRejectedValue(AppError.forbidden());
    const res = await request(makeMemberApp()).get('/api/transactions/tx-9/suggestion');
    expect(res.status).toBe(403);
    expect(linksMock).not.toHaveBeenCalled();
  });
});

// ─── GET /api/transactions/summary ────────────────────────────────────────────

describe('GET /api/transactions/summary', () => {
  it('passes the list\'s filters, without paging', async () => {
    const res = await request(makeApp()).get('/api/transactions/summary?fy=2026-27&type=EXPENSE&categoryId=clm1234567890abcdefghij&search=swiggy&limit=50');
    expect(res.status).toBe(200);
    expect(res.body.data.count).toBe(3);
    const filters = summaryMock.mock.calls[0][2];
    expect(summaryMock.mock.calls[0].slice(0, 2)).toEqual(['admin-id', 'ADMIN']);
    expect(filters).toMatchObject({
      fy: '2026-27', types: ['EXPENSE'], categoryIds: ['clm1234567890abcdefghij'], search: 'swiggy', userId: undefined,
    });
    expect(filters).not.toHaveProperty('limit');
    expect(filters).not.toHaveProperty('cursor');
    expect(getByIdMock).not.toHaveBeenCalled(); // not swallowed by GET /:id
  });

  it('scopes a member to their own rows', async () => {
    await request(makeMemberApp()).get('/api/transactions/summary?targetUserId=clm1234567890abcdefghij');
    expect(summaryMock.mock.calls[0][2].userId).toBe('member-id');
  });

  it('lets an admin pick a member, and rejects a bad id', async () => {
    await request(makeApp()).get('/api/transactions/summary?userId=clm1234567890abcdefghij');
    expect(summaryMock.mock.calls[0][2].userId).toBe('clm1234567890abcdefghij');
    const bad = await request(makeApp()).get('/api/transactions/summary?targetUserId=nope');
    expect(bad.status).toBe(400);
  });

  it('rejects an invalid filter with 422', async () => {
    const res = await request(makeApp()).get('/api/transactions/summary?type=NOPE');
    expect(res.status).toBe(422);
    expect(summaryMock).not.toHaveBeenCalled();
  });
});

// ─── GET /api/transactions/:id/payee-history ──────────────────────────────────

describe('GET /api/transactions/:id/payee-history', () => {
  it('returns the history for the requester', async () => {
    const res = await request(makeMemberApp()).get('/api/transactions/tx-1/payee-history');
    expect(res.status).toBe(200);
    expect(res.body.data.merchant).toBe('swiggy');
    expect(payeeHistoryMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER');
  });
});

// ─── One-sided transfers (untracked account) ──────────────────────────────────

describe('one-sided transfer routes', () => {
  const ACCT_A = 'clm1234567890abcdefghij';
  const ACCT_B = 'clm0987654321jihgfedcba';

  it('POST /api/transactions accepts outgoing and incoming untracked transfers and rejects invalid combinations', async () => {
    const outRes = await request(makeApp()).post('/api/transactions').send({
      type: 'TRANSFER',
      untrackedAccount: true,
      bankAccountId: ACCT_A,
      transferExternalAccount: '  Zerodha  ',
      amount: 10000,
      description: 'To Zerodha',
      date: '2026-06-15',
    });
    expect(outRes.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith('admin-id', expect.objectContaining({
      type: 'TRANSFER',
      untrackedAccount: true,
      bankAccountId: ACCT_A,
      transferExternalAccount: 'Zerodha',
    }));

    const inRes = await request(makeApp()).post('/api/transactions').send({
      type: 'TRANSFER',
      untrackedAccount: true,
      transferToAccountId: ACCT_B,
      amount: 5000,
      description: 'From external',
      date: '2026-06-15',
    });
    expect(inRes.status).toBe(201);

    // Neither account
    expect((await request(makeApp()).post('/api/transactions').send({
      type: 'TRANSFER', untrackedAccount: true, amount: 1000, description: 'Bad', date: '2026-06-15',
    })).status).toBe(422);

    // Both accounts
    expect((await request(makeApp()).post('/api/transactions').send({
      type: 'TRANSFER', untrackedAccount: true, bankAccountId: ACCT_A, transferToAccountId: ACCT_B, amount: 1000, description: 'Bad', date: '2026-06-15',
    })).status).toBe(422);

    // transferExternalAccount without untrackedAccount
    expect((await request(makeApp()).post('/api/transactions').send({
      type: 'TRANSFER', transferToAccountId: ACCT_B, transferExternalAccount: 'Ext', amount: 1000, description: 'Bad', date: '2026-06-15',
    })).status).toBe(422);

    // untrackedAccount / transferExternalAccount on EXPENSE
    expect((await request(makeApp()).post('/api/transactions').send({
      type: 'EXPENSE', untrackedAccount: true, amount: 1000, description: 'Bad', date: '2026-06-15',
    })).status).toBe(422);
    expect((await request(makeApp()).post('/api/transactions').send({
      type: 'EXPENSE', transferExternalAccount: 'Ext', amount: 1000, description: 'Bad', date: '2026-06-15',
    })).status).toBe(422);

    // Over 120 chars
    expect((await request(makeApp()).post('/api/transactions').send({
      type: 'TRANSFER', untrackedAccount: true, bankAccountId: ACCT_A, transferExternalAccount: 'a'.repeat(121), amount: 1000, description: 'Bad', date: '2026-06-15',
    })).status).toBe(422);
  });

  it('POST /api/transactions/:id/convert-to-transfer accepts untrackedAccount and rejects mutually exclusive fields', async () => {
    const ok = await request(makeMemberApp()).post('/api/transactions/tx-1/convert-to-transfer').send({
      untrackedAccount: true,
      transferExternalAccount: '  External Bank  ',
    });
    expect(ok.status).toBe(200);
    expect(convertMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER', expect.objectContaining({
      untrackedAccount: true,
      transferExternalAccount: 'External Bank',
    }));

    expect((await request(makeMemberApp()).post('/api/transactions/tx-1/convert-to-transfer').send({
      untrackedAccount: true, transferToAccountId: ACCT_A,
    })).status).toBe(422);

    expect((await request(makeMemberApp()).post('/api/transactions/tx-1/convert-to-transfer').send({
      untrackedAccount: true, adjustDestinationBalance: true,
    })).status).toBe(422);

    expect((await request(makeMemberApp()).post('/api/transactions/tx-1/convert-to-transfer').send({
      transferToAccountId: ACCT_A, transferExternalAccount: 'Ext',
    })).status).toBe(422);
  });

  it('DELETE /api/transactions/:id/transfer-link unmarks a one-sided transfer and writes an audit log', async () => {
    const res = await request(makeMemberApp()).delete('/api/transactions/tx-1/transfer-link');
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Transfer mark removed');
    expect(getByIdMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER');
    expect(unmarkTransferMock).toHaveBeenCalledWith('tx-1', 'member-id', 'MEMBER');
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'member-id',
      action: 'UPDATE',
      entityType: 'Transaction',
      entityId: 'tx-1',
    }));
  });
});
