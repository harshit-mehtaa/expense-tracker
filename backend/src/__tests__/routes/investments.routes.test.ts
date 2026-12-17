/**
 * Route integration tests for /api/investments.
 *
 * Covers all 6 sub-domains: portfolio, exchange-rates, FD, RD, SIP,
 * investments (equity/MF), gold, real-estate.
 * Each group: happy-path GET + POST (valid/invalid) + PUT + DELETE.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

const ADMIN_USER = { userId: 'u1', email: 'a@b.com', role: 'ADMIN' as const };
const MEMBER_USER = { userId: 'm1', email: 'm@b.com', role: 'MEMBER' as const };

vi.mock('../../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    // Defaults to ADMIN so every existing case keeps its original identity;
    // makeMemberApp() injects __testUser to exercise the member-scoped arms.
    req.user = (req as any).__testUser ?? { userId: 'u1', email: 'a@b.com', role: 'ADMIN' };
    next();
  },
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../../services/investmentService', () => ({
  getPortfolioSummary: vi.fn(),
  getInvestedTrend: vi.fn(),
  get80CSummary: vi.fn(),
  getExchangeRates: vi.fn(),
  upsertExchangeRate: vi.fn(),
  getExchangeRateForAudit: vi.fn(),
  getFDs: vi.fn(),
  getFDsMaturing: vi.fn(),
  createFD: vi.fn(),
  updateFD: vi.fn(),
  deleteFD: vi.fn(),
  getFDForAudit: vi.fn(),
  getRDs: vi.fn(),
  createRD: vi.fn(),
  updateRD: vi.fn(),
  deleteRD: vi.fn(),
  getRDForAudit: vi.fn(),
  getSIPs: vi.fn(),
  getSIPsUpcoming: vi.fn(),
  createSIP: vi.fn(),
  updateSIP: vi.fn(),
  deleteSIP: vi.fn(),
  addSIPTransaction: vi.fn(),
  getSIPForAudit: vi.fn(),
  getInvestments: vi.fn(),
  createInvestment: vi.fn(),
  updateInvestment: vi.fn(),
  deleteInvestment: vi.fn(),
  getInvestmentForAudit: vi.fn(),
  getGoldHoldings: vi.fn(),
  createGoldHolding: vi.fn(),
  updateGoldHolding: vi.fn(),
  deleteGoldHolding: vi.fn(),
  getGoldHoldingForAudit: vi.fn(),
  recordGoldHoldingSale: vi.fn(),
  getGoldPriceTargetsForAudit: vi.fn(),
  setGoldPricePerGram: vi.fn(),
  getRealEstate: vi.fn(),
  createRealEstate: vi.fn(),
  updateRealEstate: vi.fn(),
  deleteRealEstate: vi.fn(),
  getRealEstateForAudit: vi.fn(),
  recordRealEstateSale: vi.fn(),
}));

vi.mock('../../services/auditService', () => ({
  recordAuditLog: vi.fn(),
}));

// resolveTargetUserId looks the target member up directly via prisma; without this
// mock the ADMIN + targetUserId paths would reach the real client and never resolve.
vi.mock('../../config/prisma', () => {
  const prisma = { user: { findFirst: vi.fn() } };
  return { default: prisma, prisma };
});

import express from 'express';
import investmentsRouter from '../../routes/investments';
import * as svc from '../../services/investmentService';
import { recordAuditLog } from '../../services/auditService';
import { prisma } from '../../config/prisma';
import { errorHandler } from '../../middleware/errorHandler';
import { makeApp } from '../helpers/makeApp';

const app = makeApp(investmentsRouter, '/api/investments');

/** Member app — injects MEMBER_USER via __testUser */
function makeMemberApp() {
  const a = express();
  a.use(express.json());
  a.use((req: any, _res: any, next: any) => { req.__testUser = MEMBER_USER; next(); });
  a.use('/api/investments', investmentsRouter);
  a.use(errorHandler);
  return a;
}

/** Valid CUID-format target user ID (20+ chars, alphanumeric lowercase) */
const VALID_TARGET_ID = 'clm1234567890abcdefghij';
const userFindFirstMock = (prisma as any).user.findFirst as ReturnType<typeof vi.fn>;

// Helper: cast any svc export to vi.fn
const m = (fn: unknown) => fn as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  userFindFirstMock.mockResolvedValue({ id: VALID_TARGET_ID });
  m(svc.getPortfolioSummary).mockResolvedValue({ totalInvested: 0, totalCurrentValue: 0, xirr: null });
  m(svc.get80CSummary).mockResolvedValue({ totalInvested: 0, limit: 150_000 });
  m(svc.getExchangeRates).mockResolvedValue([{ fromCurrency: 'USD', toCurrency: 'INR', rate: 83 }]);
  m(svc.upsertExchangeRate).mockResolvedValue({ fromCurrency: 'USD', toCurrency: 'INR', rate: 85 });
  m(svc.getExchangeRateForAudit).mockResolvedValue({ fromCurrency: 'USD', toCurrency: 'INR', rate: 83 });
  m(svc.getFDs).mockResolvedValue([]);
  m(svc.getFDsMaturing).mockResolvedValue([]);
  m(svc.createFD).mockResolvedValue({ id: 'fd-1' });
  m(svc.updateFD).mockResolvedValue({ id: 'fd-1' });
  m(svc.deleteFD).mockResolvedValue(undefined);
  m(svc.getFDForAudit).mockResolvedValue({ id: 'fd-1', principalAmount: 100_000 });
  m(svc.getRDs).mockResolvedValue([]);
  m(svc.createRD).mockResolvedValue({ id: 'rd-1' });
  m(svc.updateRD).mockResolvedValue({ id: 'rd-1' });
  m(svc.deleteRD).mockResolvedValue(undefined);
  m(svc.getRDForAudit).mockResolvedValue({ id: 'rd-1', monthlyInstallment: 5_000 });
  m(svc.getSIPs).mockResolvedValue([]);
  m(svc.getSIPsUpcoming).mockResolvedValue([]);
  m(svc.createSIP).mockResolvedValue({ id: 'sip-1' });
  m(svc.updateSIP).mockResolvedValue({ id: 'sip-1' });
  m(svc.deleteSIP).mockResolvedValue(undefined);
  m(svc.addSIPTransaction).mockResolvedValue({ id: 'tx-1' });
  m(svc.getSIPForAudit).mockResolvedValue({ id: 'sip-1', monthlyAmount: 5_000 });
  m(svc.getInvestments).mockResolvedValue({ items: [], pagination: { total: 0, page: 1, pageSize: 25 } });
  m(svc.createInvestment).mockResolvedValue({ id: 'inv-1' });
  m(svc.updateInvestment).mockResolvedValue({ id: 'inv-1' });
  m(svc.deleteInvestment).mockResolvedValue(undefined);
  m(svc.getInvestmentForAudit).mockResolvedValue({ id: 'inv-1', currentPricePerUnit: 55 });
  m(svc.getGoldHoldings).mockResolvedValue([]);
  m(svc.createGoldHolding).mockResolvedValue({ id: 'gold-1' });
  m(svc.updateGoldHolding).mockResolvedValue({ id: 'gold-1' });
  m(svc.deleteGoldHolding).mockResolvedValue(undefined);
  m(svc.getGoldHoldingForAudit).mockResolvedValue({ id: 'gold-1', quantityGrams: 10 });
  m(svc.getGoldPriceTargetsForAudit).mockResolvedValue([{ id: 'gold-1', type: 'PHYSICAL', currentPricePerGram: 6000 }]);
  m(svc.setGoldPricePerGram).mockResolvedValue({ pricePerGram: 7000, updatedCount: 1, types: ['PHYSICAL', 'SGB', 'DIGITAL'] });
  m(svc.getRealEstate).mockResolvedValue([]);
  m(svc.createRealEstate).mockResolvedValue({ id: 're-1' });
  m(svc.updateRealEstate).mockResolvedValue({ id: 're-1' });
  m(svc.deleteRealEstate).mockResolvedValue(undefined);
  m(svc.getRealEstateForAudit).mockResolvedValue({ id: 're-1', currentValue: 6_000_000 });
});

