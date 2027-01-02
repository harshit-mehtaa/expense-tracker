import { describe, it, expect, afterEach, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CashFlowCard, axisTicks, tickLabel } from '@/components/home/CashFlowCard';
import { NetWorthCard, computeTrendAxis, owedLines } from '@/components/home/NetWorthCard';
import { HideAmountsProvider } from '@/contexts/HideAmountsContext';
import { monthlyEnvelopes, envelopeTotals, budgetedSpendBy, joinAnd } from '@/components/home/BudgetCard';
import { signedAmount } from '@/lib/alertMeta';
import { Amount } from '@/components/home/homeParts';
import { RecentCard, TxnAmount } from '@/components/home/RecentCard';
import { setAmountsHidden } from '@/lib/indianFormat';
import type { BudgetActualItem } from '@/hooks/useBudgetsVsActuals';
import type { UpcomingAlert } from '@/api/dashboard';
import type { RecentTransaction } from '@/api/transactions';

describe('axisTicks / tickLabel', () => {
  it('rounds the axis to 1, 2, 2.5 or 5 steps that cover the max', () => {
    expect(axisTicks(0)).toEqual([0]);
    expect(axisTicks(-5)).toEqual([0]);
    expect(axisTicks(Number.NaN)).toEqual([0]);
    expect(axisTicks(300000)).toEqual([0, 100000, 200000, 300000]);
    expect(axisTicks(318000)).toEqual([0, 200000, 400000]);
    expect(axisTicks(70000)).toEqual([0, 25000, 50000, 75000]);
    expect(axisTicks(9)).toEqual([0, 5, 10]);
  });

  it('labels ticks short: Cr, L, K, rupees, and a bare 0', () => {
    expect(tickLabel(0)).toBe('0');
    expect(tickLabel(25000000)).toBe('₹2.5 Cr');
    expect(tickLabel(200000)).toBe('₹2 L');
    expect(tickLabel(25000)).toBe('₹25K');
    expect(tickLabel(500)).toBe('₹500');
  });
});

describe('owedLines', () => {
  const loan = (over: Partial<Parameters<typeof owedLines>[0][number]>) => ({
    id: 'l', loanType: 'HOME', lenderName: 'HDFC', interestRate: 8.5, outstandingBalance: 100, ...over,
  });

  it('lists open loans, largest first, the co-owned share where there is one, then the cards', () => {
    expect(owedLines([
      loan({ id: 'car', loanType: 'AUTO', lenderName: 'SBI', interestRate: 9, outstandingBalance: 300000 }),
      loan({ id: 'home', interestRate: 8.25, outstandingBalance: 4000000, outstandingBalanceShare: 2000000 }),
      loan({ id: 'closed', outstandingBalance: 5000, closedAt: '2026-01-01' }),
      loan({ id: 'paid', outstandingBalance: 0 }),
      loan({ id: 'odd', loanType: 'WHATEVER', interestRate: 10.1, outstandingBalance: 1000 }),
    ], { debt: 18460, count: 2 })).toEqual([
      { key: 'home', name: 'Home loan', sub: 'HDFC, 8.25%', amount: 2000000 },
      { key: 'car', name: 'Car loan', sub: 'SBI, 9%', amount: 300000 },
      { key: 'odd', name: 'Loan', sub: 'HDFC, 10.1%', amount: 1000 },
      { key: 'cards', name: 'Credit cards', sub: '2 cards', amount: 18460 },
    ]);
  });

  it('names one card in the singular, and leaves cards out when nothing is due on them', () => {
    expect(owedLines([], { debt: 10, count: 1 })).toEqual([{ key: 'cards', name: 'Credit cards', sub: '1 card', amount: 10 }]);
    expect(owedLines([], { debt: 0, count: 3 })).toEqual([]);
  });
});

