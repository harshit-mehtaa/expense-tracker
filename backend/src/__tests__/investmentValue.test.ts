import { describe, it, expect } from 'vitest';
import { investmentCurrentValue } from '../utils/investmentValue';

describe('investmentCurrentValue', () => {
  it('is units times the current price for a rupee holding', () => {
    expect(investmentCurrentValue({ unitsOrQuantity: '10', currentPricePerUnit: '150.5', currency: 'INR' }, {})).toBe(1505);
  });

  it('converts a foreign holding at today\'s rate', () => {
    expect(investmentCurrentValue({ unitsOrQuantity: 2, currentPricePerUnit: 100, currency: 'USD' }, { USD: 83.5 })).toBe(16700);
  });

  it('counts a currency with no rate on file at 1, as net worth always has', () => {
    expect(investmentCurrentValue({ unitsOrQuantity: 2, currentPricePerUnit: 100, currency: 'EUR' }, { USD: 83.5 })).toBe(200);
  });
});
