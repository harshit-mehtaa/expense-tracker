import { z } from 'zod';

type WithoutDefault<T> = T extends z.ZodDefault<infer Inner> ? Inner : T;

export type PatchShape<S extends z.ZodRawShape> = {
  [K in keyof S]: z.ZodOptional<WithoutDefault<S[K]>>;
};

/**
 * The schema for a partial update (PUT/PATCH) built from a create schema: every field
 * optional, and every `.default()` removed.
 *
 * Use this instead of `.partial()`. In zod 4, `.partial()` over a field with a default
 * FILLS the default in when the key is missing — so an account update that doesn't
 * mention the balance would parse to `currentBalance: 0` and overwrite the stored
 * figure. (zod 3 left the key out.) A default belongs to creating a record; an update
 * changes only what it was sent. A guard test fails on any `.partial()` in src/.
 *
 * Call it once at module scope (`const xUpdateSchema = patchOf(xSchema)`), not inside a
 * handler: the checks below then fail the server at startup, not one request later.
 */
export function patchOf<S extends z.ZodRawShape>(schema: z.ZodObject<S>): z.ZodObject<PatchShape<S>> {
  // The patch is rebuilt from `.shape`, so object-level refinements would be dropped
  // without a word. Refine the create schema separately and re-check the merged row in
  // the service instead (see loanCreateSchema in routes/loans.ts).
  if (schema._zod.def.checks?.length) {
    throw new Error('patchOf: the schema has refinements, which a patch schema would silently drop');
  }
  // Likewise .strict()/.passthrough()/.catchall(): the rebuilt object strips unknown keys.
  if (schema._zod.def.catchall) {
    throw new Error('patchOf: the schema sets an unknown-key mode, which a patch schema would silently drop');
  }
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    const inner = field instanceof z.ZodDefault ? (field.unwrap() as z.ZodType) : (field as z.ZodType);
    shape[key] = inner.optional();
  }
  const patch = z.object(shape);
  // Only a top-level `.default()` is unwrapped above. One nested under another wrapper
  // (`.default(x).nullable()`, `.prefault()`) would still fill in a value for a key the
  // body never sent, so fail at module load rather than reset stored data at runtime.
  if (Object.keys(patch.parse({})).length > 0) {
    throw new Error('patchOf: an empty body must parse to {}; a nested default would fill in values');
  }
  return patch as unknown as z.ZodObject<PatchShape<S>>;
}
