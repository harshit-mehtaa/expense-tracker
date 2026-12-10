# Progress

## Task: Learn from manual actions — (1) learned category on manual/quick add, (2) payment mode + tags auto-fill, (3) suggest transfer/card payment, (4) suggest SIP/policy link. Refunds out of scope.
## Phase: DONE 2026-12-10 (6d03330, 0d9220c, 4153370, review fixes af3abe3)

## Decisions so far (user, 2026-12-10)
- Low-risk (category, payment mode, tags): applied automatically; rules still win.
- Money-moving / linking (transfer, SIP, policy): suggestion confirmed with one click, never silent.
- Known blocker: 1168/1170 of user's rows have no bankAccountId (ICICI imports, no ICICI account), so transfer suggestions need linked accounts.

## Steps
- [x] ANALYZE (researcher: create paths, fields, modals mapped)  [x] PLAN (challenger NEEDS_WORK -> revised: never learn CASH, no import paymentMode, separate category query, suppress category when transfer/SIP/policy habit wins, owner = resolveWriteUserId / row owner, stale-response guard, touched-field tracking)  [x] APPROVE
- Commits: (1) habits learner + GET /transactions/suggest + AddTransactionModal fill  (2) import fills learned tags  (3) transfer/SIP/policy dialogs preselect suggestion  [ ] IMPLEMENT  [ ] REVIEW  [ ] COMMIT
- [x] (1) committed 6d03330.  [x] (2) built: applyMerchantTags (one history scan, tags only, catch-and-continue in routes/import.ts), backend 2887 tests, 100% cov; committed 0d9220c.  [x] (3) built: GET /transactions/:id/suggestion (suggestLinksForTransaction, mirrors save checks) + useSuggestedChoice in 3 dialogs; be 2901/100%, fe 1404; committed 4153370, app restarted.
- [x] REVIEW done (compliance PARTIAL, quality PASS_WITH_NOTES, adversarial BRUISED). Fixed: modal render loop, stopped SIP/ended policy, anchor date, card adjust default, link-suggestion cache, this-row in count, loan/subscription rows, tag limits (TAGS schema 50x20), unsuggestible take-back, O(n^2) grouping. be 2907/100%, fe 1408. Committed af3abe3, app restarted.
- Deferred: tagsSource / learned-tag feedback loop (F4); merchantKey collisions e.g. two HDFC cards (F2); 2 history scans per /suggest (F10); convert endpoint accepts inactive accounts (F8, pre-existing).

## Task 2026-12-10: deferred review items (F4 learned values self-reinforce + categories, F2 key collisions, F10 one scan, F8 inactive accounts)
- [x] ANALYZE (user undid both ICICI imports 11:38, 0 live tx; inactive accounts accepted on every write path; categorySource not persisted)
- [x] PLAN v2 (scratchpad/deferred-plan.md)  [x] APPROVE (3 commits; item F10 dropped; user chose tag editing UI)
- [x] IMPLEMENT + COMMIT: 1df7435 learned values (migration applied), 63afd31 link disambiguation, 75c7fe7 inactive counterparty; app restarted after each. Adjacent: create on an inactive source account still accepted.
- [x] REVIEW: compliance COMPLIANT, quality FAIL (src inactive), adversarial BRUISED. 7 accepted fixes built: labelled card numbers, inactive source+import, recency <= row date, tags sent only when edited, tag count skips legs, merge comment. be 2945/100%, fe 1427. Deferred: confirm action for learned values (F5). Committed; task DONE 2026-12-10.

## Task 2026-12-10: (1) import FY hint, (2) bulk Set account, (3) transfer dialog reasons
- [x] ANALYZE: Mark-as-transfer hidden when no bankAccountId (canConvertToTransfer); no account change path exists; importHash scoped by account but fuzzy dedupe covers re-import; accounts list carries openingBalanceDate; live data: 0 unlinked rows, ICICI has no opening date.
- [x] PLAN (assign only unlinked rows; skip transfer/SIP; owner must match account; lock first; anchorCutoff for supersede)  [x] APPROVE  [x] IMPLEMENT  [x] REVIEW (compliance PARTIAL-wording, quality FAIL->fixed rehash, adversarial BRUISED->fixed same-acct, row lock, superseded note)  [x] COMMIT 88f5c51, 17b86b5; app restarted. DONE 2026-12-10
- Deferred: updateTransaction/softDelete/undo of an UNLINKED row take no row lock; racing Set account can drift balance (pre-existing, shared with cash auto-link).

## Task 2026-12-10: item 4 — balance from statement (no more overwrite) + card warnings
- [x] ANALYZE (import box PUT currentBalance overwrites; applyAnchor is sole recompute; ICICI no anchor)  [x] PLAN  [x] APPROVE (as planned; direct-edit block deferred)
- [x] IMPLEMENT: balance-as-of endpoint (runAnchorTransaction + recomputeFromAnchor shared w/ applyAnchor), BalanceFromStatement form, import box, hasImportedRows + card warnings. be 3008/100%, fe 1473.
- [x] REVIEW (compliance COMPLIANT, quality PASS_WITH_NOTES, adversarial BRUISED). Fixed: import locks + re-reads anchors under lock (race), statementEnd default date, cash wallet no warning, refresh on 409 + inline error, 'earlier rows won't count' note, balance max, real-date check, 2dp rounding, filter-match test. be 3016/100%, fe 1476.
- Deferred: undo of an import after tying the balance leaves opening balance off (Settings undo); unconfirmed transfer legs excluded from derivation (same as anchors).
- [x] COMMIT 3bceca0 (import lock race), 126e7be (feature); app restarted (126e7be, health 200). DONE 2026-12-10

## Task 2026-12-10: undo keeps a balance set from a statement
- [x] ANALYZE/PLAN/APPROVE (user chose: keep the statement figure; store statementBalance/statementBalanceDate; undo + import re-derive opening; newer statement replaces; hand-set anchor clears it)
- [x] IMPLEMENT: migration 20261210200000_statement_balance, deriveFromStatement + reapplyStatementBalance, undo/import re-apply under lock, undo toast, import undo no longer hidden after setting balance. be 3028/100%, fe 1480.
- [x] REVIEW (compliance PARTIAL, quality FAIL, adversarial BRUISED). User chose 'statement wins': every balance writer (create/update/delete/assign/convert/recurring/import/undo) calls reapplyStatementBalances under lock; anchor guards skip statement accounts; reconcile refuses statement-today; re-apply only touched accounts; CHECK constraint; 'another statement replaces it' wording; kept toasts. be 3045/100%, fe 1486.
- [x] COMMIT (1 commit, restart)
