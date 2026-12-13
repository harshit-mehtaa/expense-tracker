/**
 * The member Home's "My net worth" list: one line per thing the net-worth statement
 * (GET /reports/net-worth-statement) itemises, assets first, then what is owed as
 * negatives. The server has already scoped it to the member and weighted co-owned
 * property and loans by their share, so this only labels and orders.
 */

export interface NetWorthLine {
  key: string;
  label: string;
  /** Rupees; negative for what is owed. */
  amount: number;
}

export const LOAN_LABEL: Record<string, string> = {
  HOME: 'Home loan',
  AUTO: 'Car loan',
  PERSONAL: 'Personal loan',
  EDUCATION: 'Education loan',
  GOLD: 'Gold loan',
  LAP: 'Loan against property',
  BUSINESS: 'Business loan',
  OTHER: 'Other loan',
};

const GOLD_LABEL: Record<string, string> = {
  PHYSICAL: 'Gold',
  DIGITAL: 'Digital gold',
  SGB: 'Sovereign gold bond',
  GOLD_ETF: 'Gold ETF',
};

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const withLast4 = (name: string, last4: unknown) => (last4 ? `${name} ··${String(last4)}` : name);

/** Loosely typed on purpose: the statement's item lists are `any` in api/dashboard.ts. */
type Statement = Record<string, any> | undefined;

export function netWorthLines(statement: Statement): NetWorthLine[] {
  if (!statement) return [];
  const lines: NetWorthLine[] = [];
  const push = (key: string, label: string, amount: number) => {
    if (amount !== 0) lines.push({ key, label, amount });
  };
  const list = (k: string): Array<Record<string, unknown>> => (Array.isArray(statement[k]) ? statement[k] : []);

  list('bankAccounts').forEach((a, i) => push(`bank-${i}`, withLast4(String(a.bankName ?? 'Account'), a.accountNumberLast4), num(a.currentBalance)));
  list('fdItems').forEach((f, i) => push(`fd-${i}`, `${String(f.bankName ?? '')} FD`.trim(), num(f.amount)));
  list('rdItems').forEach((r, i) => push(`rd-${i}`, `${String(r.bankName ?? '')} RD`.trim(), num(r.amount)));
  list('investmentItems').forEach((v, i) => push(`inv-${i}`, String(v.name ?? 'Investment'), num(v.currentValue)));
  list('goldItems').forEach((g, i) => push(
    `gold-${i}`,
    (g.description as string | null) || GOLD_LABEL[String(g.type)] || 'Gold',
    num(g.currentValue),
  ));
  list('realEstateItems').forEach((p, i) => {
    const share = p.sharePercent === undefined || p.sharePercent === null ? 100 : num(p.sharePercent);
    const name = String(p.propertyName ?? 'Property');
    push(`property-${i}`, share > 0 && share < 100 ? `${name} · your ${Math.round(share)}%` : name, num(p.currentValue));
  });
  list('otherAssetItems').forEach((o, i) => push(`asset-${i}`, String(o.name ?? 'Asset'), num(o.currentValue)));

  // A card is owed only when its balance is below zero (the accounts form's convention);
  // one in credit is an asset, already counted in the server's total.
  list('creditCardAccounts').forEach((c, i) => {
    const bal = num(c.currentBalance);
    push(`card-${i}`, withLast4(`${String(c.bankName ?? '')} card`.trim(), c.accountNumberLast4), bal);
  });
  const liabilities = (statement.liabilities ?? {}) as Record<string, unknown>;
  Object.entries(liabilities).forEach(([type, amt]) => push(`loan-${type}`, LOAN_LABEL[type] ?? 'Loan', -Math.abs(num(amt))));

  return lines;
}
