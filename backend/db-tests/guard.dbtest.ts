import { describe, expect, it } from 'vitest';
import { assertSafeCurrentDatabase, assertSafeTestDatabaseUrl } from './guard';

describe('DB test safety guard', () => {
  describe('assertSafeTestDatabaseUrl', () => {
    it.each([
      ['localhost', 'postgresql://dbtest:dbtest@localhost:5432/familyfinance_dbtest', 'familyfinance_dbtest'],
      ['127.0.0.1', 'postgresql://dbtest:dbtest@127.0.0.1:55432/familyfinance_dbtest', 'familyfinance_dbtest'],
      ['IPv6 loopback', 'postgresql://dbtest:dbtest@[::1]:5432/custom_dbtest', 'custom_dbtest'],
      ['postgres:// scheme', 'postgres://u:p@127.0.0.1:5432/app_dbtest?schema=public', 'app_dbtest'],
      ['uppercase host', 'postgresql://u:p@LOCALHOST:5432/app_dbtest', 'app_dbtest'],
    ])('accepts valid local _dbtest URL (%s)', (_label, url, expectedDb) => {
      expect(assertSafeTestDatabaseUrl(url)).toEqual({ url, dbName: expectedDb });
    });

    it.each([
      ['undefined', undefined],
      ['empty string', ''],
      ['whitespace only', '   '],
    ])('rejects missing TEST_DATABASE_URL (%s)', (_label, rawUrl) => {
      expect(() => assertSafeTestDatabaseUrl(rawUrl)).toThrow(/TEST_DATABASE_URL is required/);
    });

    it('rejects malformed URLs and non-postgres schemes', () => {
      expect(() => assertSafeTestDatabaseUrl('not-a-url')).toThrow(/not a valid URL/);
      expect(() => assertSafeTestDatabaseUrl('mysql://u:p@127.0.0.1:3306/app_dbtest')).toThrow(
        /postgres:\/\/ or postgresql:\/\//,
      );
    });

    it.each([
      ['compose db host', 'postgresql://u:p@db:5432/familyfinance_dbtest'],
      ['remote domain', 'postgresql://u:p@prod.example.com:5432/familyfinance_dbtest'],
      ['LAN IP', 'postgresql://u:p@10.0.0.5:5432/familyfinance_dbtest'],
      ['0.0.0.0', 'postgresql://u:p@0.0.0.0:5432/familyfinance_dbtest'],
    ])('rejects non-loopback host (%s)', (_label, url) => {
      expect(() => assertSafeTestDatabaseUrl(url)).toThrow(/host must be localhost, 127\.0\.0\.1, or ::1/);
    });

    it.each([
      ['?host=', 'postgresql://u:p@127.0.0.1:5432/app_dbtest?host=db'],
      ['?HOST=', 'postgresql://u:p@127.0.0.1:5432/app_dbtest?HOST=/var/run/postgresql'],
      ['?hostaddr=', 'postgresql://u:p@127.0.0.1:5432/app_dbtest?hostaddr=10.0.0.5'],
      ['?dbname=', 'postgresql://u:p@127.0.0.1:5432/app_dbtest?dbname=familyfinance'],
      ['?service=', 'postgresql://u:p@127.0.0.1:5432/app_dbtest?service=prod'],
    ])('rejects libpq connection target override (%s)', (_label, url) => {
      expect(() => assertSafeTestDatabaseUrl(url)).toThrow(/must not override connection target/);
    });

    it.each([
      ['familyfinance', 'postgresql://u:p@127.0.0.1:5432/familyfinance'],
      ['familyfinance_demo', 'postgresql://u:p@127.0.0.1:5432/familyfinance_demo'],
      ['uppercase familyfinance', 'postgresql://u:p@127.0.0.1:5432/FAMILYFINANCE'],
    ])('rejects protected database name (%s)', (_label, url) => {
      expect(() => assertSafeTestDatabaseUrl(url)).toThrow(/protected database/);
    });

    it.each([
      ['missing suffix', 'postgresql://u:p@127.0.0.1:5432/test'],
      ['wrong suffix', 'postgresql://u:p@127.0.0.1:5432/familyfinance_test'],
      ['bare _dbtest', 'postgresql://u:p@127.0.0.1:5432/_dbtest'],
    ])('rejects database name not ending in <prefix>_dbtest (%s)', (_label, url) => {
      expect(() => assertSafeTestDatabaseUrl(url)).toThrow(/must end with "_dbtest"/);
    });

    it.each([
      ['empty path', 'postgresql://u:p@127.0.0.1:5432/'],
      ['multi-segment path', 'postgresql://u:p@127.0.0.1:5432/foo/bar_dbtest'],
      ['percent-encoded slash', 'postgresql://u:p@127.0.0.1:5432/foo%2Fbar_dbtest'],
      ['whitespace in name', 'postgresql://u:p@127.0.0.1:5432/foo%20bar_dbtest'],
      ['bad percent encoding', 'postgresql://u:p@127.0.0.1:5432/%E0%A4%A_dbtest'],
    ])('rejects malformed database path (%s)', (_label, url) => {
      expect(() => assertSafeTestDatabaseUrl(url)).toThrow();
    });
  });

  describe('assertSafeCurrentDatabase', () => {
    it('accepts matching _dbtest database', () => {
      expect(() => assertSafeCurrentDatabase('familyfinance_dbtest', 'familyfinance_dbtest')).not.toThrow();
    });

    it.each([
      ['undefined', undefined, 'familyfinance_dbtest'],
      ['mismatch', 'other_dbtest', 'familyfinance_dbtest'],
      ['familyfinance', 'familyfinance', 'familyfinance'],
      ['familyfinance_demo', 'familyfinance_demo', 'familyfinance_demo'],
      ['bare _dbtest', '_dbtest', '_dbtest'],
    ])('rejects unsafe live database (%s)', (_label, actual, expected) => {
      expect(() => assertSafeCurrentDatabase(actual, expected)).toThrow(/Refusing to continue/);
    });
  });
});
