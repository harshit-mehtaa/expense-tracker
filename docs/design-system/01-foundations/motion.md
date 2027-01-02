# Motion System

**Source of truth:** `frontend/src/index.css`, `frontend/tailwind.config.ts`, `frontend/src/lib/chartUtils.tsx`

Motion communicates spatial origin and state transition quietly — never decoration. Continuous pulsing animations and per-row cascade spam are banned.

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
| Route arrival | `210ms` | `.sig-arrive` (`opacity 0, translateY(6px) → 1, 0`) |
| Desktop right-side drawer entrance | `210ms` | `animate-slide` (`translateX(28px) → none`) |
| Progress / allocation horizontal fill | `300ms` | `.chart-bar-x` (`scaleX(0 → 1)`) |
| Vertical cashflow bar entrance | `320ms` | `.chart-bar-y` (`scaleY(0 → 1)`) |
| Circular budget ring & donut sweep | `380ms` | `.chart-ring-sweep`, `.chart-donut-sweep` |
| Trend line horizontal clip reveal | `400ms` | `.chart-reveal-x` |
| Recharts animated series | `420ms` | `CHART_ANIMATION = { animationDuration: 420, animationEasing: 'ease-out' }` |

---

## 2. Static Endpoints & Backwards Fill

- **Zero continuous pulsing:** Chart endpoints (`NetWorthCard`, `BurnDown`) render crisp static dots (`ring-2 ring-card`) — `.chart-beacon::after` is disabled (`content: none`).
- **Backwards fill only:** Entrance animations use `backwards` (never `forwards` on opacity) so interactive hover-dimming (`opacity-30`, `opacity-45`) and partial-month indicators (`opacity-65`) stay intact.

---

## 3. Reduced Motion & Test Safety

- `@media (prefers-reduced-motion: reduce)` disables all custom keyframes, chart sweeps, select picker transitions, and collapses global animation durations to `0.01ms`.
- `shouldAnimateCharts()` in `lib/chartUtils.tsx` disables Recharts animations under SSR, jsdom tests, and `prefers-reduced-motion: reduce`.

---

## 4. Prohibited Motion Patterns

- **No `transition-all`:** Scope transitions to explicit properties (`transition-colors`, `transition-opacity`, `transition-[width]`).
- **No `animate-pulse`** on static text, numbers, or chart dots.
- **No numeric count-up illusions** on rupee totals.
- **No per-row staggered table animations** or remounting forms on background refetches.
