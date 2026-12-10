/**
 * Indian number formatting — frontend mirror of backend/src/utils/indianFormat.ts
 * Must stay in sync. Tests are duplicated in both to catch drift.
 * Never use raw .toLocaleString() in components — always use these helpers.
 */

const LAKH = 100_000;
const CRORE = 10_000_000;

export function formatINR(amount: number, _forcePaise: boolean = false): string {
  const negative = amount < 0;
  const abs = Math.abs(amount);

  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `${negative ? '-' : ''}₹${formatted}`;
}

export function formatINRShort(amount: number): string {
  if (amount === 0) return '₹0.00';

  const negative = amount < 0;
  const abs = Math.abs(amount);
  const sign = negative ? '-' : '';

  if (abs >= CRORE) {
    return `${sign}₹${(abs / CRORE).toFixed(2)}Cr`;
  }

  if (abs >= LAKH) {
    return `${sign}₹${(abs / LAKH).toFixed(2)}L`;
  }

  return `${sign}₹${abs.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Whole rupees with Indian grouping and no symbol: "1,24,38,560". Display-only, for
 * headline figures that set the ₹ glyph separately. Frontend-only; the backend has no
 * display layer, so this one is not mirrored there.
 */
export function formatINRWhole(amount: number): string {
  return Math.round(amount).toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

/**
 * A headline amount: whole rupees below a lakh ("₹41,360"), lakh/crore shorthand above
 * ("₹29.40L"). For summary figures where paise are noise; ledgers keep formatINR.
 */
export function formatINRHeadline(amount: number): string {
  if (Math.abs(amount) >= LAKH) return formatINRShort(amount);
  const whole = formatINRWhole(Math.abs(amount));
  return `${amount < 0 && whole !== '0' ? '-' : ''}₹${whole}`;
}

export function parseINR(value: string): number {
  const cleaned = value.replace(/[₹,\s]/g, '');
  const parsed = parseFloat(cleaned);
  if (isNaN(parsed)) throw new Error(`Cannot parse "${value}" as INR amount`);
  return parsed;
}

export function roundINR(amount: number): number {
  return Math.round(amount * 100) / 100;
}
