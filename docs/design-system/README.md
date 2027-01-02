# Family Finance — Signature Design System

The living design system for **Family Finance** (Indian household wealth & expense manager). Every token, CSS utility, component contract, and UX pattern documented here maps directly to production code in `frontend/src/`.

## Design Philosophy — 60 / 25 / 15

Signature balances three complementary visual languages:

| Pillar | Weight | Where It Lives | Goal |
|---|---|---|---|
| **Soft Glass** | **60%** | Atmospheric canvas, floating `Sidebar`, `PageTabs`, sticky `PageHeader`, `PhoneTabBar`, modal/drawer backdrops | Contemporary depth and calm framing without obscuring data |
| **Swiss Flat** | **25%** | Primary `[data-card]` content panels, financial tables (`MRow`, `.data-table`), asset-allocation rows, forms | Crisp alignment, tabular scanning, hairline dividers, zero visual noise |
| **Bento** | **15%** | Deep-navy `.sig-navy` / `SummaryStrip` KPI panels and Dashboard `CashFlowCard` | High-contrast focal points reserved strictly for headline financial summaries |

## Directory Map

### 01 · Foundations
- [Colors & Themes](./01-foundations/colors-and-themes.md) — Light, Dark, Navy Bento, semantic inks, and hue-collision-safe chip palettes
- [Typography](./01-foundations/typography.md) — Inter Variable scale, weights, tracking, and tabular numerals
- [Spacing & Layout](./01-foundations/spacing-and-layout.md) — 4/8px grid, radii, breakpoints, and responsive viewport targets
- [Surfaces & Glass](./01-foundations/surfaces-and-glass.md) — Elevation, `.sig-glass`, `.sig-glass-bar`, `[data-card]`, and `.sig-navy` rules
- [Motion](./01-foundations/motion.md) — Easing curve, durations, arrival/drawer/chart animations, and reduced-motion contract

### 02 · Components
- [Navigation & Shell](./02-components/navigation.md) — `AppShell`, `Sidebar`, `MemberSwitch`, `PhoneTabBar`, `PageHeader`, `PageTabs`, `UserBlock`
- [Data Display](./02-components/data-display.md) — `Card`, `SummaryStrip`, `.sig-bento-strip`, `StatTile`, `INRDisplay`, `Pill`, `TableWrap`/`MRow`, `MemberAvatar`
- [Forms & Inputs](./02-components/forms-and-inputs.md) — `Field`, `FIELD`, `Input`, `AmountInput`, `Segmented`, `ChipGroup`, `PersonPicker`, `Toggle`, `Slider`, `Checkbox`, `<select>`
- [Overlays & Feedback](./02-components/overlays-and-feedback.md) — `Dialog` (drawer vs modal), `SlideOver`, `TaxDialog`, `CommandPalette`, `RemindersBell`, `ToastProvider`, `EmptyState`, `ErrorState`
- [Charts & Data Viz](./02-components/charts-and-data-viz.md) — `CHART_PALETTE`, `CustomTooltip`, trend lines, bars, rings, donuts, and animation rules

### 03 · Patterns
- [Financial Formatting & Privacy](./03-patterns/financial-formatting.md) — Indian numbering (`₹1,23,456`), `dd/mm/yyyy` dates, sign/tone semantics, `HideAmountsContext`
- [Page Templates](./03-patterns/page-templates.md) — Standard compositions for Dashboard, Ledger, Tabbed Modules, Forms/Drawers, and Auth
- [Accessibility (WCAG 2.2 AA)](./03-patterns/accessibility.md) — Focus traps, roving tabindex, screen-reader contracts, contrast, and print stylesheet
- [Voice & Copy](./03-patterns/voice-and-copy.md) — Crisp Indian fintech microcopy, punctuation, empty states, and error phrasing

### 04 · Governance
- [Contributing & Quality Gates](./04-governance/contributing.md) — Adding tokens/components, unslop checklist, lint/coverage gates, and visual QA

---

## Core Do / Don't Checklist

- **Do** use semantic CSS variables (`bg-card`, `text-foreground`, `text-success-ink`, `bg-navy`) so Light and Dark themes stay automatic.
- **Do** reserve `.sig-navy` / `SummaryStrip` / `.sig-bento-strip` for the top KPI summary strip on a page (plus Dashboard Cash Flow) — never turn every card navy.
- **Do** format every rupee value through `INRDisplay`, `Amount`, `Rupees`, or `lib/indianFormat.ts`, and every date through `lib/dateFormat.ts`.
- **Do** use Lucide icons (`18px` nav/header scale, `strokeWidth={1.8}`) — never UI chrome emojis.
- **Don't** apply `backdrop-filter` to dense financial tables or cards — keep financial content surfaces near-opaque (`bg-card`) for maximum legibility.
- **Don't** rely on color alone to convey financial meaning — pair hues with signs (`+`/`−`), icons (`↗`/`↘`), or explicit labels.
- **Don't** hardcode hex colors in components or replay entrance animations on React refetches.
