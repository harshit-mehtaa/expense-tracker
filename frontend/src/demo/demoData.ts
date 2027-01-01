/**
 * Static Indian family demo dataset used exclusively when `VITE_DEMO_MODE === 'true'`
 * (e.g. standalone Vercel preview deployments). Tree-shaken out of Docker builds.
 *
 * Typed directly against frontend API / hook interfaces so response-shape drift fails
 * at compile time (`tsc --noEmit`).
 */
import type { ActivityEntry } from '@/api/activity';
import type { Asset } from '@/api/assets';
import type { InsurancePolicy } from '@/api/insurance';
import type { BudgetActualItem } from '@/hooks/useBudgetsVsActuals';
import { getCurrentFY, getISTDateKey } from '@/lib/financialYear';

export const DEMO_PASSWORD = 'DemoFamily2026';

export const fyStartYear = (fy: string): number => Number(fy.slice(0, 4));

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  role: 'ADMIN' | 'MEMBER';
  isActive: boolean;
  colorTag: string;
  panNumberMasked: string;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt: string;
  accountCount: number;
  transactionCount: number;
  _count: { accounts: number; transactions: number };
}

const isoDaysFromNow = (offsetDays: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString();
};

const dateInFY = (fy: string, fyMonthIdx: number, day: number): string => {
  const startYear = fyStartYear(fy);
  const calMonth = (3 + fyMonthIdx) % 12;
  const year = calMonth >= 3 ? startYear : startYear + 1;
  return new Date(Date.UTC(year, calMonth, day, 5, 30, 0)).toISOString();
};

export const CURRENT_FY = getCurrentFY();
export const TODAY_ISO = new Date().toISOString();
export const TODAY_KEY = getISTDateKey(new Date());

export const DEMO_ADMIN: DemoUser = {
  id: 'demo-u-admin',
  name: 'Arjun Sharma',
  email: 'demo-admin@user.local',
  role: 'ADMIN',
  isActive: true,
  colorTag: '#2563eb',
  panNumberMasked: 'ABCPS****F',
  mustChangePassword: false,
  createdAt: '2024-04-01T05:30:00.000Z',
  lastLoginAt: TODAY_ISO,
  accountCount: 4,
  transactionCount: 16,
  _count: { accounts: 4, transactions: 16 },
};

export const DEMO_MEMBER: DemoUser = {
  id: 'demo-u-member',
  name: 'Priya Sharma',
  email: 'demo@user.local',
  role: 'MEMBER',
  isActive: true,
  colorTag: '#059669',
  panNumberMasked: 'DEFPS****M',
  mustChangePassword: false,
  createdAt: '2024-04-02T05:30:00.000Z',
  lastLoginAt: isoDaysFromNow(-1),
  accountCount: 3,
  transactionCount: 10,
  _count: { accounts: 3, transactions: 10 },
};

export const DEMO_PARENT: DemoUser = {
  id: 'demo-u-parent',
  name: 'Ramesh Sharma',
  email: 'demo-parent@user.local',
  role: 'MEMBER',
  isActive: true,
  colorTag: '#d97706',
  panNumberMasked: 'GHIPS****K',
  mustChangePassword: false,
  createdAt: '2024-04-03T05:30:00.000Z',
  lastLoginAt: isoDaysFromNow(-5),
  accountCount: 2,
  transactionCount: 4,
  _count: { accounts: 2, transactions: 4 },
};

export const DEMO_USERS: DemoUser[] = [DEMO_ADMIN, DEMO_MEMBER, DEMO_PARENT];

export const DEMO_CATEGORIES = [
  { id: 'cat-salary', name: 'Salary', type: 'INCOME', icon: '💼', color: '#16a34a', parentId: null, parent: null, subcategories: [], transactionCount: 6, budgetCount: 0, ruleCount: 1 },
  { id: 'cat-pension', name: 'Pension & Interest', type: 'INCOME', icon: '🏦', color: '#0d9488', parentId: null, parent: null, subcategories: [], transactionCount: 2, budgetCount: 0, ruleCount: 0 },
  { id: 'cat-groceries', name: 'Groceries', type: 'EXPENSE', icon: '🛒', color: '#ea580c', parentId: null, parent: null, subcategories: [], transactionCount: 8, budgetCount: 2, ruleCount: 2 },
  { id: 'cat-dining', name: 'Dining Out', type: 'EXPENSE', icon: '🍽️', color: '#e11d48', parentId: null, parent: null, subcategories: [], transactionCount: 5, budgetCount: 2, ruleCount: 1 },
  { id: 'cat-utilities', name: 'Utilities & Bills', type: 'EXPENSE', icon: '⚡', color: '#2563eb', parentId: null, parent: null, subcategories: [], transactionCount: 6, budgetCount: 2, ruleCount: 1 },
  { id: 'cat-fuel', name: 'Fuel & Transport', type: 'EXPENSE', icon: '⛽', color: '#7c3aed', parentId: null, parent: null, subcategories: [], transactionCount: 4, budgetCount: 1, ruleCount: 0 },
  { id: 'cat-healthcare', name: 'Healthcare', type: 'EXPENSE', icon: '🩺', color: '#db2777', parentId: null, parent: null, subcategories: [], transactionCount: 3, budgetCount: 1, ruleCount: 0 },
  { id: 'cat-education', name: 'Education & Kids', type: 'EXPENSE', icon: '🎓', color: '#0284c7', parentId: null, parent: null, subcategories: [], transactionCount: 3, budgetCount: 1, ruleCount: 0 },
  { id: 'cat-subscriptions', name: 'Subscriptions', type: 'EXPENSE', icon: '🔁', color: '#6366f1', parentId: null, parent: null, subcategories: [], transactionCount: 4, budgetCount: 1, ruleCount: 1 },
];

const catById = new Map(DEMO_CATEGORIES.map((c) => [c.id, c]));

