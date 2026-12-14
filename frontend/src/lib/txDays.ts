import { getISTDateKey } from '@/lib/financialYear';

export interface DayRow {
  date: string;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  /** The API sends a Decimal as a string; either is read as a number. */
  amount: number | string;
  transferPairId?: string | null;
}

export interface DayGroup<T> {
  /** The IST day, YYYY-MM-DD. */
  key: string;
  /** "Today", "Yesterday" or "Fri, 4 Dec". */
  label: string;
  /** Money in minus money out on this day; transfers are neither. */
  total: number;
  /** False when every row is a transfer, so there is no total worth showing. */
  hasTotal: boolean;
  rows: T[];
}

function dayLabel(key: string, now: Date): string {
  const today = getISTDateKey(now);
  if (key === today) return 'Today';
  if (key === getISTDateKey(new Date(now.getTime() - 86_400_000))) return 'Yesterday';
  return new Date(`${key}T12:00:00+05:30`).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
  });
}

/**
 * The phone list's day groups. Rows keep the order they arrive in (newest first from the
 * API), so a day is one run of rows. The total covers only the rows given: a day split
 * across two pages shows each page's part.
 */
export function groupByDay<T extends DayRow>(rows: T[], now = new Date()): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const row of rows) {
    const key = getISTDateKey(row.date);
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label: dayLabel(key, now), total: 0, hasTotal: false, rows: [] };
      groups.push(group);
    }
    group.rows.push(row);
    if (row.type !== 'TRANSFER' && !row.transferPairId) {
      const amount = Number(row.amount);
      group.total += row.type === 'INCOME' ? amount : -amount;
      group.hasTotal = true;
    }
  }
  return groups;
}

/** "Sun, 13/12/2026" for an IST day key ("YYYY-MM-DD"): the list's day headers. */
export function dayKeyLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
  return `${weekday}, ${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
}
