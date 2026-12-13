import { z } from 'zod';

/**
 * Form validation messages, worded as zod 3 worded them.
 *
 * zod 4 rewrote every default message ("Number must be greater than 0" became
 * "Too small: expected number to be >0"). The forms show these messages for any check
 * that doesn't name its own, and the decision on the zod 4 upgrade was to keep the
 * wording users already see. A message written on the schema (`.positive('...')`,
 * `{ error: '...' }`) still wins: zod only asks this map when none was given.
 *
 * Returning undefined falls through to zod 4's own message.
 */

/** zod 3's name for the type of a value, as its "received ..." messages used it. */
function receivedType(input: unknown): string {
  if (input === null) return 'null';
  if (Array.isArray(input)) return 'array';
  if (input instanceof Date) return 'date';
  if (typeof input === 'number' && Number.isNaN(input)) return 'nan';
  return typeof input;
}

type Bound = { origin?: string; inclusive?: boolean; exact?: boolean };

function tooSmall(iss: Bound, minimum: unknown): string | undefined {
  if (iss.origin === 'number') {
    return `Number must be greater than ${iss.inclusive ? 'or equal to ' : ''}${minimum}`;
  }
  // Length bounds are always inclusive in zod 4 (.min/.max/.length), so no "over"/"under";
  // `.length(n)` reports both bounds with `exact`.
  if (iss.origin === 'string') return `String must contain ${iss.exact ? 'exactly' : 'at least'} ${minimum} character(s)`;
  if (iss.origin === 'array') return `Array must contain ${iss.exact ? 'exactly' : 'at least'} ${minimum} element(s)`;
  return undefined;
}

function tooBig(iss: Bound, maximum: unknown): string | undefined {
  if (iss.origin === 'number') {
    return `Number must be less than ${iss.inclusive ? 'or equal to ' : ''}${maximum}`;
  }
  if (iss.origin === 'string') return `String must contain ${iss.exact ? 'exactly' : 'at most'} ${maximum} character(s)`;
  if (iss.origin === 'array') return `Array must contain ${iss.exact ? 'exactly' : 'at most'} ${maximum} element(s)`;
  return undefined;
}

export const zod3Messages: z.core.$ZodErrorMap = (iss) => {
  switch (iss.code) {
    case 'invalid_type':
      if (iss.input === undefined) return 'Required';
      // `.int()` reports a float as the wrong type, which zod 3 called exactly that.
      if (iss.expected === 'int') return 'Expected integer, received float';
      return `Expected ${iss.expected}, received ${receivedType(iss.input)}`;
    case 'too_small':
      return tooSmall(iss, iss.minimum);
    case 'too_big':
      return tooBig(iss, iss.maximum);
    case 'invalid_format':
      return iss.format === 'regex' ? 'Invalid' : `Invalid ${iss.format}`;
    case 'invalid_value':
      if (iss.input === undefined) return 'Required';
      if (iss.values.length === 1) return `Invalid literal value, expected ${JSON.stringify(iss.values[0])}`;
      return `Invalid enum value. Expected ${iss.values.map((v) => `'${String(v)}'`).join(' | ')}, received '${String(iss.input)}'`;
    default:
      return undefined;
  }
};

z.config({ customError: zod3Messages });
