# Data Display Components

**Source of truth:** `frontend/src/components/ui/card.tsx`, `frontend/src/components/shared/{SummaryStrip,StatTile,INRDisplay,Pill,MRow,SectionHead,MemberAvatar}.tsx`, `frontend/src/components/home/homeParts.tsx`

---

## 1. `SummaryStrip` & `.sig-bento-strip` (Signature Navy Bento KPI Bar)

**Files:** `components/shared/SummaryStrip.tsx`, `index.css`

Use once at the top of a module page to surface its 2–6 headline metrics in Signature's `#172f63` deep-navy Bento surface (`#162a57` dark):

### Direct Component (`<SummaryStrip />`)
```tsx
<SummaryStrip
  label="Tax overview summary"
  items={[
    { label: 'Annual salary', value: <Rupees amount={totalGross} /> },
    { label: 'Tax liability', value: <Rupees amount={totalTax} /> },
    { label: 'Tax paid (TDS + advance)', value: <Rupees amount={totalPaid} />, tone: 'positive' },
    { label: 'Balance remaining', value: <Rupees amount={balance} />, tone: 'critical' },
  ]}
/>
```
- `tone?: 'default' | 'positive' | 'critical'` maps to white (`text-navy-foreground`), mint (`#91f1d2`), or coral (`#ffccbd`).
- Automatically renders a 2-column grid on mobile and hairline-divided columns (`border-navy-border`) on `sm+` / `lg+`.

### Wrapper Class (`.sig-bento-strip` around `<StatTile>`)
When an existing page renders `<StatTile>` tiles for its top KPI row (e.g., `TransactionStats`, `Accounts`, `Budgets`, `Loans`, `Investments`, `Assets`, `Insurance`, `Reports`, `Reminders`), wrap the grid with `sig-bento-strip`:
```tsx
<section aria-label="Loan summary" className="sig-bento-strip grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-4 lg:gap-0">
  <StatTile label="Outstanding" value={rupees(totalOutstanding)} note="..." />
  ...
</section>
```
`.sig-bento-strip` strips inner tile borders/shadows, draws `#405986` vertical dividers at desktop breakpoints, and remaps `text-success-ink` / `text-warning-ink` / `text-danger-ink` to high-contrast mint/coral.

---

## 2. `Card`, `CardHead`, and `[data-card]`

**File:** `components/ui/card.tsx`

- `<Card>` renders a near-opaque Swiss Flat panel: `rounded-[17px] border border-border bg-card shadow-card` with `data-card=""`.
- Every custom `<section data-card="">` across the app inherits the unified `17px` radius and `--shadow-card` elevation from `index.css`.
- `<CardHead title="..." sub="..." action={<Link ... />} />` standardizes the top heading row (`18px` semibold title, optional `13px` muted subtitle, right-aligned link or button).
- `<SectionHead title="..." sub="..." action={...} />` separates groups of cards (`mt-8 mb-3`, `19px` semibold).
- `<KV k="Label">Value</KV>` (`SectionHead.tsx`) renders aligned definition-list (`<dl>`) pairs: muted label left, right-aligned tabular value right.

---

## 3. `StatTile`

**File:** `components/shared/StatTile.tsx`

Standalone secondary metric tile:
- Renders `label` (`12.5px` muted), `value` (`22px` semibold tabular), and optional `note` (`12.5px` muted) inside a `[data-card]` container.
- Use standalone outside `.sig-bento-strip` only for secondary breakdowns (e.g., statement sub-panels, import preview counts) so Bento navy emphasis remains scarce and intentional.

---

## 4. Monetary Figures (`INRDisplay`, `Amount`, `Rupees`)

| Component | Path | Formatting Style | Use Case |
|---|---|---|---|
| `<INRDisplay />` | `components/shared/INRDisplay.tsx` | Full `₹1,23,456.00`, `short` (`₹1.23L` + exact subline), or `headline` (`₹1.23L` + exact tooltip) | General ledger, reports, detail panes |
| `<Amount />` | `components/home/homeParts.tsx` | Whole rupees (`₹14,26,800`) or `short`, true minus (`−`), `signed` (`+`), `tone="in\|out\|over\|auto"`, exact paise tooltip | Dashboard cards, Transactions summary, Recurring/Subscriptions |
| `<Rupees />` | `components/investments/parts.tsx` | Exact whole rupees with Indian grouping, `signed`, exact paise tooltip | Investments, Assets, Tax Centre, Loans |

All three honor `HideAmountsContext` automatically.

---

## 5. Status & Category Badges (`Pill`, `CatChip`, `TypePill`, `StatusPill`, `RegimePill`)

- `<Pill tone="brand|green|orange|red|amber|violet|pink|cyan|slate">` (`components/shared/Pill.tsx`): Compact rounded-full status tag (`px-2 py-0.5 text-[12px] font-semibold`).
- `<CatChip name="Groceries" tone="orange" />` (`components/shared/Pill.tsx`): Category pill with a leading 6px dot (`h-1.5 w-1.5 rounded-full`).
- `<TypePill>` (`investments/parts.tsx`) & `<StatusPill>` / `<RegimePill>` (`tax/parts.tsx`): Dotted soft-tint pills for asset types, filing statuses, and Old (caution) vs New (primary) tax regimes.

---

## 6. Tables & Responsive Rows (`TableWrap`, `MRow`, `Th`, `Td`, `.data-table`)

**Files:** `components/shared/MRow.tsx`, `components/shared/TablePagination.tsx`, `index.css`

- Use `<TableWrap min={720} list={mobileRows}>` for data tables that collapse into stacked `<MRow>` lists below `md`.
- Table styling: quiet `12px` muted headers (`<Th>`), hairline `border-border` row dividers (`<Td>`), right-aligned numerical columns (`right` prop), subtle wash hover (`hover:bg-wash`), and zero zebra striping.
- Paginated tables end with `<TablePagination page pageSize total onPageChange />`.

---

## 7. Avatars (`MemberAvatar`, `AvatarStack`)

**File:** `components/shared/MemberAvatar.tsx`

- Decorative (`aria-hidden="true"`, always paired with visible member name) tinted circular initial (`28px` default, `12px` semibold) computed from the member's `colorTag` via `softAvatarStyle` for automatic light/dark legibility.
- `<AvatarStack>` overlaps up to N family avatars with a `ring-2 ring-card` cutout for joint ownership and "Everyone" views.
