# Contributing & Quality Gates

How to extend the Signature Design System without introducing drift, regressions, or visual slop.

---

## 1. Adding or Updating Design Tokens

1. **Edit `frontend/src/index.css` first** (always define both `:root` light and `.dark` dark HSL channel values — and check whether `.sig-navy` needs a local override).
2. **Expose in `frontend/tailwind.config.ts`** only if Tailwind utilities (`bg-*`, `text-*`, `shadow-*`, `animate-*`) need the token.
3. **Document in `docs/design-system/01-foundations/`** in the same change so the Markdown design system never drifts from CSS.
4. **Never hardcode raw hex colors** inside `.tsx` components (except dynamic user-chosen category/member `colorTag` values passed through `softAvatarStyle`).

---

## 2. Adding or Modifying Shared Components

1. Check `frontend/src/components/shared/` and `frontend/src/components/ui/` first to reuse existing primitives (`Dialog`, `SlideOver`, `SummaryStrip`, `StatTile`, `Card`, `Field`, `PageTabs`, `MRow`, `EmptyState`, `ErrorState`).
2. Keep presentation decoupled from business logic and API calls — never duplicate backend financial calculations in UI components.
3. Add or update unit tests under `frontend/src/__tests__/components/` covering interactive states, keyboard/ARIA behavior, and `HideAmountsContext` masking where applicable.
4. Update the relevant page under `docs/design-system/02-components/`.

---

## 3. UI Hygiene ("Unslop") Checklist

Before shipping any frontend change, verify:
- [ ] Preserves the Signature palette (no arbitrary stray gradients, neon glows, or off-palette grays).
- [ ] Card and dialog shells stay unified (`rounded-[17px]` cards, `rounded-[18px]` modals, `rounded-[20px]` drawers/sheets, `rounded-[14px]` navy summary strips).
- [ ] Uses Lucide icons (`18px` nav/header scale, `strokeWidth={1.8}`) — zero UI chrome emojis.
- [ ] No `uppercase tracking-wide` on general UI labels (reserved strictly for Sidebar group headings).
- [ ] No decorative `italic`, no `animate-pulse` on static text, no `transition-all`.
- [ ] Works cleanly in **both Light and Dark mode** without hardcoded `dark:` hacks.
- [ ] Respects `prefers-reduced-motion: reduce` and `HideAmountsToggle`.

---

## 4. Mandatory Automated Verification Gates

Run the full CI gate locally before considering any UI change done:

```sh
cd frontend
npm run lint              # ESLint (--max-warnings 0); enforces react-hooks/rules-of-hooks
npx tsc --noEmit          # Production TypeScript check
npm run typecheck:tests   # Test TypeScript check
npm run build             # Production Vite bundle check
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
- Interactive states: keyboard focus ring, `Escape` dismissal, `Hide amounts` privacy toggle, and `prefers-reduced-motion: reduce`.
