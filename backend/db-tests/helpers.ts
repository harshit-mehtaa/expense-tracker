import {
  GoldType,
  InvestmentType,
  PropertyType,
  RecurringFrequency,
  Role,
  TransactionType,
  type Prisma,
} from '@prisma/client';
import prisma from '../src/config/prisma';
import { runAsTenant } from '../src/config/tenant';
import { assertSafeCurrentDatabase, assertSafeTestDatabaseUrl } from './guard';

let seq = 0;
function nextSeq(): number {
  seq += 1;
  return seq;
}

/** Runs DB/service work inside the fail-closed `'real'` tenant pointing at TEST_DATABASE_URL. */
export function withRealTenant<T>(fn: () => Promise<T>): Promise<T> {
  return runAsTenant('real', fn);
}

/**
 * Re-verifies `current_database()` on the active connection, then truncates every
 * table in `public` except `_prisma_migrations`.
 */
export async function truncateAllTables(): Promise<void> {
  const { dbName } = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  await withRealTenant(async () => {
    const rows = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
    assertSafeCurrentDatabase(rows[0]?.db, dbName);

    const tables = await prisma.$queryRaw<Array<{ schemaname: string; tablename: string }>>`
      SELECT schemaname, tablename
      FROM pg_tables
      WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'
    `;
    if (tables.length === 0) return;

    const list = tables
      .map((t) => `"${t.schemaname.replace(/"/g, '""')}"."${t.tablename.replace(/"/g, '""')}"`)
      .join(', ');
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  });
}

export function createUser(overrides: Partial<Prisma.UserUncheckedCreateInput> = {}) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.user.create({
      data: {
        name: `Test User ${n}`,
        email: `user-${n}@dbtest.local`,
        passwordHash: 'dbtest-password-hash',
        role: Role.MEMBER,
        ...overrides,
      },
    }),
  );
}

export function createInvestment(
  userId: string,
  overrides: Partial<Prisma.InvestmentUncheckedCreateInput> = {},
) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.investment.create({
      data: {
        userId,
        type: InvestmentType.MUTUAL_FUND,
        name: `Test Fund ${n}`,
        unitsOrQuantity: 100,
        purchasePricePerUnit: 50,
        purchaseDate: new Date('2026-04-10T00:00:00.000Z'),
        currentPricePerUnit: 55,
        ...overrides,
      },
    }),
  );
}

export function createFixedDeposit(
  userId: string,
  overrides: Partial<Prisma.FixedDepositUncheckedCreateInput> = {},
) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.fixedDeposit.create({
      data: {
        userId,
        bankName: `SBI FD ${n}`,
        principalAmount: 100000,
        interestRate: 7.25,
        tenureMonths: 12,
        startDate: new Date('2026-04-15T00:00:00.000Z'),
        maturityDate: new Date('2027-04-15T00:00:00.000Z'),
        maturityAmount: 107450,
        ...overrides,
      },
    }),
  );
}

export function createRecurringDeposit(
  userId: string,
  overrides: Partial<Prisma.RecurringDepositUncheckedCreateInput> = {},
) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.recurringDeposit.create({
      data: {
        userId,
        bankName: `HDFC RD ${n}`,
        monthlyInstallment: 5000,
        interestRate: 7.0,
        tenureMonths: 24,
        startDate: new Date('2026-04-15T00:00:00.000Z'),
        maturityDate: new Date('2028-04-15T00:00:00.000Z'),
        maturityAmount: 129000,
        ...overrides,
      },
    }),
  );
}

export function createGoldHolding(
  userId: string,
  overrides: Partial<Prisma.GoldHoldingUncheckedCreateInput> = {},
) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.goldHolding.create({
      data: {
        userId,
        type: GoldType.SGB,
        description: `SGB Tranche ${n}`,
        quantityGrams: 10,
        purchasePricePerGram: 6500,
        currentPricePerGram: 7200,
        purchaseDate: new Date('2026-04-20T00:00:00.000Z'),
        ...overrides,
      },
    }),
  );
}

export function createRealEstate(
  userId: string,
  overrides: Partial<Prisma.RealEstateUncheckedCreateInput> = {},
) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.realEstate.create({
      data: {
        userId,
        propertyType: PropertyType.RESIDENTIAL,
        propertyName: `Flat ${n}`,
        location: 'Bengaluru',
        purchasePrice: 8000000,
        currentValue: 9500000,
        purchaseDate: new Date('2024-05-01T00:00:00.000Z'),
        ...overrides,
      },
    }),
  );
}

export function createSIP(
  userId: string,
  investmentId: string,
  overrides: Partial<Prisma.SIPUncheckedCreateInput> = {},
) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.sIP.create({
      data: {
        userId,
        investmentId,
        fundName: `Index SIP ${n}`,
        monthlyAmount: 10000,
        sipDate: 5,
        startDate: new Date('2026-04-05T00:00:00.000Z'),
        ...overrides,
      },
    }),
  );
}

export function createSubscription(
  userId: string,
  overrides: Partial<Prisma.SubscriptionUncheckedCreateInput> = {},
) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.subscription.create({
      data: {
        userId,
        name: `Sub ${n}`,
        startDate: new Date('2026-04-01T00:00:00.000Z'),
        ...overrides,
      },
    }),
  );
}

export function createTransaction(
  userId: string,
  overrides: Partial<Prisma.TransactionUncheckedCreateInput> = {},
) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.transaction.create({
      data: {
        userId,
        type: TransactionType.EXPENSE,
        amount: 1000,
        description: `Transaction ${n}`,
        date: new Date('2026-06-15T10:00:00.000Z'),
        ...overrides,
      },
    }),
  );
}

export function createRecurringRule(
  userId: string,
  overrides: Partial<Prisma.RecurringRuleUncheckedCreateInput> = {},
) {
  const n = nextSeq();
  return withRealTenant(() =>
    prisma.recurringRule.create({
      data: {
        userId,
        frequency: RecurringFrequency.MONTHLY,
        nextRunDate: new Date('2026-06-15T00:00:00.000Z'),
        amount: 5000,
        type: TransactionType.EXPENSE,
        description: `Rule ${n}`,
        ...overrides,
      },
    }),
  );
}
