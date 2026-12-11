/**
 * What an investment is worth today in rupees: units at the current price, converted at
 * the rate on file. Shared by net worth and the Nominees tab so the two can never show
 * the same holding at two values. A currency with no rate on file counts at 1, as net
 * worth always has. Display-only arithmetic in numbers, like the rest of net worth.
 */
export function investmentCurrentValue(
  i: { unitsOrQuantity: unknown; currentPricePerUnit: unknown; currency: string },
  rateMap: Record<string, number>,
): number {
  const fx = i.currency === 'INR' ? 1 : (rateMap[i.currency] ?? 1);
  return Number(i.unitsOrQuantity) * Number(i.currentPricePerUnit) * fx;
}
