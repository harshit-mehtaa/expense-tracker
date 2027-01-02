# Accessibility (WCAG 2.2 AA)

**Source of truth:** `frontend/src/index.css`, `frontend/src/hooks/useModal.tsx`, `frontend/src/components/layout/AppShell.tsx`, `frontend/src/components/shared/{PageTabs,Field,Dialog,SlideOver}.tsx`

Accessibility is enforced as a baseline product invariant, not an afterthought.

---

## 1. Landmarks & Skip Navigation

- `AppShell` provides a visually hidden **Skip to content** link (`focus:not-sr-only`) that focuses `<main id="main" tabIndex={-1}>`.
- Navigation landmarks are explicitly named: `<aside aria-label="Sidebar">`, `<nav aria-label="Main">`, `<nav aria-label="Phone navigation">`, and grouped `<ul>` lists wired via `aria-labelledby`.
- Every page renders exactly one `<h1>` inside `<header data-page-header="">` and sets `document.title`.

---

## 2. Keyboard Navigation & Focus Management

| Pattern | Implementation |
|---|---|
| **Visible focus ring** | Global `:focus-visible { outline: 2px solid hsl(var(--primary-text)); outline-offset: 2px; }`; inputs use `focus:border-primary focus:ring-4 focus:ring-primary/15` |
| **Modals & drawers** | `useModal` / `ModalScope` traps `Tab`/`Shift+Tab`, closes on `Escape`, locks body scroll, focuses `[data-autofocus]` or first focusable control on open, and restores focus to the trigger on close |
| **Contextual tabs** | `PageTabs` implements the WAI-ARIA Tabs pattern: roving `tabIndex`, `ArrowLeft`/`ArrowRight` (wrapping), `Home`/`End`, and `aria-controls`/`aria-labelledby` panel wiring |
| **Member switcher** | `MemberSwitch` implements `aria-haspopup="listbox"`, `aria-expanded`, `role="option"`, `aria-selected`, `ArrowUp`/`ArrowDown`, `Enter`/`Space`, `Escape`, and outside dismiss via `useOutsideDismiss` |
| **Global search** | `⌘K` / `Ctrl+K` opens `CommandPalette`; `Escape` dismisses and restores focus |

---

## 3. Color Contrast & Non-Color Semantics

- **Contrast targets:** All primary text (`#122343` on `#ffffff`, `#f4f6ff` on `#1b2439`, `#ffffff` / `#91f1d2` / `#ffccbd` on `#172f63`) and `-ink` semantic shades meet or exceed WCAG 2.2 AA (`≥ 4.5:1` normal text, `≥ 3:1` large text & UI borders).
- **Never color-only:**
  - Income vs expense vs loss: paired with `+` / `−` signs, `ArrowUpRight` / `ArrowDownRight` icons, or explicit labels.
  - Transfers: paired with `<ArrowLeftRight aria-label="Transfer" />`.
  - Budget status: paired with `<Check /> On pace` or `<AlertTriangle /> Ahead of pace` pills and explicit over-budget rupee amounts.
  - Form validation: paired with `<p id="${id}-error" role="alert">` and `aria-invalid="true"`.

---

## 4. Screen-Reader Live Regions & Hidden Decorative Chrome

- Validation errors and card load errors use `role="alert"`.
- Live preview asides (`Dialog preview`), Cash Flow selected-month summary, and `HiddenAmountsNote` use `aria-live="polite"` or `role="status"`.
- All decorative Lucide icons, progress tracks, sparklines with adjacent data lists, and `MemberAvatar` initials carry `aria-hidden="true"`.
- Icon-only buttons (`IconButton`, phone `HeaderAction`, drawer Close) always supply an explicit `aria-label`.

---

## 5. Touch Targets, Reduced Motion & Print

- **Touch targets:** Interactive controls on mobile use `min-h-11` (`44px`) and icon buttons use `44×44px` (`h-11 w-11 sm:h-10 sm:w-10`).
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` disables all transitions, animations, and Recharts animations (`shouldAnimateCharts()`).
- **Print (`@media print` in `index.css`):** Hides sidebar, phone tab bar, page header controls, and animations while preserving `<header data-page-header>` title + subtitle on a clean white background for CA-ready ITR-2 and statement printouts.
