/**
 * Route integration tests for /api/budgets.
 * budgets.ts uses prisma directly (no service layer).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const MEMBER_USER = { userId: 'u1', email: 'a@b.com', role: 'MEMBER' as const };
const ADMIN_USER = { userId: 'admin-1', email: 'admin@b.com', role: 'ADMIN' as const };

vi.mock('../../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = (req as any).__testUser ?? MEMBER_USER;
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../../config/prisma', () => {
  const prisma = {
    budget: {
      findMany: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    transaction: { groupBy: vi.fn(), findMany: vi.fn() },
    user: { findFirst: vi.fn() },
  };
  return { default: prisma, prisma };
});

import budgetsRouter from '../../routes/budgets';
import { prisma } from '../../config/prisma';
import { makeApp } from '../helpers/makeApp';
import express from 'express';
import { errorHandler } from '../../middleware/errorHandler';

const budgetMock = (prisma as any).budget;
const txMock = (prisma as any).transaction;
const userMock = (prisma as any).user;
const app = makeApp(budgetsRouter, '/api/budgets');

/** Creates app with ADMIN user injected via __testUser */
function makeAdminApp() {
  const a = express();
  a.use(express.json());
  a.use((req: any, _res: any, next: any) => { req.__testUser = ADMIN_USER; next(); });
  a.use('/api/budgets', budgetsRouter);
  a.use(errorHandler);
  return a;
}

const MOCK_BUDGET = {
  id: 'bud-1',
  userId: 'u1',
  categoryId: 'cat-1',
  amount: 5000,
  period: 'MONTHLY',
  fyYear: null,
  category: { id: 'cat-1', name: 'Food', color: null, icon: null },
};

beforeEach(() => {
  vi.clearAllMocks();
  budgetMock.findMany.mockResolvedValue([MOCK_BUDGET]);
  budgetMock.create.mockResolvedValue({ ...MOCK_BUDGET, id: 'bud-new' });
  budgetMock.findFirst.mockResolvedValue(MOCK_BUDGET);
  budgetMock.update.mockResolvedValue(MOCK_BUDGET);
  budgetMock.delete.mockResolvedValue(MOCK_BUDGET);
  txMock.groupBy.mockResolvedValue([]);
  txMock.findMany.mockResolvedValue([]);
  userMock.findFirst.mockResolvedValue({ id: 'u2' }); // default: user found
});

