import { describe, it, expect, vi } from 'vitest';
import {
  fetchRecentTransactions, downloadTransactionsCsv, assignAccount, describeAssignResult,
  fetchTransactionSummary, fetchPayeeHistory,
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
