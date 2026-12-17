/**
 * Unit tests for pure tax calculation functions in taxService.ts.
 *
 * The internal functions (calcOldRegimeTax, calcNewRegimeTax, addSurchargeAndCess,
 * resolveNewRegimeSlab) are exercised indirectly through getTaxSummary with a mocked
 * prisma that returns a controlled profile and empty arrays for all deduction queries.
 * calcHRAExemption is exported and tested directly.
 *
 * No real DB needed — all prisma calls are mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock prisma (dual export — taxService uses both named and default imports)
vi.mock('../config/prisma', () => {
  const mockPrisma = {
    taxProfile: { findUnique: vi.fn(), upsert: vi.fn() },
    transaction: { aggregate: vi.fn().mockResolvedValue({ _sum: { amount: null } }) },
    investment: { findMany: vi.fn().mockResolvedValue([]) },
    fixedDeposit: { findMany: vi.fn().mockResolvedValue([]) },
    insurancePolicy: { findMany: vi.fn().mockResolvedValue([]) },
    loan: { findMany: vi.fn().mockResolvedValue([]) },
    advanceTaxEvent: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return { default: mockPrisma, prisma: mockPrisma };
});

// taxService imports buildAmortizationSchedule from loanService
vi.mock('../services/loanService', () => ({
  buildAmortizationSchedule: vi.fn().mockReturnValue([]),
}));

// getITR2Summary imports these three; getTaxSummary does NOT
vi.mock('../services/capitalGainsService', () => ({
  calcCapitalGainsSummary: vi.fn().mockResolvedValue({
    stcg: 0,
    ltcg: 0,
    totalTaxableGain: 0,
    entries: [],
  }),
}));
vi.mock('../services/otherIncomeService', () => ({
  calcOtherIncomeSummary: vi.fn().mockResolvedValue({
    breakdown: {},
    foreignDividend: 0,
    totalForeignWithholdingTax: 0,
    grossTotal: 0,
    deduction80TTA: 0,
    taxableTotal: 0,
    totalTdsDeducted: 0,
  }),
}));
vi.mock('../services/housePropertyService', () => ({
  calcHousePropertyIncome: vi.fn().mockResolvedValue({
    properties: [],
    totalHPIncome: 0,
    hpLossSetOff: 0,
    taxableHPIncome: 0,
  }),
}));

import prisma from '../config/prisma';
import {
  calcHRAExemption,
  getTaxSummary,
  getITR2Summary,
  getTaxProfile,
  upsertTaxProfile,
  getAdvanceTaxCalendar,
  get80CTracker,
} from '../services/taxService';
import { calcCapitalGainsSummary } from '../services/capitalGainsService';
import { calcOtherIncomeSummary } from '../services/otherIncomeService';
import { calcHousePropertyIncome } from '../services/housePropertyService';
import { buildAmortizationSchedule } from '../services/loanService';

const profileMock = prisma.taxProfile.findUnique as ReturnType<typeof vi.fn>;

/**
 * Build a zero-deduction profile for a given grossSalary and regime/fy.
 * All deduction fields are 0 so the only driver of tax is the salary.
 */
function makeProfile(grossSalary: number, regime: 'OLD' | 'NEW' = 'OLD') {
  return {
    grossSalary,
    regime,
    hraReceived: 0,
    rentPaidMonthly: 0,
    cityType: 'NON_METRO',
    taxPaidAdvance: 0,
    taxPaidTds: 0,
    taxPaidSelfAssessment: 0,
    deduction80C: 0,
    nps80Ccd1B: 0,
    deduction80E: 0,
    deduction80G: 0,
    otherDeductions: 0,
  };
}

