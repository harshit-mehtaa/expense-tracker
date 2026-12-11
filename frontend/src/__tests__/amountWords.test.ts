import { describe, it, expect } from 'vitest';
import { amountInWords, formatKeypadAmount, keypadValue, pressKey } from '@/lib/amountWords';

describe('amountInWords', () => {
  it('reads rupees the Indian way, in lakh and crore', () => {
    expect(amountInWords('0')).toBe('');
    expect(amountInWords('7')).toBe('Seven rupees');
    expect(amountInWords('450')).toBe('Four hundred fifty rupees');
    expect(amountInWords('1284')).toBe('One thousand two hundred eighty-four rupees');
    expect(amountInWords('318000')).toBe('Three lakh eighteen thousand rupees');
    expect(amountInWords('40109882')).toBe('Four crore one lakh nine thousand eight hundred eighty-two rupees');
  });

  it('adds paise, a lone decimal digit being tens of paise', () => {
    expect(amountInWords('12.5')).toBe('Twelve rupees and fifty paise');
    expect(amountInWords('0.05')).toBe('Five paise');
    expect(amountInWords('3.')).toBe('Three rupees');
  });
});

describe('formatKeypadAmount', () => {
  it('groups the rupees in lakhs and keeps what was typed after the point', () => {
    expect(formatKeypadAmount('')).toBe('0');
    expect(formatKeypadAmount('1284')).toBe('1,284');
    expect(formatKeypadAmount('318000')).toBe('3,18,000');
    expect(formatKeypadAmount('12.')).toBe('12.');
    expect(formatKeypadAmount('12.5')).toBe('12.5');
  });
});

describe('pressKey', () => {
  it('appends digits, replacing a lone zero', () => {
    expect(pressKey('', '4')).toBe('4');
    expect(pressKey('0', '4')).toBe('4');
    expect(pressKey('45', '0')).toBe('450');
  });

  it('allows one point and at most two decimals', () => {
    expect(pressKey('', '.')).toBe('0.');
    expect(pressKey('1.5', '.')).toBe('1.5');
    expect(pressKey('1.50', '7')).toBe('1.50');
  });

  it('caps the rupees at nine digits, and deletes one character at a time', () => {
    expect(pressKey('123456789', '1')).toBe('123456789');
    expect(pressKey('450', 'del')).toBe('45');
    expect(pressKey('', 'del')).toBe('');
  });
});

describe('keypadValue', () => {
  it('reads the typed amount exactly, without float drift from adding paise', () => {
    expect(keypadValue('1.14')).toBe(1.14);
    expect(keypadValue('12345.67')).toBe(12345.67);
  });

  it('is 0 for nothing typed, a bare point, or a trailing point', () => {
    expect(keypadValue('')).toBe(0);
    expect(keypadValue('0.')).toBe(0);
    expect(keypadValue('12.')).toBe(12);
  });
});
