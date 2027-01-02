import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeftRight } from 'lucide-react';
import type { RecentBadge, RecentTransaction } from '@/api/transactions';
import { MerchantTile } from '@/components/transactions/MerchantTile';
import { BrandLogoBadge } from '@/components/shared/BrandLogoBadge';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { resolveBrandLogo } from '@/lib/brandLogos';
import { formatDate } from '@/lib/dateFormat';
import { istDayKey } from '@/lib/homeMetrics';
import { firstName, softAvatarStyle } from '@/lib/memberAvatar';
import { paymentModeLabel } from '@/lib/paymentModes';
import { cn } from '@/lib/utils';
import { Amount, CardError, CardLink, HomeCard } from './homeParts';

/** The transactions list on that IST day, where the row can be opened. */
function dayLink(date: string): string {
  const day = istDayKey(date);
  return `/transactions?startDate=${day}&endDate=${day}`;
}

/** Money in green with +, money out orange with −, a transfer muted with ⇄ and no sign. */
export function TxnAmount({ tx, className }: { tx: RecentTransaction; className?: string }) {
  if (tx.isTransfer) {
    return (
      <span className={cn('inline-flex items-center gap-1 text-muted-foreground', className)}>
        <ArrowLeftRight className="h-3.5 w-3.5" aria-label="Transfer" />
        <Amount v={Math.abs(tx.amount)} />
      </span>
    );
  }
  const v = tx.type === 'INCOME' ? Math.abs(tx.amount) : -Math.abs(tx.amount);
  return <Amount v={v} signed tone={v > 0 ? 'in' : 'out'} className={className} />;
}

const BADGE_TONE: Record<RecentBadge['tone'], string> = {
  muted: 'bg-muted text-muted-foreground',
  success: 'bg-success/[0.12] text-success-ink',
  caution: 'bg-caution/[0.12] text-caution-ink',
  cyan: 'bg-cyan/[0.12] text-cyan-ink',
  violet: 'bg-violet/[0.12] text-violet-ink',
};

function CategoryChip({ tx }: { tx: RecentTransaction }) {
  if (tx.badge) {
    return (
      <span
        className={cn(
          'inline-flex max-w-[220px] items-center gap-1.5 truncate whitespace-nowrap rounded-full px-2.5 py-1 text-[12.5px] font-medium',
          BADGE_TONE[tx.badge.tone],
        )}
        title={tx.badge.label}
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-70" />
        <span className="truncate">{tx.badge.label}</span>
      </span>
    );
  }
  if (!tx.categoryName) return <span className="text-muted-foreground">—</span>;
  const soft = softAvatarStyle(tx.categoryColor);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 whitespace-nowrap text-[13px] font-medium',
        soft ? 'text-[color:var(--avatar-ink)] dark:text-[color:var(--avatar-ink-dark)]' : 'text-muted-foreground',
      )}
      style={(soft ?? undefined) as CSSProperties | undefined}
    >
      <span aria-hidden="true" className="h-[7px] w-[7px] shrink-0 rounded-full bg-current" />
      {tx.categoryName}
    </span>
  );
}

export function RecentCard({ rows, isError, onRetry, sub }: { rows: RecentTransaction[] | undefined; isError: boolean; onRetry?: () => void; sub: string }) {
  return (
    <HomeCard labelledBy="home-recent" className="xl:col-span-12">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="home-recent" className="font-display text-[18px] font-semibold leading-tight tracking-[-0.01em]">Recent transactions</h2>
          <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{sub}</p>
        </div>
        <CardLink to="/transactions">View all</CardLink>
      </div>
      {isError ? (
        <CardError message="Unable to load recent transactions." onRetry={onRetry} />
      ) : !rows ? null : rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No transactions in this financial year yet.</p>
      ) : (
        <>
          <ul className="mt-2 divide-y divide-border md:hidden">
            {rows.map((tx) => (
              <li key={tx.id}>
                <Link to={dayLink(tx.date)} className="flex items-center gap-3 py-3">
                  <MerchantTile name={tx.description} type={tx.type} categoryName={tx.categoryName} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{tx.description}</span>
                    <span className="block truncate text-[12.5px] text-muted-foreground">
                      {[formatDate(tx.date), tx.badge?.label ?? tx.categoryName].filter(Boolean).join(', ')}
                    </span>
                  </span>
                  <span className="text-[14px] font-semibold"><TxnAmount tx={tx} /></span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-4 hidden overflow-x-auto md:block">
            <table className="w-full min-w-[760px] text-left text-[14px]">
              <thead>
                <tr className="border-b border-border text-[12.5px] text-muted-foreground">
                  <th scope="col" className="py-2.5 pr-4 font-medium">Date</th>
                  <th scope="col" className="py-2.5 pr-4 font-medium">Payee</th>
                  <th scope="col" className="py-2.5 pr-4 font-medium">Category</th>
                  <th scope="col" className="py-2.5 pr-4 font-medium">Who</th>
                  <th scope="col" className="py-2.5 pr-4 font-medium">Account</th>
                  <th scope="col" className="py-2.5 pl-4 text-right font-medium">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((tx) => (
                  <tr key={tx.id} className="transition-colors hover:bg-wash">
                    <td className="whitespace-nowrap py-3 pr-4 tabular-nums text-muted-foreground">{formatDate(tx.date)}</td>
                    <td className="py-3 pr-4">
                      {/* Capped: an imported bank narration would otherwise push every other column off the card. */}
                      <Link to={dayLink(tx.date)} title={tx.description} className="flex max-w-[320px] items-center gap-3 font-medium underline-offset-4 hover:underline">
                        <span className="shrink-0"><MerchantTile name={tx.description} type={tx.type} categoryName={tx.categoryName} /></span>
                        <span className="min-w-0 truncate">{tx.description}</span>
                      </Link>
                    </td>
                    <td className="py-3 pr-4"><CategoryChip tx={tx} /></td>
                    <td className="py-3 pr-4">
                      {tx.memberName ? (
                        <span className="inline-flex items-center gap-2 whitespace-nowrap">
                          <MemberAvatar name={tx.memberName} color={tx.memberColor} className="h-[22px] w-[22px] text-[10px]" />
                          {firstName(tx.memberName)}
                        </span>
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="py-3 pr-4">
                      <span className="flex items-center gap-1.5 whitespace-nowrap">
                        <BrandLogoBadge logo={resolveBrandLogo(tx.accountLabel, 'bank')} size="xs" />
                        <span>{tx.accountLabel ?? 'Cash'}</span>
                      </span>
                      {tx.paymentMode && <span className="block text-[12px] text-muted-foreground">{paymentModeLabel(tx.paymentMode)}</span>}
                    </td>
                    <td className="whitespace-nowrap py-3 pl-4 text-right font-semibold"><TxnAmount tx={tx} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </HomeCard>
  );
}