// ─── Portfolio ────────────────────────────────────────────────────────────────

describe('GET /api/investments/portfolio-summary', () => {
  it('returns 200 with portfolio metrics', async () => {
    m(svc.getPortfolioSummary).mockResolvedValue({ totalInvested: 100_000, totalCurrentValue: 120_000, xirr: 0.2 });
    const res = await request(app).get('/api/investments/portfolio-summary');
    expect(res.status).toBe(200);
    expect(res.body.data.totalCurrentValue).toBe(120_000);
  });
});

describe('GET /api/investments/invested-trend', () => {
  it('defaults to 24 months for the requester', async () => {
    m(svc.getInvestedTrend).mockResolvedValue([{ month: '2025-06', invested: 1, current: 2, complete: true }]);
    const res = await request(app).get('/api/investments/invested-trend');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(m(svc.getInvestedTrend)).toHaveBeenCalledWith(undefined, 'u1', 'ADMIN', 24);
  });

  it('passes a month count, and refuses one out of range', async () => {
    m(svc.getInvestedTrend).mockResolvedValue([]);
    await request(app).get('/api/investments/invested-trend?months=12');
    expect(m(svc.getInvestedTrend)).toHaveBeenLastCalledWith(undefined, 'u1', 'ADMIN', 12);
    const bad = await request(app).get('/api/investments/invested-trend?months=99');
    expect(bad.status).toBe(422);
  });
});

describe('GET /api/investments/80c-summary', () => {
  it('returns 200 with 80C tracker', async () => {
    const res = await request(app).get('/api/investments/80c-summary?fy=2024-25');
    expect(res.status).toBe(200);
    expect(m(svc.get80CSummary)).toHaveBeenCalledWith(undefined, '2024-25', 'u1', 'ADMIN');
  });

  it('falls back to current FY when fy param is absent', async () => {
    // Pin clock to June 2025 → FY 2025-26 so the assertion is deterministic
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-06-15'));
    try {
      const res = await request(app).get('/api/investments/80c-summary');
      expect(res.status).toBe(200);
      // validateFY(undefined) → not a valid FY → getCurrentFY()
      expect(m(svc.get80CSummary)).toHaveBeenCalledWith(undefined, '2025-26', 'u1', 'ADMIN');
    } finally {
      vi.useRealTimers();
    }
  });
});

// ─── Exchange Rates ───────────────────────────────────────────────────────────

describe('GET /api/investments/exchange-rates', () => {
  it('returns 200 with exchange rates', async () => {
    const res = await request(app).get('/api/investments/exchange-rates');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });
});

describe('PUT /api/investments/exchange-rates/:currency', () => {
  it('returns 200 on valid rate update', async () => {
    const res = await request(app).put('/api/investments/exchange-rates/USD').send({ rate: 85 });
    expect(res.status).toBe(200);
    expect(m(svc.upsertExchangeRate)).toHaveBeenCalledWith('USD', 85, 'u1');
  });

  it('returns 422 when rate is not positive', async () => {
    const res = await request(app).put('/api/investments/exchange-rates/USD').send({ rate: -1 });
    expect(res.status).toBe(422);
  });

  it('records UPDATE when a prior rate exists', async () => {
    const oldRate = { fromCurrency: 'USD', toCurrency: 'INR', rate: 83 };
    const updated = { id: 'fx-1', fromCurrency: 'USD', toCurrency: 'INR', rate: 85 };
    m(svc.getExchangeRateForAudit).mockResolvedValue(oldRate);
    m(svc.upsertExchangeRate).mockResolvedValue(updated);
    await request(app).put('/api/investments/exchange-rates/USD').send({ rate: 85 });
    expect(m(svc.getExchangeRateForAudit)).toHaveBeenCalledWith('USD');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'u1',
      action: 'UPDATE',
      entityType: 'ExchangeRate',
      entityId: 'fx-1',
      oldValue: oldRate,
      newValue: updated,
    }));
  });

  it('records CREATE when no prior rate exists', async () => {
    const updated = { id: 'fx-2', fromCurrency: 'EUR', toCurrency: 'INR', rate: 90 };
    m(svc.getExchangeRateForAudit).mockResolvedValue(null);
    m(svc.upsertExchangeRate).mockResolvedValue(updated);
    await request(app).put('/api/investments/exchange-rates/eur').send({ rate: 90 });
    expect(m(svc.getExchangeRateForAudit)).toHaveBeenCalledWith('EUR');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      action: 'CREATE',
      oldValue: null,
    }));
  });
});

// ─── FDs ──────────────────────────────────────────────────────────────────────

