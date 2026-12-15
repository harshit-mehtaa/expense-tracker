import { describe, it, expect, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createTenantPrisma } from '../config/tenantPrisma';
import { TenantUnsetError, runAsTenant } from '../config/tenant';

/** A stand-in client that says which database answered. */
function fakeClient(name: string) {
  const client = {
    name,
    user: { findMany: vi.fn(async () => [`${name}-user`]) },
    $transaction: vi.fn(async function (this: unknown, arg: unknown) {
      if (typeof arg === 'function') return (arg as (tx: unknown) => unknown)(client);
      return Promise.all(arg as unknown[]);
    }),
    $queryRaw: vi.fn(function (this: { name: string }, strings: TemplateStringsArray, ...values: unknown[]) {
      return Promise.resolve(`${this.name}:${strings.join('?')}:${values.join(',')}`);
    }),
    helper: () => 'not bound',
  };
  return client;
}

function setup() {
  const real = fakeClient('real');
  const demo = fakeClient('demo');
  const makeDemo = vi.fn(() => demo as unknown as PrismaClient);
  const prisma = createTenantPrisma(real as unknown as PrismaClient, makeDemo) as unknown as ReturnType<typeof fakeClient>;
  return { real, demo, makeDemo, prisma };
}

describe('createTenantPrisma', () => {
  it('answers the family\'s work from the family\'s client, never making the demo\'s', async () => {
    const { prisma, makeDemo } = setup();
    await runAsTenant('real', async () => {
      expect(await prisma.user.findMany()).toEqual(['real-user']);
      expect(prisma.name).toBe('real');
      expect('user' in prisma).toBe(true);
      expect('nothing' in prisma).toBe(false);
    });
    expect(makeDemo).not.toHaveBeenCalled();
  });

  it('refuses work that set no tenant instead of serving it the family\'s data', () => {
    const { prisma, real, makeDemo } = setup();
    expect(() => prisma.user).toThrow(TenantUnsetError);
    expect(() => 'user' in prisma).toThrow(TenantUnsetError);
    expect(real.user.findMany).not.toHaveBeenCalled();
    expect(makeDemo).not.toHaveBeenCalled();
  });

  it('answers await and inspection without a tenant, since they are not database work', async () => {
    const { real, prisma } = setup();
    const p = prisma as unknown as Record<string | symbol, unknown>;
    expect(p.then).toBeUndefined();
    expect(p[Symbol.for('nodejs.util.inspect.custom')]).toBeUndefined();
    expect('then' in prisma).toBe(false);
    expect(Symbol.iterator in prisma).toBe(false);
    // Awaiting the client resolves to the client itself rather than throwing.
    await expect(Promise.resolve(prisma)).resolves.toBe(prisma);
    expect(real.user.findMany).not.toHaveBeenCalled();
  });

  it('answers demo work from the demo client, made once on first use', async () => {
    const { prisma, makeDemo, real } = setup();
    await runAsTenant('demo', async () => {
      expect(await prisma.user.findMany()).toEqual(['demo-user']);
      expect(await prisma.user.findMany()).toEqual(['demo-user']);
    });
    expect(makeDemo).toHaveBeenCalledTimes(1);
    expect(real.user.findMany).not.toHaveBeenCalled();
  });

  it('binds the client\'s methods: interactive and batch transactions, raw queries', async () => {
    const { prisma, demo } = setup();
    await runAsTenant('demo', async () => {
      const inside = await prisma.$transaction(async (tx: unknown) => (tx as { name: string }).name);
      expect(inside).toBe('demo');
      expect(await prisma.$transaction([prisma.user.findMany()] as never)).toEqual([['demo-user']]);
      expect(await prisma.$queryRaw`SELECT ${1}`).toBe('demo:SELECT ?:1');
    });
    expect(demo.$transaction).toHaveBeenCalledTimes(2);
  });

  it('leaves other functions unbound and non-functions as they are', () => {
    const { prisma } = setup();
    expect(runAsTenant('real', () => prisma.helper())).toBe('not bound');
  });
});
