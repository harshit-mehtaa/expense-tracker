import { PrismaClient, type Prisma } from '@prisma/client';
import { env, isDev } from './env';
import { demoDatabaseUrl } from './demoDatabase';
import { createTenantPrisma } from './tenantPrisma';

const log: Prisma.LogLevel[] = isDev ? ['query', 'error', 'warn'] : ['error'];

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

/** The family's database, or the demo family's for demo requests (see tenantPrisma.ts). */
export const prisma =
  globalForPrisma.prisma ||
  createTenantPrisma(
    new PrismaClient({ log }),
    () => new PrismaClient({ log, datasources: { db: { url: demoDatabaseUrl(env.DATABASE_URL) } } }),
  );

if (isDev) globalForPrisma.prisma = prisma;

export default prisma;
