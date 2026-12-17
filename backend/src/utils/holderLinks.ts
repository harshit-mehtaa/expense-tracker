import { Prisma } from '@prisma/client';

/** Holdings with a co-owners list: a payment may be linked by any of their holders. */
export type SharedHoldingTable = 'Loan' | 'RealEstate';

const LINK_COLUMN: Record<SharedHoldingTable, 'loanId' | 'realEstateId'> = {
  Loan: 'loanId',
  RealEstate: 'realEstateId',
};

/**
 * Locks a loan or property row for the rest of the caller's transaction. An owners
 * rewrite takes it FOR UPDATE; a link path takes FOR KEY SHARE before checking who holds
 * the row. The two conflict, so a link can't read the old owners list, wait out the
 * rewrite and commit a payment by someone the rewrite just removed: it waits, then reads
 * the new owners (READ COMMITTED gives each statement a fresh snapshot).
 *
 * KEY SHARE, not SHARE: it is the lock a foreign-key insert takes anyway, so it doesn't
 * conflict with the plain UPDATE a prepayment or rate change locks the loan with
 * (loanService.lockLoan), which takes the account first and the loan second. A SHARE
 * lock here, taken before the account, would deadlock against that.
 */
export async function lockSharedHolding(
  ptx: Prisma.TransactionClient,
  table: SharedHoldingTable,
  id: string,
  mode: 'UPDATE' | 'KEY SHARE',
): Promise<void> {
  // `table` and `mode` are closed unions, never user input.
  await ptx.$queryRaw`SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${id} FOR ${Prisma.raw(mode)}`;
}

/** The payments an owners rewrite unlinked. */
export interface UnlinkedPayments {
  /** Every row unlinked, trashed ones included, for the audit log. */
  transactionIds: string[];
  /** How many of them are live: what the user is told now counts as spending again. */
  count: number;
}

/**
 * After a loan's or property's owners change, unlinks the payments of members who no
 * longer hold it: a member's payment may only point at a holding they own or co-own (the
 * rule every link path enforces), so a removed co-owner's EMIs or property payments would
 * otherwise stay filed against something that is no longer theirs. Unlinked rows count as
 * spending again, the same as removing the link by hand. Trashed rows are unlinked too, so
 * none comes back pointing at it. A loan prepayment's own payment stays: it moved the
 * loan's balance and is locked everywhere else too.
 */
export async function unlinkPaymentsOfFormerHolders(
  ptx: Prisma.TransactionClient,
  table: SharedHoldingTable,
  id: string,
  holderIds: string[],
): Promise<UnlinkedPayments> {
  const column = LINK_COLUMN[table];
  const where: Prisma.TransactionWhereInput = { [column]: id, userId: { notIn: [...new Set(holderIds)] } };
  if (table === 'Loan') where.prepaymentPayment = { is: null };
  const rows = await ptx.transaction.findMany({ where, select: { id: true, deletedAt: true } });
  if (rows.length === 0) return { transactionIds: [], count: 0 };
  const transactionIds = rows.map((row) => row.id);
  await ptx.transaction.updateMany({ where: { id: { in: transactionIds } }, data: { [column]: null, updatedAt: new Date() } });
  return { transactionIds, count: rows.filter((row) => row.deletedAt === null).length };
}

/**
 * The audit entry for payments an owners rewrite unlinked, filed under the holding, or
 * null when there were none. The rows belong to the member who was removed, so the
 * change to them is logged by id rather than left implicit in the owners edit.
 */
export function unlinkedPaymentsAudit(
  performedByUserId: string,
  entityType: SharedHoldingTable,
  entityId: string,
  unlinked: UnlinkedPayments | undefined,
) {
  if (!unlinked?.transactionIds.length) return null;
  return {
    performedByUserId,
    action: 'UNLINK_TRANSACTIONS',
    entityType,
    entityId,
    newValue: { transactionIds: unlinked.transactionIds, reason: 'Paid by a removed co-owner' },
  };
}
