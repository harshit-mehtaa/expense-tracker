import { cn } from '@/lib/utils';
import { formatINR, formatINRWhole } from '@/lib/indianFormat';

/**
 * A transaction's amount as the list shows it: whole rupees unless there are paise
 * ("−₹1,284", "−₹172.20"), money in green with a "+", a transfer unsigned.
 */
export function TxAmount({ amount, type, className }: {
  amount: number;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  className?: string;
}) {
  const abs = Math.abs(amount);
  const hasPaise = Math.round(abs * 100) % 100 !== 0;
  const digits = hasPaise ? formatINR(abs).replace(/^₹/, '') : formatINRWhole(abs);
  const sign = type === 'INCOME' ? '+' : type === 'EXPENSE' ? '−' : '';
  return (
    <span className={cn('whitespace-nowrap tabular-nums', type === 'INCOME' && 'text-success-ink', className)} title={formatINR(amount)}>
      {sign}₹{digits}
    </span>
  );
}