beforeEach(() => {
  // resetAllMocks clears both call history AND implementations, giving each test
  // a guaranteed clean slate rather than relying on prior test's mock state.
  vi.resetAllMocks();
  // Re-apply defaults for all mocks (resetAllMocks wipes vi.mock() factory implementations too)
  (prisma.investment.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (prisma.fixedDeposit.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (prisma.insurancePolicy.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (prisma.loan.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
  (prisma as any).advanceTaxEvent.findMany.mockResolvedValue([]);
  (prisma as any).transaction.aggregate.mockResolvedValue({ _sum: { amount: null } });
  (prisma.taxProfile as any).upsert.mockResolvedValue(null);
  (buildAmortizationSchedule as ReturnType<typeof vi.fn>).mockReturnValue([]);
  (calcCapitalGainsSummary as ReturnType<typeof vi.fn>).mockResolvedValue({
    stcg: 0, ltcg: 0, totalTaxableGain: 0, entries: [],
  });
  (calcOtherIncomeSummary as ReturnType<typeof vi.fn>).mockResolvedValue({
    breakdown: {}, foreignDividend: 0, totalForeignWithholdingTax: 0,
    grossTotal: 0, deduction80TTA: 0, taxableTotal: 0, totalTdsDeducted: 0,
  });
  (calcHousePropertyIncome as ReturnType<typeof vi.fn>).mockResolvedValue({
    properties: [], totalHPIncome: 0, hpLossSetOff: 0, taxableHPIncome: 0,
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// calcHRAExemption (directly exported)
// ─────────────────────────────────────────────────────────────────────────────

describe('calcHRAExemption', () => {
  // min(hraReceived, rentExcess, metroLimit)

  it('hraReceived is the binding limit when it is smallest', () => {
    // basic=600K, hra=5K, rent=300K metro → min(5K, 240K, 300K) = 5K
    expect(calcHRAExemption(600_000, 5_000, 300_000, true)).toBe(5_000);
  });

  it('rent excess is the binding limit when it is smallest', () => {
    // basic=600K, hra=200K, rent=65K metro → rentExcess=max(65K-60K,0)=5K → min(200K,5K,300K)=5K
    expect(calcHRAExemption(600_000, 200_000, 65_000, true)).toBe(5_000);
  });

  it('metro limit (50% of basic) is the binding limit', () => {
    // basic=600K, hra=400K, rent=400K metro → rentExcess=340K, metroLimit=300K → min(400K,340K,300K)=300K
    expect(calcHRAExemption(600_000, 400_000, 400_000, true)).toBe(300_000);
  });

  it('non-metro limit is 40% of basic', () => {
    // basic=600K, hra=400K, rent=400K non-metro → nonMetroLimit=240K → min(400K,340K,240K)=240K
    expect(calcHRAExemption(600_000, 400_000, 400_000, false)).toBe(240_000);
  });

  it('zero rent paid yields zero exemption', () => {
    // rentExcess = max(0 - 60K, 0) = 0 → min(anything, 0, anything) = 0
    expect(calcHRAExemption(600_000, 200_000, 0, true)).toBe(0);
  });

  it('returns 0 when rent does not exceed 10% of basic', () => {
    // basic=500K, rent=49K → rentExcess=max(49K-50K,0)=0
    expect(calcHRAExemption(500_000, 150_000, 49_000, true)).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// calcOldRegimeTax + addSurchargeAndCess (via getTaxSummary, old regime)
// ─────────────────────────────────────────────────────────────────────────────

describe('getTaxSummary — old regime tax slabs', () => {
  const FY = '2025-26';

  it('income below ₹2.5L: tax = 0', async () => {
    // grossSalary=300K → taxable=250K (std deduction 50K)
    profileMock.mockResolvedValue(makeProfile(300_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.tax).toBe(0);
  });

  it('87A rebate covers entire 5% slab: income in 5% slab (taxable 300K) → tax = 0', async () => {
    // grossSalary=350K → taxable=300K → rawTax=2500 but rebate=12500 → max(-10000,0)=0
    // The Sec 87A rebate eliminates ALL tax for taxable income ≤ ₹5L in old regime
    profileMock.mockResolvedValue(makeProfile(350_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.tax).toBe(0);
  });

  it('87A rebate: taxable income = ₹5L → tax is 0 after rebate', async () => {
    // grossSalary=550K → taxable=500K → rawTax=12500 → rebate=12500 → tax=0 → with cess=0
    profileMock.mockResolvedValue(makeProfile(550_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.tax).toBe(0);
  });

  it('income in 20% slab: correct tax + cess', async () => {
    // grossSalary=1050K → taxable=1000K → rawTax=12500+(500K*0.20)=112500 → with cess=117000
    profileMock.mockResolvedValue(makeProfile(1_050_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.tax).toBeCloseTo(117_000, 0);
  });

  it('income in 30% slab: correct tax + cess', async () => {
    // grossSalary=1200K → taxable=1150K → rawTax=112500+(150K*0.30)=157500 → with cess=163800
    profileMock.mockResolvedValue(makeProfile(1_200_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.tax).toBeCloseTo(163_800, 0);
  });

  it('surcharge applies at 10% for taxable income > ₹50L', async () => {
    // grossSalary=5100K → taxable=5050K
    // rawTax=112500+(4050K*0.30)=1327500
    // surcharge=1327500*0.10=132750
    // total=(1327500+132750)*1.04=1518660
    profileMock.mockResolvedValue(makeProfile(5_100_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.tax).toBeCloseTo(1_518_660, 0);
  });

  it('taxableIncome field is set correctly', async () => {
    profileMock.mockResolvedValue(makeProfile(600_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.taxableIncome).toBe(550_000); // 600K - 50K std deduction
  });

  it('surcharge applies at 15% for income ₹1–2 crore (line 88 branch)', async () => {
    // grossSalary=15M → taxable=14.95M → rawTax=112500+(13.95M*0.30)=4,297,500
    // surcharge=4,297,500*0.15=644,625 → total=(4,297,500+644,625)*1.04=5,139,810
    profileMock.mockResolvedValue(makeProfile(15_000_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.tax).toBeCloseTo(5_139_810, 0);
  });

  it('surcharge applies at 25% for old regime income ₹2–5 crore (line 89 branch)', async () => {
    // grossSalary=30M → taxable=29.95M → rawTax=112500+(28.95M*0.30)=8,797,500
    // surcharge=8,797,500*0.25=2,199,375 → total=(8,797,500+2,199,375)*1.04=11,436,750
    profileMock.mockResolvedValue(makeProfile(30_000_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.tax).toBeCloseTo(11_436_750, 0);
  });

  it('surcharge applies at 37% for old regime income > ₹5 crore', async () => {
    // grossSalary=52M → taxable=51.95M → rawTax=112500+(50.95M*0.30)=15,397,500
    // surcharge=15,397,500*0.37=5,697,075 → total=(15,397,500+5,697,075)*1.04=21,938,358
    profileMock.mockResolvedValue(makeProfile(52_000_000));
    const result = await getTaxSummary('u1', FY);
    expect(result.oldRegime.tax).toBeCloseTo(21_938_358, 0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// calcNewRegimeTax + resolveNewRegimeSlab (via getTaxSummary, new regime)
// ─────────────────────────────────────────────────────────────────────────────

describe('getTaxSummary — new regime 2025-26 slabs', () => {
  it('income ≤ ₹12L rebate threshold → tax = 0 (87A rebate)', async () => {
    // grossSalary=1275K → taxable=1275K-75K(stdDed)=1200K → rebate applies → tax=0
    profileMock.mockResolvedValue(makeProfile(1_275_000, 'NEW'));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.newRegime.tax).toBe(0);
  });

  it('income just above ₹12L → tax > 0', async () => {
    // grossSalary=1375K → taxable=1300K → no rebate
    // slab: 60000+(1300K-1200K)*0.15=75000 → with cess=78000
    profileMock.mockResolvedValue(makeProfile(1_375_000, 'NEW'));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.newRegime.tax).toBeCloseTo(78_000, 0);
  });

  it('marginal relief just above ₹12L: tax never exceeds the income above the threshold', async () => {
    // grossSalary=1285K → taxable=1210K → slab tax 61,000 but only ₹10,000 is above ₹12L
    // → 87A marginal relief caps tax at 10,000 → with cess 10,400 (was 63,440 all-or-nothing)
    profileMock.mockResolvedValue(makeProfile(1_285_000, 'NEW'));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.newRegime.tax).toBeCloseTo(10_400, 0);
  });

  it('new regime uses 75K standard deduction (not 50K old regime)', async () => {
    // 2025-26 new regime: std deduction = 75K
    profileMock.mockResolvedValue(makeProfile(1_375_000, 'NEW'));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.newRegime.taxableIncome).toBe(1_300_000); // 1375K - 75K
  });

  it('2025-26 slab: income ₹1.6M–₹2.0M bracket (line 43)', async () => {
    // grossSalary=1800K → taxable=1725K → slab: 120000+(125K*0.20)=145000 → cess=150800
    profileMock.mockResolvedValue(makeProfile(1_800_000, 'NEW'));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.newRegime.tax).toBeCloseTo(150_800, 0);
  });

  it('2025-26 slab: income ₹2.0M–₹2.4M bracket (line 44)', async () => {
    // grossSalary=2150K → taxable=2075K → slab: 200000+(75K*0.25)=218750 → cess=227500
    profileMock.mockResolvedValue(makeProfile(2_150_000, 'NEW'));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.newRegime.tax).toBeCloseTo(227_500, 0);
  });

  it('surcharge capped at 25% for new regime income > ₹5 crore', async () => {
    // grossSalary=52M → taxable=51.925M (75K std ded) → rawTax=300K+(49.525M*0.30)=15,157,500
    // surcharge=15,157,500*0.25=3,789,375 → total=(15,157,500+3,789,375)*1.04=19,704,750
    profileMock.mockResolvedValue(makeProfile(52_000_000, 'NEW'));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.newRegime.tax).toBeCloseTo(19_704_750, 0);
  });
});

describe('getTaxSummary — new regime 2024-25 slabs', () => {
  it('2024-25 rebate threshold is ₹7L (not ₹12L)', async () => {
    // grossSalary=875K → taxable=875K-75K=800K > 700K rebate threshold → no rebate
    // slab: 20000+(800K-700K)*0.10=30000 → with cess=31200
    profileMock.mockResolvedValue(makeProfile(875_000, 'NEW'));
    const result = await getTaxSummary('u1', '2024-25');
    expect(result.newRegime.tax).toBeCloseTo(31_200, 0);
  });

  it('2024-25 marginal relief just above ₹7L', async () => {
    // grossSalary=785K → taxable=710K → slab 21,000, but only ₹10,000 is above ₹7L
    // → tax 10,000 → with cess 10,400
    profileMock.mockResolvedValue(makeProfile(785_000, 'NEW'));
    const result = await getTaxSummary('u1', '2024-25');
    expect(result.newRegime.tax).toBeCloseTo(10_400, 0);
  });

  it('2024-25 income within ₹7L → 0 tax after rebate', async () => {
    // grossSalary=775K → taxable=775K-75K=700K → rebate threshold=700K → tax=0
    profileMock.mockResolvedValue(makeProfile(775_000, 'NEW'));
    const result = await getTaxSummary('u1', '2024-25');
    expect(result.newRegime.tax).toBe(0);
  });

  it('2024-25 slab: income ≤₹3L → 0 tax (line 27 branch)', async () => {
    // grossSalary=375K → taxable=375K-75K=300K → slab returns 0 directly (≤3L branch)
    profileMock.mockResolvedValue(makeProfile(375_000, 'NEW'));
    const result = await getTaxSummary('u1', '2024-25');
    expect(result.newRegime.tax).toBe(0);
    expect(result.newRegime.taxableIncome).toBe(300_000);
  });

  it('2024-25 slab: income ≤₹12L bracket (₹1M–₹1.2M range)', async () => {
    // grossSalary=1100K → taxable=1025K → slab: 50000+(25000*0.15)=53750 → with cess=55900
    profileMock.mockResolvedValue(makeProfile(1_100_000, 'NEW'));
    const result = await getTaxSummary('u1', '2024-25');
    expect(result.newRegime.tax).toBeCloseTo(55_900, 0);
  });

  it('2024-25 slab: income ≤₹15L bracket (₹1.2M–₹1.5M range)', async () => {
    // grossSalary=1350K → taxable=1275K → slab: 80000+(75000*0.20)=95000 → with cess=98800
    profileMock.mockResolvedValue(makeProfile(1_350_000, 'NEW'));
    const result = await getTaxSummary('u1', '2024-25');
    expect(result.newRegime.tax).toBeCloseTo(98_800, 0);
  });

  it('2024-25 slab: income >₹15L (top bracket)', async () => {
    // grossSalary=1700K → taxable=1625K → slab: 140000+(125000*0.30)=177500 → with cess=184600
    profileMock.mockResolvedValue(makeProfile(1_700_000, 'NEW'));
    const result = await getTaxSummary('u1', '2024-25');
    expect(result.newRegime.tax).toBeCloseTo(184_600, 0);
  });
});

describe('getTaxSummary — resolveNewRegimeSlab fallback', () => {
  it('unknown future FY uses 2025-26 slabs (closest known)', async () => {
    // FY '2030-31' → resolves to '2025-26': taxable=800K ≤ rebate 1200K → tax=0
    profileMock.mockResolvedValue(makeProfile(875_000, 'NEW'));
    const future = await getTaxSummary('u1', '2030-31');
    expect(future.newRegime.tax).toBe(0); // 2025-26 rebate applies
  });

  it('pre-history FY uses oldest known slab (2024-25)', async () => {
    // FY '2020-21' → no known FY at or before → falls back to '2024-25'
    // taxable=800K > 700K (2024-25 rebate threshold) → tax = 31200
    profileMock.mockResolvedValue(makeProfile(875_000, 'NEW'));
    const old = await getTaxSummary('u1', '2020-21');
    expect(old.newRegime.tax).toBeCloseTo(31_200, 0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getTaxSummary metadata fields
// ─────────────────────────────────────────────────────────────────────────────

describe('getTaxSummary — metadata', () => {
  it('returns the requested FY', async () => {
    profileMock.mockResolvedValue(makeProfile(500_000));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.fy).toBe('2025-26');
  });

  it('electedRegime falls back to OLD when profile has none', async () => {
    profileMock.mockResolvedValue(null); // no profile
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.electedRegime).toBe('OLD');
    expect(result.grossSalary).toBe(0);
  });

  it('null hraReceived and rentPaidMonthly fields fall back to 0 via ?? operator (lines 182-183)', async () => {
    // Exercises the `?? 0` null-coalescing branches inside the profile-truthy path of hraExempt
    profileMock.mockResolvedValue({ ...makeProfile(600_000), hraReceived: null, rentPaidMonthly: null });
    const result = await getTaxSummary('u1', '2025-26');
    // hraExempt = calcHRAExemption(300K, 0, 0, false) = min(0, 0, 120K) = 0
    expect(result.oldRegime.taxableIncome).toBe(550_000); // 600K - 50K std deduction - 0 HRA
  });

  it('recommendedRegime is NEW when new regime tax is lower (concrete case)', async () => {
    // grossSalary=1.2M, FY 2025-26:
    // Old regime: taxable=1150K, rawTax=112500+(150K*0.30)=157500, cess=163800
    // New regime: taxable=1125K ≤ 12L rebate threshold → tax=0
    // → New regime is cheaper → recommendedRegime=NEW
    profileMock.mockResolvedValue(makeProfile(1_200_000));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.recommendedRegime).toBe('NEW');
  });

  it('savings = absolute difference between old and new tax (concrete case)', async () => {
    // Same scenario: old=163800, new=0 → savings=163800
    profileMock.mockResolvedValue(makeProfile(1_200_000));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.savings).toBeCloseTo(163_800, 0);
  });

  it('section24b: uses amortization schedule to compute annual interest (capped at ₹2L)', async () => {
    // Mock a section24b-eligible loan; buildAmortizationSchedule returns 12 rows × ₹15K interest = ₹180K
    // 180K < 200K cap → total24B = 180K reduces oldTaxableIncome
    (prisma.loan.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'loan-1', outstandingBalance: 3_000_000, interestRate: 0.085, emiAmount: 30_000,
        emiDate: new Date('2025-01-01'), section24bEligible: true },
    ]);
    const schedule = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, interest: 15_000, principal: 15_000, balance: 0 }));
    (buildAmortizationSchedule as ReturnType<typeof vi.fn>).mockReturnValue(schedule);
    profileMock.mockResolvedValue(makeProfile(1_500_000));
    const result = await getTaxSummary('u1', '2025-26');
    expect(result.deductions.section24B).toBe(180_000);
    expect(buildAmortizationSchedule).toHaveBeenCalledOnce();
    expect(buildAmortizationSchedule).toHaveBeenCalledWith(
      3_000_000, 0.085, 30_000, new Date('2025-01-01'), expect.any(Date),
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getITR2Summary (exercises capitalGainsService, otherIncomeService, housePropertyService)
// ─────────────────────────────────────────────────────────────────────────────

describe('getITR2Summary', () => {
  it('returns correct structure with zero-value mocked services', async () => {
    profileMock.mockResolvedValue(makeProfile(1_000_000, 'OLD'));
    const result = await getITR2Summary('u1', '2025-26');

    expect(result.fy).toBe('2025-26');
    expect(result.regime).toBe('OLD');

    expect(result.scheduleCG).toMatchObject({
      stcg: 0,
      ltcg: 0,
      totalTaxableGain: 0,
      entryCount: 0,
    });
    expect(result.scheduleOS).toMatchObject({
      grossTotal: 0,
      taxableTotal: 0,
    });
    expect(result.scheduleHP).toMatchObject({
      totalHPIncome: 0,
      taxableHPIncome: 0,
    });
  });

  it('uses profile regime when present', async () => {
    profileMock.mockResolvedValue({ regime: 'NEW' });
    const result = await getITR2Summary('u1', '2025-26');
    expect(result.regime).toBe('NEW');
  });

  it('defaults regime to OLD when no profile exists', async () => {
    profileMock.mockResolvedValue(null);
    const result = await getITR2Summary('u1', '2025-26');
    expect(result.regime).toBe('OLD');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getTaxProfile
// ─────────────────────────────────────────────────────────────────────────────

describe('getTaxProfile', () => {
  it('queries by userId and fyYear composite key', async () => {
    const mockProfile = { userId: 'u1', fyYear: '2025-26', regime: 'OLD' };
    profileMock.mockResolvedValue(mockProfile);
    const result = await getTaxProfile('u1', '2025-26');
    expect(profileMock).toHaveBeenCalledWith({
      where: { userId_fyYear: { userId: 'u1', fyYear: '2025-26' } },
    });
    expect(result).toBe(mockProfile);
  });

  it('returns null when no profile exists', async () => {
    profileMock.mockResolvedValue(null);
    const result = await getTaxProfile('u1', '2025-26');
    expect(result).toBeNull();
  });

  it('uses getCurrentFY() when fy is not provided', async () => {
    profileMock.mockResolvedValue(null);
    await getTaxProfile('u1'); // no fy argument
    // Should still call findUnique with a fyYear (the current FY)
    expect(profileMock).toHaveBeenCalledWith({
      where: { userId_fyYear: { userId: 'u1', fyYear: expect.any(String) } },
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// upsertTaxProfile
// ─────────────────────────────────────────────────────────────────────────────

describe('upsertTaxProfile', () => {
  it('upserts with correct where/create/update shape', async () => {
    const upsertMock = prisma.taxProfile.upsert as ReturnType<typeof vi.fn>;
    const mockProfile = { userId: 'u1', fyYear: '2025-26', grossSalary: 1200000 };
    upsertMock.mockResolvedValue(mockProfile);

    const data = { grossSalary: 1200000 };
    const result = await upsertTaxProfile('u1', '2025-26', data);

    expect(upsertMock).toHaveBeenCalledWith({
      where: { userId_fyYear: { userId: 'u1', fyYear: '2025-26' } },
      create: { userId: 'u1', fyYear: '2025-26', ...data },
      update: data,
    });
    expect(result).toBe(mockProfile);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getAdvanceTaxCalendar
// ─────────────────────────────────────────────────────────────────────────────

describe('getAdvanceTaxCalendar', () => {
  it('returns events ordered by dueDate for the given FY', async () => {
    const events = [
      { id: 'e1', fyYear: '2025-26', dueDate: new Date('2025-06-15'), label: 'Q1' },
      { id: 'e2', fyYear: '2025-26', dueDate: new Date('2025-09-15'), label: 'Q2' },
    ];
    const calMock = (prisma as any).advanceTaxEvent.findMany as ReturnType<typeof vi.fn>;
    calMock.mockResolvedValue(events);

    const result = await getAdvanceTaxCalendar('2025-26');
    expect(calMock).toHaveBeenCalledWith({
      where: { fyYear: '2025-26' },
      orderBy: { dueDate: 'asc' },
    });
    expect(result).toHaveLength(2);
  });

  it('returns empty array when no events exist for the FY', async () => {
    const calMock = (prisma as any).advanceTaxEvent.findMany as ReturnType<typeof vi.fn>;
    calMock.mockResolvedValue([]);
    const result = await getAdvanceTaxCalendar('2020-21');
    expect(result).toHaveLength(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getTaxSummary — 80C / 80D auto-aggregation from holdings
// ─────────────────────────────────────────────────────────────────────────────

describe('getTaxSummary — 80C/80D auto-aggregation', () => {
  const FY = '2025-26';
  const insuranceFindMany = () => prisma.insurancePolicy.findMany as ReturnType<typeof vi.fn>;

  it('sums tax-saving investments, tax-saver FDs and annualised 80C premiums into s80C', async () => {
    profileMock.mockResolvedValue(makeProfile(1_000_000));
    (prisma.investment.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { unitsOrQuantity: 10, purchasePricePerUnit: 2000 }, // 20000
      { unitsOrQuantity: 5, purchasePricePerUnit: 1000 },  // 5000
    ]);
    (prisma.fixedDeposit.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { principalAmount: 30000 },
    ]);
    // Promise.all order: 80C-eligible policies first, then 80D-eligible ones.
    insuranceFindMany()
      .mockResolvedValueOnce([{ premiumAmount: 1000, premiumFrequency: 'MONTHLY' }]) // 12000
      .mockResolvedValueOnce([]);
    const result = await getTaxSummary('u1', FY);
    expect(result.deductions.s80C).toBe(67_000); // 25000 + 30000 + 12000
    expect(result.deductions.s80D).toBe(0);
  });

  it('caps the auto-computed s80C at ₹1.5L', async () => {
    profileMock.mockResolvedValue(makeProfile(1_000_000));
    (prisma.investment.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { unitsOrQuantity: 100, purchasePricePerUnit: 1500 }, // 150000
    ]);
    (prisma.fixedDeposit.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { principalAmount: 50000 },
    ]);
    const result = await getTaxSummary('u1', FY);
    expect(result.deductions.s80C).toBe(150_000);
  });

  it('splits health premiums into self and parents, each capped at ₹25K, ignoring non-health policies', async () => {
    profileMock.mockResolvedValue(makeProfile(1_000_000));
    insuranceFindMany()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { policyType: 'HEALTH', isForParents: false, premiumAmount: 3000, premiumFrequency: 'QUARTERLY' },          // self 12000
        { policyType: 'SUPER_TOP_UP', isForParents: false, premiumAmount: 20000, premiumFrequency: 'ANNUALLY' },    // self 20000
        { policyType: 'CRITICAL_ILLNESS', isForParents: true, premiumAmount: 5000, premiumFrequency: 'HALF_YEARLY' }, // parents 10000
        { policyType: 'HEALTH', isForParents: true, premiumAmount: 8000, premiumFrequency: 'ANNUALLY' },            // parents 8000
        { policyType: 'TERM_LIFE', isForParents: true, premiumAmount: 50000, premiumFrequency: 'ANNUALLY' },        // not 80D
        { policyType: 'TERM_LIFE', isForParents: false, premiumAmount: 40000, premiumFrequency: 'ANNUALLY' },       // not 80D
      ]);
    const result = await getTaxSummary('u1', FY);
    // self 32000 → capped 25000; parents 18000 (under cap)
    expect(result.deductions.s80D).toBe(43_000);
    expect(result.deductions.s80C).toBe(0);
  });

  it('does not cap 80D buckets that are under ₹25K', async () => {
    profileMock.mockResolvedValue(makeProfile(1_000_000));
    insuranceFindMany()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { policyType: 'HEALTH', isForParents: false, premiumAmount: 1500, premiumFrequency: 'MONTHLY' }, // self 18000
        { policyType: 'HEALTH', isForParents: true, premiumAmount: 21000, premiumFrequency: 'ANNUALLY' }, // parents 21000
      ]);
    const result = await getTaxSummary('u1', FY);
    expect(result.deductions.s80D).toBe(39_000);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// get80CTracker
// ─────────────────────────────────────────────────────────────────────────────

describe('get80CTracker', () => {
  const FY = '2025-26';

  it('returns correct breakdown when investments exist', async () => {
    // ELSS: 50K, PPF: 30K → total 80K < 1.5L limit
    (prisma.investment.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { type: 'ELSS', unitsOrQuantity: 100, purchasePricePerUnit: 500 },  // 50000
      { type: 'PPF',  unitsOrQuantity: 300, purchasePricePerUnit: 100 },  // 30000
    ]);
    const result = await get80CTracker('u1', FY);
    expect(result.breakdown.elss).toBeCloseTo(50_000);
    expect(result.breakdown.ppf).toBeCloseTo(30_000);
    expect(result.total).toBeCloseTo(80_000);
    expect(result.utilized).toBeCloseTo(80_000);
    expect(result.remaining).toBeCloseTo(70_000);
    expect(result.limit).toBe(150_000);
  });

  it('caps utilized at ₹1.5L when total exceeds the limit', async () => {
    // ELSS: 1L, PPF: 1L → total = 2L > 1.5L limit
    (prisma.investment.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { type: 'ELSS', unitsOrQuantity: 1000, purchasePricePerUnit: 100 }, // 100000
      { type: 'PPF',  unitsOrQuantity: 1000, purchasePricePerUnit: 100 }, // 100000
    ]);
    const result = await get80CTracker('u1', FY);
    expect(result.total).toBeCloseTo(200_000);
    expect(result.utilized).toBe(150_000); // capped
    expect(result.remaining).toBe(0);
    expect(result.pctUtilized).toBe(100);
  });

  it('returns zero breakdown when no tax-saving instruments exist', async () => {
    // All mocks return [] (default from beforeEach)
    const result = await get80CTracker('u1', FY);
    expect(result.total).toBe(0);
    expect(result.utilized).toBe(0);
    expect(result.remaining).toBe(150_000);
    expect(result.pctUtilized).toBe(0);
  });

  it('queries investments with isTaxSaving=true and FY date range', async () => {
    await get80CTracker('u1', FY);
    const invFindMany = prisma.investment.findMany as ReturnType<typeof vi.fn>;
    const callArgs = invFindMany.mock.calls[0][0];
    expect(callArgs.where.userId).toBe('u1');
    expect(callArgs.where.isTaxSaving).toBe(true);
    expect(callArgs.where.purchaseDate).toHaveProperty('gte');
    expect(callArgs.where.purchaseDate).toHaveProperty('lt');
  });

  it('includes FD tax-saver amount in breakdown', async () => {
    (prisma.fixedDeposit.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { principalAmount: 50000 },
    ]);
    const result = await get80CTracker('u1', FY);
    expect(result.breakdown.fdTaxSaver).toBeCloseTo(50_000);
  });

  it('includes insurance premium (annual) in breakdown', async () => {
    // MONTHLY policy: 1000 * 12 = 12000
    (prisma.insurancePolicy.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { premiumAmount: 1000, premiumFrequency: 'MONTHLY' },
    ]);
    const result = await get80CTracker('u1', FY);
    expect(result.breakdown.licPremiums).toBeCloseTo(12_000);
  });

  it('QUARTERLY frequency multiplier: premiumAmount×4', async () => {
    (prisma.insurancePolicy.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { premiumAmount: 2500, premiumFrequency: 'QUARTERLY' },
    ]);
    const result = await get80CTracker('u1', FY);
    expect(result.breakdown.licPremiums).toBeCloseTo(10_000); // 2500 * 4
  });

  it('HALF_YEARLY frequency multiplier: premiumAmount×2', async () => {
    (prisma.insurancePolicy.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { premiumAmount: 5000, premiumFrequency: 'HALF_YEARLY' },
    ]);
    const result = await get80CTracker('u1', FY);
    expect(result.breakdown.licPremiums).toBeCloseTo(10_000); // 5000 * 2
  });

  it('splits NPS, EPF and non-80C-category holdings into their own buckets', async () => {
    (prisma.investment.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { type: 'NPS',  unitsOrQuantity: 50, purchasePricePerUnit: 1000 }, // 50000
      { type: 'EPF',  unitsOrQuantity: 1,  purchasePricePerUnit: 20000 }, // 20000
      { type: 'SGB',  unitsOrQuantity: 2,  purchasePricePerUnit: 6000 }, // 12000 → others
      { type: 'ELSS', unitsOrQuantity: 20, purchasePricePerUnit: 500 },  // 10000
    ]);
    const result = await get80CTracker('u1', FY);
    expect(result.breakdown).toEqual({
      elss: 10_000, ppf: 0, nps: 50_000, epf: 20_000, fdTaxSaver: 0, licPremiums: 0, others: 12_000,
    });
    expect(result.total).toBe(92_000);
    expect(result.utilized).toBe(92_000);
    expect(result.remaining).toBe(58_000);
  });

  it('unknown/default frequency: premiumAmount returned as-is (×1)', async () => {
    // Any value not in MONTHLY/QUARTERLY/HALF_YEARLY hits the default case (including YEARLY)
    (prisma.insurancePolicy.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      { premiumAmount: 7500, premiumFrequency: 'UNKNOWN_FREQ' },
    ]);
    const result = await get80CTracker('u1', FY);
    expect(result.breakdown.licPremiums).toBeCloseTo(7_500);
  });
});

// ─── §24B apportionment for jointly-held home loans ──────────────────────────

describe('section 24B is apportioned by ownership share', () => {
  const twelveMonthsAt15k = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1, interest: 15_000, principal: 15_000, balance: 0,
  }));

  function mockJointLoan(owners: { userId: string; sharePercent: number }[]) {
    (prisma.loan.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: 'loan-1', userId: 'u1', outstandingBalance: 3_000_000, interestRate: 0.085,
        emiAmount: 30_000, emiDate: new Date('2025-01-01'), section24bEligible: true, owners,
      },
    ]);
    (buildAmortizationSchedule as ReturnType<typeof vi.fn>).mockReturnValue(twelveMonthsAt15k);
    profileMock.mockResolvedValue(makeProfile(1_500_000));
  }

  it('gives each owner their proportion of the ₹1.8L interest', async () => {
    mockJointLoan([{ userId: 'u1', sharePercent: 60 }, { userId: 'u2', sharePercent: 40 }]);
    expect((await getTaxSummary('u1', '2025-26')).deductions.section24B).toBe(108_000);

    mockJointLoan([{ userId: 'u1', sharePercent: 60 }, { userId: 'u2', sharePercent: 40 }]);
    expect((await getTaxSummary('u2', '2025-26')).deductions.section24B).toBe(72_000);
  });

  it('applies the ₹2L ceiling PER OWNER, after the share', async () => {
    // ₹6L annual interest split 50/50 = ₹3L each, capped to ₹2L each — not one ₹2L cap
    // shared between them, which is how joint home-loan relief actually works.
    (prisma.loan.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: 'loan-1', userId: 'u1', outstandingBalance: 9_000_000, interestRate: 0.085,
        emiAmount: 80_000, emiDate: new Date('2025-01-01'), section24bEligible: true,
        owners: [{ userId: 'u1', sharePercent: 50 }, { userId: 'u2', sharePercent: 50 }],
      },
    ]);
    (buildAmortizationSchedule as ReturnType<typeof vi.fn>).mockReturnValue(
      Array.from({ length: 12 }, (_, i) => ({ month: i + 1, interest: 50_000, principal: 10_000, balance: 0 })),
    );
    profileMock.mockResolvedValue(makeProfile(2_500_000));

    expect((await getTaxSummary('u1', '2025-26')).deductions.section24B).toBe(200_000);
  });

  it('still gives the primary owner the full deduction on a solely-held loan', async () => {
    mockJointLoan([]);
    expect((await getTaxSummary('u1', '2025-26')).deductions.section24B).toBe(180_000);
  });

  it('claims nothing for a user with no stake, and skips the schedule entirely', async () => {
    mockJointLoan([{ userId: 'u2', sharePercent: 100 }]);
    const result = await getTaxSummary('stranger', '2025-26');
    expect(result.deductions.section24B).toBe(0);
    expect(buildAmortizationSchedule).not.toHaveBeenCalled();
  });
});
