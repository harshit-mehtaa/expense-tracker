# Motion System

**Source of truth:** `frontend/src/index.css`, `frontend/tailwind.config.ts`, `frontend/src/lib/chartUtils.tsx`

Motion in Signature communicates hierarchy, spatial origin, and state change — never decoration. Transitions are fast, calm, and strictly CSS transform/opacity/clip-path based.

---

## 1. Easing & Duration Tokens

**Standard easing curve:**
```css
--sig-ease: cubic-bezier(0.2, 0.72, 0.26, 1);
```

| Interaction | Duration | Utility / Keyframe |
|---|---|---|
| Instant feedback (buttons, focus, hover colors) | `150ms`–`160ms` | Base interactive transition on `button, a, input, select, [role="tab"]` |
| Backdrop fade-in | `160ms` | `animate-fade` (`fade-in`) |
| Popover / menu / toast entrance | `180ms` | `animate-pop` (`translateY(6px) scale(0.985) → none`) |
| Mobile bottom sheet entrance | `200ms` | `animate-lift-sheet` (`translateY(22px) → 0`) |
| Page / section arrival | `210ms` | `.sig-arrive` / `animate-arrive` (`opacity 0, translateY(6px) → 1, 0`) |
| Desktop right-side drawer entrance | `210ms` | `animate-slide` (`translateX(28px) → none`) |
| Progress / allocation horizontal fill | `300ms` | `.chart-bar-x` (`scaleX(0 → 1)`) |
| Vertical cashflow bar entrance | `320ms` | `.chart-bar-y` (`scaleY(0 → 1)`) |
| Circular budget ring & donut sweep | `380ms` | `.chart-ring-sweep`, `.chart-donut-sweep` |
| Trend line horizontal clip reveal | `400ms` | `.chart-reveal-x` (`clip-path: inset(-12px 100% … → -12px)`) |
| Recharts animated series | `420ms` | `CHART_ANIMATION = { animationDuration: 420, animationEasing: 'ease-out' }` |

---

## 2. Staggering & Fill Mode

- **Backwards fill only:** Entrance animations use `backwards` (never `forwards` on opacity) so interactive hover-dimming classes (`opacity-30`, `opacity-45`) and partial-month indicators (`opacity-55`) are never locked out by animation fill state.
- **Stagger helpers:**
  - `.sig-stagger-1` (`35ms`) and `.sig-stagger-2` (`65ms`) for dashboard sections.
  - `chartDelay(index, stepMs = 70, maxMs = 700)` in `lib/chartUtils.tsx` sets `--chart-delay` CSS custom property, capped so large charts never drag on.

---

## 3. Reduced Motion & Test Safety

### `prefers-reduced-motion: reduce`
In `index.css`, `@media (prefers-reduced-motion: reduce)` disables all custom keyframes, chart sweeps, beacon pulses, select picker transitions, and collapses global animation durations to `0.01ms` (`animation-iteration-count: 1`, `scroll-behavior: auto`).

### Recharts & jsdom Guard
`shouldAnimateCharts()` in `lib/chartUtils.tsx` returns `false` under SSR, jsdom unit tests (`/jsdom/i`), and when `prefers-reduced-motion: reduce` matches — keeping chart renders deterministic and timer-free in tests.

---

## 4. Prohibited Motion Patterns

- **No `transition-all`:** Always scope transitions to explicit properties (`transition-colors`, `transition-opacity`, `transition-[width]`, `transition-[background-color,color,box-shadow]`).
- **No `animate-pulse` on static text or numbers.**
- **No numeric count-up illusions** on rupee totals (financial figures must read truthfully immediately).
- **No animating `backdrop-filter`** or animating hundreds of individual table rows.
- **No remounting forms** to retrigger entrance animations — route transitions key strictly on `location.pathname` in `AppShell`, never on query refetches.
