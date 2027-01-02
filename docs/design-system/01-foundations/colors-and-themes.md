# Colors & Themes

**Source of truth:** `frontend/src/index.css`, `frontend/tailwind.config.ts`, `frontend/src/lib/chipColors.ts`

All colors are defined as HSL channel triples (`H S% L%`) in CSS custom properties so Tailwind opacity modifiers (`bg-primary/10`, `border-danger/35`) work identically in Light and Dark mode without `dark:` overrides at call sites.

---

## 1. Atmospheric Canvas

Applied to `html` (`background-attachment: fixed`) while `body` and `AppShell` stay `bg-transparent`:

| Theme | Base Fallback | Gradient |
|---|---|---|
| **Light** | `#f4f7fd` | `linear-gradient(125deg, #dce8ff 0%, #f4f7fd 42%, #e0f1fb 90%)` |
| **Dark** | `#111829` | `linear-gradient(125deg, #0d1527 0%, #111829 48%, #101b30 100%)` |

---

## 2. Core Surface & Brand Tokens

| Token | Tailwind Utility | Light Value | Light Hex | Dark Value | Dark Hex | Usage |
|---|---|---|---|---|---|---|
| `--foreground` | `text-foreground` | `219 58% 17%` | `#122343` | `229 100% 98%` | `#f4f6ff` | Primary headings, body, tabular values |
| `--muted-foreground` | `text-muted-foreground` | `220 19% 41%` | `#54617c` | `220 31% 79%` | `#b9c4da` | Subtitles, labels, metadata |
| `--card` | `bg-card` | `0 0% 100%` | `#ffffff` | `222 36% 16%` | `#1b2439` | Primary content cards, drawers, dialogs |
| `--primary` | `bg-primary` | `225 70% 45%` | `#234dc5` | `224 58% 50%` | `#365ec9` | Primary CTAs, BrandMark, active accent bar |
| `--primary-hover` | `hover:bg-primary-hover` | `225 74% 38%` | `#193da8` | `224 64% 56%` | `#446fd9` | Primary button hover |
| `--primary-text` | `text-primary-text` | `224 68% 48%` | `#2854ce` | `223 100% 79%` | `#96b3ff` | Text links, active nav/tab labels |
| `--accent` | `bg-accent` | `224 79% 95%` | `#e6ecfc` | `222 33% 26%` | `#2c3957` | Active sidebar item, soft blue tint |
| `--wash` | `bg-wash` | `223 64% 97%` | `#f2f5fc` | `222 34% 20%` | `#222c44` | Subtle table row hover, date tiles, empty inner states |
| `--border` | `border-border` | `216 40% 90%` | `#dce4f0` | `221 29% 28%` | `#33405c` | Hairline card borders & row dividers |
| `--border-strong` | `border-border-strong` | `218 28% 82%` | `#c5cedd` | `221 24% 36%` | `#455372` | Hovered selects, emphasized controls |
| `--track` | `bg-track` | `224 66% 93%` | `#e0e8fa` | `222 33% 24%` | `#293550` | Progress bar tracks, chart ring tracks |
| `--overlay` | `bg-overlay/35` | `222 67% 15%` | `#0c1b3e` | `223 58% 4%` | `#040710` | Dialog, drawer, and command palette backdrops |

---

## 3. Navy Bento Summary Tokens (`.sig-navy`)

Used exclusively on `SummaryStrip`, `.sig-bento-strip`, Dashboard `CashFlowCard`, and `ToastProvider`.

| Token | Tailwind Utility | Light Hex | Dark Hex | Usage |
|---|---|---|---|---|
| `--navy` | `bg-navy` | `#172f63` | `#162a57` | Bento summary surface |
| `--navy-foreground` | `text-navy-foreground` | `#ffffff` | `#f4f6ff` | Primary figures & titles on navy |
| `--navy-muted` | `text-navy-muted` | `#d0defb` | `#b6cbf5` | Metric labels & footnotes on navy |
| `--navy-border` | `border-navy-border` | `#405986` | `#354f85` | Vertical column dividers & toast border |
| `--navy-positive` | `text-navy-positive` | `#91f1d2` | `#91f1d2` | Income, surplus, positive gain highlights on navy |
| `--navy-critical` | `text-navy-critical` | `#ffccbd` | `#ffccbd` | Spending, deficit, over-budget, error highlights on navy |
| `--navy-soft` | `bg-navy-soft` | `#263f70` | `#253c6a` | Inner nested pills & active chart bar highlight on navy |

> **Automatic token remapping:** Inside any `.sig-navy` container, `--foreground`, `--muted-foreground`, `--border`, `--success-ink`, `--warning-ink`, and `--danger-ink` are locally remapped to the `--navy-*` tokens so shared components (`StatTile`, `Amount`, `INRDisplay`) automatically achieve AA/AAA contrast on navy without special-case props.

---

## 4. Semantic Financial Tokens

Every semantic color ships in two roles:
- **Base (`bg-success`, `stroke-danger`)** for fills, dots, icons, and chart series.
- **Ink (`text-success-ink`, `text-danger-ink`)** calibrated for ≥ 4.5:1 text contrast on `bg-card`.

| Meaning | Base Token | Ink Token | Financial Semantics |
|---|---|---|---|
| **Success** | `--success` (`#087855` light / `#43cf9f` dark) | `--success-ink` | Income, investment gains, paid instalments, on-pace budgets |
| **Warning** | `--warning` | `--warning-ink` | Normal spending / outflows (spending is not a loss) |
| **Danger** | `--danger` (`#ac3932` light / `#f26d63` dark) | `--danger-ink` | Losses, over-budget, overdue items, liabilities, destructive actions |
| **Caution** | `--caution` | `--caution-ink` | Due soon (≤ 3 days), free trials ending, Old tax regime pill |
| **Info / Brand** | `--info` (`#2854ce` light / `#96b3ff` dark) | `--info-ink` | Informational banners (`HiddenAmountsNote`), New tax regime pill |
| **Categorical Accents** | `--cyan`, `--violet`, `--pink`, `--slate` | `*-ink` | Disjoint badge & holding category tints |

---

## 5. Chart Series Palette

Defined as `--chart-1` through `--chart-12` and exposed via `CHART_PALETTE.categorical` in `frontend/src/lib/chartUtils.tsx`:

1. `--chart-1`: `#2854ce` (Signature Blue)
2. `--chart-2`: `#16a798` (Signature Teal)
3. `--chart-3`: `#8867d8` (Signature Violet)
4. `--chart-4`: `#f0a737` (Signature Amber)
5. `--chart-5`: `#db7095` (Signature Rose)
6. `--chart-6`–`--chart-12`: Extended emerald, sky, coral, teal, lime, azure, and lavender series for dense categorical charts.

---

## 6. Chip & Badge Hue-Collision Discipline

Centralized in `frontend/src/lib/chipColors.ts`:
- Standard tint pattern: `bg-{token}/[0.12] text-{token}-ink` (or via `TONE[tone]` used by `<Pill>` and `<CatChip>`).
- **Disjoint co-rendered maps:** On vehicle asset cards where `ASSET_TYPE_COLORS`, `VEHICLE_TYPE_COLORS`, and `FUEL_TYPE_COLORS` render side-by-side, hue families are kept strictly disjoint so no two adjacent chips share the same hue.

---

## 7. Theme Switching & Flash Prevention

- Managed by `ThemeContext` (`light` | `dark` | `system`, stored in `localStorage` under `'theme'`).
- An inline blocking `<script>` in `frontend/index.html` applies `.dark` to `<html>` before first paint so dark mode never flashes white on reload.
