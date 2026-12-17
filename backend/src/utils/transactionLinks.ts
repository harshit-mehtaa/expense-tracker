import { Prisma } from '@prisma/client';

/**
 * What a transaction can be linked to, in one place. A new kind of holding is added here
 * and everything that excludes invested rows or checks "is this row already linked"
 * picks it up: reporting (Prisma and raw SQL), the link guards, the list filters.
 */

/** A holding an expense can pay into. Its payments are invested, not spent. */
export const ASSET_LINK_KINDS = ['INVESTMENT', 'FIXED_DEPOSIT', 'RECURRING_DEPOSIT', 'GOLD', 'REAL_ESTATE'] as const;
export type AssetLinkKind = typeof ASSET_LINK_KINDS[number];

export const ASSET_LINKS = {
  INVESTMENT: { column: 'investmentId', label: 'Investment', entityType: 'Investment' },
  FIXED_DEPOSIT: { column: 'fixedDepositId', label: 'Fixed deposit', entityType: 'FixedDeposit' },
  RECURRING_DEPOSIT: { column: 'recurringDepositId', label: 'Recurring deposit', entityType: 'RecurringDeposit' },
  GOLD: { column: 'goldHoldingId', label: 'Gold holding', entityType: 'GoldHolding' },
  REAL_ESTATE: { column: 'realEstateId', label: 'Property', entityType: 'RealEstate' },
} as const satisfies Record<
  AssetLinkKind,
  { column: keyof Prisma.TransactionUncheckedCreateInput; label: string; entityType: string }
>;

export type AssetLinkColumn = typeof ASSET_LINKS[AssetLinkKind]['column'];

export const ASSET_LINK_COLUMNS: AssetLinkColumn[] = ASSET_LINK_KINDS.map((kind) => ASSET_LINKS[kind].column);

export type AssetLinkFields = Partial<Record<AssetLinkColumn, string | null>>;

/** The holding this row pays into, or null. At most one column is set (CHECK transaction_one_link). */
export function assetLinkOf(row: AssetLinkFields): AssetLinkKind | null {
  return ASSET_LINK_KINDS.find((kind) => Boolean(row[ASSET_LINKS[kind].column])) ?? null;
}

/** Every column that makes a row "invested": a SIP debit or a payment into a holding. */
export const INVESTED_COLUMNS = ['sipId', ...ASSET_LINK_COLUMNS] as const;

/** Prisma where: none of the invested links is set. */
export function notInvested(): Prisma.TransactionWhereInput {
  return Object.fromEntries(INVESTED_COLUMNS.map((column) => [column, null]));
}

/**
 * Raw SQL twin of notInvested(), for the cash-flow queries. Built only from the constant
 * column list above, never from input.
 */
export const NOT_INVESTED_SQL = Prisma.join(
  INVESTED_COLUMNS.map((column) => Prisma.raw(`AND "${column}" IS NULL`)),
  ' ',
);

/**
 * Raw SQL twin of reportingRefundWhere(): an INCOME row that refunds a SPENT expense. A
 * refund of a SIP debit or a holding payment nets nothing, since its original was never
 * counted as spending. For queries over an unaliased "Transaction" table.
 */
export const REFUND_OF_SPENT_SQL = Prisma.sql`"refundForTransactionId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "Transaction" original
  WHERE original.id = "Transaction"."refundForTransactionId"
    AND (${Prisma.join(INVESTED_COLUMNS.map((column) => Prisma.raw(`original."${column}" IS NOT NULL`)), ' OR ')})
)`;

/** The links a row can be filtered by (a Reports drill-down). Transfers never count. */
export const LINK_FILTER_KEYS = ['loanId', 'sipId', 'insurancePolicyId', 'subscriptionId', 'advanceTaxFy', ...ASSET_LINK_COLUMNS] as const;
export type LinkFilterKey = typeof LINK_FILTER_KEYS[number];

/**
 * A row linked to one of these is labelled by what it pays, so it needs no category: a
 * loan EMI, a premium, a SIP debit, advance tax, or a payment into a holding. A subscription still does.
 */
export const NO_CATEGORY_LINK_COLUMNS = ['loanId', 'insurancePolicyId', 'sipId', 'advanceTaxFy', ...ASSET_LINK_COLUMNS] as const;

/** Prisma where: none of the no-category links is set (the "Needs a category" list). */
export function noCategoryLinkNulls(): Prisma.TransactionWhereInput {
  return Object.fromEntries(NO_CATEGORY_LINK_COLUMNS.map((column) => [column, null]));
}

/** Select these with a row before calling assetLinkOf on it. */
export const ASSET_LINK_SELECT = Object.fromEntries(ASSET_LINK_COLUMNS.map((column) => [column, true])) as
  Record<AssetLinkColumn, true>;

/** Every holding column cleared: a re-link starts from nothing, a type change drops it. */
export function clearedAssetLinks(): Record<AssetLinkColumn, null> {
  return Object.fromEntries(ASSET_LINK_COLUMNS.map((column) => [column, null])) as Record<AssetLinkColumn, null>;
}
