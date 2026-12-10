import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import api from '@/lib/api';
import { formatDate } from '@/lib/dateFormat';
import { getISTDateKey } from '@/lib/financialYear';
import { formatINR } from '@/lib/indianFormat';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';

export interface StatementAccount {
  id: string;
  bankName: string;
  accountType?: string;
  openingBalance?: number | string | null;
  openingBalanceDate?: string | null;
  statementBalance?: number | string | null;
  statementBalanceDate?: string | null;
}

export interface BalanceFromStatementResult {
  currentBalance: number | string;
  statementBalanceDate: string;
  derivedOpeningBalance: number | string;
  derivedOpeningBalanceDate: string;
}

/**
 * "My statement says the balance was X on day D." Instead of overwriting the account's
 * balance (which the next transaction would then drift away from), the server records
 * the opening balance that makes the rows already on the account add up to X on D.
 *
 * An account that already has an opening balance is left alone: its balance follows from
 * that starting point, and a disagreement with a statement is what Reconcile is for.
 */
export function BalanceFromStatement({
  account,
  defaultAsOf,
  onSaved,
}: {
  account: StatementAccount;
  /** YYYY-MM-DD; defaults to today (IST). */
  defaultAsOf?: string;
  onSaved?: (result: BalanceFromStatementResult) => void;
}) {
  const qc = useQueryClient();
  const today = getISTDateKey(new Date());
  const [balance, setBalance] = useState('');
  const [asOf, setAsOf] = useState(defaultAsOf && defaultAsOf <= today ? defaultAsOf : today);
  const [inCredit, setInCredit] = useState(false);
  const [saved, setSaved] = useState<BalanceFromStatementResult | null>(null);
  const isCard = account.accountType === 'CREDIT_CARD';

  const mutation = useMutation({
    mutationFn: (body: { balance: number; asOf: string }) =>
      api.put<{ data: BalanceFromStatementResult }>(`/accounts/${account.id}/balance-as-of`, body).then((r) => r.data.data),
    onSuccess: (result) => {
      // The opening date re-flags which rows count, so every balance-derived view moves.
      invalidateTransactionMutationCaches(qc);
      setSaved(result);
      onSaved?.(result);
    },
    // A refusal usually means the account gained an opening balance since this list was
    // loaded; refreshing it swaps the form for the note that explains why.
    onError: () => qc.invalidateQueries({ queryKey: ['accounts'] }),
  });

  // An opening balance set by hand is the user's own starting point: leave it alone. One
  // that came from a statement can be replaced by another statement's figure.
  if (account.openingBalanceDate && !account.statementBalanceDate) {
    return (
      <p role="note" aria-label="Statement balance" className="text-xs text-muted-foreground">
        {account.bankName} already starts from an opening balance of {formatINR(Number(account.openingBalance ?? 0))} on{' '}
        {formatDate(account.openingBalanceDate)}, so its balance follows from that and the transactions after it. If
        your statement shows a different figure, use Reconcile on the Accounts page.
      </p>
    );
  }

  if (saved) {
    return (
      <p role="status" aria-label="Statement balance" className="text-sm">
        Opening balance set to {formatINR(Number(saved.derivedOpeningBalance))} on {formatDate(saved.derivedOpeningBalanceDate)}.
        {' '}Balance now {formatINR(Number(saved.currentBalance))}. Transactions dated on or before{' '}
        {formatDate(saved.statementBalanceDate)} are already in the statement's figure: adding, editing or removing
        one adjusts the opening balance instead.
      </p>
    );
  }

  const amount = Number(balance);
  const valid = balance.trim() !== '' && Number.isFinite(amount) && asOf !== '' && asOf <= today;

  function submit() {
    // Cards store what you owe as a negative balance; the statement prints it positive.
    const signed = isCard ? (inCredit ? 1 : -1) * Math.abs(amount) : amount;
    mutation.mutate({ balance: signed, asOf });
  }

  return (
    <div className="space-y-2">
      <Label>{isCard ? 'Amount due on the statement' : "Balance on the statement's last day"}</Label>
      {account.statementBalanceDate && (
        <p className="text-xs text-muted-foreground">
          Currently set from a statement: {formatINR(Number(account.statementBalance ?? 0))} on{' '}
          {formatDate(account.statementBalanceDate)}. Entering another statement's figure replaces it.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        The closing figure printed on the statement. The app works out the opening balance from it, so the balance
        stays in step with the imported transactions.
      </p>
      <div className="flex gap-2">
        <Input
          type="number"
          step="0.01"
          aria-label="Statement balance"
          placeholder="e.g. 45230.50"
          value={balance}
          onChange={(e) => setBalance(e.target.value)}
        />
        <Input
          type="date"
          aria-label="Statement date"
          max={today}
          value={asOf}
          onChange={(e) => setAsOf(e.target.value)}
        />
      </div>
      {isCard && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={inCredit} onChange={(e) => setInCredit(e.target.checked)} />
          The card is in credit (it owes you money)
        </label>
      )}
      {mutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {(mutation.error as any)?.response?.data?.message ?? 'Could not set the balance'}
        </p>
      )}
      <Button variant="outline" disabled={!valid || mutation.isPending} onClick={submit}>
        {mutation.isPending ? 'Saving…' : 'Set balance'}
      </Button>
    </div>
  );
}
