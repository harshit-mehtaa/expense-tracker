/**
 * Tags are typed as one comma-separated field. Blank entries ("food,, work") are dropped
 * here as well as on the server, so the form never sends empty tags.
 */
export function parseTagInput(input: string | undefined | null): string[] {
  if (!input) return [];
  return input.split(',').map((t) => t.trim()).filter(Boolean);
}

/** The inverse of parseTagInput, for filling the field from stored tags. */
export function formatTagInput(tags: readonly string[] | undefined | null): string {
  return (tags ?? []).join(', ');
}
