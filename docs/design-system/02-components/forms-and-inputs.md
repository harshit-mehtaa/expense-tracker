# Forms & Input Controls

**Source of truth:** `frontend/src/components/ui/{button,input,label}.tsx`, `frontend/src/components/shared/{Field,Segmented,Controls}.tsx`, `frontend/src/index.css`

All form controls follow a `44px` (`h-11`) touch-friendly height on mobile (`40px` `h-10` on desktop buttons where compact), hairline `border-border`, `rounded-xl` geometry, and soft blue focus rings (`focus:border-primary focus:ring-4 focus:ring-primary/15`).

---

## 1. Buttons (`components/ui/button.tsx`)

| Component / Variant | Visual Treatment | Usage |
|---|---|---|
| `<Button variant="default">` | Solid `#214dc1` (`bg-primary`), hover `#193da8`, subtle shadow, `active:translate-y-[0.5px]` | Single primary CTA per header, dialog footer, or empty state |
| `<Button variant="outline">` / `"secondary"` | Crisp `bg-card border-border`, hover `border-primary/40 bg-accent/60` | Cancel, Export, secondary toolbar actions |
| `<Button variant="destructive">` | Solid `#ac3932` (`bg-destructive`) | Confirmed delete / irreversible actions |
| `<Button variant="ghost">` | Transparent, hover `bg-accent/70` | Row actions, close icons, subtle inline controls |
| `<Button variant="link">` | `text-primary-text hover:underline` | Card heading links (`View all`, `See accounts`) |
| `<IconButton label="...">` | Square `44px` (`sm:40px`) bordered button with `aria-label` + `title` | Header tools (`RemindersBell`, `ThemeToggle`, `HideAmountsToggle`), row menus |
| `<SmallButton tone="brand?">` | Compact `36px` (`h-9`) rounded-lg button | Inline card actions (`Edit`, `Record payment`) |

Sizes: `default` (`h-11 sm:h-10 px-4`), `sm` (`h-9 px-3 text-[13px]`), `lg` (`h-11 px-5`), `icon` (`h-11 w-11 sm:h-10 sm:w-10`).

---

## 2. Fields, Text Inputs & Currency Inputs

**Files:** `components/shared/Field.tsx`, `components/ui/input.tsx`

### `<Field>` Wrapper
Standard labelled form control with automatic screen-reader wiring:
```tsx
<Field id="loan-emi" label="Monthly EMI" required hint="Rounded to the nearest rupee" error={errors.emi}>
  <AmountInput id="loan-emi" value={emi} onChange={...} invalid={!!errors.emi} aria-describedby={errors.emi ? 'loan-emi-error' : 'loan-emi-hint'} />
</Field>
```
- `required` appends an accessible visual red asterisk (`aria-hidden="true"`).
- `optional` appends muted `(optional)`.
- `error` renders `<p id="${id}-error" role="alert" className="text-[12px] text-danger-ink">`.

### `FIELD` Class Constant & `<Input />`
Shared `44px` input class: `h-11 w-full rounded-xl border border-border bg-card px-3.5 text-[14.5px]`, `aria-[invalid=true]:border-danger`, `disabled:opacity-60`.

### `<AmountInput />`
Rupee-prefixed numeric input (`inputMode="decimal"`, `autoComplete="off"`, `tabular-nums`):
- **Default:** `44px` height with leading `₹` glyph (`pl-8`).
- **`big` variant:** `64px` (`h-16`) hero amount box (`text-[30px] font-semibold`) for amount-first forms like `AddTransactionModal`.

---

## 3. Native `<select>` Enhancement (`index.css`)

All native `<select:not([multiple])>` elements receive progressive enhancement automatically:
- Custom SVG chevron + dark-mode option surface colors on all browsers.
- On Chromium 135+, `@supports (appearance: base-select)` upgrades dropdown popups into floating rounded Signature popovers (`rounded-2xl`, `shadow-pop`, animated chevron rotation, checked tint).
- Custom selects with an explicit Lucide `<ChevronDown>` (such as `FYSelect` and `MemberScopeSelect`) add `.appearance-none` to prevent duplicate chevrons.

---

## 4. Choice & Range Controls (`Segmented.tsx`, `Controls.tsx`)

| Component | ARIA Pattern | Visual Form | Use Case |
|---|---|---|---|
| `<Segmented />` | `role="group"` + `aria-pressed` | Recessed muted pill (`bg-muted p-1 rounded-xl`) with raised active card button | Mutually exclusive 2–4 modes (`Expense / Income / Transfer`, `Prepayment / Rate change`) |
| `<ChipGroup />` | `role="radiogroup"` + `role="radio"` | Wrapping rounded-full chips, active `border-primary bg-primary/10 text-primary-text` | Category/filter chips, quick selections |
| `<PersonPicker />` | `role="radiogroup"` + `role="radio"` | Avatar-led rounded-full chips | Selecting record owner / co-borrower |
| `<Toggle />` | `role="switch"` + `aria-checked` | `48×28px` pill switch (`bg-primary` on, `bg-track` off) | Boolean settings |
| `<Slider />` | `<input type="range" aria-valuetext>` | Filled brand-blue track (`h-2`) with bordered white thumb (`.range`) | Interactive loan prepayment & rate-change simulators |
| `<Checkbox />` | Native `<input type="checkbox">` | `20×20px` rounded checkbox accented with `hsl(var(--primary))` | Multi-select bulk ledger rows, form flags |

---

## 5. Form UX & Validation Contract

- **Schema validation:** Use `react-hook-form` + `zod` (or controlled `useState` + computed `errors` + `submitted` in `Dialog` forms) with inline `<p role="alert">` messages.
- **Duplicate submit protection:** Disable the primary submit button while `mutation.isPending` and reflect state (`Saving…`).
- **Preserve input on error:** Recoverable API failures must toast the error and keep user-entered form values intact.
- **Unsaved/reset hygiene:** Never remount forms on background refetches; key edit dialogs by `entity?.id ?? 'new'` only when switching records.
- **Never mask editable inputs:** Form inputs always display unmasked real values even when `HideAmountsToggle` is active (use `unmasked` formatters for prefill/notes inside forms).
