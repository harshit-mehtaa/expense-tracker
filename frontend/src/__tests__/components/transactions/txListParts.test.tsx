import { describe, it, expect, vi, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DailySpendStrip } from '@/components/transactions/DailySpendStrip';
import { MerchantTile, merchantColor } from '@/components/transactions/MerchantTile';
import { TxAmount } from '@/components/transactions/TxAmount';
import { dayKeyLabel } from '@/lib/txDays';
import { setAmountsHidden } from '@/lib/indianFormat';

afterEach(() => setAmountsHidden(false));

const DAYS = [3000, 0, 1200, 450, ...new Array(27).fill(0)];

function strip(props: Partial<Parameters<typeof DailySpendStrip>[0]> = {}) {
  const onDay = vi.fn();
  render(
    <DailySpendStrip
      month="2026-12"
      days={DAYS}
      total={4650}
      today="2026-12-05"
      selectedDay={null}
      onDay={onDay}
      scope="whole family"
      evenDaily={3548}
      {...props}
    />,
  );
  return onDay;
}

describe('dayKeyLabel', () => {
  it('writes an IST day key as weekday and dd/mm/yyyy', () => {
    expect(dayKeyLabel('2026-12-13')).toBe('Sun, 13/12/2026');
    expect(dayKeyLabel('2027-01-01')).toBe('Fri, 01/01/2027');
  });
});

describe('DailySpendStrip', () => {
  it('draws a bar per day up to today, the average over those days and the even pace', () => {
    strip();
    expect(screen.getByRole('heading', { name: 'Daily spending' })).toBeInTheDocument();
    expect(screen.getByText(/December, whole family\. Tap a day/)).toBeInTheDocument();
    // Five days so far: ₹4,650 / 5.
    expect(screen.getByText('₹930')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'Tue, 01/12/2026: spent ₹3,000' })).toBeInTheDocument();
    expect(screen.getByText('Even pace ₹3,548')).toBeInTheDocument();
  });

  it('presses a day to pick it and again to show every day', async () => {
    const user = userEvent.setup();
    const onDay = strip();
    await user.click(screen.getByRole('button', { name: /^Thu, 03\/12\/2026/ }));
    expect(onDay).toHaveBeenCalledWith('2026-12-03');
    onDay.mockClear();

    document.body.innerHTML = '';
    const onDay2 = strip({ selectedDay: '2026-12-03' });
    const picked = screen.getByRole('button', { name: /^Thu, 03\/12\/2026/ });
    expect(picked).toHaveAttribute('aria-pressed', 'true');
    await user.click(picked);
    expect(onDay2).toHaveBeenCalledWith(null);
  });

  it('shows every day of a past month, and no pace line without a budget', () => {
    strip({ month: '2026-11', today: '2026-12-05', evenDaily: null, total: 3000 });
    expect(screen.getAllByRole('button')).toHaveLength(30);
    expect(screen.queryByTestId('even-pace')).toBeNull();
    expect(screen.getByText('₹100')).toBeInTheDocument();
  });

  it('has no bars or average for a month still to come', () => {
    strip({ month: '2027-01', today: '2026-12-05', total: 0 });
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText(/Average/)).toBeNull();
  });

  it('masks amounts when they are hidden', () => {
    setAmountsHidden(true);
    strip();
    expect(screen.queryByText('Even pace ₹3,548')).toBeNull();
    expect(screen.queryByRole('button', { name: /₹3,000/ })).toBeNull();
  });
});

describe('TxAmount', () => {
  it('signs money in green and money out orange', () => {
    render(<><TxAmount amount={1200} type="INCOME" /><TxAmount amount={172.2} type="EXPENSE" /></>);
    expect(screen.getByText('+₹1,200')).toHaveClass('text-success-ink');
    expect(screen.getByText('−₹172.20')).toHaveClass('text-warning-ink');
  });

  it('draws a transfer, or a leg of one, muted and unsigned', () => {
    render(<><TxAmount amount={5000} type="EXPENSE" transfer /><TxAmount amount={700} type="TRANSFER" /></>);
    expect(screen.getAllByRole('img', { name: 'Transfer' })).toHaveLength(2);
    expect(screen.getByText('₹5,000')).toHaveClass('text-muted-foreground');
    expect(screen.queryByText(/−₹5,000/)).toBeNull();
  });
});

describe('MerchantTile', () => {
  it('renders high-res SVG brand logos and falls back to category-toned Lucide icons on image error or miss', () => {
    const { container, rerender } = render(<MerchantTile name="Netflix Standard" type="EXPENSE" categoryName="Subscriptions" />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.textContent).toBe('');

    rerender(<MerchantTile name="HDFC Home Loan EMI" type="EXPENSE" categoryName="Housing" />);
    const img = container.querySelector('img') as HTMLImageElement;
    expect(img).toHaveAttribute('src', '/brands/hdfc.svg');
    fireEvent.error(img);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();

    rerender(<MerchantTile name="Corner Kirana" type="EXPENSE" categoryName="Groceries" size="sm" />);
    expect(container.querySelector('svg')).not.toBeNull();

    rerender(<MerchantTile name="Own account move" type="TRANSFER" />);
    expect(container.firstElementChild).toHaveClass('bg-muted');
    expect(merchantColor('Corner Kirana')).toBe(merchantColor('  corner kirana '));
  });
});
