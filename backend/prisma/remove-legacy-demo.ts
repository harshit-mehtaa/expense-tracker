/**
 * Removes the old one-member demo from the family's own database.
 *
 * Before the demo family got a database of its own, `npm run seed:demo` created a single
 * demo member, demo@user.local, in the family's database. That account can no longer
 * sign in there (its address now signs in to the demo database), but it still counts in
 * the family's "Everyone" totals. Run this once on an install that seeded the old demo:
 *
 *   npm run seed:demo:remove-legacy
 *
 * It deletes that one account and everything it owned, and refuses if the address belongs
 * to an admin or the account co-owns anything with the family.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import { DEMO_MEMBER_EMAIL } from '../src/config/demoAccount';

const prisma = new PrismaClient();

// ─── Refusals ──────────────────────────────────────────────────────────────────

/**
 * The account at the demo address, if any, after checking it really is the demo: a real
 * person's account must never be wiped. (Admins cannot give anyone that address, but an
 * account may have had it before this existed.)
 */
async function existingDemo(email: string) {
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  if (!user) return null;
  // Admins cannot give anyone this address, but an account may have had it before that
  // rule existed. A member there is the demo (its name may have been edited); an admin
  // is someone real.
  if (user.role !== 'MEMBER') {
    throw new Error(`${email} belongs to an admin. Refusing to touch it: give that admin another address first.`);
  }
  return user;
}

/**
 * Deleting the user would also delete its owner rows on other people's loans and
 * properties, quietly changing their shares. The demo should never have any (it is left
 * out of every owner picker), so stop and say which records instead.
 */
async function assertOwnsNothingShared(userId: string) {
  const [loans, properties] = await Promise.all([
    prisma.loanOwner.findMany({ where: { userId, loan: { userId: { not: userId } } }, select: { loan: { select: { lenderName: true } } } }),
    prisma.realEstateOwner.findMany({ where: { userId, realEstate: { userId: { not: userId } } }, select: { realEstate: { select: { propertyName: true } } } }),
  ]);
  const shared = [...loans.map((o) => `loan from ${o.loan.lenderName}`), ...properties.map((o) => `property ${o.realEstate.propertyName}`)];
  if (shared.length) {
    throw new Error(`The demo co-owns real records (${shared.join(', ')}). Remove it as an owner there first.`);
  }
}

// ─── Wiping ────────────────────────────────────────────────────────────────────

/** Deletes everything the demo owns, children before parents. Leaves the user row. */
async function wipeDemoData(tx: Prisma.TransactionClient, userId: string) {
  const byUser = { where: { userId } };
  const investments = await tx.investment.findMany({ where: { userId }, select: { id: true } });
  const investmentIds = investments.map((i) => i.id);

  await tx.transaction.deleteMany(byUser);
  await tx.recurringRule.deleteMany(byUser);
  await tx.subscription.deleteMany(byUser); // prices cascade
  await tx.budget.deleteMany(byUser);
  await tx.categoryRule.deleteMany(byUser);
  await tx.nomination.deleteMany(byUser);
  await tx.realEstate.updateMany({ where: { userId }, data: { loanId: null } });
  await tx.loanRateChange.deleteMany({ where: { createdByUserId: userId } });
  await tx.loan.deleteMany(byUser); // owners, prepayments and rate changes cascade
  await tx.housePropertyDetail.deleteMany(byUser);
  await tx.asset.deleteMany(byUser);
  await tx.realEstate.deleteMany(byUser); // owners cascade
  await tx.goldHolding.deleteMany(byUser);
  await tx.capitalGainEntry.deleteMany(byUser);
  await tx.sIP.deleteMany(byUser);
  await tx.sIPTransaction.deleteMany({ where: { investmentId: { in: investmentIds } } });
  await tx.investment.deleteMany(byUser);
  await tx.fixedDeposit.deleteMany(byUser);
  await tx.recurringDeposit.deleteMany(byUser);
  await tx.insurancePolicy.deleteMany(byUser);
  await tx.taxProfile.deleteMany(byUser);
  await tx.taxEntry.deleteMany(byUser);
  await tx.otherSourceIncome.deleteMany(byUser);
  await tx.foreignAssetDisclosure.deleteMany(byUser);
  await tx.document.deleteMany(byUser);
  await tx.bankStatementImport.deleteMany(byUser);
  await tx.netWorthSnapshot.deleteMany(byUser);
  await tx.bankAccount.deleteMany(byUser);
}

// ─── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const existing = await existingDemo(DEMO_MEMBER_EMAIL);
  if (!existing) {
    console.log('No old demo account in the family\'s database.');
    return;
  }
  await assertOwnsNothingShared(existing.id);
  await prisma.$transaction(async (tx) => {
    await wipeDemoData(tx, existing.id);
    await tx.refreshToken.deleteMany({ where: { userId: existing.id } });
    // Its own sign-ins and the like; they would block deleting the user.
    await tx.auditLog.deleteMany({ where: { performedByUserId: existing.id } });
    await tx.user.delete({ where: { id: existing.id } });
  }, { timeout: 120_000 });
  console.log('Removed the old demo account and everything it owned from the family\'s database.');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
