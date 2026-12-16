/**
 * A payment into a holding (investment, deposit, gold, property). Mirrors the server's
 * utils/transactionLinks.ts: such a row is invested, not spent, and needs no category.
 */

export type AssetLinkKind = 'INVESTMENT' | 'FIXED_DEPOSIT' | 'RECURRING_DEPOSIT' | 'GOLD' | 'REAL_ESTATE';
export type AssetLinkColumn = 'investmentId' | 'fixedDepositId' | 'recurringDepositId' | 'goldHoldingId' | 'realEstateId';

export const ASSET_LINK_KINDS: AssetLinkKind[] = ['INVESTMENT', 'FIXED_DEPOSIT', 'RECURRING_DEPOSIT', 'GOLD', 'REAL_ESTATE'];

/** Each kind's row column, its name in a sentence, and its heading in the picker and Reports. */
export const ASSET_LINKS: Record<AssetLinkKind, { column: AssetLinkColumn; label: string; heading: string }> = {
  INVESTMENT: { column: 'investmentId', label: 'Investment', heading: 'Investments' },
  FIXED_DEPOSIT: { column: 'fixedDepositId', label: 'Fixed deposit', heading: 'Fixed deposits' },
  RECURRING_DEPOSIT: { column: 'recurringDepositId', label: 'Recurring deposit', heading: 'Recurring deposits' },
  GOLD: { column: 'goldHoldingId', label: 'Gold', heading: 'Gold' },
  REAL_ESTATE: { column: 'realEstateId', label: 'Property', heading: 'Property' },
};

export type AssetLinkFields = Partial<Record<AssetLinkColumn, string | null>>;

/** The holding kind this row pays into, or null. */
export function assetLinkOf(tx: AssetLinkFields): AssetLinkKind | null {
  return ASSET_LINK_KINDS.find((kind) => Boolean(tx[ASSET_LINKS[kind].column])) ?? null;
}

/** The holding's id on this row, or null. */
export function assetLinkId(tx: AssetLinkFields): string | null {
  const kind = assetLinkOf(tx);
  return kind ? tx[ASSET_LINKS[kind].column] ?? null : null;
}

/** What the API's includes carry about a linked holding, enough to name it. */
export interface RawHoldingLinks {
  investment?: { name: string } | null;
  fixedDeposit?: { bankName: string } | null;
  recurringDeposit?: { bankName: string } | null;
  goldHolding?: { type: string; description?: string | null } | null;
  realEstate?: { propertyName: string } | null;
}

const GOLD_TYPES: Record<string, string> = {
  PHYSICAL: 'Physical gold', SGB: 'Sovereign gold bond', GOLD_ETF: 'Gold ETF', DIGITAL: 'Digital gold',
};

/** The linked holding's name, from the row's includes. */
export function holdingName(raw: RawHoldingLinks): string | undefined {
  if (raw.investment) return raw.investment.name;
  if (raw.fixedDeposit) return raw.fixedDeposit.bankName;
  if (raw.recurringDeposit) return raw.recurringDeposit.bankName;
  if (raw.goldHolding) return raw.goldHolding.description || GOLD_TYPES[raw.goldHolding.type] || raw.goldHolding.type;
  return raw.realEstate?.propertyName;
}

/** "Fixed deposit · HDFC Bank": what a holding-linked row shows where its category would be. */
export function assetLinkLabel(tx: AssetLinkFields & { holdingName?: string }): string | null {
  const kind = assetLinkOf(tx);
  if (!kind) return null;
  return tx.holdingName ? `${ASSET_LINKS[kind].label} · ${tx.holdingName}` : ASSET_LINKS[kind].label;
}
