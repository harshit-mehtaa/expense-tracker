import { describe, it, expect } from 'vitest';
import { databaseNameOf, demoDatabaseUrl, DEMO_DATABASE_SUFFIX } from '../config/demoDatabase';

describe('demoDatabaseUrl', () => {
  it('names the family\'s database with _demo on the same server, with a small pool', () => {
    const url = demoDatabaseUrl('postgresql://familyfinance:s3cr%40t@db:5432/familyfinance');
    expect(url).toBe('postgresql://familyfinance:s3cr%40t@db:5432/familyfinance_demo?connection_limit=5');
    expect(DEMO_DATABASE_SUFFIX).toBe('_demo');
  });

  it('keeps the other settings and replaces a larger connection limit', () => {
    const url = new URL(demoDatabaseUrl('postgresql://u:p@db:5432/ff?schema=public&connection_limit=40'));
    expect(url.pathname).toBe('/ff_demo');
    expect(url.searchParams.get('schema')).toBe('public');
    expect(url.searchParams.get('connection_limit')).toBe('5');
  });

  it('refuses a name Postgres would cut short, which could become the family\'s own', () => {
    const name = 'a'.repeat(59);
    expect(() => demoDatabaseUrl(`postgresql://u:p@db:5432/${name}`)).toThrow(/longer than 63 bytes/);
    expect(demoDatabaseUrl(`postgresql://u:p@db:5432/${'a'.repeat(58)}`)).toContain(`${'a'.repeat(58)}_demo`);
  });

  it('refuses a URL that names no database', () => {
    expect(() => demoDatabaseUrl('postgresql://u:p@db:5432/')).toThrow(/names no database/);
    expect(() => demoDatabaseUrl('postgresql://u:p@db:5432')).toThrow(/names no database/);
  });
});

describe('databaseNameOf', () => {
  it('reads the database name, decoded', () => {
    expect(databaseNameOf('postgresql://u:p@db:5432/family%20finance_demo?x=1')).toBe('family finance_demo');
  });
});
