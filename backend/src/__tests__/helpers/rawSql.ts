import { Prisma } from '@prisma/client';

/**
 * Renders one recorded `$queryRaw` tagged-template call (the mock's `calls[i]`) the way
 * Prisma sends it: nested `Prisma.raw` fragments inlined, values as $1, $2… placeholders.
 */
export function renderRawSql(call: unknown[]): { sql: string; values: unknown[] } {
  const [strings, ...values] = call as [TemplateStringsArray, ...unknown[]];
  const composed = Prisma.sql(strings, ...values);
  return { sql: composed.text.replace(/\s+/g, ' ').trim(), values: composed.values };
}
