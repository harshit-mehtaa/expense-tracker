# Colors & Themes

**Source of truth:** `frontend/src/index.css`, `frontend/tailwind.config.ts`, `frontend/src/lib/chipColors.ts`

All colors are defined as HSL channel triples (`H S% L%`) in CSS custom properties so Tailwind opacity modifiers (`bg-primary/10`, `border-danger/35`) work identically in Light and Dark mode without `dark:` overrides at call sites.

---

## 1. Viewport Canvas & Shell Surfaces

| Theme | Viewport Canvas (`html`) | Sidebar Rail (`.sig-glass`) | Card Surface (`--card`) |
|---|---|---|---|
| **Light** | `linear-gradient(125deg, #e5edfc, #f6f8fc 46%, #ebf4fd) fixed` | `rgb(255 255 255 / 0.66)` + `blur(24px) saturate(130%)` (`border: #ffffffdb`) | `#ffffff` (`border: #dfe7f2`, `shadow-card`) |
| **Dark** | `#111829` (`background: #111829`, no gradient) | `rgb(27 36 57 / 0.72)` + `blur(24px) saturate(130%)` (`border: #33405c`) | `#1b2439` (`border: #33405c`, `shadow: none`) |

---

## 2. Core Surface & Brand Tokens

| Token | Tailwind Utility | Light Value | Light Hex | Dark Value | Dark Hex | Usage |
|---|---|---|---|---|---|---|
| `--foreground` | `text-foreground` | `212 44% 16%` | `#17283b` | `229 100% 98%` | `#f4f6ff` | Primary headings, body, tabular values |
| `--muted-foreground` | `text-muted-foreground` | `212 19% 40%` | `#53657a` | `220 31% 79%` | `#b9c4da` | Subtitles, labels, metadata |
| `--card` | `bg-card` | `0 0% 100%` | `#ffffff` | `222 36% 16%` | `#1b2439` | Primary content cards, drawers, dialogs |
| `--primary` | `bg-primary` | `223 71% 44%` | `#214dc1` | `224 58% 50%` | `#365ec9` | Primary CTAs, `BrandMark` tile, active rings, trend line |
| `--primary-hover` | `hover:bg-primary-hover` | `225 74% 38%` | `#193da8` | `224 64% 56%` | `#446fd9` | Primary button hover |
| `--primary-text` | `text-primary-text` | `221 68% 47%` | `#275bc9` | `223 100% 79%` | `#96b3ff` | Text links, active nav/tab text, 4th Transaction KPI |
| `--secondary` | `bg-secondary` | `220 100% 95%` | `#e7efff` | `222 33% 26%` | `#2c3957` | Soft secondary fills & avatar backing |
| `--accent` | `bg-accent` | `219 100% 93%` | `#dce8ff` | `222 33% 26%` | `#2c3957` | Active sidebar pill, dark active tab pill |
| `--wash` | `bg-wash` | `217 68% 96%` | `#eff4fc` | `222 34% 20%` | `#212c44` | KPI summary strips (`SummaryStrip`, `.sig-bento-strip`), row hover, date tiles |
| `--border` | `border-border` | `215 41% 91%` | `#dfe7f2` | `221 29% 28%` | `#33405c` | Hairline card borders & row/column dividers |
| `--border-strong` | `border-border-strong` | `214 26% 81%` | `#c4cedb` | `221 24% 36%` | `#455372` | Hovered selects, emphasized controls |
| `--track` | `bg-track` | `220 66% 93%` | `#e1e9f9` | `222 33% 24%` | `#293550` | Progress bar tracks, chart ring tracks |
| `--overlay` | `bg-overlay/35` | `218 64% 14%` | `#0d1e3b` | `223 58% 4%` | `#040710` | Dialog, drawer, and command palette backdrops |

---

## 3. Signature Bento Deep Navy Tokens (`.sig-navy`)

Powers Home's Deep Navy `CashFlowCard` anchor and floating `ToastProvider` pills. `.sig-navy` remaps `--card`, `--wash`, `--muted-foreground`, `--border`, `--primary-text`, `--success-ink`, `--warning-ink`, `--danger-ink`, `--chart-2`, and `--chart-4` locally so all nested components render at AA/AAA contrast automatically:

