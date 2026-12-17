import type { QueryClient } from '@tanstack/react-query';
import { invalidateTransactionMutationCaches } from './queryInvalidation';

/**
 * A loan or property save that changed its co-owners unlinks the payments (and, for a
 * property, recurring rules) of anyone it removed. Returns the line to show for that, or
 * null when nothing was unlinked, and refreshes what those items appear in.
 */
export function noteUnlinkedPayments(
  qc: QueryClient,
  count: number | undefined,
  recurringRuleCount?: number,
): string | null {
  const txCount = count ?? 0;
  const ruleCount = recurringRuleCount ?? 0;
  if (txCount === 0 && ruleCount === 0) return null;

  if (txCount > 0) invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
  if (ruleCount > 0) {
    qc.invalidateQueries({ queryKey: ['recurring-rules'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  }

  const parts: string[] = [];
  if (txCount > 0) {
    parts.push(
      txCount === 1
        ? '1 payment by a removed co-owner was unlinked and counts as spending again.'
        : `${txCount} payments by removed co-owners were unlinked and count as spending again.`,
    );
  }
  if (ruleCount > 0) {
    parts.push(
      ruleCount === 1
        ? '1 recurring rule by a removed co-owner was unlinked.'
        : `${ruleCount} recurring rules by removed co-owners were unlinked.`,
    );
  }
  return parts.join(' ');
}