describe('GET /api/budgets', () => {
  it('returns 200 with budgets list', async () => {
    const res = await request(app).get('/api/budgets');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  // The sort comparator only runs when there are >= 2 rows — Array.prototype.sort
  // never invokes it for a 0- or 1-element array. Each case below overrides the
  // mock per-test rather than in beforeEach, so the tests above keep their fixture.

  it('sorts by category name, case-insensitively', async () => {
    budgetMock.findMany.mockResolvedValue([
      { ...MOCK_BUDGET, id: 'b-z', category: { id: 'c-z', name: 'zoo' }, user: { name: 'Alice' } },
      { ...MOCK_BUDGET, id: 'b-a', category: { id: 'c-a', name: 'Apples' }, user: { name: 'Alice' } },
    ]);
    const res = await request(app).get('/api/budgets');
    expect(res.status).toBe(200);
    expect(res.body.data.map((b: any) => b.id)).toEqual(['b-a', 'b-z']);
  });

  it('falls back to "Unknown" when a budget has no category', async () => {
    // 'Unknown' sorts after 'Apples', so the categoryless row lands last.
    budgetMock.findMany.mockResolvedValue([
      { ...MOCK_BUDGET, id: 'b-null', category: null, user: { name: 'Alice' } },
      { ...MOCK_BUDGET, id: 'b-a', category: { id: 'c-a', name: 'Apples' }, user: { name: 'Alice' } },
    ]);
    const res = await request(app).get('/api/budgets');
    expect(res.body.data.map((b: any) => b.id)).toEqual(['b-a', 'b-null']);
  });

  it('applies the "Unknown" fallback on either side of the comparison', async () => {
    // The comparator receives (a, b); with the previous fixture the categoryless row
    // only ever arrived as `b`. Listing it last swaps the operands so the fallback is
    // exercised on the `a` side too — otherwise one arm stays permanently unvisited.
    budgetMock.findMany.mockResolvedValue([
      { ...MOCK_BUDGET, id: 'b-a', category: { id: 'c-a', name: 'Apples' }, user: { name: 'Alice' } },
      { ...MOCK_BUDGET, id: 'b-null', category: null, user: { name: 'Alice' } },
    ]);
    const res = await request(app).get('/api/budgets');
    expect(res.body.data.map((b: any) => b.id)).toEqual(['b-a', 'b-null']);
  });

  it('treats a category with a null name the same as a missing category', async () => {
    budgetMock.findMany.mockResolvedValue([
      { ...MOCK_BUDGET, id: 'b-noname', category: { id: 'c-x', name: null }, user: { name: 'Alice' } },
      { ...MOCK_BUDGET, id: 'b-a', category: { id: 'c-a', name: 'Apples' }, user: { name: 'Alice' } },
    ]);
    const res = await request(app).get('/api/budgets');
    expect(res.body.data.map((b: any) => b.id)).toEqual(['b-a', 'b-noname']);
  });

  it('tie-breaks on userName when the category name is identical', async () => {
    budgetMock.findMany.mockResolvedValue([
      { ...MOCK_BUDGET, id: 'b-bob', category: { id: 'c-1', name: 'Food' }, user: { name: 'Bob' } },
      { ...MOCK_BUDGET, id: 'b-amy', category: { id: 'c-1', name: 'Food' }, user: { name: 'Amy' } },
    ]);
    const res = await request(app).get('/api/budgets');
    expect(res.body.data.map((b: any) => b.id)).toEqual(['b-amy', 'b-bob']);
    expect(res.body.data.map((b: any) => b.userName)).toEqual(['Amy', 'Bob']);
  });

  it('maps a missing user relation to an empty userName', async () => {
    budgetMock.findMany.mockResolvedValue([
      { ...MOCK_BUDGET, id: 'b-named', category: { id: 'c-1', name: 'Food' }, user: { name: 'Amy' } },
      { ...MOCK_BUDGET, id: 'b-anon', category: { id: 'c-1', name: 'Food' }, user: null },
    ]);
    const res = await request(app).get('/api/budgets');
    // '' sorts before 'Amy', so the user-less row comes first
    expect(res.body.data.map((b: any) => b.id)).toEqual(['b-anon', 'b-named']);
    expect(res.body.data[0].userName).toBe('');
  });

  it('ADMIN with a valid targetUserId scopes the query to that member', async () => {
    const res = await request(makeAdminApp()).get('/api/budgets?targetUserId=clm1234567890abcdefghij');
    expect(res.status).toBe(200);
    expect(budgetMock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'clm1234567890abcdefghij' } }),
    );
  });

  it('ADMIN with no targetUserId queries family-wide (no userId filter)', async () => {
    const res = await request(makeAdminApp()).get('/api/budgets');
    expect(res.status).toBe(200);
    expect(budgetMock.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
  });
});

