import { describe, it, expect } from 'vitest';
import { parseQuickAdd, quickAddHref, draftFromParams } from '@/lib/quickAdd';

describe('parseQuickAdd', () => {
  it.each([
    ['450 swiggy dinner', { amount: '450', description: 'swiggy dinner', type: 'EXPENSE' }],
    ['swiggy dinner 450', { amount: '450', description: 'swiggy dinner', type: 'EXPENSE' }],
    ['₹1,284.50 Swiggy Instamart', { amount: '1284.50', description: 'Swiggy Instamart', type: 'EXPENSE' }],
    ['₹ 1,28,450 rent', { amount: '128450', description: 'rent', type: 'EXPENSE' }],
    ['  99.9   chai  ', { amount: '99.9', description: 'chai', type: 'EXPENSE' }],
    ['+45000 freelance acme', { amount: '45000', description: 'freelance acme', type: 'INCOME' }],
    ['+ salary 1,20,000', { amount: '120000', description: 'salary', type: 'INCOME' }],
  ])('%s', (input, expected) => {
    expect(parseQuickAdd(input)).toEqual(expected);
  });

  it.each([
    [''],
    ['swiggy'], // no amount
    ['450'], // no description
    ['+450'], // no description
    ['450 500'], // description has no letters
    ['0 nothing'], // zero
    ['0.00 nothing'],
    ['12.345 too precise'],
    ['1,2 bad grouping'],
    ['1234567890 too big'], // over 9 integer digits
    ['recharge 9876543210'], // a phone number, not ₹987 crore
    ['1,00,00,00,000 huge'], // over 9 digits once the commas go
    ['swiggy 12,50'], // European decimal comma: not ₹1250
    ['2 pizzas 450'], // a number at both ends is ambiguous
    ['dinner 450 swiggy'], // amount in the middle: a search, not an entry
    ['-450 refund'], // a sign other than + is not understood
  ])('rejects %j', (input) => {
    expect(parseQuickAdd(input)).toBeNull();
  });
});

describe('quickAddHref', () => {
  it('deep-links the Add form with the draft', () => {
    const href = quickAddHref({ amount: '1284.50', description: 'Swiggy & co', type: 'EXPENSE' });
    const u = new URL(href, 'http://x');
    expect(u.pathname).toBe('/transactions');
    expect(Object.fromEntries(u.searchParams)).toEqual({ add: '1', amount: '1284.50', description: 'Swiggy & co', type: 'EXPENSE' });
  });
});

describe('draftFromParams', () => {
  it('reads a well-formed draft', () => {
    expect(draftFromParams(new URLSearchParams('amount=450&description=%20swiggy%20&type=INCOME')))
      .toEqual({ amount: '450', description: 'swiggy', type: 'INCOME' });
    // Normalised, so the number input can show it.
    expect(draftFromParams(new URLSearchParams('amount=1%2C28%2C450')).amount).toBe('128450');
  });
  it('drops malformed fields and caps the description', () => {
    const d = draftFromParams(new URLSearchParams(`amount=abc&type=TRANSFER&description=${'x'.repeat(600)}`));
    expect(d).toEqual({ description: 'x'.repeat(500) });
  });
  it('is empty when nothing is given', () => {
    expect(draftFromParams(new URLSearchParams(''))).toEqual({});
  });
});
