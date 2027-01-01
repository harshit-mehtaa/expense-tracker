import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RateChangeSimulator } from '@/components/loans/RateChangeSimulator';
import type { Loan } from '@/api/loans';
import { setAmountsHidden } from '@/lib/indianFormat';

const NOW = new Date(2026, 11, 14);

const HOME_LOAN: Loan = {
  id: 'l-1',
  userId: 'u-1',
  lenderName: 'SBI',
  loanType: 'HOME',
  principalAmount: 5_000_000,
  outstandingBalance: 5_000_000,
  interestRate: 8.5,
  emiAmount: 43_391.17,
  emiDate: 5,
  tenureMonths: 240,
  disbursementDate: '2026-12-01T00:00:00.000Z',
  endDate: '2046-12-05T00:00:00.000Z',
  isTaxDeductible: true,
  section24bEligible: true,
  prepaymentChargesAmount: 0,
};

describe('RateChangeSimulator', () => {
  it('compares EMI vs tenure side by side on a rate hike and lets user switch modes or steps', async () => {
    const user = userEvent.setup();
    const onRate = vi.fn();
    const onMode = vi.fn();
    const onRecord = vi.fn();

    render(
      <RateChangeSimulator
        loan={HOME_LOAN}
        now={NOW}
        newRate={9.5}
        mode="keepEmi"
        onRate={onRate}
        onMode={onMode}
        onRecord={onRecord}
      />,
    );

    expect(screen.getByRole('region', { name: /rate change simulator/i })).toBeInTheDocument();
    expect(screen.getByText('9.50%')).toBeInTheDocument();
    expect(screen.getByText('+1.00%', { selector: 'span' })).toBeInTheDocument();

    const keepEmiBtn = screen.getByRole('button', { name: /keep emi · change tenure/i });
    const keepTenureBtn = screen.getByRole('button', { name: /keep tenure · change emi/i });
    expect(keepEmiBtn).toHaveAttribute('aria-pressed', 'true');
    expect(keepTenureBtn).toHaveAttribute('aria-pressed', 'false');
    expect(keepEmiBtn).toHaveTextContent(/\+\d+ months/);
    expect(keepTenureBtn).toHaveTextContent(/\+₹[\d,]+ a month/);

    // Plain-English verdict highlights savings from adjusting EMI on a hike.
    expect(screen.getByText(/Adjusting your EMI saves ₹[\d,]+ in interest and avoids \d+ months of extra tenure/)).toBeInTheDocument();

    // Clicking the right card selects keepTenure.
    await user.click(keepTenureBtn);
    expect(onMode).toHaveBeenCalledWith('keepTenure');

    // Clicking a quick delta preset updates the simulated rate.
    await user.click(screen.getByRole('button', { name: '−0.50%' }));
    expect(onRate).toHaveBeenCalledWith(8.0);

    // Clicking "Record this rate change" hands off the rate and effective adjust.
    await user.click(screen.getByRole('button', { name: 'Record this rate change' }));
    expect(onRecord).toHaveBeenCalledWith(9.5, 'KEEP_EMI');
  });

  it('shows rate-cut verdict recommending keeping the EMI to finish sooner', () => {
    render(
      <RateChangeSimulator
        loan={HOME_LOAN}
        now={NOW}
        newRate={7.5}
        mode="keepEmi"
        onRate={vi.fn()}
        onMode={vi.fn()}
      />,
    );
    expect(screen.getByText(/Keeping your current EMI saves ₹[\d,]+ more in interest and finishes \d+ months sooner/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /keep tenure · change emi/i })).toHaveTextContent(/−₹[\d,]+ a month/);
  });

  it('disables keepEmi and falls back to keepTenure for both EMI_TOO_LOW and TOO_LONG', async () => {
    const user = userEvent.setup();
    const onRecord = vi.fn();

    const { rerender } = render(
      <RateChangeSimulator
        loan={HOME_LOAN}
        now={NOW}
        newRate={10.5}
        mode="keepEmi"
        onRate={vi.fn()}
        onMode={vi.fn()}
        onRecord={onRecord}
      />,
    );

    const keepEmiBtn = screen.getByRole('button', { name: /keep emi · change tenure/i });
    const keepTenureBtn = screen.getByRole('button', { name: /keep tenure · change emi/i });
    expect(keepEmiBtn).toBeDisabled();
    expect(keepEmiBtn).toHaveTextContent('EMI does not cover monthly interest at this rate.');
    expect(keepTenureBtn).toHaveAttribute('aria-pressed', 'true');

    // Handoff automatically passes KEEP_TENURE instead of the invalid KEEP_EMI.
    await user.click(screen.getByRole('button', { name: 'Record this rate change' }));
    expect(onRecord).toHaveBeenCalledWith(10.5, 'KEEP_TENURE');

    // 10.20% covers monthly interest (₹42,500 < ₹43,391.17) but stretches past 30 years (TOO_LONG).
    rerender(
      <RateChangeSimulator
        loan={HOME_LOAN}
        now={NOW}
        newRate={10.2}
        mode="keepEmi"
        onRate={vi.fn()}
        onMode={vi.fn()}
        onRecord={onRecord}
      />,
    );
    expect(screen.getByRole('button', { name: /keep emi · change tenure/i })).toHaveTextContent('Stretches past 30 years at this rate.');
  });

  it('allows clicking back from keepTenure to keepEmi when keepEmi is viable', async () => {
    const user = userEvent.setup();
    const onMode = vi.fn();
    render(
      <RateChangeSimulator
        loan={HOME_LOAN}
        now={NOW}
        newRate={9.0}
        mode="keepTenure"
        onRate={vi.fn()}
        onMode={onMode}
      />,
    );
    await user.click(screen.getByRole('button', { name: /keep emi · change tenure/i }));
    expect(onMode).toHaveBeenCalledWith('keepEmi');
  });

  it('prompts the user and hides Record button when rate equals current rate', () => {
    render(
      <RateChangeSimulator
        loan={HOME_LOAN}
        now={NOW}
        newRate={8.5}
        mode="keepEmi"
        onRate={vi.fn()}
        onMode={vi.fn()}
        onRecord={vi.fn()}
      />,
    );
    expect(screen.getByText(/Move the slider or pick a step/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record this rate change' })).not.toBeInTheDocument();
  });

  it('masks simulated rupee outputs when Hide amounts is active while keeping rate visible', () => {
    setAmountsHidden(true);
    try {
      render(
        <RateChangeSimulator
          loan={HOME_LOAN}
          now={NOW}
          newRate={9.5}
          mode="keepTenure"
          onRate={vi.fn()}
          onMode={vi.fn()}
        />,
      );
      expect(screen.getByText('9.50%')).toBeInTheDocument();
      const region = screen.getByRole('region', { name: /rate change simulator/i });
      expect(region.textContent).not.toMatch(/₹\d/);
      expect(screen.getByRole('button', { name: /keep tenure · change emi/i })).toHaveTextContent('₹•••');
    } finally {
      setAmountsHidden(false);
    }
  });

  it('handles slider drag and unpayable baseline loans gracefully', () => {
    const onRate = vi.fn();
    const { rerender } = render(
      <RateChangeSimulator
        loan={HOME_LOAN}
        now={NOW}
        newRate={9.0}
        mode="keepEmi"
        onRate={onRate}
        onMode={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByRole('slider', { name: 'Simulated interest rate' }), { target: { value: '9.25' } });
    expect(onRate).toHaveBeenCalledWith(9.25);

    rerender(
      <RateChangeSimulator
        loan={{ ...HOME_LOAN, emiAmount: 10_000 }}
        now={NOW}
        newRate={9.0}
        mode="keepEmi"
        onRate={onRate}
        onMode={vi.fn()}
      />,
    );
    expect(screen.getByText(/EMI does not cover monthly interest/)).toBeInTheDocument();
  });
});
