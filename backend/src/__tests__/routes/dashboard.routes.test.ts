/**
 * Route integration tests for /api/dashboard.
 *
 * dashboard.ts calls prisma.user.findFirst directly (via resolveTargetUserId)
 * when an ADMIN passes ?targetUserId=..., so prisma is also mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = { userId: 'u1', email: 'a@b.com', role: 'ADMIN' };
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../../services/dashboardService', () => ({
  getDashboardSummary: vi.fn(),
  getCashflow: vi.fn(),
  getUpcomingAlerts: vi.fn(),
}));

vi.mock('../../services/moneyFlowService', () => ({
  getDailySpend: vi.fn(),
  getFlowBreakdown: vi.fn(),
  getLinkedPayments: vi.fn(),
}));

vi.mock('../../services/netWorthTrendService', () => ({ getNetWorthTrend: vi.fn() }));

vi.mock('../../config/prisma', () => {
  const prisma = { user: { findFirst: vi.fn() } };
  return { default: prisma, prisma };
});

import dashboardRouter from '../../routes/dashboard';
import * as svc from '../../services/dashboardService';
import * as flowSvc from '../../services/moneyFlowService';
import { getNetWorthTrend } from '../../services/netWorthTrendService';
import { defaultMonthInFY, getCurrentFY } from '../../utils/financialYear';
import prisma from '../../config/prisma';
import { makeApp } from '../helpers/makeApp';

const userFindFirst = prisma.user.findFirst as ReturnType<typeof vi.fn>;

const app = makeApp(dashboardRouter, '/api/dashboard');

const summarySvc = svc.getDashboardSummary as ReturnType<typeof vi.fn>;
const cashflowSvc = svc.getCashflow as ReturnType<typeof vi.fn>;
const alertsSvc = svc.getUpcomingAlerts as ReturnType<typeof vi.fn>;

const dailySvc = flowSvc.getDailySpend as ReturnType<typeof vi.fn>;
const breakdownSvc = flowSvc.getFlowBreakdown as ReturnType<typeof vi.fn>;
const linkedSvc = flowSvc.getLinkedPayments as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  dailySvc.mockResolvedValue({ month: '2026-12', days: [], total: 0 });
  breakdownSvc.mockResolvedValue({ emi: 0 });
  summarySvc.mockResolvedValue({ income: 0, expense: 0 });
  cashflowSvc.mockResolvedValue([]);
  alertsSvc.mockResolvedValue([]);
  userFindFirst.mockResolvedValue({ id: 'u2' }); // default: user found
});

// ─── GET /api/dashboard/summary ───────────────────────────────────────────────

describe('GET /api/dashboard/summary', () => {
  it('returns 200 with summary data', async () => {
    summarySvc.mockResolvedValue({ income: 10000, expense: 5000 });
    const res = await request(app).get('/api/dashboard/summary');
    expect(res.status).toBe(200);
    expect(res.body.data.income).toBe(10000);
  });

  it('passes fy query param to service', async () => {
    const res = await request(app).get('/api/dashboard/summary?fy=2024-25');
    expect(res.status).toBe(200);
    expect(summarySvc).toHaveBeenCalledWith('u1', 'ADMIN', '2024-25', undefined);
  });

  it('rejects invalid targetUserId format with 400', async () => {
    const res = await request(app).get('/api/dashboard/summary?targetUserId=not-valid!!');
    expect(res.status).toBe(400);
  });

  it('returns 404 when targetUserId is a valid CUID format but user not found', async () => {
    // Valid CUID format: 20-30 alphanumeric chars — but prisma returns null → AppError.notFound
    userFindFirst.mockResolvedValue(null);
    const res = await request(app).get('/api/dashboard/summary?targetUserId=clxyz1234567890abcdefgh');
    expect(res.status).toBe(404);
  });

  it('forwards resolved targetUserId to service when ADMIN passes valid user', async () => {
    // ADMIN + valid CUID + user found → service receives the resolved targetUserId
    userFindFirst.mockResolvedValue({ id: 'clxyz1234567890abcdefgh' });
    const res = await request(app).get('/api/dashboard/summary?fy=2024-25&targetUserId=clxyz1234567890abcdefgh');
    expect(res.status).toBe(200);
    expect(summarySvc).toHaveBeenCalledWith('u1', 'ADMIN', '2024-25', 'clxyz1234567890abcdefgh');
  });
});

// ─── GET /api/dashboard/cashflow ─────────────────────────────────────────────

describe('GET /api/dashboard/cashflow', () => {
  it('returns 200 with cashflow data', async () => {
    cashflowSvc.mockResolvedValue([{ month: '2024-01', income: 5000 }]);
    const res = await request(app).get('/api/dashboard/cashflow');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('calls service with userId, role, and fy', async () => {
    await request(app).get('/api/dashboard/cashflow?fy=2024-25');
    expect(cashflowSvc).toHaveBeenCalledWith('u1', 'ADMIN', '2024-25', undefined);
  });
});

// ─── GET /api/dashboard/upcoming-alerts ──────────────────────────────────────

describe('GET /api/dashboard/upcoming-alerts', () => {
  it('returns 200 with alerts array', async () => {
    alertsSvc.mockResolvedValue([{ type: 'SIP_DUE', daysUntil: 3 }]);
    const res = await request(app).get('/api/dashboard/upcoming-alerts');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('returns empty array when no alerts', async () => {
    const res = await request(app).get('/api/dashboard/upcoming-alerts');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

describe('dashboard — fy validation', () => {
  it.each(['/api/dashboard/summary', '/api/dashboard/cashflow'])(
    '%s rejects an invalid fy with 422 instead of returning an empty year',
    async (path) => {
      const res = await request(app).get(`${path}?fy=garbage`);
      expect(res.status).toBe(422);
      expect(summarySvc).not.toHaveBeenCalled();
      expect(cashflowSvc).not.toHaveBeenCalled();
    },
  );

  it('passes no fy through as undefined (service defaults to the current FY)', async () => {
    await request(app).get('/api/dashboard/summary?fy=');
    expect(summarySvc.mock.calls[0][2]).toBeUndefined();
  });
});


// ─── GET /api/dashboard/daily-spend ───────────────────────────────────────────

describe('GET /api/dashboard/daily-spend', () => {
  it('defaults to this month, every category', async () => {
    const res = await request(app).get('/api/dashboard/daily-spend');
    expect(res.status).toBe(200);
    expect(res.body.data.month).toBe('2026-12');
    expect(dailySvc).toHaveBeenCalledWith('u1', 'ADMIN', defaultMonthInFY(getCurrentFY()), false, undefined);
  });

  it('passes the month, budgeted and target member through', async () => {
    const res = await request(app)
      .get('/api/dashboard/daily-spend?month=2026-11&budgeted=true&targetUserId=clxyz1234567890abcdefgh');
    expect(res.status).toBe(200);
    expect(dailySvc).toHaveBeenCalledWith('u1', 'ADMIN', '2026-11', true, 'clxyz1234567890abcdefgh');
  });

  it.each(['month=2026-13', 'month=Dec', 'budgeted=yes'])('rejects %s with 422', async (qs) => {
    const res = await request(app).get(`/api/dashboard/daily-spend?${qs}`);
    expect(res.status).toBe(422);
    expect(dailySvc).not.toHaveBeenCalled();
  });
});

// ─── GET /api/dashboard/flow-breakdown ────────────────────────────────────────

describe('GET /api/dashboard/flow-breakdown', () => {
  it('defaults to the current FY, whole year', async () => {
    const res = await request(app).get('/api/dashboard/flow-breakdown');
    expect(res.status).toBe(200);
    expect(breakdownSvc).toHaveBeenCalledWith('u1', 'ADMIN', getCurrentFY(), undefined, undefined);
  });

  it('passes a month inside the FY', async () => {
    const res = await request(app).get('/api/dashboard/flow-breakdown?fy=2026-27&month=2027-01');
    expect(res.status).toBe(200);
    expect(breakdownSvc).toHaveBeenCalledWith('u1', 'ADMIN', '2026-27', '2027-01', undefined);
  });

  it('checks a month against the current FY when none is given', async () => {
    const res = await request(app).get(`/api/dashboard/flow-breakdown?month=${defaultMonthInFY(getCurrentFY())}`);
    expect(res.status).toBe(200);
  });

  it('rejects a month outside the FY with 422', async () => {
    const res = await request(app).get('/api/dashboard/flow-breakdown?fy=2026-27&month=2026-03');
    expect(res.status).toBe(422);
    expect(breakdownSvc).not.toHaveBeenCalled();
  });
});

describe('GET /api/dashboard/linked-payments', () => {
  it('defaults to the current FY, and passes a month inside it', async () => {
    linkedSvc.mockResolvedValue({ fy: getCurrentFY(), month: null, items: [] });
    const res = await request(app).get('/api/dashboard/linked-payments');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ fy: getCurrentFY(), month: null, items: [] });
    expect(linkedSvc).toHaveBeenCalledWith('u1', 'ADMIN', getCurrentFY(), undefined, undefined);
    await request(app).get('/api/dashboard/linked-payments?fy=2026-27&month=2027-01');
    expect(linkedSvc).toHaveBeenLastCalledWith('u1', 'ADMIN', '2026-27', '2027-01', undefined);
  });

  it('rejects a month outside the FY with 422', async () => {
    const res = await request(app).get('/api/dashboard/linked-payments?fy=2026-27&month=2026-03');
    expect(res.status).toBe(422);
    expect(linkedSvc).not.toHaveBeenCalled();
  });
});

describe('GET /api/dashboard/upcoming-alerts — days', () => {
  it('passes the window through, undefined by default', async () => {
    await request(app).get('/api/dashboard/upcoming-alerts');
    expect(alertsSvc).toHaveBeenLastCalledWith('u1', 'ADMIN', undefined, undefined);
    await request(app).get('/api/dashboard/upcoming-alerts?days=90');
    expect(alertsSvc).toHaveBeenLastCalledWith('u1', 'ADMIN', undefined, 90);
  });

  it.each(['6', '121', 'x'])('rejects days=%s with 422', async (d) => {
    const res = await request(app).get(`/api/dashboard/upcoming-alerts?days=${d}`);
    expect(res.status).toBe(422);
  });
});

describe('GET /api/dashboard/net-worth-trend', () => {
  const trendSvc = getNetWorthTrend as ReturnType<typeof vi.fn>;

  it('defaults to the current FY and the whole family', async () => {
    trendSvc.mockResolvedValue({ points: [] });
    const res = await request(app).get('/api/dashboard/net-worth-trend');
    expect(res.status).toBe(200);
    expect(trendSvc).toHaveBeenCalledWith('u1', 'ADMIN', getCurrentFY(), undefined);
  });

  it('passes fy and the chosen member', async () => {
    trendSvc.mockResolvedValue({ points: [] });
    await request(app).get('/api/dashboard/net-worth-trend?fy=2025-26&targetUserId=clxyz1234567890abcdefgh');
    expect(trendSvc).toHaveBeenCalledWith('u1', 'ADMIN', '2025-26', 'clxyz1234567890abcdefgh');
  });
});
