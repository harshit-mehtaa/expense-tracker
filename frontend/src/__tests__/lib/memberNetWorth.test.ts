import { describe, it, expect } from 'vitest';
import { netWorthLines } from '@/lib/memberNetWorth';

describe('netWorthLines', () => {
  it('is empty before the statement loads', () => {
    expect(netWorthLines(undefined)).toEqual([]);
  });

  it('labels every item the statement lists, assets first, then what is owed as negatives', () => {
    const lines = netWorthLines({
      bankAccounts: [{ bankName: 'SBI', accountNumberLast4: '1188', accountType: 'SAVINGS', currentBalance: 312940 }],
      fdItems: [{ bankName: 'HDFC', amount: 750000 }],
      rdItems: [{ bankName: 'SBI', amount: 70000 }],
      investmentItems: [{ name: 'Mid cap fund', currentValue: 1124610 }],
      goldItems: [{ type: 'PHYSICAL', description: 'Wedding jewellery', currentValue: 2107560 }, { type: 'DIGITAL', description: null, currentValue: 90324 }],
      realEstateItems: [{ propertyName: 'Flat 1502', currentValue: 7400000, sharePercent: 50 }],
      otherAssetItems: [{ name: 'Electric scooter', currentValue: 72000 }],
      creditCardAccounts: [{ bankName: 'Axis', accountNumberLast4: '5519', currentBalance: -18460 }],
      liabilities: { HOME: 1910000 },
    });
    expect(lines.map((l) => [l.label, l.amount])).toEqual([
      ['SBI ··1188', 312940],
      ['HDFC FD', 750000],
      ['SBI RD', 70000],
      ['Mid cap fund', 1124610],
      ['Wedding jewellery', 2107560],
      ['Digital gold', 90324],
      ['Flat 1502 · your 50%', 7400000],
      ['Electric scooter', 72000],
      ['Axis card ··5519', -18460],
      ['Home loan', -1910000],
    ]);
  });

  it('names a wholly owned property plainly, and skips zero lines', () => {
    const lines = netWorthLines({
      realEstateItems: [{ propertyName: 'Plot', currentValue: 500000, sharePercent: 100 }],
      bankAccounts: [{ bankName: 'Empty', currentBalance: '0.00' }],
      liabilities: {},
    });
    expect(lines.map((l) => l.label)).toEqual(['Plot']);
  });

  it('reads Decimal strings as numbers', () => {
    expect(netWorthLines({ bankAccounts: [{ bankName: 'HDFC', currentBalance: '125000.50' }] })[0].amount).toBe(125000.5);
  });
});
