# Typography

**Source of truth:** `frontend/index.html`, `frontend/tailwind.config.ts`, `frontend/src/index.css`

Signature uses **Inter Variable** across UI copy and financial numerals, pairing crisp geometric headings with strict tabular alignment.

---

## 1. Font Stack

Loaded in `frontend/index.html`:
```html
<link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..700&display=swap" rel="stylesheet" />
```

Both `font-sans` and `font-display` resolve to `"Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`.

---

## 2. Tabular Numerals (Mandatory)

`font-variant-numeric: tabular-nums` is set globally on `body` in `index.css` and reinforced with `tabular-nums` on figure components (`StatTile`, `SummaryStrip`, `Amount`, `Rupees`, `INRDisplay`, `AmountInput`).

---

## 3. Type Scale & Hierarchy

| Role | Size | Weight | Tracking | Line Height | CSS / Utility |
|---|---|---|---|---|---|
| **Hero Financial Figure** (Net worth) | `36px` / `46px` (`sm+`) | `600` | `-0.045em` | `1.0` | `font-display text-[36px] sm:text-[46px] font-semibold leading-none tracking-[-0.045em]` |
| **Page Title** (`<h1>` in `PageHeader`) | `23px` / `28px` (`sm+`) | `600` | `-0.03em` | `1.15` | `font-display text-[23px] sm:text-[28px] font-semibold leading-tight tracking-[-0.03em]` |
| **Summary Strip Value** (`SummaryStrip` / `StatTile`) | `18px`–`22px` | `600` | `-0.025em` | `1.2` | `font-display text-[18px] sm:text-[21px] font-semibold tracking-[-0.025em]` |
| **Dialog / Drawer Title** (`<h2>`) | `21px` | `600` | `-0.02em` | `1.2` | `font-display text-[21px] font-semibold tracking-[-0.02em]` |
| **Section / Card Heading** (`CardHead`, `SectionHead`) | `17px`–`19px` | `600` | `-0.015em` | `1.25` | `.card-title` (`font-display text-[18px] font-semibold tracking-[-0.015em]`) |
| **Body & Table Cells** | `14px` | `400` / `500` | `0` | `1.5` | `body` default (`14px/1.5`) |
| **Controls, Tabs & Buttons** | `13.5px`–`14px` | `600` | `0` | `1.25` | `text-[14px] font-semibold` |
| **Supporting Labels & Subtitles** | `12.5px`–`13.5px` | `400` / `500` | `0` | `1.35` | `text-[13px] text-muted-foreground` |
| **Sidebar Group Headings & Table Headers** | `12px` | `500` | `0` | `1.3` | `text-[12px] font-medium text-muted-foreground` (sentence case) |

---

## 4. Typographic Guardrails (Unslop)

- **Zero `uppercase tracking-wide` anywhere in UI chrome** — including Sidebar group headings (`Money`, `Wealth`, `Protection & debt`, `Planning`), table headers, card labels, and pills. Always use sentence case.
- **Zero decorative italics** on UI labels, notes, or empty states.
- **Disciplined weights:** `400` (body), `500` (labels, links, nav items), `600` (headings, buttons, primary figures). Avoid `700+` except tiny badge counters.
- **Mobile inputs:** Keep touch targets at `min-h-11` (`44px`).
