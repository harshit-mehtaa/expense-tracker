import { describe, it, expect, vi } from 'vitest';
import {
  fetchRecentTransactions, downloadTransactionsCsv, assignAccount, describeAssignResult,
  fetchTransactionSummary, fetchPayeeHistory, linkLoan, unlinkLoan, linkLoanBulk, describeLinkLoanResult,
  fetchBulkAssetLinkOptions, linkAssetBulk, describeLinkAssetResult, linkAdvanceTax, unlinkAdvanceTax, unmarkTransferLink,
} from '@/api/transactions';
import * as download from '@/lib/download';
import { capture } from './captureRequest';

describe('fetchRecentTransactions', () => {
  it('asks for the newest rows of one FY and one member', async () => {
    const c = capture('get', '/transactions', { data: [] });
    await fetchRecentTransactions('2026-27', 'user-2', 4);
    expect(c.seen?.params.get('fy')).toBe('2026-27');
    expect(c.seen?.params.get('limit')).toBe('4');
    expect(c.seen?.params.get('targetUserId')).toBe('user-2');
  });

  it('omits targetUserId for the whole family and defaults the limit', async () => {
    const c = capture('get', '/transactions', { data: [] });
    await fetchRecentTransactions('2026-27');
    expect(c.seen?.params.has('targetUserId')).toBe(false);
    expect(c.seen?.params.get('limit')).toBe('6');
  });

  it('flattens the joins and parses Decimal-string amounts', async () => {
    capture('get', '/transactions', {
      data: [
        { id: 't1', description: 'Swiggy', amount: '1284.50', type: 'EXPENSE', date: '2026-12-10', paymentMode: 'UPI',
          category: { name: 'Groceries', color: '#c2410c' }, bankAccount: { bankName: 'HDFC', accountNumberLast4: '4021' },
          user: { name: 'Ananya', colorTag: '#0369a1' } },
        { id: 't2', description: 'Cash', amount: 100, type: 'INCOME', date: '2026-12-09',
          category: null, bankAccount: { bankName: 'SBI', accountNumberLast4: null }, user: null },
        { id: 't3', description: 'Bare', amount: 5, type: 'TRANSFER', date: '2026-12-08' },
        { id: 't4', description: 'To savings', amount: 50, type: 'EXPENSE', date: '2026-12-07', transferPairId: 'p-1' },
      ],
    });
    const rows = await fetchRecentTransactions('2026-27');
    expect(rows[0]).toEqual({ id: 't1', description: 'Swiggy', amount: 1284.5, type: 'EXPENSE', date: '2026-12-10',
      categoryName: 'Groceries', categoryColor: '#c2410c', accountLabel: 'HDFC ··4021', memberName: 'Ananya',
      memberColor: '#0369a1', paymentMode: 'UPI', isTransfer: false });
    expect(rows[1]).toMatchObject({ categoryName: undefined, categoryColor: null, accountLabel: 'SBI', memberName: undefined,
      memberColor: null, paymentMode: null, isTransfer: false });
    expect(rows[2]).toMatchObject({ accountLabel: undefined, isTransfer: true });
    // An expense leg of a move between own accounts is a transfer too.
    expect(rows[3].isTransfer).toBe(true);
  });

  it('copes with a missing data array', async () => {
    capture('get', '/transactions', {});
    expect(await fetchRecentTransactions('2026-27')).toEqual([]);
  });

  it('derives link and transfer badges matching Transactions.tsx categoryPill', async () => {
    capture('get', '/transactions', {
      data: [
        { id: 'cc', description: 'HDFC Card', amount: 15000, type: 'EXPENSE', date: '2026-12-10', transferPairId: 'p1', isCreditCardBillPayment: true },
        { id: 'atm', description: 'ATM', amount: 5000, type: 'EXPENSE', date: '2026-12-10', transferPairId: 'p2', transferCounterpartyAccount: { accountType: 'CASH' } },
        { id: 'ref', description: 'Refund', amount: 500, type: 'INCOME', date: '2026-12-10', refundForTransactionId: 'orig' },
        { id: 'sip', description: 'Nifty SIP', amount: 10000, type: 'EXPENSE', date: '2026-12-10', sipId: 's1', sip: { fundName: 'UTI Nifty 50' } },
        { id: 'pol', description: 'LIC', amount: 12000, type: 'EXPENSE', date: '2026-12-10', insurancePolicyId: 'pol1', insurancePolicy: { policyName: 'Term Plan' } },
        { id: 'emi', description: 'Home EMI', amount: 40000, type: 'EXPENSE', date: '2026-12-10', loanId: 'l1', loan: { lenderName: 'HDFC' } },
        { id: 'adv', description: 'ITNS 280', amount: 24000, type: 'EXPENSE', date: '2026-12-10', advanceTaxFy: '2026-27' },
        { id: 'fd', description: 'SBI FD', amount: 100000, type: 'EXPENSE', date: '2026-12-10', fixedDepositId: 'fd1', fixedDeposit: { bankName: 'SBI' } },
      ],
    });
    const rows = await fetchRecentTransactions('2026-27');
    expect(rows.map((r) => [r.id, r.badge])).toEqual([
      ['cc', { label: 'CC Bill Payment Debit', tone: 'muted' }],
      ['atm', { label: 'Cash Withdrawal', tone: 'success' }],
      ['ref', { label: 'Refund', tone: 'caution' }],
      ['sip', { label: 'SIP · UTI Nifty 50', tone: 'success' }],
      ['pol', { label: 'Policy · Term Plan', tone: 'cyan' }],
      ['emi', { label: 'EMI · HDFC', tone: 'violet' }],
      ['adv', { label: 'Advance tax · FY 2026-27', tone: 'violet' }],
      ['fd', { label: 'Fixed deposit · SBI', tone: 'success' }],
    ]);
  });
});