const VALID_FD = {
  bankName: 'HDFC',
  principalAmount: 100_000,
  interestRate: 7.5,
  tenureMonths: 12,
  startDate: '2024-01-01',
  maturityDate: '2025-01-01',
};

describe('GET /api/investments/fd', () => {
  it('returns 200 with FD list', async () => {
    m(svc.getFDs).mockResolvedValue([{ id: 'fd-1', bankName: 'HDFC' }]);
    const res = await request(app).get('/api/investments/fd');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });
});

describe('GET /api/investments/fd/maturing-soon', () => {
  it('returns 200 with maturing FDs', async () => {
    const res = await request(app).get('/api/investments/fd/maturing-soon?days=7');
    expect(res.status).toBe(200);
    expect(m(svc.getFDsMaturing)).toHaveBeenCalledWith('u1', 7);
  });

  it('defaults to 30 days when days param is absent', async () => {
    await request(app).get('/api/investments/fd/maturing-soon');
    expect(m(svc.getFDsMaturing)).toHaveBeenCalledWith('u1', 30);
  });
});

describe('POST /api/investments/fd', () => {
  it('returns 201 on valid FD creation', async () => {
    const res = await request(app).post('/api/investments/fd').send(VALID_FD);
    expect(res.status).toBe(201);
  });

  it('returns 422 when bankName is missing', async () => {
    const { bankName: _, ...noBank } = VALID_FD;
    const res = await request(app).post('/api/investments/fd').send(noBank);
    expect(res.status).toBe(422);
  });

  it('returns 422 when principalAmount is not positive', async () => {
    const res = await request(app).post('/api/investments/fd').send({ ...VALID_FD, principalAmount: 0 });
    expect(res.status).toBe(422);
  });

  it('returns 422 when interestPayoutType is invalid', async () => {
    const res = await request(app).post('/api/investments/fd').send({ ...VALID_FD, interestPayoutType: 'INVALID' });
    expect(res.status).toBe(422);
  });
});

describe('PUT /api/investments/fd/:id', () => {
  // zod 4's .partial() would fill each .default() in for a missing key — resetting an
  // FD's status to ACTIVE, tdsApplicable to true, a SIP's status, an investment's
  // currency — on every edit. patchOf strips the defaults.
  it.each([
    ['fd/fd-1', 'updateFD', { interestRate: 8 }, ['interestPayoutType', 'isTaxSaver', 'tdsApplicable', 'status']],
    ['rd/rd-1', 'updateRD', { interestRate: 7 }, ['status']],
    ['sip/sip-1', 'updateSIP', { monthlyAmount: 6000 }, ['status']],
    ['inv-1', 'updateInvestment', { name: 'Index fund' }, ['currency', 'isTaxSaving']],
  ] as const)('PUT %s sends only the fields it was given (no defaults)', async (path, fn, body, defaulted) => {
    await request(app).put(`/api/investments/${path}`).send(body);
    const sent = m((svc as Record<string, unknown>)[fn]).mock.calls[0][2];
    expect(sent).toEqual(body);
    for (const k of defaulted) expect(sent).not.toHaveProperty(k);
  });

  it('returns 200 on successful FD update', async () => {
    const res = await request(app).put('/api/investments/fd/fd-1').send({ interestRate: 8.0 });
    expect(res.status).toBe(200);
  });

  it('fetches the pre-mutation snapshot and records an UPDATE audit entry', async () => {
    const oldFd = { id: 'fd-1', interestRate: 7.5 };
    const newFd = { id: 'fd-1', interestRate: 8.0 };
    m(svc.getFDForAudit).mockResolvedValue(oldFd);
    m(svc.updateFD).mockResolvedValue(newFd);
    await request(app).put('/api/investments/fd/fd-1').send({ interestRate: 8.0 });
    expect(m(svc.getFDForAudit)).toHaveBeenCalledWith('u1', 'fd-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'u1',
      action: 'UPDATE',
      entityType: 'FixedDeposit',
      entityId: 'fd-1',
      oldValue: oldFd,
      newValue: newFd,
    }));
  });
});

describe('DELETE /api/investments/fd/:id', () => {
  it('returns 204 on deletion', async () => {
    const res = await request(app).delete('/api/investments/fd/fd-1');
    expect(res.status).toBe(204);
  });

  it('fetches the pre-mutation snapshot and records a DELETE audit entry', async () => {
    const oldFd = { id: 'fd-1', interestRate: 7.5 };
    m(svc.getFDForAudit).mockResolvedValue(oldFd);
    await request(app).delete('/api/investments/fd/fd-1');
    expect(m(svc.getFDForAudit)).toHaveBeenCalledWith('u1', 'fd-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DELETE',
      entityType: 'FixedDeposit',
      entityId: 'fd-1',
      oldValue: oldFd,
    }));
  });

  it('uses the deleted record\'s own id for entityId when the service returns one', async () => {
    m(svc.deleteFD).mockResolvedValue({ id: 'fd-returned' });
    await request(app).delete('/api/investments/fd/fd-1');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'fd-returned' }));
  });
});

// ─── RDs ──────────────────────────────────────────────────────────────────────

const VALID_RD = {
  bankName: 'SBI',
  monthlyInstallment: 5_000,
  interestRate: 6.5,
  tenureMonths: 12,
  startDate: '2024-01-01',
  maturityDate: '2025-01-01',
};

