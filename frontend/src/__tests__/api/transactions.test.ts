import { describe, it, expect, vi } from 'vitest';
import { fetchRecentTransactions, downloadTransactionsCsv } from '@/api/transactions';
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
        { id: 't1', description: 'Swiggy', amount: '1284.50', type: 'EXPENSE', date: '2026-12-10',
          category: { name: 'Groceries' }, bankAccount: { bankName: 'HDFC', accountNumberLast4: '4021' }, user: { name: 'Ananya' } },
        { id: 't2', description: 'Cash', amount: 100, type: 'INCOME', date: '2026-12-09',
          category: null, bankAccount: { bankName: 'SBI', accountNumberLast4: null }, user: null },
        { id: 't3', description: 'Bare', amount: 5, type: 'TRANSFER', date: '2026-12-08' },
      ],
    });
    const rows = await fetchRecentTransactions('2026-27');
    expect(rows[0]).toEqual({ id: 't1', description: 'Swiggy', amount: 1284.5, type: 'EXPENSE', date: '2026-12-10',
      categoryName: 'Groceries', accountLabel: 'HDFC ··4021', memberName: 'Ananya' });
    expect(rows[1]).toMatchObject({ categoryName: undefined, accountLabel: 'SBI', memberName: undefined });
    expect(rows[2].accountLabel).toBeUndefined();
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
