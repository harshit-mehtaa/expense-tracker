# Page Templates & Compositions

**Source of truth:** `frontend/src/pages/`

Every screen in Family Finance follows one of five Signature compositions so primary and secondary views feel like a single cohesive product.

---

## 1. Bento Dashboard (`pages/Dashboard.tsx`)

Role- and state-aware router (`AdminHome`, `MemberHome`, `WelcomeHome`):

### Admin Home Grid (`space-y-5` → `grid-cols-1 xl:grid-cols-12 gap-5`)
1. **Top Row (`xl:col-span-12 xl:grid-cols-12`, carries `aria-busy` & `opacity-50` while FY switches):**
   - Left (`xl:col-span-8`): `NetWorthCard` — hero figure, month/FY deltas, blue gradient FY trend line, segmented bar + Swiss horizontal asset allocation list, top-ruled Assets & Liabilities breakdown.
   - Right (`xl:col-span-4`): `BudgetCard` — monthly ring with pace tick, remaining daily allowance, 5px category bars, family member spend split, last-month overspend link.
2. **Second Row:**
   - Left (`xl:col-span-7`): `CashFlowCard` — Signature **Navy Bento** (`sig-navy bg-navy`) FY Income / Out / Kept strip + interactive monthly paired bar chart + month detail pill.
   - Right (`xl:col-span-5`): `Next30Card` — Coming in / Going out summary + date-badge upcoming alerts list.
3. **Third Row (`xl:col-span-12`):** `FYCard` — 12-month April–March progress track, Q1–Q4 advance tax cards, ITR deadline, and annual insurance renewals.
4. **Fourth Row (`xl:col-span-12`):** `RecentCard` — 8 newest transactions (Swiss table on `md+`, compact rows on mobile).

### Member Home (`components/home/MemberHome.tsx`)
- Personal & co-owned scope banner (`bg-primary/[0.08]`), 2-column grid (`My net worth` + `This month`), followed by `Upcoming` and `Admin-only actions` transparency card.

### Welcome Onboarding (`components/home/WelcomeHome.tsx`)
- Triggered automatically for an admin with only the default Cash wallet and zero transactions (`isNewFamily`).
- Progress bar (`N of 5 done`), interactive 5-step setup checklist (`aria-current="step"` highlighted in brand blue), and dashboard preview card.

---

## 2. Standard Module / Ledger Page (`Transactions`, `Accounts`, `Budgets`, `Loans`, `Insurance`, `Investments`, `Reports`, `Reminders`)

Vertical rhythm (`space-y-5`):
1. `<PageHeader title="..." subtitle="..." controls={...} action={<HeaderAction ... />} />`
2. *(If tabbed)* `<PageTabs tabs={...} value={tab} onChange={setTab} label="..." panelId={panelId} />`
3. **Signature Navy Bento Summary Strip** (`<SummaryStrip />` or `.sig-bento-strip` with 3–6 `<StatTile>`s) — **one per page**.
4. *(Optional)* Contextual filter/search toolbar card (`[data-card] p-2.5` or integrated into the ledger card) + bulk-action bar when rows are selected.
5. **Primary Swiss Flat Content Cards** (`<Card>` / `[data-card]`): charts, `TableWrap` + `MRow` ledgers, grouped card grids, or interactive calculators.

---

## 3. Tabbed Multi-Workflow Module (`Transactions`, `Assets`, `Tax Centre`, `Settings`)

- Active tab is persisted in URL search params (`?tab=…`) so browser Back/Forward, deep links, and legacy redirects (`/deposits`, `/recurring`, `/subscriptions`, `/import`, `/gold`, `/real-estate`, `/family`, `/categories`) work reliably.
- `ErrorBoundary` receives `resetKey={`${pathname}:${tab}`}` so switching away from a crashed tab recovers immediately without a full page reload.
- Admin-only tabs (e.g., `Settings → Members`) are omitted from `visibleTabs` for `MEMBER` users rather than shown disabled.

---

## 4. Creation, Editing & Detail Flows

- **Quick inspect + inline edits** (`TransactionDetailPane`): `<SlideOver>` right drawer (`540px` desktop, bottom sheet mobile).
- **Ordinary creation/editing forms** (`SetBudgetsDialog`, `LoanFormDialog`, `AddPolicyDialog`, `AddCategoryDialog`, etc.): `<Dialog onSubmit={...} size="md|lg">` renders as a right-side drawer on desktop and bottom sheet on mobile.
- **Complex forms with live financial preview** (`AddTransactionModal`, `AccountDialog`, `AddDepositDialog`, `AddInvestmentDialog`): `<Dialog size="wide" preview={...}>` renders centered split-view (`form | 340px Live preview`).
- **Destructive / linked confirmations** (`DeleteHoldingDialog`, account closure, bulk delete): `<Dialog size="md">` (no `onSubmit`) renders as a centered confirmation modal with explicit consequence copy.

---

## 5. Full-Screen Auth & Utility Flows (`Login`, `ChangePassword`, `QuickAdd`)

- Rendered outside `AppShell` with `bg-transparent` so the Signature atmospheric blue gradient canvas frames the viewport.
- Centered `rounded-[18px] shadow-dialog` card (`max-w-[440px]` for Login, `max-w-[480px]` for Change Password) with standalone top-right `<ThemeToggle />`.
- `QuickAdd` (`/quick-add`) provides a phone-optimized keypad-first entry screen reachable in one tap from `PhoneTabBar`'s raised `+` button.
