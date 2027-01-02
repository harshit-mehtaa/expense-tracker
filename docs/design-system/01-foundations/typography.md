# Typography

**Source of truth:** `frontend/index.html`, `frontend/tailwind.config.ts`, `frontend/src/index.css`

Signature uses **Inter Variable** across both UI copy and financial numerals, pairing tight geometric headings with crisp tabular alignment.

---

## 1. Font Stack

Loaded in `frontend/index.html`:
```html
<link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..700&display=swap" rel="stylesheet" />
```

Mapped in `tailwind.config.ts`:
- `font-sans`: `["Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif]`
- `font-display`: `["Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif]`

Both `font-sans` and `font-display` resolve to Inter so display headings and tabular financial figures share identical optical metrics.

---

## 2. Tabular Numerals (Mandatory)

`font-variant-numeric: tabular-nums` is set globally on `body` in `index.css` and reinforced with `tabular-nums` on figure components (`StatTile`, `SummaryStrip`, `Amount`, `Rupees`, `INRDisplay`, `AmountInput`).

All money columns, percentages, dates (`dd/mm/yyyy`), and KPI rows align vertically by digit width.

---

## 3. Type Scale & Hierarchy

| Role | Size | Weight | Tracking | Line Height | CSS / Utility |
|---|---|---|---|---|---|
| **Hero Financial Figure** (Net worth) | `36px` / `46px` (`sm+`) | `600` | `-0.045em` | `1.0` | `font-display text-[36px] sm:text-[46px] font-semibold leading-none tracking-[-0.045em]` |
| **Page Title** (`<h1>` in `PageHeader`) | `24px` / `29px` (`sm+`) | `600` | `-0.03em` | `1.15` | `font-display text-[24px] sm:text-[29px] font-semibold leading-tight tracking-[-0.03em]` |
| **Bento Summary Value** (`SummaryStrip` / `StatTile`) | `18px`–`22px` | `600` | `-0.025em` to `-0.03em` | `1.2` | `font-display text-[18px] sm:text-[22px] font-semibold tracking-[-0.03em]` |
| **Dialog / Drawer Title** (`<h2>`) | `21px` | `600` | `-0.02em` | `1.2` | `font-display text-[21px] font-semibold tracking-[-0.02em]` |
| **Section / Card Heading** (`CardHead`, `SectionHead`) | `18px`–`19px` | `600` | `-0.015em` | `1.25` | `.card-title` (`font-display text-[18px] font-semibold tracking-[-0.015em]`) |
| **Body & Table Cells** | `14px` | `400` / `500` | `0` | `1.5` | `body` default (`14px/1.5`) |
| **Controls, Tabs & Buttons** | `13.5px`–`14px` | `600` | `0` | `1.25` | `text-[14px] font-semibold` |
| **Supporting Labels & Subtitles** | `12.5px`–`13.5px` | `400` / `500` | `0` | `1.35` | `text-[13px] text-muted-foreground` |
| **Table Column Headers** | `12px` | `500` | `0` | `1.3` | `text-[12px] font-medium text-muted-foreground` |
| **Sidebar Group Micro-Labels** | `11px` | `600` | `+0.07em` | `1.2` | `text-[11px] font-semibold uppercase tracking-[0.07em] text-muted-foreground` |

---

## 4. Typographic Guardrails

- **No uppercase on general labels or card titles:** Reserve `uppercase tracking-[0.07em]` strictly for Sidebar navigation group headers (`MONEY`, `WEALTH`, `PROTECTION & DEBT`, `PLANNING`).
- **No decorative italics** on UI labels, notes, or empty states.
- **No `font-extrabold` / `font-black`:** Discipline weights to `400` (body), `500` (labels, links), `600` (headings, buttons, primary figures), and `700` only for tiny high-emphasis counters (e.g., bell badge).
- **Mobile form inputs:** Keep form controls at comfortable sizing (`14.5px` desktop, `16px` on small screens where zoom prevention applies) with `min-h-11` (`44px`) touch targets.
