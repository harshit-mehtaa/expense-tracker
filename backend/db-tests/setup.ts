import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll } from 'vitest';
import { assertSafeCurrentDatabase, assertSafeTestDatabaseUrl } from './guard';

// Zero static imports from ../src/** here: ESM hoists static imports above top-level
// assignments, which would trigger src/config/env.ts:parseEnv() before DATABASE_URL
// and secrets are populated.
const { url, dbName } = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = url;
process.env.JWT_SECRET = 'dbtest-jwt-secret-at-least-32-characters-long';
process.env.JWT_REFRESH_SECRET = 'dbtest-refresh-secret-at-least-32-characters';
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.COOKIE_DOMAIN = 'localhost';
process.env.UPLOADS_DIR = path.join(os.tmpdir(), 'expense-tracker-dbtest-uploads');

beforeAll(async () => {
  const [{ default: prisma }, { runAsTenant }] = await Promise.all([
    import('../src/config/prisma'),
    import('../src/config/tenant'),
  ]);
  const rows = await runAsTenant('real', () =>
    prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`,
  );
  assertSafeCurrentDatabase(rows[0]?.db, dbName);
});

afterAll(async () => {
  const [{ default: prisma }, { runAsTenant }] = await Promise.all([
    import('../src/config/prisma'),
    import('../src/config/tenant'),
  ]);
  await runAsTenant('real', () => prisma.$disconnect());
});
