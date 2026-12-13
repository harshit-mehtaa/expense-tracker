/**
 * Color maps for chips/badges that previously rendered every value in the same flat
 * color (no distinction between e.g. a HOME loan and a BUSINESS loan). Centralized here
 * so new pages/values follow one convention instead of each page inventing its own:
 * `bg-{token}/[0.12] text-{token}-ink`, where {token} is one of the semantic colours in
 * index.css (info, success, danger, warning, caution, violet, pink, cyan). Tokens carry
 * their own dark-mode values, so no `dark:` overrides. Note `info` is the brand accent hue.
 *
 * Hue-collision record (Q5): which maps render on the SAME page/card together, so their
 * hue families are deliberately kept disjoint rather than picked independently per map.
 * - Assets.tsx: a VEHICLE card shows ASSET_TYPE_COLORS + VEHICLE_TYPE_COLORS +
 *   FUEL_TYPE_COLORS all at once. Assigned: asset type -> info/muted/caution,
 *   vehicle type -> violet/pink, fuel type -> warning/danger/success/cyan/info. A
 *   vehicle card always shows asset type VEHICLE (muted), so no hue co-renders twice.
 * - Every other map here (property type, gold type, investment type)
 *   is the only multi-value chip on its page, so no cross-map collision risk exists for
 * them — freely reused hues across pages are fine (different pages, never co-rendered).
 */

const FALLBACK = 'bg-muted text-foreground';

/** AssetType (schema.prisma) — Assets.tsx card's outer type chip. */
export const ASSET_TYPE_COLORS: Record<string, string> = {
  PROPERTY: 'bg-info/[0.12] text-info-ink',
  VEHICLE: 'bg-muted text-subtle',
  GOLD: 'bg-caution/[0.12] text-caution-ink',
  OTHER: FALLBACK,
};

/** VehicleType (schema.prisma) — Assets.tsx, only rendered on VEHICLE cards, alongside
 *  ASSET_TYPE_COLORS and FUEL_TYPE_COLORS — kept in a disjoint hue family (see header). */
export const VEHICLE_TYPE_COLORS: Record<string, string> = {
  TWO_WHEELER: 'bg-violet/[0.12] text-violet-ink',
  FOUR_WHEELER: 'bg-pink/[0.12] text-pink-ink',
  OTHER: FALLBACK,
};

/** FuelType (schema.prisma) — Assets.tsx, same VEHICLE cards as above. Real-world fuel
 *  associations (petrol=amber/orange, electric=green) chosen where they don't collide. */
export const FUEL_TYPE_COLORS: Record<string, string> = {
  PETROL: 'bg-warning/[0.12] text-warning-ink',
  DIESEL: 'bg-danger/[0.12] text-danger-ink',
  ELECTRIC: 'bg-success/[0.12] text-success-ink',
  HYBRID: 'bg-cyan/[0.12] text-cyan-ink',
  CNG: 'bg-info/[0.12] text-info-ink',
  OTHER: FALLBACK,
};

/** PropertyType (schema.prisma) — RealEstate.tsx card's type chip. */
export const PROPERTY_TYPE_COLORS: Record<string, string> = {
  RESIDENTIAL: 'bg-info/[0.12] text-info-ink',
  COMMERCIAL: 'bg-violet/[0.12] text-violet-ink',
  LAND: 'bg-success/[0.12] text-success-ink',
  PLOT: 'bg-caution/[0.12] text-caution-ink',
};

/** GoldType (schema.prisma) — Gold.tsx holding's type chip. */
export const GOLD_TYPE_COLORS: Record<string, string> = {
  PHYSICAL: 'bg-caution/[0.12] text-caution-ink',
  SGB: 'bg-info/[0.12] text-info-ink',
  GOLD_ETF: 'bg-cyan/[0.12] text-cyan-ink',
  DIGITAL: 'bg-violet/[0.12] text-violet-ink',
};

/** InvestmentType (schema.prisma) — Investments.tsx portfolio row's type chip. */
export const INVESTMENT_TYPE_COLORS: Record<string, string> = {
  STOCKS_INDIA: 'bg-info/[0.12] text-info-ink',
  STOCKS_FOREIGN: 'bg-info/[0.12] text-info-ink',
  MUTUAL_FUND: 'bg-violet/[0.12] text-violet-ink',
  ELSS: 'bg-violet/[0.12] text-violet-ink',
  PPF: 'bg-success/[0.12] text-success-ink',
  NPS: 'bg-cyan/[0.12] text-cyan-ink',
  EPF: 'bg-cyan/[0.12] text-cyan-ink',
  SGB: 'bg-caution/[0.12] text-caution-ink',
  GOLD_ETF: 'bg-caution/[0.12] text-caution-ink',
  BONDS: 'bg-success/[0.12] text-success-ink',
  CRYPTO: 'bg-pink/[0.12] text-pink-ink',
  OTHER: FALLBACK,
};

export const CHIP_COLOR_FALLBACK = FALLBACK;

/**
 * The Kosh mock's tone map, translated to this app's semantic tokens: brand → primary,
 * green → success, orange → warning (outflows), red → danger (over budget, overdue),
 * amber → caution. Full class strings so Tailwind's scanner sees every one.
 * `fill` is a solid dot or bar, `tint` a chip background, `soft` an avatar or icon tile,
 * `ink` text on any of them.
 */
export const TONE = {
  brand: { fill: 'bg-primary', tint: 'bg-primary/10', soft: 'bg-primary/15', ink: 'text-primary-text' },
  green: { fill: 'bg-success', tint: 'bg-success/10', soft: 'bg-success/15', ink: 'text-success-ink' },
  orange: { fill: 'bg-warning', tint: 'bg-warning/10', soft: 'bg-warning/15', ink: 'text-warning-ink' },
  red: { fill: 'bg-danger', tint: 'bg-danger/10', soft: 'bg-danger/15', ink: 'text-danger-ink' },
  amber: { fill: 'bg-caution', tint: 'bg-caution/10', soft: 'bg-caution/15', ink: 'text-caution-ink' },
  violet: { fill: 'bg-violet', tint: 'bg-violet/10', soft: 'bg-violet/15', ink: 'text-violet-ink' },
  pink: { fill: 'bg-pink', tint: 'bg-pink/10', soft: 'bg-pink/15', ink: 'text-pink-ink' },
  cyan: { fill: 'bg-cyan', tint: 'bg-cyan/10', soft: 'bg-cyan/15', ink: 'text-cyan-ink' },
  slate: { fill: 'bg-slate', tint: 'bg-slate/15', soft: 'bg-slate/20', ink: 'text-slate-ink' },
} as const;

export type Tone = keyof typeof TONE;
