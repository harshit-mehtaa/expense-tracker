import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RecordSaleDialog, type SaleOption } from '@/components/investments/RecordSaleDialog';
import { setAmountsHidden } from '@/lib/indianFormat';

const COINS: SaleOption = {
  key: 'gold:g1',
  label: 'Gold coins',
  detail: 'Papa · 40 g',
  suggestedPrice: 150540,
  cost: { paid: 48000, boughtOn: '2019-06-01', longTermAfterDays: 1095 },
};
const FLAT: SaleOption = {
  key: 're:r1',
  label: 'Koramangala Flat',
  suggestedPrice: 8000000,
  cost: { paid: 9000000, boughtOn: '2026-03-01', longTermAfterDays: 730 },
};
const CAR: SaleOption = { key: 'asset:a1', label: 'Honda City', suggestedPrice: 450000 };

function renderDialog(options: SaleOption[], extra: Partial<Parameters<typeof RecordSaleDialog>[0]> = {}) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  render(<RecordSaleDialog options={options} isPending={false} onConfirm={onConfirm} onClose={onClose} {...extra} />);
  return { onConfirm, onClose, user: userEvent.setup() };
}

describe('RecordSaleDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-11T06:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('asks what was sold, with today and its value filled in, and records the pick', async () => {
    const { onConfirm, user } = renderDialog([COINS, CAR]);
    const dialog = screen.getByRole('dialog', { name: 'Record a sale' });
    const picker = within(dialog).getByLabelText(/what did you sell/i);
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Gold coins · Papa · 40 g', 'Honda City']);
    expect(screen.getByLabelText(/sale amount/i)).toHaveValue('1,50,540');
    expect(screen.getByLabelText(/sale date/i)).toHaveValue('2026-12-11');

    await user.selectOptions(picker, 'asset:a1');
    // Picking another thing starts the amount at that thing's value.
    expect(screen.getByLabelText(/sale amount/i)).toHaveValue('4,50,000');
    await user.clear(screen.getByLabelText(/sale amount/i));
    await user.type(screen.getByLabelText(/sale amount/i), '4,20,000');
    await user.click(screen.getByRole('button', { name: 'Record sale' }));
    expect(onConfirm).toHaveBeenCalledWith('asset:a1', 420000, '2026-12-11');
  });

  it('shows what was paid, the gain and how long it was held for gold and property', async () => {
    const { user } = renderDialog([COINS, FLAT, CAR]);
    const preview = screen.getByRole('status', { name: 'What the sale makes' });
    expect(within(preview).getByText('₹48,000')).toBeInTheDocument();
    expect(within(preview).getByText('₹1,02,540')).toBeInTheDocument();
    expect(within(preview).getByText('7 years · long term')).toBeInTheDocument();

    // Sold below cost within months: a loss, short term.
    await user.selectOptions(screen.getByLabelText(/what did you sell/i), 're:r1');
    expect(within(preview).getByText('Loss')).toBeInTheDocument();
    expect(within(preview).getByText('₹10,00,000')).toBeInTheDocument();
    expect(within(preview).getByText('9 months · short term')).toBeInTheDocument();

    // Nothing is known about what a vehicle cost, so there is no preview to show.
    await user.selectOptions(screen.getByLabelText(/what did you sell/i), 'asset:a1');
    expect(screen.queryByRole('status', { name: 'What the sale makes' })).toBeNull();
  });

  it('opens on the row it came from', () => {
    renderDialog([COINS, FLAT], { initialKey: 're:r1' });
    expect(screen.getByLabelText(/what did you sell/i)).toHaveValue('re:r1');
    expect(screen.getByLabelText(/sale amount/i)).toHaveValue('80,00,000');
  });

  it('needs an amount and a date no later than today and not before it was bought', async () => {
    const { onConfirm, user } = renderDialog([FLAT]);
    await user.clear(screen.getByLabelText(/sale amount/i));
    const date = screen.getByLabelText(/sale date/i);
    await user.clear(date);
    await user.type(date, '2026-12-25');
    await user.click(screen.getByRole('button', { name: 'Record sale' }));
    expect(screen.getByLabelText(/sale amount/i)).toHaveAccessibleDescription('Enter the sale amount');
    expect(date).toHaveAccessibleDescription('Pick today or earlier');

    await user.type(screen.getByLabelText(/sale amount/i), '9500000');
    await user.clear(date);
    await user.type(date, '2026-01-10');
    expect(date).toHaveAccessibleDescription('It was bought on 01/03/2026');
    expect(onConfirm).not.toHaveBeenCalled();

    await user.clear(date);
    await user.type(date, '2026-11-30');
    await user.click(screen.getByRole('button', { name: 'Record sale' }));
    expect(onConfirm).toHaveBeenCalledWith('re:r1', 9500000, '2026-11-30');
  });

  it('starts the amount at the real figure even while amounts are hidden', () => {
    setAmountsHidden(true);
    try {
      renderDialog([COINS]);
      expect(screen.getByLabelText(/sale amount/i)).toHaveValue('1,50,540');
    } finally {
      setAmountsHidden(false);
    }
  });

  it('holds the button while the sale is saving', () => {
    renderDialog([COINS], { isPending: true });
    expect(screen.getByRole('button', { name: 'Recording…' })).toBeDisabled();
  });

  it('says so when nothing is left to sell, and only offers to close', async () => {
    const { onClose, user } = renderDialog([]);
    expect(screen.getByText(/no active holdings available to sell/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record sale' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });
});
