/**
 * The demo family: `npm run seed:demo` builds (or rebuilds) a made-up household in a
 * database of its own (src/config/demoDatabase.ts), so the demo never shares a database
 * with the family's real money:
 *
 *   Rohan Sharma   demo-admin@user.local   the admin: sees everyone, switches between them
 *   Priya Sharma   demo@user.local         a member: sees only her own money
 *   Ramesh Sharma  demo-parent@user.local  Rohan's retired father: pension, deposits, medical
 *
 * About thirteen months of salary and spending, budgets, subscriptions, deposits, funds
 * with SIPs, gold, a flat Rohan and Priya own half each with its home loan, insurance, tax
 * profiles and monthly net-worth snapshots, dated up to today.
 *
 * It creates the demo database when there is none (the database user needs CREATEDB),
 * brings it to the app's schema, empties it and builds the family again, so running it
 * later brings the demo up to date. It refuses to touch a database that is not the demo's
 * or that holds anyone but the demo family.
 *
 *   npm run seed:demo              create or rebuild the demo family
 *   npm run seed:demo -- --remove  empty the demo database (the sign-in page stops offering it)
 *
 * The server keeps the demo read-only (src/config/demo.ts) and serves demo sign-ins from
 * this database (src/config/tenant.ts); the sign-in page offers the admin and the member.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import {
  DEMO_ADMIN_EMAIL, DEMO_EMAILS, DEMO_MEMBER_EMAIL, DEMO_PARENT_EMAIL, DEMO_PASSWORD,
} from '../src/config/demoAccount';
import { DEMO_DATABASE_SUFFIX, databaseNameOf, demoDatabaseUrl } from '../src/config/demoDatabase';
import { computeEmi } from '../src/utils/loanMath';
import { getDefaultCategoryStyle } from '../src/utils/categoryStyle';
import { BOOTSTRAP_CATEGORIES } from './bootstrapCategories';
import { demoClient, demoDatabaseExists, familyDatabaseUrl, migrateDemoDatabase } from './demoDb';

const BCRYPT_ROUNDS = 12;
const IST_OFFSET_MS = 330 * 60_000;
/** Building the family is one transaction: everything or nothing. */
const BUILD_TIMEOUT_MS = 300_000;

// ─── Dates (all in IST) ────────────────────────────────────────────────────────

interface Day { y: number; m: number; d: number } // m is 0-based

