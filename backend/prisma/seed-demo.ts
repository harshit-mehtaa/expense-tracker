/**
 * The demo account: `npm run seed:demo` creates (or refreshes) one MEMBER at the fixed
 * address DEMO_EMAIL, and fills it with about thirteen months of made-up money: salary and
 * spending, budgets, subscriptions, deposits, funds with SIPs, gold, a flat with a home
 * loan, insurance, tax profiles and monthly net-worth snapshots.
 *
 * It only ever touches that one account. Every run deletes the demo's own rows and
 * writes them again, dated up to today, so running it again later brings the demo up
 * to date. It uses the family's existing categories and never creates or edits one; a
 * category the family does not have leaves those rows uncategorised.
 *
 *   npm run seed:demo              create or refresh the demo
 *   npm run seed:demo -- --remove  delete the demo account and everything it owns
 *
 * The server keeps the account read-only (src/config/demo.ts), and the sign-in page
 * shows its email and password while it exists.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { DEMO_EMAIL, DEMO_PASSWORD } from '../src/config/demoAccount';
import { computeEmi } from '../src/utils/loanMath';

const prisma = new PrismaClient();
const BCRYPT_ROUNDS = 12;
const DEMO_NAME = 'Demo Member';
const DEMO_COLOR = '#0ea5e9';
const IST_OFFSET_MS = 330 * 60_000;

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

// ─── Category lookup ───────────────────────────────────────────────────────────

type CategoryKey =
  | 'Salary' | 'Interest' | 'Dividend' | 'Cashback'
  | 'Groceries' | 'Fruits and Vegies' | 'Restaurants' | 'Food and Beverages' | 'Transport'
  | 'Shopping' | 'Medical' | 'Househelp' | 'School' | 'Holiday' | 'Interior' | 'Subscriptions'
  | 'Netflix' | 'Amazon Prime';

const INCOME_KEYS = new Set<CategoryKey>(['Salary', 'Interest', 'Dividend', 'Cashback']);
const SUBSCRIPTION_CHILDREN = new Set<CategoryKey>(['Netflix', 'Amazon Prime']);

/**
 * The family's own categories, matched by name without regard to case. Netflix and
 * Amazon Prime are looked for under Subscriptions and fall back to it.
 */
async function loadCategories(): Promise<Map<CategoryKey, string | null>> {
  const rows = await prisma.category.findMany({
    where: { userId: null },
    select: { id: true, name: true, type: true, parentId: true },
  });
  const find = (name: string, type: 'INCOME' | 'EXPENSE', parentId: string | null) =>
    rows.find((c) => c.type === type && c.parentId === parentId && c.name.toLowerCase() === name.toLowerCase())?.id ?? null;

  const out = new Map<CategoryKey, string | null>();
  const keys: CategoryKey[] = [
    'Salary', 'Interest', 'Dividend', 'Cashback', 'Groceries', 'Fruits and Vegies', 'Restaurants',
    'Food and Beverages', 'Transport', 'Shopping', 'Medical', 'Househelp', 'School', 'Holiday',
    'Interior', 'Subscriptions',
  ];
  for (const key of keys) out.set(key, find(key, INCOME_KEYS.has(key) ? 'INCOME' : 'EXPENSE', null));
  const subscriptions = out.get('Subscriptions') ?? null;
  for (const key of SUBSCRIPTION_CHILDREN) {
    out.set(key, (subscriptions && find(key, 'EXPENSE', subscriptions)) || subscriptions);
  }
  return out;
}

// ─── The made-up household ─────────────────────────────────────────────────────

const MERCHANTS: Partial<Record<CategoryKey, readonly string[]>> = {
  Groceries: ['BigBasket', 'DMart', 'Zepto', 'Blinkit', 'More Supermarket', 'Nature\'s Basket'],
  'Fruits and Vegies': ['Vegetable vendor', 'Fruit stall', 'Sunday market', 'Hopcoms'],
  Restaurants: ['Truffles', 'Meghana Foods', 'Toit', 'MTR', 'Empire Restaurant', 'Vidyarthi Bhavan'],
  'Food and Beverages': ['Swiggy', 'Zomato', 'Third Wave Coffee', 'Starbucks', 'Chai Point', 'Swiggy Instamart'],
  Transport: ['Uber', 'Ola', 'Rapido', 'Namma Metro recharge', 'BMTC pass'],
  Shopping: ['Amazon', 'Myntra', 'Flipkart', 'Decathlon', 'Croma', 'IKEA'],
  Medical: ['Apollo Pharmacy', 'MedPlus', 'Practo consultation', 'Manipal Hospital', 'Lab tests — Thyrocare'],
};

