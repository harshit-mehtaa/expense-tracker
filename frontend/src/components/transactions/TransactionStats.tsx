import { useQuery } from '@tanstack/react-query';
import { fetchCashflow } from '@/api/dashboard';
import api from '@/lib/api';
import { statMonth } from '@/lib/homeMetrics';
import { formatINRWhole } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';

/**
 * The four tiles above the Transactions list: this month's money in and out, the net of
 * the two, and how many rows still need a category.
 *
 * In and out come from /dashboard/cashflow, the same monthly series Home charts, so the
 * two pages can never disagree; it already leaves out transfers between your own
 * accounts and SIP allocations. The query key matches Home's, so the cache is shared.
 */
export function TransactionStats({
  fy,
  viewUserId,
  uncategorizedActive,
  onToggleUncategorized,
}: {
  fy: string;
  viewUserId: string | undefined;
  /** Whether the list below is currently narrowed to rows that need a category. */
  uncategorizedActive: boolean;
  onToggleUncategorized: () => void;
}) {
  const { data: cashflow } = useQuery({
    queryKey: ['dashboard', 'cashflow', fy, viewUserId],
    queryFn: () => fetchCashflow(fy, viewUserId),
  });
  // Under the 'transactions' key so every transaction mutation's invalidation refreshes it.
  const { data: uncategorized } = useQuery({
    queryKey: ['transactions', 'uncategorized-count', fy, viewUserId],
    queryFn: async () => {
      const res = await api.get<{ pagination: { total: number } }>('/transactions', {
        params: { fy, limit: 1, uncategorized: 'true', targetUserId: viewUserId || undefined },
      });
      return res.data.pagination.total;
    },
  });

  const month = cashflow ? statMonth(cashflow, new Date()) : undefined;
  const net = month ? month.income - month.expense : undefined;
  const money = (v: number | undefined) => (v === undefined ? '…' : `₹${formatINRWhole(Math.abs(v))}`);

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="This month">
      <Tile dot="bg-success" label={`Money in${month ? ` · ${month.month}` : ''}`} value={money(month?.income)} />
      <Tile dot="bg-warning" label={`Money out${month ? ` · ${month.month}` : ''}`} value={money(month?.expense)} />
      <Tile
        dot="bg-primary"
        label="Net"
        value={net === undefined ? '…' : `${net < 0 ? '−' : '+'}${money(net)}`}
        valueClass={net !== undefined && net < 0 ? 'text-danger-ink' : undefined}
        note="Transfers between your own accounts aren't counted"
      />
      <Tile dot="bg-caution" label="Needs a category" value={uncategorized === undefined ? '…' : String(uncategorized)}>
        {uncategorized !== undefined && (uncategorized > 0 || uncategorizedActive) && (
          <button
            type="button"
            onClick={onToggleUncategorized}
            aria-pressed={uncategorizedActive}
            className="mt-1 text-xs font-semibold text-primary-text hover:underline"
          >
            {uncategorizedActive ? 'Show all transactions' : 'Review them'}
          </button>
        )}
      </Tile>
    </div>
  );
}

function Tile({ dot, label, value, valueClass, note, children }: {
  dot: string;
  label: string;
  value: string;
  valueClass?: string;
  note?: string;
  children?: React.ReactNode;
}) {
  return (
    <section data-card="" aria-label={label} className="min-w-0 rounded-2xl border border-border bg-card p-4">
      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', dot)} />
        {label}
      </p>
      <p className={cn('mt-2 truncate font-display text-2xl font-bold tabular-nums', valueClass)}>{value}</p>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
      {children}
    </section>
  );
}
