import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';

vi.mock('child_process', () => ({ spawn: vi.fn() }));

import { spawn } from 'child_process';
import {
  pgEnvFromUrl, backupFilename, createDatabaseBackup, MAX_BACKUP_BYTES,
} from '../services/backupService';

const spawnMock = spawn as unknown as ReturnType<typeof vi.fn>;
const URL_OK = 'postgresql://family%40user:p%40ss@db:5433/familyfinance?schema=public';

function fakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter; stderr: EventEmitter; kill: ReturnType<typeof vi.fn>;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  spawnMock.mockReturnValue(child);
  return child;
}

beforeEach(() => vi.clearAllMocks());

describe('pgEnvFromUrl', () => {
  it('decodes credentials and drops Prisma query params', () => {
    expect(pgEnvFromUrl(URL_OK)).toEqual({
      PGHOST: 'db', PGPORT: '5433', PGUSER: 'family@user', PGPASSWORD: 'p@ss', PGDATABASE: 'familyfinance',
    });
  });
  it('defaults the port and accepts postgres://', () => {
    expect(pgEnvFromUrl('postgres://u:p@h/d').PGPORT).toBe('5432');
  });
  it('rejects a non-URL', () => {
    expect(() => pgEnvFromUrl('not a url')).toThrow(/not a URL/);
  });
  it('rejects a non-PostgreSQL URL', () => {
    expect(() => pgEnvFromUrl('mysql://u:p@h/d')).toThrow(/not PostgreSQL/);
  });
});

describe('backupFilename', () => {
  it('stamps the IST date and time', () => {
    // 2026-12-09T20:05Z is 2026-12-10 01:35 IST — the IST day, not the UTC one.
    expect(backupFilename(new Date('2026-12-09T20:05:00Z'))).toBe('familyfinance-backup-20261210-0135.sql');
  });
  it('defaults to now', () => {
    expect(backupFilename()).toMatch(/^familyfinance-backup-\d{8}-\d{4}\.sql$/);
  });
});

describe('createDatabaseBackup', () => {
  it('runs pg_dump with credentials in the env, not argv, and only PATH inherited', async () => {
    const child = fakeChild();
    const p = createDatabaseBackup(URL_OK);
    child.stdout.emit('data', Buffer.from('-- dump '));
    child.stdout.emit('data', Buffer.from('end'));
    child.stderr.emit('data', Buffer.from('noise'));
    child.emit('close', 0);
    await expect(p).resolves.toEqual(Buffer.from('-- dump end'));

    const [cmd, args, opts] = spawnMock.mock.calls[0];
    expect(cmd).toBe('pg_dump');
    expect(args).toEqual(['--clean', '--if-exists', '--no-owner', '--no-privileges']);
    expect(args.join(' ')).not.toContain('p@ss');
    expect(opts.env.PGPASSWORD).toBe('p@ss');
    expect(Object.keys(opts.env).sort()).toEqual(['PATH', 'PGDATABASE', 'PGHOST', 'PGPASSWORD', 'PGPORT', 'PGUSER']);
  });

  it('falls back to an empty PATH when the server has none', async () => {
    const saved = process.env.PATH;
    delete process.env.PATH;
    try {
      const child = fakeChild();
      const p = createDatabaseBackup(URL_OK);
      child.emit('close', 0);
      await p;
      expect(spawnMock.mock.calls[0][2].env.PATH).toBe('');
    } finally {
      process.env.PATH = saved;
    }
  });

  it('uses DATABASE_URL by default', async () => {
    const child = fakeChild();
    const p = createDatabaseBackup();
    child.emit('close', 0);
    await p;
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it('fails with a generic message on a non-zero exit, logging stderr server-side', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const child = fakeChild();
    const p = createDatabaseBackup(URL_OK);
    child.stderr.emit('data', Buffer.from('FATAL: role "x" does not exist'));
    child.emit('close', 1);
    await expect(p).rejects.toMatchObject({ statusCode: 500, code: 'BACKUP_FAILED', isOperational: true });
    await expect(p).rejects.not.toThrow(/role/);
    expect(err).toHaveBeenCalledWith(expect.stringContaining('role "x"'));
    err.mockRestore();
  });

  it('maps a missing pg_dump to 503', async () => {
    const child = fakeChild();
    const p = createDatabaseBackup(URL_OK);
    child.emit('error', Object.assign(new Error('spawn pg_dump ENOENT'), { code: 'ENOENT' }));
    child.emit('close', -2);
    await expect(p).rejects.toMatchObject({ statusCode: 503, code: 'BACKUP_UNAVAILABLE' });
  });

  it('maps any other spawn error to a 500', async () => {
    const child = fakeChild();
    const p = createDatabaseBackup(URL_OK);
    child.emit('error', Object.assign(new Error('EACCES'), { code: 'EACCES' }));
    await expect(p).rejects.toMatchObject({ statusCode: 500, isOperational: false });
  });

  it('kills pg_dump and rejects once the dump passes the size cap', async () => {
    const child = fakeChild();
    const p = createDatabaseBackup(URL_OK);
    child.stdout.emit('data', Buffer.alloc(MAX_BACKUP_BYTES));
    child.stdout.emit('data', Buffer.alloc(1));
    child.stdout.emit('data', Buffer.alloc(1)); // further output after the kill is ignored
    child.emit('close', null);
    await expect(p).rejects.toMatchObject({ code: 'BACKUP_TOO_LARGE' });
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
  });
});