describe('GET /api/investments/rd', () => {
  it('returns 200 with RD list', async () => {
    const res = await request(app).get('/api/investments/rd');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

describe('POST /api/investments/rd', () => {
  it('returns 201 on valid RD creation', async () => {
    const res = await request(app).post('/api/investments/rd').send(VALID_RD);
    expect(res.status).toBe(201);
  });

  it('returns 422 when monthlyInstallment is not positive', async () => {
    const res = await request(app).post('/api/investments/rd').send({ ...VALID_RD, monthlyInstallment: -500 });
    expect(res.status).toBe(422);
  });
});

describe('PUT /api/investments/rd/:id', () => {
  it('returns 200 on valid update', async () => {
    const res = await request(app).put('/api/investments/rd/rd-1').send({ interestRate: 7.0 });
    expect(res.status).toBe(200);
  });

  it('fetches the pre-mutation snapshot and records an UPDATE audit entry', async () => {
    const oldRd = { id: 'rd-1', interestRate: 6.5 };
    const newRd = { id: 'rd-1', interestRate: 7.0 };
    m(svc.getRDForAudit).mockResolvedValue(oldRd);
    m(svc.updateRD).mockResolvedValue(newRd);
    await request(app).put('/api/investments/rd/rd-1').send({ interestRate: 7.0 });
    expect(m(svc.getRDForAudit)).toHaveBeenCalledWith('u1', 'rd-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'u1',
      action: 'UPDATE',
      entityType: 'RecurringDeposit',
      entityId: 'rd-1',
      oldValue: oldRd,
      newValue: newRd,
    }));
  });
});

describe('DELETE /api/investments/rd/:id', () => {
  it('returns 204 on deletion', async () => {
    const res = await request(app).delete('/api/investments/rd/rd-1');
    expect(res.status).toBe(204);
  });

  it('fetches the pre-mutation snapshot and records a DELETE audit entry', async () => {
    const oldRd = { id: 'rd-1', interestRate: 6.5 };
    m(svc.getRDForAudit).mockResolvedValue(oldRd);
    await request(app).delete('/api/investments/rd/rd-1');
    expect(m(svc.getRDForAudit)).toHaveBeenCalledWith('u1', 'rd-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DELETE',
      entityType: 'RecurringDeposit',
      entityId: 'rd-1',
      oldValue: oldRd,
    }));
  });

  it('uses the deleted record\'s own id for entityId when the service returns one', async () => {
    m(svc.deleteRD).mockResolvedValue({ id: 'rd-returned' });
    await request(app).delete('/api/investments/rd/rd-1');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'rd-returned' }));
  });
});

// ─── SIPs ─────────────────────────────────────────────────────────────────────

const VALID_SIP = {
  investmentId: 'inv-1',
  fundName: 'Axis Bluechip',
  monthlyAmount: 5_000,
  sipDate: 10,
  startDate: '2024-01-01',
};

describe('GET /api/investments/sip', () => {
  it('returns 200 with SIP list', async () => {
    m(svc.getSIPs).mockResolvedValue([{ id: 'sip-1', fundName: 'Axis Bluechip' }]);
    const res = await request(app).get('/api/investments/sip');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it('ADMIN with a userId param scopes the listing to that member', async () => {
    await request(app).get(`/api/investments/sip?userId=${VALID_TARGET_ID}`);
    expect(m(svc.getSIPs)).toHaveBeenCalledWith(VALID_TARGET_ID, undefined, 'ADMIN');
  });

  it('ADMIN without a userId param ("Everyone") lists the whole family', async () => {
    await request(app).get('/api/investments/sip');
    expect(m(svc.getSIPs)).toHaveBeenCalledWith(undefined, undefined, 'ADMIN');
  });

  it('MEMBER is always scoped to themselves, even with a userId param', async () => {
    await request(makeMemberApp()).get(`/api/investments/sip?userId=${VALID_TARGET_ID}`);
    expect(m(svc.getSIPs)).toHaveBeenCalledWith('m1', undefined, 'MEMBER');
  });
});

describe('GET /api/investments/sip/upcoming', () => {
  it('returns 200 with upcoming SIPs', async () => {
    const res = await request(app).get('/api/investments/sip/upcoming?days=14');
    expect(res.status).toBe(200);
    expect(m(svc.getSIPsUpcoming)).toHaveBeenCalledWith('u1', 14);
  });

  it('defaults to 7 days when days param is absent', async () => {
    await request(app).get('/api/investments/sip/upcoming');
    expect(m(svc.getSIPsUpcoming)).toHaveBeenCalledWith('u1', 7);
  });
});

describe('POST /api/investments/sip', () => {
  it('returns 201 on valid SIP creation', async () => {
    const res = await request(app).post('/api/investments/sip').send(VALID_SIP);
    expect(res.status).toBe(201);
  });

  it('returns 201 when SIP creation omits an existing investment', async () => {
    const { investmentId: _, ...payload } = VALID_SIP;
    const res = await request(app).post('/api/investments/sip').send(payload);
    expect(res.status).toBe(201);
    expect(m(svc.createSIP)).toHaveBeenCalledWith('u1', expect.not.objectContaining({ investmentId: expect.any(String) }));
  });

  it('treats a blank investmentId as absent rather than as an invalid id', async () => {
    // sipSchema preprocesses a whitespace-only string to undefined so the optional
    // field validates instead of being rejected as an empty id.
    const res = await request(app).post('/api/investments/sip').send({ ...VALID_SIP, investmentId: '   ' });
    expect(res.status).toBe(201);
    expect(m(svc.createSIP)).toHaveBeenCalledWith('u1', expect.not.objectContaining({ investmentId: expect.any(String) }));
  });

  it('converts an endDate string into a Date for the service', async () => {
    const res = await request(app).post('/api/investments/sip').send({ ...VALID_SIP, endDate: '2030-12-31' });
    expect(res.status).toBe(201);
    const data = m(svc.createSIP).mock.calls[0][1];
    expect(data.endDate).toBeInstanceOf(Date);
    expect(data.endDate.toISOString()).toBe('2030-12-31T00:00:00.000Z');
  });

  it('returns 422 when sipDate is out of range (>28)', async () => {
    const res = await request(app).post('/api/investments/sip').send({ ...VALID_SIP, sipDate: 31 });
    expect(res.status).toBe(422);
  });

  it('returns 422 when monthlyAmount is not positive', async () => {
    const res = await request(app).post('/api/investments/sip').send({ ...VALID_SIP, monthlyAmount: 0 });
    expect(res.status).toBe(422);
  });
});

describe('PUT /api/investments/sip/:id', () => {
  it('returns 200 on valid SIP update', async () => {
    const res = await request(app).put('/api/investments/sip/sip-1').send({ monthlyAmount: 6_000 });
    expect(res.status).toBe(200);
  });

  it('fetches the pre-mutation snapshot and records an UPDATE audit entry', async () => {
    const oldSip = { id: 'sip-1', monthlyAmount: 5_000 };
    const newSip = { id: 'sip-1', monthlyAmount: 6_000 };
    m(svc.getSIPForAudit).mockResolvedValue(oldSip);
    m(svc.updateSIP).mockResolvedValue(newSip);
    await request(app).put('/api/investments/sip/sip-1').send({ monthlyAmount: 6_000 });
    expect(m(svc.getSIPForAudit)).toHaveBeenCalledWith('u1', 'sip-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'u1',
      action: 'UPDATE',
      entityType: 'SIP',
      entityId: 'sip-1',
      oldValue: oldSip,
      newValue: newSip,
    }));
  });
});

