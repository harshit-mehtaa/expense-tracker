import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma } from '@prisma/client';
import { DEMO_EMAILS, isDemoEmail } from './demo';

/**
 * Which database a piece of work reads and writes: the family's own, or the demo
 * family's (demoDatabase.ts). Set where a request's email first becomes known (sign-in,
 * refresh, sign-out, requireAuth) and carried in AsyncLocalStorage, so config/prisma.ts
 * can pick the client without any call site passing it.
 *
 * There is no default. Work outside a request (the scheduler, scripts, the health check)
 * says 'real' itself, and any work that set nothing fails instead of being served the
 * family's data: a demo request that lost its async context must never read it.
 */
export type Tenant = 'real' | 'demo';

const store = new AsyncLocalStorage<Tenant>();

/** Thrown when work that set no tenant reaches the database. */
export class TenantUnsetError extends Error {
  constructor() {
    super('No tenant set: wrap this work in runAsTenant() so it reads the right database');
    this.name = 'TenantUnsetError';
  }
}

/** The tenant a signed-in address belongs to. */
export function tenantForEmail(email: string | null | undefined): Tenant {
  return isDemoEmail(email) ? 'demo' : 'real';
}

/** The current work's tenant. Throws TenantUnsetError when nothing set one. */
export function currentTenant(): Tenant {
  const tenant = store.getStore();
  if (!tenant) throw new TenantUnsetError();
  return tenant;
}

/**
 * Run `fn` as `tenant`. Work already running as the demo may never switch to the real
 * database: that would be a demo request reading the family's data.
 */
export function runAsTenant<T>(tenant: Tenant, fn: () => T): T {
  if (store.getStore() === 'demo' && tenant !== 'demo') {
    throw new Error('Work running for the demo cannot switch to the family\'s database');
  }
  return store.run(tenant, fn);
}

/**
 * A filter that hides the demo addresses from the family's member lists. Installs that
 * seeded the old one-member demo into their own database may still hold that row, which
 * can no longer sign in there; inside the demo database the demo family is the family.
 */
export function hideDemoUsers(): Prisma.UserWhereInput {
  return currentTenant() === 'real' ? { email: { notIn: [...DEMO_EMAILS] } } : {};
}
