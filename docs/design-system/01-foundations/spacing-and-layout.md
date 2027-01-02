# Spacing & Layout

**Source of truth:** `frontend/src/components/layout/AppShell.tsx`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/index.css`

Signature follows an **8px structural rhythm** (with 4px micro-steps for compact chips, icon gaps, and bar spacing) and smooth `17px` card geometry.

---

## 1. Layout Shell Dimensions

| Region | Desktop (`lg` ≥ 1024px) | Tablet (`md` 768–1023px) | Mobile (`< 768px`) |
|---|---|---|---|
| **Sidebar Rail** | `252px` wide, `fixed inset-y-4 left-4`, `rounded-[17px]` | Hidden (opens via More drawer) | Hidden (opens via More drawer, `min(320px, 88vw)`) |
| **Content Offset** | `lg:pl-[284px]` (`252px` + `16px` left + `16px` gap) | `0` | `0` |
| **Content Max Width** | `max-w-[1360px]` centered | `100%` | `100%` |
| **Content Horizontal Padding** | `lg:px-8` (`32px`) | `sm:px-6` (`24px`) | `px-4` (`16px`) |
| **Content Bottom Padding** | `lg:pb-14` (`56px`) | `calc(96px + env(safe-area-inset-bottom))` | `calc(96px + env(safe-area-inset-bottom))` |
| **Sticky Page Header** | `min-h-[68px]`, transparent at rest, frosted when `scrollY > 40` | `min-h-[68px]` | Wraps controls to row 2 (`order-4`) |
| **Mobile Bottom Bar** | Hidden (`lg:hidden`) | `68px + safe-area-inset-bottom` | `68px + safe-area-inset-bottom` |

---

## 2. Spacing Scale

| Role | Token | Pixels |
|---|---|---|
| Inline icon–text gap | `gap-1.5` / `gap-2.5` | `6px`–`10px` |
| Control toolbar gap | `gap-2.5` / `gap-3` | `10px`–`12px` |
| Grid / section vertical gap | `space-y-5` / `gap-4`–`gap-5` | `16px`–`20px` |
| Card internal padding | `p-5 sm:p-6` | `20px` mobile / `24px` desktop |
| SummaryStrip padding | `px-4 py-4 sm:px-5 sm:py-4` | `16px` mobile / `16px 20px` desktop |
| Form field vertical gap | `gap-[18px]` | `18px` |
| Section divider spacing (`SectionHead`) | `mt-8 mb-3` | `32px` top / `12px` bottom |

---

## 3. Border Radii

| Element | Radius | Utility |
|---|---|---|
| Right-Side Drawer / Mobile Sheet | `20px` (leading edge) | `rounded-l-[20px]` / `rounded-t-[20px]` |
| Centered Dialog | `18px` | `rounded-[18px]` |
| Primary Content Cards (`[data-card]`), Desktop Sidebar, Auth Cards | `17px` | `rounded-[17px]` / `var(--radius)` |
| Contextual Tab Bar (`PageTabs`) & KPI Summary Strips (`SummaryStrip`, `.sig-bento-strip`) | `12px` | `rounded-[12px]` |
| Buttons, Inputs, Selects | `12px` | `rounded-xl` |
| BrandMark Tile, Active Sidebar Row, Date Tiles, MerchantTile | `10px` | `rounded-[10px]` |
| Active Tab Pill | `8px` | `rounded-[8px]` |
| Pills, Chips, Avatars, Progress Tracks | Full | `rounded-full` |

---

## 4. Responsive Breakpoints & Verification Matrix

Tailwind standard breakpoints: `sm` (`640px`), `md` (`768px`), `lg` (`1024px`), `xl` (`1280px`).

Every screen is verified with zero unintended horizontal overflow across:
- **Wide Desktop:** `1920×1080`, `1440×900`
- **Compact Desktop / Laptop:** `1366×768`, `1280×800`, `1024×768`
- **Tablet:** `768×1024`
- **Mobile:** `430×932`, `390×844`, `375×812`

### Responsive Adaptation Rules
- **Overflow clipping:** `AppShell` wraps the main column in `[overflow-x:clip]` (never `overflow-x-hidden`, which breaks `position: sticky` on `PageHeader`).
- **Tables on mobile:** Use `TableWrap` with the `list` prop (`<MRow>`) so tables become stacked mobile lists below `md`, or allow intentional horizontal scroll inside `-mx-5 overflow-x-auto px-5`.
- **Sticky scroll targets:** `html` sets `scroll-padding-top: calc(env(safe-area-inset-top, 0px) + 80px)`.
- **Safe areas:** `Sidebar`, `PhoneTabBar`, `Dialog` footers, `SlideOver`, and `Toast.Viewport` respect `env(safe-area-inset-top/bottom)`.
