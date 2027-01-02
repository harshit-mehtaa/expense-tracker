# Charts & Data Visualization

**Source of truth:** `frontend/src/lib/chartUtils.tsx`, `frontend/src/components/home/{NetWorthCard,CashFlowCard,BudgetCard}.tsx`, `frontend/src/components/investments/{MixDonut,InvestTrend}.tsx`, `frontend/src/components/budgets/BurnDown.tsx`, `frontend/src/components/reports/ReportCharts.tsx`

Financial charts follow Swiss Flat clarity: quiet dashed gridlines, zero heavy axis lines, semantic tokens that adapt automatically to Light and Dark themes, and strict privacy compliance.

---

## 1. Shared Chart Utilities (`lib/chartUtils.tsx`)

| Export | Purpose |
|---|---|
| `CHART_PALETTE` | Token-resolved series colors (`income`, `expense`, `net`, `neutral`, `categorical[0..11]`) using `hsl(var(--chart-*))` |
| `AXIS_STYLE` | `axisLine: false`, `tickLine: false`, `11.5px` `hsl(var(--muted-foreground))` ticks |
| `GRID_STYLE` | Horizontal-only dashed hairline (`strokeDasharray: '4 4'`, `hsl(var(--border))`, `vertical: false`) |
| `SERIES_STYLE` | `strokeWidth: 2.25`, `areaOpacity: 0.08` |
| `useChartGradients()` | Generates collision-free SVG `<linearGradient>` IDs when multiple Recharts instances share a page |
| `<CustomTooltip />` | Signature elevated tooltip (`bg-card border-border rounded-xl shadow-xl`), tabular values, honors `amountsHidden()` |
| `CHART_ANIMATION` | `{ animationDuration: 420, animationEasing: 'ease-out' }` |
| `shouldAnimateCharts()` | Enables Recharts animation in browsers; disables in SSR, jsdom tests, and `prefers-reduced-motion: reduce` |
| `chartDelay(i, stepMs, maxMs)` | Returns `{ '--chart-delay': '...ms' }` for subtle staggered CSS SVG entrances |

---

## 2. Core Chart Patterns

### Net Worth Trend Line (`NetWorthCard.tsx`)
- Custom responsive SVG (`viewBox="0 0 600 108"`, `preserveAspectRatio="none"`, `vectorEffect="non-scaling-stroke"`).
- Horizontal dashed gridlines at `0% / 33% / 66% / 100%`.
- Signature blue gradient fill (`hsl(var(--primary))` from `24%` top to `1.5%` bottom) with `2.5px` stroke, `chart-reveal-x` (`400ms`), and end beacon dot (`ring-[3px] ring-card`).
- Always shows at least 2 real monthly snapshots; never fabricates historical points.

### Segmented Allocation Bar + Swiss Legend (`NetWorthCard.tsx`)
- `10px` (`h-2.5`) multi-segment bar (`gap-[3px]`, `rounded-[2px]`) using `CHART_PALETTE.categorical` (`#2854ce`, `#16a798`, `#8867d8`, `#f0a737`, `#db7095`).
- Paired with hairline-divided horizontal rows (`divide-y divide-border`): color swatch + class name left, tabular value + right-aligned integer percentage right.
- Hovering either a bar segment or a row dims siblings (`opacity-30` / `opacity-45`) for effortless cross-highlighting.

### Navy Bento Cash Flow Bars (`CashFlowCard.tsx`)
- Rendered inside `.sig-navy bg-navy`.
- Paired vertical bars per FY month: mint (`bg-navy-positive`) for Income, coral (`bg-navy-critical`) for Outflow (`opacity-65` for current month-to-date).
- Each month column is a keyboard-focusable `<button aria-pressed>` with full `aria-label`; selecting a month updates the frosted navy summary pill (`aria-live="polite"`) with a `View transactions` drilldown.

### Monthly Budget Ring (`BudgetCard.tsx`)
- `136×136px` SVG ring (`strokeWidth="14"`, `strokeLinecap="round"`, `stroke-track` background).
- Uses `stroke-primary` when on pace and `stroke-danger` when over budget, plus a radial `pace-tick` line (`data-testid="pace-tick"`) marking even daily pace (`day / daysInMonth`).
- Category progress tracks below use crisp `5px` (`h-[5px]`) rounded-full bars (`chart-bar-x`).

### Allocation Donut (`MixDonut.tsx`)
- `148×148px` interactive SVG ring with geometric pointer hit-testing (`onSvgMouseMove`), `compactRupees()` center figure, and compact hairline-divided legend (`divide-y divide-border/70`) so asset class names remain legible without single-letter truncation.

### Burn-Down & Daily Spend (`BurnDown.tsx`, `DailySpendStrip.tsx`)
- `BurnDown`: cumulative spending line against budget cap line (`border-danger/70`), dashed even-pace reference, and month-end projection.
- `DailySpendStrip`: interactive 1-bar-per-day spending strip with dashed even-pace budget marker; clicking a day filters the transaction ledger below to that date.

---

## 3. Chart Accessibility & Privacy Rules

- Every SVG chart provides a meaningful `role="img"` + descriptive `aria-label` (or marks purely decorative SVGs `aria-hidden="true"` when an adjacent HTML list/table holds every exact figure).
- **Zero data distortion:** Animations only reveal the true scale (`scaleY(0→1)`, `scaleX(0→1)`, horizontal clip); never overshoot/bounce beyond true values.
- **Privacy compliance:** Axis tick labels (`tickLabel`), donut hole figures (`compactRupees`), and tooltips (`CustomTooltip`) must all check `amountsHidden()` and render `'••'` or `'₹ ••••'` when hidden.
