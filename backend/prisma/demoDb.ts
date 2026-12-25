/**
 * The demo family's database, for the scripts that build it (seed-demo.ts) and keep its
 * schema current (migrate-demo.ts). Its URL comes from DATABASE_URL (src/config/
 * demoDatabase.ts), so there is nothing extra to configure. No side effects on import.
 */
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { databaseNameOf, demoDatabaseUrl } from '../src/config/demoDatabase';

/** The family's DATABASE_URL, or an error saying it is missing. */
export function familyDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  return url;
}

/** A client on the demo family's database. */
export function demoClient(familyUrl: string): PrismaClient {
  return new PrismaClient({ datasources: { db: { url: demoDatabaseUrl(familyUrl) } } });
}

/**
 * Whether the demo database exists, asked of the server's catalogue over the family's
 * connection, so a missing database is a plain "no" rather than a failed connection.
 */
export async function demoDatabaseExists(familyUrl: string): Promise<boolean> {
  const client = new PrismaClient({ datasources: { db: { url: familyUrl } } });
  try {
    const name = databaseNameOf(demoDatabaseUrl(familyUrl));
    const rows = await client.$queryRaw<Array<{ found: number }>>`SELECT 1 AS found FROM pg_database WHERE datname = ${name}`;
    return rows.length > 0;
  } finally {
    await client.$disconnect();
  }
}

/**
 * Applies the app's migrations to the demo database, creating it first when it does not
 * exist (`prisma migrate deploy` does that; the database user needs CREATEDB).
 */
export function migrateDemoDatabase(familyUrl: string): void {
  execFileSync(process.execPath, [require.resolve('prisma'), 'migrate', 'deploy'], {
    // The app waits for this step: a hung migration must not keep the family's app down.
    timeout: 120_000,
    env: { ...process.env, DATABASE_URL: demoDatabaseUrl(familyUrl) },
    stdio: 'inherit',
  });
}
