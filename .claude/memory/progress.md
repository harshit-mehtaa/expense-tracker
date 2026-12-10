# Progress

## Task: Follow-ups — (1) category filter vs uncategorized toggle, (2) undo a statement import, (3) merchant-memory screen
## Phase: COMMIT (approved 2026-12-10: one feat commit + separate chore commit for memory)

## Findings
- No batch link on rows: Transaction has only importHash; BankStatementImport row exists per import (statementImportService.ts:470), created AFTER the $transaction. Undo needs migration: Transaction.importId (FK SetNull) + BankStatementImport.undoneAt.
- softDeleteTransaction (transactionService.ts:1340) = the reversal semantics to mirror: refund-link block, pair cascade, lock accounts, contributesToBalance/balanceDelta, null importHash, delete SIPTransaction.
- Uncategorized filter: backend ignores categoryIds when uncategorized; UI (Transactions.tsx ~2500) still shows/counts category picks.
- Merchant memory: merchantMemoryService votes; no read endpoint. Rules via POST /category-rules (KEYWORD substring, lowercase).

## Steps
- [x] APPROVE (as planned)  [x] IMPLEMENT (BE 2859 @100%, FE 1381, live undo round-trip ok; 1 unidentified flaky FE failure in 1 of 4 runs)
- [~] REVIEW: 3 reviewers done; accepted fixes applied (claim-first, lock-then-reread, importId filter, IMPORT_PAIRED_WITH_STATEMENT, longest-word keyword, category select, undo hidden after balance save, linkedCount, cache invalidation). Gates: BE 2868 @100%, FE 1387 + lint + coverage ok. Scratch-DB check: 20k-row undo in 0.9s, balance restored, 2nd undo 409; scratch DB dropped.
- [x] REVIEW re-review: deadlock-on-retry fixed (single sorted lock, IMPORT_CHANGED); refund-link race, post-commit audit, no real-DB test deferred.
- [x] COMMIT approved: feat commit + chore(orchestrator) commit
