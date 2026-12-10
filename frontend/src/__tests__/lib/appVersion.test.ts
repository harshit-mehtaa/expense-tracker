import { describe, it, expect } from 'vitest';
import { BUILD_INFO, builtAtLabel, versionLabel } from '@/lib/appVersion';

describe('appVersion', () => {
  it('labels the version with the short commit, or "development" when unknown', () => {
    expect(versionLabel({ version: '1.2.0', commit: '8448e49', builtAt: '' })).toBe('v1.2.0 · 8448e49');
    expect(versionLabel({ version: '1.2.0', commit: '', builtAt: '' })).toBe('v1.2.0 · development');
  });

  it('says when the build was made, or that it is unknown', () => {
    expect(builtAtLabel({ version: '1', commit: '', builtAt: '2026-12-10T08:35:00Z' })).toMatch(/^Built 10 Dec 2026, \d{2}:\d{2}$/);
    expect(builtAtLabel({ version: '1', commit: '', builtAt: 'nonsense' })).toBe('Build time unknown');
  });

  it('is filled in at build time from package.json', async () => {
    const pkg = await import('../../../package.json');
    expect(BUILD_INFO.version).toBe(pkg.version);
    expect(BUILD_INFO.commit).toMatch(/^([0-9a-f]{7})?$/);
    expect(Number.isNaN(new Date(BUILD_INFO.builtAt).getTime())).toBe(false);
  });
});
