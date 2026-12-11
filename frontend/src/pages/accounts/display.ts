import { formatINRWhole } from '@/lib/indianFormat';

// How Accounts & deposits words dates, tenures and amounts. The reskin writes dates as
// "14 Mar 2027" here rather than dd/mm/yyyy: they sit in sentences ("Matures 14 Mar 2027
// → ₹10,72,913"), where the numeric form reads as a code.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The calendar date an API date stands for, at local midnight. The date part is the
 *  date: deposits are stored as UTC midnight, which a zone shift could move a day. */
export function dateOf(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** "22 Dec" */
export const dayMonth = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;

/** "14 Mar 2027" */
export const dayMonthYear = (d: Date) => `${dayMonth(d)} ${d.getFullYear()}`;

/** 1 → "1st", 22 → "22nd", 13 → "13th". */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** 12 → "1 year", 24 → "2 years", 18 → "18 months". */
export function tenureLabel(months: number): string {
  if (months > 0 && months % 12 === 0) {
    const years = months / 12;
    return `${years} year${years === 1 ? '' : 's'}`;
  }
  return `${months} month${months === 1 ? '' : 's'}`;
}

/** Whole rupees, Indian grouping: "₹12,38,710". Headline figures, where paise are noise. */
export function rupees(amount: number): string {
  const whole = formatINRWhole(Math.abs(amount));
  return `${amount < 0 && whole !== '0' ? '-' : ''}₹${whole}`;
}

/** What a hidden balance shows. */
export const MASKED = '₹ ••••••';
