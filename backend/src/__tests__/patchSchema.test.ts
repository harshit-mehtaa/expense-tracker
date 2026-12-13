/**
 * patchOf() builds the update schema for every PUT route. zod 4's `.partial()` fills in
 * `.default()` values for keys a body never sent, which would reset stored data on every
 * partial update — these tests pin the behaviour patchOf exists to guarantee, and the
 * guard below keeps `.partial()` from creeping back into src/.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';
import { z } from 'zod';
import { patchOf } from '../utils/patchSchema';

const base = z.object({
  name: z.string().min(1),
  balance: z.number().default(0),
  currency: z.string().default('INR'),
  note: z.string().optional(),
  startDate: z.string().transform((s) => new Date(s)),
});

describe('patchOf', () => {
  it('parses an empty body to an empty object — no defaults filled in', () => {
    expect(patchOf(base).parse({})).toEqual({});
  });

  it('keeps only the keys that were sent', () => {
    expect(patchOf(base).parse({ name: 'Savings' })).toEqual({ name: 'Savings' });
  });

  it('still validates and transforms the keys that were sent', () => {
    const patch = patchOf(base);
    expect(patch.safeParse({ name: '' }).success).toBe(false);
    expect(patch.safeParse({ balance: 'lots' }).success).toBe(false);
    expect(patch.parse({ balance: 12.5, startDate: '2026-04-01' })).toEqual({
      balance: 12.5,
      startDate: new Date('2026-04-01'),
    });
  });

  it('keeps an explicit value for a defaulted field', () => {
    expect(patchOf(base).parse({ currency: 'USD' })).toEqual({ currency: 'USD' });
  });

  it('returns an object schema that can be extended and omitted from', () => {
    const patch = patchOf(base.omit({ note: true })).extend({ isActive: z.boolean().optional() });
    expect(patch.parse({ isActive: false })).toEqual({ isActive: false });
    expect(patch.parse({ note: 'dropped' })).toEqual({});
  });

  it('refuses a refined schema, whose refinement it would silently drop', () => {
    const refined = base.superRefine(() => {});
    expect(() => patchOf(refined)).toThrow(/refinements/);
  });

  it.each([
    ['strict', base.strict()],
    ['passthrough', base.passthrough()],
    ['catchall', base.catchall(z.string())],
  ])('refuses a %s schema, whose unknown-key mode it would silently drop', (_mode, schema) => {
    expect(() => patchOf(schema)).toThrow(/unknown-key mode/);
  });

  it('refuses a default nested under another wrapper, which would still fill in a value', () => {
    const nested = z.object({ rate: z.number().default(7).nullable() });
    expect(() => patchOf(nested)).toThrow(/nested default/);
  });
});

/** Every non-test .ts file under src/. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === '__tests__' ? [] : sourceFiles(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

describe('.partial() guard', () => {
  it('no source file calls .partial() — use patchOf() instead', () => {
    const srcDir = join(__dirname, '..');
    const offenders = sourceFiles(srcDir).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${relative(srcDir, file)}:${i + 1}` }))
        // Comments may talk about `.partial()`; only code may not call it.
        .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line) && /\.partial\s*\(/.test(line))
        .map(({ at }) => at),
    );
    expect(offenders).toEqual([]);
  });

  it('every patch schema is built at module scope, so its checks run at startup', () => {
    const srcDir = join(__dirname, '..');
    const offenders = sourceFiles(srcDir).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${relative(srcDir, file)}:${i + 1}` }))
        // An indented patchOf( is inside a function body (a handler), not at module scope.
        .filter(({ line }) => /^\s+.*\bpatchOf\(/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line))
        .map(({ at }) => at),
    );
    expect(offenders).toEqual([]);
  });
});
