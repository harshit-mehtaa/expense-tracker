import { spawn } from 'child_process';
import { env } from '../config/env';
import { currentTenant } from '../config/tenant';
import { AppError } from '../utils/AppError';

/**
 * Whole-database backup as a plain-SQL pg_dump, produced on demand for an admin download.
 *
 * Plain SQL with --clean --if-exists so the file is restorable by the existing
 * `make restore-db FILE=...` (psql) over a live database: every object is dropped before
 * it is recreated, instead of colliding with what is already there. --no-owner keeps it
 * restorable under a different POSTGRES_USER.
 *
 * Restore is deliberately NOT exposed over HTTP: one stolen admin session would be enough
 * to replace every family member's data. It stays a shell-access operation.
 *
 * The output is buffered, not streamed: once a 200 and the attachment headers have gone
 * out, a pg_dump failure halfway through can only truncate the file, and a truncated SQL
 * dump looks like a valid one until the day it is restored. Buffering lets a failure
 * still become an error response. A family database is a few MB; the cap turns an
 * unexpectedly huge one into a clear error rather than an OOM.
 */
export const MAX_BACKUP_BYTES = 128 * 1024 * 1024;

/**
 * libpq environment for the dump, taken from DATABASE_URL.
 *
 * Not `pg_dump --dbname=<url>`: that puts the password on the command line, readable by
 * anything that can list processes; PGPASSWORD in the child's environment is not. It also
 * sidesteps Prisma-only query parameters (`?schema=public`) that libpq rejects.
 */
export function pgEnvFromUrl(databaseUrl: string): Record<string, string> {
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new AppError('Backup is not available: the database address is not a URL', 500);
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new AppError('Backup is not available: the database is not PostgreSQL', 500);
  }
  return {
    // URL keeps an IPv6 host bracketed ([::1]); libpq wants it bare.
    PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.replace(/^\//, '')),
  };
}

/** `familyfinance-backup-20261210-0930.sql`, in IST: the user's clock, not the server's. */
export function backupFilename(now: Date = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${ist.getUTCFullYear()}${pad(ist.getUTCMonth() + 1)}${pad(ist.getUTCDate())}`;
  const time = `${pad(ist.getUTCHours())}${pad(ist.getUTCMinutes())}`;
  return `familyfinance-backup-${date}-${time}.sql`;
}

/** Under nginx's proxy_read_timeout (300s), so the server gives up first and says why. */
export const BACKUP_TIMEOUT_MS = 240_000;

// One dump at a time per server: each holds up to MAX_BACKUP_BYTES in memory, and a
// second click in another tab or by another admin would double that for the same file.
let inFlight = false;

export interface BackupOptions {
  /** Aborted when the client goes away: the dump is killed instead of finishing for no one. */
  signal?: AbortSignal;
  timeoutMs?: number;
}

export function createDatabaseBackup(
  databaseUrl: string = env.DATABASE_URL,
  { signal, timeoutMs = BACKUP_TIMEOUT_MS }: BackupOptions = {},
): Promise<Buffer> {
  // The dump is of the family's database, taken outside Prisma, so the demo database
  // routing cannot redirect it: the demo (whose admin is an admin) must never get it.
  if (currentTenant() !== 'real') {
    return Promise.reject(AppError.forbidden('The demo cannot download a backup'));
  }
  const pgEnv = pgEnvFromUrl(databaseUrl);
  if (inFlight) {
    return Promise.reject(new AppError('A backup is already being prepared. Try again in a minute.', 409, 'BACKUP_IN_PROGRESS'));
  }
  inFlight = true;
  return new Promise<Buffer>((resolve, reject) => {
    // Only PATH is inherited: the dump needs nothing else from the server's environment
    // (JWT secrets included), so it gets nothing else. --lock-wait-timeout: a migration
    // holding an exclusive lock fails the dump quickly instead of hanging it.
    const child = spawn('pg_dump', ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--lock-wait-timeout=30s'], {
      env: { PATH: process.env.PATH ?? '', ...pgEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';
    let settled = false;
    const fail = (err: AppError) => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(err);
    };
    const timer = setTimeout(() => {
      fail(new AppError('The backup took too long and was stopped. Run `make backup-db` on the server instead.', 504, 'BACKUP_TIMEOUT', true));
    }, timeoutMs);
    const onAbort = () => fail(new AppError('The backup was cancelled', 499, 'BACKUP_CANCELLED'));
    if (signal?.aborted) onAbort();
    signal?.addEventListener('abort', onAbort);
    // Released once the child has exited (or never started), so a killed dump still
    // counts until it is gone. Node does not promise a 'close' after a spawn 'error'.
    const release = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      inFlight = false;
    };
    child.on('close', release);

    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BACKUP_BYTES) {
        fail(new AppError(
          'The database is too large to download from the app. Run `make backup-db` on the server instead.',
          500, 'BACKUP_TOO_LARGE', true,
        ));
        return;
      }
      chunks.push(chunk);
    });
    // Kept for the server log only; it can name hosts and roles, so it never reaches the client.
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });

    child.on('error', (err: NodeJS.ErrnoException) => {
      release();
      fail(err.code === 'ENOENT'
        ? new AppError('Backup is not available: pg_dump is not installed on the server', 503, 'BACKUP_UNAVAILABLE', true)
        : new AppError(`pg_dump could not start: ${err.message}`, 500));
    });

    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        console.error(`pg_dump exited with ${code}: ${stderr.trim()}`);
        fail(new AppError('The backup failed and no file was produced', 500, 'BACKUP_FAILED', true));
        return;
      }
      settled = true;
      resolve(Buffer.concat(chunks, size));
    });
  });
}
