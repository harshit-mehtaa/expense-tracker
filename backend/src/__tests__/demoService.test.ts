import { describe, it, expect, vi, beforeEach } from 'vitest';

const hoisted = vi.hoisted(() => ({
  prisma: { user: { findMany: vi.fn() } },
  databaseExists: vi.fn(),
  tenants: [] as string[],
}));

vi.mock('../config/prisma', () => ({ default: hoisted.prisma, prisma: hoisted.prisma, databaseExists: hoisted.databaseExists }));

import { assertDemoAvailable, demoDatabaseExists, getDemoLogins } from '../services/demoService';
import { currentTenant, runAsTenant } from '../config/tenant';

const dbExists = hoisted.databaseExists;
const findMany = hoisted.prisma.user.findMany;

const ready = (email: string, role: 'ADMIN' | 'MEMBER') => ({ email, role, isActive: true, deletedAt: null, mustChangePassword: false });
const ADMIN = ready('demo-admin@user.local', 'ADMIN');
const MEMBER = ready('demo@user.local', 'MEMBER');
const PASSWORD = 'DemoFamily2026';

beforeEach(() => {
  vi.clearAllMocks();
  hoisted.tenants.length = 0;
  dbExists.mockImplementation(async () => true);
  findMany.mockImplementation(async () => { hoisted.tenants.push(currentTenant()); return [ADMIN, MEMBER]; });
});

describe('demoDatabaseExists', () => {
  it('asks whether the demo database exists by name, from any tenant or none', async () => {
    expect(await demoDatabaseExists()).toBe(true);
    expect(dbExists).toHaveBeenCalledWith('test_demo');
    expect(await runAsTenant('demo', demoDatabaseExists)).toBe(true);
    expect(await runAsTenant('real', demoDatabaseExists)).toBe(true);
  });

  it('is false when there is none', async () => {
    dbExists.mockResolvedValueOnce(false);
    expect(await demoDatabaseExists()).toBe(false);
  });
});

describe('assertDemoAvailable', () => {
  it('passes while the demo database exists, and answers 503 DEMO_UNAVAILABLE while it does not', async () => {
    await expect(assertDemoAvailable()).resolves.toBeUndefined();
    dbExists.mockResolvedValueOnce(false);
    await expect(assertDemoAvailable()).rejects.toMatchObject({ statusCode: 503, code: 'DEMO_UNAVAILABLE' });
  });
});

describe('getDemoLogins', () => {
  it('offers the admin\'s and the member\'s sign-ins, read from the demo database', async () => {
    expect(await getDemoLogins()).toEqual({
      admin: { email: 'demo-admin@user.local', password: PASSWORD },
      member: { email: 'demo@user.local', password: PASSWORD },
    });
    expect(findMany.mock.calls[0][0].where).toEqual({ email: { in: ['demo-admin@user.local', 'demo@user.local'] } });
    expect(hoisted.tenants).toEqual(['demo']);
  });

  it('is null, and never connects to it, while there is no demo database', async () => {
    dbExists.mockResolvedValueOnce(false);
    expect(await getDemoLogins()).toBeNull();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('offers only an account that can sign in with the shown password, in its own role', async () => {
    for (const admin of [
      { ...ADMIN, mustChangePassword: true },
      { ...ADMIN, role: 'MEMBER' },
      { ...ADMIN, isActive: false },
      { ...ADMIN, deletedAt: new Date() },
    ]) {
      findMany.mockResolvedValueOnce([admin, MEMBER]);
      expect(await getDemoLogins()).toEqual({ admin: null, member: { email: 'demo@user.local', password: PASSWORD } });
    }
    findMany.mockResolvedValueOnce([ADMIN]);
    expect(await getDemoLogins()).toEqual({ admin: { email: 'demo-admin@user.local', password: PASSWORD }, member: null });
    findMany.mockResolvedValueOnce([]);
    expect(await getDemoLogins()).toBeNull();
  });

  it('never fails the sign-in page: an error is logged and means no demo', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    findMany.mockRejectedValueOnce(new Error('relation "User" does not exist'));
    expect(await getDemoLogins()).toBeNull();
    expect(err).toHaveBeenCalledWith('Could not read the demo sign-ins:', expect.any(Error));
    err.mockRestore();
  });
});