describe('GET /api/budgets/vs-actuals', () => {
  it('returns 200 with budget vs actuals data', async () => {
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2025-26');
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toHaveProperty('actual');
    expect(res.body.data[0]).toHaveProperty('remaining');
    expect(res.body.data[0]).toHaveProperty('pctUsed');
  });

  it('computes pctUsed as 0 when no actuals', async () => {
    txMock.groupBy.mockResolvedValue([]);
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2025-26');
    expect(res.body.data[0].pctUsed).toBe(0);
  });

  it('pctUsed is 0 when budget amount is zero (division-by-zero guard)', async () => {
    budgetMock.findMany.mockResolvedValue([{ ...MOCK_BUDGET, amount: 0, categoryId: 'cat-zero' }]);
    txMock.groupBy.mockResolvedValue([{ userId: 'u1', categoryId: 'cat-zero', _sum: { amount: 100 } }]);
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2025-26');
    expect(res.status).toBe(200);
    // Line 77: Number(b.amount) > 0 ? ... : 0 — false branch when amount=0
    expect(res.body.data[0].pctUsed).toBe(0);
  });

  it('skips null categoryId entries when building actualsMap', async () => {
    // actuals entry with categoryId: null must not crash (null-guard: a.categoryId check in forEach)
    txMock.groupBy.mockResolvedValue([
      { userId: 'u1', categoryId: null, _sum: { amount: 500 } },
      { userId: 'u1', categoryId: 'cat-1', _sum: { amount: 3000 } },
    ]);
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2025-26');
    expect(res.status).toBe(200);
    // The budget for cat-1 should show 3000 actual
    expect(res.body.data[0].actual).toBe(3000);
  });

  it('carries the member name through as userName when the user relation is present', async () => {
    budgetMock.findMany.mockResolvedValue([{ ...MOCK_BUDGET, user: { name: 'Amy' } }]);
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2025-26');
    expect(res.status).toBe(200);
    expect(res.body.data[0].userName).toBe('Amy');
  });

  it('treats null _sum.amount as 0 via ?? operator (line 70 branch)', async () => {
    // categoryId is present (truthy) but _sum.amount is null → falls back to 0 via ??
    txMock.groupBy.mockResolvedValue([{ userId: 'u1', categoryId: 'cat-1', _sum: { amount: null } }]);
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2025-26');
    expect(res.status).toBe(200);
    expect(res.body.data[0].actual).toBe(0);
  });

  // ─── Each budget over its own period ─────────────────────────────────────
  const ist = (d: string) => new Date(`${d}T00:00:00+05:30`);
  const datesQueried = () => txMock.groupBy.mock.calls.map(([arg]: any[]) => arg.where.date);

  it('measures a monthly budget over the chosen month, not the year', async () => {
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2026-27&month=2026-12');
    expect(res.status).toBe(200);
    expect(datesQueried()).toEqual([{ gte: ist('2026-12-01'), lt: ist('2027-01-01') }]);
    expect(new Date(res.body.data[0].periodStart)).toEqual(ist('2026-12-01'));
    expect(new Date(res.body.data[0].periodEnd)).toEqual(ist('2027-01-01'));
  });

  it('gives each period its own range: quarter for quarterly, the year for yearly and FY', async () => {
    budgetMock.findMany.mockResolvedValue([
      { ...MOCK_BUDGET, id: 'b-m', categoryId: 'c-m', period: 'MONTHLY' },
      { ...MOCK_BUDGET, id: 'b-q', categoryId: 'c-q', period: 'QUARTERLY' },
      { ...MOCK_BUDGET, id: 'b-y', categoryId: 'c-y', period: 'YEARLY' },
      { ...MOCK_BUDGET, id: 'b-f', categoryId: 'c-f', period: 'FY' },
    ]);
    txMock.groupBy.mockImplementation(async ({ where }: any) => {
      const id = where.categoryId.in[0];
      return [{ userId: 'u1', categoryId: id, _sum: { amount: { 'c-m': 100, 'c-q': 200, 'c-y': 300, 'c-f': 400 }[id as 'c-m'] } }];
    });
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2026-27&month=2027-02');
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.data.map((b: any) => [b.id, b]));
    expect(byId['b-m'].actual).toBe(100);
    expect(byId['b-q'].actual).toBe(200);
    expect(byId['b-y'].actual).toBe(300);
    expect(byId['b-f'].actual).toBe(400);
    expect(new Date(byId['b-q'].periodStart)).toEqual(ist('2027-01-01'));
    expect(new Date(byId['b-q'].periodEnd)).toEqual(ist('2027-04-01'));
    expect(new Date(byId['b-y'].periodStart)).toEqual(ist('2026-04-01'));
    expect(new Date(byId['b-f'].periodEnd)).toEqual(ist('2027-04-01'));
    // Each category is aggregated only within its own period.
    expect(txMock.groupBy).toHaveBeenCalledTimes(4);
  });

  it('defaults to the last month of a past financial year', async () => {
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2020-21');
    expect(res.status).toBe(200);
    expect(datesQueried()).toEqual([{ gte: ist('2021-03-01'), lt: ist('2021-04-01') }]);
  });

  it('runs no aggregate when there are no budgets', async () => {
    budgetMock.findMany.mockResolvedValue([]);
    const res = await request(app).get('/api/budgets/vs-actuals?fy=2026-27&month=2026-12');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(txMock.groupBy).not.toHaveBeenCalled();
  });

  it.each(['2026-03', '2027-04', '2026-13', 'december'])('rejects month=%s for FY 2026-27 with 400', async (m) => {
    const res = await request(app).get(`/api/budgets/vs-actuals?fy=2026-27&month=${m}`);
    expect(res.status).toBe(400);
  });

  // ─── ADMIN targetUserId paths ─────────────────────────────────────────────

  it('ADMIN with invalid targetUserId format — returns 400', async () => {
    const res = await request(makeAdminApp()).get('/api/budgets/vs-actuals?targetUserId=bad!!id');
    expect(res.status).toBe(400);
  });

  it('ADMIN with valid CUID but user not found — returns 404', async () => {
    userMock.findFirst.mockResolvedValue(null);
    const res = await request(makeAdminApp()).get('/api/budgets/vs-actuals?targetUserId=clm1234567890abcdefghij');
    expect(res.status).toBe(404);
  });

  it('ADMIN with valid CUID and user found — returns 200 scoped to that user', async () => {
    const res = await request(makeAdminApp()).get('/api/budgets/vs-actuals?targetUserId=clm1234567890abcdefghij');
    expect(res.status).toBe(200);
    expect(budgetMock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'clm1234567890abcdefghij' } }),
    );
  });

  it('ADMIN with no targetUserId — family-wide query (no userId filter)', async () => {
    budgetMock.findMany.mockResolvedValue([]);
    const res = await request(makeAdminApp()).get('/api/budgets/vs-actuals?fy=2025-26');
    expect(res.status).toBe(200);
    // family-wide: findMany called without userId constraint
    expect(budgetMock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: {} }),
    );
  });
});

