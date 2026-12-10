export interface BalanceWarningInput {
  accountType: string;
  currentBalance: number | string;
  openingBalanceDate?: string | null;
  hasImportedRows?: boolean;
  isCashAccount?: boolean;
}

export interface BalanceWarning {
  message: string;
  /** Whether the statement-balance form can fix it (no opening balance yet). */
  fixWithStatement: boolean;
}

/**
 * A balance that is probably wrong rather than merely surprising:
 * - imported rows but no opening balance: the figure is whatever the rows summed to from
 *   the balance the account happened to have, not something checked against a statement;
 * - a negative balance on anything but a credit card: savings, current, cash and the like
 *   rarely go below zero, and when they do it is usually a missing opening balance
 *   (an overdraft is the legitimate exception, hence "usually").
 */
export function balanceWarning(account: BalanceWarningInput): BalanceWarning | null {
  // The cash wallet has no statement, and its imported rows are the cash legs of ATM
  // withdrawals in a bank statement — there is nothing to tie it to.
  if (account.isCashAccount) return null;
  const anchored = Boolean(account.openingBalanceDate);
  const negative = account.accountType !== 'CREDIT_CARD' && Number(account.currentBalance) < 0;

  if (account.hasImportedRows && !anchored) {
    return {
      message: negative
        ? "This balance is below zero and isn't tied to a statement. A missing opening balance is the usual cause."
        : "This balance comes from imported transactions but isn't tied to a statement figure, so it may be off.",
      fixWithStatement: true,
    };
  }
  if (negative) {
    return {
      message: anchored
        ? 'This balance is below zero, which usually means the opening balance or its date is wrong.'
        : 'This balance is below zero, which usually means the opening balance is missing.',
      fixWithStatement: !anchored,
    };
  }
  return null;
}
