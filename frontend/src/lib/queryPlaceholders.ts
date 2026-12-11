/**
 * A react-query `placeholderData` that shows the previous financial year's data while
 * the newly selected one loads, but only when the member scope (the query key's last
 * element) is unchanged. Pages that early-return a full-page loader use it so that
 * changing the FY doesn't unmount the FY select under the user's focus, without ever
 * showing one member's figures under another member's name.
 */
export function keepPreviousFYOf(scope: string | undefined) {
  // Typed structurally (only the key is read), so it fits any query's placeholderData.
  return <T>(previousData: T | undefined, previousQuery: { queryKey: readonly unknown[] } | undefined): T | undefined => {
    const key = previousQuery?.queryKey;
    if (!key || key.length === 0) return undefined;
    return key[key.length - 1] === scope ? previousData : undefined;
  };
}
