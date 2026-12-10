/**
 * /api/admin with the REAL requireAdmin. admin.routes.test.ts stubs it to next(), so
 * nothing there would notice a route (the full-database backup above all) slipping out
 * from under `router.use(requireAuth, requireAdmin)`.
 */
import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

vi.mock('../../middleware/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../middleware/auth')>();
  return {
    ...actual,
    requireAuth: (req: any, _res: any, next: any) => {
      req.user = { userId: 'member-1', email: 'm@example.com', role: 'MEMBER' };
      next();
    },
  };
});

vi.mock('../../services/backupService', () => ({
  createDatabaseBackup: vi.fn(),
  backupFilename: vi.fn(() => 'x.sql'),
}));

import adminRouter from '../../routes/admin';
import { createDatabaseBackup } from '../../services/backupService';
import { makeApp } from '../helpers/makeApp';

const app = makeApp(adminRouter, '/api/admin');

describe('/api/admin — members are refused', () => {
  it.each(['/backup', '/users', '/audit-log'])('GET %s is 403 for a MEMBER and runs nothing', async (path) => {
    const res = await request(app).get(`/api/admin${path}`);
    expect(res.status).toBe(403);
    expect(createDatabaseBackup).not.toHaveBeenCalled();
  });
});
