import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SummaryStrip } from '@/components/shared/SummaryStrip';

describe('SummaryStrip', () => {
  it('renders metrics with labels, values, optional notes, and semantic tones', () => {
    render(
      <SummaryStrip
        label="Cash flow summary"
        header={<h2>December cash flow</h2>}
        items={[
          { label: 'Income', value: '₹1,84,000' },
          { label: 'Net spending', value: '₹52,905', note: 'Excludes transfers' },
          { label: 'Surplus', value: '₹1,31,095', tone: 'positive' },
        ]}
      />,
    );
    const region = screen.getByRole('region', { name: 'Cash flow summary' });
    expect(region).toHaveTextContent('December cash flow');
    expect(region).toHaveTextContent('Income');
    expect(region).toHaveTextContent('₹1,84,000');
    expect(region).toHaveTextContent('Excludes transfers');
    expect(screen.getByText('₹1,31,095')).toHaveClass('text-navy-positive');
  });

  it('supports 2-item, 4-item, and critical tone layouts', () => {
    const { rerender } = render(
      <SummaryStrip
        label="Two items"
        items={[
          { label: 'A', value: '₹10' },
          { label: 'B', value: '−₹20', tone: 'critical' },
        ]}
      />,
    );
    expect(screen.getByText('−₹20')).toHaveClass('text-navy-critical');

    rerender(
      <SummaryStrip
        label="Four items"
        items={[
          { label: '1', value: '₹1' },
          { label: '2', value: '₹2' },
          { label: '3', value: '₹3' },
          { label: '4', value: '₹4' },
        ]}
      />,
    );
    expect(screen.getByRole('region', { name: 'Four items' })).toHaveTextContent('₹4');
  });
});
