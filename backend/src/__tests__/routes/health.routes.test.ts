/**
 * Route integration tests for /api/health.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';

// health.ts uses `import prisma from '../config/prisma'` (default import)
vi.mock('../../config/prisma', () => {
  const prisma = { $queryRaw: vi.fn() };
  return { default: prisma, prisma };
});

import healthRouter from '../../routes/health';
import prisma from '../../config/prisma';
import { makeApp } from '../helpers/makeApp';
import { currentTenant } from '../../config/tenant';

const queryRawMock = (prisma as any).$queryRaw as ReturnType<typeof vi.fn>;
const app = makeApp(healthRouter, '/api/health');

beforeEach(() => {
  vi.clearAllMocks();
  queryRawMock.mockResolvedValue([{ 1: 1 }]);
});

describe('GET /api/health', () => {
  it('probes the family\'s database, saying so itself (nobody signs in here)', async () => {
    let tenant: string | undefined;
    queryRawMock.mockImplementationOnce(async () => { tenant = currentTenant(); return [{ 1: 1 }]; });
    await request(app).get('/api/health');
    expect(tenant).toBe('real');
  });

  it('returns 200 with status ok when DB is connected', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.db).toBe('connected');
  });

  it('returns 200 with status degraded when DB query fails', async () => {
    queryRawMock.mockRejectedValue(new Error('Connection refused'));
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('degraded');
    expect(res.body.data.db).toBe('disconnected');
  });

  it('includes uptime and timestamp fields', async () => {
    const res = await request(app).get('/api/health');
    expect(res.body.data.uptime).toBeTypeOf('number');
    expect(res.body.data.timestamp).toMatch(/^\d{4}-/); // ISO date string
  });

  it('falls back to version 1.0.0 when npm_package_version env var is not set', async () => {
    const original = process.env.npm_package_version;
    delete process.env.npm_package_version;
    try {
      const res = await request(app).get('/api/health');
      expect(res.body.data.version).toBe('1.0.0');
    } finally {
      if (original !== undefined) {
        process.env.npm_package_version = original;
      }
    }
  });
});
