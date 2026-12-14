import { ArrowLeftRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatINR, formatINRWhole } from '@/lib/indianFormat';

/**
 * A transaction's amount as the list shows it: whole rupees unless there are paise
 * ("−₹1,284", "−₹172.20"); money in green with a "+", money out orange with a "−". A
 * transfer (either leg of a pair, or a TRANSFER row) is neither: muted, unsigned, with
 * the ⇄ mark, labelled "Transfer" for screen readers.
 */
export function TxAmount({ amount, type, transfer, className }: {
  amount: number;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  /** A leg of a transfer pair: drawn like a transfer whatever its type. */
  transfer?: boolean;
  className?: string;
}) {
  const abs = Math.abs(amount);
  const hasPaise = Math.round(abs * 100) % 100 !== 0;
  const digits = hasPaise ? formatINR(abs).replace(/^₹/, '') : formatINRWhole(abs);
  if (transfer || type === 'TRANSFER') {
    return (
      <span className={cn('inline-flex items-center gap-1 whitespace-nowrap tabular-nums text-muted-foreground', className)} title={formatINR(abs)}>
        <ArrowLeftRight className="h-3.5 w-3.5" aria-label="Transfer" role="img" />
        ₹{digits}
      </span>
    );
  }
  const sign = type === 'INCOME' ? '+' : '−';
  return (
    <span className={cn('whitespace-nowrap tabular-nums', type === 'INCOME' ? 'text-success-ink' : 'text-warning-ink', className)} title={formatINR(amount)}>
      {sign}₹{digits}
    </span>
  );
}