const catRef = (id: string) => {
  const c = catById.get(id)!;
  return { id: c.id, name: c.name, color: c.color, icon: c.icon };
};

export const DEMO_ACCOUNTS = [
  {
    id: 'acc-hdfc-arjun', userId: DEMO_ADMIN.id, bankName: 'HDFC Bank', accountType: 'SAVINGS',
    accountNumberLast4: '4821', ifscCode: 'HDFC0000240', currentBalance: '485200.00',
    openingBalance: '320000.00', openingBalanceDate: dateInFY(CURRENT_FY, 0, 1),
    statementBalance: null, statementBalanceDate: null, creditLimit: null,
    billingCycleEndDay: null, paymentDueDay: null, isCreditBalance: false, isCashAccount: false,
    notes: 'Primary salary account',
  },
  {
    id: 'acc-icici-cc-arjun', userId: DEMO_ADMIN.id, bankName: 'ICICI Amazon Pay', accountType: 'CREDIT_CARD',
    accountNumberLast4: '9014', ifscCode: null, currentBalance: '-28450.00',
    openingBalance: null, openingBalanceDate: null, statementBalance: null, statementBalanceDate: null,
    creditLimit: '350000.00', billingCycleEndDay: 18, paymentDueDay: 6, isCreditBalance: false, isCashAccount: false,
    notes: 'Household card',
  },
  {
    id: 'acc-epf-arjun', userId: DEMO_ADMIN.id, bankName: 'EPFO Account', accountType: 'EPF',
    accountNumberLast4: '7712', ifscCode: null, currentBalance: '1420000.00',
    openingBalance: null, openingBalanceDate: null, statementBalance: null, statementBalanceDate: null,
    creditLimit: null, billingCycleEndDay: null, paymentDueDay: null, isCreditBalance: false, isCashAccount: false,
    notes: 'Employer + employee PF',
  },
  {
    id: 'acc-cash-arjun', userId: DEMO_ADMIN.id, bankName: 'Cash', accountType: 'CASH',
    accountNumberLast4: null, ifscCode: null, currentBalance: '14500.00',
    openingBalance: null, openingBalanceDate: null, statementBalance: null, statementBalanceDate: null,
    creditLimit: null, billingCycleEndDay: null, paymentDueDay: null, isCreditBalance: false, isCashAccount: true,
    notes: null,
  },
  {
    id: 'acc-icici-priya', userId: DEMO_MEMBER.id, bankName: 'ICICI Bank', accountType: 'SAVINGS',
    accountNumberLast4: '6102', ifscCode: 'ICIC0000047', currentBalance: '312800.00',
    openingBalance: '240000.00', openingBalanceDate: dateInFY(CURRENT_FY, 0, 1),
    statementBalance: null, statementBalanceDate: null, creditLimit: null,
    billingCycleEndDay: null, paymentDueDay: null, isCreditBalance: false, isCashAccount: false,
    notes: 'Salary & SIP account',
  },
  {
    id: 'acc-ppf-priya', userId: DEMO_MEMBER.id, bankName: 'SBI PPF', accountType: 'PPF',
    accountNumberLast4: '3309', ifscCode: 'SBIN0000813', currentBalance: '640000.00',
    openingBalance: null, openingBalanceDate: null, statementBalance: null, statementBalanceDate: null,
    creditLimit: null, billingCycleEndDay: null, paymentDueDay: null, isCreditBalance: false, isCashAccount: false,
    notes: 'Long-term 80C',
  },
  {
    id: 'acc-cash-priya', userId: DEMO_MEMBER.id, bankName: 'Cash', accountType: 'CASH',
    accountNumberLast4: null, ifscCode: null, currentBalance: '6800.00',
    openingBalance: null, openingBalanceDate: null, statementBalance: null, statementBalanceDate: null,
    creditLimit: null, billingCycleEndDay: null, paymentDueDay: null, isCreditBalance: false, isCashAccount: true,
    notes: null,
  },
  {
    id: 'acc-sbi-ramesh', userId: DEMO_PARENT.id, bankName: 'State Bank of India', accountType: 'SAVINGS',
    accountNumberLast4: '2204', ifscCode: 'SBIN0000691', currentBalance: '268500.00',
    openingBalance: null, openingBalanceDate: null, statementBalance: null, statementBalanceDate: null,
    creditLimit: null, billingCycleEndDay: null, paymentDueDay: null, isCreditBalance: false, isCashAccount: false,
    notes: 'Pension account',
  },
  {
    id: 'acc-cash-ramesh', userId: DEMO_PARENT.id, bankName: 'Cash', accountType: 'CASH',
    accountNumberLast4: null, ifscCode: null, currentBalance: '8200.00',
    openingBalance: null, openingBalanceDate: null, statementBalance: null, statementBalanceDate: null,
    creditLimit: null, billingCycleEndDay: null, paymentDueDay: null, isCreditBalance: false, isCashAccount: true,
    notes: null,
  },
];

export const DEMO_FDS = [
  {
    id: 'fd-1', userId: DEMO_ADMIN.id, bankName: 'HDFC Bank', principalAmount: '500000.00',
    interestRate: '7.40', tenureMonths: 24, startDate: '2025-07-15T00:00:00.000Z',
    maturityDate: isoDaysFromNow(22), maturityAmount: '579450.00',
    interestPayoutType: 'CUMULATIVE', isTaxSaver: false, tdsApplicable: true, status: 'ACTIVE',
  },
  {
    id: 'fd-2', userId: DEMO_PARENT.id, bankName: 'State Bank of India (Senior Citizen)', principalAmount: '800000.00',
    interestRate: '7.90', tenureMonths: 36, startDate: '2024-10-01T00:00:00.000Z',
    maturityDate: '2027-10-01T00:00:00.000Z', maturityAmount: '1012400.00',
    interestPayoutType: 'QUARTERLY', isTaxSaver: false, tdsApplicable: false, status: 'ACTIVE',
  },
];

