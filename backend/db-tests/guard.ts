const ALLOWED_PROTOCOLS = new Set(['postgresql:', 'postgres:']);
const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const FORBIDDEN_DB_NAMES = new Set(['familyfinance', 'familyfinance_demo']);
const FORBIDDEN_QUERY_PARAMS = new Set(['host', 'hostaddr', 'dbname', 'service']);
const DBTEST_SUFFIX = '_dbtest';

export interface SafeTestDatabase {
  url: string;
  dbName: string;
}

/**
 * Refuses anything that is not a dedicated local *_dbtest database before
 * `prisma migrate deploy` or `TRUNCATE` can ever touch a Postgres server.
 * Has zero imports from `src/` so it can run before `config/env.ts` loads.
 */
export function assertSafeTestDatabaseUrl(rawUrl: string | undefined): SafeTestDatabase {
  if (!rawUrl || !rawUrl.trim()) {
    throw new Error(
      'TEST_DATABASE_URL is required to run DB tests (expected postgresql://...@127.0.0.1:<port>/<name>_dbtest).',
    );
  }

  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid URL.');
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(`TEST_DATABASE_URL must use postgres:// or postgresql:// (got "${parsed.protocol}").`);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(hostname)) {
    throw new Error(
      `TEST_DATABASE_URL host must be localhost, 127.0.0.1, or ::1 (got "${parsed.hostname}").`,
    );
  }

  for (const key of parsed.searchParams.keys()) {
    if (FORBIDDEN_QUERY_PARAMS.has(key.toLowerCase())) {
      throw new Error(
        `TEST_DATABASE_URL must not override connection target via "${key}" query parameter.`,
      );
    }
  }

  const rawPath = parsed.pathname.replace(/^\//, '');
  if (!rawPath || rawPath.includes('/')) {
    throw new Error(`TEST_DATABASE_URL must specify a single database name (got "${parsed.pathname}").`);
  }

  let dbName: string;
  try {
    dbName = decodeURIComponent(rawPath);
  } catch {
    throw new Error('TEST_DATABASE_URL contains an invalid percent-encoded database name.');
  }

  if (!dbName || dbName.includes('/') || /[\s\x00-\x1f]/.test(dbName)) {
    throw new Error(`TEST_DATABASE_URL database name "${dbName}" contains forbidden characters.`);
  }

  if (FORBIDDEN_DB_NAMES.has(dbName.toLowerCase())) {
    throw new Error(`Refusing to run DB tests against protected database "${dbName}".`);
  }

  if (!dbName.endsWith(DBTEST_SUFFIX) || dbName === DBTEST_SUFFIX) {
    throw new Error(
      `TEST_DATABASE_URL database name must end with "${DBTEST_SUFFIX}" (got "${dbName}").`,
    );
  }

  return { url: trimmed, dbName };
}

/**
 * Verifies the live Postgres connection's `current_database()` matches the guarded
 * `_dbtest` database name before running tests or truncating tables.
 */
export function assertSafeCurrentDatabase(
  actualDbName: string | undefined,
  expectedDbName: string,
): void {
  if (
    !actualDbName ||
    actualDbName !== expectedDbName ||
    !actualDbName.endsWith(DBTEST_SUFFIX) ||
    actualDbName === DBTEST_SUFFIX ||
    FORBIDDEN_DB_NAMES.has(actualDbName.toLowerCase())
  ) {
    throw new Error(
      `Connected to database "${actualDbName ?? '<unknown>'}", expected "${expectedDbName}". Refusing to continue.`,
    );
  }
}
