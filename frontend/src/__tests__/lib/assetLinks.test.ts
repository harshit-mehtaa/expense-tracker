import { describe, it, expect } from 'vitest';
import { assetLinkId, assetLinkLabel, assetLinkOf, holdingName } from '@/lib/assetLinks';

describe('assetLinks', () => {
  it('finds the holding a row pays into, or none', () => {
    expect(assetLinkOf({})).toBeNull();
    expect(assetLinkId({ investmentId: null })).toBeNull();
    expect(assetLinkOf({ recurringDepositId: 'rd-1' })).toBe('RECURRING_DEPOSIT');
    expect(assetLinkId({ realEstateId: 're-1' })).toBe('re-1');
  });

  it.each([
    [{ investment: { name: 'Nifty ETF' } }, 'Nifty ETF'],
    [{ fixedDeposit: { bankName: 'HDFC Bank' } }, 'HDFC Bank'],
    [{ recurringDeposit: { bankName: 'SBI' } }, 'SBI'],
    [{ goldHolding: { type: 'SGB', description: 'Series IV' } }, 'Series IV'],
    [{ goldHolding: { type: 'SGB', description: null } }, 'Sovereign gold bond'],
    [{ goldHolding: { type: 'NEW_KIND' } }, 'NEW_KIND'],
    [{ realEstate: { propertyName: 'Pune flat' } }, 'Pune flat'],
    [{}, undefined],
  ])('names the holding from %j', (raw, name) => {
    expect(holdingName(raw)).toBe(name);
  });

  it('labels a linked row by its kind, with the holding\'s name when known', () => {
    expect(assetLinkLabel({ goldHoldingId: 'g-1', holdingName: 'Gold ETF' })).toBe('Gold · Gold ETF');
    expect(assetLinkLabel({ fixedDepositId: 'fd-1' })).toBe('Fixed deposit');
    expect(assetLinkLabel({})).toBeNull();
  });
});
