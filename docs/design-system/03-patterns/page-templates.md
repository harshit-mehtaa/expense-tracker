# Page Templates & Compositions

**Source of truth:** `frontend/src/pages/`

Every screen in Family Finance follows one of five Signature (`blend`) compositions so primary and secondary views feel like one cohesive product.

---

## 1. Dashboard (`pages/Dashboard.tsx`)

Role- and state-aware router (`AdminHome`, `MemberHome`, `WelcomeHome`):

### Admin Home Grid (`space-y-5` → `grid-cols-1 xl:grid-cols-12 gap-5`)
1. **Top Row (`xl:col-span-12 xl:grid-cols-12`, carries `aria-busy` & `opacity-50` while FY switches):**
   - Left (`xl:col-span-8`): `NetWorthCard` — subtle light-mode white→`#f3f8ff` hero surface, headline figure, month/FY deltas, smooth cubic bezier FY trend chart with Y-axis ticks, `Apr · FY` boundary marker, and hover/focus tooltip, segmented asset bar + Swiss horizontal allocation list, top-ruled Assets & Liabilities breakdown.
   - Right (`xl:col-span-4`): `BudgetCard` — monthly ring with pace tick, remaining daily allowance, `#527bd4` `5px` category bars (red when over budget), family member spend split, last-month overspend link.
2. **Second Row:**
   - Left (`xl:col-span-7`): `CashFlowCard` — Deep Navy `#152f60` Bento anchor panel with hairline-divided FY Income / Out / Kept totals, mint & coral-peach monthly paired bar chart, and interactive month detail panel.
   - Right (`xl:col-span-5`): `Next30Card` — Coming in / Going out summary + date-badge upcoming alerts list with inline high-res brand marks.
3. **Third Row (`xl:col-span-12`):** `FYCard` — 12-month April–March progress track, Q1–Q4 advance tax cards, ITR deadline, and annual insurance renewals.
4. **Fourth Row (`xl:col-span-12`):** `RecentCard` — 8 newest transactions with high-res merchant/bank brand logos and clean colored dot+text categories (Swiss table on `md+`, compact rows on mobile).

### Member Home (`components/home/MemberHome.tsx`)
- Personal & co-owned scope banner (`bg-primary/[0.08]`), 2-column grid (`My net worth` + `This month`), followed by `Upcoming` and `Admin-only actions`.

### Welcome Onboarding (`components/home/WelcomeHome.tsx`)
- Triggered automatically for an admin with only the default Cash wallet and zero transactions (`isNewFamily`).
- Progress bar (`N of 5 done`), interactive 5-step setup checklist (`aria-current="step"`), and dashboard preview card.

---

## 2. Standard Module / Ledger Page (`Transactions`, `Accounts`, `Budgets`, `Loans`, `Insurance`, `Investments`, `Reports`, `Reminders`)

Vertical rhythm (`space-y-5`):
1. `<PageHeader title="..." subtitle="..." controls={...} action={<HeaderAction ... />} />` (floats cleanly at rest; frosted when scrolled)
2. *(If tabbed)* Frosted pill `<PageTabs tabs={...} value={tab} onChange={setTab} label="..." panelId={panelId} />`
3. **Soft Wash KPI Summary Strip** (`<SummaryStrip />` or `.sig-bento-strip` with 3–6 `<StatTile>`s on `#eff4fc` `bg-wash border border-border rounded-[12px]`) — **one per page**.
4. *(Optional)* Contextual filter/search toolbar card + bulk-action bar when rows are selected.
5. **Primary Signature Content Cards** (`<Card>` / `[data-card]` `rounded-[17px] shadow-card`): charts, `TableWrap` + `MRow` ledgers, grouped card grids, or interactive calculators.

---

## 3. Tabbed Multi-Workflow Module (`Transactions`, `Accounts`, `Investments`, `Assets`, `Settings`)

- Active tab is persisted in URL search params (`?tab=…`) so browser Back/Forward, deep links, and legacy redirects (`/deposits`, `/recurring`, `/subscriptions`, `/import`, `/gold`, `/real-estate`, `/family`, `/categories`) work reliably.
- `ErrorBoundary` receives `resetKey={`${pathname}:${tab}`}` so switching away from a crashed tab recovers immediately.
- Admin-only tabs (e.g., `Settings → Members`) are omitted from `visibleTabs` for `MEMBER` users rather than shown disabled.

---

## 4. Creation, Editing & Detail Flows

- **Quick inspect + inline edits** (`TransactionDetailPane`): `<SlideOver>` right drawer (`540px` desktop, bottom sheet mobile).
- **Ordinary creation/editing forms** (`SetBudgetsDialog`, `LoanFormDialog`, `AddPolicyDialog`, `AddCategoryDialog`, etc.): `<Dialog onSubmit={...} size="md|lg">` renders as a right-side drawer on desktop and bottom sheet on mobile.
- **Complex forms with live financial preview** (`AddTransactionModal`, `AccountDialog`, `AddDepositDialog`, `AddInvestmentDialog`): `<Dialog size="wide" preview={...}>` renders centered split-view (`form | 340px Live preview`).
- **Destructive / linked confirmations** (`DeleteHoldingDialog`, account closure, bulk delete): `<Dialog size="md">` (no `onSubmit`) renders as a centered confirmation modal with explicit consequence copy.

---

## 5. Full-Screen Auth & Utility Flows (`Login`, `ChangePassword`, `QuickAdd`)

- Rendered outside `AppShell` on the Signature atmospheric gradient (light) / `#111829` (dark) canvas.
- Centered `rounded-[17px] border border-border bg-card shadow-card` card (`data-card=""`, `max-w-[440px]` Login, `max-w-[480px]` Change Password) with standalone top-right `<ThemeToggle />`.
- `QuickAdd` (`/quick-add`) provides a phone-optimized keypad-first entry screen reachable in one tap from `PhoneTabBar`'s raised `+` button.
