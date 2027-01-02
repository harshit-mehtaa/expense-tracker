# Spacing & Layout

**Source of truth:** `frontend/src/components/layout/AppShell.tsx`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/index.css`

Signature follows an **8px structural rhythm** (with 4px micro-steps for compact chips, icon gaps, and bar spacing).

---

## 1. Layout Shell Dimensions

| Region | Desktop (`lg` ≥ 1024px) | Tablet (`md` 768–1023px) | Mobile (`< 768px`) |
|---|---|---|---|
| **Floating Sidebar** | `258px` wide, `fixed inset-y-4 left-4`, `rounded-[18px]` | Hidden (opens via More drawer) | Hidden (opens via More drawer, `min(320px, 88vw)`) |
| **Content Offset** | `lg:pl-[290px]` (`258px` + `16px` left + `16px` gap) | `0` | `0` |
| **Content Max Width** | `max-w-[1360px]` centered | `100%` | `100%` |
| **Content Horizontal Padding** | `lg:px-8` (`32px`) | `sm:px-6` (`24px`) | `px-4` (`16px`) |
| **Content Bottom Padding** | `lg:pb-14` (`56px`) | `calc(96px + env(safe-area-inset-bottom))` | `calc(96px + env(safe-area-inset-bottom))` |
| **Sticky Page Header** | `min-h-[74px]`, single row | `min-h-[74px]`, single row | Wraps controls to row 2 (`order-3`) |
| **Mobile Bottom Bar** | Hidden (`lg:hidden`) | `68px + safe-area-inset-bottom` | `68px + safe-area-inset-bottom` |

---

## 2. Spacing Scale

| Role | Token | Pixels |
|---|---|---|
| Inline icon–text gap | `gap-2` / `gap-2.5` | `8px`–`10px` |
| Control toolbar gap | `gap-2.5` / `gap-3` | `10px`–`12px` |
| Bento grid / section vertical gap | `space-y-5` / `gap-5` | `20px` |
| Card internal padding | `p-5 sm:p-6` | `20px` mobile / `24px` desktop |
| SummaryStrip padding | `px-4 py-4 sm:px-6 sm:py-5` | `16px` mobile / `20px 24px` desktop |
| Form field vertical gap | `gap-[18px]` | `18px` |
| Section divider spacing (`SectionHead`) | `mt-8 mb-3` | `32px` top / `12px` bottom |

---

## 3. Border Radii

| Element | Radius | Utility |
|---|---|---|
| Floating Desktop Sidebar | `18px` | `rounded-[18px]` |
| Centered Dialog / Auth Card | `18px` | `rounded-[18px]` |
| Right-Side Drawer / Mobile Sheet | `20px` (leading edge) | `rounded-l-[20px]` / `rounded-t-[20px]` |
| Primary Content Cards (`[data-card]`) | `17px` | `rounded-[17px]` |
| Contextual Tab Bar (`PageTabs`) | `16px` | `rounded-2xl` |
| Navy Bento Summary Strip | `14px` | `rounded-[14px]` |
| Buttons, Inputs, Selects, Icon Tiles | `12px` | `rounded-xl` |
| Compact Buttons, Tabs, Date Tiles | `8px`–`10px` | `rounded-lg` / `rounded-[10px]` |
| Active Sidebar Row | `4px` left / `10px` right | `rounded-[4px_10px_10px_4px]` |
| Pills, Chips, Avatars, Progress Tracks | Full | `rounded-full` |

---

## 4. Responsive Breakpoints & Verification Matrix

Tailwind standard breakpoints: `sm` (`640px`), `md` (`768px`), `lg` (`1024px`), `xl` (`1280px`).

Every screen is designed and verified with zero unintended horizontal overflow across:
- **Wide Desktop:** `1920×1080`, `1440×900`
- **Compact Desktop / Laptop:** `1366×768`, `1280×800`, `1024×768`
- **Tablet:** `768×1024`
- **Mobile:** `430×932`, `390×844`, `375×812`

### Responsive Adaptation Rules
- **Overflow clipping:** `AppShell` wraps the main column in `[overflow-x:clip]` (never `overflow-x-hidden`, which breaks `position: sticky` on `PageHeader`).
- **Tables on mobile:** Use `TableWrap` with the `list` prop (`<MRow>`) so tables become stacked mobile lists below `md`, or allow intentional horizontal scroll inside `-mx-5 overflow-x-auto px-5` when tabular comparison is required.
- **Sticky scroll targets:** `html` sets `scroll-padding-top: calc(env(safe-area-inset-top, 0px) + 80px)` so anchor links and `scrollIntoView` targets clear the sticky `PageHeader`.
- **Safe areas:** `Sidebar`, `PhoneTabBar`, `Dialog` footers, `SlideOver`, and `Toast.Viewport` all respect `env(safe-area-inset-top/bottom)`.
