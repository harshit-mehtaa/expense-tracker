# Overlays, Drawers & Feedback

**Source of truth:** `frontend/src/components/shared/{Dialog,SlideOver,CommandPalette,RemindersBell,EmptyState,ErrorState,LoadingSpinner,DeleteHoldingDialog}.tsx`, `frontend/src/components/tax/parts.tsx`, `frontend/src/contexts/ToastContext.tsx`, `frontend/src/hooks/useModal.tsx`

---

## 1. Shared Modal Accessibility Contract (`useModal` & `ModalScope`)

Every overlay (`Dialog`, `SlideOver`, `TaxDialog`, `CommandPalette`, mobile navigation drawer) enforces identical behavior via `hooks/useModal.tsx`:
1. Renders via `createPortal(..., document.body)` so parent `space-y-*` margins or CSS transforms cannot offset it.
2. Locks background body scrolling while open.
3. Moves initial focus to `[data-autofocus]` if present, else the first focusable field, else the Close button.
4. Traps `Tab` / `Shift+Tab` inside the dialog.
5. Closes on `Escape` and backdrop click (never on interior clicks).
6. Restores focus to the triggering element on close.

### Backdrop Standard
All overlays — including `Dialog`, `SlideOver`, `TaxDialog`, `CommandPalette`, and inline page modals — use Signature's restrained frosted backdrop:
```
bg-overlay/35 backdrop-blur-[5px] animate-fade
```

---

## 2. `Dialog` — Adaptive Drawer vs Centered Modal (`components/shared/Dialog.tsx`)

`Dialog` automatically selects the right Signature presentation based on workflow complexity:

| Presentation | Trigger Condition | Desktop (`sm+`) | Mobile (`< sm`) |
|---|---|---|---|
| **Right-Side Drawer** | `onSubmit` provided AND `size !== 'wide'` (`md`: `560px`, `lg`: `760px`) | Full-height right drawer (`h-dvh rounded-l-[20px] animate-slide`) with sticky frosted header & sticky footer | Bottom sheet (`rounded-t-[20px] max-h-[94dvh] animate-lift-sheet`) with safe-area footer |
| **Wide Split Modal** | `size="wide"` (`940px`, usually with `preview` aside) | Centered `rounded-[18px] animate-pop` with form left + `340px` `aria-live="polite"` Live preview right | Bottom sheet with Live preview stacked below form |
| **Centered Confirmation / Info** | No `onSubmit` (e.g., `DeleteHoldingDialog`, confirmations) | Centered `rounded-[18px] animate-pop` (`sm:max-w-[560px]`) | Bottom sheet (`rounded-t-[20px]`) |

### `Preview` Primitives (`components/shared/Preview.tsx`)
Used inside `Dialog` `preview` asides (always derived from loaded data or server preview endpoints — never re-implementing backend financial math):
- `<PreviewBlock title="..." />`
- `<ChangeRow label="..." from={a} to={b} over={...} />`
- `<BigFigure label="..." sub="...">...</BigFigure>`
- `<StackBar before={...} add={...} total={...} />`
- `<Note tone="..." />`

---

## 3. `SlideOver` (`components/shared/SlideOver.tsx`)

Dedicated right-hand detail & quick-edit drawer (e.g., `TransactionDetailPane`):
- `max-w-[540px]` full-height right panel on desktop (`sm:rounded-l-[20px] sm:animate-slide`), `rounded-t-[20px] max-h-[94dvh] animate-lift-sheet` bottom sheet on mobile.
- Sticky frosted header (`title`, optional `sub`, 44×44 Close button), scrollable body, optional sticky `footer` with safe-area bottom padding.

---

## 4. Popovers & Command Palette

- **`CommandPalette` (`⌘K` / `Ctrl+K`):** Centered `max-w-lg rounded-[18px] shadow-dialog` quick search across transactions plus natural-language quick-add parser (e.g., `"450 swiggy dinner"`, `"+45000 freelance"`).
- **`RemindersBell`:** `TopUtilityBar` icon button (`h-11 w-11 sm:h-9 sm:w-9`) with `#214dc1` (`bg-primary`) count badge for overdue + next-7-day outflows; opens a responsive `rounded-[17px] shadow-pop` popover (`fixed inset-x-4 top-[56px]` on mobile, `sm:absolute sm:right-0 sm:w-[380px]` on desktop) listing up to 6 items + `Open Reminders` link.

---

## 5. Feedback States

### Toasts (`ToastProvider` in `contexts/ToastContext.tsx`)
- Rendered in Signature deep navy (`sig-navy border border-navy-border rounded-[12px] shadow-pop`) at bottom-center (`bottom-6` desktop, above `PhoneTabBar` on mobile).
- Icons use semantic tokens remapped on navy: mint check (`default`/`success`), coral warning triangle (`error`), warm amber triangle (`warning`).
- Capped at 5 simultaneous toasts; errors persist for `6000ms` (standard `3200ms`). Automatically listens to `window` `'api:error'` events from `lib/api.ts`.

### Empty States (`EmptyState.tsx`)
- Centered tinted `56×56px` rounded-2xl Lucide icon tile (`tone="primary|success|danger|caution"`), `22px` semibold title, max `440px` one-sentence description, and primary CTA button.
- Pass `card` when occupying a standalone page/panel; omit `card` inside an existing card (renders on soft `bg-wash/70`).

### Error States (`ErrorState.tsx`, `CardError`, `ErrorBoundary`)
- **Full-section failure:** `<ErrorState title="..." onRetry={...} />` (`role="alert"`, `border-danger/35 bg-danger/[0.08] rounded-[17px] shadow-card`).
- **Inline card failure:** `<CardError message="..." onRetry={...} />` — always shown instead of misleading `₹0` or empty-state copy when a query fails.
- **Unexpected render crash:** `<ErrorBoundary pageHeader resetKey={...}>` isolates failures to the active route/tab while keeping the shell interactive.

### Loading States (`LoadingSpinner.tsx`, `HomeLoading.tsx`)
- Use `<PageLoader />` (`role="status" aria-label="Loading..."`) for initial route hydration.
- When switching Financial Year on an already loaded view, keep previous FY data visible via `keepPreviousFYOf(viewUserId)` with `aria-busy="true"` and `opacity-50` so controls never unmount or lose focus.
