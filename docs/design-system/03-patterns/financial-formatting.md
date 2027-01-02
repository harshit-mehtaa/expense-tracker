# Financial Formatting & Privacy Patterns

**Source of truth:** `frontend/src/lib/indianFormat.ts`, `frontend/src/lib/dateFormat.ts`, `frontend/src/lib/financialYear.ts`, `frontend/src/contexts/HideAmountsContext.tsx`

Financial clarity and mathematical accuracy always outrank visual decoration.

---

## 1. Indian Numbering System (₹)

Never call raw `.toLocaleString()` in JSX components. Always use the shared formatters or display components:

| Context | Format | Example | Helper / Component |
|---|---|---|---|
| **Exact Ledger / Table / Tooltip** | Indian grouping + 2 decimals | `₹1,23,456.00` | `formatINR(n)` / `<INRDisplay amount={n} />` |
| **Summary Whole Rupees** | Indian grouping, whole rupees, exact paise in `title` tooltip | `₹14,26,800` | `<Amount v={n} />` / `<Rupees amount={n} />` |
| **Headline Shorthand** | Whole rupees below `₹1L`; `L` / `Cr` above `₹1L` | `₹41,360`, `₹29.40L`, `₹1.66Cr` | `formatINRHeadline(n)` / `<INRDisplay headline />` / `<Amount short />` |
| **Compact Donut / Chart Label** | `₹1.30 Cr`, `₹37.4L`, `₹82,000` | `₹33.6L` | `compactRupees(n)` |
| **CSV / ICS / Editable Inputs** | Unmasked raw numbers (never dots) | `123456.00` | `unmasked.formatINR(n)` |

### Sign & Tone Conventions
- Use a true Unicode minus (`−`, U+2212) for negative display amounts (`−₹1,284`).
- **Spending vs Loss distinction:**
  - Normal expense / outflow: `tone="out"` (`text-warning-ink`), `−₹…`
  - Income / gain / inflow: `tone="in"` (`text-success-ink`), `+₹…`
  - Over budget / investment loss / overdue / debt: `tone="over"` or `colorCode` (`text-danger-ink`)
  - Paired or one-sided transfers: muted (`text-muted-foreground`) with `<ArrowLeftRight aria-label="Transfer" />` and **no `+`/`−` sign**

---

## 2. Dates, Timezone (IST) & Financial Year

- **Display format:** Deterministic `dd/mm/yyyy` (`05/08/2026`, zero-padded) via `formatDate()` in `lib/dateFormat.ts` — never `toLocaleDateString('en-IN')`, which drops leading zeros and varies across ICU builds.
- **Audit timestamps:** `dd/mm/yyyy HH:mm` (24-hour) via `formatDateTime()`.
- **Date input values (`<input type="date">`):** Local `yyyy-mm-dd` via `toDateInputValue()` — never `.toISOString().slice(0, 10)` (shifts to yesterday between `00:00` and `05:29` IST).
- **Recurring day-of-month:** Always resolve to the next real calendar date (`formatNextOccurrence(day)`), clamping day 29–31 to the target month's length.
- **Indian Financial Year:** April 1 – March 31 (`2026-27`, displayed with en-dash as `FY 2026–27` via `fyShortLabel()`).

---

## 3. Hide Amounts Privacy Contract (`HideAmountsContext`)

Toggled from `TopUtilityBar`'s eye button (`HideAmountsToggle`):
1. Sets the module switch in `lib/indianFormat.ts` (`setAmountsHidden(true)`) and persists to `localStorage`.
2. `AppShell` keys `<Outlet key={hidden ? 'amounts-hidden' : 'amounts-shown'} />` so every visible figure redraws as `₹ ••••` (or `••` on chart ticks) immediately while keyboard focus remains on the eye button.
3. **Percentages and labels stay visible** so the UI remains structural and scannable during screen-sharing.
4. **Tooltips (`title={formatINR(v)}` and `CustomTooltip`) must also mask** — no real rupee digits may leak into DOM attributes.
5. **Home banner:** `HiddenAmountsNote` renders an informational `role="status"` note explaining that amounts are hidden while forms still show real values.
6. **Exports & forms:** CSV exports, calendar downloads, and editable `<input>` fields use `unmasked.*` so users never corrupt data or export dots.
