/**
 * Route tests for /api/nominees: the body contract, the member switch, and that every
 * change is recorded in the activity log with the holder as its subject.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const MEMBER_USER = { userId: 'member-1', email: 'm@x.com', role: 'MEMBER' as const };
const ADMIN_USER = { userId: 'admin-1', email: 'a@x.com', role: 'ADMIN' as const };

vi.mock('../../middleware/auth', () => ({
  requireAuth: (req: any, _res: any, next: any) => {
    req.user = req.__testUser ?? MEMBER_USER;
    next();
  },
}));

vi.mock('../../services/nomineeService', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../services/nomineeService')>();
  return {
    ...real,
    listNominees: vi.fn(),
    saveNomination: vi.fn(),
    clearNomination: vi.fn(),
    saveWill: vi.fn(),
  };
});
vi.mock('../../services/auditService', () => ({ recordAuditLog: vi.fn() }));
vi.mock('../../utils/resolveTargetUserId', () => ({ resolveTargetUserId: vi.fn() }));

import nomineesRouter from '../../routes/nominees';
import * as svc from '../../services/nomineeService';
import { recordAuditLog } from '../../services/auditService';
import { resolveTargetUserId } from '../../utils/resolveTargetUserId';
import { AppError } from '../../utils/AppError';
import { makeApp } from '../helpers/makeApp';

const member = makeApp(nomineesRouter, '/api/nominees');
const admin = express()
  .use((req: any, _res, next) => { req.__testUser = ADMIN_USER; next(); })
  .use(makeApp(nomineesRouter, '/api/nominees'));

const m = vi.mocked;
const OVERVIEW = { lines: [], summary: { covered: 0, total: 0, missing: 0, missingValue: 0, needsUpdate: 0, firstNeedsUpdateReason: null }, wills: [] };
const AFTER = { userId: 'member-1', holdingLabel: 'SBI savings', status: 'SET', needsUpdateReason: null, nominatedOn: null, nominees: [] };
const BODY = {
  status: 'SET',
  nominees: [{ name: 'Ananya', relation: 'Spouse', sharePercent: '100' }],
};

beforeEach(() => {
  vi.clearAllMocks();
  m(svc.listNominees).mockResolvedValue(OVERVIEW);
  m(svc.saveNomination).mockResolvedValue({ id: 'nom-1', before: null, after: AFTER as never });
  m(svc.clearNomination).mockResolvedValue({ id: 'nom-1', before: AFTER as never });
  m(svc.saveWill).mockResolvedValue({
    before: { userId: 'member-1', madeOn: null, location: null },
    after: { userId: 'member-1', madeOn: '2024-03-01T00:00:00.000Z', location: 'Locker' },
  });
  m(resolveTargetUserId).mockResolvedValue(undefined);
});

describe('GET /api/nominees', () => {
  it('lists for the requester, narrowed by the member switch', async () => {
    m(resolveTargetUserId).mockResolvedValue('member-1');
    const res = await request(admin).get('/api/nominees?userId=member-1');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: OVERVIEW });
    expect(svc.listNominees).toHaveBeenCalledWith({ userId: 'admin-1', role: 'ADMIN' }, 'member-1');
    expect(m(resolveTargetUserId).mock.calls[0][1]).toEqual({ paramName: 'userId' });
  });
});

describe('PUT /api/nominees/:kind/:targetId', () => {
  it('saves and records a new nomination, with the holder as subject', async () => {
    const res = await request(member).put('/api/nominees/BANK_ACCOUNT/ba-1').send({ ...BODY, nominatedOn: '2016-04-01' });
    expect(res.status).toBe(200);
    expect(svc.saveNomination).toHaveBeenCalledWith(
      { userId: 'member-1', role: 'MEMBER' },
      { kind: 'BANK_ACCOUNT', id: 'ba-1' },
      {
        status: 'SET',
        nominees: [{ name: 'Ananya', relation: 'Spouse', sharePercent: '100' }],
        needsUpdateReason: null,
        nominatedOn: new Date('2016-04-01'),
      },
    );
    expect(recordAuditLog).toHaveBeenCalledWith({
      performedByUserId: 'member-1', action: 'CREATE', entityType: 'Nomination', entityId: 'nom-1',
      oldValue: null, newValue: AFTER,
    });
  });

  it('records an update when one was already there', async () => {
    m(svc.saveNomination).mockResolvedValue({ id: 'nom-1', before: AFTER as never, after: AFTER as never });
    await request(member).put('/api/nominees/INVESTMENT_GROUP/member-1.DEMAT').send(BODY);
    expect(svc.saveNomination.mock.calls[0][1]).toEqual({ kind: 'INVESTMENT_GROUP', userId: 'member-1', group: 'DEMAT' });
    expect(m(recordAuditLog).mock.calls[0][0]).toMatchObject({ action: 'UPDATE', oldValue: AFTER });
  });

  it.each([
    ['an unknown status', { ...BODY, status: 'MAYBE' }],
    ['four nominees', { ...BODY, nominees: Array(4).fill({ name: 'A', sharePercent: '25' }) }],
    ['a blank name', { ...BODY, nominees: [{ name: ' ', sharePercent: '100' }] }],
    ['a share with three decimals', { ...BODY, nominees: [{ name: 'A', sharePercent: '33.333' }] }],
    ['a zero share', { ...BODY, nominees: [{ name: 'A', sharePercent: '0' }] }],
    ['a share over 100', { ...BODY, nominees: [{ name: 'A', sharePercent: '100.01' }] }],
    ['a share sent as a number', { ...BODY, nominees: [{ name: 'A', sharePercent: 100 }] }],
    ['a bad date', { ...BODY, nominatedOn: 'soon' }],
    ['a date that does not exist', { ...BODY, nominatedOn: '2016-02-30' }],
    ['a date before 1900', { ...BODY, nominatedOn: '0001-01-01' }],
    ['a date in the future', { ...BODY, nominatedOn: '2999-01-01' }],
    ['an over-long reason', { status: 'NEEDS_UPDATE', nominees: [], needsUpdateReason: 'x'.repeat(301) }],
  ])('rejects %s with 422', async (_label, body) => {
    const res = await request(member).put('/api/nominees/BANK_ACCOUNT/ba-1').send(body);
    expect(res.status).toBe(422);
    expect(svc.saveNomination).not.toHaveBeenCalled();
  });

  it('answers 404 for a kind it does not know', async () => {
    const res = await request(member).put('/api/nominees/LOAN/l-1').send(BODY);
    expect(res.status).toBe(404);
  });

  it('passes on the service\'s 404 for someone else\'s holding, recording nothing', async () => {
    m(svc.saveNomination).mockRejectedValue(AppError.notFound('Holding'));
    const res = await request(member).put('/api/nominees/BANK_ACCOUNT/ba-2').send(BODY);
    expect(res.status).toBe(404);
    expect(recordAuditLog).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/nominees/:kind/:targetId', () => {
  it('clears and records what was there', async () => {
    const res = await request(member).delete('/api/nominees/BANK_ACCOUNT/ba-1');
    expect(res.status).toBe(204);
    expect(recordAuditLog).toHaveBeenCalledWith({
      performedByUserId: 'member-1', action: 'DELETE', entityType: 'Nomination', entityId: 'nom-1',
      oldValue: AFTER, newValue: null,
    });
  });

  it('records nothing when there was nothing to clear', async () => {
    m(svc.clearNomination).mockResolvedValue(null);
    expect((await request(member).delete('/api/nominees/BANK_ACCOUNT/ba-1')).status).toBe(204);
    expect(recordAuditLog).not.toHaveBeenCalled();
  });
});

describe('PUT /api/nominees/will/:userId', () => {
  it('records a will, filed under the member it belongs to', async () => {
    const res = await request(member).put('/api/nominees/will/member-1').send({ madeOn: '2024-03-01', location: 'Locker' });
    expect(res.status).toBe(200);
    expect(svc.saveWill).toHaveBeenCalledWith({ userId: 'member-1', role: 'MEMBER' }, 'member-1', { madeOn: new Date('2024-03-01'), location: 'Locker' });
    expect(recordAuditLog).toHaveBeenCalledWith({
      performedByUserId: 'member-1', action: 'UPDATE', entityType: 'Will', entityId: 'member-1',
      oldValue: { userId: 'member-1', madeOn: null, location: null },
      newValue: { userId: 'member-1', madeOn: '2024-03-01T00:00:00.000Z', location: 'Locker' },
    });
  });

  it('clears a will with nulls, and rejects a bad date', async () => {
    await request(member).put('/api/nominees/will/member-1').send({ madeOn: null, location: null });
    expect(svc.saveWill).toHaveBeenCalledWith(expect.anything(), 'member-1', { madeOn: null, location: null });
    expect((await request(member).put('/api/nominees/will/member-1').send({ madeOn: 'yesterday' })).status).toBe(422);
    expect((await request(member).put('/api/nominees/will/member-1').send({ madeOn: '2024-02-31' })).status).toBe(422);
    await request(member).put('/api/nominees/will/member-1').send({ madeOn: '2024-02-29' });
    expect(svc.saveWill).toHaveBeenLastCalledWith(expect.anything(), 'member-1', { madeOn: new Date('2024-02-29T00:00:00.000Z'), location: null });
  });
});
