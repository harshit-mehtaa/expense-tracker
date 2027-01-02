import { useQuery } from '@tanstack/react-query';
import { fetchCashflow, fetchDailySpend, fetchFlowBreakdown } from '@/api/dashboard';
import { Amount } from '@/components/home/homeParts';
import { StatTile } from '@/components/shared/StatTile';
import api from '@/lib/api';
import { monthName } from '@/lib/homeMetrics';

/** The daily-spend query, shared by the Spent tile and the Daily spending strip. */
export function dailySpendQuery(month: string, viewUserId: string | undefined) {
  return {
    queryKey: ['dashboard', 'daily-spend', month, viewUserId ?? null],
    queryFn: () => fetchDailySpend({ month, targetUserId: viewUserId }),
  } as const;
}

/** How many of the FY's rows still need a category (the toolbar's "Needs a category" chip). */
export function useUncategorizedCount(fy: string, viewUserId: string | undefined) {
  // Under the 'transactions' key so every transaction mutation's invalidation refreshes it.
  return useQuery({
    queryKey: ['transactions', 'uncategorized-count', fy, viewUserId],
    queryFn: async () => {
      const res = await api.get<{ pagination: { total: number } }>('/transactions', {
        params: { fy, limit: 1, uncategorized: 'true', targetUserId: viewUserId || undefined },
      });
      return res.data.pagination.total;
    },
  });
}

/**
 * The four tiles above the Transactions list, for one month: money in, what was spent,
 * loan EMIs, and what moved to your own accounts or SIPs (which is not spending).
 *
 * Money in is /dashboard/cashflow's, the series Home charts, so the pages agree. Spent
 * is the month's daily-spend total, the same figure the strip below averages. EMIs and
 * transfers come from /dashboard/flow-breakdown.
 */
export function TransactionStats({ fy, viewUserId, month }: {
  fy: string;
  viewUserId: string | undefined;
  /** "YYYY-MM". */
  month: string;
}) {
  const { data: cashflow } = useQuery({
    queryKey: ['dashboard', 'cashflow', fy, viewUserId],
    queryFn: () => fetchCashflow(fy, viewUserId),
  });
  const { data: daily } = useQuery(dailySpendQuery(month, viewUserId));
  const { data: flow } = useQuery({
    queryKey: ['dashboard', 'flow-breakdown', fy, month, viewUserId ?? null],
    queryFn: () => fetchFlowBreakdown({ fy, month, targetUserId: viewUserId }),
  });

  const [year, monthIndex] = month.split('-').map(Number);
  const name = monthName(monthIndex);
  const income = cashflow?.find((m) => m.year === year && m.monthIndex === monthIndex)?.income ?? (cashflow ? 0 : undefined);
  const value = (v: number | undefined, tone?: 'in' | 'out', className?: string) =>
    (v === undefined ? '…' : <Amount v={v} tone={tone} className={className} />);

  return (
    <div className="sig-bento-strip grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-4 lg:gap-0" aria-label={`${name} at a glance`} role="group">
      <StatTile label={`Money in, ${name}`} value={value(income, 'in')} />
      <StatTile label={`Spent, ${name}`} value={value(daily?.total, 'out')} />
      <StatTile label={`EMIs, ${name}`} value={value(flow?.emi, undefined, 'text-violet-ink')} />
      <StatTile
        label="Transfers and investments"
        value={value(flow ? flow.transfersOut + flow.sipInvested + flow.assetInvested : undefined, undefined, 'text-primary-text')}
        note="Not counted as spending"
      />
    </div>
  );
}
