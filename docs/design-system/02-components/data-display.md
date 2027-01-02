# Data Display Components

**Source of truth:** `frontend/src/components/ui/card.tsx`, `frontend/src/components/shared/{SummaryStrip,StatTile,BrandLogoBadge,INRDisplay,Pill,MRow,SectionHead,MemberAvatar}.tsx`, `frontend/src/components/transactions/{MerchantTile,TransactionStats}.tsx`, `frontend/src/components/home/homeParts.tsx`

---

## 1. `SummaryStrip` & `.sig-bento-strip` (Soft Wash KPI Summary Bar)

**Files:** `components/shared/SummaryStrip.tsx`, `components/transactions/TransactionStats.tsx`, `index.css`

Use once at the top of a module page to surface its 2–6 headline metrics on a soft cool-blue wash surface (`bg-wash` `#eff4fc` light / `#212c44` dark, `border border-border rounded-[12px]`):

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
- `tone?: 'default' | 'positive' | 'critical'` maps to `text-foreground`, `text-success-ink` (`#087357` / `#91f1d2`), or `text-danger-ink` (`#ac3932` / `#ffa9a0`).
- Renders a 2-column grid on mobile and hairline-divided columns (`border-border`) on desktop.

### Wrapper Class (`.sig-bento-strip` around `<StatTile>`)
Wraps a page's top row of `<StatTile>` components (`TransactionStats`, `Accounts`, `Budgets`, `Loans`, `Investments`, `Assets`, `Insurance`, `Reports`, `Reminders`) into one unified `#eff4fc` wash panel with hairline vertical dividers.
- On **Transactions (`TransactionStats`)**, the 4 KPIs carry Signature's 4 distinct semantic inks: Money in (`text-success-ink`), Spent (`text-warning-ink` warm terracotta), EMIs (`text-violet-ink` purple), and Transfers & investments (`text-primary-text` Signature blue).

---

## 2. `Card`, `CardHead`, and `[data-card]`

**File:** `components/ui/card.tsx`

- `<Card>` renders a Signature `17px` panel: `rounded-[17px] border border-border bg-card shadow-card` with `data-card=""`.
- Every `<section data-card="">` across the app inherits the unified `17px` radius and `var(--shadow-card)` (soft blue lift in light mode, `none` in dark mode) via an unlayered cascade rule in `index.css`. Mobile-borderless wrappers (`Transactions` outer list) use `data-card-md=""`.
- `<CardHead title="..." sub="..." action={<Link ... />} />` standardizes card heading rows (`18px` semibold title, optional `13px` muted subtitle, right-aligned action).
- `<SectionHead title="..." sub="..." action={...} />` separates card groups (`mt-8 mb-3`, `19px` semibold).
- `<KV k="Label">Value</KV>` (`SectionHead.tsx`) renders aligned definition-list (`<dl>`) rows.

---

## 3. `StatTile`

**File:** `components/shared/StatTile.tsx`

- Renders `label` (`12.5px` muted), `value` (`22px` semibold tabular), and optional `note` (`12.5px` muted) inside a `[data-card]` container (`rounded-[17px] border border-border bg-card p-5 shadow-card`).
- Inside `.sig-bento-strip`, inner tile borders, radius, shadow, and padding collapse cleanly into the shared `#eff4fc` wash strip.

---

## 4. High-Resolution Brand Logos & Merchant Tiles (`BrandLogoBadge`, `MerchantTile`)

**Files:** `lib/brandLogos.ts`, `components/shared/BrandLogoBadge.tsx`, `components/transactions/MerchantTile.tsx`

- **100% local high-resolution assets:** Infinite-resolution vector SVGs (bundled from `simple-icons` plus local multi-color `hdfc.svg` & `sbi.svg` in `frontend/public/brands/`) and `>= 200px` HiDPI PNGs (`ppfas.png`, `lic.png`). Zero external CDN requests and zero blurry 16px/32px favicons.
- **`BrandLogoBadge`:** Renders a matched logo inside a crisp `bg-white ring-1 ring-border/75` rounded frame (staying legible in dark mode too), strictly decorative (`alt=""`, `aria-hidden="true"`, zero `textContent`) with graceful `onError` fallback.
  - `xs` (`17px`): inline bank mark beside account names in `Transactions` and `RecentCard`.
  - `sm` (`24px`): inline brand mark beside titles in `Next30Card`.
  - `md` (`36px`): `MerchantTile` in transaction rows.
  - `tile` (`40px`): bank mark inside `AccountCardShell`'s `[data-type-tile]`.
- **`MerchantTile`:** Displays the matched high-res brand logo when present; falls back on unmatched names or image error to a Signature category-toned Lucide icon tile (`resolveCategoryTone`).

---

## 5. Monetary Figures (`INRDisplay`, `Amount`, `Rupees`)

| Component | Path | Formatting Style | Use Case |
|---|---|---|---|
| `<INRDisplay />` | `components/shared/INRDisplay.tsx` | Full `₹1,23,456.00`, `short` (`₹1.23L` + exact subline), or `headline` (`₹1.23L` + exact tooltip) | General ledger, reports, detail panes |
| `<Amount />` | `components/home/homeParts.tsx` | Whole rupees (`₹14,26,800`) or `short`, true minus (`−`), `signed` (`+`), `tone="in\|out\|over\|auto"`, exact paise tooltip | Dashboard cards, Transactions summary, Recurring/Subscriptions |
| `<Rupees />` | `components/investments/parts.tsx` | Exact whole rupees with Indian grouping, `signed`, exact paise tooltip | Investments, Assets, Tax Centre, Loans |

All three honor `HideAmountsContext` automatically.

---

## 6. Status & Category Display (`Pill`, `CatChip`, Colored Dot+Text)

- Plain user categories on `Transactions` and `RecentCard` render as clean **colored 7px dot + colored ink text** (via `softAvatarStyle`), avoiding pill clutter while keeping structural linked badges (Transfer, SIP, EMI, Policy, Refund, Advance tax) as soft tinted pills.
- `<Pill tone="brand|green|orange|red|amber|violet|pink|cyan|slate">` (`components/shared/Pill.tsx`): Compact rounded-full status tag (`px-2 py-0.5 text-[12px] font-semibold`).
- `<TypePill>` (`investments/parts.tsx`) & `<StatusPill>` / `<RegimePill>` (`tax/parts.tsx`): Dotted soft-tint pills for asset types, filing statuses, and Old vs New tax regimes.

---

## 7. Tables & Responsive Rows (`TableWrap`, `MRow`, `Th`, `Td`, `.data-table`)

**Files:** `components/shared/MRow.tsx`, `components/shared/TablePagination.tsx`, `index.css`

- Use `<TableWrap min={720} list={mobileRows}>` for data tables that collapse into stacked `<MRow>` lists below `md`.
- Table styling: quiet `12px` muted headers (`<Th>`), hairline `border-border` row dividers (`<Td>`), right-aligned numerical columns (`right` prop), subtle `hover:bg-wash`, and zero zebra striping.
- Paginated tables end with `<TablePagination page pageSize total onPageChange />`.

---

## 8. Avatars (`MemberAvatar`, `AvatarStack`)

**File:** `components/shared/MemberAvatar.tsx`

- Decorative (`aria-hidden="true"`, always paired with visible member name) tinted circular initial (`28px` default, `12px` semibold) computed via `softAvatarStyle`.
- `<AvatarStack>` overlaps family avatars with `ring-2 ring-card` cutouts.