/** The instant `hour`:00 IST on that day. Days past the month's end roll over. */
function at(day: Day, hour = 0): Date {
  return new Date(Date.UTC(day.y, day.m, day.d, hour) - IST_OFFSET_MS);
}
function todayIST(): Day {
  const now = new Date(Date.now() + IST_OFFSET_MS);
  return { y: now.getUTCFullYear(), m: now.getUTCMonth(), d: now.getUTCDate() };
}
function addMonths(day: Day, months: number): Day {
  const first = new Date(Date.UTC(day.y, day.m + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return { y: first.getUTCFullYear(), m: first.getUTCMonth(), d: Math.min(day.d, last) };
}
function addDays(day: Day, days: number): Day {
  const t = new Date(Date.UTC(day.y, day.m, day.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() };
}
function daysIn(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}
function cmp(a: Day, b: Day): number {
  return (a.y - b.y) * 10_000 + (a.m - b.m) * 100 + (a.d - b.d);
}
/** "2025-26" for any day from 1 Apr 2025 to 31 Mar 2026. */
function fyOf(day: Day): string {
  const start = day.m >= 3 ? day.y : day.y - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

// ─── Deterministic randomness ──────────────────────────────────────────────────

/** mulberry32: the same seed gives the same demo on every run. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
    /** A rupee amount between lo and hi, rounded to `step`. */
    amount: (lo: number, hi: number, step = 10) => Math.round((lo + next() * (hi - lo)) / step) * step,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

interface LoanPlan {
  principal: number;
  rate: number;
  emi: number;
  tenureMonths: number;
  disbursed: Day;
  firstEmi: Day;
  outstanding: number;
  rateChange: { effectiveFrom: Day; oldRate: number; newRate: number; oldEmi: number; newEmi: number };
  prepayment: { date: Day; amount: number; tenureReduced: number };
  /** Every EMI paid so far, with the amount and the balance left after it. */
  emis: Array<{ day: Day; amount: number; balanceAfter: number }>;
}

/**
 * A ₹50 lakh home loan taken three years before the demo starts, replayed month by month
 * the way the app's schedule does: a repo-rate cut that kept the tenure and lowered the
 * EMI, then a ₹2 lakh prepayment that kept the EMI and shortened the tenure.
 */
function planLoan(start: Day, today: Day): LoanPlan {
  const principal = 5_000_000;
  const tenure = 240;
  const disbursed = { ...addMonths(start, -36), d: 1 };
  const firstEmi = { ...addMonths(disbursed, 1), d: 5 };
  const rateChange = { effectiveFrom: { ...addMonths(start, 3), d: 1 }, oldRate: 8.5, newRate: 8.25, oldEmi: 0, newEmi: 0 };
  const prepayment = { date: { ...addMonths(start, 6), d: 20 }, amount: 200_000, tenureReduced: 0 };

  let balance = principal;
  let rate = rateChange.oldRate;
  let emi = computeEmi(principal, rate, tenure)!;
  let rateApplied = false;
  let prepaid = false;
  const emis: LoanPlan['emis'] = [];

  for (let n = 0; n < tenure; n += 1) {
    const day = addMonths(firstEmi, n);
    if (cmp(day, today) > 0) break;
    if (!rateApplied && cmp(rateChange.effectiveFrom, day) <= 0) {
      rateChange.oldEmi = emi;
      rate = rateChange.newRate;
      emi = computeEmi(balance, rate, tenure - n)!;
      rateChange.newEmi = emi;
      rateApplied = true;
    }
    if (!prepaid && cmp(prepayment.date, day) < 0) {
      // Same EMI, fewer of them: the months left before and after the prepayment.
      const before = monthsToClear(balance, rate, emi);
      balance -= prepayment.amount;
      prepayment.tenureReduced = before - monthsToClear(balance, rate, emi);
      prepaid = true;
    }
    const interest = (balance * rate) / 1200;
    const amount = Math.min(emi, round2(balance + interest));
    balance = round2(balance + interest - amount);
    emis.push({ day, amount, balanceAfter: balance });
  }

  return {
    principal, rate, emi, tenureMonths: tenure - prepayment.tenureReduced, disbursed, firstEmi,
    outstanding: balance, rateChange, prepayment, emis,
  };
}

/** EMIs needed to clear `balance` at `rate` paying `emi` a month. */
function monthsToClear(balance: number, rate: number, emi: number): number {
  let b = balance;
  let n = 0;
  while (b > 0.5 && n < 600) {
    b = b + (b * rate) / 1200 - emi;
    n += 1;
  }
  return n;
}

/** A fund's NAV in each month of the demo: a steady climb with a little noise. */
function navPath(start: number, months: number, drift: number, r: ReturnType<typeof rng>): number[] {
  const out: number[] = [];
  let nav = start;
  for (let i = 0; i < months; i += 1) {
    out.push(round2(nav));
    nav *= 1 + drift + (r.next() - 0.5) * 0.04;
  }
  return out;
}

// ─── Categories ────────────────────────────────────────────────────────────────

type CategoryKey =
  | 'Salary' | 'Pension' | 'Interest' | 'Dividend' | 'Cashback'
  | 'Groceries' | 'Fruits and Vegies' | 'Restaurants' | 'Food and Beverages' | 'Transport'
  | 'Shopping' | 'Medical' | 'Househelp' | 'School' | 'Holiday' | 'Interior' | 'Subscriptions'
  | 'Netflix' | 'Amazon Prime';

/** What the demo needs beyond the categories every family starts with. */
const EXTRA_CATEGORIES: Array<{ name: CategoryKey; type: 'INCOME' | 'EXPENSE' }> = [
  { name: 'Pension', type: 'INCOME' },
  { name: 'Interest', type: 'INCOME' },
  { name: 'Cashback', type: 'INCOME' },
  { name: 'Transport', type: 'EXPENSE' },
  { name: 'Shopping', type: 'EXPENSE' },
  { name: 'Househelp', type: 'EXPENSE' },
  { name: 'School', type: 'EXPENSE' },
  { name: 'Holiday', type: 'EXPENSE' },
  { name: 'Interior', type: 'EXPENSE' },
];

/** The family's categories: the ones every family starts with, then the demo's extras. */
async function createCategories(tx: Prisma.TransactionClient): Promise<(key: CategoryKey | null) => string | null> {
  const ids = new Map<string, string>();
  for (const c of BOOTSTRAP_CATEGORIES) {
    const created = await tx.category.create({
      data: {
        name: c.name, type: c.type, icon: c.icon, color: c.color, userId: null, isDefault: false,
        parentId: c.parentName ? ids.get(c.parentName) ?? null : null,
      },
    });
    ids.set(c.name, created.id);
  }
  for (const c of EXTRA_CATEGORIES) {
    const style = getDefaultCategoryStyle(c.name, c.type);
    const created = await tx.category.create({
      data: { name: c.name, type: c.type, icon: style.icon, color: style.color, userId: null, isDefault: false },
    });
    ids.set(c.name, created.id);
  }
  return (key) => (key ? ids.get(key) ?? null : null);
}

// ─── The ledger ────────────────────────────────────────────────────────────────

interface TxRow {
  /** Which of the person's accounts it moves. */
  account: string;
  categoryKey: CategoryKey | null;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  paymentMode: Prisma.TransactionCreateManyInput['paymentMode'];
  description: string;
  date: Date;
  loanId?: string;
  insurancePolicyId?: string;
  subscriptionId?: string;
  /** A SIP debit: which of the person's SIPs, and the units it bought at what NAV. */
  sip?: { index: number; units: number; nav: number };
  /** Links the two legs of a transfer, as the app's own transfers do. */
  transferPairId?: string;
}

/** Rows dated after now are dropped: the demo has no future transactions. */
function ledger() {
  const rows: TxRow[] = [];
  return { rows, push: (row: TxRow) => { if (row.date.getTime() <= Date.now()) rows.push(row); } };
}

interface Account { id: string; opening: number }

/**
 * Writes a person's transactions (each SIP debit pointing at the units it bought) and
 * sets each account's balance: the opening figure plus every transaction since.
 */
async function writeLedger(
  tx: Prisma.TransactionClient,
  userId: string,
  accounts: Record<string, Account>,
  sips: Array<{ id: string; investmentId: string }>,
  rows: TxRow[],
  cat: (key: CategoryKey | null) => string | null,
): Promise<Record<string, number>> {
  rows.sort((a, b) => a.date.getTime() - b.date.getTime());
  const sipTxIds = new Map<TxRow, string>();
  for (const row of rows) {
    if (!row.sip) continue;
    const created = await tx.sIPTransaction.create({
      data: { investmentId: sips[row.sip.index].investmentId, date: row.date, units: row.sip.units, nav: row.sip.nav, amount: row.amount, type: 'BUY' },
    });
    sipTxIds.set(row, created.id);
  }
  await tx.transaction.createMany({
    data: rows.map((row) => ({
      userId,
      bankAccountId: accounts[row.account].id,
      categoryId: cat(row.categoryKey),
      amount: row.amount,
      type: row.type,
      paymentMode: row.paymentMode,
      description: row.description,
      date: row.date,
      isRecurring: Boolean(row.subscriptionId),
      loanId: row.loanId ?? null,
      insurancePolicyId: row.insurancePolicyId ?? null,
      subscriptionId: row.subscriptionId ?? null,
      sipId: row.sip ? sips[row.sip.index].id : null,
      sipTransactionId: sipTxIds.get(row) ?? null,
      transferPairId: row.transferPairId ?? null,
    })),
  });
  const balances: Record<string, number> = {};
  for (const [key, account] of Object.entries(accounts)) {
    const net = rows.filter((row) => row.account === key).reduce((sum, row) => sum + (row.type === 'INCOME' ? row.amount : -row.amount), 0);
    balances[key] = round2(account.opening + net);
    await tx.bankAccount.update({ where: { id: account.id }, data: { currentBalance: balances[key] } });
  }
  return balances;
}

interface Holdings { fixedDeposits: number; recurringDeposits: number; investments: number; gold: number; realEstate: number; loans: number }

/**
 * A net-worth snapshot on the 1st of each month after the first: bank balances replayed
 * from the ledger, everything else from `holdings` (month index, progress through the
 * year from 0 to 1, and the instant the month starts).
 */
function snapshotsFor(
  userId: string,
  months: Day[],
  rows: TxRow[],
  accounts: Record<string, Account>,
  holdings: (i: number, progress: number, monthStart: Date) => Holdings,
): Prisma.NetWorthSnapshotCreateManyInput[] {
  const running: Record<string, number> = Object.fromEntries(Object.entries(accounts).map(([k, a]) => [k, a.opening]));
  let rowIndex = 0;
  const out: Prisma.NetWorthSnapshotCreateManyInput[] = [];
  for (let i = 0; i < months.length - 1; i += 1) {
    const monthStart = at({ ...months[i + 1], d: 1 });
    while (rowIndex < rows.length && rows[rowIndex].date < monthStart) {
      const row = rows[rowIndex++];
      running[row.account] += row.type === 'INCOME' ? row.amount : -row.amount;
    }
    const h = holdings(i, i / (months.length - 1), monthStart);
    const bank = round2(Object.values(running).reduce((a, b) => a + b, 0));
    const totalAssets = round2(bank + h.fixedDeposits + h.recurringDeposits + h.investments + h.gold + h.realEstate);
    out.push({
      userId, snapshotDate: monthStart,
      bankBalances: bank, fixedDeposits: h.fixedDeposits, recurringDeposits: h.recurringDeposits, investments: round2(h.investments),
      gold: round2(h.gold), realEstate: round2(h.realEstate), loans: round2(h.loans), creditCards: 0,
      totalAssets, totalLiabilities: round2(h.loans), netWorth: round2(totalAssets - h.loans),
    });
  }
  return out;
}

/** Monthly everyday spending, from a table of how much of what and how it is paid. */
interface Everyday { key: CategoryKey; count: [number, number]; range: [number, number]; modes: Array<'UPI' | 'CARD' | 'CASH'> }

function pushEveryday(push: (row: TxRow) => void, r: ReturnType<typeof rng>, month: Day, table: Everyday[], bank: string) {
  let cashSpent = 0;
  for (const spend of table) {
    const count = r.int(spend.count[0], spend.count[1]);
    for (let n = 0; n < count; n += 1) {
      const mode = r.pick(spend.modes);
      const amount = r.amount(spend.range[0], spend.range[1]);
      if (mode === 'CASH') cashSpent += amount;
      push({
        account: mode === 'CASH' ? 'cash' : bank,
        categoryKey: spend.key,
        amount,
        type: 'EXPENSE',
        paymentMode: mode,
        description: r.pick(MERCHANTS[spend.key] ?? [spend.key]),
        date: at({ ...month, d: r.int(1, daysIn(month.y, month.m)) }, r.int(8, 21)),
      });
    }
  }
  // An ATM withdrawal on the 1st, before any spending, covers the month's cash in
  // round ₹500s, so the wallet never runs below what it opened with.
  if (cashSpent > 0) {
    const amount = Math.ceil(cashSpent / 500) * 500;
    const date = at({ ...month, d: 1 }, 7);
    const transferPairId = randomUUID();
    push({ account: bank, categoryKey: null, amount, type: 'EXPENSE', paymentMode: 'CARD', description: 'ATM withdrawal', date, transferPairId });
    push({ account: 'cash', categoryKey: null, amount, type: 'INCOME', paymentMode: 'CARD', description: 'ATM withdrawal', date, transferPairId });
  }
}

const MERCHANTS: Partial<Record<CategoryKey, readonly string[]>> = {
  Groceries: ['BigBasket', 'DMart', 'Zepto', 'Blinkit', 'More Supermarket', 'Nature\'s Basket'],
  'Fruits and Vegies': ['Vegetable vendor', 'Fruit stall', 'Sunday market', 'Hopcoms'],
  Restaurants: ['Truffles', 'Meghana Foods', 'Toit', 'MTR', 'Empire Restaurant', 'Vidyarthi Bhavan'],
  'Food and Beverages': ['Swiggy', 'Zomato', 'Third Wave Coffee', 'Starbucks', 'Chai Point', 'Swiggy Instamart'],
  Transport: ['Uber', 'Ola', 'Rapido', 'Namma Metro recharge', 'BMTC pass'],
  Shopping: ['Amazon', 'Myntra', 'Flipkart', 'Decathlon', 'Croma', 'IKEA'],
  Medical: ['Apollo Pharmacy', 'MedPlus', 'Practo consultation', 'Manipal Hospital', 'Lab tests — Thyrocare'],
};

// ─── The household ─────────────────────────────────────────────────────────────

/** What every person's build shares: the calendar, the categories, the flat's loan. */
interface Household {
  today: Day;
  start: Day;
  months: Day[];
  /** The April after the demo starts, when salaries go up. */
  hikeFrom: Day;
  cat: (key: CategoryKey | null) => string | null;
  loan: LoanPlan;
  /** The flat's value through the year, and Rohan's and Priya's share of it and the loan. */
  flatValue: (progress: number) => number;
  share: number;
}

/** The next `d` of a month on or after today. */
function nextDay(today: Day, d: number): Day {
  const thisMonth = { ...today, d };
  return cmp(thisMonth, today) > 0 ? thisMonth : { ...addMonths(today, 1), d };
}

/** Loan outstanding at the start of a month, from the replayed EMIs. */
function loanBalanceAt(loan: LoanPlan, monthStart: Date): number {
  return [...loan.emis].reverse().find((e) => at(e.day, 7) < monthStart)?.balanceAfter ?? loan.principal;
}

/**
 * Rohan, the admin: the main salary, the household's groceries, school fees and holidays,
 * two funds with SIPs, two stocks and PPF, deposits, gold, the flat and its home loan
 * (owned half each with Priya), the family's health cover and his term cover, Netflix
 * and Prime.
 */
async function buildRohan(tx: Prisma.TransactionClient, h: Household, userId: string, priyaId: string) {
  const r = rng(2026);
  const { today, start, months, cat, loan } = h;
  const notAfterToday = (day: Day) => cmp(day, today) <= 0;
  const anchorDay = addDays(start, -1);

  const accounts: Record<string, Account> = {
    salary: { id: (await tx.bankAccount.create({ data: { userId, bankName: 'HDFC Bank', accountType: 'SALARY', accountNumberLast4: '4821', ifscPrefix: 'HDFC', openingBalance: 300_000, openingBalanceDate: at(anchorDay), currentBalance: 300_000 } })).id, opening: 300_000 },
    cash: { id: (await tx.bankAccount.create({ data: { userId, bankName: 'Cash', accountType: 'CASH', isCashAccount: true, openingBalance: 35_000, openingBalanceDate: at(anchorDay), currentBalance: 35_000 } })).id, opening: 35_000 },
  };
  const salaryId = accounts.salary.id;

  // Funds with SIPs, two stocks and PPF.
  const ppfasNav = navPath(78.4, months.length, 0.011, r);
  const elssNav = navPath(46.2, months.length, 0.009, r);
  const ppfas = await tx.investment.create({
    data: {
      userId, type: 'MUTUAL_FUND', name: 'Parag Parikh Flexi Cap Fund — Direct Growth', folioNumber: '91055421/88',
      unitsOrQuantity: 1712.406, purchasePricePerUnit: 61.8, purchaseDate: at(addMonths(start, -18)),
      currentPricePerUnit: round2(ppfasNav[ppfasNav.length - 1] * 1.004),
    },
  });
  const elss = await tx.investment.create({
    data: {
      userId, type: 'ELSS', name: 'Mirae Asset ELSS Tax Saver Fund — Direct Growth', folioNumber: '79912034',
      unitsOrQuantity: 408.115, purchasePricePerUnit: 40.1, purchaseDate: at(addMonths(start, -8)),
      currentPricePerUnit: round2(elssNav[elssNav.length - 1] * 1.003), isTaxSaving: true,
      lockInEndDate: at(addMonths(start, 28)),
    },
  });
  await tx.investment.createMany({
    data: [
      { userId, type: 'STOCKS_INDIA', name: 'Infosys Ltd', tickerSymbolNSE: 'INFY', exchange: 'NSE', unitsOrQuantity: 40, purchasePricePerUnit: 1452, purchaseDate: at(addMonths(start, -20)), currentPricePerUnit: 1618 },
      { userId, type: 'STOCKS_INDIA', name: 'HDFC Bank Ltd', tickerSymbolNSE: 'HDFCBANK', exchange: 'NSE', unitsOrQuantity: 25, purchasePricePerUnit: 1524, purchaseDate: at(addMonths(start, -26)), currentPricePerUnit: 1742 },
      { userId, type: 'PPF', name: 'PPF — SBI', unitsOrQuantity: 1, purchasePricePerUnit: 350_000, purchaseDate: at(addMonths(start, -60)), currentPricePerUnit: 412_500, isTaxSaving: true },
    ],
  });
  const sips = [
    await tx.sIP.create({ data: { userId, investmentId: ppfas.id, fundName: 'Parag Parikh Flexi Cap Fund', monthlyAmount: 10_000, sipDate: 10, startDate: at(addMonths(start, -18)), bankAccountId: salaryId } }),
    await tx.sIP.create({ data: { userId, investmentId: elss.id, fundName: 'Mirae Asset ELSS Tax Saver Fund', monthlyAmount: 5_000, sipDate: 10, startDate: at(addMonths(start, -8)), bankAccountId: salaryId } }),
  ];
  const sipNav = [ppfasNav, elssNav];

  // Deposits.
  const fdBigStart = addMonths(start, 2);
  const fdSmallMaturity = addDays(today, 25);
  const fdSmallStart = addMonths(fdSmallMaturity, -12);
  await tx.fixedDeposit.createMany({
    data: [
      { userId, bankAccountId: salaryId, bankName: 'State Bank of India', principalAmount: 300_000, interestRate: 7.1, tenureMonths: 24, startDate: at(fdBigStart), maturityDate: at(addMonths(fdBigStart, 24)), maturityAmount: round2(300_000 * (1 + 0.071 / 4) ** 8), interestPayoutType: 'CUMULATIVE' },
      { userId, bankAccountId: salaryId, bankName: 'HDFC Bank', principalAmount: 100_000, interestRate: 6.8, tenureMonths: 12, startDate: at(fdSmallStart), maturityDate: at(fdSmallMaturity), maturityAmount: round2(100_000 * (1 + 0.068 / 4) ** 4), interestPayoutType: 'CUMULATIVE' },
    ],
  });
  const rdStart = { ...addMonths(start, 4), d: 7 };
  const rdPaid = months.filter((m) => cmp({ ...m, d: 7 }, rdStart) >= 0 && notAfterToday({ ...m, d: 7 })).length;
  await tx.recurringDeposit.create({
    data: {
      userId, bankAccountId: salaryId, bankName: 'HDFC Bank', monthlyInstallment: 5_000, interestRate: 6.5, tenureMonths: 12,
      startDate: at(rdStart), maturityDate: at(addMonths(rdStart, 12)), maturityAmount: 61_786,
      totalDeposited: rdPaid * 5_000, installmentsPaid: rdPaid,
    },
  });

  // Gold.
  await tx.goldHolding.createMany({
    data: [
      { userId, type: 'SGB', description: 'SGB 2023-24 Series II', quantityGrams: 20, purchasePricePerGram: 5923, currentPricePerGram: 12_850, purchaseDate: at(addMonths(start, -27)) },
      { userId, type: 'PHYSICAL', description: 'Gold coins', quantityGrams: 20, purchasePricePerGram: 3810, currentPricePerGram: 12_850, purchaseDate: at(addMonths(start, -73)) },
    ],
  });

  // The flat and its home loan: Rohan's, owned half each with Priya.
  const owners = { create: [{ userId, sharePercent: 50 }, { userId: priyaId, sharePercent: 50 }] };
  const flat = await tx.realEstate.create({
    data: {
      userId, propertyType: 'RESIDENTIAL', propertyName: '2BHK, Whitefield', location: 'Whitefield, Bengaluru',
      purchasePrice: 7_200_000, currentValue: 8_800_000, purchaseDate: at(addDays(loan.disbursed, -11)),
      owners,
      asset: { create: { userId, assetType: 'PROPERTY', name: '2BHK, Whitefield', value: 8_800_000, purchaseDate: at(addDays(loan.disbursed, -11)) } },
    },
    include: { asset: true },
  });
  // outstandingBalance is the amortised balance today, as a statement would show it: the
  // figure a user enters. Linked EMIs only record payments; they don't move it.
  const homeLoan = await tx.loan.create({
    data: {
      userId, bankAccountId: salaryId, lenderName: 'HDFC Bank', loanAccountNumber: 'HL••••7310', loanType: 'HOME',
      principalAmount: loan.principal, outstandingBalance: loan.outstanding, interestRate: loan.rate, emiAmount: loan.emi,
      emiDate: 5, tenureMonths: loan.tenureMonths, disbursementDate: at(loan.disbursed), firstEmiDate: at(loan.firstEmi),
      endDate: at(addMonths(loan.firstEmi, loan.tenureMonths - 1)), isTaxDeductible: true, section24bEligible: true,
      rateType: 'FLOATING', rateBenchmark: 'REPO', rateSpread: 2.75, rateResetRule: 'ON_BENCHMARK_CHANGE', rateChangeAdjust: 'KEEP_TENURE',
      assetId: flat.asset?.id ?? null,
      owners,
      prepayments: { create: [{ amount: loan.prepayment.amount, date: at(loan.prepayment.date, 11), tenureReduced: loan.prepayment.tenureReduced, notes: 'Part of the annual bonus' }] },
      rateChanges: {
        create: [{
          effectiveFrom: at(loan.rateChange.effectiveFrom), reason: 'BENCHMARK_CHANGED', adjust: 'KEEP_TENURE',
          oldRate: loan.rateChange.oldRate, newRate: loan.rateChange.newRate, oldEmi: loan.rateChange.oldEmi, newEmi: loan.rateChange.newEmi,
          createdByUserId: userId, appliedAt: at(loan.rateChange.effectiveFrom),
        }],
      },
    },
  });
  await tx.realEstate.update({ where: { id: flat.id }, data: { loanId: homeLoan.id } });

  // Insurance.
  const health = await tx.insurancePolicy.create({
    data: {
      userId, policyType: 'HEALTH', providerName: 'Star Health', policyNumber: 'P/171100/01/2026/004512', policyName: 'Family Health Optima',
      sumAssured: 1_000_000, premiumAmount: 24_180, premiumFrequency: 'ANNUALLY', premiumDueDate: 18,
      startDate: at({ ...addMonths(start, -16), d: 18 }), is80dEligible: true,
    },
  });
  const term = await tx.insurancePolicy.create({
    data: {
      userId, policyType: 'TERM_LIFE', providerName: 'HDFC Life', policyNumber: '23918844', policyName: 'Click 2 Protect Super',
      sumAssured: 15_000_000, premiumAmount: 14_520, premiumFrequency: 'ANNUALLY', premiumDueDate: 12,
      startDate: at({ ...addMonths(start, -22), d: 12 }), endDate: at({ ...addMonths(start, 338), d: 12 }), is80cEligible: true,
    },
  });

  // Subscriptions, each with its price and the rule that posts it; and his salary's rule.
  const netflixDay = 15;
  const primeMonth = addMonths(start, 3).m;
  const netflix = await tx.subscription.create({
    data: {
      userId, name: 'Netflix', vendor: 'Netflix', status: 'ACTIVE', startDate: at(addMonths(start, -30)),
      prices: { create: [{ amount: 649, effectiveFrom: at(addMonths(start, -30)) }] },
    },
  });
  const prime = await tx.subscription.create({
    data: {
      userId, name: 'Amazon Prime', vendor: 'Amazon', status: 'ACTIVE', startDate: at({ y: start.y - 2, m: primeMonth, d: 3 }),
      prices: { create: [{ amount: 1_499, effectiveFrom: at({ y: start.y - 2, m: primeMonth, d: 3 }) }] },
    },
  });
  const primeThisYear = { y: today.y, m: primeMonth, d: 3 };
  const nextPrime = cmp(primeThisYear, today) > 0 ? primeThisYear : { ...primeThisYear, y: today.y + 1 };
  const pay = (month: Day) => (cmp(month, h.hikeFrom) >= 0 ? 156_600 : 145_000);
  await tx.recurringRule.createMany({
    data: [
      { userId, frequency: 'MONTHLY', nextRunDate: at(nextDay(today, netflixDay)), amount: 649, type: 'EXPENSE', description: 'Netflix', categoryId: cat('Netflix'), bankAccountId: salaryId, paymentMode: 'CARD', subscriptionId: netflix.id },
      { userId, frequency: 'YEARLY', nextRunDate: at(nextPrime), amount: 1_499, type: 'EXPENSE', description: 'Amazon Prime', categoryId: cat('Amazon Prime'), bankAccountId: salaryId, paymentMode: 'CARD', subscriptionId: prime.id },
      { userId, frequency: 'MONTHLY', nextRunDate: at(nextDay(today, 1), 9), amount: pay(today), type: 'INCOME', description: 'Salary — Northwind Analytics Pvt Ltd', categoryId: cat('Salary'), bankAccountId: salaryId, paymentMode: 'NEFT' },
    ],
  });

  for (const b of [
    { key: 'Groceries', amount: 18_000 }, { key: 'Restaurants', amount: 6_000 }, { key: 'Food and Beverages', amount: 4_000 },
    { key: 'Transport', amount: 4_000 }, { key: 'Shopping', amount: 8_000 },
  ] as Array<{ key: CategoryKey; amount: number }>) {
    const categoryId = cat(b.key);
    if (categoryId) await tx.budget.create({ data: { userId, categoryId, amount: b.amount, period: 'MONTHLY' } });
  }

  // ── Transactions ──
  const { rows, push } = ledger();
  const everyday: Everyday[] = [
    { key: 'Groceries', count: [9, 11], range: [700, 3200], modes: ['UPI', 'CARD'] },
    { key: 'Fruits and Vegies', count: [5, 7], range: [180, 650], modes: ['CASH'] },
    { key: 'Restaurants', count: [3, 5], range: [900, 2900], modes: ['CARD'] },
    { key: 'Food and Beverages', count: [10, 13], range: [120, 650], modes: ['UPI'] },
    { key: 'Transport', count: [9, 12], range: [90, 650], modes: ['UPI'] },
    { key: 'Shopping', count: [2, 4], range: [600, 6500], modes: ['CARD', 'UPI'] },
    { key: 'Medical', count: [0, 2], range: [350, 3200], modes: ['UPI', 'CARD'] },
  ];

  months.forEach((month, i) => {
    const day = (d: number) => ({ ...month, d: Math.min(d, daysIn(month.y, month.m)) });
    push({ account: 'salary', categoryKey: 'Salary', amount: pay(month), type: 'INCOME', paymentMode: 'NEFT', description: 'Salary — Northwind Analytics Pvt Ltd', date: at(day(1), 9) });
    push({ account: 'salary', categoryKey: 'Househelp', amount: 6_000, type: 'EXPENSE', paymentMode: 'UPI', description: 'Househelp — monthly', date: at(day(2), 19) });
    push({ account: 'salary', categoryKey: 'Netflix', amount: 649, type: 'EXPENSE', paymentMode: 'CARD', description: 'Netflix', date: at(day(netflixDay), 6), subscriptionId: netflix.id });
    if (month.m === primeMonth) {
      push({ account: 'salary', categoryKey: 'Amazon Prime', amount: 1_499, type: 'EXPENSE', paymentMode: 'CARD', description: 'Amazon Prime', date: at(day(3), 6), subscriptionId: prime.id });
    }
    sips.forEach((sip, s) => {
      const amount = Number(sip.monthlyAmount);
      const nav = sipNav[s][i];
      push({
        account: 'salary', categoryKey: null, amount, type: 'EXPENSE', paymentMode: 'AUTO_DEBIT',
        description: `SIP — ${sip.fundName}`, date: at(day(10), 8),
        sip: { index: s, units: Math.round((amount / nav) * 1000) / 1000, nav },
      });
    });
    if ([0, 3, 6, 9].includes(month.m)) {
      push({ account: 'salary', categoryKey: 'School', amount: 35_000, type: 'EXPENSE', paymentMode: 'NETBANKING', description: 'School fees — term', date: at(day(6), 12) });
    }
    if ([2, 5, 8, 11].includes(month.m)) {
      push({ account: 'salary', categoryKey: 'Interest', amount: r.amount(1_900, 2_600), type: 'INCOME', paymentMode: 'NETBANKING', description: 'Savings interest', date: at(day(31), 18) });
    }
    if (month.m % 2 === 0) {
      push({ account: 'salary', categoryKey: 'Cashback', amount: r.amount(80, 320), type: 'INCOME', paymentMode: 'UPI', description: 'Card cashback', date: at(day(r.int(20, 27)), 10) });
    }
    if (month.m === 5 || month.m === 9) {
      push({ account: 'salary', categoryKey: 'Dividend', amount: month.m === 5 ? 880 : 840, type: 'INCOME', paymentMode: 'NEFT', description: 'Dividend — Infosys Ltd', date: at(day(24), 11) });
    }
    if (month.m === 11) {
      push({ account: 'salary', categoryKey: 'Holiday', amount: 46_500, type: 'EXPENSE', paymentMode: 'CARD', description: 'Holiday — Coorg homestay and travel', date: at(day(22), 14) });
    }
    if (month.m === 4) {
      push({ account: 'salary', categoryKey: 'Holiday', amount: 62_000, type: 'EXPENSE', paymentMode: 'CARD', description: 'Holiday — Goa flights and hotel', date: at(day(12), 14) });
    }
    if (i === 9) {
      push({ account: 'salary', categoryKey: 'Interior', amount: 84_900, type: 'EXPENSE', paymentMode: 'CARD', description: 'Sofa and rug — Pepperfry', date: at(day(14), 16) });
    }
    if (month.m === addMonths(start, -16).m) {
      push({ account: 'salary', categoryKey: null, amount: 24_180, type: 'EXPENSE', paymentMode: 'NETBANKING', description: 'Star Health — renewal', date: at(day(18), 11), insurancePolicyId: health.id });
    }
    if (month.m === addMonths(start, -22).m) {
      push({ account: 'salary', categoryKey: null, amount: 14_520, type: 'EXPENSE', paymentMode: 'NETBANKING', description: 'HDFC Life — term premium', date: at(day(12), 11), insurancePolicyId: term.id });
    }
    pushEveryday(push, r, month, everyday, 'salary');
  });

  for (const emi of loan.emis.filter((e) => cmp(e.day, start) >= 0)) {
    push({ account: 'salary', categoryKey: null, amount: emi.amount, type: 'EXPENSE', paymentMode: 'AUTO_DEBIT', description: 'Home loan EMI — HDFC Bank', date: at(emi.day, 7), loanId: homeLoan.id });
  }
  push({ account: 'salary', categoryKey: null, amount: loan.prepayment.amount, type: 'EXPENSE', paymentMode: 'NETBANKING', description: 'Loan prepayment — HDFC Bank', date: at(loan.prepayment.date, 11), loanId: homeLoan.id });

  const balances = await writeLedger(tx, userId, accounts, sips, rows, cat);

  // The prepayment names its payment, as recordLoanPrepayment does, so cash flow counts it
  // as a prepayment and not an EMI, and the row is locked like a real one.
  const prepaid = await tx.transaction.findFirstOrThrow({
    where: { userId, loanId: homeLoan.id, description: 'Loan prepayment — HDFC Bank' },
    select: { id: true },
  });
  await tx.loanPrepayment.updateMany({ where: { loanId: homeLoan.id }, data: { transactionId: prepaid.id } });

  const fy = fyOf(today);
  const lastFy = fyOf(addMonths(today, -12));
  await tx.taxProfile.createMany({
    data: [
      { userId, fyYear: lastFy, regime: 'OLD', grossSalary: 2_280_000, standardDeduction: 50_000, deduction80C: 150_000, deduction80D: 24_180, deduction24B: 100_000, taxPaidTds: 284_000 },
      { userId, fyYear: fy, regime: 'OLD', grossSalary: 2_460_000, standardDeduction: 50_000, deduction80C: 150_000, deduction80D: 24_180, deduction24B: 100_000, taxPaidTds: 226_800 },
    ],
  });

  const units = (s: number, before: Date) => rows
    .filter((row) => row.sip?.index === s && row.date < before)
    .reduce((sum, row) => sum + (row.sip?.units ?? 0), 0);
  await tx.netWorthSnapshot.createMany({
    data: snapshotsFor(userId, months, rows, accounts, (i, progress, monthStart) => ({
      fixedDeposits: 100_000 + (cmp(months[i], fdBigStart) >= 0 ? 300_000 : 0),
      recurringDeposits: 5_000 * months.slice(0, i + 1).filter((m) => cmp({ ...m, d: 7 }, rdStart) >= 0).length,
      investments: (1712.406 + units(0, monthStart)) * sipNav[0][i] + (408.115 + units(1, monthStart)) * sipNav[1][i]
        + 40 * (1452 + 166 * progress) + 25 * (1524 + 218 * progress) + 350_000 + 62_500 * progress,
      gold: 40 * (10_400 + 2_450 * progress),
      realEstate: h.flatValue(progress) * h.share,
      loans: loanBalanceAt(loan, monthStart) * h.share,
    })),
  });

  return { transactions: rows.length, balances };
}

/**
 * Priya, a member: her own salary and spending, an index fund SIP, a deposit, her
 * jewellery, her term cover, and her half of the flat and its loan (Rohan pays the EMIs).
 */
async function buildPriya(tx: Prisma.TransactionClient, h: Household, userId: string) {
  const r = rng(2027);
  const { today, start, months, cat, loan } = h;
  const anchorDay = addDays(start, -1);

  const accounts: Record<string, Account> = {
    salary: { id: (await tx.bankAccount.create({ data: { userId, bankName: 'ICICI Bank', accountType: 'SALARY', accountNumberLast4: '3307', ifscPrefix: 'ICIC', openingBalance: 180_000, openingBalanceDate: at(anchorDay), currentBalance: 180_000 } })).id, opening: 180_000 },
    cash: { id: (await tx.bankAccount.create({ data: { userId, bankName: 'Cash', accountType: 'CASH', isCashAccount: true, openingBalance: 12_000, openingBalanceDate: at(anchorDay), currentBalance: 12_000 } })).id, opening: 12_000 },
  };
  const salaryId = accounts.salary.id;

  const indexNav = navPath(142.6, months.length, 0.009, r);
  const index = await tx.investment.create({
    data: {
      userId, type: 'MUTUAL_FUND', name: 'UTI Nifty 50 Index Fund — Direct Growth', folioNumber: '50431177',
      unitsOrQuantity: 1402.55, purchasePricePerUnit: 128.4, purchaseDate: at(addMonths(start, -14)),
      currentPricePerUnit: round2(indexNav[indexNav.length - 1] * 1.002),
    },
  });
  const sips = [
    await tx.sIP.create({ data: { userId, investmentId: index.id, fundName: 'UTI Nifty 50 Index Fund', monthlyAmount: 8_000, sipDate: 5, startDate: at(addMonths(start, -14)), bankAccountId: salaryId } }),
  ];

  const fdStart = addMonths(start, 5);
  await tx.fixedDeposit.create({
    data: { userId, bankAccountId: salaryId, bankName: 'Axis Bank', principalAmount: 200_000, interestRate: 7.0, tenureMonths: 18, startDate: at(fdStart), maturityDate: at(addMonths(fdStart, 18)), maturityAmount: round2(200_000 * (1 + 0.07 / 4) ** 6), interestPayoutType: 'CUMULATIVE' },
  });
  await tx.goldHolding.create({
    data: { userId, type: 'PHYSICAL', description: 'Jewellery', quantityGrams: 80, purchasePricePerGram: 4100, currentPricePerGram: 12_850, purchaseDate: at(addMonths(start, -90)) },
  });
  const termMonth = addMonths(start, -14);
  const term = await tx.insurancePolicy.create({
    data: {
      userId, policyType: 'TERM_LIFE', providerName: 'ICICI Prudential Life', policyNumber: '0461773920', policyName: 'iProtect Smart',
      sumAssured: 10_000_000, premiumAmount: 11_200, premiumFrequency: 'ANNUALLY', premiumDueDate: 20,
      startDate: at({ ...termMonth, d: 20 }), endDate: at({ ...addMonths(termMonth, 360), d: 20 }), is80cEligible: true,
    },
  });

  const pay = (month: Day) => (cmp(month, h.hikeFrom) >= 0 ? 134_400 : 128_000);
  await tx.recurringRule.create({
    data: { userId, frequency: 'MONTHLY', nextRunDate: at(nextDay(today, 1), 9), amount: pay(today), type: 'INCOME', description: 'Salary — Lakeside Design Studio', categoryId: cat('Salary'), bankAccountId: salaryId, paymentMode: 'NEFT' },
  });
  for (const b of [{ key: 'Shopping', amount: 8_000 }, { key: 'Food and Beverages', amount: 5_000 }] as Array<{ key: CategoryKey; amount: number }>) {
    const categoryId = cat(b.key);
    if (categoryId) await tx.budget.create({ data: { userId, categoryId, amount: b.amount, period: 'MONTHLY' } });
  }

  const { rows, push } = ledger();
  const everyday: Everyday[] = [
    { key: 'Food and Beverages', count: [10, 14], range: [120, 550], modes: ['UPI'] },
    { key: 'Transport', count: [12, 16], range: [90, 450], modes: ['UPI'] },
    { key: 'Shopping', count: [3, 5], range: [500, 5500], modes: ['CARD', 'UPI'] },
    { key: 'Restaurants', count: [1, 3], range: [800, 2400], modes: ['CARD'] },
    { key: 'Fruits and Vegies', count: [2, 4], range: [150, 500], modes: ['CASH'] },
    { key: 'Medical', count: [0, 1], range: [300, 1500], modes: ['UPI'] },
  ];
  months.forEach((month, i) => {
    const day = (d: number) => ({ ...month, d: Math.min(d, daysIn(month.y, month.m)) });
    push({ account: 'salary', categoryKey: 'Salary', amount: pay(month), type: 'INCOME', paymentMode: 'NEFT', description: 'Salary — Lakeside Design Studio', date: at(day(1), 10) });
    const nav = indexNav[i];
    push({
      account: 'salary', categoryKey: null, amount: 8_000, type: 'EXPENSE', paymentMode: 'AUTO_DEBIT',
      description: 'SIP — UTI Nifty 50 Index Fund', date: at(day(5), 8),
      sip: { index: 0, units: Math.round((8_000 / nav) * 1000) / 1000, nav },
    });
    if (month.m === termMonth.m) {
      push({ account: 'salary', categoryKey: null, amount: 11_200, type: 'EXPENSE', paymentMode: 'NETBANKING', description: 'ICICI Prudential Life — term premium', date: at(day(20), 11), insurancePolicyId: term.id });
    }
    if (month.m % 2 === 1) {
      push({ account: 'salary', categoryKey: 'Cashback', amount: r.amount(60, 240), type: 'INCOME', paymentMode: 'UPI', description: 'Card cashback', date: at(day(r.int(18, 26)), 10) });
    }
    pushEveryday(push, r, month, everyday, 'salary');
  });

  const balances = await writeLedger(tx, userId, accounts, sips, rows, cat);

  const fy = fyOf(today);
  const lastFy = fyOf(addMonths(today, -12));
  await tx.taxProfile.createMany({
    data: [
      { userId, fyYear: lastFy, regime: 'NEW', grossSalary: 1_536_000, standardDeduction: 75_000, taxPaidTds: 140_400 },
      { userId, fyYear: fy, regime: 'NEW', grossSalary: 1_612_800, standardDeduction: 75_000, taxPaidTds: 98_600 },
    ],
  });

  const units = (before: Date) => rows.filter((row) => row.sip && row.date < before).reduce((sum, row) => sum + (row.sip?.units ?? 0), 0);
  await tx.netWorthSnapshot.createMany({
    data: snapshotsFor(userId, months, rows, accounts, (i, progress, monthStart) => ({
      fixedDeposits: cmp(months[i], fdStart) >= 0 ? 200_000 : 0,
      recurringDeposits: 0,
      investments: (1402.55 + units(monthStart)) * indexNav[i],
      gold: 80 * (10_400 + 2_450 * progress),
      realEstate: h.flatValue(progress) * h.share,
      loans: loanBalanceAt(loan, monthStart) * h.share,
    })),
  });

  return { transactions: rows.length, balances };
}

/**
 * Ramesh, Rohan's retired father: a pension, two senior-citizen deposits, his own health
 * cover, and mostly medical spending. He has no sign-in button; the admin sees him
 * through the member switcher.
 */
async function buildRamesh(tx: Prisma.TransactionClient, h: Household, userId: string) {
  const r = rng(2028);
  const { today, start, months, cat } = h;
  const anchorDay = addDays(start, -1);

  const accounts: Record<string, Account> = {
    savings: { id: (await tx.bankAccount.create({ data: { userId, bankName: 'State Bank of India', accountType: 'SAVINGS', accountNumberLast4: '9054', ifscPrefix: 'SBIN', openingBalance: 240_000, openingBalanceDate: at(anchorDay), currentBalance: 240_000 } })).id, opening: 240_000 },
    cash: { id: (await tx.bankAccount.create({ data: { userId, bankName: 'Cash', accountType: 'CASH', isCashAccount: true, openingBalance: 18_000, openingBalanceDate: at(anchorDay), currentBalance: 18_000 } })).id, opening: 18_000 },
  };
  const savingsId = accounts.savings.id;

  const fdOldStart = addMonths(start, -10);
  const fdNewStart = addMonths(start, 3);
  await tx.fixedDeposit.createMany({
    data: [
      { userId, bankAccountId: savingsId, bankName: 'State Bank of India', principalAmount: 500_000, interestRate: 7.75, tenureMonths: 36, startDate: at(fdOldStart), maturityDate: at(addMonths(fdOldStart, 36)), maturityAmount: round2(500_000 * (1 + 0.0775 / 4) ** 12), interestPayoutType: 'CUMULATIVE' },
      { userId, bankAccountId: savingsId, bankName: 'Canara Bank', principalAmount: 300_000, interestRate: 7.6, tenureMonths: 24, startDate: at(fdNewStart), maturityDate: at(addMonths(fdNewStart, 24)), maturityAmount: round2(300_000 * (1 + 0.076 / 4) ** 8), interestPayoutType: 'CUMULATIVE' },
    ],
  });
  const coverMonth = addMonths(start, -30);
  const health = await tx.insurancePolicy.create({
    data: {
      userId, policyType: 'HEALTH', providerName: 'Care Health', policyNumber: '81223409', policyName: 'Care Senior',
      sumAssured: 500_000, premiumAmount: 38_500, premiumFrequency: 'ANNUALLY', premiumDueDate: 8,
      startDate: at({ ...coverMonth, d: 8 }), is80dEligible: true,
    },
  });

  const PENSION = 52_000;
  await tx.recurringRule.create({
    data: { userId, frequency: 'MONTHLY', nextRunDate: at(nextDay(today, 1), 9), amount: PENSION, type: 'INCOME', description: 'Pension — SBI CPPC', categoryId: cat('Pension'), bankAccountId: savingsId, paymentMode: 'NEFT' },
  });
  const medical = cat('Medical');
  if (medical) await tx.budget.create({ data: { userId, categoryId: medical, amount: 9_000, period: 'MONTHLY' } });

  // The fruit and vegetable stalls take cash; the pharmacy and the clinic take UPI too.
  const { rows, push } = ledger();
  const everyday: Everyday[] = [
    { key: 'Medical', count: [4, 6], range: [400, 3800], modes: ['UPI', 'CASH'] },
    { key: 'Fruits and Vegies', count: [6, 8], range: [100, 450], modes: ['CASH'] },
    { key: 'Transport', count: [3, 5], range: [80, 350], modes: ['UPI', 'CASH'] },
    { key: 'Restaurants', count: [0, 1], range: [400, 1200], modes: ['UPI'] },
    { key: 'Shopping', count: [0, 1], range: [400, 2500], modes: ['UPI'] },
  ];
  months.forEach((month) => {
    const day = (d: number) => ({ ...month, d: Math.min(d, daysIn(month.y, month.m)) });
    push({ account: 'savings', categoryKey: 'Pension', amount: PENSION, type: 'INCOME', paymentMode: 'NEFT', description: 'Pension — SBI CPPC', date: at(day(1), 9) });
    if ([2, 5, 8, 11].includes(month.m)) {
      push({ account: 'savings', categoryKey: 'Interest', amount: r.amount(1_400, 2_100), type: 'INCOME', paymentMode: 'NETBANKING', description: 'Savings interest', date: at(day(31), 18) });
    }
    if (month.m === coverMonth.m) {
      push({ account: 'savings', categoryKey: null, amount: 38_500, type: 'EXPENSE', paymentMode: 'NETBANKING', description: 'Care Health — renewal', date: at(day(8), 11), insurancePolicyId: health.id });
    }
    pushEveryday(push, r, month, everyday, 'savings');
  });

  const balances = await writeLedger(tx, userId, accounts, [], rows, cat);

  const fy = fyOf(today);
  const lastFy = fyOf(addMonths(today, -12));
  await tx.taxProfile.createMany({
    data: [
      { userId, fyYear: lastFy, regime: 'OLD', grossSalary: PENSION * 12, standardDeduction: 50_000, deduction80D: 38_500, taxPaidTds: 0 },
      { userId, fyYear: fy, regime: 'OLD', grossSalary: PENSION * 12, standardDeduction: 50_000, deduction80D: 38_500, taxPaidTds: 0 },
    ],
  });

  await tx.netWorthSnapshot.createMany({
    data: snapshotsFor(userId, months, rows, accounts, (i) => ({
      fixedDeposits: 500_000 + (cmp(months[i], fdNewStart) >= 0 ? 300_000 : 0),
      recurringDeposits: 0, investments: 0, gold: 0, realEstate: 0, loans: 0,
    })),
  });

  return { transactions: rows.length, balances };
}

// ─── The demo database ─────────────────────────────────────────────────────────

/**
 * Stops unless `db` is the demo database and holds no one but the demo family: the seed
 * empties it, and a wrong URL must never empty the family's.
 */
async function assertDemoDatabase(db: PrismaClient, familyUrl: string) {
  const [{ name }] = await db.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
  const expected = databaseNameOf(demoDatabaseUrl(familyUrl));
  if (name !== expected || !name.endsWith(DEMO_DATABASE_SUFFIX) || name === databaseNameOf(familyUrl)) {
    throw new Error(`Connected to "${name}", not the demo database "${expected}". Refusing to touch it.`);
  }
  const strangers = await db.user.count({ where: { email: { notIn: [...DEMO_EMAILS] } } });
  if (strangers > 0) {
    throw new Error(`The demo database holds ${strangers} account(s) that are not the demo family's. Refusing to empty it.`);
  }
}

/** Empties every table but the migration history, whatever the schema holds today. */
async function emptyDemoDatabase(tx: Prisma.TransactionClient) {
  const tables = await tx.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables.map((t) => `"${t.tablename.replace(/"/g, '""')}"`).join(', ');
  await tx.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

const PEOPLE = [
  { name: 'Rohan Sharma', email: DEMO_ADMIN_EMAIL, role: 'ADMIN' as const, colorTag: '#6366f1' },
  { name: 'Priya Sharma', email: DEMO_MEMBER_EMAIL, role: 'MEMBER' as const, colorTag: '#ec4899' },
  { name: 'Ramesh Sharma', email: DEMO_PARENT_EMAIL, role: 'MEMBER' as const, colorTag: '#f59e0b' },
];

async function buildFamily(tx: Prisma.TransactionClient, passwordHash: string) {
  if (process.argv.includes('--initialize-only')) {
    if (await tx.user.count() || await tx.family.count()) {
      throw new Error('Already initialized. Refusing to replace existing demo data.');
    }
  } else {
    await emptyDemoDatabase(tx);
  }
  await tx.family.create({ data: { id: 'demo-family', name: 'Sharma Family' } });
  // Made-up rates, so the rates page is not empty.
  await tx.exchangeRate.createMany({ data: [{ fromCurrency: 'USD', rate: 84.5 }, { fromCurrency: 'EUR', rate: 91.2 }] });
  const cat = await createCategories(tx);
  const ids: string[] = [];
  for (const p of PEOPLE) {
    const user = await tx.user.create({ data: { ...p, passwordHash, isActive: true, mustChangePassword: false } });
    ids.push(user.id);
  }

  const today = todayIST();
  const start: Day = { ...addMonths(today, -12), d: 1 };
  const months: Day[] = [];
  for (let i = 0; i <= 12; i += 1) months.push(addMonths(start, i));
  const household: Household = {
    today, start, months, cat,
    hikeFrom: { y: start.m >= 3 ? start.y + 1 : start.y, m: 3, d: 1 },
    loan: planLoan(start, today),
    flatValue: (progress) => 8_200_000 + 600_000 * progress,
    share: 0.5,
  };

  return [
    { name: PEOPLE[0].name, ...(await buildRohan(tx, household, ids[0], ids[1])) },
    { name: PEOPLE[1].name, ...(await buildPriya(tx, household, ids[1])) },
    { name: PEOPLE[2].name, ...(await buildRamesh(tx, household, ids[2])) },
  ];
}

// ─── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const familyUrl = familyDatabaseUrl();
  const remove = process.argv.includes('--remove');

  if (remove && process.argv.includes('--initialize-only')) throw new Error('Cannot remove during initialization');
  if (remove) {
    if (!(await demoDatabaseExists(familyUrl))) {
      console.log('There is no demo database to empty.');
      return;
    }
  } else {
    // Creates the demo database when there is none, and brings it to the app's schema.
    migrateDemoDatabase(familyUrl);
  }

  const db = demoClient(familyUrl);
  try {
    await assertDemoDatabase(db, familyUrl);
    if (remove) {
      await db.$transaction((tx) => emptyDemoDatabase(tx), { timeout: BUILD_TIMEOUT_MS });
      console.log('Emptied the demo database: the sign-in page no longer offers the demo.');
      return;
    }
    const passwordHash = await bcrypt.hash(DEMO_PASSWORD, BCRYPT_ROUNDS);
    const people = await db.$transaction((tx) => buildFamily(tx, passwordHash), { timeout: BUILD_TIMEOUT_MS });
    console.log('Built the demo family in its own database:');
    for (const p of people) {
      const balances = Object.entries(p.balances).map(([k, v]) => `${k} ₹${v.toLocaleString('en-IN')}`).join(', ');
      console.log(`  ${p.name}: ${p.transactions} transactions; ${balances}.`);
    }
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
