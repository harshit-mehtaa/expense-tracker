import { describe, it, expect } from 'vitest';
import { setAmountsHidden } from '@/lib/indianFormat';
import {
  coverAmount, annualPremium, yearlyPremiums, coverGroup, policyStatus, taxChips, typeNoun, dayMonth,
} from '@/components/insurance/insuranceDisplay';

const base = {
  startDate: '2019-12-18T00:00:00.000Z',
  premiumFrequency: 'ANNUALLY',
  premiumAmount: 21600,
  is80cEligible: false,
  is80dEligible: false,
};
// 5 Dec 2026, IST mid-morning.
const NOW = new Date('2026-12-05T06:00:00Z');

describe('coverAmount', () => {
  it('masks every size of cover while amounts are hidden, crore and lakh shorthand included', () => {
    setAmountsHidden(true);
    expect([coverAmount(30_000_000), coverAmount(640_000), coverAmount(640_000, true), coverAmount(82_000)])
      .toEqual(['₹••••', '₹••••', '₹••••', '₹••••']);
  });

  it('reads crores and lakhs the way people say them', () => {
    expect(coverAmount(30_000_000)).toBe('₹3 Cr');
    expect(coverAmount(15_000_000)).toBe('₹1.5 Cr');
    expect(coverAmount(2_500_000)).toBe('₹25 lakh');
    expect(coverAmount(640_000)).toBe('₹6.4 lakh');
    expect(coverAmount(85_000)).toBe('₹85,000');
  });
  it('has a compact form for the per-person splits', () => {
    expect(coverAmount(1_500_000, true)).toBe('₹15L');
    expect(coverAmount(20_000_000, true)).toBe('₹2 Cr');
  });
});

describe('annualPremium', () => {
  it('scales by how often the premium is paid', () => {
    expect(annualPremium({ ...base, premiumFrequency: 'MONTHLY', premiumAmount: 1000 })).toBe(12_000);
    expect(annualPremium({ ...base, premiumFrequency: 'QUARTERLY', premiumAmount: 1000 })).toBe(4_000);
    expect(annualPremium({ ...base, premiumFrequency: 'HALF_YEARLY', premiumAmount: 1000 })).toBe(2_000);
    expect(annualPremium(base)).toBe(21_600);
  });
  it('a single premium is not a yearly cost', () => {
    expect(annualPremium({ ...base, premiumFrequency: 'SINGLE' })).toBeNull();
    expect(yearlyPremiums([base, { ...base, premiumFrequency: 'SINGLE' }])).toBe(21_600);
  });
});

describe('coverGroup and typeNoun', () => {
  it('groups policy types into the four cover tiles', () => {
    expect(coverGroup('TERM_LIFE')).toBe('life');
    expect(coverGroup('ULIP')).toBe('life');
    expect(coverGroup('SUPER_TOP_UP')).toBe('health');
    expect(coverGroup('VEHICLE')).toBe('vehicle');
    expect(coverGroup('HOME')).toBe('home');
    expect(coverGroup('TRAVEL')).toBe('other');
  });
  it('names a type in a word', () => {
    expect(typeNoun('TERM_LIFE')).toBe('term');
    expect(typeNoun('VEHICLE')).toBe('car');
    expect(typeNoun('UNKNOWN')).toBe('policy');
  });
});

describe('policyStatus', () => {
  it('flags a due within 30 days', () => {
    // Last year's premium was paid, so the only thing outstanding is the coming one.
    const s = policyStatus({ ...base, lastPaidDate: '2025-12-18T00:00:00.000Z' }, NOW);
    expect(s).toMatchObject({ kind: 'due', label: 'Due 18 Dec' });
  });
  it('says when a later due renews', () => {
    const s = policyStatus({ ...base, startDate: '2025-02-12T00:00:00.000Z' }, NOW);
    // The first due (12 Feb 2025) and the one after it went unpaid, so that wins.
    expect(s.kind).toBe('missed');
    const paidUp = { ...base, startDate: '2025-02-12T00:00:00.000Z', lastPaidDate: '2026-02-10T00:00:00.000Z' };
    expect(policyStatus(paidUp, NOW)).toMatchObject({ kind: 'renews', label: 'Renews 12 Feb' });
  });
  it('shows a payment made this FY', () => {
    const p = { ...base, startDate: '2022-08-04T00:00:00.000Z', lastPaidDate: '2026-08-04T00:00:00.000Z' };
    expect(policyStatus(p, NOW)).toMatchObject({ kind: 'paid', label: 'Paid 4 Aug' });
  });
  it('is honest when a past due has no linked payment', () => {
    const p = { ...base, startDate: '2022-08-04T00:00:00.000Z' };
    expect(policyStatus(p, NOW)).toMatchObject({ kind: 'missed', label: 'No payment linked' });
  });
  it('a due paid early is not "due"', () => {
    const p = { ...base, lastPaidDate: '2026-12-14T00:00:00.000Z' };
    expect(policyStatus(p, NOW).kind).toBe('paid');
  });
  it('an ended policy says so', () => {
    const p = { ...base, endDate: '2025-01-01T00:00:00.000Z', lastPaidDate: '2024-12-18T00:00:00.000Z' };
    expect(policyStatus(p, NOW)).toMatchObject({ kind: 'ended', label: 'Ended' });
  });
});

describe('taxChips and dayMonth', () => {
  it('lists the sections a premium counts under, or says there are none', () => {
    expect(taxChips({ ...base, is80cEligible: true })).toEqual(['80C']);
    expect(taxChips({ ...base, is80cEligible: true, is80dEligible: true })).toEqual(['80C', '80D']);
    expect(taxChips(base)).toEqual([]);
  });
  it('formats a schedule date as "18 Dec"', () => {
    expect(dayMonth(new Date(Date.UTC(2026, 11, 18)))).toBe('18 Dec');
  });
});
