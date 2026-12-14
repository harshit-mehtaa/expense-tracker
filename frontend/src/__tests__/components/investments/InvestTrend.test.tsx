import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { InvestTrend } from '@/components/investments/InvestTrend';
import type { InvestedTrendPoint } from '@/api/investments';

const pt = (month: string, invested: number, current: number | null): InvestedTrendPoint =>
  ({ month, invested, current, complete: current !== null });

describe('InvestTrend', () => {
  it('draws nothing with fewer than two months, or when there is nothing invested', () => {
    const { container, rerender } = render(<InvestTrend points={[pt('2026-12', 1000, 1200)]} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<InvestTrend points={[pt('2026-11', 0, null), pt('2026-12', 0, null)]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('with values says how the gain moved and how much new money went in', () => {
    render(
      <InvestTrend
        points={[
          pt('2025-01', 50000, null),
          pt('2025-02', 100000, 110000),
          pt('2025-03', 150000, 140000),
          pt('2025-04', 200000, 260000),
        ]}
      />,
    );
    expect(screen.getByRole('region', { name: 'Invested vs current value' })).toBeInTheDocument();
    expect(screen.getByText('Last 4 months. The gap between the lines is your gain.')).toBeInTheDocument();
    expect(screen.getByTestId('invtrend-summary')).toHaveTextContent(
      'Gain went from ₹10,000 in Feb 2025 to ₹60,000 today, while ₹1.0L of new money went in.',
    );
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', 'Invested ₹2.0L, current value ₹2.6L today, over 4 months.');
    // The last month is labelled Today; every sixth month back from it gets its name.
    expect(screen.getByText('Today')).toBeInTheDocument();
  });

  it('colours a gain that ended as a loss as a loss', () => {
    render(<InvestTrend points={[pt('2025-01', 1000, 1100), pt('2025-02', 2000, 1500)]} />);
    expect(screen.getByText('−₹500')).toHaveClass('text-danger-ink');
  });

  it('before any value is recorded, draws invested alone and says the other line fills in', () => {
    const points = Array.from({ length: 13 }, (_, i) => pt(`2025-${String((i % 12) + 1).padStart(2, '0')}`, 1000 * (i + 1), null));
    points[12] = pt('2026-01', 13000, null);
    render(<InvestTrend points={points} />);
    expect(screen.getByTestId('invtrend-summary')).toHaveTextContent(
      'Invested has grown by ₹12,000 since Jan 2025. The current-value line fills in month by month',
    );
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', 'Invested ₹13,000 today, over 13 months.');
    // Six and twelve months back from today.
    expect(screen.getByText('Jul 2025')).toBeInTheDocument();
    expect(screen.getByText('Jan 2025')).toBeInTheDocument();
  });
});