export const DEMO_RDS = [
  {
    id: 'rd-1', userId: DEMO_MEMBER.id, bankName: 'ICICI Bank', monthlyInstallment: '15000.00',
    interestRate: '7.10', tenureMonths: 24, startDate: '2025-05-05T00:00:00.000Z',
    maturityDate: '2027-05-05T00:00:00.000Z', maturityAmount: '387400.00',
    totalDeposited: '285000.00', installmentsPaid: 19, status: 'ACTIVE',
  },
];

export const DEMO_INVESTMENTS = [
  {
    id: 'inv-1', userId: DEMO_ADMIN.id, type: 'MUTUAL_FUND', name: 'Parag Parikh Flexi Cap Direct Growth',
    currency: 'INR', unitsOrQuantity: '14250.50', purchasePricePerUnit: '66.66', currentPricePerUnit: '86.40',
    purchaseDate: '2023-04-10T00:00:00.000Z',
    investedINR: 950000, currentValueINR: 1231243, gainINR: 281243, gainPct: 29.6, xirr: 0.184,
    priced: true, unitsHeld: 14250.5, priceUsed: 86.4, isTaxSaving: false,
  },
  {
    id: 'inv-2', userId: DEMO_ADMIN.id, type: 'MUTUAL_FUND', name: 'UTI Nifty 50 Index Direct Growth',
    currency: 'INR', unitsOrQuantity: '4920.00', purchasePricePerUnit: '132.11', currentPricePerUnit: '164.50',
    purchaseDate: '2023-07-15T00:00:00.000Z',
    investedINR: 650000, currentValueINR: 809340, gainINR: 159340, gainPct: 24.51, xirr: 0.149,
    priced: true, unitsHeld: 4920, priceUsed: 164.5, isTaxSaving: false,
  },
  {
    id: 'inv-3', userId: DEMO_ADMIN.id, type: 'NPS', name: 'HDFC Pension Fund Tier I (NPS)',
    currency: 'INR', unitsOrQuantity: '9800.00', purchasePricePerUnit: '35.71', currentPricePerUnit: '44.90',
    purchaseDate: '2022-11-01T00:00:00.000Z',
    investedINR: 350000, currentValueINR: 440020, gainINR: 90020, gainPct: 25.72, xirr: 0.126,
    priced: true, unitsHeld: 9800, priceUsed: 44.9, isTaxSaving: true,
  },
  {
    id: 'inv-4', userId: DEMO_MEMBER.id, type: 'ELSS', name: 'Mirae Asset ELSS Tax Saver Direct',
    currency: 'INR', unitsOrQuantity: '11200.00', purchasePricePerUnit: '37.50', currentPricePerUnit: '49.80',
    purchaseDate: '2023-05-05T00:00:00.000Z',
    investedINR: 420000, currentValueINR: 557760, gainINR: 137760, gainPct: 32.8, xirr: 0.192,
    priced: true, unitsHeld: 11200, priceUsed: 49.8, isTaxSaving: true,
  },
  {
    id: 'inv-5', userId: DEMO_MEMBER.id, type: 'STOCKS_INDIA', name: 'HDFC Bank Ltd (NSE: HDFCBANK)',
    currency: 'INR', unitsOrQuantity: '180', purchasePricePerUnit: '1540.00', currentPricePerUnit: '1795.00',
    purchaseDate: '2024-02-12T00:00:00.000Z',
    investedINR: 277200, currentValueINR: 323100, gainINR: 45900, gainPct: 16.56, xirr: 0.118,
    priced: true, unitsHeld: 180, priceUsed: 1795, isTaxSaving: false,
  },
];

export const DEMO_SIPS = [
  {
    id: 'sip-1', userId: DEMO_ADMIN.id, fundName: 'Parag Parikh Flexi Cap Direct Growth',
    monthlyAmount: '25000.00', sipDate: 5, startDate: '2024-04-05T00:00:00.000Z', endDate: null,
    status: 'ACTIVE', bankAccountId: 'acc-hdfc-arjun',
    bankAccount: { id: 'acc-hdfc-arjun', bankName: 'HDFC Bank', accountNumberLast4: '4821' },
    investment: DEMO_INVESTMENTS[0],
  },
  {
    id: 'sip-2', userId: DEMO_MEMBER.id, fundName: 'Mirae Asset ELSS Tax Saver Direct',
    monthlyAmount: '12500.00', sipDate: 10, startDate: '2024-04-10T00:00:00.000Z', endDate: null,
    status: 'ACTIVE', bankAccountId: 'acc-icici-priya',
    bankAccount: { id: 'acc-icici-priya', bankName: 'ICICI Bank', accountNumberLast4: '6102' },
    investment: DEMO_INVESTMENTS[3],
  },
];

export const DEMO_GOLD = [
  {
    id: 'gold-1', userId: DEMO_ADMIN.id, type: 'SGB', description: 'RBI Sovereign Gold Bond 2023-24 Series II',
    quantityGrams: '40.00', purchasePricePerGram: '5923.00', currentPricePerGram: '7850.00',
    purchaseDate: '2023-09-15T00:00:00.000Z', soldAt: null, salePrice: null,
  },
  {
    id: 'gold-2', userId: DEMO_MEMBER.id, type: 'PHYSICAL', description: '22K Family Jewellery',
    quantityGrams: '85.00', purchasePricePerGram: '5600.00', currentPricePerGram: '7200.00',
    purchaseDate: '2022-11-01T00:00:00.000Z', soldAt: null, salePrice: null,
  },
];

