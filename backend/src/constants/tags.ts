import { z } from 'zod';

/** A tag's longest spelling and how many one row may carry. Learned tags obey the same limits. */
export const MAX_TAG_LENGTH = 50;
export const MAX_TAGS = 20;

/** Tags as written by a client: trimmed, blanks dropped, each and the list bounded. */
export const TAGS = z
  .array(z.string().trim().max(MAX_TAG_LENGTH, `A tag can be at most ${MAX_TAG_LENGTH} characters`))
  .max(MAX_TAGS, `At most ${MAX_TAGS} tags`)
  .transform((tags) => tags.filter(Boolean));