describe('downloadTransactionsCsv', () => {
  it('asks for one FY and member and saves it as transactions-<fy>.csv', async () => {
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
    const c = capture('get', '/transactions/export', {});
    await downloadTransactionsCsv('2026-27', 'user-2');
    expect(c.seen?.params.get('fy')).toBe('2026-27');
    expect(c.seen?.params.get('targetUserId')).toBe('user-2');
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'transactions-2026-27.csv');
    save.mockRestore();
  });

  it('omits targetUserId for the whole scope', async () => {
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
    const c = capture('get', '/transactions/export', {});
    await downloadTransactionsCsv('2026-27');
    expect(c.seen?.params.has('targetUserId')).toBe(false);
    save.mockRestore();
  });
});

describe('assignAccount', () => {
  it('posts the ids and the account, and returns the counts', async () => {
    const result = { assigned: 2, supersededByAnchor: 0, skipped: { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 0 } };
    const c = capture('post', '/transactions/bulk/assign-account', { data: result });
    await expect(assignAccount(['t1', 't2'], 'acc-1')).resolves.toEqual(result);
    expect(c.seen?.body).toEqual({ ids: ['t1', 't2'], bankAccountId: 'acc-1' });
  });
});

describe('describeAssignResult', () => {
  const none = { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 0 };

  it('is a plain success when every row moved', () => {
    expect(describeAssignResult({ assigned: 1, supersededByAnchor: 0, skipped: none }, 'HDFC'))
      .toEqual({ title: 'Set 1 transaction to HDFC', description: undefined, variant: 'success' });
  });

  it('explains rows the opening balance already includes', () => {
    const d = describeAssignResult({ assigned: 3, supersededByAnchor: 2, skipped: none }, 'HDFC');
    expect(d.title).toBe('Set 3 transactions to HDFC');
    expect(d.variant).toBe('success');
    expect(d.description).toBe('2 rows are dated on or before its opening balance, which already includes them.');
  });

  it('says when the account kept the statement balance the user entered', () => {
    const d = describeAssignResult({
      assigned: 2, supersededByAnchor: 0, skipped: none,
      statementBalancesKept: [{ bankName: 'HDFC', statementBalance: 900, statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance: 850 }],
    }, 'HDFC');
    expect(d.description).toBe(
      'HDFC still shows the ₹900.00 you entered for 30/11/2026; its opening balance was adjusted instead. Balance now ₹850.00.',
    );
  });

  it('gives every reason a row was skipped, singular and plural', () => {
    const d = describeAssignResult({
      assigned: 0, supersededByAnchor: 1,
      skipped: { alreadyLinked: 2, linked: 1, otherOwner: 1, notFound: 2 },
    }, 'HDFC');
    expect(d.variant).toBe('warning');
    expect(d.title).toBe('Set 0 transactions to HDFC · skipped 6');
    expect(d.description).toBe(
      '1 row is dated on or before its opening balance, which already includes them. '
      + 'Skipped: 2 already have an account; 1 is a transfer or SIP row; 1 belongs to another member; 2 no longer exist.',
    );
  });

  it('uses the other forms too', () => {
    const d = describeAssignResult({
      assigned: 1, supersededByAnchor: 0,
      skipped: { alreadyLinked: 1, linked: 2, otherOwner: 2, notFound: 1 },
    }, 'HDFC');
    expect(d.description).toBe(
      'Skipped: 1 already has an account; 2 are transfer or SIP rows; 2 belong to another member; 1 no longer exists.',
    );
  });
});

