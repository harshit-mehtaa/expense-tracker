/**
 * Indian number formatting — frontend mirror of backend/src/utils/indianFormat.ts
 * Must stay in sync. Tests are duplicated in both to catch drift.
 * Never use raw .toLocaleString() in components — always use these helpers.
 */

const LAKH = 100_000;
const CRORE = 10_000_000;

function rawFormatINR(amount: number, _forcePaise: boolean = false): string {
  const negative = amount < 0;
  const abs = Math.abs(amount);

  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `${negative ? '-' : ''}₹${formatted}`;
}

function rawFormatINRShort(amount: number): string {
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
function rawFormatINRWhole(amount: number): string {
  return Math.round(amount).toLocaleString('en-IN', { maximumFractionDigits: 0 });
}

/**
 * A headline amount: whole rupees below a lakh ("₹41,360"), lakh/crore shorthand above
 * ("₹29.40L"). For summary figures where paise are noise; ledgers keep formatINR.
 */
function rawFormatINRHeadline(amount: number): string {
  if (Math.abs(amount) >= LAKH) return rawFormatINRShort(amount);
  const whole = rawFormatINRWhole(Math.abs(amount));
  return `${amount < 0 && whole !== '0' ? '-' : ''}₹${whole}`;
}

// ─── Hide amounts ─────────────────────────────────────────────────────────────
// The page header's eye ("Hide amounts for screen-sharing") masks every displayed figure.
// One module-level switch, because the formatters are plain functions called from
// ~140 places; HideAmountsProvider is the only thing that sets it, and it re-renders
// the tree when it flips. Anything that leaves the screen (CSV, calendar files) must
// use `unmasked`, or a hidden screen would write dots into the file.

/** What a hidden figure shows in place of its digits. */
export const HIDDEN_AMOUNT = '••••';
let hidden = false;

export function setAmountsHidden(value: boolean): void { hidden = value; }
export function amountsHidden(): boolean { return hidden; }

/** The formatters that ignore Hide amounts, for exports and files. */
export const unmasked = {
  formatINR: rawFormatINR,
  formatINRShort: rawFormatINRShort,
  formatINRWhole: rawFormatINRWhole,
  formatINRHeadline: rawFormatINRHeadline,
} as const;

export function formatINR(amount: number, forcePaise: boolean = false): string {
  return hidden ? `₹ ${HIDDEN_AMOUNT}` : rawFormatINR(amount, forcePaise);
}

export function formatINRShort(amount: number): string {
  return hidden ? `₹ ${HIDDEN_AMOUNT}` : rawFormatINRShort(amount);
}

/** No ₹ here: callers set the glyph themselves, so hidden it masks the digits only. */
export function formatINRWhole(amount: number): string {
  return hidden ? HIDDEN_AMOUNT : rawFormatINRWhole(amount);
}

export function formatINRHeadline(amount: number): string {
  return hidden ? `₹ ${HIDDEN_AMOUNT}` : rawFormatINRHeadline(amount);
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
