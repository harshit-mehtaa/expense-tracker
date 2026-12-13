/**
 * Route integration tests for /api/accounts.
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

vi.mock('../../services/auditService', () => ({
  recordAuditLog: vi.fn(),
}));

vi.mock('../../services/accountService', () => ({
  getAccounts: vi.fn(),
  getAccountById: vi.fn(),
  createAccount: vi.fn(),
  updateAccount: vi.fn(),
  deleteAccount: vi.fn(),
  reconcileAccount: vi.fn(),
  applyAnchor: vi.fn(),
  setBalanceAsOf: vi.fn(),
}));

import accountsRouter from '../../routes/accounts';
import * as svc from '../../services/accountService';
import { recordAuditLog } from '../../services/auditService';
import { makeApp } from '../helpers/makeApp';

const app = makeApp(accountsRouter, '/api/accounts');

const getAccountsMock = svc.getAccounts as ReturnType<typeof vi.fn>;
const getByIdMock = svc.getAccountById as ReturnType<typeof vi.fn>;
const createMock = svc.createAccount as ReturnType<typeof vi.fn>;
const updateMock = svc.updateAccount as ReturnType<typeof vi.fn>;
const deleteMock = svc.deleteAccount as ReturnType<typeof vi.fn>;
const reconcileMock = svc.reconcileAccount as ReturnType<typeof vi.fn>;
const applyAnchorMock = svc.applyAnchor as ReturnType<typeof vi.fn>;
const balanceAsOfMock = svc.setBalanceAsOf as ReturnType<typeof vi.fn>;
const auditMock = recordAuditLog as ReturnType<typeof vi.fn>;

const MOCK_ACCOUNT = { id: 'acc-1', bankName: 'HDFC', accountType: 'SAVINGS', currentBalance: 50000 };

beforeEach(() => {
  vi.clearAllMocks();
  getAccountsMock.mockResolvedValue([MOCK_ACCOUNT]);
  getByIdMock.mockResolvedValue(MOCK_ACCOUNT);
  createMock.mockResolvedValue({ ...MOCK_ACCOUNT, id: 'acc-new' });
  updateMock.mockResolvedValue(MOCK_ACCOUNT);
  deleteMock.mockResolvedValue(undefined);
  reconcileMock.mockResolvedValue({ ...MOCK_ACCOUNT, currentBalance: 45000 });
  balanceAsOfMock.mockResolvedValue({
    account: { ...MOCK_ACCOUNT, currentBalance: 37177.13 },
    supersededTransactionCount: 0,
    openingBalance: '157177.13',
    openingBalanceDate: new Date('2026-03-31T18:30:00.000Z'),
  });
  applyAnchorMock.mockResolvedValue({ account: { ...MOCK_ACCOUNT, openingBalance: 50000, openingBalanceDate: new Date('2026-01-01') }, supersededTransactionCount: 3 });
});

describe('GET /api/accounts', () => {
  it('returns 200 with account list', async () => {
    const res = await request(app).get('/api/accounts');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });
});

describe('GET /api/accounts/:id', () => {
  it('returns 200 with the account', async () => {
    const res = await request(app).get('/api/accounts/acc-1');
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe('acc-1');
  });

  it('propagates 404 from service', async () => {
    const { AppError } = await import('../../utils/AppError');
    getByIdMock.mockRejectedValue(AppError.notFound('Account'));
    const res = await request(app).get('/api/accounts/nonexistent');
    expect(res.status).toBe(404);
  });
});

describe('POST /api/accounts', () => {
  const VALID_BODY = { bankName: 'SBI', accountType: 'SAVINGS', currentBalance: 10000 };

  it('returns 201 on valid creation', async () => {
    const res = await request(app).post('/api/accounts').send(VALID_BODY);
    expect(res.status).toBe(201);
    expect(createMock).toHaveBeenCalled();
  });

  it('accepts credit card accounts', async () => {
    const res = await request(app).post('/api/accounts').send({
      ...VALID_BODY,
      accountType: 'CREDIT_CARD',
      currentBalance: -25000,
      creditLimit: 300000,
      billingCycleStartDay: 2,
      billingCycleEndDay: 1,
      paymentDueDay: 18,
    });
    expect(res.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        accountType: 'CREDIT_CARD',
        currentBalance: -25000,
        creditLimit: 300000,
        billingCycleStartDay: 2,
        billingCycleEndDay: 1,
        paymentDueDay: 18,
      }),
    );
  });

  it('accepts debit and prepaid card account types', async () => {
    const debitRes = await request(app).post('/api/accounts').send({ ...VALID_BODY, accountType: 'DEBIT_CARD' });
    const prepaidRes = await request(app).post('/api/accounts').send({ ...VALID_BODY, accountType: 'PREPAID_CARD' });

    expect(debitRes.status).toBe(201);
    expect(prepaidRes.status).toBe(201);
  });

  it('accepts a full account number instead of only last 4 digits', async () => {
    const res = await request(app).post('/api/accounts').send({ ...VALID_BODY, accountNumber: '1234 5678 9012' });
    expect(res.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ accountNumber: '1234 5678 9012' }),
    );
  });

  it('accepts and normalizes a full IFSC code', async () => {
    const res = await request(app).post('/api/accounts').send({ ...VALID_BODY, ifscCode: 'hdfc0001234' });
    expect(res.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ ifscCode: 'HDFC0001234' }),
    );
  });

  it('ignores empty optional form fields', async () => {
    const res = await request(app).post('/api/accounts').send({
      ...VALID_BODY,
      ifscPrefix: '',
      ifscCode: '',
      accountNumber: '',
      accountNumberLast4: '',
      upiId: '',
      maturityDate: '',
    });

    expect(res.status).toBe(201);
    expect(createMock).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        ifscPrefix: undefined,
        ifscCode: undefined,
        accountNumber: undefined,
        accountNumberLast4: undefined,
        upiId: undefined,
        maturityDate: undefined,
      }),
    );
  });

  it('returns 422 when IFSC code is invalid', async () => {
    const res = await request(app).post('/api/accounts').send({ ...VALID_BODY, ifscCode: 'HDFC1234' });
    expect(res.status).toBe(422);
  });

  it('returns 422 when bankName is empty', async () => {
    const res = await request(app).post('/api/accounts').send({ ...VALID_BODY, bankName: '' });
    expect(res.status).toBe(422);
  });

  it('returns 422 when bankName is the selector-only Other option', async () => {
    const res = await request(app).post('/api/accounts').send({ ...VALID_BODY, bankName: 'Other' });
    expect(res.status).toBe(422);
  });

  it('returns 422 when accountType is invalid', async () => {
    const res = await request(app).post('/api/accounts').send({ ...VALID_BODY, accountType: 'INVALID' });
    expect(res.status).toBe(422);
  });

  it('returns 422 for CASH — it is system-managed and excluded from manual creation', async () => {
    const res = await request(app).post('/api/accounts').send({ ...VALID_BODY, accountType: 'CASH' });
    expect(res.status).toBe(422);
    expect(createMock).not.toHaveBeenCalled();
  });

  it('returns 422 when billing cycle days are outside 1-31', async () => {
    const res = await request(app).post('/api/accounts').send({
      ...VALID_BODY,
      accountType: 'CREDIT_CARD',
      billingCycleStartDay: 0,
      billingCycleEndDay: 32,
      paymentDueDay: 45,
    });
    expect(res.status).toBe(422);
  });
});

describe('PUT /api/accounts/:id', () => {
  // zod 4's .partial() fills a field's .default() in when the key is missing, which would
  // overwrite the stored balance with 0 and the currency with INR on every edit. patchOf
  // strips defaults: an update carries only what it was sent.
  it('does not fill create-time defaults (currentBalance, currency) into an update', async () => {
    await request(app).put('/api/accounts/acc-1').send({ bankName: 'ICICI' });
    const sent = updateMock.mock.calls[0][3];
    expect(sent).not.toHaveProperty('currentBalance');
    expect(sent).not.toHaveProperty('currency');
  });

  it('still validates and coerces a balance that is sent', async () => {
    await request(app).put('/api/accounts/acc-1').send({ currentBalance: '1250.50' });
    expect(updateMock.mock.calls[0][3]).toEqual({ currentBalance: 1250.5 });
  });

  it('returns 200 on successful update', async () => {
    const res = await request(app).put('/api/accounts/acc-1').send({ bankName: 'ICICI' });
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN', { bankName: 'ICICI' });
  });

  // An explicit null is the only way a full-object-on-every-save form can signal "the
  // user cleared this field" — omitting the key (or sending '') is indistinguishable
  // from "not touched". See insurance.ts's identical premiumDueDate precedent.
  it.each([
    'accountNumber',
    'ifscCode',
    'ifscPrefix',
    'accountNumberLast4',
    'upiId',
    'maturityDate',
  ])('accepts an explicit null for string field %s, passing it through to the service unchanged', async (field) => {
    const res = await request(app).put('/api/accounts/acc-1').send({ [field]: null });
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN', expect.objectContaining({ [field]: null }));
  });

  it.each([
    'creditLimit',
    'billingCycleStartDay',
    'billingCycleEndDay',
    'paymentDueDay',
  ])('accepts an explicit null for numeric field %s, passing it through to the service unchanged', async (field) => {
    const res = await request(app).put('/api/accounts/acc-1').send({ [field]: null });
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN', expect.objectContaining({ [field]: null }));
  });

  it.each([
    'creditLimit',
    'billingCycleStartDay',
    'billingCycleEndDay',
    'paymentDueDay',
  ])('treats an empty-string %s (a cleared form input) as omitted, not as 0 or null', async (field) => {
    const res = await request(app).put('/api/accounts/acc-1').send({ [field]: '' });
    expect(res.status).toBe(200);
    expect(updateMock.mock.calls[0][3][field]).toBeUndefined();
  });

  it('sends ifscPrefix:null to the service when ifscCode is null too (no ?? fallback masking it)', async () => {
    const res = await request(app).put('/api/accounts/acc-1').send({ ifscCode: null, ifscPrefix: null });
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN', expect.objectContaining({ ifscCode: null, ifscPrefix: null }));
  });
});

describe('DELETE /api/accounts/:id', () => {
  it('returns 204 on deletion', async () => {
    const res = await request(app).delete('/api/accounts/acc-1');
    expect(res.status).toBe(204);
    expect(deleteMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN');
  });

  it('falls back to the URL param for entityId when deleteAccount resolves falsy', async () => {
    deleteMock.mockResolvedValue(undefined);
    await request(app).delete('/api/accounts/acc-1');
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'DELETE',
      entityType: 'BankAccount',
      entityId: 'acc-1',
      oldValue: MOCK_ACCOUNT,
    }));
  });

  it('prefers the deleted row\'s own id for entityId when deleteAccount returns a record', async () => {
    // id deliberately differs from the URL param so this proves the left arm ran.
    deleteMock.mockResolvedValue({ id: 'deleted-acc-id' });
    await request(app).delete('/api/accounts/acc-1');
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'deleted-acc-id' }));
  });

  it('fetches the audit snapshot before performing the delete', async () => {
    await request(app).delete('/api/accounts/acc-1');
    expect(getByIdMock.mock.invocationCallOrder[0]).toBeLessThan(deleteMock.mock.invocationCallOrder[0]);
  });
});

describe('POST /api/accounts/:id/reconcile', () => {
  it('returns 200 on valid reconciliation', async () => {
    const res = await request(app).post('/api/accounts/acc-1/reconcile').send({ actualBalance: 45000 });
    expect(res.status).toBe(200);
  });

  it('allows negative balances for credit card reconciliation', async () => {
    const res = await request(app).post('/api/accounts/acc-1/reconcile').send({ actualBalance: -100 });
    expect(res.status).toBe(200);
    expect(reconcileMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN', -100, undefined);
  });
});

describe('PUT /api/accounts/:id/opening-balance', () => {
  it('returns 200 and includes supersededTransactionCount on a valid set', async () => {
    const res = await request(app).put('/api/accounts/acc-1/opening-balance')
      .send({ openingBalance: 50000, openingBalanceDate: '2026-01-01' });
    expect(res.status).toBe(200);
    expect(res.body.data.supersededTransactionCount).toBe(3);
    expect(applyAnchorMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN', 50000, '2026-01-01');
  });

  it('accepts both null (clear) as a valid request', async () => {
    const res = await request(app).put('/api/accounts/acc-1/opening-balance')
      .send({ openingBalance: null, openingBalanceDate: null });
    expect(res.status).toBe(200);
    expect(applyAnchorMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN', null, null);
  });

  it('returns 422 when only openingBalance is provided (both-or-neither)', async () => {
    const res = await request(app).put('/api/accounts/acc-1/opening-balance').send({ openingBalance: 50000 });
    expect(res.status).toBe(422);
    expect(applyAnchorMock).not.toHaveBeenCalled();
  });

  it('returns 422 when only openingBalanceDate is provided (both-or-neither)', async () => {
    const res = await request(app).put('/api/accounts/acc-1/opening-balance').send({ openingBalanceDate: '2026-01-01' });
    expect(res.status).toBe(422);
  });

  it('returns 422 for a malformed date string', async () => {
    const res = await request(app).put('/api/accounts/acc-1/opening-balance')
      .send({ openingBalance: 100, openingBalanceDate: '01-01-2026' });
    expect(res.status).toBe(422);
  });

  it('returns 422 for a future date', async () => {
    const future = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const res = await request(app).put('/api/accounts/acc-1/opening-balance')
      .send({ openingBalance: 100, openingBalanceDate: future });
    expect(res.status).toBe(422);
    expect(applyAnchorMock).not.toHaveBeenCalled();
  });

  it('audit-logs with action SET_OPENING_BALANCE', async () => {
    await request(app).put('/api/accounts/acc-1/opening-balance').send({ openingBalance: 50000, openingBalanceDate: '2026-01-01' });
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'SET_OPENING_BALANCE', entityType: 'BankAccount' }));
  });
});

describe('PUT /api/accounts/:id/balance-as-of', () => {
  it('returns 200 with the account and the derived opening balance and date', async () => {
    const res = await request(app).put('/api/accounts/acc-1/balance-as-of').send({ balance: 37177.13, asOf: '2026-11-30' });
    expect(res.status).toBe(200);
    expect(balanceAsOfMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN', 37177.13, '2026-11-30');
    expect(res.body.data.currentBalance).toBe(37177.13);
    expect(res.body.data.derivedOpeningBalance).toBe('157177.13');
    expect(res.body.data.derivedOpeningBalanceDate).toBe('2026-03-31T18:30:00.000Z');
  });

  it('accepts a numeric string balance (form input)', async () => {
    const res = await request(app).put('/api/accounts/acc-1/balance-as-of').send({ balance: '-250.50', asOf: '2026-11-30' });
    expect(res.status).toBe(200);
    expect(balanceAsOfMock).toHaveBeenCalledWith('acc-1', 'u1', 'ADMIN', -250.5, '2026-11-30');
  });

  it.each([
    ['missing balance', { asOf: '2026-11-30' }],
    ['empty balance', { balance: '', asOf: '2026-11-30' }],
    ['non-numeric balance', { balance: 'abc', asOf: '2026-11-30' }],
    ['malformed date', { balance: 100, asOf: '30-11-2026' }],
    ['missing date', { balance: 100 }],
    ['impossible date', { balance: 100, asOf: '2026-02-30' }],
    ['balance wider than the column', { balance: 1e13, asOf: '2026-11-30' }],
    ['negative balance wider than the column', { balance: -1e13, asOf: '2026-11-30' }],
  ])('returns 422 for %s', async (_label, body) => {
    const res = await request(app).put('/api/accounts/acc-1/balance-as-of').send(body);
    expect(res.status).toBe(422);
    expect(balanceAsOfMock).not.toHaveBeenCalled();
  });

  it('returns 422 for a future date', async () => {
    const future = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const res = await request(app).put('/api/accounts/acc-1/balance-as-of').send({ balance: 100, asOf: future });
    expect(res.status).toBe(422);
    expect(balanceAsOfMock).not.toHaveBeenCalled();
  });

  it('audit-logs with action SET_BALANCE_FROM_STATEMENT, old and new account', async () => {
    await request(app).put('/api/accounts/acc-1/balance-as-of').send({ balance: 100, asOf: '2026-11-30' });
    expect(auditMock).toHaveBeenCalledWith(expect.objectContaining({
      action: 'SET_BALANCE_FROM_STATEMENT',
      entityType: 'BankAccount',
      entityId: 'acc-1',
      oldValue: MOCK_ACCOUNT,
    }));
  });
});
