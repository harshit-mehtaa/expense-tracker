import { describe, it, expect, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { IMPORT_HISTORY_KEY } from '@/api/imports';

function keysInvalidated(opts?: { includeAccountsAndLoans?: boolean }) {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, 'invalidateQueries');
  invalidateTransactionMutationCaches(qc, opts);
  return spy.mock.calls.map(([f]) => (f as { queryKey: readonly unknown[] }).queryKey);
}

describe('invalidateTransactionMutationCaches', () => {
  it('refreshes everything a transaction write can change, learned categories and import history included', () => {
    expect(keysInvalidated()).toEqual(expect.arrayContaining([
      ['transactions'], ['budgets'], ['budgets-actuals'], ['dashboard'], ['tax-summary'],
      ['learned-categories'], ['transaction-suggest'], ['transaction-link-suggestion'], IMPORT_HISTORY_KEY,
      ['profit-and-loss'], ['report-spending'], ['trial-balance'], ['accounts'], ['loans'], ['report-networth'],
    ]));
  });

  it('leaves accounts and loans alone when told the write cannot move money', () => {
    const keys = keysInvalidated({ includeAccountsAndLoans: false });
    expect(keys).not.toContainEqual(['accounts']);
    expect(keys).not.toContainEqual(['loans']);
    expect(keys).not.toContainEqual(['report-networth']);
    expect(keys).toContainEqual(['learned-categories']);
  });
});
