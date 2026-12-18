import { ChangeRow, Note, PreviewBlock, StackBar } from '@/components/shared/Preview';
import type { BudgetActualItem } from '@/hooks/useBudgetsVsActuals';
import { getISTDateKey } from '@/lib/financialYear';
import { formatAccountShort } from '@/lib/accountFormat';

type Kind = 'EXPENSE' | 'INCOME' | 'TRANSFER';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Whether a budget's current period (the one `actual` covers) holds this date. */
function covers(b: BudgetActualItem, date: string): boolean {
  if (!b.periodStart || !b.periodEnd) return true;
  return date >= getISTDateKey(b.periodStart) && date < getISTDateKey(b.periodEnd);
}

function accountName(a: any): string {
  return a.isCashAccount ? 'Cash in hand' : formatAccountShort(a) || a.bankName;
}

/**
 * One account's balance before and after. A card's `currentBalance` is negative while
 * money is owed, so it reads as dues: spending on it raises them, paying it lowers them.
 */
function AccountChange({ account, delta }: { account: any; delta: number }) {
  const balance = Number(account.currentBalance ?? 0);
  const after = balance + delta;
  if (account.accountType === 'CREDIT_CARD') {
    return <ChangeRow label={`${accountName(account)} dues`} from={Math.max(-balance, 0)} to={Math.max(-after, 0)} />;
  }
  const short = balance >= 0 && after < 0;
  return (
    <>
      <ChangeRow label={`${accountName(account)} balance`} from={balance} to={after} over={short} />
      {short && <Note tone="red">That’s more than the balance in this account.</Note>}
    </>
  );
}

/**
 * The Add transaction dialog's "Live preview": what saving will change, from figures the
 * app already holds (the vs-actuals budgets passed to the dialog and the accounts list).
 * Nothing here is new money maths; budgets and balances are shown before and after adding
 * the amount typed.
 */
export function AddTransactionPreview({
  kind, amount, date, categoryId, categoryName, account, toAccount, fromUntracked, toUntracked, externalAccountName, budgets,
}: {
  kind: Kind;
  amount: number;
  /** yyyy-mm-dd */
  date: string;
  categoryId: string;
  categoryName?: string;
  /** Paid from / received in / transfer source. Undefined when none is chosen yet. */
  account?: any;
  /** The transfer's other side. */
  toAccount?: any;
  /** Source is an untracked external account (one-sided incoming transfer). */
  fromUntracked?: boolean;
  /** Destination is an untracked external account (one-sided outgoing transfer). */
  toUntracked?: boolean;
  /** Optional label for the untracked external account. */
  externalAccountName?: string;
  /** The owner's budgets, current period, from vs-actuals. */
  budgets: BudgetActualItem[];
}) {
  const amt = Number.isFinite(amount) && amount > 0 ? amount : 0;

  const accountBlock = (title: string, delta: number) => (
    <PreviewBlock title={title}>
      {account ? <AccountChange account={account} delta={delta} /> : <Note>Choose an account to see its balance change.</Note>}
    </PreviewBlock>
  );

  if (kind === 'TRANSFER') {
    const card = toAccount?.accountType === 'CREDIT_CARD';
    const isUntracked = Boolean(fromUntracked || toUntracked);
    const extLabel = externalAccountName?.trim() || 'Untracked account';
    return (
      <>
        <PreviewBlock title="Money leaves">
          {fromUntracked ? (
            <Note>{extLabel} (untracked — no balance updated here).</Note>
          ) : account ? (
            <AccountChange account={account} delta={-amt} />
          ) : (
            <Note>Choose an account to see its balance change.</Note>
          )}
        </PreviewBlock>
        <PreviewBlock title={card ? 'Card bill' : 'Money arrives'}>
          {toUntracked ? (
            <Note>{extLabel} (untracked — no balance updated here).</Note>
          ) : toAccount ? (
            <AccountChange account={toAccount} delta={amt} />
          ) : (
            <Note>Choose where it went.</Note>
          )}
        </PreviewBlock>
        <Note>
          {isUntracked
            ? toUntracked
              ? 'This won’t count as spending, but tracked net worth decreases because the destination account isn’t tracked here.'
              : 'This won’t count as income, but tracked net worth increases because the source account isn’t tracked here.'
            : card
              ? 'Card payments are transfers, so they don’t count as spending twice.'
              : 'Moving money between your own accounts leaves net worth unchanged.'}
        </Note>
      </>
    );
  }

  if (kind === 'INCOME') {
    return (
      <>
        {accountBlock('Account', amt)}
        <Note tone="green">Counted as money in for {monthLabel(date)}.</Note>
      </>
    );
  }

  // Expense: the category's envelope, the month's budgets, the account.
  const inPeriod = budgets.filter((b) => covers(b, date));
  const envelope = inPeriod.find((b) => b.categoryId === categoryId && b.period === 'MONTHLY')
    ?? inPeriod.find((b) => b.categoryId === categoryId);
  const monthly = inPeriod.filter((b) => b.period === 'MONTHLY');
  const monthBudget = monthly.reduce((s, b) => s + Number(b.amount), 0);
  const monthSpent = monthly.reduce((s, b) => s + b.actual, 0);
  // Only spending in a budgeted category moves the budgets' total.
  const monthAdd = monthly.some((b) => b.categoryId === categoryId) ? amt : 0;

  return (
    <>
      {!categoryId ? (
        <PreviewBlock title="Envelope"><Note>Choose a category to see its budget.</Note></PreviewBlock>
      ) : envelope ? (
        <PreviewBlock title={`${envelope.category.name} envelope`}>
          <StackBar before={envelope.actual} add={amt} total={Number(envelope.amount)} tone="orange" />
          <ChangeRow label="Spent" from={envelope.actual} to={envelope.actual + amt} over={envelope.actual + amt > Number(envelope.amount)} />
          {envelope.actual + amt > Number(envelope.amount) ? (
            <Note tone="red">This takes {envelope.category.name} over budget.</Note>
          ) : (
            <ChangeRow label="Left" from={Number(envelope.amount) - envelope.actual} to={Number(envelope.amount) - envelope.actual - amt} />
          )}
        </PreviewBlock>
      ) : (
        <PreviewBlock title={`${categoryName ?? 'This category'} envelope`}>
          <Note>No budget for {categoryName ?? 'this category'} yet. It still counts as spending.</Note>
        </PreviewBlock>
      )}
      {monthBudget > 0 && (
        <PreviewBlock title={`${monthLabel(date)} budget`}>
          <StackBar before={monthSpent} add={monthAdd} total={monthBudget} tone="orange" />
          <ChangeRow
            label="Spent of monthly budgets"
            from={monthSpent}
            to={monthSpent + monthAdd}
            over={monthSpent + monthAdd > monthBudget}
          />
        </PreviewBlock>
      )}
      {accountBlock('Account', -amt)}
    </>
  );
}

/** "December" from yyyy-mm-dd. */
function monthLabel(date: string): string {
  const m = Number(date.slice(5, 7));
  return MONTHS[m - 1] ?? 'This month';
}