describe('monthlyEnvelopes', () => {
  const b = (over: Partial<BudgetActualItem>): BudgetActualItem => ({
    id: 'b', userId: 'u', categoryId: 'food', amount: 1000, period: 'MONTHLY', fyYear: '2026-27',
    category: { id: 'food', name: 'Food', color: '#f00', icon: null }, actual: 400, remaining: 600, pctUsed: 40, ...over,
  });

  it('folds each member’s monthly budget for a category into one envelope, and skips other periods', () => {
    expect(monthlyEnvelopes([
      b({ id: '1', userId: 'a' }),
      b({ id: '2', userId: 'c', amount: '500' as unknown as number, actual: '100' as unknown as number }),
      b({ id: '3', categoryId: 'fuel', category: { id: 'fuel', name: 'Fuel', color: null, icon: null }, amount: 300, actual: 350 }),
      b({ id: '4', period: 'FY', amount: 99999 }),
    ])).toEqual([
      { key: 'food', name: 'Food', color: '#f00', spent: 500, budget: 1500 },
      { key: 'fuel', name: 'Fuel', color: null, spent: 350, budget: 300 },
    ]);
  });

  it('totals the envelopes for the ring: budgeted spending against the monthly budgets', () => {
    expect(envelopeTotals([])).toEqual({ spent: 0, budget: 0 });
    expect(envelopeTotals(monthlyEnvelopes([b({ id: '1' }), b({ id: '2', categoryId: 'fuel', amount: 300, actual: 350 }), b({ id: '3', period: 'FY', amount: 99999, actual: 5000 })])))
      .toEqual({ spent: 750, budget: 1300 });
  });
});

describe('budgetedSpendBy', () => {
  const b = (over: Partial<BudgetActualItem>): BudgetActualItem => ({
    id: 'b', userId: 'u', categoryId: 'food', amount: 1000, period: 'MONTHLY', fyYear: '2026-27',
    category: { id: 'food', name: 'Food', color: '#f00', icon: null }, actual: 400, remaining: 600, pctUsed: 40, ...over,
  });
  const members = [
    { id: 'a', name: 'Asha Rao', colorTag: '#c2410c' },
    { id: 'r', name: 'Ravi', colorTag: null },
    { id: 'z', name: 'Zed', colorTag: '#15803d' },
  ];

  it('sums each member\u2019s monthly budgets\u2019 spending, in member order, skipping members with none', () => {
    expect(budgetedSpendBy([
      b({ id: '1', userId: 'r', actual: 200 }),
      b({ id: '2', userId: 'a', actual: '300' as unknown as number }),
      b({ id: '3', userId: 'a', categoryId: 'fuel', actual: 50 }),
      b({ id: '4', userId: 'a', period: 'YEARLY', actual: 9000 }),
      b({ id: '5', userId: 'z', actual: 0 }),
    ], members)).toEqual([
      { id: 'a', name: 'Asha', color: '#c2410c', amount: 350 },
      { id: 'r', name: 'Ravi', color: 'hsl(var(--muted-foreground))', amount: 200 },
    ]);
  });

  it('puts budgets of people no longer in the family under Others, so the parts add up to the ring', () => {
    expect(budgetedSpendBy([b({ id: '1', userId: 'gone', actual: 120 }), b({ id: '2', userId: 'gone2', actual: 30 }), b({ id: '3', userId: 'a', actual: 10 })], members))
      .toEqual([
        { id: 'a', name: 'Asha', color: '#c2410c', amount: 10 },
        { id: 'others', name: 'Others', color: 'hsl(var(--muted-foreground))', amount: 150 },
      ]);
  });
  it('counts a budget whose refunds outweigh its spending as nothing spent, in the ring and the parts alike', () => {
    const items = [
      b({ id: '1', userId: 'a', actual: -500 }),
      b({ id: '2', userId: 'a', categoryId: 'fuel', actual: 300 }),
      b({ id: '3', userId: 'r', actual: 100 }),
    ];
    const ring = envelopeTotals(monthlyEnvelopes(items));
    const parts = budgetedSpendBy(items, members);
    expect(ring.spent).toBe(400);
    expect(parts.map((p) => p.amount)).toEqual([300, 100]);
    expect(parts.reduce((t, p) => t + p.amount, 0)).toBe(ring.spent);
  });
});

