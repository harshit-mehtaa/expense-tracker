import { PrismaClient, type Prisma } from '@prisma/client';
import { env, isDev } from './env';
import { demoDatabaseUrl } from './demoDatabase';
import { createTenantPrisma } from './tenantPrisma';
import { databaseExistsOn } from './catalog';

const log: Prisma.LogLevel[] = isDev ? ['query', 'error', 'warn'] : ['error'];

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient; family: PrismaClient };

const family = globalForPrisma.family || new PrismaClient({ log });

/** The family's database, or the demo family's for demo requests (see tenantPrisma.ts). */
export const prisma =
  globalForPrisma.prisma ||
  createTenantPrisma(
    family,
    () => new PrismaClient({ log, datasources: { db: { url: demoDatabaseUrl(env.DATABASE_URL) } } }),
  );

/**
 * Whether a database of this name exists on the server. Asked of the server's catalogue
 * (pg_database), which every database on it answers alike, so it works from any tenant or
 * none: sign-in asks it before picking a database. It runs on the family's connection with
 * no tenant check, which is why that connection never leaves this file: everyone's data
 * goes through `prisma`.
 */
export function databaseExists(name: string): Promise<boolean> {
  return databaseExistsOn(family, name);
}

if (isDev) {
  globalForPrisma.prisma = prisma;
  globalForPrisma.family = family;
}

export default prisma;
