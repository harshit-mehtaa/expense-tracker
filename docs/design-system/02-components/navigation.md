# Navigation & Application Shell

**Source of truth:** `frontend/src/components/layout/`, `frontend/src/components/shared/PageHeader.tsx`, `PageTabs.tsx`, `FYSelect.tsx`

---

## 1. `AppShell` (`components/layout/AppShell.tsx`)

The authenticated layout frame wrapping every protected route (except full-screen `/quick-add`):
- Renders a keyboard-accessible **Skip to content** link targeting `#main`.
- Mounts the desktop floating glass `Sidebar` inside `fixed inset-y-4 left-4 z-40 hidden lg:flex print:hidden`.
- Offsets main content by `lg:pl-[290px]` (`max-w-[1360px]` centered, `[overflow-x:clip]` so sticky headers work without horizontal overflow).
- Wraps `<Outlet />` in:
  1. `div key={location.pathname} className="sig-arrive"` for subtle route arrival transitions.
  2. `<ErrorBoundary key={location.pathname} resetKey={...} pageHeader>` so page crashes keep navigation usable.
  3. `Outlet key={hidden ? 'amounts-hidden' : 'amounts-shown'}` so toggling `HideAmountsToggle` cleanly redraws every formatted rupee value without moving keyboard focus off the eye button.
- Binds global `⌘K` / `Ctrl+K` for `CommandPalette` and manages the mobile navigation drawer (`ModalScope`).

---

## 2. `Sidebar` (`components/layout/Sidebar.tsx`)

Floating Soft-Glass navigation rail (`sig-glass w-[258px] rounded-[18px]` on desktop; `w-[min(320px,88vw)] bg-card` in mobile drawer).

### Information Architecture (`NAV_GROUPS`)
- **Top-level:** `Home` (`/`)
- **MONEY:** `Transactions` (`/transactions`), `Budgets` (`/budgets`)
- **WEALTH:** `Accounts & deposits` (`/accounts`), `Investments` (`/investments`), `Assets` (`/assets`)
- **PROTECTION & DEBT:** `Loans & EMIs` (`/loans`), `Insurance` (`/insurance`)
- **PLANNING:** `Tax Centre` (`/tax`), `Reports` (`/reports`)
- **Footer (top-bordered):** `Import statement` (`/transactions?tab=import`), `Family settings` (`/settings`), `UserBlock` (`/me`), App version (`versionLabel(BUILD_INFO)`).

### Active Indicator (Signature Hallmark)
Active rows use a 3px left accent bar paired with soft blue fill:
```
rounded-[4px_10px_10px_4px] bg-accent font-semibold text-primary-text shadow-[inset_3px_0_0_hsl(var(--primary))]
```
- All icons are Lucide `18px` (`h-[18px] w-[18px]`, `strokeWidth={1.8}`, `aria-hidden="true"`).
- Every `NavItem` renders an `<li>` inside a `<ul>` labelled via `aria-labelledby` pointing to its group heading (`text-[11px] font-semibold uppercase tracking-[0.07em]`).

---

## 3. `MemberSwitch` (`components/layout/MemberSwitch.tsx`)

App-wide scope selector placed directly under the brand header inside `Sidebar`:
- **Admin:** Interactive `aria-haspopup="listbox"` button cycling `Everyone` (whole family) or any individual family member (`ViewMemberContext`). Supports `ArrowDown`, `ArrowUp`, `Enter`, `Space`, `Escape`, and outside click via `useOutsideDismiss`.
- **Member:** Static read-only pill (`Mine + shared`) with the user's `MemberAvatar` — never exposes an admin-only picker.
- Pages whose data is strictly single-person (`Recurring`, `Import`, `Tax Centre` per-person tabs) display `<OwnDataNote reason="..." />` when an admin has `Everyone` selected.

---

## 4. `PhoneTabBar` (`components/layout/PhoneTabBar.tsx`)

Dedicated mobile navigation shown below `lg` (`lg:hidden print:hidden`):
- Frosted glass bottom bar (`sig-glass-bar fixed inset-x-0 bottom-0 z-30 h-[calc(68px+env(safe-area-inset-bottom))]`).
- Destinations: `Home` (`/`), `Money` (`/transactions`), raised center `+` `Quick add` (`/quick-add`), `Reminders` (`/reminders`), and `More` (opens full `Sidebar` drawer).
- Active tab receives a soft pill highlight (`bg-accent text-primary-text rounded-xl`).

---

## 5. `PageHeader` & `HeaderAction` (`components/shared/PageHeader.tsx`)

Each page renders its own sticky `<header data-page-header="">` as its first child:
- **Left:** `<h1>` (`24px sm:29px`, semibold, `-0.03em`) + optional muted one-line `subtitle` (`hidden sm:block print:block`). Automatically sets `document.title = "{title} | Family Finance"`.
- **Right (DOM & desktop visual order):**
  1. Page-specific `controls` (e.g., `<FYSelect />`, month selector, secondary action) — drops cleanly to a full-width horizontally scrollable second row on phones (`order-3 sm:order-2`).
  2. Global header tools: `<RemindersBell />` (desktop), `<ThemeToggle />`.
  3. Primary CTA: `<HeaderAction label="..." onClick={...} />` or `to="..."` (icon-only 44×44 square on phones with accessible label, icon + text from `sm` up).
- **Backdrop:** Full-bleed frosted wash (`before:bg-background/70 before:backdrop-blur-md before:border-b before:border-border/60`) that dissolves cleanly on print (`print:static print:before:hidden`).

---

## 6. `PageTabs` (`components/shared/PageTabs.tsx`)

Contextual URL-backed (`?tab=`) pill strip for tabbed modules (`Transactions`, `Assets`, `Tax Centre`, `Settings`):
- Outer horizontal scroll container (`-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0`) wrapping a frosted glass bar (`sig-glass-bar rounded-2xl border border-border p-1.5 sm:flex sm:w-full`).
- Selected tab: `bg-primary/10 text-primary-text rounded-[10px]`. Never uses underline `border-b-2`.
- Full ARIA tabs contract: roving `tabIndex` (`0` on selected, `-1` on siblings), `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation, wired to content panel via `usePanelId()` and `tabPanelProps(panelId, activeTab)`.