describe('joinAnd', () => {
  it('joins names as a sentence would', () => {
    expect(joinAnd([])).toBe('');
    expect(joinAnd(['Food'])).toBe('Food');
    expect(joinAnd(['Food', 'Fuel'])).toBe('Food and Fuel');
    expect(joinAnd(['Food', 'Fuel', 'Rent'])).toBe('Food, Fuel and Rent');
  });
});

describe('signedAmount', () => {
  const a = (type: UpcomingAlert['type'], amount: number | null = 100): UpcomingAlert =>
    ({ type, title: 't', amount, dueDate: '2026-12-20', daysUntilDue: 7, entityId: 'e' }) as UpcomingAlert;

  it('is positive for money coming in, negative going out, and absent for budget alerts', () => {
    expect(signedAmount(a('FD_MATURITY'))).toBe(100);
    expect(signedAmount(a('RECURRING_INCOME'))).toBe(100);
    expect(signedAmount(a('EMI'))).toBe(-100);
    expect(signedAmount(a('BUDGET_ALERT'))).toBeNull();
    expect(signedAmount(a('EMI', null))).toBeNull();
  });
});

describe('Amount / TxnAmount', () => {
  afterEach(() => setAmountsHidden(false));

  it('writes whole or short rupees, signed and toned, with the paise in the tooltip', () => {
    render(<>
      <Amount v={-1284.5} />
      <Amount v={318000} short signed tone="auto" />
      <Amount v={-50} tone="auto" />
      <Amount v={0} signed tone="auto" />
      <Amount v={-0.2} />
    </>);
    expect(screen.getByText('−₹1,285')).toHaveAttribute('title', '-₹1,284.50');
    expect(screen.getByText(/^\+₹3\.18/)).toHaveClass('text-success-ink');
    expect(screen.getByText('−₹50')).toHaveClass('text-warning-ink');
    expect(screen.getAllByText('₹0')).toHaveLength(2);
  });

  it('marks a transfer with an icon and no sign', () => {
    const tx = { id: 't', description: 'Move', amount: -5000, type: 'EXPENSE', date: '2026-12-01', isTransfer: true } as RecentTransaction;
    render(<MemoryRouter><TxnAmount tx={tx} /></MemoryRouter>);
    expect(screen.getByLabelText('Transfer')).toBeInTheDocument();
    expect(screen.getByText('₹5,000')).toBeInTheDocument();
  });

  it('shows link/transfer badges in RecentCard when categoryName is absent', () => {
    const rows: RecentTransaction[] = [
      { id: '1', description: 'Nifty SIP', amount: 10000, type: 'EXPENSE', date: '2026-12-01', badge: { label: 'SIP · UTI Nifty 50', tone: 'success' } },
      { id: '2', description: 'ITNS 280', amount: 24000, type: 'EXPENSE', date: '2026-12-02', badge: { label: 'Advance tax · FY 2026-27', tone: 'violet' } },
    ];
    render(<MemoryRouter><RecentCard rows={rows} isError={false} sub="Newest first" /></MemoryRouter>);
    expect(screen.getByText('SIP · UTI Nifty 50')).toBeInTheDocument();
    expect(screen.getByText('Advance tax · FY 2026-27')).toBeInTheDocument();
  });

  it('hides the figures, tick labels too, while amounts are hidden', () => {
    setAmountsHidden(true);
    render(<Amount v={318000} />);
    expect(screen.queryByText(/318/)).toBeNull();
    expect(tickLabel(200000)).toBe('••');
    expect(tickLabel(0)).toBe('0');
  });
});