describe('DELETE /api/investments/sip/:id', () => {
  it('returns 204 on deletion', async () => {
    const res = await request(app).delete('/api/investments/sip/sip-1');
    expect(res.status).toBe(204);
  });

  it('fetches the pre-mutation snapshot and records a DELETE audit entry', async () => {
    const oldSip = { id: 'sip-1', monthlyAmount: 5_000 };
    m(svc.getSIPForAudit).mockResolvedValue(oldSip);
    await request(app).delete('/api/investments/sip/sip-1');
    expect(m(svc.getSIPForAudit)).toHaveBeenCalledWith('u1', 'sip-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DELETE',
      entityType: 'SIP',
      entityId: 'sip-1',
      oldValue: oldSip,
    }));
  });

  it('uses the deleted record\'s own id for entityId when the service returns one', async () => {
    m(svc.deleteSIP).mockResolvedValue({ id: 'sip-returned' });
    await request(app).delete('/api/investments/sip/sip-1');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'sip-returned' }));
  });
});

describe('POST /api/investments/sip/:id/transactions', () => {
  const VALID_TX = {
    date: '2024-01-10T00:00:00.000Z',
    units: 10.5,
    nav: 45.5,
    amount: 5_000,
  };

  it('returns 201 on valid SIP transaction', async () => {
    const res = await request(app).post('/api/investments/sip/sip-1/transactions').send(VALID_TX);
    expect(res.status).toBe(201);
  });

  it('returns 422 when units is not positive', async () => {
    const res = await request(app).post('/api/investments/sip/sip-1/transactions').send({ ...VALID_TX, units: -1 });
    expect(res.status).toBe(422);
  });
});

// ─── Investments (equity / MF) ────────────────────────────────────────────────

const VALID_INVESTMENT = {
  type: 'MUTUAL_FUND',
  name: 'Axis Bluechip Fund',
  currency: 'INR',
  unitsOrQuantity: 100,
  purchasePricePerUnit: 45,
  purchaseDate: '2023-01-01',
  currentPricePerUnit: 55,
};

describe('GET /api/investments', () => {
  it('returns 200 with paginated investments', async () => {
    m(svc.getInvestments).mockResolvedValue({
      items: [{ id: 'inv-1', name: 'Axis Bluechip' }],
      pagination: { total: 1, page: 1, pageSize: 25 },
    });
    const res = await request(app).get('/api/investments');
    expect(res.status).toBe(200);
  });

  it('ADMIN with a userId param scopes the listing to that member', async () => {
    await request(app).get(`/api/investments?userId=${VALID_TARGET_ID}`);
    expect(m(svc.getInvestments)).toHaveBeenCalledWith(
      VALID_TARGET_ID, undefined, expect.any(Number), expect.any(Number), 'ADMIN',
    );
  });

  it('ADMIN without a userId param ("Everyone") lists the whole family', async () => {
    await request(app).get('/api/investments');
    expect(m(svc.getInvestments)).toHaveBeenCalledWith(undefined, undefined, 1, 25, 'ADMIN');
  });

  it('MEMBER is always scoped to themselves, even with a userId param', async () => {
    await request(makeMemberApp()).get(`/api/investments?userId=${VALID_TARGET_ID}`);
    expect(m(svc.getInvestments)).toHaveBeenCalledWith(
      'm1', undefined, expect.any(Number), expect.any(Number), 'MEMBER',
    );
  });

  it('passes valid page number through (truthy branch, line 213)', async () => {
    await request(app).get('/api/investments?page=2');
    expect(m(svc.getInvestments)).toHaveBeenCalledWith(undefined, undefined, 2, expect.any(Number), 'ADMIN');
  });

  it('clamps page=0 to page=1', async () => {
    await request(app).get('/api/investments?page=0');
    expect(m(svc.getInvestments)).toHaveBeenCalledWith(undefined, undefined, 1, expect.any(Number), 'ADMIN');
  });

  it('falls back to page=1 when page is not a finite number', async () => {
    await request(app).get('/api/investments?page=invalid');
    // Number('invalid') is NaN → Number.isFinite(NaN) is false → defaults to 1
    expect(m(svc.getInvestments)).toHaveBeenCalledWith(undefined, undefined, 1, expect.any(Number), 'ADMIN');
  });

  it('caps pageSize=200 to 100', async () => {
    await request(app).get('/api/investments?pageSize=200');
    expect(m(svc.getInvestments)).toHaveBeenCalledWith(undefined, undefined, expect.any(Number), 100, 'ADMIN');
  });
});

describe('POST /api/investments', () => {
  it('returns 201 on valid investment creation', async () => {
    const res = await request(app).post('/api/investments').send(VALID_INVESTMENT);
    expect(res.status).toBe(201);
  });

  it('returns 422 when type is invalid', async () => {
    const res = await request(app).post('/api/investments').send({ ...VALID_INVESTMENT, type: 'BAD_TYPE' });
    expect(res.status).toBe(422);
  });

  it('converts a lockInEndDate string into a Date for the service', async () => {
    const res = await request(app)
      .post('/api/investments')
      .send({ ...VALID_INVESTMENT, isTaxSaving: true, lockInEndDate: '2029-03-31' });
    expect(res.status).toBe(201);
    const data = m(svc.createInvestment).mock.calls[0][1];
    expect(data.isTaxSaving).toBe(true);
    expect(data.lockInEndDate).toBeInstanceOf(Date);
    expect(data.lockInEndDate.toISOString()).toBe('2029-03-31T00:00:00.000Z');
  });

  it('returns 422 when unitsOrQuantity is not positive', async () => {
    const res = await request(app).post('/api/investments').send({ ...VALID_INVESTMENT, unitsOrQuantity: -5 });
    expect(res.status).toBe(422);
  });
});

describe('PUT /api/investments/:id', () => {
  it('returns 200 on valid update', async () => {
    const res = await request(app).put('/api/investments/inv-1').send({ currentPricePerUnit: 60 });
    expect(res.status).toBe(200);
  });

  it('fetches the pre-mutation snapshot and records an UPDATE audit entry', async () => {
    const oldInv = { id: 'inv-1', currentPricePerUnit: 55 };
    const newInv = { id: 'inv-1', currentPricePerUnit: 60 };
    m(svc.getInvestmentForAudit).mockResolvedValue(oldInv);
    m(svc.updateInvestment).mockResolvedValue(newInv);
    await request(app).put('/api/investments/inv-1').send({ currentPricePerUnit: 60 });
    expect(m(svc.getInvestmentForAudit)).toHaveBeenCalledWith('u1', 'inv-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'u1',
      action: 'UPDATE',
      entityType: 'Investment',
      entityId: 'inv-1',
      oldValue: oldInv,
      newValue: newInv,
    }));
  });
});

