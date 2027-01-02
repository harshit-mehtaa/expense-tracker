# Navigation & Application Shell

**Source of truth:** `frontend/src/components/layout/{AppShell,TopUtilityBar,Sidebar,MemberSwitch,PhoneTabBar}.tsx`, `frontend/src/components/shared/{PageHeader,PageTabs,FYSelect,RemindersBell,HideAmountsToggle,ThemeToggle}.tsx`

---

## 1. `AppShell` (`components/layout/AppShell.tsx`)

The authenticated layout frame wrapping every protected route (except full-screen `/quick-add`):
- Renders a keyboard-accessible **Skip to content** link targeting `#main`.
- Mounts the desktop frosted-glass `Sidebar` rail inside `fixed inset-y-4 left-4 z-40 hidden lg:flex print:hidden`.
- Offsets main content by `lg:pl-[284px]` (`max-w-[1360px]` centered, `[overflow-x:clip]` so sticky headers work without horizontal overflow).
- Renders `<TopUtilityBar />` above `<Outlet>` so global tools remain mounted when `HideAmountsToggle` remounts the page underneath.
- Wraps `<Outlet />` in:
  1. `div key={location.pathname} className="sig-arrive"` for subtle route arrival transitions.
  2. `<ErrorBoundary key={location.pathname} resetKey={...} pageHeader>` so page crashes keep navigation usable.
  3. `Outlet key={hidden ? 'amounts-hidden' : 'amounts-shown'}` so toggling `HideAmountsToggle` redraws every formatted rupee value without moving keyboard focus off the eye button.
- Binds global `⌘K` / `Ctrl+K` for `CommandPalette` and manages the mobile navigation drawer (`ModalScope`).

---

## 2. `TopUtilityBar` (`components/layout/TopUtilityBar.tsx`)

Top-right utility row mounted directly above the page heading inside `AppShell` (`print:hidden`), matching the Signature reference:
- **`<HideAmountsToggle />`** — Eye icon toggling app-wide rupee privacy masking (`aria-pressed`).
- **`<ThemeToggle />`** — Moon/Sun icon toggling Light and Dark themes.
- **`<RemindersBell />`** — Bell icon with count badge for overdue + next-7-day outflows and a `380px` popover.
- **Profile Avatar (`<NavLink to="/me" aria-label="My settings">`)** — Circular `36px` `MemberAvatar` linking directly to personal settings (`/me`).

---

## 3. `Sidebar` & `BrandMark` (`components/layout/Sidebar.tsx`)

Floating frosted-glass navigation rail (`sig-glass w-[252px] rounded-[17px]` — `rgb(255 255 255 / 0.66)` + `blur(24px) saturate(130%)` light, `rgb(27 36 57 / 0.72)` dark). Keeps strictly brand + navigation + footer.

### `BrandMark`
`32×32` solid brand tile (`rounded-[10px] bg-primary text-primary-foreground` — `#214dc1` light / `#365ec9` dark) with crisp white `₹` glyph beside `Family Finance`.

### Information Architecture (`NAV_GROUPS`)
- **Top-level:** `Home` (`/`)
- **Money:** `Transactions` (`/transactions`), `Budgets` (`/budgets`)
- **Wealth:** `Accounts & deposits` (`/accounts`), `Investments` (`/investments`), `Assets` (`/assets`)
- **Protection & debt:** `Loans & EMIs` (`/loans`), `Insurance` (`/insurance`)
- **Planning:** `Tax Centre` (`/tax`), `Reports` (`/reports`)
- **Footer (top-bordered):** `Import statement` (`/transactions?tab=import`), `Family settings` (`/settings`), App version (`versionLabel(BUILD_INFO)`).

### Active State & Group Headings
- Group headings are **sentence case** (`12px font-medium text-muted-foreground`) — never `uppercase tracking-wide`.
- Active links use a soft-blue pill (`rounded-[10px] bg-accent font-semibold text-primary-text`, `#dce8ff` light / `#2c3957` dark) — zero left accent stripe.
- All icons are Lucide `18px` (`h-[18px] w-[18px]`, `strokeWidth={1.8}`, `aria-hidden="true"`).
- Every `NavItem` renders an `<li>` inside a `<ul>` labelled via `aria-labelledby`.

---

## 4. `PageHeader`, `MemberSwitch` & `HeaderAction` (`PageHeader.tsx`, `MemberSwitch.tsx`)

Each page renders its own sticky `<header data-page-header="">` directly below `TopUtilityBar`:
- **Left:** `<h1>` (`23px sm:28px`, semibold, `-0.03em`) + optional muted one-line `subtitle` (`hidden sm:block print:block`). Sets `document.title = "{title} | Family Finance"`.
- **Right (DOM & desktop visual order):**
  1. **`<MemberSwitch />`** — App-wide scope selector (`Showing: Everyone` admin listbox with right-aligned `min-w-[220px]` popover; static `Mine + shared` pill for `MEMBER`). Can be omitted with `hideMemberSwitch` on loading/error fallbacks.
  2. Page-specific `controls` (`<FYSelect />` at aligned `h-11 sm:h-10`, month selector, secondary buttons) — wraps cleanly onto a horizontally scrollable second row on phones (`order-4 sm:order-3`).
  3. Primary CTA: `<HeaderAction label="..." onClick={...} />` or `to="..."` (icon-only 44×44 square on phones with accessible label, icon + text `40px` from `sm` up).
- **Scroll-aware backdrop:** Floats transparently with no bottom rule at rest (`scrollY <= 40`, letting the atmospheric gradient breathe), then activates a frosted glass strip (`before:bg-white/75 before:backdrop-blur-md before:border-b` / `dark:before:bg-[#111829]/85`) once stuck past `TopUtilityBar`. Dissolves cleanly on print (`print:static print:before:hidden`).

---

## 5. `PhoneTabBar` (`components/layout/PhoneTabBar.tsx`)

Dedicated mobile navigation shown below `lg` (`lg:hidden print:hidden`):
- Frosted `.sig-glass-bar` bottom bar (`h-[calc(68px+env(safe-area-inset-bottom))]`, `border-t border-border`).
- Destinations: `Home` (`/`), `Money` (`/transactions`), raised center `+` `Quick add` (`/quick-add`), `Reminders` (`/reminders`), and `More` (opens full `Sidebar` drawer).
- Active tab receives a soft pill highlight (`bg-accent text-primary-text rounded-xl`).

---

## 6. `PageTabs` (`components/shared/PageTabs.tsx`)

Contextual URL-backed (`?tab=`) **frosted glass pill tab bar** for tabbed modules (`Transactions`, `Accounts`, `Investments`, `Assets`, `Settings`):
- Outer horizontal scroll container (`-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0`) wrapping a translucent pill rail (`rounded-[12px] border border-white/85 bg-white/55 p-1 gap-1 shadow-card backdrop-blur-md dark:border-border dark:bg-card/80 dark:shadow-none`).
- Selected tab: elevated crisp white pill in light mode (`rounded-[8px] bg-card text-primary-text shadow-[0_2px_6px_rgba(35,72,119,0.08)]`), tinted accent pill in dark mode (`dark:bg-accent dark:shadow-none`).
- Full WAI-ARIA Tabs contract: roving `tabIndex`, `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation, wired via `usePanelId()` and `tabPanelProps(panelId, activeTab)`.