describe('computeTrendAxis & NetWorthTrendLine', () => {
  afterEach(() => setAmountsHidden(false));

  it('produces finite non-zero bounds for empty, flat, zero, and negative series', () => {
    expect(computeTrendAxis([]).ticks).toEqual([0, 1, 2, 3, 4]);
    const flat = computeTrendAxis([500000, 500000, 500000]);
    expect(flat.top).toBeGreaterThan(flat.base);
    expect(flat.ticks).toHaveLength(5);
    const neg = computeTrendAxis([-250000, -100000, 50000]);
    expect(neg.base).toBeLessThanOrEqual(-250000);
    expect(neg.top).toBeGreaterThanOrEqual(50000);
    const croreSmallDelta = computeTrendAxis([12000000, 12040000]);
    expect(croreSmallDelta.step).toBeGreaterThanOrEqual(1e5);
  });

  it('renders smooth bezier path, Apr FY crossing marker, hover/focus tooltips, and masks when hidden', () => {
    const trend = {
      fy: '2026-27',
      today: 5200000,
      points: [
        { month: '2026-03', netWorth: 4500000, complete: true },
        { month: '2026-04', netWorth: 4950000, complete: true },
        { month: '2026-05', netWorth: 5200000, complete: true },
        { month: '2026-06', netWorth: -12000, complete: true },
      ],
      sinceMonthStart: { change: 50000, complete: true },
      sinceFyStart: { change: 250000, complete: true },
    };
    const { rerender } = render(
      <MemoryRouter>
        <HideAmountsProvider>
          <NetWorthCard title="Family net worth" netWorth={5200000} slices={[]} totalAssets={5200000} totalOwed={0} owed={[]} trend={trend} />
        </HideAmountsProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole('img', { name: 'Net worth by month, 4 months' })).toBeInTheDocument();
    expect(screen.getByText('Apr · FY 26–27')).toBeInTheDocument();

    const marBtn = screen.getByRole('button', { name: 'Mar 2026: ₹45,00,000' });
    fireEvent.focus(marBtn);
    expect(screen.getByText('Mar 2026 · ₹45,00,000')).toBeInTheDocument();
    fireEvent.keyDown(marBtn, { key: 'Escape' });
    expect(screen.queryByText('Mar 2026 · ₹45,00,000')).toBeNull();
    fireEvent.focus(marBtn);
    fireEvent.blur(marBtn);
    expect(screen.queryByText('Mar 2026 · ₹45,00,000')).toBeNull();

    const junBtn = screen.getByRole('button', { name: 'Jun 2026: −₹12,000' });
    fireEvent.mouseEnter(junBtn);
    expect(screen.getByText('Jun 2026 · −₹12,000')).toBeInTheDocument();

    setAmountsHidden(true);
    rerender(
      <MemoryRouter>
        <HideAmountsProvider>
          <NetWorthCard title="Family net worth" netWorth={5200000} slices={[]} totalAssets={5200000} totalOwed={0} owed={[]} trend={trend} />
        </HideAmountsProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('Amounts hidden')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /45,00,000/ })).toBeNull();
  });
});

describe('CashFlowCard Deep Navy surface', () => {
  it('renders sig-navy styling and handles loading, error retry, and empty states', () => {
    const onRetry = vi.fn();
    const { container, rerender } = render(
      <CashFlowCard months={[]} totalIn={100000} totalOut={40000} sub="FY 2026-27" loading={true} currentKey={null} onShowMonth={() => {}} />,
    );
    expect(container.querySelector('section.sig-navy')).not.toBeNull();
    expect(screen.getByText('Loading chart…')).toBeInTheDocument();

    rerender(
      <CashFlowCard months={[]} totalIn={100000} totalOut={40000} sub="FY 2026-27" loading={false} isError={true} onRetry={onRetry} currentKey={null} onShowMonth={() => {}} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <CashFlowCard months={[]} totalIn={0} totalOut={0} sub="FY 2026-27" loading={false} currentKey={null} onShowMonth={() => {}} />,
    );
    expect(screen.getByText('No income or expenses recorded in this FY.')).toBeInTheDocument();
  });
});
