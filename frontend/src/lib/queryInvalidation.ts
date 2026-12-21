import type { QueryClient } from '@tanstack/react-query';
import { IMPORT_HISTORY_KEY } from '@/api/imports';

/**
 * Call this from every mutation that changes a transaction's amount, category, or
 * FY-relevance, so all financial-report widgets invalidate together — P&L, spending
 * breakdowns, and the Trial Balance panel (`['profit-and-loss']`, `['report-spending']`,
 * `['trial-balance']`) stay in sync instead of leaving one silently stale.
 */
export function invalidateFinancialReports(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ['profit-and-loss'] });
  qc.invalidateQueries({ queryKey: ['report-spending'] });
  qc.invalidateQueries({ queryKey: ['trial-balance'] });
}

/**
 * Call this from every mutation that creates, edits, or deletes a transaction (directly
 * or via import/bulk/recurring-generate), so Dashboard, Reports, and — when the
 * mutation can move money or touch a loan — Accounts/Loans all invalidate together.
 *
 * `['budgets']` and `['budgets-actuals']` are TWO DIFFERENT top-level query keys, not
 * one prefix-matched family: `useBudgetsVsActuals.ts` reads `['budgets', 'vs-actuals',
 * ...]` (Dashboard's widget), but `Budgets.tsx`'s own page reads `['budgets-actuals',
 * ...]` — invalidating only `['budgets']` leaves the standalone Budgets page silently
 * stale. This was caught by review after 8 call sites had already copy-pasted a
 * `['budgets']`-only block, one of the exact "duplication causes drift" bugs a shared
 * helper exists to prevent — hence this helper, not another inline copy.
 *
 * `['learned-categories']` and the import history follow every transaction write too:
 * what merchant memory has learned is computed from categorized history, and each
 * recent import shows how many of its rows are still there.
 *
 * `includeAccountsAndLoans` defaults to true. Pass `false` only when the mutation
 * structurally cannot move money or touch a loan (e.g. a categoryId-only PUT) — verify
 * against the backend service's actual gating logic before doing so, don't assume.
 */
export function invalidateTransactionMutationCaches(
  qc: QueryClient,
  { includeAccountsAndLoans = true }: { includeAccountsAndLoans?: boolean } = {},
) {
  qc.invalidateQueries({ queryKey: ['transactions'] });
  qc.invalidateQueries({ queryKey: ['budgets'] });
  qc.invalidateQueries({ queryKey: ['budgets-actuals'] });
  qc.invalidateQueries({ queryKey: ['dashboard'] });
  qc.invalidateQueries({ queryKey: ['tax-summary'] });
  qc.invalidateQueries({ queryKey: ['learned-categories'] });
  // What the app suggests is learned from these rows.
  qc.invalidateQueries({ queryKey: ['transaction-suggest'] });
  qc.invalidateQueries({ queryKey: ['transaction-link-suggestion'] });
  qc.invalidateQueries({ queryKey: IMPORT_HISTORY_KEY });
  invalidateFinancialReports(qc);
  if (includeAccountsAndLoans) {
    qc.invalidateQueries({ queryKey: ['accounts'] });
    qc.invalidateQueries({ queryKey: ['loans'] });
    // Balances and loans are what the net-worth statement (Home's bar, Reports) is made of.
    qc.invalidateQueries({ queryKey: ['report-networth'] });
  }
}

/**
 * Everything that counts toward net worth (accounts, deposits, gold…) shows up on Home,
 * Reports › Net worth and the net-worth history. Call this from any mutation that changes
 * one of those values, so the three refresh together instead of waiting out staleTime.
 */
export function invalidateNetWorth(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: ['dashboard'] });
  qc.invalidateQueries({ queryKey: ['report-networth'] });
  qc.invalidateQueries({ queryKey: ['net-worth-history'] });
}