describe('describeAssignResult — duplicates', () => {
  it('names rows the account already holds, and counts them as skipped', () => {
    const d = describeAssignResult({
      assigned: 1, supersededByAnchor: 0,
      skipped: { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 0, duplicate: 2 },
    }, 'HDFC');
    expect(d.title).toBe('Set 1 transaction to HDFC · skipped 2');
    expect(d.description).toBe('Skipped: 2 are already in that account (imported there too).');
  });

  it('uses the singular for one', () => {
    const d = describeAssignResult({
      assigned: 0, supersededByAnchor: 0,
      skipped: { alreadyLinked: 0, linked: 0, otherOwner: 0, notFound: 0, duplicate: 1 },
    }, 'HDFC');
    expect(d.description).toBe('Skipped: 1 is already in that account (imported there too).');
  });
});

describe('fetchTransactionSummary', () => {
  it('sends the list\'s params and returns the totals', async () => {
    const summary = { count: 2, spent: 10, received: 0, byDay: [] };
    const c = capture('get', '/transactions/summary', { data: summary });
    expect(await fetchTransactionSummary({ fy: '2026-27', type: 'EXPENSE', targetUserId: 'user-2' })).toEqual(summary);
    expect(c.seen?.params.get('fy')).toBe('2026-27');
    expect(c.seen?.params.get('type')).toBe('EXPENSE');
    expect(c.seen?.params.get('targetUserId')).toBe('user-2');
  });
});

describe('fetchPayeeHistory', () => {
  it('asks for one transaction\'s history', async () => {
    const history = { merchant: 'swiggy', thisFY: 1, last6Months: [], monthsSeen: 1, recent: [] };
    const c = capture('get', '/transactions/t%2F1/payee-history', { data: history });
    expect(await fetchPayeeHistory('t/1')).toEqual(history);
    expect(c.seen?.method).toBe('GET');
  });
});

describe('loan links', () => {
  it('links one row: PUT with the loan id', async () => {
    const c = capture('put', '/transactions/t1/loan-link', { data: { id: 't1', loanId: 'loan-1' } });
    await expect(linkLoan('t1', 'loan-1')).resolves.toEqual({ id: 't1', loanId: 'loan-1' });
    expect(c.seen?.body).toEqual({ loanId: 'loan-1' });
  });

  it('unlinks one row: DELETE', async () => {
    const c = capture('delete', '/transactions/t1/loan-link', { data: { id: 't1', loanId: null } });
    await expect(unlinkLoan('t1')).resolves.toEqual({ id: 't1', loanId: null });
    expect(c.seen?.method).toBe('DELETE');
  });

  it('links several rows: POST the ids and the loan, returns the counts', async () => {
    const result = { linked: 2, skipped: { notFound: 0, alreadyLinked: 0, notEligible: 0, prepayment: 0, linkedElsewhere: 0, loanNotOwned: 0 } };
    const c = capture('post', '/transactions/bulk/loan-link', { data: result });
    await expect(linkLoanBulk(['t1', 't2'], 'loan-1')).resolves.toEqual(result);
    expect(c.seen?.body).toEqual({ ids: ['t1', 't2'], loanId: 'loan-1' });
  });
});

