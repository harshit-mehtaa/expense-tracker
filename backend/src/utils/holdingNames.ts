import { formatINR } from './indianFormat';

/**
 * How a holding a payment can be linked to is named on screen: a Reports "Linked payments"
 * row and the link picker use the same words. Money in `detail` is display text only.
 */

export const INVESTMENT_TYPE_LABELS: Record<string, string> = {
  STOCKS_INDIA: 'Indian stocks',
  STOCKS_FOREIGN: 'Foreign stocks',
  MUTUAL_FUND: 'Mutual fund',
  ELSS: 'ELSS',
  PPF: 'PPF',
  NPS: 'NPS',
  EPF: 'EPF',
  SGB: 'Sovereign gold bond',
  GOLD_ETF: 'Gold ETF',
  BONDS: 'Bonds',
  CRYPTO: 'Crypto',
  OTHER: 'Other',
};

export const GOLD_TYPE_LABELS: Record<string, string> = {
  PHYSICAL: 'Physical gold',
  SGB: 'Sovereign gold bond',
  GOLD_ETF: 'Gold ETF',
  DIGITAL: 'Digital gold',
};

export interface HoldingName { name: string; detail: string | null }

const label = (labels: Record<string, string>, value: string) => labels[value] ?? value;

export function investmentName(row: { name: string; type: string }): HoldingName {
  return { name: row.name, detail: label(INVESTMENT_TYPE_LABELS, row.type) };
}

export function fixedDepositName(row: { bankName: string; principalAmount: unknown }): HoldingName {
  return { name: row.bankName, detail: `${formatINR(Number(row.principalAmount))} deposit` };
}

export function recurringDepositName(row: { bankName: string; monthlyInstallment: unknown }): HoldingName {
  return { name: row.bankName, detail: `${formatINR(Number(row.monthlyInstallment))} a month` };
}

export function goldName(row: { type: string; description: string | null }): HoldingName {
  const type = label(GOLD_TYPE_LABELS, row.type);
  return row.description ? { name: row.description, detail: type } : { name: type, detail: null };
}

export function realEstateName(row: { propertyName: string; location: string }): HoldingName {
  return { name: row.propertyName, detail: row.location || null };
}