/** How many of each everyday spend a month has, their range, and how they are paid. */
const EVERYDAY: Array<{ key: CategoryKey; count: [number, number]; range: [number, number]; modes: Array<'UPI' | 'CARD' | 'CASH'> }> = [
  { key: 'Groceries', count: [9, 11], range: [700, 3200], modes: ['UPI', 'CARD'] },
  { key: 'Fruits and Vegies', count: [5, 7], range: [180, 650], modes: ['CASH'] },
  { key: 'Restaurants', count: [4, 6], range: [900, 2900], modes: ['CARD'] },
  { key: 'Food and Beverages', count: [20, 24], range: [120, 650], modes: ['UPI'] },
  { key: 'Transport', count: [18, 22], range: [90, 650], modes: ['UPI'] },
  { key: 'Shopping', count: [3, 5], range: [600, 6500], modes: ['CARD', 'UPI'] },
  { key: 'Medical', count: [1, 3], range: [350, 3200], modes: ['UPI', 'CARD'] },
];

const BUDGETS: Array<{ key: CategoryKey; amount: number }> = [
  { key: 'Groceries', amount: 18_000 },
  { key: 'Restaurants', amount: 6_000 },
  { key: 'Food and Beverages', amount: 7_000 },
  { key: 'Transport', amount: 8_000 },
  { key: 'Shopping', amount: 10_000 },
];

interface TxRow {
  account: 'salary' | 'cash';
  categoryKey: CategoryKey | null;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  paymentMode: Prisma.TransactionCreateManyInput['paymentMode'];
  description: string;
  date: Date;
  link?: 'loan' | 'insurance:health' | 'insurance:term' | 'subscription:netflix' | 'subscription:prime' | `sip:${number}`;
  /** For a SIP debit: the units it bought, at what NAV. */
  sipUnits?: { units: number; nav: number };
}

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

// ─── Building ──────────────────────────────────────────────────────────────────

