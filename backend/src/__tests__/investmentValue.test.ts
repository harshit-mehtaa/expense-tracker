import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../config/prisma', () => {
  const mock = { transaction: { findMany: vi.fn() }, sIPTransaction: { findMany: vi.fn() } };
  return { default: mock, prisma: mock };
});

import prisma from '../config/prisma';
import { holdingPosition, sumDebits, unitlessSipDebits } from '../utils/investmentValue';

const findMany = (prisma as any).transaction.findMany as ReturnType<typeof vi.fn>;
const buyRows = (prisma as any).sIPTransaction.findMany as ReturnType<typeof vi.fn>;
beforeEach(() => { findMany.mockReset(); buyRows.mockReset(); buyRows.mockResolvedValue([]); });

const d = (iso: string) => new Date(iso);
const sipFund = { unitsOrQuantity: 0, purchasePricePerUnit: 0, currentPricePerUnit: 0, currency: 'INR' };

describe('holdingPosition', () => {
  it('values a holding as recorded: units at the buy and current prices', () => {
    expect(holdingPosition({ unitsOrQuantity: '10', purchasePricePerUnit: 100, currentPricePerUnit: 120, currency: 'INR' }, {}))
      .toEqual({ units: 10, invested: 1000, price: 120, current: 1200 });
  });

  it('converts at the purchase rate for invested and today\'s rate for current', () => {
    expect(holdingPosition({ unitsOrQuantity: 2, purchasePricePerUnit: 100, currentPricePerUnit: 100, currency: 'EUR' }, { USD: 83.5 }).current).toBe(200);
    expect(holdingPosition(
      { unitsOrQuantity: 2, purchasePricePerUnit: 100, purchaseExchangeRate: 80, currentPricePerUnit: 110, currency: 'USD' },
      { USD: 85 },
    )).toEqual({ units: 2, invested: 16000, price: 110, current: 18700 });
    // No purchase rate on file: today's rate for both, and an unknown currency at 1.
    expect(holdingPosition({ unitsOrQuantity: 1, purchasePricePerUnit: 10, currentPricePerUnit: 10, currency: 'EUR' }, {}).invested).toBe(10);
  });

  it('fills a SIP-created fund from its rows, priced at the latest NAV when none is on file', () => {
    const pos = holdingPosition({
      ...sipFund,
      sipTransactions: [
        { units: '20', nav: '52', amount: 1040, type: 'BUY', date: d('2026-06-05') },
        { units: '19.2308', nav: '50', amount: 961.54, type: 'BUY', date: d('2026-05-05') },
        { units: 0, nav: 0, amount: 30, type: 'DIVIDEND', date: d('2026-07-01') },
      ],
    }, {});
    expect(pos.units).toBeCloseTo(39.2308, 4);
    expect(pos.invested).toBeCloseTo(2001.54, 2);
    expect(pos.price).toBe(52); // June's NAV, the latest, though listed first
    expect(pos.current).toBeCloseTo(39.2308 * 52, 2);
  });

  it('prefers a price on file over the NAV of the rows', () => {
    const pos = holdingPosition({
      ...sipFund, currentPricePerUnit: 60,
      sipTransactions: [{ units: 10, nav: 50, amount: 500, type: 'BUY', date: d('2026-05-05') }],
    }, {});
    expect(pos).toEqual({ units: 10, invested: 500, price: 60, current: 600 });
  });

  it('takes a sale out at average cost', () => {
    const pos = holdingPosition({
      unitsOrQuantity: 10, purchasePricePerUnit: 100, currentPricePerUnit: 0, currency: 'INR',
      sipTransactions: [
        { units: 10, nav: 120, amount: 1200, type: 'BUY', date: d('2026-05-05') },
        { units: 5, nav: 130, amount: 650, type: 'SELL', date: d('2026-06-05') },
      ],
    }, {});
    // 20 units cost 2200 (110 each); selling 5 removes 550.
    expect(pos).toEqual({ units: 15, invested: 1650, price: 130, current: 1950 });
  });

  it('never goes below zero units when more is sold than recorded', () => {
    const pos = holdingPosition({
      ...sipFund,
      sipTransactions: [{ units: 5, nav: 10, amount: 50, type: 'SELL', date: d('2026-06-05') }],
    }, {});
    expect(pos).toEqual({ units: 0, invested: 0, price: 10, current: 0 });
  });

  it('counts unitised-nowhere SIP debits as invested, with no value until a price and units exist', () => {
    expect(holdingPosition(sipFund, {}, 5000)).toEqual({ units: 0, invested: 5000, price: null, current: null });
  });

  it('has no value when it holds units but no price is known anywhere', () => {
    expect(holdingPosition({ ...sipFund, unitsOrQuantity: 3 }, {}).current).toBeNull();
  });

  it('is simply zero when it holds and cost nothing', () => {
    expect(holdingPosition(sipFund, {})).toEqual({ units: 0, invested: 0, price: null, current: 0 });
  });
});

describe('unitlessSipDebits', () => {
  it('groups SIP debits that carry no units by their fund', async () => {
    findMany.mockResolvedValue([
      { amount: '1000', date: d('2026-05-05'), sip: { investmentId: 'i1' } },
      { amount: 500, date: d('2026-06-05'), sip: { investmentId: 'i1' } },
      { amount: 200, date: d('2026-06-07'), sip: { investmentId: 'i2' } },
    ]);
    const out = await unitlessSipDebits(['i1', 'i2']);
    expect(sumDebits(out.get('i1'))).toBe(1500);
    expect(out.get('i2')).toEqual([{ amount: 200, date: d('2026-06-07') }]);
    expect(sumDebits(out.get('nope'))).toBe(0);
    expect(findMany.mock.calls[0][0].where).toEqual({
      deletedAt: null, type: 'EXPENSE', sipTransactionId: null, sip: { is: { investmentId: { in: ['i1', 'i2'] } } },
    });
  });

  it('skips a debit a SIP row on the same day and amount already counts, one row per debit', async () => {
    findMany.mockResolvedValue([
      { amount: '5000', date: d('2026-06-05T04:00:00Z'), sip: { investmentId: 'i1' } },
      { amount: 5000, date: d('2026-06-05T08:00:00Z'), sip: { investmentId: 'i1' } }, // a second debit that day
      { amount: 5000, date: d('2026-07-05T04:00:00Z'), sip: { investmentId: 'i1' } },
    ]);
    buyRows.mockResolvedValue([{ investmentId: 'i1', date: d('2026-06-05T00:00:00Z'), amount: '5000.00' }]);
    const out = await unitlessSipDebits(['i1']);
    // June's row claims one June debit; the other June debit and July's still count.
    expect(sumDebits(out.get('i1'))).toBe(10000);
    expect(buyRows.mock.calls[0][0].where).toEqual({ investmentId: { in: ['i1'] }, type: 'BUY' });
  });

  it('asks nothing for no investments', async () => {
    expect((await unitlessSipDebits([])).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });
});
