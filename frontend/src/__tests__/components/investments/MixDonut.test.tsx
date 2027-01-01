import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MixDonut } from '@/components/investments/MixDonut';

const SEGMENTS = [
  { key: 'mf', label: 'Mutual Funds', value: 700000, color: 'hsl(var(--chart-1))' },
  { key: 'stock', label: 'Stocks', value: 300000, color: 'hsl(var(--chart-2))' },
];

describe('MixDonut', () => {
  it('renders slices with staggered sweep animations and highlights slices via geometric SVG pointer angle and legend hover', () => {
    const { container } = render(<MixDonut segments={SEGMENTS} center="₹10.0 L" />);
    const svg = container.querySelector('svg')!;
    const circles = container.querySelectorAll('circle');
    // 1 track circle + 2 data slices
    expect(circles).toHaveLength(3);
    expect(circles[1].className.baseVal).toContain('chart-donut-sweep');

    // Mock 176x176 bounding box so clientX/clientY map 1:1 to SVG coordinates (center 88,88; r=70)
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 176, height: 176, right: 176, bottom: 176, x: 0, y: 0, toJSON: () => ({}),
    });

    // 3 o'clock (158, 88) -> 90° clockwise from 12 o'clock -> inside first slice (0°..252°, Mutual Funds)
    fireEvent.mouseMove(svg, { clientX: 158, clientY: 88 });
    expect(circles[1]).toHaveAttribute('stroke-width', '28');
    expect(circles[2].className.baseVal).toContain('opacity-30');
    expect(screen.getByText('Stocks').closest('li')).toHaveClass('opacity-45');

    // 10 o'clock (30, 50) -> ~303° clockwise from 12 o'clock -> inside second slice (252°..360°, Stocks)
    fireEvent.mouseMove(svg, { clientX: 30, clientY: 50 });
    expect(circles[2]).toHaveAttribute('stroke-width', '28');
    expect(circles[1].className.baseVal).toContain('opacity-30');

    // Center hole (88, 88) -> dist=0 < r-18 -> clears focus
    fireEvent.mouseMove(svg, { clientX: 88, clientY: 88 });
    expect(circles[1]).toHaveAttribute('stroke-width', '24');
    expect(circles[2]).toHaveAttribute('stroke-width', '24');

    // Leaving SVG clears focus
    fireEvent.mouseMove(svg, { clientX: 158, clientY: 88 });
    fireEvent.mouseLeave(svg);
    expect(circles[1]).toHaveAttribute('stroke-width', '24');

    // Hover legend row -> highlights corresponding slice
    const stocksRow = screen.getByText('Stocks').closest('li')!;
    fireEvent.mouseEnter(stocksRow);
    expect(circles[2]).toHaveAttribute('stroke-width', '28');
    expect(circles[1].className.baseVal).toContain('opacity-30');
    fireEvent.mouseLeave(stocksRow);
    expect(circles[2]).toHaveAttribute('stroke-width', '24');
  });
});
