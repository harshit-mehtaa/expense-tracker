/**
 * The Quick add keypad's amount, held as the string typed ("1284.5"), and how it reads:
 * grouped the Indian way for the big figure, and spelt out underneath so a slip of a zero
 * (₹4,500 for ₹450) is caught before saving.
 */

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

const two = (x: number) => (x < 20 ? ONES[x] : TENS[Math.floor(x / 10)] + (x % 10 ? `-${ONES[x % 10]}` : ''));
const three = (x: number) => {
  const h = Math.floor(x / 100);
  const r = x % 100;
  return [h ? `${ONES[h]} hundred` : '', r ? two(r) : ''].filter(Boolean).join(' ');
};

function words(n: number): string {
  const parts: string[] = [];
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor(n / 100_000) % 100;
  const thousand = Math.floor(n / 1000) % 100;
  const rest = n % 1000;
  if (crore) parts.push(`${words(crore)} crore`);
  if (lakh) parts.push(`${two(lakh)} lakh`);
  if (thousand) parts.push(`${two(thousand)} thousand`);
  if (rest) parts.push(three(rest));
  return parts.join(' ');
}

function split(amount: string): { rupees: number; paise: number } {
  const [int = '', dec = ''] = amount.split('.');
  return { rupees: parseInt(int || '0', 10), paise: dec ? parseInt(dec.padEnd(2, '0'), 10) : 0 };
}

export function amountInWords(amount: string): string {
  const { rupees, paise } = split(amount);
  const parts = [rupees ? `${words(rupees)} rupees` : '', paise ? `${words(paise)} paise` : ''].filter(Boolean);
  const text = parts.join(' and ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

export function formatKeypadAmount(amount: string): string {
  if (!amount) return '0';
  const [int, dec] = amount.split('.');
  const digits = int || '0';
  const grouped = digits.length <= 3
    ? digits
    : `${digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${digits.slice(-3)}`;
  return dec === undefined ? grouped : `${grouped}.${dec}`;
}

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | 'del';

/** The amount after one key: one point, two decimals, nine digits of rupees at most. */
export function pressKey(amount: string, key: KeypadKey): string {
  if (key === 'del') return amount.slice(0, -1);
  if (key === '.') return amount.includes('.') ? amount : `${amount || '0'}.`;
  const dot = amount.indexOf('.');
  if (dot !== -1 && amount.length - dot > 2) return amount;
  if (dot === -1 && amount.replace(/^0+/, '').length >= 9) return amount;
  return amount === '0' ? key : amount + key;
}

/** The typed amount as a number. Parsed whole, not rupees + paise / 100, which drifts
 *  ("1.14" would come out as 1.1400000000000001). */
export function keypadValue(amount: string): number {
  const n = Number(amount || 0);
  return Number.isFinite(n) ? n : 0;
}