| Token | Light Hex | Dark Hex | Usage |
|---|---|---|---|
| `--navy` | `#152f60` | `#15284c` | `CashFlowCard` & toast background |
| `--navy-foreground` | `#ffffff` | `#f4f6ff` | Primary headings & figures |
| `--navy-muted` | `#c6d9f6` | `#b8cdf0` | Labels, subtitles, axis ticks |
| `--navy-border` | `#405982` | `#334d7a` | Hairline vertical & grid dividers |
| `--navy-positive` | `#8feac5` | `#8feac5` | Inflow bars, surplus figure, toast success |
| `--navy-critical` | `#ffc4b6` | `#ffc4b6` | Outflow bars, deficit figure, toast error |
| `--navy-soft` | `#294575` | `#253c63` | Selected bar column & active month summary box |

---

## 4. Semantic Financial Tokens

Every semantic color ships in two roles:
- **Base (`bg-success`, `stroke-danger`)** for fills, dots, icons, and chart series.
- **Ink (`text-success-ink`, `text-warning-ink`, `text-violet-ink`, `text-danger-ink`)** calibrated for ≥ 4.5:1 text contrast on `bg-card` and `bg-wash`.

| Meaning | Base Token | Ink Token | Financial Semantics |
|---|---|---|---|
| **Success** | `--success` (`#087357` / `#55dbac`) | `--success-ink` (`#087357` / `#91f1d2`) | Income, Money in KPI, surplus, gains, on-pace budgets |
| **Warning** | `--warning` | `--warning-ink` (`#a7471f` / `#ffb08c`) | Normal spending / Spent KPI (warm terracotta, distinct from danger red) |
| **Violet** | `--violet` | `--violet-ink` (`#6945a5` / `#cbb5ff`) | EMIs / Invested KPI, loan/advance-tax links |
| **Danger** | `--danger` (`#ac3932` / `#f26d63`) | `--danger-ink` (`#ac3932` / `#ffa9a0`) | Losses, over-budget, overdue items, liabilities, destructive actions |
| **Caution** | `--caution` | `--caution-ink` | Due soon (≤ 3 days), free trials ending, Old tax regime pill |
| **Info / Brand** | `--info` (`#275bc9` / `#96b3ff`) | `--info-ink` | Informational banners, Transfers & investments KPI, New tax regime pill |
| **Budget Bar Blue** | `#527bd4` light / `#6c93e8` dark | — | On-budget envelope track fill (`BudgetCard`); `bg-danger` when over |

---

## 5. Signature Categorical Chart Palette

Defined as `--chart-1` through `--chart-12` and exposed via `CHART_PALETTE.categorical` in `frontend/src/lib/chartUtils.tsx`:

1. `--chart-1`: `#275bc9` (Signature Blue)
2. `--chart-2`: `#59938b` (Muted Sage-Teal)
3. `--chart-3`: `#7992b9` (Slate Blue)
4. `--chart-4`: `#b69560` (Warm Muted Ochre)
5. `--chart-5`: `#817591` (Muted Dusty Plum)
6. `--chart-6`–`--chart-12`: Extended forest, steel, muted coral, sage, olive, cerulean, and lavender series for dense categorical charts.

---

## 6. Chip & Badge Hue-Collision Discipline

Centralized in `frontend/src/lib/chipColors.ts`:
- Standard tint pattern: `bg-{token}/[0.12] text-{token}-ink` (or via `TONE[tone]` used by `<Pill>` and `<CatChip>`).
- Plain transaction categories on `Transactions` and `RecentCard` render as clean **colored 7px dot + colored ink text** (no pill fill), keeping structural link badges (Transfer, SIP, EMI, Policy, Refund, Advance tax) visually distinct.

---

## 7. Theme Switching & Flash Prevention

- Managed by `ThemeContext` (`light` | `dark` | `system`, stored in `localStorage` under `'theme'`).
- An inline blocking `<script>` in `frontend/index.html` applies `.dark` to `<html>` before first paint so dark mode never flashes light on reload.