async function buildDemo(tx: Prisma.TransactionClient, userId: string, categories: Map<CategoryKey, string | null>) {
  const r = rng(2026);
  const today = todayIST();
  const start: Day = { ...addMonths(today, -12), d: 1 };
  const months: Day[] = [];
  for (let i = 0; i <= 12; i += 1) months.push(addMonths(start, i));
  const notAfterToday = (day: Day) => cmp(day, today) <= 0;
  const cat = (key: CategoryKey | null) => (key ? categories.get(key) ?? null : null);

  // Accounts. The opening balance is the day before the first transaction, so every
  // demo transaction counts toward the balance.
  const anchorDay = addDays(start, -1);
  const salaryOpening = 300_000;
  const cashOpening = 35_000;
  const salary = await tx.bankAccount.create({
    data: {
      userId, bankName: 'HDFC Bank', accountType: 'SALARY', accountNumberLast4: '4821', ifscPrefix: 'HDFC',
      openingBalance: salaryOpening, openingBalanceDate: at(anchorDay), currentBalance: salaryOpening,
    },
  });
  const cash = await tx.bankAccount.create({
    data: {
      userId, bankName: 'Cash', accountType: 'CASH', isCashAccount: true,
      openingBalance: cashOpening, openingBalanceDate: at(anchorDay), currentBalance: cashOpening,
    },
  });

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
    await tx.sIP.create({ data: { userId, investmentId: ppfas.id, fundName: 'Parag Parikh Flexi Cap Fund', monthlyAmount: 10_000, sipDate: 10, startDate: at(addMonths(start, -18)), bankAccountId: salary.id } }),
    await tx.sIP.create({ data: { userId, investmentId: elss.id, fundName: 'Mirae Asset ELSS Tax Saver Fund', monthlyAmount: 5_000, sipDate: 10, startDate: at(addMonths(start, -8)), bankAccountId: salary.id } }),
  ];
  const sipNav = [ppfasNav, elssNav];

  // Deposits.
  const fdBigStart = addMonths(start, 2);
  const fdSmallMaturity = addDays(today, 25);
  const fdSmallStart = addMonths(fdSmallMaturity, -12);
  await tx.fixedDeposit.createMany({
    data: [
      { userId, bankAccountId: salary.id, bankName: 'State Bank of India', principalAmount: 300_000, interestRate: 7.1, tenureMonths: 24, startDate: at(fdBigStart), maturityDate: at(addMonths(fdBigStart, 24)), maturityAmount: round2(300_000 * (1 + 0.071 / 4) ** 8), interestPayoutType: 'CUMULATIVE' },
      { userId, bankAccountId: salary.id, bankName: 'HDFC Bank', principalAmount: 100_000, interestRate: 6.8, tenureMonths: 12, startDate: at(fdSmallStart), maturityDate: at(fdSmallMaturity), maturityAmount: round2(100_000 * (1 + 0.068 / 4) ** 4), interestPayoutType: 'CUMULATIVE' },
    ],
  });
  const rdStart = { ...addMonths(start, 4), d: 7 };
  const rdPaid = months.filter((m) => cmp({ ...m, d: 7 }, rdStart) >= 0 && notAfterToday({ ...m, d: 7 })).length;
  await tx.recurringDeposit.create({
    data: {
      userId, bankAccountId: salary.id, bankName: 'HDFC Bank', monthlyInstallment: 5_000, interestRate: 6.5, tenureMonths: 12,
      startDate: at(rdStart), maturityDate: at(addMonths(rdStart, 12)), maturityAmount: 61_786,
      totalDeposited: rdPaid * 5_000, installmentsPaid: rdPaid,
    },
  });

  // Gold.
  await tx.goldHolding.createMany({
    data: [
      { userId, type: 'SGB', description: 'SGB 2023-24 Series II', quantityGrams: 20, purchasePricePerGram: 5923, currentPricePerGram: 12_850, purchaseDate: at(addMonths(start, -27)) },
      { userId, type: 'PHYSICAL', description: 'Jewellery', quantityGrams: 50, purchasePricePerGram: 3810, currentPricePerGram: 12_850, purchaseDate: at(addMonths(start, -73)) },
    ],
  });

  // The flat, and its home loan.
  const loan = planLoan(start, today);
  const flat = await tx.realEstate.create({
    data: {
      userId, propertyType: 'RESIDENTIAL', propertyName: '2BHK, Whitefield', location: 'Whitefield, Bengaluru',
      purchasePrice: 7_200_000, currentValue: 8_800_000, purchaseDate: at(addDays(loan.disbursed, -11)),
      owners: { create: [{ userId, sharePercent: 100 }] },
      asset: { create: { userId, assetType: 'PROPERTY', name: '2BHK, Whitefield', value: 8_800_000, purchaseDate: at(addDays(loan.disbursed, -11)) } },
    },
    include: { asset: true },
  });
  // outstandingBalance is the amortised balance today, as a statement would show it. The
  // app's own ledger lowers it by each whole linked payment instead (transactionService),
  // so the two would disagree if someone edited the demo's EMIs; it is read-only.
  const homeLoan = await tx.loan.create({
    data: {
      userId, bankAccountId: salary.id, lenderName: 'HDFC Bank', loanAccountNumber: 'HL••••7310', loanType: 'HOME',
      principalAmount: loan.principal, outstandingBalance: loan.outstanding, interestRate: loan.rate, emiAmount: loan.emi,
      emiDate: 5, tenureMonths: loan.tenureMonths, disbursementDate: at(loan.disbursed), firstEmiDate: at(loan.firstEmi),
      endDate: at(addMonths(loan.firstEmi, loan.tenureMonths - 1)), isTaxDeductible: true, section24bEligible: true,
      rateType: 'FLOATING', rateBenchmark: 'REPO', rateSpread: 2.75, rateResetRule: 'ON_BENCHMARK_CHANGE', rateChangeAdjust: 'KEEP_TENURE',
      assetId: flat.asset?.id ?? null,
      owners: { create: [{ userId, sharePercent: 100 }] },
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

  // Subscriptions, each with its price and the rule that posts it.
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
  const nextNetflix = cmp({ ...today, d: netflixDay }, today) > 0 ? { ...today, d: netflixDay } : { ...addMonths(today, 1), d: netflixDay };
  const primeThisYear = { y: today.y, m: primeMonth, d: 3 };
  const nextPrime = cmp(primeThisYear, today) > 0 ? primeThisYear : { ...primeThisYear, y: today.y + 1 };
  await tx.recurringRule.createMany({
    data: [
      { userId, frequency: 'MONTHLY', nextRunDate: at(nextNetflix), amount: 649, type: 'EXPENSE', description: 'Netflix', categoryId: cat('Netflix'), bankAccountId: salary.id, paymentMode: 'CARD', subscriptionId: netflix.id },
      { userId, frequency: 'YEARLY', nextRunDate: at(nextPrime), amount: 1_499, type: 'EXPENSE', description: 'Amazon Prime', categoryId: cat('Amazon Prime'), bankAccountId: salary.id, paymentMode: 'CARD', subscriptionId: prime.id },
    ],
  });

  // Budgets.
  for (const b of BUDGETS) {
    const categoryId = cat(b.key);
    if (categoryId) await tx.budget.create({ data: { userId, categoryId, amount: b.amount, period: 'MONTHLY' } });
  }

  // ── Transactions ──
  const rows: TxRow[] = [];
  const push = (row: TxRow) => {
    if (row.date.getTime() <= Date.now()) rows.push(row);
  };
  const hikeFrom = { y: start.m >= 3 ? start.y + 1 : start.y, m: 3, d: 1 }; // the April after the demo starts

  months.forEach((month, i) => {
    const day = (d: number) => ({ ...month, d: Math.min(d, daysIn(month.y, month.m)) });
    const pay = cmp(month, hikeFrom) >= 0 ? 156_600 : 145_000;
    push({ account: 'salary', categoryKey: 'Salary', amount: pay, type: 'INCOME', paymentMode: 'NEFT', description: 'Salary — Northwind Analytics Pvt Ltd', date: at(day(1), 9) });
    push({ account: 'salary', categoryKey: 'Househelp', amount: 6_000, type: 'EXPENSE', paymentMode: 'UPI', description: 'Househelp — monthly', date: at(day(2), 19) });
    push({ account: 'salary', categoryKey: 'Netflix', amount: 649, type: 'EXPENSE', paymentMode: 'CARD', description: 'Netflix', date: at(day(netflixDay), 6), link: 'subscription:netflix' });
    if (month.m === primeMonth) {
      push({ account: 'salary', categoryKey: 'Amazon Prime', amount: 1_499, type: 'EXPENSE', paymentMode: 'CARD', description: 'Amazon Prime', date: at(day(3), 6), link: 'subscription:prime' });
    }
    sips.forEach((sip, s) => {
      const amount = Number(sip.monthlyAmount);
      const nav = sipNav[s][i];
      push({
        account: 'salary', categoryKey: null, amount, type: 'EXPENSE', paymentMode: 'AUTO_DEBIT',
        description: `SIP — ${sip.fundName}`, date: at(day(10), 8), link: `sip:${s}`,
        sipUnits: { units: Math.round((amount / nav) * 1000) / 1000, nav },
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
      push({ account: 'salary', categoryKey: null, amount: 24_180, type: 'EXPENSE', paymentMode: 'NETBANKING', description: 'Star Health — renewal', date: at(day(18), 11), link: 'insurance:health' });
    }
    if (month.m === addMonths(start, -22).m) {
      push({ account: 'salary', categoryKey: null, amount: 14_520, type: 'EXPENSE', paymentMode: 'NETBANKING', description: 'HDFC Life — term premium', date: at(day(12), 11), link: 'insurance:term' });
    }

    for (const spend of EVERYDAY) {
      const count = r.int(spend.count[0], spend.count[1]);
      for (let n = 0; n < count; n += 1) {
        const mode = r.pick(spend.modes);
        push({
          account: mode === 'CASH' ? 'cash' : 'salary',
          categoryKey: spend.key,
          amount: r.amount(spend.range[0], spend.range[1]),
          type: 'EXPENSE',
          paymentMode: mode,
          description: r.pick(MERCHANTS[spend.key] ?? [spend.key]),
          date: at(day(r.int(1, daysIn(month.y, month.m))), r.int(8, 21)),
        });
      }
    }
  });

  for (const emi of loan.emis.filter((e) => cmp(e.day, start) >= 0)) {
    push({ account: 'salary', categoryKey: null, amount: emi.amount, type: 'EXPENSE', paymentMode: 'AUTO_DEBIT', description: 'Home loan EMI — HDFC Bank', date: at(emi.day, 7), link: 'loan' });
  }
  push({ account: 'salary', categoryKey: null, amount: loan.prepayment.amount, type: 'EXPENSE', paymentMode: 'NETBANKING', description: 'Loan prepayment — HDFC Bank', date: at(loan.prepayment.date, 11), link: 'loan' });

  rows.sort((a, b) => a.date.getTime() - b.date.getTime());

  // SIP purchases first, so each SIP debit can point at the units it bought.
  const sipTxIds: string[] = [];
  for (const row of rows) {
    if (!row.link?.startsWith('sip:') || !row.sipUnits) continue;
    const s = Number(row.link.slice(4));
    const created = await tx.sIPTransaction.create({
      data: { investmentId: sips[s].investmentId, date: row.date, units: row.sipUnits.units, nav: row.sipUnits.nav, amount: row.amount, type: 'BUY' },
    });
    sipTxIds.push(created.id);
  }

  let sipIndex = 0;
  const data: Prisma.TransactionCreateManyInput[] = rows.map((row) => {
    const isSip = row.link?.startsWith('sip:');
    return {
      userId,
      bankAccountId: row.account === 'cash' ? cash.id : salary.id,
      categoryId: cat(row.categoryKey),
      amount: row.amount,
      type: row.type,
      paymentMode: row.paymentMode,
      description: row.description,
      date: row.date,
      isRecurring: row.link?.startsWith('subscription:') ?? false,
      loanId: row.link === 'loan' ? homeLoan.id : null,
      insurancePolicyId: row.link === 'insurance:health' ? health.id : row.link === 'insurance:term' ? term.id : null,
      subscriptionId: row.link === 'subscription:netflix' ? netflix.id : row.link === 'subscription:prime' ? prime.id : null,
      sipId: isSip ? sips[Number(row.link!.slice(4))].id : null,
      sipTransactionId: isSip ? sipTxIds[sipIndex++] : null,
    };
  });
  await tx.transaction.createMany({ data });

  // Balances: the opening figure plus every transaction since.
  const net = (account: TxRow['account']) => rows
    .filter((row) => row.account === account)
    .reduce((sum, row) => sum + (row.type === 'INCOME' ? row.amount : -row.amount), 0);
  const salaryBalance = round2(salaryOpening + net('salary'));
  const cashBalance = round2(cashOpening + net('cash'));
  await tx.bankAccount.update({ where: { id: salary.id }, data: { currentBalance: salaryBalance } });
  await tx.bankAccount.update({ where: { id: cash.id }, data: { currentBalance: cashBalance } });

  // Tax profiles for this financial year and the last.
  const fy = fyOf(today);
  const lastFy = fyOf(addMonths(today, -12));
  await tx.taxProfile.createMany({
    data: [
      { userId, fyYear: lastFy, regime: 'OLD', grossSalary: 2_280_000, standardDeduction: 50_000, deduction80C: 150_000, deduction80D: 24_180, deduction24B: 200_000, taxPaidTds: 268_400 },
      { userId, fyYear: fy, regime: 'OLD', grossSalary: 2_460_000, standardDeduction: 50_000, deduction80C: 150_000, deduction80D: 24_180, deduction24B: 200_000, taxPaidTds: 214_800 },
    ],
  });

  // Net-worth snapshots for each month before this one, from the same figures.
  let running = { salary: salaryOpening, cash: cashOpening };
  let rowIndex = 0;
  const snapshots: Prisma.NetWorthSnapshotCreateManyInput[] = [];
  for (let i = 0; i < months.length - 1; i += 1) {
    const monthStart = at({ ...months[i + 1], d: 1 });
    while (rowIndex < rows.length && rows[rowIndex].date < monthStart) {
      const row = rows[rowIndex++];
      const delta = row.type === 'INCOME' ? row.amount : -row.amount;
      running = { ...running, [row.account]: running[row.account] + delta };
    }
    const progress = i / (months.length - 1);
    const bank = round2(running.salary + running.cash);
    const fds = 100_000 + (cmp(months[i], fdBigStart) >= 0 ? 300_000 : 0);
    const rds = 5_000 * months.slice(0, i + 1).filter((m) => cmp({ ...m, d: 7 }, rdStart) >= 0).length;
    const units = (s: number) => rows
      .filter((row) => row.link === `sip:${s}` && row.date < monthStart)
      .reduce((sum, row) => sum + (row.sipUnits?.units ?? 0), 0);
    const funds = (1712.406 + units(0)) * sipNav[0][i] + (408.115 + units(1)) * sipNav[1][i];
    const investments = round2(funds + 40 * (1452 + 166 * progress) + 25 * (1524 + 218 * progress) + 350_000 + 62_500 * progress);
    const gold = round2(70 * (10_400 + 2_450 * progress));
    const realEstate = round2(8_200_000 + 600_000 * progress);
    const loans = [...loan.emis].reverse().find((e) => at(e.day, 7) < monthStart)?.balanceAfter ?? loan.principal;
    const totalAssets = round2(bank + fds + rds + investments + gold + realEstate);
    snapshots.push({
      userId, snapshotDate: at({ ...months[i + 1], d: 1 }),
      bankBalances: bank, fixedDeposits: fds, recurringDeposits: rds, investments, gold, realEstate,
      loans, creditCards: 0, totalAssets, totalLiabilities: loans, netWorth: round2(totalAssets - loans),
    });
  }
  await tx.netWorthSnapshot.createMany({ data: snapshots });

  return { transactions: rows.length, salaryBalance, cashBalance, snapshots: snapshots.length };
}

// ─── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const email = DEMO_EMAIL;
  const remove = process.argv.includes('--remove');
  const existing = await existingDemo(email);

  if (remove) {
    if (!existing) {
      console.log('No demo account to remove.');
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
    console.log('Removed the demo account and everything it owned.');
    return;
  }

  const categories = await loadCategories();
  const missing = [...categories].filter(([, id]) => !id).map(([key]) => key);
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, BCRYPT_ROUNDS);

  const result = await prisma.$transaction(async (tx) => {
    const user = existing
      ? await tx.user.update({
        where: { id: existing.id },
        data: { name: DEMO_NAME, passwordHash, isActive: true, deletedAt: null, mustChangePassword: false, colorTag: DEMO_COLOR },
      })
      : await tx.user.create({
        data: { name: DEMO_NAME, email, passwordHash, role: 'MEMBER', isActive: true, mustChangePassword: false, colorTag: DEMO_COLOR },
      });
    // Its sessions, and anything it left in the activity log (it signs in without a trace,
    // but older entries may exist): a public account has no history worth keeping.
    await tx.refreshToken.deleteMany({ where: { userId: user.id } });
    await tx.auditLog.deleteMany({ where: { performedByUserId: user.id } });
    await wipeDemoData(tx, user.id);
    return buildDemo(tx, user.id, categories);
  }, { timeout: 120_000 });

  console.log(`${existing ? 'Refreshed' : 'Created'} the demo account (${email}).`);
  console.log(`  ${result.transactions} transactions, ${result.snapshots} net-worth snapshots.`);
  console.log(`  Balances: salary account ₹${result.salaryBalance.toLocaleString('en-IN')}, cash ₹${result.cashBalance.toLocaleString('en-IN')}.`);
  if (missing.length) {
    console.log(`  The family has no ${missing.join(', ')} categor${missing.length === 1 ? 'y' : 'ies'}; those rows are uncategorised.`);
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
