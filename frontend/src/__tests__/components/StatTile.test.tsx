import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatTile } from '@/components/shared/StatTile';

describe('StatTile', () => {
  it('renders the label, value and note inside a card', () => {
    render(<StatTile label="Net" value={<span>₹1,200</span>} note="Excludes transfers" dot="bg-primary" />);
    const card = screen.getByText('Net').closest('[data-card]');
    expect(card).toHaveTextContent('Net₹1,200Excludes transfers');
    expect(card?.querySelector('[aria-hidden="true"]')).toHaveClass('bg-primary');
  });

  it('omits the dot and note when not given', () => {
    render(<StatTile label="Invested" value="₹5" />);
    const card = screen.getByText('Invested').closest('[data-card]') as HTMLElement;
    expect(card.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(card.children).toHaveLength(2);
  });
});
