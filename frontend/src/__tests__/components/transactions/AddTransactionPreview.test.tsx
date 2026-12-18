import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AddTransactionPreview } from '@/components/transactions/AddTransactionPreview';
import type { BudgetActualItem } from '@/hooks/useBudgetsVsActuals';

const budget = (over: Partial<BudgetActualItem>): BudgetActualItem => ({
  id: 'b-1', userId: 'u-1', categoryId: 'c-groc', amount: 10000, period: 'MONTHLY', fyYear: null,
  category: { id: 'c-groc', name: 'Groceries', color: null, icon: null },
  periodStart: '2026-11-30T18:30:00.000Z', periodEnd: '2026-12-31T18:30:00.000Z',
  actual: 6000, remaining: 4000, pctUsed: 60,
  ...over,
});
const BUDGETS = [
  budget({}),
  budget({ id: 'b-2', categoryId: 'c-fuel', amount: 5000, actual: 1000, category: { id: 'c-fuel', name: 'Fuel', color: null, icon: null } }),
];
const BANK = { id: 'a-1', bankName: 'HDFC Bank', accountNumberLast4: '5521', accountType: 'SAVINGS', currentBalance: 20000 };
const CARD = { id: 'a-2', bankName: 'HDFC Regalia', accountNumberLast4: '4417', accountType: 'CREDIT_CARD', currentBalance: -8000 };

/** A ChangeRow's text, found by its label. */
const row = (label: string) => screen.getByText(label).parentElement!;

describe('AddTransactionPreview — expense', () => {
  it('shows the envelope filling, what is left, the month’s budgets and the account', () => {
    render(<AddTransactionPreview kind="EXPENSE" amount={1500} date="2026-12-13" categoryId="c-groc" account={BANK} budgets={BUDGETS} />);

    expect(screen.getByText('Groceries envelope')).toBeInTheDocument();
    expect(row('Spent')).toHaveTextContent(/₹6,000.*₹7,500/);
    expect(row('Left')).toHaveTextContent(/₹4,000.*₹2,500/);
    // Both monthly budgets: ₹7,000 of ₹15,000 spent, plus this ₹1,500 in a budgeted category.
    expect(screen.getByText('December budget')).toBeInTheDocument();
    expect(row('Spent of monthly budgets')).toHaveTextContent(/₹7,000.*₹8,500/);
    expect(row('HDFC Bank ····5521 balance')).toHaveTextContent(/₹20,000.*₹18,500/);
  });

  it('says when the expense takes the envelope over budget', () => {
    render(<AddTransactionPreview kind="EXPENSE" amount={5000} date="2026-12-13" categoryId="c-groc" account={BANK} budgets={BUDGETS} />);
    expect(screen.getByText('This takes Groceries over budget.')).toBeInTheDocument();
    expect(screen.queryByText('Left')).not.toBeInTheDocument();
  });

  it('asks for a category first, and says so when the category has no budget', () => {
    const { rerender } = render(<AddTransactionPreview kind="EXPENSE" amount={100} date="2026-12-13" categoryId="" budgets={BUDGETS} />);
    expect(screen.getByText('Choose a category to see its budget.')).toBeInTheDocument();
    expect(screen.getByText('Choose an account to see its balance change.')).toBeInTheDocument();

    rerender(<AddTransactionPreview kind="EXPENSE" amount={100} date="2026-12-13" categoryId="c-other" categoryName="Gifts" budgets={BUDGETS} />);
    expect(screen.getByText('No budget for Gifts yet. It still counts as spending.')).toBeInTheDocument();
    // An unbudgeted category leaves the budgets' total where it was.
    expect(row('Spent of monthly budgets')).toHaveTextContent(/^Spent of monthly budgets₹7,000(\.00)?$/);
  });

  it('leaves out a budget whose period does not hold the date', () => {
    render(<AddTransactionPreview kind="EXPENSE" amount={100} date="2026-11-20" categoryId="c-groc" categoryName="Groceries" budgets={BUDGETS} />);
    expect(screen.getByText('No budget for Groceries yet. It still counts as spending.')).toBeInTheDocument();
    expect(screen.queryByText('November budget')).not.toBeInTheDocument();
  });

  it('warns when the expense is more than the account holds', () => {
    render(<AddTransactionPreview kind="EXPENSE" amount={25000} date="2026-12-13" categoryId="c-groc" account={BANK} budgets={[]} />);
    expect(screen.getByText('That’s more than the balance in this account.')).toBeInTheDocument();
  });

  it('reads a card as dues that go up', () => {
    render(<AddTransactionPreview kind="EXPENSE" amount={2000} date="2026-12-13" categoryId="c-groc" account={CARD} budgets={[]} />);
    expect(row('HDFC Regalia ····4417 dues')).toHaveTextContent(/₹8,000.*₹10,000/);
  });

  it('treats an empty or invalid amount as nothing yet', () => {
    render(<AddTransactionPreview kind="EXPENSE" amount={Number.NaN} date="2026-12-13" categoryId="c-groc" account={BANK} budgets={BUDGETS} />);
    expect(row('Spent')).toHaveTextContent(/^Spent₹6,000(\.00)?$/);
  });
});

