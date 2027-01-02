# Family Finance — Signature Design System (`blend`)

The living design system for **Family Finance** (Indian household wealth & expense manager). Every token, CSS utility, component contract, and UX pattern documented here maps directly to production code in `frontend/src/`.

Built on the **Signature (`blend`)** visual direction: atmospheric soft-glass framing in light mode, crisp border-defined `17px` cards with gentle blue-slate lift, a single Deep Navy Bento `CashFlowCard` anchor, soft blue wash KPI strips (`#eff4fc`), and high-resolution local brand marks with clean colored dot+text categories.

## Design Principles

| Pillar | Where It Lives | Goal |
|---|---|---|
| **Atmospheric Soft-Glass Framing** | Cool blue gradient canvas (`#e5edfc → #f6f8fc → #ebf4fd` light / `#111829` dark), frosted sidebar rail (`.sig-glass`, `blur(24px)`), frosted pill `PageTabs`, scroll-aware floating `PageHeader` | Airy spatial depth in light mode, calm flat slate in dark mode |
| **Swiss Precision & Elevation** | `17px` `[data-card]` panels with subtle `shadow-card` (light) / `shadow-none` (dark), hairline financial tables (`MRow`, `.data-table`), horizontal asset-allocation rows | Crisp tabular alignment, hairline `#dfe7f2` dividers, effortless scanning |
| **Focused Bento Hierarchy** | Single Deep Navy `#152f60` `CashFlowCard` focal anchor on Home; quiet `#eff4fc` wash KPI strips (`SummaryStrip` / `.sig-bento-strip`) with semantic 4-tone Transaction KPIs | Strong Home focal rhythm without heavy dark banners on every ledger page |

## Directory Map

### 01 · Foundations
- [Colors & Themes](./01-foundations/colors-and-themes.md) — Signature `blend` Light & Dark tokens, chart palette, semantic inks, and hue-collision-safe chips
- [Typography](./01-foundations/typography.md) — Inter Variable scale, weights, sentence-case nav labels, and tabular numerals
- [Spacing & Layout](./01-foundations/spacing-and-layout.md) — 4/8px grid, `17px` card geometry, breakpoints, and responsive viewport targets
- [Surfaces & Elevation](./01-foundations/surfaces-and-glass.md) — Atmospheric canvas, frosted glass rail/tabs, `17px` elevated cards, Deep Navy Bento surface, and calm wash strips
- [Motion](./01-foundations/motion.md) — Standard curve, crisp durations, static chart endpoints, and reduced-motion contract

### 02 · Components
- [Navigation & Shell](./02-components/navigation.md) — `AppShell`, `TopUtilityBar`, `Sidebar`, `BrandMark`, `MemberSwitch`, `PhoneTabBar`, floating `PageHeader`, frosted `PageTabs`
- [Data Display](./02-components/data-display.md) — `Card`, `SummaryStrip`, `.sig-bento-strip`, `StatTile`, `BrandLogoBadge`, `MerchantTile`, `INRDisplay`, `Pill`, `TableWrap`/`MRow`, `MemberAvatar`
- [Forms & Inputs](./02-components/forms-and-inputs.md) — `Field`, `FIELD`, `Input`, `AmountInput`, `Segmented`, `ChipGroup`, `PersonPicker`, `Toggle`, `Slider`, `Checkbox`, `<select>`
- [Overlays & Feedback](./02-components/overlays-and-feedback.md) — `Dialog` (drawer vs modal), `SlideOver`, `TaxDialog`, `CommandPalette`, `RemindersBell`, `ToastProvider`, `EmptyState`, `ErrorState`
- [Charts & Data Viz](./02-components/charts-and-data-viz.md) — `CHART_PALETTE`, `CustomTooltip`, smooth bezier Net Worth trend with FY marker, Deep Navy Cash Flow bars, Budget ring & `#527bd4` bars, `MixDonut`, `BurnDown`

### 03 · Patterns
- [Financial Formatting & Privacy](./03-patterns/financial-formatting.md) — Indian numbering (`₹1,23,456`), `dd/mm/yyyy` dates, sign/tone semantics, `HideAmountsContext`
- [Page Templates](./03-patterns/page-templates.md) — Standard compositions for Dashboard, Ledger, Tabbed Modules, Forms/Drawers, and Auth
- [Accessibility (WCAG 2.2 AA)](./03-patterns/accessibility.md) — Focus traps, roving tabindex, screen-reader contracts, contrast, and print stylesheet
- [Voice & Copy](./03-patterns/voice-and-copy.md) — Crisp Indian fintech microcopy, punctuation, empty states, and error phrasing

### 04 · Governance
- [Contributing & Quality Gates](./04-governance/contributing.md) — Adding tokens/components, visual parity gate, lint/coverage gates, and Playwright QA

---

## Core Do / Don't Checklist

- **Do** use semantic CSS variables (`bg-card`, `bg-wash`, `text-foreground`, `text-success-ink`, `text-warning-ink`, `text-violet-ink`) so Light and Dark themes stay automatic.
- **Do** keep `[data-card]` panels unified at `17px` radius with `shadow-card` (light) / `shadow-none` (dark).
- **Do** use `#275bc9` / `#59938b` / `#7992b9` / `#b69560` / `#817591` for categorical charts and `#527bd4` (`#6c93e8` dark) for on-budget envelope bars (red strictly when over budget).
- **Do** serve all institution/merchant logos locally as infinite-resolution vector SVGs or `>= 200px` HiDPI PNGs inside white badges (`BrandLogoBadge`), with zero external requests.
- **Do** format every rupee value through `INRDisplay`, `Amount`, `Rupees`, or `lib/indianFormat.ts`, and every date through `lib/dateFormat.ts`.
- **Do** use Lucide icons (`18px` nav/header scale, `strokeWidth={1.8}`) and sentence-case navigation headings.
- **Don't** hardcode external image CDNs, blurry 16px favicons, pulsing beacons, uppercase tracked nav labels, or `transition-all`.
- **Don't** rely on color alone to convey financial meaning — pair hues with signs (`+`/`−`), icons (`↗`/`↘`), or explicit labels.