export const DEMO_REAL_ESTATE = [
  {
    id: 're-1', userId: DEMO_ADMIN.id, propertyType: 'RESIDENTIAL', propertyName: 'Koramangala 3BHK Flat',
    location: 'Bengaluru, Karnataka', purchasePrice: '9800000.00', currentValue: '12400000.00',
    purchaseDate: '2022-06-15T00:00:00.000Z', rentalIncomeMonthly: '0.00',
    owners: [
      { userId: DEMO_ADMIN.id, name: DEMO_ADMIN.name, sharePercent: 60 },
      { userId: DEMO_MEMBER.id, name: DEMO_MEMBER.name, sharePercent: 40 },
    ],
    sharePercent: 100, purchasePriceShare: 9800000, currentValueShare: 12400000,
    loan: { id: 'loan-home', lenderName: 'HDFC Bank', outstandingBalance: 5420000 },
    soldAt: null, salePrice: null,
  },
];

export const DEMO_INSURANCE: InsurancePolicy[] = [
  {
    id: 'pol-term-arjun', userId: DEMO_ADMIN.id, policyType: 'TERM_LIFE', providerName: 'HDFC Life',
    policyNumber: 'HL-9902841', policyName: 'Click 2 Protect Super', sumAssured: 20000000,
    premiumAmount: 24800, premiumFrequency: 'ANNUALLY', premiumDueDate: 17,
    startDate: '2023-01-17T00:00:00.000Z', endDate: '2053-01-17T00:00:00.000Z',
    nomination: { status: 'SET', nominees: [{ name: 'Priya Sharma', sharePercent: '100.00' }] },
    is80cEligible: true, is80dEligible: false, isForParents: false,
    isPaid: false, lastPaidTransactionId: null, lastPaidDate: null, lastPaidAmount: null, assets: [],
  },
  {
    id: 'pol-health-family', userId: DEMO_ADMIN.id, policyType: 'HEALTH', providerName: 'HDFC ERGO',
    policyNumber: 'HE-5510293', policyName: 'Optima Secure Family Floater', sumAssured: 2000000,
    premiumAmount: 23500, premiumFrequency: 'ANNUALLY', premiumDueDate: 10,
    startDate: '2024-06-10T00:00:00.000Z', endDate: '2027-06-10T00:00:00.000Z',
    nomination: { status: 'SET', nominees: [{ name: 'Priya Sharma', sharePercent: '100.00' }] },
    is80cEligible: false, is80dEligible: true, isForParents: false,
    isPaid: true, lastPaidTransactionId: 'tx-ins-1', lastPaidDate: dateInFY(CURRENT_FY, 2, 10), lastPaidAmount: 23500, assets: [],
  },
  {
    id: 'pol-health-parents', userId: DEMO_ADMIN.id, policyType: 'HEALTH', providerName: 'Star Health',
    policyNumber: 'SH-7741209', policyName: 'Senior Citizens Red Carpet', sumAssured: 1000000,
    premiumAmount: 42000, premiumFrequency: 'ANNUALLY', premiumDueDate: 20,
    startDate: '2024-08-20T00:00:00.000Z', endDate: '2027-08-20T00:00:00.000Z',
    nomination: { status: 'SET', nominees: [{ name: 'Arjun Sharma', sharePercent: '100.00' }] },
    is80cEligible: false, is80dEligible: true, isForParents: true,
    isPaid: true, lastPaidTransactionId: 'tx-ins-2', lastPaidDate: dateInFY(CURRENT_FY, 4, 20), lastPaidAmount: 42000, assets: [],
  },
  {
    id: 'pol-car', userId: DEMO_MEMBER.id, policyType: 'VEHICLE', providerName: 'ICICI Lombard',
    policyNumber: 'IL-3309182', policyName: 'Comprehensive Motor Shield', sumAssured: 1150000,
    premiumAmount: 18400, premiumFrequency: 'ANNUALLY', premiumDueDate: 12,
    startDate: '2025-09-12T00:00:00.000Z', endDate: '2027-09-12T00:00:00.000Z',
    nomination: { status: 'SET', nominees: [{ name: 'Arjun Sharma', sharePercent: '100.00' }] },
    is80cEligible: false, is80dEligible: false, isForParents: false,
    isPaid: true, lastPaidTransactionId: null, lastPaidDate: null, lastPaidAmount: null,
    assets: [{ id: 'asset-car', name: 'Honda City ZX', registrationNumber: 'KA-03-MN-4821', soldAt: null }],
  },
];

export const DEMO_ASSETS: Asset[] = [
  {
    id: 'asset-flat', userId: DEMO_ADMIN.id, assetType: 'PROPERTY', name: 'Koramangala 3BHK Flat',
    value: 12400000, realEstateId: 're-1', goldHoldingId: null, purchaseDate: '2022-06-15T00:00:00.000Z',
    vehicleType: null, registrationNumber: null, make: null, model: null, fuelType: null,
    insurancePolicyId: null, insurancePolicy: null,
    loans: [{ id: 'loan-home', lenderName: 'HDFC Bank', loanType: 'HOME', outstandingBalance: 5420000 }],
    soldAt: null, salePrice: null,
  },
  {
    id: 'asset-car', userId: DEMO_MEMBER.id, assetType: 'VEHICLE', name: 'Honda City ZX',
    value: 1150000, realEstateId: null, goldHoldingId: null, purchaseDate: '2024-09-10T00:00:00.000Z',
    vehicleType: 'FOUR_WHEELER', registrationNumber: 'KA-03-MN-4821', make: 'Honda', model: 'City ZX CVT', fuelType: 'PETROL',
    insurancePolicyId: 'pol-car',
    insurancePolicy: { id: 'pol-car', policyType: 'VEHICLE', providerName: 'ICICI Lombard', policyName: 'Comprehensive Motor Shield', endDate: '2027-09-12T00:00:00.000Z' },
    loans: [{ id: 'loan-car', lenderName: 'ICICI Bank', loanType: 'AUTO', outstandingBalance: 485000 }],
    soldAt: null, salePrice: null,
  },
];

