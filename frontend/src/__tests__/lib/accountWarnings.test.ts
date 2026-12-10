import { describe, it, expect } from 'vitest';
import { balanceWarning } from '@/lib/accountWarnings';

const base = { accountType: 'SAVINGS', currentBalance: 1000, openingBalanceDate: null, hasImportedRows: false };

describe('balanceWarning', () => {
  it('is quiet for a positive balance with no imports, and for an anchored import account', () => {
    expect(balanceWarning(base)).toBeNull();
    expect(balanceWarning({ ...base, hasImportedRows: true, openingBalanceDate: '2026-03-31T18:30:00.000Z' })).toBeNull();
  });

  it('flags imported rows with no opening balance, fixable from a statement', () => {
    expect(balanceWarning({ ...base, hasImportedRows: true })).toEqual({
      message: expect.stringMatching(/isn't tied to a statement figure/),
      fixWithStatement: true,
    });
  });

  it('says below zero when an unanchored import account is negative', () => {
    expect(balanceWarning({ ...base, hasImportedRows: true, currentBalance: '-11981818.31' })?.message)
      .toMatch(/below zero and isn't tied to a statement/);
  });

  it('flags a negative non-card balance: fixable from a statement without an opening balance, not with one', () => {
    expect(balanceWarning({ ...base, currentBalance: -5 })).toEqual({
      message: expect.stringMatching(/opening balance is missing/),
      fixWithStatement: true,
    });
    expect(balanceWarning({ ...base, currentBalance: -5, openingBalanceDate: '2026-03-31T18:30:00.000Z' })).toEqual({
      message: expect.stringMatching(/opening balance or its date is wrong/),
      fixWithStatement: false,
    });
  });

  it('never calls a credit card in debt wrong, but still flags an unanchored imported card', () => {
    expect(balanceWarning({ ...base, accountType: 'CREDIT_CARD', currentBalance: -40000 })).toBeNull();
    expect(balanceWarning({ ...base, accountType: 'CREDIT_CARD', currentBalance: -40000, hasImportedRows: true })?.message)
      .toMatch(/comes from imported transactions/);
  });

  it('never flags the cash wallet, whose imported rows are ATM cash legs', () => {
    expect(balanceWarning({ ...base, accountType: 'CASH', isCashAccount: true, hasImportedRows: true, currentBalance: -100 })).toBeNull();
  });

  it('flags a negative debit or prepaid card balance', () => {
    expect(balanceWarning({ ...base, accountType: 'DEBIT_CARD', currentBalance: -1 })).not.toBeNull();
  });
});
