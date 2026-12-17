/**
 * The shared link definitions: every column they name must be a real Transaction column,
 * and the Prisma and SQL "not invested" filters must name the same ones. A missed column
 * would quietly count an invested payment as spending (or leave it out of a drill-down).
 */
import { describe, it, expect } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  ASSET_LINK_COLUMNS, ASSET_LINK_KINDS, ASSET_LINK_SELECT, ASSET_LINKS, INVESTED_COLUMNS, LINK_FILTER_KEYS,
  NO_CATEGORY_LINK_COLUMNS, NOT_INVESTED_SQL, REFUND_OF_SPENT_SQL, assetLinkOf, clearedAssetLinks, noCategoryLinkNulls, notInvested,
} from '../utils/transactionLinks';

const COLUMNS = new Set<string>(Object.values(Prisma.TransactionScalarFieldEnum));

describe('transactionLinks', () => {
  it('names only real Transaction columns', () => {
    for (const column of [...INVESTED_COLUMNS, ...LINK_FILTER_KEYS, ...NO_CATEGORY_LINK_COLUMNS]) {
      expect(COLUMNS.has(column), column).toBe(true);
    }
  });

  it('has one column per holding kind, and every list carries all five', () => {
    expect(ASSET_LINK_COLUMNS).toEqual(['investmentId', 'fixedDepositId', 'recurringDepositId', 'goldHoldingId', 'realEstateId']);
    expect(ASSET_LINK_KINDS.map((k) => ASSET_LINKS[k].column)).toEqual(ASSET_LINK_COLUMNS);
    expect(ASSET_LINK_KINDS.map((k) => ASSET_LINKS[k].entityType)).toEqual([
      'Investment', 'FixedDeposit', 'RecurringDeposit', 'GoldHolding', 'RealEstate',
    ]);
    for (const list of [INVESTED_COLUMNS, LINK_FILTER_KEYS, NO_CATEGORY_LINK_COLUMNS]) {
      expect(list).toEqual(expect.arrayContaining(ASSET_LINK_COLUMNS));
    }
    expect(INVESTED_COLUMNS).toContain('sipId');
    expect(NO_CATEGORY_LINK_COLUMNS).toEqual(expect.arrayContaining(['loanId', 'insurancePolicyId', 'sipId', 'advanceTaxFy']));
    // A subscription charge still needs a category.
    expect(NO_CATEGORY_LINK_COLUMNS).not.toContain('subscriptionId');
  });

  it('the Prisma and SQL "not invested" filters exclude the same columns', () => {
    expect(notInvested()).toEqual(Object.fromEntries(INVESTED_COLUMNS.map((c) => [c, null])));
    const sql = NOT_INVESTED_SQL.sql;
    for (const column of INVESTED_COLUMNS) expect(sql).toContain(`AND "${column}" IS NULL`);
    expect(NOT_INVESTED_SQL.values).toEqual([]);
  });

  it('the SQL refund netting skips refunds of invested originals, like reportingRefundWhere', () => {
    const sql = REFUND_OF_SPENT_SQL.sql;
    expect(sql).toContain('"refundForTransactionId" IS NOT NULL AND NOT EXISTS');
    // The original is the outer row's, not the subquery's own column.
    expect(sql).toContain('original.id = "Transaction"."refundForTransactionId"');
    for (const column of INVESTED_COLUMNS) expect(sql).toContain(`original."${column}" IS NOT NULL`);
    expect(REFUND_OF_SPENT_SQL.values).toEqual([]);
  });

  it('builds the no-category nulls, the select and the cleared links from the same lists', () => {
    expect(noCategoryLinkNulls()).toEqual(Object.fromEntries(NO_CATEGORY_LINK_COLUMNS.map((c) => [c, null])));
    expect(ASSET_LINK_SELECT).toEqual(Object.fromEntries(ASSET_LINK_COLUMNS.map((c) => [c, true])));
    expect(clearedAssetLinks()).toEqual(Object.fromEntries(ASSET_LINK_COLUMNS.map((c) => [c, null])));
  });

  it('assetLinkOf names the holding kind a row pays into', () => {
    expect(assetLinkOf({})).toBeNull();
    expect(assetLinkOf({ investmentId: null, goldHoldingId: null })).toBeNull();
    for (const kind of ASSET_LINK_KINDS) expect(assetLinkOf({ [ASSET_LINKS[kind].column]: 'x' })).toBe(kind);
  });
});