export const DEMO_LOANS = [
  {
    id: 'loan-home', userId: DEMO_ADMIN.id, lenderName: 'HDFC Bank', loanType: 'HOME',
    loanAccountNumber: 'HL-65091827', principalAmount: 7200000, outstandingBalance: 5420000,
    interestRate: 8.5, emiAmount: 62483, emiDate: 5, tenureMonths: 240,
    disbursementDate: '2022-06-15T00:00:00.000Z', endDate: '2042-06-15T00:00:00.000Z',
    closedAt: null, firstEmiDate: '2022-07-05T00:00:00.000Z', preEmiAmount: null,
    isTaxDeductible: true, section24bEligible: true, prepaymentChargesAmount: 0,
    assetId: 'asset-flat', asset: { id: 'asset-flat', assetType: 'PROPERTY', name: 'Koramangala 3BHK Flat', value: 12400000 },
    bankAccountId: 'acc-hdfc-arjun', scheduledBalance: 5432000,
    rateType: 'FLOATING', rateBenchmark: 'REPO', rateSpread: 2.0, fixedUntil: null,
    rateResetRule: 'QUARTERLY', rateChangeAdjust: 'KEEP_EMI', rateChanges: [],
    owners: [
      { userId: DEMO_ADMIN.id, userName: DEMO_ADMIN.name, sharePercent: 60 },
      { userId: DEMO_MEMBER.id, userName: DEMO_MEMBER.name, sharePercent: 40 },
    ],
    sharePercent: 100, outstandingBalanceShare: 5420000, emiAmountShare: 62483, userName: DEMO_ADMIN.name,
  },
  {
    id: 'loan-car', userId: DEMO_MEMBER.id, lenderName: 'ICICI Bank', loanType: 'AUTO',
    loanAccountNumber: 'AL-8821094', principalAmount: 800000, outstandingBalance: 485000,
    interestRate: 9.1, emiAmount: 16648, emiDate: 10, tenureMonths: 60,
    disbursementDate: '2024-09-10T00:00:00.000Z', endDate: '2029-09-10T00:00:00.000Z',
    closedAt: null, firstEmiDate: '2024-10-10T00:00:00.000Z', preEmiAmount: null,
    isTaxDeductible: false, section24bEligible: false, prepaymentChargesAmount: 5000,
    assetId: 'asset-car', asset: { id: 'asset-car', assetType: 'VEHICLE', name: 'Honda City ZX', value: 1150000 },
    bankAccountId: 'acc-icici-priya', scheduledBalance: 486500,
    rateType: 'FIXED', rateBenchmark: null, rateSpread: null, fixedUntil: null,
    rateResetRule: null, rateChangeAdjust: null, rateChanges: [],
    owners: [{ userId: DEMO_MEMBER.id, userName: DEMO_MEMBER.name, sharePercent: 100 }],
    sharePercent: 100, outstandingBalanceShare: 485000, emiAmountShare: 16648, userName: DEMO_MEMBER.name,
  },
];

export const DEMO_LOAN_PREPAYMENTS: Record<string, Array<{
  id: string; amount: number; date: string; notes: string; reducedEmi: number | null; tenureReduced: number | null; createdAt: string;
}>> = {
  'loan-home': [
    {
      id: 'prep-1', amount: 250000, date: dateInFY(CURRENT_FY, 3, 18),
      notes: 'Annual bonus part-prepayment', reducedEmi: null, tenureReduced: 9,
      createdAt: dateInFY(CURRENT_FY, 3, 18),
    },
  ],
  'loan-car': [],
};

export const DEMO_LOAN_RATE_CHANGES: Record<string, Array<Record<string, unknown>>> = {
  'loan-home': [
    {
      id: 'rc-1', loanId: 'loan-home', effectiveFrom: dateInFY(CURRENT_FY, 2, 1),
      reason: 'BENCHMARK_CHANGED', adjust: 'KEEP_EMI', newRate: 8.5, oldRate: 8.75,
      oldEmi: 62483, newEmi: 62483, oldTenureMonths: 198, newTenureMonths: 192,
      oldEndDate: '2042-12-15T00:00:00.000Z', newEndDate: '2042-06-15T00:00:00.000Z',
      feeAmount: null, appliedAt: dateInFY(CURRENT_FY, 2, 1), failedReason: null,
      createdAt: dateInFY(CURRENT_FY, 2, 1),
    },
  ],
  'loan-car': [],
};

export const DEMO_BUDGETS: BudgetActualItem[] = [
  { id: 'bud-1', userId: DEMO_ADMIN.id, categoryId: 'cat-groceries', amount: 22000, period: 'MONTHLY', fyYear: CURRENT_FY, category: catRef('cat-groceries'), actual: 16400, remaining: 5600, pctUsed: 74.5 },
  { id: 'bud-2', userId: DEMO_ADMIN.id, categoryId: 'cat-dining', amount: 10000, period: 'MONTHLY', fyYear: CURRENT_FY, category: catRef('cat-dining'), actual: 7850, remaining: 2150, pctUsed: 78.5 },
  { id: 'bud-3', userId: DEMO_ADMIN.id, categoryId: 'cat-utilities', amount: 9500, period: 'MONTHLY', fyYear: CURRENT_FY, category: catRef('cat-utilities'), actual: 8120, remaining: 1380, pctUsed: 85.5 },
  { id: 'bud-4', userId: DEMO_ADMIN.id, categoryId: 'cat-fuel', amount: 8000, period: 'MONTHLY', fyYear: CURRENT_FY, category: catRef('cat-fuel'), actual: 5400, remaining: 2600, pctUsed: 67.5 },
  { id: 'bud-5', userId: DEMO_MEMBER.id, categoryId: 'cat-groceries', amount: 12000, period: 'MONTHLY', fyYear: CURRENT_FY, category: catRef('cat-groceries'), actual: 8900, remaining: 3100, pctUsed: 74.2 },
  { id: 'bud-6', userId: DEMO_MEMBER.id, categoryId: 'cat-education', amount: 15000, period: 'MONTHLY', fyYear: CURRENT_FY, category: catRef('cat-education'), actual: 14500, remaining: 500, pctUsed: 96.7 },
  { id: 'bud-7', userId: DEMO_MEMBER.id, categoryId: 'cat-subscriptions', amount: 3500, period: 'MONTHLY', fyYear: CURRENT_FY, category: catRef('cat-subscriptions'), actual: 2648, remaining: 852, pctUsed: 75.7 },
];

