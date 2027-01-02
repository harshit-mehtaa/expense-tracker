# Charts & Data Visualization

**Source of truth:** `frontend/src/lib/chartUtils.tsx`, `frontend/src/components/home/{NetWorthCard,CashFlowCard,BudgetCard}.tsx`, `frontend/src/components/investments/{MixDonut,InvestTrend}.tsx`, `frontend/src/components/budgets/BurnDown.tsx`, `frontend/src/components/reports/ReportCharts.tsx`

Charts follow Signature (`blend`) discipline: smooth bezier trends, calm categorical palettes, Deep Navy high-contrast cash-flow bars, static endpoints (zero pulsing beacons), quiet dashed horizontal gridlines, and strict privacy masking.

---

## 1. Shared Chart Utilities (`lib/chartUtils.tsx`)

| Export | Purpose |
|---|---|
| `CHART_PALETTE` | Token-resolved series colors (`#275bc9`, `#59938b`, `#7992b9`, `#b69560`, `#817591`…) using `hsl(var(--chart-*))` |
| `AXIS_STYLE` | `axisLine: false`, `tickLine: false`, `11.5px` `hsl(var(--muted-foreground))` ticks |
| `GRID_STYLE` | Horizontal-only dashed hairline (`strokeDasharray: '4 4'`, `hsl(var(--border))`, `vertical: false`) |
| `SERIES_STYLE` | `strokeWidth: 2.25`, `areaOpacity: 0.08` |
| `useChartGradients()` | Generates collision-free SVG `<linearGradient>` IDs when multiple Recharts instances share a page |
| `<CustomTooltip />` | Elevated tooltip (`bg-card border-border rounded-xl shadow-xl`), tabular values, honors `amountsHidden()` |
| `CHART_ANIMATION` | `{ animationDuration: 420, animationEasing: 'ease-out' }` |
| `shouldAnimateCharts()` | Enables Recharts animation in browsers; disables in SSR, jsdom tests, and `prefers-reduced-motion: reduce` |
| `chartDelay(i, stepMs, maxMs)` | Returns `{ '--chart-delay': '...ms' }` for subtle staggered CSS SVG entrances |

---

## 2. Core Chart Patterns

### Smooth Cubic Bezier Net Worth Trend (`NetWorthCard.tsx`)
- Responsive SVG (`viewBox="0 0 600 160"`, `preserveAspectRatio="none"`, `vectorEffect="non-scaling-stroke"`).
- `computeTrendAxis()` computes 5 clean rounded Y-axis ticks (handling empty, flat, zero, and negative ranges safely) alongside dashed horizontal gridlines.
- Smooth cubic bezier `<path>` with `3px` stroke (`#214dc1` light / `#365ec9` dark), rich blue area gradient (`stopOpacity="0.25"` → `0.015`, collision-free `useId()`), and `chart-reveal-x` applied strictly on `<svg>` (never SVG child `<path>`).
- Vertical dashed **`Apr · FY YY–YY`** marker whenever an April boundary appears after the first point.
- Sibling keyboard-focusable / hoverable point buttons (outside `<svg role="img">`) move the indicator dot and show a high-contrast `bg-foreground text-background` tooltip. Masks completely (`"Amounts hidden"`) when `HideAmountsContext` is active.

### Segmented Allocation Bar + Swiss Legend (`NetWorthCard.tsx`)
- `10px` (`h-2.5`) multi-segment bar (`gap-[3px]`, `rounded-[2px]`) in the 5-color Signature palette (`#275bc9`, `#59938b`, `#7992b9`, `#b69560`, `#817591`).
- Hairline-divided horizontal rows (`divide-y divide-border`): color swatch + class name left, tabular value + right-aligned integer percentage right.
- Hover cross-highlighting dims siblings (`opacity-30` / `opacity-45`).

### Deep Navy Bento Cash Flow Bars (`CashFlowCard.tsx`)
- Deep Navy `.sig-navy` anchor panel (`#152f60` light / `#15284c` dark with `#405982` hairline dividers on `In this FY` | `Out this FY` | `Kept`).
- Paired vertical bars per FY month using high-contrast mint (`bg-navy-positive`, `#8feac5`) for Income and soft coral-peach (`bg-navy-critical`, `#ffc4b6`) for Outflow (`opacity-65` for current month-to-date).
- Keyboard-focusable month columns (`aria-pressed`) updating a `bg-navy-soft/80` month-detail panel (`aria-live="polite"`) with a `View transactions` drilldown.

### Monthly Budget Ring & Signature Blue Bars (`BudgetCard.tsx`)
- `136×136px` SVG ring (`strokeWidth="14"`, `strokeLinecap="round"`, `stroke-primary` on pace, `stroke-danger` when over budget) plus radial `pace-tick` line.
- Category progress tracks use `5px` (`h-[5px]`) rounded-full bars filled in Signature blue (**`#527bd4` light / `#6c93e8` dark**) for on-budget envelopes and **`bg-danger` (`#ac3932`)** when over budget.

### Allocation Donut (`MixDonut.tsx`)
- `148×148px` interactive SVG ring with geometric pointer hit-testing (`onSvgMouseMove`), `compactRupees()` center figure, and compact hairline-divided legend (`divide-y divide-border/70`) so asset class labels stay readable without truncation.

### Burn-Down & Daily Spend (`BurnDown.tsx`, `DailySpendStrip.tsx`)
- `BurnDown`: cumulative spending line against budget cap (`border-danger/70`), dashed even-pace reference, and month-end projection.
- `DailySpendStrip`: interactive 1-bar-per-day spending strip with dashed even-pace budget marker; clicking a day filters the transaction ledger below to that date.

---

## 3. Chart Accessibility & Privacy Rules

- Every SVG chart provides a meaningful `role="img"` + descriptive `aria-label` on `<svg>` (never wrapping interactive `<button>` controls inside `role="img"`).
- **Zero data distortion:** Animations reveal only the true scale (`scaleY(0→1)`, `scaleX(0→1)`, horizontal clip on `<svg>`); never overshoot/bounce.
- **Privacy compliance:** Axis tick labels (`tickLabel`), `NetWorthTrendLine`, donut hole figures (`compactRupees`), and tooltips (`CustomTooltip`) honor `HideAmountsContext` / `amountsHidden()` so zero real digits survive in DOM text or `innerHTML`.
