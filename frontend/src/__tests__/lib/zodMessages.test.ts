/**
 * The global zod error map keeps zod 3's default wording for form messages (setup.ts
 * installs it as main.tsx does). Each case below is a message a form can show when its
 * schema check names no message of its own.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { z } from 'zod';
import '@/lib/zodMessages';

function messageFor(schema: z.ZodType, value: unknown): string {
  const result = schema.safeParse(value);
  if (result.success) throw new Error('expected the parse to fail');
  return result.error.issues[0].message;
}

describe('installation', () => {
  // setup.ts installs the map for every test, so a test can't notice it missing from the
  // app; this checks the app entry itself still loads it.
  it('main.tsx loads the map', () => {
    const entry = readFileSync(join(__dirname, '../../main.tsx'), 'utf8');
    expect(entry).toMatch(/^import '\.\/lib\/zodMessages';$/m);
  });
});

describe('zod 3 wording for default messages', () => {
  it.each([
    ['positive', z.coerce.number().positive(), '0', 'Number must be greater than 0'],
    ['nonnegative', z.number().nonnegative(), -1, 'Number must be greater than or equal to 0'],
    ['max', z.number().max(28), 30, 'Number must be less than or equal to 28'],
    ['lt', z.number().lt(5), 5, 'Number must be less than 5'],
    ['int', z.number().int(), 1.5, 'Expected integer, received float'],
    ['not a number', z.coerce.number(), 'abc', 'Expected number, received nan'],
    ['wrong type', z.string(), 5, 'Expected string, received number'],
    ['null', z.string(), null, 'Expected string, received null'],
    ['array', z.string(), [], 'Expected string, received array'],
    ['date', z.string(), new Date(0), 'Expected string, received date'],
    ['missing', z.object({ a: z.string() }), {}, 'Required'],
    ['string min', z.string().min(2), 'a', 'String must contain at least 2 character(s)'],
    ['string max', z.string().max(2), 'abc', 'String must contain at most 2 character(s)'],
    ['array min', z.array(z.string()).min(1), [], 'Array must contain at least 1 element(s)'],
    ['array max', z.array(z.string()).max(1), ['a', 'b'], 'Array must contain at most 1 element(s)'],
    ['string length, short', z.string().length(3), 'ab', 'String must contain exactly 3 character(s)'],
    ['string length, long', z.string().length(3), 'abcd', 'String must contain exactly 3 character(s)'],
    ['array length, short', z.array(z.string()).length(2), ['a'], 'Array must contain exactly 2 element(s)'],
    ['array length, long', z.array(z.string()).length(2), ['a', 'b', 'c'], 'Array must contain exactly 2 element(s)'],
    ['email', z.string().email(), 'x', 'Invalid email'],
    ['regex', z.string().regex(/^a$/), 'b', 'Invalid'],
    ['enum', z.enum(['A', 'B']), 'x', "Invalid enum value. Expected 'A' | 'B', received 'x'"],
    ['missing enum', z.object({ t: z.enum(['A', 'B']) }), {}, 'Required'],
    ['literal', z.literal('a'), 'b', 'Invalid literal value, expected "a"'],
  ])('%s', (_name, schema, value, message) => {
    expect(messageFor(schema, value)).toBe(message);
  });

  it('words exclusive number bounds as zod 3 did, and leaves other origins to zod 4', () => {
    expect(messageFor(z.number().gt(1), 1)).toBe('Number must be greater than 1');
    expect(messageFor(z.bigint().gt(1n), 1n)).toBe('Too small: expected bigint to be >1');
    expect(messageFor(z.bigint().lt(1n), 1n)).toBe('Too big: expected bigint to be <1');
  });

  it('leaves a message written on the schema alone', () => {
    expect(messageFor(z.number().positive('Enter an amount'), 0)).toBe('Enter an amount');
    expect(messageFor(z.coerce.number({ error: 'Enter an amount' }), 'abc')).toBe('Enter an amount');
  });

  it("falls back to zod 4's message for codes zod 3 had no wording for here", () => {
    expect(messageFor(z.union([z.number(), z.literal('')]), 'x')).toBe('Invalid input');
  });
});
