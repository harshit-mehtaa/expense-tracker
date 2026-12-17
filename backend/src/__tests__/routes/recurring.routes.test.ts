/**
 * Route integration tests for /api/recurring.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import cookieParser from 'cookie-parser';

const ADMIN_USER = { userId: 'admin-id', email: 'admin@example.com', role: 'ADMIN' as const };
const MEMBER_USER = { userId: 'u1', email: 'a@b.com', role: 'MEMBER' as const };
const VALID_TARGET_ID = 'clm1234567890abcdefghij';

vi.mock('../../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = (req as any).__testUser ?? MEMBER_USER;
    next();
  },
}));

vi.mock('../../config/prisma', () => {
  const prisma = { user: { findFirst: vi.fn() } };
  return { default: prisma, prisma };
});

vi.mock('../../services/recurringService', () => ({
  listRecurringRules: vi.fn(),
  createRecurringRule: vi.fn(),
  updateRecurringRule: vi.fn(),
  deleteRecurringRule: vi.fn(),
  generateDueRecurringTransactions: vi.fn(),
  generateDueRecurringTransactionsForAllUsers: vi.fn(),
}));

vi.mock('../../services/auditService', () => ({ recordAuditLog: vi.fn() }));

import recurringRouter from '../../routes/recurring';
import { recordAuditLog } from '../../services/auditService';
import * as svc from '../../services/recurringService';
import { prisma } from '../../config/prisma';
import { makeApp } from '../helpers/makeApp';
import { errorHandler } from '../../middleware/errorHandler';

function makeAdminApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use((req: any, _res: any, next: any) => { req.__testUser = ADMIN_USER; next(); });
  app.use('/api/recurring', recurringRouter);
  app.use(errorHandler);
  return app;
}

const app = makeApp(recurringRouter, '/api/recurring');
const adminApp = makeAdminApp();

const listMock = svc.listRecurringRules as ReturnType<typeof vi.fn>;
const createMock = svc.createRecurringRule as ReturnType<typeof vi.fn>;
const updateMock = svc.updateRecurringRule as ReturnType<typeof vi.fn>;
const deleteMock = svc.deleteRecurringRule as ReturnType<typeof vi.fn>;
const generateMock = svc.generateDueRecurringTransactions as ReturnType<typeof vi.fn>;
const generateAllMock = svc.generateDueRecurringTransactionsForAllUsers as ReturnType<typeof vi.fn>;
const findFirstMock = prisma.user.findFirst as ReturnType<typeof vi.fn>;

const MOCK_RULE = {
  id: 'rule-1',
  amount: 5000,
  type: 'EXPENSE',
  description: 'Monthly rent',
  frequency: 'MONTHLY',
  isActive: true,
};

const VALID_BODY = {
  amount: 5000,
  type: 'EXPENSE',
  description: 'Monthly rent',
  frequency: 'MONTHLY',
};

beforeEach(() => {
  vi.clearAllMocks();
  listMock.mockResolvedValue([MOCK_RULE]);
  createMock.mockResolvedValue({ ...MOCK_RULE, id: 'rule-new' });
  updateMock.mockResolvedValue(MOCK_RULE);
  deleteMock.mockResolvedValue(undefined);
  generateMock.mockResolvedValue({ generated: 2 });
  generateAllMock.mockResolvedValue({
    generated: 3, usersProcessed: 2,
    byUser: [{ userId: 'admin-id', generated: 1 }, { userId: VALID_TARGET_ID, generated: 2 }],
  });
  findFirstMock.mockResolvedValue({ id: VALID_TARGET_ID });
});

// ─── GET /api/recurring — member scoping ─────────────────────────────────────

describe('GET /api/recurring — member scoping', () => {
  it('MEMBER: calls listRecurringRules with own userId, ignores ?targetUserId', async () => {
    const res = await request(app).get(`/api/recurring?targetUserId=${VALID_TARGET_ID}`);
    expect(res.status).toBe(200);
    expect(listMock).toHaveBeenCalledWith('u1', 'MEMBER');
  });

  it('ADMIN: no ?targetUserId ("Everyone") — lists the whole family', async () => {
    const res = await request(adminApp).get('/api/recurring');
    expect(res.status).toBe(200);
    expect(listMock).toHaveBeenCalledWith(undefined, 'ADMIN');
  });

  it('ADMIN: valid ?targetUserId, user exists — calls with targetUserId', async () => {
    const res = await request(adminApp).get(`/api/recurring?targetUserId=${VALID_TARGET_ID}`);
    expect(res.status).toBe(200);
    expect(listMock).toHaveBeenCalledWith(VALID_TARGET_ID, 'ADMIN');
  });

  it('ADMIN: invalid CUID format — returns 400', async () => {
    const res = await request(adminApp).get('/api/recurring?targetUserId=bad-id');
    expect(res.status).toBe(400);
    expect(listMock).not.toHaveBeenCalled();
  });

  it('ADMIN: valid CUID but user not found — returns 404', async () => {
    findFirstMock.mockResolvedValue(null);
    const res = await request(adminApp).get(`/api/recurring?targetUserId=${VALID_TARGET_ID}`);
    expect(res.status).toBe(404);
    expect(listMock).not.toHaveBeenCalled();
  });
});

// ─── GET /api/recurring ───────────────────────────────────────────────────────

describe('GET /api/recurring', () => {
  it('returns 200 with list of rules', async () => {
    const res = await request(app).get('/api/recurring');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe('rule-1');
  });

  it('calls service with userId', async () => {
    await request(app).get('/api/recurring');
    expect(listMock).toHaveBeenCalledWith('u1', 'MEMBER');
  });
});

// ─── POST /api/recurring ──────────────────────────────────────────────────────

describe('POST /api/recurring', () => {
  it('returns 201 on valid rule creation', async () => {
    const res = await request(app).post('/api/recurring').send(VALID_BODY);
    expect(res.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith('u1', expect.objectContaining({ amount: 5000 }));
  });

  it('passes valid assetLink through and rejects malformed assetLink with 422', async () => {
    const assetLink = { kind: 'RECURRING_DEPOSIT', id: VALID_TARGET_ID };
    const ok = await request(app).post('/api/recurring').send({ ...VALID_BODY, assetLink });
    expect(ok.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith('u1', expect.objectContaining({ assetLink }));

    const bad = await request(app).post('/api/recurring').send({ ...VALID_BODY, assetLink: { kind: 'CAR', id: VALID_TARGET_ID } });
    expect(bad.status).toBe(422);
  });

  it('returns 422 when amount is negative', async () => {
    const res = await request(app).post('/api/recurring').send({ ...VALID_BODY, amount: -100 });
    expect(res.status).toBe(422);
  });

  it('returns 422 when type is invalid enum', async () => {
    const res = await request(app).post('/api/recurring').send({ ...VALID_BODY, type: 'BAD_TYPE' });
    expect(res.status).toBe(422);
  });

  it('returns 422 when description is missing', async () => {
    const { description: _, ...noDesc } = VALID_BODY;
    const res = await request(app).post('/api/recurring').send(noDesc);
    expect(res.status).toBe(422);
  });

  it('returns 422 when frequency is invalid', async () => {
    const res = await request(app).post('/api/recurring').send({ ...VALID_BODY, frequency: 'NEVER' });
    expect(res.status).toBe(422);
  });
});

// ─── PUT /api/recurring/:id ───────────────────────────────────────────────────

describe('PUT /api/recurring/:id', () => {
  it('returns 200 on successful update', async () => {
    const res = await request(app).put('/api/recurring/rule-1').send({ isActive: false });
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith('rule-1', 'u1', expect.objectContaining({ isActive: false }), 'MEMBER');
  });

  it('propagates 404 from service', async () => {
    const { AppError } = await import('../../utils/AppError');
    updateMock.mockRejectedValue(AppError.notFound('Rule'));
    const res = await request(app).put('/api/recurring/nonexistent').send({ isActive: true });
    expect(res.status).toBe(404);
  });
});

// ─── DELETE /api/recurring/:id ────────────────────────────────────────────────

describe('DELETE /api/recurring/:id', () => {
  it('returns 204 on successful deletion', async () => {
    const res = await request(app).delete('/api/recurring/rule-1');
    expect(res.status).toBe(204);
    expect(deleteMock).toHaveBeenCalledWith('rule-1', 'u1', 'MEMBER');
  });
});

// ─── POST /api/recurring/generate ────────────────────────────────────────────

describe('POST /api/recurring/generate', () => {
  it('returns 200 with generated transaction count', async () => {
    const res = await request(app).post('/api/recurring/generate');
    expect(res.status).toBe(200);
    expect(res.body.data.generated).toBe(2);
  });

  it('calls generateDueRecurringTransactions with userId', async () => {
    await request(app).post('/api/recurring/generate');
    expect(generateMock).toHaveBeenCalledWith('u1');
  });

  it('writes no audit row when the run generates nothing', async () => {
    generateMock.mockResolvedValue({ generated: 0 });
    const res = await request(app).post('/api/recurring/generate');
    expect(res.status).toBe(200);
    expect(res.body.data.generated).toBe(0);
    expect(generateMock).toHaveBeenCalledWith('u1');
    expect(recordAuditLog).not.toHaveBeenCalled();
  });

  it("names the owner in the audit row, so a member sees an admin's run for them", async () => {
    await request(adminApp).post(`/api/recurring/generate?targetUserId=${VALID_TARGET_ID}`);
    expect(recordAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'admin-id',
      action: 'GENERATE',
      newValue: expect.objectContaining({ userId: VALID_TARGET_ID, generated: 2 }),
    }));
  });

  it('ADMIN with no member ("Everyone") runs every family member\'s due rules, one audit row each', async () => {
    const res = await request(adminApp).post('/api/recurring/generate');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ generated: 3 });
    expect(generateMock).not.toHaveBeenCalled();
    expect(recordAuditLog).toHaveBeenCalledTimes(2);
    expect(recordAuditLog).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'admin-id',
      action: 'GENERATE',
      entityId: VALID_TARGET_ID,
      newValue: { userId: VALID_TARGET_ID, generated: 2 },
    }));
  });

  it('ADMIN with no member writes no audit row when nothing was due', async () => {
    generateAllMock.mockResolvedValue({ generated: 0, usersProcessed: 2, byUser: [] });
    const res = await request(adminApp).post('/api/recurring/generate');
    expect(res.body.data).toEqual({ generated: 0 });
    expect(recordAuditLog).not.toHaveBeenCalled();
  });

  it('ADMIN with ?userId= (the alias) runs that member only', async () => {
    await request(adminApp).post(`/api/recurring/generate?userId=${VALID_TARGET_ID}`);
    expect(generateMock).toHaveBeenCalledWith(VALID_TARGET_ID);
    expect(generateAllMock).not.toHaveBeenCalled();
  });
});
