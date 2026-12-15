import { describe, it, expect } from 'vitest';
import { TenantUnsetError, currentTenant, hideDemoUsers, runAsTenant, tenantForEmail } from '../config/tenant';

describe('tenantForEmail', () => {
  it('sends the demo family\'s addresses to the demo database and everyone else to the family\'s', () => {
    expect(tenantForEmail('demo-admin@user.local')).toBe('demo');
    expect(tenantForEmail(' DEMO@user.local')).toBe('demo');
    expect(tenantForEmail('demo-parent@user.local')).toBe('demo');
    expect(tenantForEmail('someone@family.local')).toBe('real');
    expect(tenantForEmail(null)).toBe('real');
    expect(tenantForEmail(undefined)).toBe('real');
  });
});

describe('runAsTenant', () => {
  it('refuses to guess outside any work that set it: no silent fallback to the family\'s data', () => {
    expect(() => currentTenant()).toThrow(TenantUnsetError);
    expect(runAsTenant('real', currentTenant)).toBe('real');
  });

  it('carries the tenant across awaits and timers', async () => {
    const seen = await runAsTenant('demo', async () => {
      await Promise.resolve();
      const later = await new Promise<string>((resolve) => setImmediate(() => resolve(currentTenant())));
      return [currentTenant(), later];
    });
    expect(seen).toEqual(['demo', 'demo']);
    expect(() => currentTenant()).toThrow(TenantUnsetError);
  });

  it('never lets work running for the demo switch to the family\'s database', () => {
    expect(() => runAsTenant('demo', () => runAsTenant('real', () => 'leaked'))).toThrow(/cannot switch/);
    expect(runAsTenant('demo', () => runAsTenant('demo', () => currentTenant()))).toBe('demo');
    expect(runAsTenant('real', () => runAsTenant('demo', () => currentTenant()))).toBe('demo');
  });
});

describe('hideDemoUsers', () => {
  it('hides the demo addresses in the family\'s database only', () => {
    expect(runAsTenant('real', hideDemoUsers)).toEqual({ email: { notIn: ['demo-admin@user.local', 'demo@user.local', 'demo-parent@user.local'] } });
    expect(runAsTenant('demo', hideDemoUsers)).toEqual({});
  });
});
