import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { PremiumCalendar } from '@/components/insurance/PremiumCalendar';
import type { InsurancePolicy } from '@/api/insurance';

const base = {
  userId: 'u', policyType: 'TERM_LIFE', providerName: 'X', policyNumber: '1', sumAssured: 1,
  is80cEligible: false, is80dEligible: false, isForParents: false,
} as const;
const policy = (p: Partial<InsurancePolicy> & Pick<InsurancePolicy, 'id' | 'policyName' | 'startDate' | 'premiumFrequency' | 'premiumAmount'>) =>
  ({ ...base, ...p }) as InsurancePolicy;

const NOW = new Date('2026-12-05T06:00:00Z');
// The page labels by owner and type; naming by policy keeps these assertions readable.
const byName = (p: InsurancePolicy) => p.policyName;
const POLICIES = [
  // Car: due 14 Apr, paid on time.
  policy({ id: 'car', policyName: 'Car', startDate: '2024-04-14T00:00:00.000Z', premiumFrequency: 'ANNUALLY', premiumAmount: 14200, lastPaidDate: '2026-04-10T00:00:00.000Z' }),
  // Papa health: due 4 Aug, nothing linked.
  policy({ id: 'health', policyName: 'Papa health', startDate: '2022-08-04T00:00:00.000Z', premiumFrequency: 'ANNUALLY', premiumAmount: 50000 }),
  // Term: due 18 Dec, the next one.
  policy({ id: 'term', policyName: 'Term plan', startDate: '2019-12-18T00:00:00.000Z', premiumFrequency: 'ANNUALLY', premiumAmount: 21600 }),
  // Floater: due 12 Feb, after the next.
  policy({ id: 'floater', policyName: 'Family health', startDate: '2025-02-12T00:00:00.000Z', premiumFrequency: 'ANNUALLY', premiumAmount: 28400 }),
];

describe('PremiumCalendar', () => {
  const month = (label: string) => screen.getByRole('listitem', { name: label });

  it('lays out Apr→Mar with each month\'s premiums and an honest status', () => {
    render(<PremiumCalendar policies={POLICIES} fy="2026-27" now={NOW} labelOf={byName} />);
    const months = screen.getAllByRole('listitem');
    expect(months.map((m) => m.getAttribute('aria-label'))).toEqual([
      'Apr 2026', 'May 2026', 'Jun 2026', 'Jul 2026', 'Aug 2026', 'Sep 2026',
      'Oct 2026', 'Nov 2026', 'Dec 2026', 'Jan 2027', 'Feb 2027', 'Mar 2027',
    ]);
    expect(month('Apr 2026')).toHaveTextContent('AprCar₹14,200Paid');
    expect(month('Aug 2026')).toHaveTextContent('AugPapa health₹50,000No payment linked');
    expect(within(month('Dec 2026')).getByText('18 Dec, in 13 days')).toHaveClass('text-warning-ink');
    expect(month('Feb 2027')).toHaveTextContent('Family health₹28,40012 Feb');
    expect(month('May 2026')).toHaveTextContent(/^May$/);
  });

  it('marks the current month', () => {
    render(<PremiumCalendar policies={POLICIES} fy="2026-27" now={NOW} labelOf={byName} />);
    expect(month('Dec 2026')).toHaveAttribute('aria-current', 'date');
    expect(month('Nov 2026')).not.toHaveAttribute('aria-current');
  });

  it('summarises paid count and what is still to go this FY', () => {
    render(<PremiumCalendar policies={POLICIES} fy="2026-27" now={NOW} labelOf={byName} />);
    expect(screen.getByText('1 of 4 premiums paid, ₹50,000 still to pay this FY.')).toBeInTheDocument();
  });

  it('lists every policy due in a month, with the month\'s total', () => {
    const twin = policy({ id: 'twin', policyName: 'Spouse term', startDate: '2020-12-02T00:00:00.000Z', premiumFrequency: 'ANNUALLY', premiumAmount: 11800 });
    render(<PremiumCalendar policies={[...POLICIES, twin]} fy="2026-27" now={NOW} labelOf={byName} />);
    const dec = within(month('Dec 2026'));
    expect(dec.getByTitle('Term plan')).toHaveTextContent('Term plan₹21,600');
    expect(dec.getByTitle('Spouse term')).toHaveTextContent('Spouse term₹11,800');
    expect(dec.getByText('₹33,400')).toBeInTheDocument();
  });

  it('a monthly policy paid up to its latest due counts every earlier due as paid too', () => {
    const monthly = policy({
      id: 'm', policyName: 'Monthly', startDate: '2026-01-05T00:00:00.000Z', premiumFrequency: 'MONTHLY',
      premiumAmount: 1000, lastPaidDate: '2026-12-04T00:00:00.000Z', // a day early for 5 Dec
    });
    render(<PremiumCalendar policies={[monthly]} fy="2026-27" now={NOW} />);
    for (const label of ['Apr 2026', 'Sep 2026', 'Dec 2026']) expect(month(label)).toHaveTextContent('Paid');
    expect(month('Jan 2027')).not.toHaveTextContent('Paid');
    expect(screen.getByText(/9 of 12 premiums paid/)).toBeInTheDocument();
  });

  it('labels by type by default, and tints each premium by its tax section', () => {
    const car = policy({ id: 'v', policyName: 'Hatchback', policyType: 'VEHICLE', startDate: '2024-04-14T00:00:00.000Z', premiumFrequency: 'ANNUALLY', premiumAmount: 14200, lastPaidDate: '2026-04-10T00:00:00.000Z' });
    const health = { ...POLICIES[3], policyType: 'HEALTH', is80dEligible: true };
    const term = { ...POLICIES[2], is80cEligible: true };
    render(<PremiumCalendar policies={[car, term, health]} fy="2026-27" now={NOW} />);
    expect(month('Apr 2026')).toHaveTextContent('Car₹14,200Paid');
    expect(month('Dec 2026')).toHaveTextContent('Term');
    expect(within(month('Apr 2026')).getByTitle('Hatchback')).toHaveClass('bg-muted');
    expect(within(month('Dec 2026')).getByTitle('Term plan')).toHaveClass('bg-violet/10');
    expect(within(month('Feb 2027')).getByTitle('Family health')).toHaveClass('bg-cyan/10');
    expect(screen.getByRole('region', { name: 'Premium calendar' })).toHaveTextContent('FY 2026–27, April to March');
  });

  it('says so when nothing falls due in the year', () => {
    render(<PremiumCalendar policies={[]} fy="2026-27" now={NOW} />);
    expect(screen.getByText('Nothing falls due in FY 2026–27.')).toBeInTheDocument();
  });
});