describe('DELETE /api/investments/:id', () => {
  it('returns 204 on deletion', async () => {
    const res = await request(app).delete('/api/investments/inv-1');
    expect(res.status).toBe(204);
  });

  it('fetches the pre-mutation snapshot and records a DELETE audit entry', async () => {
    const oldInv = { id: 'inv-1', currentPricePerUnit: 55 };
    m(svc.getInvestmentForAudit).mockResolvedValue(oldInv);
    await request(app).delete('/api/investments/inv-1');
    expect(m(svc.getInvestmentForAudit)).toHaveBeenCalledWith('u1', 'inv-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DELETE',
      entityType: 'Investment',
      entityId: 'inv-1',
      oldValue: oldInv,
    }));
  });

  it('uses the deleted record\'s own id for entityId when the service returns one', async () => {
    m(svc.deleteInvestment).mockResolvedValue({ id: 'inv-returned' });
    await request(app).delete('/api/investments/inv-1');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'inv-returned' }));
  });
});

// ─── Gold ─────────────────────────────────────────────────────────────────────

const VALID_GOLD = {
  type: 'PHYSICAL',
  quantityGrams: 10,
  purchasePricePerGram: 5000,
  currentPricePerGram: 6000,
  purchaseDate: '2023-01-01',
};

describe('GET /api/investments/gold', () => {
  it('returns 200 with gold holdings', async () => {
    const res = await request(app).get('/api/investments/gold');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

describe('POST /api/investments/gold', () => {
  it('returns 201 on valid gold creation', async () => {
    const res = await request(app).post('/api/investments/gold').send(VALID_GOLD);
    expect(res.status).toBe(201);
  });

  it('returns 422 when type is invalid', async () => {
    const res = await request(app).post('/api/investments/gold').send({ ...VALID_GOLD, type: 'BAR' });
    expect(res.status).toBe(422);
  });

  it('returns 422 when quantityGrams is not positive', async () => {
    const res = await request(app).post('/api/investments/gold').send({ ...VALID_GOLD, quantityGrams: 0 });
    expect(res.status).toBe(422);
  });
});

describe('PUT /api/investments/gold/:id', () => {
  it('returns 200 on valid update', async () => {
    const res = await request(app).put('/api/investments/gold/gold-1').send({ currentPricePerGram: 6500 });
    expect(res.status).toBe(200);
  });

  it('fetches the pre-mutation snapshot and records an UPDATE audit entry', async () => {
    const oldHolding = { id: 'gold-1', currentPricePerGram: 6000 };
    const newHolding = { id: 'gold-1', currentPricePerGram: 6500 };
    m(svc.getGoldHoldingForAudit).mockResolvedValue(oldHolding);
    m(svc.updateGoldHolding).mockResolvedValue(newHolding);
    await request(app).put('/api/investments/gold/gold-1').send({ currentPricePerGram: 6500 });
    expect(m(svc.getGoldHoldingForAudit)).toHaveBeenCalledWith('u1', 'gold-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'u1',
      action: 'UPDATE',
      entityType: 'GoldHolding',
      entityId: 'gold-1',
      oldValue: oldHolding,
      newValue: newHolding,
    }));
  });
});

describe('PUT /api/investments/gold/price', () => {
  it('sets the price for the requester and returns the result', async () => {
    const res = await request(app).put('/api/investments/gold/price').send({ pricePerGram: 7000 });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ pricePerGram: 7000, updatedCount: 1, types: ['PHYSICAL', 'SGB', 'DIGITAL'] });
    expect(m(svc.setGoldPricePerGram)).toHaveBeenCalledWith('u1', 7000);
    // Matched before /gold/:id, so "price" is never treated as a holding id.
    expect(m(svc.updateGoldHolding)).not.toHaveBeenCalled();
  });

  it('records one UPDATE audit entry keyed by the owner, with the old prices', async () => {
    await request(app).put('/api/investments/gold/price').send({ pricePerGram: 7000 });
    expect(m(svc.getGoldPriceTargetsForAudit)).toHaveBeenCalledWith('u1');
    expect(m(recordAuditLog)).toHaveBeenCalledWith({
      performedByUserId: 'u1',
      action: 'UPDATE',
      entityType: 'GoldHolding',
      entityId: 'u1',
      oldValue: [{ id: 'gold-1', type: 'PHYSICAL', currentPricePerGram: 6000 }],
      newValue: { pricePerGram: 7000, updatedCount: 1, types: ['PHYSICAL', 'SGB', 'DIGITAL'] },
    });
  });

  it('accepts a price in rupees and paise', async () => {
    const res = await request(app).put('/api/investments/gold/price').send({ pricePerGram: 7123.45 });
    expect(res.status).toBe(200);
    expect(m(svc.setGoldPricePerGram)).toHaveBeenCalledWith('u1', 7123.45);
  });

  it('writes no audit entry when the owner has no per-gram gold to change', async () => {
    m(svc.setGoldPricePerGram).mockResolvedValueOnce({ pricePerGram: 7000, updatedCount: 0, types: ['PHYSICAL', 'SGB', 'DIGITAL'] } as any);
    const res = await request(app).put('/api/investments/gold/price').send({ pricePerGram: 7000 });
    expect(res.status).toBe(200);
    expect(res.body.data.updatedCount).toBe(0);
    expect(m(recordAuditLog)).not.toHaveBeenCalled();
  });

  it('an admin sets the price for the member passed as targetUserId', async () => {
    await request(app).put(`/api/investments/gold/price?targetUserId=${VALID_TARGET_ID}`).send({ pricePerGram: 7000 });
    expect(m(svc.setGoldPricePerGram)).toHaveBeenCalledWith(VALID_TARGET_ID, 7000);
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ performedByUserId: 'u1', entityId: VALID_TARGET_ID }));
  });

  it('a member always sets their own price, whatever targetUserId says', async () => {
    await request(makeMemberApp()).put(`/api/investments/gold/price?targetUserId=${VALID_TARGET_ID}`).send({ pricePerGram: 7000 });
    expect(m(svc.setGoldPricePerGram)).toHaveBeenCalledWith('m1', 7000);
  });

  it.each([
    ['zero', { pricePerGram: 0 }],
    ['negative', { pricePerGram: -10 }],
    ['a string', { pricePerGram: '7000' }],
    ['missing', {}],
    // Decimal(15,2): past this a write overflows (500), and sub-paisa rounds to ₹0.00.
    ['beyond ₹1 crore a gram', { pricePerGram: 10_000_001 }],
    ['finer than a paisa', { pricePerGram: 0.001 }],
  ])('422s when the price is %s, and changes nothing', async (_label, body) => {
    const res = await request(app).put('/api/investments/gold/price').send(body);
    expect(res.status).toBe(422);
    expect(m(svc.setGoldPricePerGram)).not.toHaveBeenCalled();
    expect(m(recordAuditLog)).not.toHaveBeenCalled();
  });

  it('400s an admin targetUserId that is not a valid id', async () => {
    const res = await request(app).put('/api/investments/gold/price?targetUserId=bad!').send({ pricePerGram: 7000 });
    expect(res.status).toBe(400);
    expect(m(svc.setGoldPricePerGram)).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/investments/gold/:id', () => {
  it('returns 204 on deletion', async () => {
    const res = await request(app).delete('/api/investments/gold/gold-1');
    expect(res.status).toBe(204);
  });

  it('fetches the pre-mutation snapshot and records a DELETE audit entry', async () => {
    const oldHolding = { id: 'gold-1', currentPricePerGram: 6000 };
    m(svc.getGoldHoldingForAudit).mockResolvedValue(oldHolding);
    await request(app).delete('/api/investments/gold/gold-1');
    expect(m(svc.getGoldHoldingForAudit)).toHaveBeenCalledWith('u1', 'gold-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DELETE',
      entityType: 'GoldHolding',
      entityId: 'gold-1',
      oldValue: oldHolding,
    }));
  });

  it('uses the deleted record\'s own id for entityId when the service returns one', async () => {
    m(svc.deleteGoldHolding).mockResolvedValue({ id: 'gold-returned' });
    await request(app).delete('/api/investments/gold/gold-1');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'gold-returned' }));
  });
});

