import { TransactionType } from '@prisma/client';
import prisma from '../config/prisma';
import { istDateKey } from './refundReporting';

/** The fields of an Investment (and its SIP rows) that decide what it holds and is worth. */
export interface HoldingInput {
  unitsOrQuantity: unknown;
  purchasePricePerUnit: unknown;
  purchaseExchangeRate?: unknown;
  currentPricePerUnit: unknown;
  currency: string;
  sipTransactions?: Array<{ units: unknown; nav: unknown; amount: unknown; type: string; date: Date }>;
}

export interface HoldingPosition {
  units: number;
  /** Rupees put in: the holding as first recorded, plus SIP purchases, plus SIP-linked
   *  bank debits that were never given units, less the cost of what was sold. */
  invested: number;
  /** The price used: the current price on file, else the latest NAV a SIP row carries. */
  price: number | null;
  /** Rupees it is worth, or null when no price is known yet (show "Add a price"). */
  current: number | null;
}

/**
 * A holding's position, shared by the Investments page, net worth and the Nominees tab
 * so no two of them can show one holding at two values. A currency with no rate on file
 * counts at 1, as net worth always has. A fund set up from a SIP starts with no units and no price, and
 * fills in through its SIP rows, so the rows count on top of what the holding was
 * created with; a SELL takes out its units at the average cost so far. Bank debits linked
 * to the SIP with no units recorded still count as money invested; they just add nothing
 * to the units. Until any price is known, the holding has no current value rather than
 * a value of zero, which would read as a 100% loss.
 */
export function holdingPosition(
  i: HoldingInput,
  rateMap: Record<string, number>,
  unitlessDebits = 0,
): HoldingPosition {
  const fx = i.currency === 'INR' ? 1 : (rateMap[i.currency] ?? 1);
  const buyFx = i.purchaseExchangeRate ? Number(i.purchaseExchangeRate) : fx;
  let units = Number(i.unitsOrQuantity);
  let invested = units * Number(i.purchasePricePerUnit) * buyFx;
  let latestNav: number | null = null;

  const rows = [...(i.sipTransactions ?? [])].sort((a, b) => a.date.getTime() - b.date.getTime());
  for (const t of rows) {
    const u = Number(t.units);
    if (t.type === 'BUY') {
      units += u;
      invested += Number(t.amount);
    } else if (t.type === 'SELL') {
      if (units > 0) invested -= (invested / units) * Math.min(u, units);
      units = Math.max(units - u, 0);
    }
    if (t.type !== 'DIVIDEND' && Number(t.nav) > 0) latestNav = Number(t.nav);
  }
  invested += unitlessDebits;

  const onFile = Number(i.currentPricePerUnit);
  const price = onFile > 0 ? onFile : latestNav;
  let current: number | null;
  if (units === 0) current = invested > 0 ? null : 0;
  else current = price === null ? null : units * price * fx;

  return { units, invested, price, current };
}

/**
 * SIP-linked bank debits with no units recorded, per investment: money that went into a
 * fund but was never unitised. With their dates, for XIRR.
 *
 * A debit that was never linked to its SIP row is skipped when the fund has a BUY row on
 * the same IST day for the same amount: that row already counts the instalment, and
 * counting the debit too would put the money in twice. Each row stands for one debit.
 */
export async function unitlessSipDebits(
  investmentIds: string[],
): Promise<Map<string, Array<{ amount: number; date: Date }>>> {
  const byInvestment = new Map<string, Array<{ amount: number; date: Date }>>();
  if (investmentIds.length === 0) return byInvestment;
  const rows = await prisma.transaction.findMany({
    where: {
      deletedAt: null,
      type: TransactionType.EXPENSE,
      sipTransactionId: null,
      sip: { is: { investmentId: { in: investmentIds } } },
    },
    select: { amount: true, date: true, sip: { select: { investmentId: true } } },
  });
  if (rows.length === 0) return byInvestment;

  const key = (investmentId: string, date: Date, amount: unknown) =>
    `${investmentId}|${istDateKey(date)}|${Number(amount).toFixed(2)}`;
  const buys = await prisma.sIPTransaction.findMany({
    where: { investmentId: { in: investmentIds }, type: 'BUY' },
    select: { investmentId: true, date: true, amount: true },
  });
  const unclaimed = new Map<string, number>();
  for (const b of buys) {
    const k = key(b.investmentId, b.date, b.amount);
    unclaimed.set(k, (unclaimed.get(k) ?? 0) + 1);
  }

  for (const r of rows) {
    const id = r.sip!.investmentId;
    const k = key(id, r.date, r.amount);
    const left = unclaimed.get(k) ?? 0;
    if (left > 0) { unclaimed.set(k, left - 1); continue; }
    const list = byInvestment.get(id) ?? [];
    list.push({ amount: Number(r.amount), date: r.date });
    byInvestment.set(id, list);
  }
  return byInvestment;
}

/** The total of `unitlessSipDebits` for one investment. */
export const sumDebits = (debits: Array<{ amount: number }> | undefined) =>
  (debits ?? []).reduce((s, d) => s + d.amount, 0);