describe('POST /api/budgets', () => {
  it('returns 201 on valid budget', async () => {
    const res = await request(app).post('/api/budgets').send({
      categoryId: 'cat-1',
      amount: 5000,
      period: 'MONTHLY',
    });
    expect(res.status).toBe(201);
  });

  it('converts startDate/endDate strings into Date objects before persisting', async () => {
    const res = await request(app).post('/api/budgets').send({
      categoryId: 'cat-1',
      amount: 5000,
      period: 'MONTHLY',
      startDate: '2026-04-01',
      endDate: '2027-03-31',
    });
    expect(res.status).toBe(201);
    const { data } = budgetMock.create.mock.calls[0][0];
    expect(data.startDate).toBeInstanceOf(Date);
    expect(data.endDate).toBeInstanceOf(Date);
    expect(data.startDate.toISOString()).toBe('2026-04-01T00:00:00.000Z');
    expect(data.endDate.toISOString()).toBe('2027-03-31T00:00:00.000Z');
    expect(data.userId).toBe('u1');
  });

  it('returns 422 when amount is non-positive', async () => {
    const res = await request(app).post('/api/budgets').send({
      categoryId: 'cat-1',
      amount: 0,
      period: 'MONTHLY',
    });
    expect(res.status).toBe(422);
  });
});

describe('PUT /api/budgets/:id', () => {
  it('returns 200 on valid update', async () => {
    const res = await request(app).put('/api/budgets/bud-1').send({ amount: 6000 });
    expect(res.status).toBe(200);
    expect(budgetMock.update).toHaveBeenCalled();
  });

  it('returns 404 when budget not found', async () => {
    budgetMock.findFirst.mockResolvedValue(null);
    const res = await request(app).put('/api/budgets/nonexistent').send({ amount: 6000 });
    expect(res.status).toBe(404);
  });
});

describe('DELETE /api/budgets/:id', () => {
  it('returns 204 on deletion', async () => {
    const res = await request(app).delete('/api/budgets/bud-1');
    expect(res.status).toBe(204);
    expect(budgetMock.delete).toHaveBeenCalled();
  });

  it('returns 404 when budget not found', async () => {
    budgetMock.findFirst.mockResolvedValue(null);
    const res = await request(app).delete('/api/budgets/nonexistent');
    expect(res.status).toBe(404);
  });
});