describe('POST /api/investments/gold/:id/sell', () => {
  it('records the sale and an UPDATE audit entry', async () => {
    m(svc.recordGoldHoldingSale).mockResolvedValue({ id: 'gold-1', soldAt: new Date('2026-06-01'), salePrice: 60000 });
    const res = await request(app).post('/api/investments/gold/gold-1/sell').send({ salePrice: 60000, date: '2026-06-01' });
    expect(res.status).toBe(200);
    expect(m(svc.recordGoldHoldingSale)).toHaveBeenCalledWith('u1', 'gold-1', { salePrice: 60000, date: '2026-06-01' }, 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ action: 'UPDATE', entityType: 'GoldHolding' }));
  });

  it('422s a non-positive sale price', async () => {
    const res = await request(app).post('/api/investments/gold/gold-1/sell').send({ salePrice: -1, date: '2026-06-01' });
    expect(res.status).toBe(422);
    expect(m(svc.recordGoldHoldingSale)).not.toHaveBeenCalled();
  });

  it('surfaces the loan-collateral guard as a 409', async () => {
    const { AppError } = await import('../../utils/AppError');
    m(svc.recordGoldHoldingSale).mockRejectedValue(AppError.conflict('This still secures an active loan (Muthoot).'));
    const res = await request(app).post('/api/investments/gold/gold-1/sell').send({ salePrice: 60000, date: '2026-06-01' });
    expect(res.status).toBe(409);
  });
});

// ─── Real Estate ──────────────────────────────────────────────────────────────

const VALID_RE = {
  propertyType: 'RESIDENTIAL',
  propertyName: 'My Apartment',
  location: 'Mumbai',
  purchasePrice: 5_000_000,
  currentValue: 6_000_000,
  purchaseDate: '2020-01-01',
};

describe('GET /api/investments/real-estate', () => {
  it('returns 200 with real estate list', async () => {
    const res = await request(app).get('/api/investments/real-estate');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

describe('POST /api/investments/real-estate', () => {
  it('returns 201 on valid real estate creation', async () => {
    const res = await request(app).post('/api/investments/real-estate').send(VALID_RE);
    expect(res.status).toBe(201);
  });

  it('returns 422 when propertyType is invalid', async () => {
    const res = await request(app).post('/api/investments/real-estate').send({ ...VALID_RE, propertyType: 'SHED' });
    expect(res.status).toBe(422);
  });

  it('returns 422 when purchasePrice is not positive', async () => {
    const res = await request(app).post('/api/investments/real-estate').send({ ...VALID_RE, purchasePrice: 0 });
    expect(res.status).toBe(422);
  });
});

describe('PUT /api/investments/real-estate/:id', () => {
  it('returns 200 on valid update', async () => {
    const res = await request(app).put('/api/investments/real-estate/re-1').send({ currentValue: 7_000_000 });
    expect(res.status).toBe(200);
  });

  it('fetches the owner-scoped pre-mutation snapshot and records an UPDATE audit entry', async () => {
    const oldProp = { id: 're-1', currentValue: 6_000_000 };
    const newProp = { id: 're-1', currentValue: 7_000_000 };
    m(svc.getRealEstateForAudit).mockResolvedValue(oldProp);
    m(svc.updateRealEstate).mockResolvedValue(newProp);
    await request(app).put('/api/investments/real-estate/re-1').send({ currentValue: 7_000_000 });
    expect(m(svc.getRealEstateForAudit)).toHaveBeenCalledWith('u1', 're-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      performedByUserId: 'u1',
      action: 'UPDATE',
      entityType: 'RealEstate',
      entityId: 're-1',
      oldValue: oldProp,
      newValue: newProp,
    }));
  });

  it('reports payments and recurring rules unlinked from a removed co-owner, and files them as their own audit entry', async () => {
    const newProp = { id: 're-1', currentValue: 7_000_000 };
    m(svc.updateRealEstate).mockResolvedValue({
      ...newProp,
      unlinked: { transactionIds: ['t-1'], count: 1, recurringRuleIds: ['rr-1'], recurringRuleCount: 1 },
    });
    const res = await request(app).put('/api/investments/real-estate/re-1').send({ owners: [{ userId: 'u1', sharePercent: 100 }] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ ...newProp, unlinkedPayments: 1, unlinkedRecurringRules: 1 });
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ action: 'UPDATE', newValue: newProp }));
    expect(m(recordAuditLog)).toHaveBeenCalledWith({
      performedByUserId: 'u1', action: 'UNLINK_TRANSACTIONS', entityType: 'RealEstate', entityId: 're-1',
      newValue: { transactionIds: ['t-1'], recurringRuleIds: ['rr-1'], reason: 'Paid by a removed co-owner' },
    });

    // When 0 recurring rules were unlinked, unlinkedRecurringRules is omitted
    m(svc.updateRealEstate).mockResolvedValueOnce({
      ...newProp,
      unlinked: { transactionIds: ['t-1'], count: 1, recurringRuleIds: [], recurringRuleCount: 0 },
    });
    const resTxOnly = await request(app).put('/api/investments/real-estate/re-1').send({ owners: [{ userId: 'u1', sharePercent: 100 }] });
    expect(resTxOnly.body.data).toEqual({ ...newProp, unlinkedPayments: 1 });
  });

  // An explicit null is the only wire-representable "user cleared this field" signal —
  // the form always sends the full object on every save, so omitted/'' can't be relied on.
  it.each(['rentalIncomeMonthly', 'notes'])('accepts an explicit null for %s, passing it through to the service unchanged', async (field) => {
    const res = await request(app).put('/api/investments/real-estate/re-1').send({ [field]: null });
    expect(res.status).toBe(200);
    expect(m(svc.updateRealEstate)).toHaveBeenCalledWith('u1', 're-1', expect.objectContaining({ [field]: null }), 'ADMIN');
  });
});