export const DEMO_RECURRING = [
  {
    id: 'rec-1', userId: DEMO_ADMIN.id, frequency: 'MONTHLY', nextRunDate: isoDaysFromNow(5), isActive: true,
    subscriptionId: null, amount: '62483.00', type: 'EXPENSE', description: 'HDFC Home Loan EMI',
    categoryId: null, bankAccountId: 'acc-hdfc-arjun', paymentMode: 'AUTO_DEBIT', tags: ['home-loan'],
    category: null, bankAccount: { id: 'acc-hdfc-arjun', bankName: 'HDFC Bank', accountNumberLast4: '4821', accountType: 'SAVINGS' },
  },
  {
    id: 'rec-2', userId: DEMO_ADMIN.id, frequency: 'MONTHLY', nextRunDate: isoDaysFromNow(8), isActive: true,
    subscriptionId: 'sub-1', amount: '1499.00', type: 'EXPENSE', description: 'Airtel Xstream Fiber 300 Mbps',
    categoryId: 'cat-utilities', bankAccountId: 'acc-icici-cc-arjun', paymentMode: 'CARD', tags: ['internet'],
    category: catRef('cat-utilities'),
    bankAccount: { id: 'acc-icici-cc-arjun', bankName: 'ICICI Amazon Pay', accountNumberLast4: '9014', accountType: 'CREDIT_CARD' },
  },
  {
    id: 'rec-3', userId: DEMO_MEMBER.id, frequency: 'MONTHLY', nextRunDate: isoDaysFromNow(11), isActive: true,
    subscriptionId: 'sub-2', amount: '649.00', type: 'EXPENSE', description: 'Netflix Standard Plan',
    categoryId: 'cat-subscriptions', bankAccountId: 'acc-icici-priya', paymentMode: 'AUTO_DEBIT', tags: ['ott'],
    category: catRef('cat-subscriptions'),
    bankAccount: { id: 'acc-icici-priya', bankName: 'ICICI Bank', accountNumberLast4: '6102', accountType: 'SAVINGS' },
  },
];

export const DEMO_SUBSCRIPTIONS = [
  {
    id: 'sub-1', userId: DEMO_ADMIN.id, name: 'Airtel Xstream Fiber', vendor: 'Bharti Airtel', status: 'ACTIVE',
    startDate: '2024-04-01T00:00:00.000Z', trialEndDate: null, cancelledAt: null,
    currentPrice: 1499, annualisedCost: 17988, nextRenewalDate: isoDaysFromNow(8),
    prices: [{ id: 'sp-1', amount: 1499, effectiveFrom: '2024-04-01T00:00:00.000Z', note: '300 Mbps plan' }],
    usage: { chargeCount: 9, totalPaid: 13491, averageCharge: 1499, firstChargeDate: '2026-04-08T00:00:00.000Z', lastChargeDate: isoDaysFromNow(-18), priceMismatch: null },
    recurringRule: DEMO_RECURRING[1],
  },
  {
    id: 'sub-2', userId: DEMO_MEMBER.id, name: 'Netflix Standard', vendor: 'Netflix India', status: 'ACTIVE',
    startDate: '2024-06-01T00:00:00.000Z', trialEndDate: null, cancelledAt: null,
    currentPrice: 649, annualisedCost: 7788, nextRenewalDate: isoDaysFromNow(11),
    prices: [{ id: 'sp-2', amount: 649, effectiveFrom: '2024-06-01T00:00:00.000Z', note: null }],
    usage: { chargeCount: 9, totalPaid: 5841, averageCharge: 649, firstChargeDate: '2026-04-11T00:00:00.000Z', lastChargeDate: isoDaysFromNow(-19), priceMismatch: null },
    recurringRule: DEMO_RECURRING[2],
  },
  {
    id: 'sub-3', userId: DEMO_MEMBER.id, name: 'Amazon Prime Annual', vendor: 'Amazon India', status: 'ACTIVE',
    startDate: '2025-02-15T00:00:00.000Z', trialEndDate: null, cancelledAt: null,
    currentPrice: 1499, annualisedCost: 1499, nextRenewalDate: isoDaysFromNow(45),
    prices: [{ id: 'sp-3', amount: 1499, effectiveFrom: '2025-02-15T00:00:00.000Z', note: 'Yearly' }],
    usage: { chargeCount: 1, totalPaid: 1499, averageCharge: 1499, firstChargeDate: '2026-02-15T00:00:00.000Z', lastChargeDate: '2026-02-15T00:00:00.000Z', priceMismatch: null },
    recurringRule: null,
  },
];

const accById = new Map(DEMO_ACCOUNTS.map((a) => [a.id, a]));
const userById = new Map(DEMO_USERS.map((u) => [u.id, u]));

interface TxSeed {
  id: string;
  userId: string;
  date: string;
  description: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  paymentMode: string;
  categoryId?: string | null;
  bankAccountId: string;
  tags?: string[];
  loanId?: string | null;
  sipId?: string | null;
  insurancePolicyId?: string | null;
  advanceTaxFy?: string | null;
}

