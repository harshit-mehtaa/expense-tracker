import { describe, it, expect, vi } from 'vitest';
import {
  demoMayRequest, isDemoEmail, DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL, DEMO_PARENT_EMAIL, DEMO_EMAILS, DEMO_PASSWORD,
} from '../config/demo';
import { currentTenant } from '../config/tenant';
import { requireAuth, signAccessToken } from '../middleware/auth';

describe('isDemoEmail', () => {
  it('matches the demo family\'s fixed addresses, ignoring case and spaces', () => {
    expect(DEMO_EMAILS).toEqual(['demo-admin@user.local', 'demo@user.local', 'demo-parent@user.local']);
    expect([DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL, DEMO_PARENT_EMAIL]).toEqual(DEMO_EMAILS);
    expect(isDemoEmail(' Demo@User.LOCAL ')).toBe(true);
    expect(isDemoEmail(' Demo-Admin@User.LOCAL ')).toBe(true);
    expect(isDemoEmail('demo-parent@user.local')).toBe(true);
    expect(isDemoEmail('demo-other@user.local')).toBe(false);
    expect(isDemoEmail('someone@family.local')).toBe(false);
    expect(isDemoEmail(undefined)).toBe(false);
    expect(isDemoEmail(null)).toBe(false);
  });
});

describe('demoMayRequest', () => {
  it('allows every read but the family database backup', () => {
    for (const m of ['GET', 'HEAD', 'OPTIONS']) expect(demoMayRequest(m, '/api/transactions')).toBe(true);
    expect(demoMayRequest('GET', '/api/admin/backup')).toBe(false);
    expect(demoMayRequest('GET', '/api/admin/backup/')).toBe(false);
    expect(demoMayRequest('HEAD', '/api/admin/backup')).toBe(false);
    expect(demoMayRequest('GET', '/api/admin/audit-log')).toBe(true);
  });

  it('matches paths ignoring case, as Express routes them', () => {
    expect(demoMayRequest('GET', '/api/ADMIN/backup')).toBe(false);
    expect(demoMayRequest('GET', '/api/admin/Backup/')).toBe(false);
    expect(demoMayRequest('HEAD', '/API/ADMIN/BACKUP')).toBe(false);
    expect(demoMayRequest('POST', '/api/Snapshots/net-worth')).toBe(true);
  });

  it('reads an absolute-form target and dot segments as the path they route to', () => {
    expect(demoMayRequest('GET', 'http://x/api/admin/backup')).toBe(false);
    expect(demoMayRequest('GET', '/api/admin/x/../backup')).toBe(false);
    expect(demoMayRequest('get', '/api/admin/backup')).toBe(false);
  });

  it('allows its snapshot and the loan calculators', () => {
    expect(demoMayRequest('POST', '/api/snapshots/net-worth/')).toBe(true);
    expect(demoMayRequest('POST', '/api/loans/derive')).toBe(true);
    expect(demoMayRequest('POST', '/api/loans/l1/prepayment-simulation')).toBe(true);
    expect(demoMayRequest('POST', '/api/loans/l1/prepayments/preview')).toBe(true);
    expect(demoMayRequest('POST', '/api/loans/l1/rate-changes/preview')).toBe(true);
  });

  it('refuses every change, the shared categories and its own password included', () => {
    expect(demoMayRequest('POST', '/api/transactions')).toBe(false);
    expect(demoMayRequest('PUT', '/api/categories/c1')).toBe(false);
    expect(demoMayRequest('POST', '/api/categories/c1/merge')).toBe(false);
    expect(demoMayRequest('DELETE', '/api/categories/c1')).toBe(false);
    expect(demoMayRequest('POST', '/api/auth/change-password')).toBe(false);
    expect(demoMayRequest('POST', '/api/loans/l1/prepayments')).toBe(false);
    expect(demoMayRequest('PATCH', '/api/loans/l1/prepayments/preview/x')).toBe(false);
    // Case is matched as Express routes it; other spellings must fall outside the allowlist.
    expect(demoMayRequest('POST', '/API/snapshots/net-worth')).toBe(true);
    expect(demoMayRequest('POST', '/api//snapshots/net-worth')).toBe(false);
    expect(demoMayRequest('POST', '/api/snapshots%2Fnet-worth')).toBe(false);
  });

  it('has a password that meets the app\'s own rules', () => {
    expect(DEMO_PASSWORD).toMatch(/^(?=.*[A-Z])(?=.*[0-9]).{8,}$/);
  });
});

describe('requireAuth for the demo account', () => {
  let tenantSeen: string | undefined;
  const call = (email: string, method: string, originalUrl: string) => {
    const token = signAccessToken({ userId: 'u-demo', email, role: 'MEMBER' as never });
    // A refusal calls next(err) outside any tenant (nothing is served), so the probe
    // records the tenant only when next() is called to go on.
    const next = vi.fn((err?: unknown) => { if (!err) tenantSeen = currentTenant(); });
    const req = { method, originalUrl, headers: { authorization: `Bearer ${token}` } } as never;
    requireAuth(req, {} as never, next);
    return next.mock.calls[0][0];
  };

  it('refuses a change with 403 DEMO_READ_ONLY, and lets reads through', () => {
    const err = call(DEMO_MEMBER_EMAIL, 'DELETE', '/api/categories/c1?x=1');
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('DEMO_READ_ONLY');
    expect(call(DEMO_MEMBER_EMAIL, 'GET', '/api/categories')).toBeUndefined();
    expect(call(DEMO_ADMIN_EMAIL, 'DELETE', '/api/categories/c1').code).toBe('DEMO_READ_ONLY');
  });

  it('serves a demo address from the demo database', () => {
    call(DEMO_ADMIN_EMAIL, 'GET', '/api/categories');
    expect(tenantSeen).toBe('demo');
  });

  it('leaves every other account alone, in the family\'s database', () => {
    expect(call('real@family.local', 'DELETE', '/api/categories/c1')).toBeUndefined();
    expect(tenantSeen).toBe('real');
  });
});
