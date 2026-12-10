# Task Progress

## Status: in_progress
## Task: UI reskin to the "v1 · Reskin" mock (Kosh canvas, artifact b5de0031-40c0-436a-bd9c-f555d3580904, 12 artboards)
## Started: 2026-12-10
## Phase: DONE (committed 2026-12-10)
## Decisions: scope=reskin + new features (backup/restore, NL quick add, merchant memory); brand=keep "Family Finance"; nav=flat mock order + Assets + Reports; commits=one per layer (foundation, shell, sweep, pages, each feature)
## Mock copies: scratchpad .../artifact-files/b5de0031-.../project/*.dc.html (re-download if lost)
## Key findings
- Theming is token-driven (index.css HSL vars + tailwind.config); dark mode exists (Header toggle, localStorage 'theme')
- ~900 raw palette classes (green/gray/red/blue/amber…) across 18.7k lines of pages → need semantic sweep
- Mock fonts: Bricolage Grotesque (display) + Instrument Sans (body); accent #2343D0; full dark token set
- Mock features with no backend: NL quick-add, backup/restore, import merchant memory
## Layers (trees in scratchpad layer-trees.txt; commits built at COMMIT gate)
- [x] 1 foundation tokens/fonts/ThemeContext  [x] 2 shell (sidebar/header/drawer)  [x] 3 colour sweep (tests green 1239)
- [x] 4 pages (tree recorded): Home, Sign-in, MemberChips x10, Transactions tiles + backend ?uncategorized, Accounts/Budgets/Investments restyle, StatTile shared, Insurance premium calendar (lib/premiumSchedule; fixes annual next-due), Tax tabs, Settings Appearance. FE 1297 / BE 2800 green, BE 100%
- [x] 5 backup (tree recorded): GET /api/admin/backup pg_dump --clean (admin, audited, buffered, creds via env), Settings "Data & backup" card (CSV export + backup; restore stays `make restore-db`, by design), blob-error toast fix, make backup-db --clean. Round-trip restore verified in scratch DB
- [x] 6 quick add (tree recorded): lib/quickAdd parse (amount first/last, + income), ⌘K palette Add row + Enter, deep link prefills AddTransactionModal (user still picks account/category), palette autoFocus fix
- [x] 7 merchant memory (tree recorded): merchantMemoryService (key from narration, >=60% history share, rules win), import route + result line. FE 1348 / BE 2823 @100%
- [x] REVIEW: 3 reviewers; fixes as tree 'reviewfix' (pg_dump timeout/abort/single-flight, nginx unbuffered backup, restore atomic, SIP excluded from uncategorized, insert-time categorized counts, settledDue + paid-through calendar, quick-add ambiguity, theme/system refresh). FE 1356 / BE 2834 @100%
- [x] COMMIT: 10 feature commits + chore(orchestrator) on main, not pushed
## Last Task: Regex rules in the new/edit category dialogs (2026-09-24)
## Queued (user-approved order): /task #1+#2 — retroactive "apply rules" with dry-run + pattern preview
