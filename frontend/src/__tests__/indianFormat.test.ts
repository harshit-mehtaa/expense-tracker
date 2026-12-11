import { describe, it, expect, afterEach } from 'vitest';
import {
  formatINR, formatINRShort, formatINRWhole, formatINRHeadline, parseINR, roundINR,
  setAmountsHidden, amountsHidden, unmasked, HIDDEN_AMOUNT,
} from '../lib/indianFormat';

describe('formatINR', () => {
  it('formats thousands correctly', () => {
    expect(formatINR(1000)).toBe('₹1,000.00');
  });

  it('formats lakhs with Indian grouping (2-2-3)', () => {
    expect(formatINR(100000)).toBe('₹1,00,000.00');
    expect(formatINR(1234567)).toBe('₹12,34,567.00');
    expect(formatINR(12345678)).toBe('₹1,23,45,678.00');
  });

  it('formats amounts under 1000', () => {
    expect(formatINR(999)).toBe('₹999.00');
    expect(formatINR(0)).toBe('₹0.00');
  });

  it('handles negative amounts', () => {
    expect(formatINR(-1234567)).toBe('-₹12,34,567.00');
  });

  it('shows 2 decimal places for amounts with paise', () => {
    expect(formatINR(1234.56)).toBe('₹1,234.56');
    expect(formatINR(100000.50)).toBe('₹1,00,000.50');
  });

  it('always shows 2 decimal places for whole amounts', () => {
    expect(formatINR(1234.00)).toBe('₹1,234.00');
    expect(formatINR(100000.00)).toBe('₹1,00,000.00');
  });

  it('handles very large amounts (crores)', () => {
    expect(formatINR(10000000)).toBe('₹1,00,00,000.00');
    expect(formatINR(123456789)).toBe('₹12,34,56,789.00');
  });
});

describe('formatINRShort', () => {
  it('formats amounts under 1 lakh as full INR with 2dp', () => {
    expect(formatINRShort(99999)).toBe('₹99,999.00');
    expect(formatINRShort(1000)).toBe('₹1,000.00');
  });

  it('formats lakhs with 2 decimal places', () => {
    expect(formatINRShort(100000)).toBe('₹1.00L');
    expect(formatINRShort(150000)).toBe('₹1.50L');
    expect(formatINRShort(1234567)).toBe('₹12.35L');
    expect(formatINRShort(9900000)).toBe('₹99.00L');
  });

  it('formats crores with 2 decimal places', () => {
    expect(formatINRShort(10000000)).toBe('₹1.00Cr');
    expect(formatINRShort(34567890)).toBe('₹3.46Cr');
    expect(formatINRShort(100000000)).toBe('₹10.00Cr');
  });

  it('handles negative amounts', () => {
    expect(formatINRShort(-1500000)).toBe('-₹15.00L');
    expect(formatINRShort(-10000000)).toBe('-₹1.00Cr');
  });

  it('formats zero', () => {
    expect(formatINRShort(0)).toBe('₹0.00');
  });

  it('lakh/crore boundary is exactly at 1 crore', () => {
    expect(formatINRShort(9999999)).toBe('₹100.00L'); // just under 1 crore — shows as lakhs
    expect(formatINRShort(10000000)).toBe('₹1.00Cr'); // exactly 1 crore
  });
});

describe('formatINRHeadline', () => {
  it('drops paise below a lakh and uses shorthand above', () => {
    expect(formatINRHeadline(41360.75)).toBe('₹41,361');
    expect(formatINRHeadline(0)).toBe('₹0');
    expect(formatINRHeadline(-0.2)).toBe('₹0');
    expect(formatINRHeadline(-649)).toBe('-₹649');
    expect(formatINRHeadline(2940000)).toBe('₹29.40L');
  });
});

describe('formatINRWhole', () => {
  it('groups whole rupees the Indian way and rounds paise', () => {
    expect(formatINRWhole(12438560.4)).toBe('1,24,38,560');
    expect(formatINRWhole(999.5)).toBe('1,000');
    expect(formatINRWhole(-38200)).toBe('-38,200');
    expect(formatINRWhole(0)).toBe('0');
  });
});

describe('parseINR', () => {
  it('parses Indian formatted strings back to numbers', () => {
    expect(parseINR('₹12,34,567')).toBe(1234567);
    expect(parseINR('1,00,000')).toBe(100000);
    expect(parseINR('₹1,234.56')).toBe(1234.56);
  });

  it('handles plain numbers', () => {
    expect(parseINR('12345')).toBe(12345);
    expect(parseINR('0')).toBe(0);
  });

  it('throws when input cannot be parsed as a number', () => {
    expect(() => parseINR('not-a-number')).toThrow('Cannot parse "not-a-number" as INR amount');
    expect(() => parseINR('abc')).toThrow();
  });
});

describe('roundINR', () => {
  it('rounds to 2 decimal places (paise precision)', () => {
    expect(roundINR(10.005)).toBe(10.01);
    expect(roundINR(10.004)).toBe(10);
    expect(roundINR(100.999)).toBe(101);
  });

  it('handles zero and whole numbers', () => {
    expect(roundINR(0)).toBe(0);
    expect(roundINR(1000)).toBe(1000);
  });

  it('handles negative amounts', () => {
    // Math.round rounds towards +infinity, so -10.001 rounds to -10 (not -10.01)
    expect(roundINR(-10.001)).toBe(-10);
    expect(roundINR(-10.006)).toBe(-10.01);
    expect(roundINR(-10.999)).toBe(-11);
  });
});

// Hide amounts (the page header's eye): every displayed figure masks, nothing else changes.
describe('hidden amounts', () => {
  afterEach(() => setAmountsHidden(false));

  it('masks every display formatter while hidden, and only then', () => {
    expect(amountsHidden()).toBe(false);
    setAmountsHidden(true);
    expect(amountsHidden()).toBe(true);
    expect(formatINR(1234.5)).toBe('₹ ••••');
    expect(formatINRShort(2500000)).toBe('₹ ••••');
    expect(formatINRHeadline(41360)).toBe('₹ ••••');
    expect(HIDDEN_AMOUNT).toBe('••••');
    // Whole has no ₹: callers set the glyph themselves, so it masks the digits only.
    expect(formatINRWhole(124385)).toBe('••••');
    setAmountsHidden(false);
    expect(formatINR(1234.5)).toBe('₹1,234.50');
  });

  it('keeps an unmasked path for files that leave the screen (calendar, CSV)', () => {
    setAmountsHidden(true);
    expect(unmasked.formatINR(1234.5)).toBe('₹1,234.50');
    expect(unmasked.formatINRWhole(124385)).toBe('1,24,385');
    expect(unmasked.formatINRShort(2500000)).toBe('₹25.00L');
    expect(unmasked.formatINRHeadline(41360)).toBe('₹41,360');
  });

  it('never masks parsing or rounding, which feed form inputs and maths', () => {
    setAmountsHidden(true);
    expect(parseINR('₹1,234.50')).toBe(1234.5);
    expect(roundINR(10.006)).toBe(10.01);
  });
});
