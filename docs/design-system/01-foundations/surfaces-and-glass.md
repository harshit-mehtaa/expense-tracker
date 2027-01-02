# Surfaces, Glass & Elevation

**Source of truth:** `frontend/src/index.css`, `frontend/tailwind.config.ts`

Signature combines three intentional surface tiers so visual emphasis follows information hierarchy.

---

## 1. Surface Tier Matrix

| Tier | Class / Attribute | Backdrop Blur | Background | Border | Shadow | Approved Uses |
|---|---|---|---|---|---|---|
| **Tier 1 · Atmospheric Canvas** | `html` | None | Soft blue gradient (light) / deep slate gradient (dark) | None | None | Viewport backdrop behind the floating shell |
| **Tier 2 · Soft Glass Chrome** | `.sig-glass` | `blur(24px) saturate(130%)` | `card / 0.64` light (`0.72` dark) | `card / 0.9` light (`border / 0.85` dark) | `--shadow-glass` | Desktop floating `Sidebar` |
| **Tier 2b · Glass Bar** | `.sig-glass-bar` | `blur(16px) saturate(120%)` | `card / 0.82` light (`0.80` dark) | `border-border` | `--shadow-card` | `PageTabs`, `PhoneTabBar`, sticky `PageHeader` backdrop |
| **Tier 3 · Swiss Flat Content Card** | `[data-card]` / `<Card>` | None | Opaque `bg-card` (`#fff` / `#1b2439`) | `1px solid border` | `--shadow-card` | All financial tables, charts, lists, settings panels, forms |
| **Tier 4 · Bento Navy Summary** | `.sig-navy` / `<SummaryStrip>` / `.sig-bento-strip` | None | `bg-navy` (`#172f63` / `#162a57`) | Transparent light / `navy-border / 0.75` dark | `--shadow-card` | Top KPI summary strip per module, Dashboard `CashFlowCard`, `Toast` |
| **Tier 5 · Modal / Drawer Overlay** | `bg-overlay/35 backdrop-blur-[5px]` | `blur(5px)` | Deep navy tint at 35% alpha | `border-border` on panel | `shadow-dialog` | `Dialog`, `SlideOver`, `TaxDialog`, `CommandPalette`, mobile nav drawer |

---

## 2. Elevation Shadows

Defined in `index.css` and `tailwind.config.ts`:

| Token | Light Value | Dark Value |
|---|---|---|
| `shadow-card` (`--shadow-card`) | `0 4px 16px rgba(36, 61, 117, 0.06)` | `0 4px 20px rgba(4, 10, 24, 0.34)` |
| `shadow-glass` (`--shadow-glass`) | `0 8px 28px rgba(32, 62, 118, 0.08)` | `0 10px 32px rgba(4, 10, 24, 0.45)` |
| `shadow-pop` | `0 16px 40px -14px hsl(var(--overlay) / 0.24), 0 2px 8px -2px hsl(var(--overlay) / 0.08)` | Same via dark `--overlay` |
| `shadow-dialog` | `0 24px 70px -12px hsl(var(--overlay) / 0.32)` | Same via dark `--overlay` |

---

## 3. Graceful Fallback Without `backdrop-filter`

Both `.sig-glass` and `.sig-glass-bar` declare high-opacity backgrounds (`hsl(var(--card) / 0.94)`) by default and only lower alpha inside `@supports (backdrop-filter: blur(1px))`. Browsers or low-power environments without backdrop blur remain crisp and fully readable.

---

## 4. Restraint Rules

- **Never** put `backdrop-filter` on scrollable transaction tables, chart bodies, or repeating list rows (hurts both readability and frame rate).
- **Never** stack `.sig-navy` on a component that also carries `bg-card` unless `bg-navy` is passed in the Tailwind utility list — in Tailwind's cascade, `@layer utilities` (`bg-card`) overrides `@layer components` (`.sig-navy`). Always pass `sig-navy bg-navy text-navy-foreground` when overriding a `HomeCard` or `Card`.
- **Never** add decorative glowing borders, animated background blobs, or heavy gradients on cards.
