import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { InterestByYear } from '@/components/loans/InterestByYear';
import { ratePoints } from '@/components/loans/RateHistory';
import { amortise, scheduleAfterPrepayment, upcomingEmiDates } from '@/lib/loanMaths';
import type { LoanRateChange } from '@/api/loans';

const NOW = new Date(2026, 11, 14);

function chart(outstanding: number, emi: number, prepayment = 0, homeLoan = false) {
  const base = amortise(outstanding, 8.5, emi)!;
  const after = prepayment ? scheduleAfterPrepayment(outstanding, 8.5, emi, prepayment, 'keepEmi') : null;
  const dates = upcomingEmiDates(5, NOW, base.length);
  return render(
    <InterestByYear loanName="SBI home loan" homeLoan={homeLoan} base={base} after={after} dates={dates} prepayment={prepayment} />,
  );
}

/** The FY labels under the bars, blanks included. */
const labels = (container: HTMLElement) =>
  [...container.querySelectorAll('[aria-hidden="true"] .mt-2 > span')].map((s) => s.textContent);

describe('InterestByYear', () => {
  it('labels every FY on a short loan, and marks a year the prepayment frees as Free', () => {
    const { container } = chart(600_000, 30_000, 300_000);
    expect(labels(container)).toEqual(['FY27', 'FY28', 'FY29']);
    expect(screen.getByText('Free')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /interest and principal by year/i }))
      .toHaveTextContent(/after a ₹3\.0L prepayment\. Interest left: ₹[\d,.]+L? instead of/);
  });

  it('thins the labels of a long loan so they never collide, and drops the Free tag', () => {
    const { container } = chart(10_000_000, 90_000, 2_000_000, true);
    const shown = labels(container);
    expect(shown.length).toBeGreaterThan(16);
    expect(shown.filter(Boolean).length).toBe(Math.ceil(shown.length / 2));
    expect(screen.queryByText('Free')).not.toBeInTheDocument();
    expect(screen.getByText(/section 24\(b\)/)).toBeInTheDocument();
  });

  it('says what is left as it stands when nothing is being tried', () => {
    chart(600_000, 30_000);
    expect(screen.getByText(/SBI home loan as it stands\./)).toBeInTheDocument();
    const table = screen.getByRole('table');
    expect(within(table).getByText('Interest and principal paid each financial year')).toBeInTheDocument();
  });
});

describe('ratePoints', () => {
  const loan = { interestRate: 8.25, disbursementDate: '2023-01-10T00:00:00.000Z' };
  const change = (p: Partial<LoanRateChange>) => ({
    id: 'c', loanId: 'l', effectiveFrom: '2024-01-01T00:00:00.000Z', reason: 'BENCHMARK_CHANGED', adjust: 'KEEP_EMI',
    newRate: 8.25, oldRate: 8.75, appliedAt: '2024-01-01T00:00:00.000Z', failedReason: null, ...p,
  }) as LoanRateChange;

  it('opens at the first applied change\'s old rate, then follows each applied change in order', () => {
    const points = ratePoints(loan, [
      change({ id: 'b', effectiveFrom: '2025-06-01T00:00:00.000Z', oldRate: 8.25, newRate: 8.0 }),
      change({ id: 'a' }),
      change({ id: 'p', effectiveFrom: '2027-01-01T00:00:00.000Z', appliedAt: null, newRate: 7.5 }),
    ]);
    expect(points.map((p) => [p.rate, p.note])).toEqual([[8.75, 'Loan taken'], [8.25, expect.any(String)], [8.0, expect.any(String)]]);
  });

  it('is just today\'s rate when it never changed', () => {
    expect(ratePoints(loan, []).map((p) => p.rate)).toEqual([8.25]);
  });
});
