import { useId } from 'react';
import { useQuery } from '@tanstack/react-query';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { StatTile } from '@/components/shared/StatTile';
import { fetchTrialBalance, fetchNetWorthStatement, type PnLCategoryRow } from '@/api/dashboard';
import { cn } from '@/lib/utils';
import { CHART_PALETTE } from '@/lib/chartUtils';

/**
 * The detailed statements behind Reports' READY-MADE REPORTS rows: what used to be the
 * Trial balance, Net worth (balance sheet) and P&L income tabs, shown inline when a row
 * is opened. Each fetches only once opened.
 */

const LOAN_TYPE_LABELS: Record<string, string> = {
  HOME:     'Home Loan',
  AUTO:     'Car Loan',
  PERSONAL: 'Personal Loan',
  EDUCATION:'Education Loan',
  GOLD:     'Gold Loan',
  LAP:      'Loan Against Property',
  BUSINESS: 'Business Loan',
  OTHER:    'Other Loans',
};

const INVESTMENT_TYPE_LABELS: Record<string, string> = {
  STOCKS_INDIA:   'Stocks (India)',
  STOCKS_FOREIGN: 'Stocks (Foreign)',
  MUTUAL_FUND:    'Mutual Fund',
  ELSS:           'ELSS',
  PPF:            'PPF',
  NPS:            'NPS',
  EPF:            'EPF',
  SGB:            'SGB',
  GOLD_ETF:       'Gold ETF',
  BONDS:          'Bonds',
};

const GOLD_TYPE_LABELS: Record<string, string> = {
  PHYSICAL:  'Physical',
  SGB:       'SGB',
  GOLD_ETF:  'Gold ETF',
  DIGITAL:   'Digital',
};

/** Shown while a statement loads or when it fails, with a retry. */
function PanelState({ error, onRetry, what }: { error: boolean; onRetry: () => void; what: string }) {
  const msgId = useId();
  return error ? (
    <div role="alert" className="rounded-2xl border border-danger/30 bg-danger/5 p-6 text-center space-y-3">
      <p id={msgId} className="text-sm font-medium text-danger-ink">Could not load {what}</p>
      <button
        type="button"
        onClick={onRetry}
        aria-describedby={msgId}
        className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
      >
        Retry
      </button>
    </div>
  ) : (
    <p className="py-6 text-center text-sm text-muted-foreground">Loading {what}…</p>
  );
}

