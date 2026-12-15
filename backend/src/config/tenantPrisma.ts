import type { PrismaClient } from '@prisma/client';
import { currentTenant } from './tenant';

/**
 * One `prisma` for the whole app that is really two clients: every property read picks
 * the family's client, or the demo family's when the current work runs as the demo
 * (tenant.ts). The demo client is made on first use, so a server that never serves the
 * demo never connects to its database.
 *
 * The target is a plain object, not a client: Prisma's client is itself a Proxy, and a
 * Proxy over it would have to honour its invariants. Client methods ($transaction,
 * $queryRaw...) are bound to the client they came from; model delegates (prisma.user)
 * are returned as they are.
 *
 * `then` and symbol keys are never database work: they are what `await`, `util.inspect`
 * and the like ask of any object. They answer undefined, as Prisma's client does, so that
 * logging or awaiting the client outside a tenant does not throw from an unexpected place.
 */
export function createTenantPrisma(real: PrismaClient, makeDemo: () => PrismaClient): PrismaClient {
  let demo: PrismaClient | undefined;
  const pick = (): PrismaClient => (currentTenant() === 'demo' ? (demo ??= makeDemo()) : real);

  return new Proxy({} as PrismaClient, {
    get(_target, prop) {
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      const client = pick();
      const value: unknown = Reflect.get(client, prop, client);
      if (typeof value === 'function' && typeof prop === 'string' && prop.startsWith('$')) {
        return (value as (...args: unknown[]) => unknown).bind(client);
      }
      return value;
    },
    has(_target, prop) {
      if (typeof prop === 'symbol' || prop === 'then') return false;
      return prop in pick();
    },
  });
}