const TX_SEEDS: TxSeed[] = [
  { id: 'tx-1', userId: DEMO_ADMIN.id, date: isoDaysFromNow(-1), description: 'Salary Credit — Infosys Technologies', amount: 215000, type: 'INCOME', paymentMode: 'NEFT', categoryId: 'cat-salary', bankAccountId: 'acc-hdfc-arjun', tags: ['salary'] },
  { id: 'tx-2', userId: DEMO_MEMBER.id, date: isoDaysFromNow(-1), description: 'Salary Credit — Razorpay Software', amount: 145000, type: 'INCOME', paymentMode: 'NEFT', categoryId: 'cat-salary', bankAccountId: 'acc-icici-priya', tags: ['salary'] },
  { id: 'tx-3', userId: DEMO_PARENT.id, date: isoDaysFromNow(-2), description: 'Monthly Pension — Central Govt CPAO', amount: 52000, type: 'INCOME', paymentMode: 'NEFT', categoryId: 'cat-pension', bankAccountId: 'acc-sbi-ramesh', tags: ['pension'] },
  { id: 'tx-4', userId: DEMO_ADMIN.id, date: isoDaysFromNow(-2), description: 'HDFC Home Loan EMI', amount: 62483, type: 'EXPENSE', paymentMode: 'AUTO_DEBIT', categoryId: null, bankAccountId: 'acc-hdfc-arjun', loanId: 'loan-home', tags: ['emi'] },
  { id: 'tx-5', userId: DEMO_ADMIN.id, date: isoDaysFromNow(-3), description: 'SIP — Parag Parikh Flexi Cap Direct', amount: 25000, type: 'EXPENSE', paymentMode: 'AUTO_DEBIT', categoryId: null, bankAccountId: 'acc-hdfc-arjun', sipId: 'sip-1', tags: ['sip'] },
  { id: 'tx-6', userId: DEMO_ADMIN.id, date: isoDaysFromNow(-3), description: 'BigBasket Weekly Groceries', amount: 4680, type: 'EXPENSE', paymentMode: 'UPI', categoryId: 'cat-groceries', bankAccountId: 'acc-hdfc-arjun', tags: ['groceries'] },
  { id: 'tx-7', userId: DEMO_MEMBER.id, date: isoDaysFromNow(-4), description: 'ICICI Auto Loan EMI', amount: 16648, type: 'EXPENSE', paymentMode: 'AUTO_DEBIT', categoryId: null, bankAccountId: 'acc-icici-priya', loanId: 'loan-car', tags: ['emi'] },
  { id: 'tx-8', userId: DEMO_MEMBER.id, date: isoDaysFromNow(-5), description: 'SIP — Mirae Asset ELSS Tax Saver', amount: 12500, type: 'EXPENSE', paymentMode: 'AUTO_DEBIT', categoryId: null, bankAccountId: 'acc-icici-priya', sipId: 'sip-2', tags: ['sip', '80c'] },
  { id: 'tx-9', userId: DEMO_ADMIN.id, date: isoDaysFromNow(-6), description: 'BESCOM Electricity Bill', amount: 3420, type: 'EXPENSE', paymentMode: 'UPI', categoryId: 'cat-utilities', bankAccountId: 'acc-hdfc-arjun', tags: ['electricity'] },
  { id: 'tx-10', userId: DEMO_ADMIN.id, date: isoDaysFromNow(-7), description: 'Swiggy Family Dinner — MTR', amount: 2150, type: 'EXPENSE', paymentMode: 'CARD', categoryId: 'cat-dining', bankAccountId: 'acc-icici-cc-arjun', tags: ['dining'] },
  { id: 'tx-11', userId: DEMO_MEMBER.id, date: isoDaysFromNow(-8), description: 'National Public School Term Fee', amount: 14500, type: 'EXPENSE', paymentMode: 'NETBANKING', categoryId: 'cat-education', bankAccountId: 'acc-icici-priya', tags: ['school'] },
  { id: 'tx-12', userId: DEMO_ADMIN.id, date: isoDaysFromNow(-10), description: 'IndianOil Petrol Bunk Indiranagar', amount: 3200, type: 'EXPENSE', paymentMode: 'CARD', categoryId: 'cat-fuel', bankAccountId: 'acc-icici-cc-arjun', tags: ['fuel'] },
  { id: 'tx-13', userId: DEMO_PARENT.id, date: isoDaysFromNow(-12), description: 'Apollo Pharmacy Monthly Medicines', amount: 2850, type: 'EXPENSE', paymentMode: 'UPI', categoryId: 'cat-healthcare', bankAccountId: 'acc-sbi-ramesh', tags: ['medical'] },
  { id: 'tx-14', userId: DEMO_ADMIN.id, date: isoDaysFromNow(-15), description: 'Advance Tax Q3 Challan 280', amount: 45000, type: 'EXPENSE', paymentMode: 'NETBANKING', categoryId: null, bankAccountId: 'acc-hdfc-arjun', advanceTaxFy: CURRENT_FY, tags: ['tax'] },
  { id: 'tx-15', userId: DEMO_ADMIN.id, date: isoDaysFromNow(-18), description: 'Airtel Xstream Fiber Monthly', amount: 1499, type: 'EXPENSE', paymentMode: 'CARD', categoryId: 'cat-utilities', bankAccountId: 'acc-icici-cc-arjun', tags: ['internet'] },
  { id: 'tx-16', userId: DEMO_MEMBER.id, date: isoDaysFromNow(-20), description: 'Blinkit Groceries & Dairy', amount: 3120, type: 'EXPENSE', paymentMode: 'UPI', categoryId: 'cat-groceries', bankAccountId: 'acc-icici-priya', tags: ['groceries'] },
  { id: 'tx-ins-1', userId: DEMO_ADMIN.id, date: dateInFY(CURRENT_FY, 2, 10), description: 'HDFC ERGO Family Floater Renewal', amount: 23500, type: 'EXPENSE', paymentMode: 'NETBANKING', categoryId: null, bankAccountId: 'acc-hdfc-arjun', insurancePolicyId: 'pol-health-family', tags: ['80d'] },
  { id: 'tx-ins-2', userId: DEMO_ADMIN.id, date: dateInFY(CURRENT_FY, 4, 20), description: 'Star Health Senior Citizens Premium', amount: 42000, type: 'EXPENSE', paymentMode: 'NETBANKING', categoryId: null, bankAccountId: 'acc-hdfc-arjun', insurancePolicyId: 'pol-health-parents', tags: ['80d'] },
];