describe('describeLinkLoanResult', () => {
  const none = { notFound: 0, alreadyLinked: 0, notEligible: 0, prepayment: 0, linkedElsewhere: 0, loanNotOwned: 0 };

  it('is a plain success when every row was linked', () => {
    expect(describeLinkLoanResult({ linked: 1, skipped: none }, 'HDFC Bank'))
      .toEqual({ title: 'Linked 1 transaction to HDFC Bank', description: undefined, variant: 'success' });
  });

  it('counts and explains every reason a row was skipped', () => {
    const d = describeLinkLoanResult({
      linked: 12, skipped: { notFound: 1, alreadyLinked: 2, notEligible: 1, prepayment: 1, linkedElsewhere: 1, loanNotOwned: 2 },
    }, 'HDFC Bank');
    expect(d.title).toBe('Linked 12 transactions to HDFC Bank · skipped 8');
    expect(d.variant).toBe('warning');
    expect(d.description).toBe(
      'Skipped: 2 are already linked to it; 1 is not a plain expense (income, a transfer, a SIP, a premium, a subscription or a refund); '
      + '1 pays a prepayment on another loan; 1 is linked to another loan (change those one at a time); 2 belong to a member who doesn\'t hold this loan; 1 no longer exists.',
    );
  });

  it('uses the plural forms', () => {
    const d = describeLinkLoanResult({
      linked: 0, skipped: { notFound: 2, alreadyLinked: 1, notEligible: 2, prepayment: 2, linkedElsewhere: 2, loanNotOwned: 1 },
    }, 'SBI');
    expect(d.description).toBe(
      'Skipped: 1 is already linked to it; 2 are not plain expenses (income, a transfer, a SIP, a premium, a subscription or a refund); '
      + '2 pay a prepayment on another loan; 2 are linked to another loan (change those one at a time); 1 belongs to a member who doesn\'t hold this loan; 2 no longer exist.',
    );
  });
});

describe('bulk asset links', () => {
  it('fetches scoped options with and without targetUserId', async () => {
    const empty = { INVESTMENT: [], FIXED_DEPOSIT: [], RECURRING_DEPOSIT: [], GOLD: [], REAL_ESTATE: [] };
    const c1 = capture('get', '/transactions/asset-link-options', { data: empty });
    await expect(fetchBulkAssetLinkOptions('user-2')).resolves.toEqual(empty);
    expect(c1.seen?.params.get('targetUserId')).toBe('user-2');

    const c2 = capture('get', '/transactions/asset-link-options', { data: empty });
    await expect(fetchBulkAssetLinkOptions()).resolves.toEqual(empty);
    expect(c2.seen?.params.has('targetUserId')).toBe(false);
  });

  it('links several rows: POST ids, kind and id', async () => {
    const result = { linked: 2, skipped: { notFound: 0, alreadyLinked: 0, notEligible: 0, notOwned: 0 } };
    const c = capture('post', '/transactions/bulk/asset-link', { data: result });
    await expect(linkAssetBulk(['t1', 't2'], 'FIXED_DEPOSIT', 'fd-1')).resolves.toEqual(result);
    expect(c.seen?.body).toEqual({ ids: ['t1', 't2'], kind: 'FIXED_DEPOSIT', id: 'fd-1' });
  });
});

