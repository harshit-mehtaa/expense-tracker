# Contributing & Quality Gates

How to extend the Signature (`blend`) Design System without introducing drift, regressions, or visual clutter.

---

## 1. Adding or Updating Design Tokens

1. **Edit `frontend/src/index.css` first** (always define both `:root` light and `.dark` dark HSL channel values).
2. **Expose in `frontend/tailwind.config.ts`** only if Tailwind utilities (`bg-*`, `text-*`, `shadow-*`, `animate-*`) need the token.
3. **Update `docs/design-system/01-foundations/`** in the same change so the Markdown design system never drifts from CSS.
4. **Never hardcode raw hex colors** inside `.tsx` components (except dynamic user-chosen category/member `colorTag` values passed through `softAvatarStyle`, `NetWorthCard`'s documented subtle light hero gradient, and `#527bd4`/`#6c93e8` on-budget envelope bars).

---

## 2. Adding or Modifying Shared Components

1. Check `frontend/src/components/shared/` and `frontend/src/components/ui/` first to reuse existing primitives (`Dialog`, `SlideOver`, `SummaryStrip`, `StatTile`, `BrandLogoBadge`, `Card`, `Field`, `PageTabs`, `MRow`, `EmptyState`, `ErrorState`).
2. Keep presentation decoupled from business logic and API calls — never duplicate backend financial calculations in UI components.
3. Add or update unit tests under `frontend/src/__tests__/components/` covering interactive states, keyboard/ARIA behavior, and `HideAmountsContext` masking where applicable.
4. Update the relevant page under `docs/design-system/02-components/`.

---

## 3. Signature (`blend`) UI Hygiene Checklist

Before shipping any frontend change, verify:
- [ ] Atmospheric blue gradient canvas in light mode (`#e5edfc → #f6f8fc → #ebf4fd`) and flat `#111829` slate in dark mode (`html.dark { background: #111829 }`).
- [ ] Unified `17px` `[data-card]` cards with soft `shadow-card` in light mode and `shadow-none` in dark mode.
- [ ] Soft `#eff4fc` wash KPI strips (`bg-wash border border-border rounded-[12px]`) on module pages; Deep Navy `#152f60` reserved for Home's `CashFlowCard` anchor and floating toasts.
- [ ] Sentence-case navigation & headings — zero `uppercase tracking-wide` in UI chrome.
- [ ] Frosted glass `Sidebar` rail (`32px` solid blue `₹` `BrandMark`, `#dce8ff` active pill, zero left stripe) and frosted pill `PageTabs` with white elevated active pill.
- [ ] High-resolution local brand logos only (vector SVGs or `>= 200px` PNGs, zero blurry 16px/32px favicons, zero external CDN requests).
- [ ] Uses Lucide icons (`18px` nav/header scale, `strokeWidth={1.8}`) — zero UI chrome emojis.
- [ ] Zero decorative `italic`, zero `animate-pulse` / pulsing chart beacons, zero `transition-all`.
- [ ] Works cleanly in **both Light and Dark mode** and respects `prefers-reduced-motion: reduce` and `HideAmountsToggle`.

---

## 4. Mandatory Automated Verification Gates

Run the full CI gate locally before considering any UI change done:

```sh
cd frontend
npm run lint              # ESLint (--max-warnings 0); enforces react-hooks/rules-of-hooks
npx tsc --noEmit          # Production TypeScript check
npm run typecheck:tests   # Test TypeScript check
VITE_DEMO_MODE=true npm run build  # Production + Vercel Demo Mode bundle check
npm run test:coverage     # Vitest + per-directory & per-file CI coverage gates
```

> **Coverage thresholds (`frontend/vite.config.ts`):** `api/lib/hooks` 95%, `contexts` 95%, `components` 88%, every page file individually gated at 30/30/15/30, and project-wide floor 81/80/65/81. A new untested component or page will fail CI by name.

---

## 5. Visual & Responsive QA (Demo Mode)

Inspect UI changes live in standalone static Demo Mode (zero backend or DB required):

```sh
cd frontend && VITE_DEMO_MODE=true npm run dev
```

Verify in Chromium:
- Light and Dark mode across affected routes.
- Desktop (`1440×900`, `1280×800`), Tablet (`768×1024`), and Mobile (`390×844`, `375×812`) with zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`).
- Zero console errors, zero failed network requests, zero external image requests (`/brands/*` local with `naturalWidth > 0`).
- Interactive states: keyboard focus ring, `Escape` dismissal, `Hide amounts` privacy toggle, and `prefers-reduced-motion: reduce`.
