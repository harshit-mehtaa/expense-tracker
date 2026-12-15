import { describe, it, expect, vi, beforeEach } from 'vitest';

const hoisted = vi.hoisted(() => ({
  prisma: { $queryRaw: vi.fn(), user: { findMany: vi.fn() } },
  tenants: [] as string[],
}));

vi.mock('../config/prisma', () => ({ default: hoisted.prisma, prisma: hoisted.prisma }));

import { assertDemoAvailable, demoDatabaseExists, getDemoLogins } from '../services/demoService';
import { currentTenant } from '../config/tenant';

const queryRaw = hoisted.prisma.$queryRaw;
const findMany = hoisted.prisma.user.findMany;

const ready = (email: string, role: 'ADMIN' | 'MEMBER') => ({ email, role, isActive: true, deletedAt: null, mustChangePassword: false });
const ADMIN = ready('demo-admin@user.local', 'ADMIN');
const MEMBER = ready('demo@user.local', 'MEMBER');
const PASSWORD = 'DemoFamily2026';

beforeEach(() => {
  vi.clearAllMocks();
  hoisted.tenants.length = 0;
  queryRaw.mockImplementation(async () => { hoisted.tenants.push(currentTenant()); return [{ found: 1 }]; });
  findMany.mockImplementation(async () => { hoisted.tenants.push(currentTenant()); return [ADMIN, MEMBER]; });
});

describe('demoDatabaseExists', () => {
  it('asks the server\'s catalogue for the demo database by name, from the family\'s connection', async () => {
    expect(await demoDatabaseExists()).toBe(true);
    const [strings, name] = queryRaw.mock.calls[0];
    expect(strings.join('?')).toContain('FROM pg_database WHERE datname = ?');
    expect(name).toBe('test_demo');
    expect(hoisted.tenants).toEqual(['real']);
  });

  it('is false when there is none', async () => {
    queryRaw.mockResolvedValueOnce([]);
    expect(await demoDatabaseExists()).toBe(false);
  });
});

describe('assertDemoAvailable', () => {
  it('passes while the demo database exists, and answers 503 DEMO_UNAVAILABLE while it does not', async () => {
    await expect(assertDemoAvailable()).resolves.toBeUndefined();
    queryRaw.mockResolvedValueOnce([]);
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
    expect(hoisted.tenants).toEqual(['real', 'demo']);
  });

  it('is null, and never connects to it, while there is no demo database', async () => {
    queryRaw.mockResolvedValueOnce([]);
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