describe('describeLinkAssetResult', () => {
  const none = { notFound: 0, alreadyLinked: 0, notEligible: 0, notOwned: 0 };

  it('is a plain success when every row was linked', () => {
    expect(describeLinkAssetResult({ linked: 1, skipped: none }, 'HDFC FD'))
      .toEqual({ title: 'Linked 1 transaction to HDFC FD', description: undefined, variant: 'success' });
  });

  it('counts and explains every skip reason (singular and plural)', () => {
    const d1 = describeLinkAssetResult({
      linked: 3, skipped: { notFound: 1, alreadyLinked: 2, notEligible: 1, notOwned: 2 },
    }, 'HDFC FD');
    expect(d1.title).toBe('Linked 3 transactions to HDFC FD · skipped 6');
    expect(d1.variant).toBe('warning');
    expect(d1.description).toBe(
      'Skipped: 2 are already linked to it; 1 is not a plain expense or income (a transfer, a SIP, a loan, a premium, a subscription or a refund); '
      + '2 belong to a member who doesn\'t hold this; 1 no longer exists.',
    );

    const d2 = describeLinkAssetResult({
      linked: 0, skipped: { notFound: 2, alreadyLinked: 1, notEligible: 2, notOwned: 1 },
    }, 'SBI RD');
    expect(d2.description).toBe(
      'Skipped: 1 is already linked to it; 2 are not plain expenses or income (a transfer, a SIP, a loan, a premium, a subscription or a refund); '
      + '1 belongs to a member who doesn\'t hold this; 2 no longer exist.',
    );
  });
});

describe('advance-tax link endpoints', () => {
  it('PUTs and DELETEs /transactions/:id/advance-tax-link', async () => {
    const put = capture('put', '/transactions/tx-9/advance-tax-link', { data: { id: 'tx-9', advanceTaxFy: '2026-27' } });
    await expect(linkAdvanceTax('tx-9', '2026-27')).resolves.toEqual({ id: 'tx-9', advanceTaxFy: '2026-27' });
    expect(put.seen?.body).toEqual({ fy: '2026-27' });

    const del = capture('delete', '/transactions/tx-9/advance-tax-link', { data: { id: 'tx-9', advanceTaxFy: null } });
    await expect(unlinkAdvanceTax('tx-9')).resolves.toEqual({ id: 'tx-9', advanceTaxFy: null });
    expect(del.seen).not.toBeNull();
  });
});

describe('one-sided transfer helpers & badges', () => {
  it('DELETEs /transactions/:id/transfer-link', async () => {
    const del = capture('delete', '/transactions/tx-9/transfer-link', { data: { id: 'tx-9', transferPairId: null, transferExternalAccount: null } });
    await expect(unmarkTransferLink('tx-9')).resolves.toEqual({ id: 'tx-9', transferPairId: null, transferExternalAccount: null });
    expect(del.seen?.method).toBe('DELETE');
  });

  it('labels one-sided transfers with external account name and avoids cash withdrawal/deposit mislabeling', async () => {
    capture('get', '/transactions', {
      data: [
        {
          id: 't-ext-out', description: 'To broker', amount: '5000', type: 'EXPENSE', date: '2026-12-10',
          transferPairId: 'p-1', isOneSidedTransfer: true, transferExternalAccount: 'Zerodha',
          bankAccount: { bankName: 'HDFC', accountNumberLast4: '4021', accountType: 'SAVINGS' },
        },
        {
          id: 't-ext-in', description: 'From foreign', amount: '8000', type: 'INCOME', date: '2026-12-09',
          transferPairId: 'p-2', isOneSidedTransfer: true, transferExternalAccount: 'Wise USD',
          bankAccount: { bankName: 'HDFC', accountNumberLast4: '4021', accountType: 'SAVINGS' },
        },
        {
          id: 't-cash-one-sided', description: 'Cash to external', amount: '1000', type: 'EXPENSE', date: '2026-12-08',
          transferPairId: 'p-3', isOneSidedTransfer: true, transferExternalAccount: null,
          bankAccount: { bankName: 'Cash', accountNumberLast4: null, accountType: 'CASH' },
        },
      ],
    });
    const rows = await fetchRecentTransactions('2026-27');
    expect(rows[0].badge).toEqual({ label: 'Transfer to Zerodha', tone: 'muted' });
    expect(rows[1].badge).toEqual({ label: 'Transfer from Wise USD', tone: 'muted' });
    expect(rows[2].badge).toEqual({ label: 'Transfer Debit', tone: 'muted' });
  });
});