describe('AddTransactionPreview — transfer and income', () => {
  it('a card payment lowers the source balance and the card’s dues', () => {
    render(<AddTransactionPreview kind="TRANSFER" amount={8000} date="2026-12-13" categoryId="" account={BANK} toAccount={CARD} budgets={[]} />);
    expect(screen.getByText('Card bill')).toBeInTheDocument();
    expect(row('HDFC Bank ····5521 balance')).toHaveTextContent(/₹20,000.*₹12,000/);
    expect(row('HDFC Regalia ····4417 dues')).toHaveTextContent(/₹8,000.*₹0/);
    expect(screen.getByText(/don’t count as spending twice/)).toBeInTheDocument();
  });

  it('a move between own accounts says net worth is unchanged, and asks for the other side', () => {
    render(<AddTransactionPreview kind="TRANSFER" amount={500} date="2026-12-13" categoryId="" account={BANK} budgets={[]} />);
    expect(screen.getByText('Money arrives')).toBeInTheDocument();
    expect(screen.getByText('Choose where it went.')).toBeInTheDocument();
    expect(screen.getByText(/leaves net worth unchanged/)).toBeInTheDocument();
  });

  it('income raises the account it lands in', () => {
    render(<AddTransactionPreview kind="INCOME" amount={3000} date="2026-12-13" categoryId="" account={{ ...BANK, isCashAccount: true }} budgets={[]} />);
    expect(row('Cash in hand balance')).toHaveTextContent(/₹20,000.*₹23,000/);
    expect(screen.getByText('Counted as money in for December.')).toBeInTheDocument();
  });

  it('one-sided outgoing transfer to an untracked account shows accurate net-worth footnote', () => {
    render(
      <AddTransactionPreview
        kind="TRANSFER"
        amount={5000}
        date="2026-12-13"
        categoryId=""
        account={BANK}
        toUntracked
        externalAccountName="Zerodha"
        budgets={[]}
      />,
    );
    expect(row('HDFC Bank ····5521 balance')).toHaveTextContent(/₹20,000.*₹15,000/);
    expect(screen.getByText(/Zerodha \(untracked — no balance updated here\)/)).toBeInTheDocument();
    expect(screen.getByText(/tracked net worth decreases/i)).toBeInTheDocument();
  });

  it('one-sided incoming transfer from an untracked account shows accurate net-worth footnote', () => {
    render(
      <AddTransactionPreview
        kind="TRANSFER"
        amount={5000}
        date="2026-12-13"
        categoryId=""
        toAccount={BANK}
        fromUntracked
        budgets={[]}
      />,
    );
    expect(screen.getByText(/Untracked account \(untracked — no balance updated here\)/)).toBeInTheDocument();
    expect(row('HDFC Bank ····5521 balance')).toHaveTextContent(/₹20,000.*₹25,000/);
    expect(screen.getByText(/tracked net worth increases/i)).toBeInTheDocument();
  });
});
