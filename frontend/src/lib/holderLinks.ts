import type { QueryClient } from '@tanstack/react-query';
import { invalidateTransactionMutationCaches } from './queryInvalidation';

/**
 * A loan or property save that changed its co-owners unlinks the payments of anyone it
 * removed (they count as spending again). Returns the line to show for that, or null
 * when nothing was unlinked, and refreshes what those payments appear in.
 */
export function noteUnlinkedPayments(qc: QueryClient, count: number | undefined): string | null {
  if (!count) return null;
  invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
  return count === 1
    ? '1 payment by a removed co-owner was unlinked and counts as spending again.'
    : `${count} payments by removed co-owners were unlinked and count as spending again.`;
}
