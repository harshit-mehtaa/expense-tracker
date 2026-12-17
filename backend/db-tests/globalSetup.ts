import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { assertSafeTestDatabaseUrl } from './guard';

/**
 * Runs once in the main Vitest process before any DB-test worker starts:
 * validates TEST_DATABASE_URL, then applies every Prisma migration with
 * DATABASE_URL explicitly overridden on the child process.
 */
export function setup(): void {
  const { url } = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: path.resolve(__dirname, '..'),
    timeout: 120_000,
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'inherit',
  });
}
