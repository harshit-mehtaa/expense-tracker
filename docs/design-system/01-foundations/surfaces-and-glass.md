# Surfaces & Elevation

**Source of truth:** `frontend/src/index.css`, `frontend/tailwind.config.ts`

Signature (`blend`) combines atmospheric light-mode soft-glass framing with crisp `17px` border-defined cards and a single Deep Navy Bento anchor on Home. In dark mode, resting shadows collapse to `none` so `#1b2439` cards rely cleanly on `#33405c` hairlines.

---

## 1. Surface Tier Matrix

| Tier | Class / Attribute | Background | Border | Shadow | Approved Uses |
|---|---|---|---|---|---|
| **Tier 1 · Atmospheric Canvas** | `html` | `linear-gradient(125deg, #e5edfc, #f6f8fc 46%, #ebf4fd) fixed` (light) / `#111829` (dark) | None | None | Viewport backdrop behind shell and full-screen auth |
| **Tier 2 · Frosted Glass Chrome** | `.sig-glass` / `.sig-glass-bar` | `rgb(255 255 255 / 0.66)` + `blur(24px) saturate(130%)` (light) / `rgb(27 36 57 / 0.72)` (dark) | `#ffffffdb` / `border-border` | `shadow-glass` (light) / `none` (dark) | Desktop `Sidebar` rail (`rounded-[17px]`), `PageTabs` pill container (`rounded-[12px]`), `PhoneTabBar`, scrolled `PageHeader` |
| **Tier 3 · Signature Card** | `[data-card]` / `<Card>` | `bg-card` (`#fff` / `#1b2439`; `NetWorthCard` uses subtle `155deg` white→`#f3f8ff` wash in light mode) | `1px solid border` (`#dfe7f2` / `#33405c`) | `shadow-card` (light) / `none` (dark) | All primary content panels, charts, tables, forms, auth cards |
| **Tier 4 · Soft Wash Strip** | `<SummaryStrip>` / `.sig-bento-strip` | `bg-wash` (`#eff4fc` / `#212c44`) | `1px solid border` | `none` | Page-top KPI summary strips (`rounded-[12px]`), date tiles, row hover wash |
| **Tier 5 · Deep Navy Bento** | `.sig-navy` | `#152f60` (light) / `#15284c` (dark) | `transparent` (light) / `border-navy-border` (dark) | `shadow-card` (light) / `shadow-pop` (toasts) | Home `CashFlowCard` anchor and floating `ToastProvider` pills |
| **Tier 6 · Floating Overlays** | Popovers, `CommandPalette`, `Dialog`, `SlideOver` | `bg-card` over `bg-overlay/35 backdrop-blur-[5px]` | `1px solid border` | `shadow-pop` / `shadow-dialog` | Transient overlays floating above the document |

---

## 2. Elevation Shadows

| Token | Value (Light / Dark) | Where Used |
|---|---|---|
| `shadow-card` / `shadow-glass` | `0 5px 18px rgb(37 75 136 / 0.063)` / `none` | Resting `[data-card]` surfaces, frosted `Sidebar`, `PageTabs` |
| `shadow-pop` | `0 16px 40px -14px hsl(var(--overlay) / 0.24), 0 2px 8px -2px hsl(var(--overlay) / 0.08)` | Dropdown menus, `MemberSwitch` listbox, `RemindersBell` popover, `Toast` |
| `shadow-dialog` | `0 24px 70px -12px hsl(var(--overlay) / 0.32)` | `Dialog`, `SlideOver`, `TaxDialog`, `CommandPalette`, mobile nav drawer |

---

## 3. Cascade & Responsive Guards

- An unlayered `[data-card]:not(.sig-bento-strip > [data-card]):not([data-card-md])` rule in `index.css` guarantees every `[data-card]` renders `17px` radius + `var(--shadow-card)` regardless of Tailwind utility order.
- Mobile-borderless list wrappers (such as `Transactions.tsx`'s outer list) opt into `[data-card-md]` so they stay flush on `< 768px` and receive `17px` + `shadow-card` at `md:` and up.
- `@supports (backdrop-filter: blur(1px))` provides opaque fallbacks when blur is unavailable, and `@media print` resets `html, body` to solid white.