describe('DELETE /api/investments/real-estate/:id', () => {
  it('returns 204 on deletion', async () => {
    const res = await request(app).delete('/api/investments/real-estate/re-1');
    expect(res.status).toBe(204);
  });

  it('fetches the owner-scoped pre-mutation snapshot and records a DELETE audit entry', async () => {
    const oldProp = { id: 're-1', currentValue: 6_000_000 };
    m(svc.getRealEstateForAudit).mockResolvedValue(oldProp);
    await request(app).delete('/api/investments/real-estate/re-1');
    expect(m(svc.getRealEstateForAudit)).toHaveBeenCalledWith('u1', 're-1', 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DELETE',
      entityType: 'RealEstate',
      entityId: 're-1',
      oldValue: oldProp,
    }));
  });

  it('uses the deleted record\'s own id for entityId when the service returns one', async () => {
    m(svc.deleteRealEstate).mockResolvedValue({ id: 're-returned' });
    await request(app).delete('/api/investments/real-estate/re-1');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ entityId: 're-returned' }));
  });
});

describe('POST /api/investments/real-estate/:id/sell', () => {
  it('records the sale and an UPDATE audit entry', async () => {
    m(svc.recordRealEstateSale).mockResolvedValue({ id: 're-1', soldAt: new Date('2026-06-01'), salePrice: 9_500_000 });
    const res = await request(app).post('/api/investments/real-estate/re-1/sell').send({ salePrice: 9_500_000, date: '2026-06-01' });
    expect(res.status).toBe(200);
    expect(m(svc.recordRealEstateSale)).toHaveBeenCalledWith('u1', 're-1', { salePrice: 9_500_000, date: '2026-06-01' }, 'ADMIN');
    expect(m(recordAuditLog)).toHaveBeenCalledWith(expect.objectContaining({ action: 'UPDATE', entityType: 'RealEstate' }));
  });

  it('422s an unparseable date', async () => {
    const res = await request(app).post('/api/investments/real-estate/re-1/sell').send({ salePrice: 9_500_000, date: 'nonsense' });
    expect(res.status).toBe(422);
    expect(m(svc.recordRealEstateSale)).not.toHaveBeenCalled();
  });

  it('surfaces the loan-collateral guard as a 409, not a raw 500', async () => {
    const { AppError } = await import('../../utils/AppError');
    m(svc.recordRealEstateSale).mockRejectedValue(
      AppError.conflict('This still secures an active loan (HDFC Bank). Close or pay off the loan before recording a sale.'),
    );
    const res = await request(app).post('/api/investments/real-estate/re-1/sell').send({ salePrice: 9_500_000, date: '2026-06-01' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/active loan/i);
  });
});

describe('investments — query validation (bad values are 422, never 500)', () => {
  it.each([
    ['/api/investments/fd?status=BOGUS', () => svc.getFDs],
    ['/api/investments/rd?status=BROKEN', () => svc.getRDs], // BROKEN is an FD status, not RD
    ['/api/investments/sip?status=ACTIVE_ISH', () => svc.getSIPs],
    ['/api/investments?type=CRYPTO_MOON', () => svc.getInvestments],
    ['/api/investments/fd/maturing-soon?days=abc', () => svc.getFDsMaturing],
    ['/api/investments/fd/maturing-soon?days=0', () => svc.getFDsMaturing],
    ['/api/investments/sip/upcoming?days=-3', () => svc.getSIPsUpcoming],
  ])('%s → 422, service not called', async (url, fn) => {
    const res = await request(app).get(url);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect(m(fn())).not.toHaveBeenCalled();
  });

  it('80c-summary falls back to the current FY for an out-of-range fy instead of a 500', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-06-15'));
    try {
      const res = await request(app).get('/api/investments/80c-summary?fy=9999-99');
      expect(res.status).toBe(200);
      expect(m(svc.get80CSummary)).toHaveBeenCalledWith(undefined, '2025-26', 'u1', 'ADMIN');
    } finally {
      vi.useRealTimers();
    }
  });

  it('forwards a valid status and type to the service', async () => {
    await request(app).get('/api/investments/fd?status=MATURED');
    expect(m(svc.getFDs).mock.calls[0][3]).toBe('MATURED');
    await request(app).get('/api/investments?type=MUTUAL_FUND');
    expect(m(svc.getInvestments).mock.calls[0][1]).toBe('MUTUAL_FUND');
  });

  it('keeps the tolerant page/pageSize fallback on the list (bad paging is not an error)', async () => {
    const res = await request(app).get('/api/investments?page=abc&pageSize=9999');
    expect(res.status).toBe(200);
    expect(m(svc.getInvestments).mock.calls[0].slice(2, 4)).toEqual([1, 100]);
  });

  it('uses the default days when the param is empty', async () => {
    await request(app).get('/api/investments/sip/upcoming?days=');
    expect(m(svc.getSIPsUpcoming)).toHaveBeenCalledWith('u1', 7);
  });
});