export const DEMO_TRANSACTIONS = TX_SEEDS.map((seed) => {
  const cat = seed.categoryId ? catRef(seed.categoryId) : null;
  const acc = accById.get(seed.bankAccountId)!;
  const usr = userById.get(seed.userId)!;
  return {
    id: seed.id,
    userId: seed.userId,
    date: seed.date,
    description: seed.description,
    remark: seed.description,
    amount: seed.amount.toFixed(2),
    type: seed.type,
    paymentMode: seed.paymentMode,
    tags: seed.tags ?? [],
    categoryId: seed.categoryId ?? null,
    bankAccountId: seed.bankAccountId,
    transferPairId: null,
    transferExternalAccount: null,
    isOneSidedTransfer: false,
    isCreditCardBillPayment: false,
    refundForTransactionId: null,
    sipId: seed.sipId ?? null,
    insurancePolicyId: seed.insurancePolicyId ?? null,
    loanId: seed.loanId ?? null,
    isPrepaymentPayment: false,
    advanceTaxFy: seed.advanceTaxFy ?? null,
    category: cat,
    bankAccount: { id: acc.id, bankName: acc.bankName, accountNumberLast4: acc.accountNumberLast4, accountType: acc.accountType },
    user: { id: usr.id, name: usr.name, colorTag: usr.colorTag },
  };
});

export const DEMO_CATEGORY_RULES = [
  { id: 'rule-1', userId: DEMO_ADMIN.id, categoryId: 'cat-groceries', matchType: 'KEYWORD', pattern: 'bigbasket', priority: 1, category: { id: 'cat-groceries', name: 'Groceries', type: 'EXPENSE' } },
  { id: 'rule-2', userId: DEMO_ADMIN.id, categoryId: 'cat-dining', matchType: 'KEYWORD', pattern: 'swiggy', priority: 2, category: { id: 'cat-dining', name: 'Dining Out', type: 'EXPENSE' } },
  { id: 'rule-3', userId: DEMO_MEMBER.id, categoryId: 'cat-groceries', matchType: 'KEYWORD', pattern: 'blinkit', priority: 1, category: { id: 'cat-groceries', name: 'Groceries', type: 'EXPENSE' } },
];

export const DEMO_LEARNED_CATEGORIES = [
  { userId: DEMO_ADMIN.id, type: 'EXPENSE', merchant: 'bescom', categoryId: 'cat-utilities', categoryName: 'Utilities & Bills', count: 9, total: 9, keyword: 'bescom' },
  { userId: DEMO_ADMIN.id, type: 'EXPENSE', merchant: 'indianoil', categoryId: 'cat-fuel', categoryName: 'Fuel & Transport', count: 6, total: 6, keyword: 'indianoil' },
  { userId: DEMO_MEMBER.id, type: 'EXPENSE', merchant: 'blinkit', categoryId: 'cat-groceries', categoryName: 'Groceries', count: 7, total: 7, keyword: 'blinkit' },
];

export const DEMO_IMPORT_HISTORY = [
  {
    id: 'imp-demo-1', userId: DEMO_ADMIN.id, filename: 'HDFC_Statement_Dec.csv', bankName: 'HDFC',
    importedAt: isoDaysFromNow(-4), importedCount: 28, undoneAt: null,
    memberName: DEMO_ADMIN.name, activeCount: 28, linkedCount: 28,
  },
];

export const DEMO_ACTIVITY_ROWS: ActivityEntry[] = [
  {
    id: 'act-1', at: isoDaysFromNow(-1), who: { id: DEMO_ADMIN.id, name: DEMO_ADMIN.name, colorTag: DEMO_ADMIN.colorTag },
    kind: 'CHANGE', action: 'CREATE', entityType: 'Transaction', subject: 'Salary Credit — Infosys Technologies',
    amount: '215000.00', previousAmount: null, detail: {}, device: 'Chrome · Linux', ipPrefix: null,
  },
  {
    id: 'act-2', at: isoDaysFromNow(-4), who: { id: DEMO_ADMIN.id, name: DEMO_ADMIN.name, colorTag: DEMO_ADMIN.colorTag },
    kind: 'IMPORT', action: 'CREATE', entityType: 'BankStatementImport', subject: 'HDFC_Statement_Dec.csv',
    amount: null, previousAmount: null, detail: { rows: 28, imported: 28, duplicates: 0 }, device: 'Chrome · Linux', ipPrefix: null,
  },
  {
    id: 'act-3', at: isoDaysFromNow(-6), who: { id: DEMO_MEMBER.id, name: DEMO_MEMBER.name, colorTag: DEMO_MEMBER.colorTag },
    kind: 'CHANGE', action: 'CREATE', entityType: 'Transaction', subject: 'National Public School Term Fee',
    amount: '14500.00', previousAmount: null, detail: {}, device: 'Safari · iOS', ipPrefix: null,
  },
];

export const DEMO_EXCHANGE_RATES = [
  { fromCurrency: 'USD', toCurrency: 'INR', rate: 84.5, updatedAt: TODAY_ISO },
  { fromCurrency: 'EUR', toCurrency: 'INR', rate: 91.2, updatedAt: TODAY_ISO },
  { fromCurrency: 'GBP', toCurrency: 'INR', rate: 106.8, updatedAt: TODAY_ISO },
];

export function scopeByMember<T extends { userId: string }>(items: T[], memberId: string | null): T[] {
  return memberId ? items.filter((i) => i.userId === memberId) : items;
}
