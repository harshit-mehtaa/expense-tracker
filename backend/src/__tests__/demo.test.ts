import { describe, it, expect, vi } from 'vitest';
import { demoMayRequest, isDemoEmail, DEMO_EMAIL, DEMO_PASSWORD } from '../config/demo';
import { requireAuth, signAccessToken } from '../middleware/auth';

describe('isDemoEmail', () => {
  it('matches the fixed demo address, ignoring case and spaces', () => {
    expect(DEMO_EMAIL).toBe('demo@user.local');
    expect(isDemoEmail(' Demo@User.LOCAL ')).toBe(true);
    expect(isDemoEmail('someone@family.local')).toBe(false);
    expect(isDemoEmail(undefined)).toBe(false);
    expect(isDemoEmail(null)).toBe(false);
  });
});

describe('demoMayRequest', () => {
  it('allows every read', () => {
    for (const m of ['GET', 'HEAD', 'OPTIONS']) expect(demoMayRequest(m, '/api/transactions')).toBe(true);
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
    // The allowlist is exact; Express is not, so other spellings must fall outside it.
    expect(demoMayRequest('POST', '/API/snapshots/net-worth')).toBe(false);
    expect(demoMayRequest('POST', '/api//snapshots/net-worth')).toBe(false);
    expect(demoMayRequest('POST', '/api/snapshots%2Fnet-worth')).toBe(false);
  });

  it('has a password that meets the app\'s own rules', () => {
    expect(DEMO_PASSWORD).toMatch(/^(?=.*[A-Z])(?=.*[0-9]).{8,}$/);
  });
});

describe('requireAuth for the demo account', () => {
  const call = (email: string, method: string, originalUrl: string) => {
    const token = signAccessToken({ userId: 'u-demo', email, role: 'MEMBER' as never });
    const next = vi.fn();
    const req = { method, originalUrl, headers: { authorization: `Bearer ${token}` } } as never;
    requireAuth(req, {} as never, next);
    return next.mock.calls[0][0];
  };

  it('refuses a change with 403 DEMO_READ_ONLY, and lets reads through', () => {
    const err = call(DEMO_EMAIL, 'DELETE', '/api/categories/c1?x=1');
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('DEMO_READ_ONLY');
    expect(call(DEMO_EMAIL, 'GET', '/api/categories')).toBeUndefined();
  });

  it('leaves every other account alone', () => {
    expect(call('real@family.local', 'DELETE', '/api/categories/c1')).toBeUndefined();
  });
});