export function TrialBalancePanel({ fy, targetUserId }: { fy: string; targetUserId?: string }) {
  const { data: trialBalance, isLoading, isError, refetch } = useQuery({
    queryKey: ['trial-balance', fy, targetUserId],
    queryFn: () => fetchTrialBalance(fy, targetUserId),
  });
  if (isLoading || isError) return <PanelState error={isError} onRetry={() => refetch()} what="trial balance" />;
  if (!trialBalance || trialBalance.entries.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">No transactions for this financial year</p>;
  }
  // The balancing line (surplus or deficit) goes last, the accounts alphabetically above it.
  const sortedTrialBalanceEntries = [...trialBalance.entries].sort((a, b) => {
    const aIsBalancingRow = a.accountName === 'Net Savings (Surplus)' || a.accountName === 'Net Loss (Deficit)';
    const bIsBalancingRow = b.accountName === 'Net Savings (Surplus)' || b.accountName === 'Net Loss (Deficit)';
    if (aIsBalancingRow !== bIsBalancingRow) return aIsBalancingRow ? 1 : -1;
    return a.accountName.localeCompare(b.accountName, undefined, { sensitivity: 'base' });
  });
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Income and expense accounts for the financial year. Total debits always equal total credits.
      </p>
      {/* Summary cards */}
      <div className="grid grid-cols-3 gap-4">
        <StatTile
          label="Total Income"
          value={<INRDisplay amount={trialBalance.totals.rawTotalIncome} headline className="text-success-ink" />} />
        <StatTile
          label="Total Expenses"
          value={<INRDisplay amount={trialBalance.totals.rawTotalExpenses} headline className="text-danger-ink" />} />
        <StatTile
          label="Net Savings"
          value={<INRDisplay amount={trialBalance.totals.netSavings} headline colorCode />} />
      </div>

      {/* Trial balance table */}
      <div data-card="" className="rounded-[18px] border border-border bg-card overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50">
              <th className="text-left px-4 py-3 font-medium text-muted-foreground">Account Name</th>
              <th className="text-right px-4 py-3 font-medium text-muted-foreground w-40">Debit (₹)</th>
              <th className="text-right px-4 py-3 font-medium text-muted-foreground w-40">Credit (₹)</th>
            </tr>
          </thead>
          <tbody>
            {sortedTrialBalanceEntries.map((entry) => {
              const isBalancingRow = entry.accountName === 'Net Savings (Surplus)' || entry.accountName === 'Net Loss (Deficit)';
              return (
                <tr
                  key={`${entry.type}-${entry.accountName}`}
                  className={cn(
                    'border-b last:border-0 transition-colors',
                    isBalancingRow
                      ? 'bg-muted/30 italic text-muted-foreground'
                      : 'hover:bg-muted/20',
                  )}
                >
                  <td className="px-4 py-2.5">{entry.accountName}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {entry.debit > 0 ? <INRDisplay amount={entry.debit} /> : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {entry.credit > 0 ? <INRDisplay amount={entry.credit} /> : <span className="text-muted-foreground">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 bg-muted/50">
              <td className="px-4 py-3 font-semibold">Total</td>
              <td className="px-4 py-3 text-right font-semibold tabular-nums">
                <INRDisplay amount={trialBalance.totals.totalDebits} />
              </td>
              <td className="px-4 py-3 text-right font-semibold tabular-nums">
                <INRDisplay amount={trialBalance.totals.totalCredits} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

export function BalanceSheetPanel({ targetUserId }: { targetUserId?: string }) {
  // Shared with Home's net-worth bar under the same key and fetch.
  const { data: netWorth, isError, refetch } = useQuery({
    queryKey: ['report-networth', targetUserId],
    queryFn: () => fetchNetWorthStatement(targetUserId),
  });
  if (!netWorth) return <PanelState error={isError} onRetry={() => refetch()} what="balance sheet" />;
  return (
    <div className="grid md:grid-cols-3 gap-4">
      <div className="md:col-span-1 rounded-lg border bg-card p-5 space-y-4">
        <h3 className="font-medium text-muted-foreground text-sm uppercase tracking-wide">Assets</h3>
        {/* Accounts */}
        {Array.isArray(netWorth.bankAccounts) && netWorth.bankAccounts.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Accounts</p>
            {netWorth.bankAccounts.map((acct: { bankName: string; accountNumberLast4: string | null; accountType: string; currentBalance: number }, i: number) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="truncate pr-2">
                  {acct.bankName}
                  {acct.accountNumberLast4 ? ` ···${acct.accountNumberLast4}` : ''}
                  <span className="text-muted-foreground ml-1 capitalize">({acct.accountType.toLowerCase()})</span>
                </span>
                <INRDisplay amount={acct.currentBalance} />
              </div>
            ))}
          </div>
        )}
        {/* Fixed Deposits */}
        {Array.isArray(netWorth.fdItems) && netWorth.fdItems.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Fixed Deposits</p>
            {netWorth.fdItems.map((fd: { bankName: string; amount: number }, i: number) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="truncate pr-2">{fd.bankName}</span>
                <INRDisplay amount={fd.amount} />
              </div>
            ))}
          </div>
        )}
        {/* Recurring Deposits */}
        {Array.isArray(netWorth.rdItems) && netWorth.rdItems.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Recurring Deposits</p>
            {netWorth.rdItems.map((rd: { bankName: string; amount: number }, i: number) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="truncate pr-2">{rd.bankName}</span>
                <INRDisplay amount={rd.amount} />
              </div>
            ))}
          </div>
        )}
        {/* Investments */}
        {Array.isArray(netWorth.investmentItems) && netWorth.investmentItems.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Investments</p>
            {netWorth.investmentItems.map((inv: { name: string; type: string; amount: number }, i: number) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="truncate pr-2">
                  {inv.name}
                  <span className="text-muted-foreground ml-1">({INVESTMENT_TYPE_LABELS[inv.type] ?? inv.type})</span>
                </span>
                <INRDisplay amount={inv.amount} />
              </div>
            ))}
          </div>
        )}
        {/* Gold */}
        {Array.isArray(netWorth.goldItems) && netWorth.goldItems.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Gold</p>
            {netWorth.goldItems.map((g: { type: string; description: string | null; amount: number }, i: number) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="truncate pr-2">
                  {GOLD_TYPE_LABELS[g.type] ?? g.type}
                  {g.description ? ` · ${g.description}` : ''}
                </span>
                <INRDisplay amount={g.amount} />
              </div>
            ))}
          </div>
        )}
        {/* Real Estate */}
        {Array.isArray(netWorth.realEstateItems) && netWorth.realEstateItems.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Real Estate</p>
            {netWorth.realEstateItems.map((p: { propertyName: string; propertyType: string; amount: number }, i: number) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="truncate pr-2">{p.propertyName}</span>
                <INRDisplay amount={p.amount} />
              </div>
            ))}
          </div>
        )}
        {/* Assets recorded as loan collateral that nothing else tracks — a vehicle,
            most commonly. Without these a car loan showed as a liability with
            nothing on the other side. Anything already tracked as real estate or
            gold is excluded server-side so it is not counted twice. */}
        {Array.isArray(netWorth.otherAssetItems) && netWorth.otherAssetItems.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Other Assets</p>
            {netWorth.otherAssetItems.map((a: { name: string; assetType: string; currentValue: number }, i: number) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="truncate pr-2">{a.name}</span>
                <INRDisplay amount={a.currentValue} />
              </div>
            ))}
          </div>
        )}
        {/* Fallback: no accounts and no other assets */}
        {(!Array.isArray(netWorth.bankAccounts) || netWorth.bankAccounts.length === 0) && netWorth.assets.bankBalances > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Accounts</p>
            <div className="flex justify-between text-sm">
              <span>Bank Balances</span>
              <INRDisplay amount={netWorth.assets.bankBalances} />
            </div>
          </div>
        )}
        <div className="border-t pt-2 flex justify-between font-semibold">
          <span>Total Assets</span>
          <INRDisplay amount={netWorth.totalAssets} />
        </div>
      </div>
      <div data-card="" className="rounded-[18px] border border-border bg-card p-5 space-y-4">
        <h3 className="font-medium text-muted-foreground text-sm uppercase tracking-wide">Liabilities</h3>
        {Object.keys(netWorth.liabilities).length === 0 && !netWorth.creditCardDebt ? (
          <p className="text-sm text-muted-foreground">No active loans or card debt</p>
        ) : (
          <div className="space-y-3">
            {Object.keys(netWorth.liabilities).length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Loans</p>
                {Object.entries(netWorth.liabilities).map(([type, amt]) => (
                  <div key={type} className="flex justify-between text-sm">
                    <span>{LOAN_TYPE_LABELS[type] ?? type}</span>
                    <INRDisplay amount={amt as number} />
                  </div>
                ))}
              </div>
            )}
            {/* Cards used to be netted into Bank Balances as a negative asset, so
                what you owed on them appeared under no heading at all. */}
            {netWorth.creditCardDebt > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Credit Cards</p>
                {(netWorth.creditCardAccounts ?? [])
                  .filter((c: { currentBalance: number }) => c.currentBalance < 0)
                  .map((c: { bankName: string; accountNumberLast4: string | null; currentBalance: number }, i: number) => (
                    <div key={i} className="flex justify-between text-sm">
                      <span className="truncate pr-2">
                        {c.bankName}
                        {c.accountNumberLast4 ? ` ···${c.accountNumberLast4}` : ''}
                      </span>
                      <INRDisplay amount={Math.abs(c.currentBalance)} />
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
        <div className="border-t pt-2 flex justify-between font-semibold">
          <span>Total Liabilities</span>
          <INRDisplay amount={netWorth.totalLiabilities} />
        </div>
      </div>
      <div data-card="" className="rounded-[18px] border border-border bg-card p-5 flex flex-col items-center justify-center text-center">
        <p className="text-sm text-muted-foreground">Net Worth</p>
        <INRDisplay amount={netWorth.netWorth} short className="text-4xl font-bold mt-2" />
        <p className="text-sm text-muted-foreground mt-2">Assets − Liabilities</p>
      </div>
    </div>
  );
}

/** Where the year's income came from: the P&L's income categories, largest first. */
export function IncomeSourcesPanel({ categories }: { categories: PnLCategoryRow[] }) {
  if (categories.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">No income recorded this financial year</p>;
  }
  return (
    <ul className="divide-y divide-border">
      {[...categories].sort((a, b) => b.total - a.total).map((item, i) => (
        <li key={item.categoryId ?? i} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: CHART_PALETTE.categorical[i % CHART_PALETTE.categorical.length] }} />
            <span className="truncate">{item.categoryName}</span>
          </span>
          <INRDisplay amount={item.total} />
        </li>
      ))}
    </ul>
  );
}
