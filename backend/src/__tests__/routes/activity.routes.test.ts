/**
 * Route tests for /api/activity: who may read what, the query contract, and that the
 * CSV export is itself recorded.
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

vi.mock('../../services/activityService', () => ({
  listActivity: vi.fn(),
  activityAlerts: vi.fn(),
  listActivityForExport: vi.fn(),
  buildActivityCsv: vi.fn(),
}));

vi.mock('../../services/auditService', () => ({ recordAuditLog: vi.fn() }));

import activityRouter from '../../routes/activity';
import * as svc from '../../services/activityService';
import { recordAuditLog } from '../../services/auditService';
import { makeApp } from '../helpers/makeApp';

const member = makeApp(activityRouter, '/api/activity');
const admin = express()
  .use((req: any, _res, next) => { req.__testUser = ADMIN_USER; next(); })
  .use(makeApp(activityRouter, '/api/activity'));

const m = vi.mocked;

beforeEach(() => {
  vi.clearAllMocks();
  m(svc.listActivity).mockResolvedValue({ rows: [], total: 0, page: 1, limit: 50 });
  m(svc.activityAlerts).mockResolvedValue({ total: 0, accounts: [] });
  m(svc.listActivityForExport).mockResolvedValue([]);
  m(svc.buildActivityCsv).mockReturnValue('When,Who\r\n');
});

describe('GET /api/activity', () => {
  it('lets a member read, scoped by the service to their own entries', async () => {
    const res = await request(member).get('/api/activity');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { rows: [], total: 0, page: 1, limit: 50 } });
    expect(svc.listActivity).toHaveBeenCalledWith({ userId: 'member-1', role: 'MEMBER' }, { page: 1, limit: 50 });
  });

  it('passes kind, start and paging through', async () => {
    await request(admin).get('/api/activity?kind=SECURITY&since=2026-12-01T00:00:00.000Z&page=2&limit=20');
    expect(svc.listActivity).toHaveBeenCalledWith(
      { userId: 'admin-1', role: 'ADMIN' },
      { kind: 'SECURITY', since: new Date('2026-12-01T00:00:00.000Z'), page: 2, limit: 20 },
    );
  });

  it('caps the page size rather than refusing it', async () => {
    await request(member).get('/api/activity?limit=5000');
    expect(m(svc.listActivity).mock.calls[0][1].limit).toBe(100);
  });

  it('treats an empty kind or start as not given', async () => {
    await request(member).get('/api/activity?kind=&since=');
    expect(svc.listActivity).toHaveBeenCalledWith({ userId: 'member-1', role: 'MEMBER' }, { page: 1, limit: 50 });
  });

  it.each(['kind=EVERYTHING', 'since=yesterday', 'page=0'])('refuses %s', async (q) => {
    const res = await request(member).get(`/api/activity?${q}`);
    expect(res.status).toBe(422);
    expect(svc.listActivity).not.toHaveBeenCalled();
  });
});

describe('GET /api/activity/alerts', () => {
  it('returns recent failed sign-ins for the requester', async () => {
    m(svc.activityAlerts).mockResolvedValue({ total: 2, accounts: [{ userId: 'member-1', name: 'Priya', count: 2, lastAt: 'x' }] });
    const res = await request(member).get('/api/activity/alerts');
    expect(res.status).toBe(200);
    expect(res.body.data.total).toBe(2);
    expect(svc.activityAlerts).toHaveBeenCalledWith({ userId: 'member-1', role: 'MEMBER' });
  });
});

describe('GET /api/activity/export.csv', () => {
  it('sends the CSV as a download, with the address column for admins', async () => {
    m(svc.listActivityForExport).mockResolvedValue([{ id: 'a' } as any, { id: 'b' } as any]);
    const res = await request(admin).get('/api/activity/export.csv?kind=CHANGE');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="activity-\d{4}-\d{2}-\d{2}\.csv"/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.text).toBe('When,Who\r\n');
    expect(svc.listActivityForExport).toHaveBeenCalledWith({ userId: 'admin-1', role: 'ADMIN' }, { kind: 'CHANGE' });
    expect(svc.buildActivityCsv).toHaveBeenCalledWith(expect.any(Array), true);
  });

  it('leaves the address column out for a member', async () => {
    await request(member).get('/api/activity/export.csv');
    expect(svc.buildActivityCsv).toHaveBeenCalledWith([], false);
  });

  it('records the export itself', async () => {
    m(svc.listActivityForExport).mockResolvedValue([{ id: 'a' } as any]);
    await request(member).get('/api/activity/export.csv?kind=SECURITY');
    expect(recordAuditLog).toHaveBeenCalledWith({
      performedByUserId: 'member-1',
      action: 'EXPORT',
      entityType: 'ActivityLog',
      entityId: 'export',
      newValue: { rows: 1 },
    });
  });
});
