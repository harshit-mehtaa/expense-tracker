import { describe, it, expect } from 'vitest';
import { server } from '../mswServer';
import { capture } from './captureRequest';
import {
  describeKeptBalances,
  fetchRecentImports,
  keptBalanceToast,
  previewStatementImport,
  undoImport,
  undoState,
  type ImportPreviewResult,
  type RecentImport,
} from '@/api/imports';
import { fetchLearnedCategories } from '@/api/learnedCategories';

const base: RecentImport = {
  id: 'imp-1', filename: 'hdfc.csv', bankName: 'HDFC', importedAt: '2026-12-01T10:00:00Z',
  importedCount: 4, undoneAt: null, memberName: 'Asha', activeCount: 4, linkedCount: 4,
};

describe('imports api', () => {
  it('lists recent imports', async () => {
    const c = capture('get', '/transactions/import/history', { data: [base] });
    server.use(c.handler);
    expect(await fetchRecentImports()).toEqual([base]);
    expect(c.seen?.method).toBe('GET');
  });

  it('undoes one import by id', async () => {
    const c = capture('post', '/transactions/import/imp-1/undo', { data: { removed: 4, partnersRemoved: 0 } });
    server.use(c.handler);
    expect(await undoImport('imp-1')).toEqual({ removed: 4, partnersRemoved: 0 });
    expect(c.seen?.method).toBe('POST');
  });

  it('fetches learned categories, for a family member when asked', async () => {
    const c = capture('get', '/category-rules/learned', { data: [] });
    server.use(c.handler);
    await fetchLearnedCategories();
    expect(c.seen?.params.get('targetUserId')).toBeNull();
    await fetchLearnedCategories('u2');
    expect(c.seen?.params.get('targetUserId')).toBe('u2');
  });

  it('previews a statement upload, forwarding targetUserId when provided', async () => {
    const preview: ImportPreviewResult = {
      bank: 'ICICI',
      total: 2,
      willImport: 1,
      duplicatesSkipped: 1,
      fuzzyDuplicatesSkipped: 0,
      cashLegsToCreate: 0,
      categorized: 1,
      rememberedCategories: 0,
      rememberedTags: 0,
      supersededByAnchorCount: 0,
      dateRange: { from: '2026-04-01T00:00:00.000Z', to: '2026-04-01T00:00:00.000Z' },
      statementEnd: '2026-04-01T00:00:00.000Z',
      parseErrors: [],
      warnings: [],
      rows: [],
      rowsTruncated: false,
    };
    const c = capture('post', '/transactions/import/preview', { data: preview });
    server.use(c.handler);

    const form = new FormData();
    form.append('file', new File(['date,amount\n'], 'icici.csv', { type: 'text/csv' }));
    expect(await previewStatementImport(form)).toEqual(preview);
    expect(c.seen?.method).toBe('POST');
    expect(c.seen?.params.get('targetUserId')).toBeNull();

    await previewStatementImport(form, 'u2');
    expect(c.seen?.params.get('targetUserId')).toBe('u2');
  });
});

describe('undoState', () => {
  it.each([
    [{ undoneAt: '2026-12-02T00:00:00Z' }, 'undone'],
    [{ importedCount: 0, linkedCount: 0, activeCount: 0 }, 'nothing'],
    [{ linkedCount: 0, activeCount: 0 }, 'legacy'],
    [{ activeCount: 0 }, 'empty'],
    [{}, 'undoable'],
  ] as const)('%o -> %s', (over, expected) => {
    expect(undoState({ ...base, ...over })).toBe(expected);
  });
});

describe('describeKeptBalances', () => {
  it('is null when no statement balance was kept, or the server is older', () => {
    expect(describeKeptBalances([])).toBeNull();
    expect(describeKeptBalances(undefined)).toBeNull();
  });

  it('names each account, the figure kept and the balance now', () => {
    expect(describeKeptBalances([
      { bankName: 'ICICI', statementBalance: '37177.13', statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance: '36000' },
      { bankName: 'Cash', statementBalance: 500, statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance: 500 },
    ])).toBe(
      'ICICI still shows the ₹37,177.13 you entered for 30/11/2026; its opening balance was adjusted instead. Balance now ₹36,000.00. '
      + 'Cash still shows the ₹500.00 you entered for 30/11/2026; its opening balance was adjusted instead. Balance now ₹500.00.',
    );
  });
  it('names an account once, with its balance from the last write, when several writes kept it', () => {
    const kept = (currentBalance: number) => ({
      accountId: 'acc-1', bankName: 'ICICI', statementBalance: 900, statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance,
    });
    expect(describeKeptBalances([kept(800), kept(700)])).toBe(
      'ICICI still shows the ₹900.00 you entered for 30/11/2026; its opening balance was adjusted instead. Balance now ₹700.00.',
    );
  });
});

describe('keptBalanceToast', () => {
  it('is a titled toast when a figure was kept, and null otherwise', () => {
    expect(keptBalanceToast(undefined)).toBeNull();
    expect(keptBalanceToast([{
      bankName: 'ICICI', statementBalance: 900, statementBalanceDate: '2026-11-29T18:30:00.000Z', currentBalance: 900,
    }])).toEqual({
      title: 'Statement balance kept',
      description: 'ICICI still shows the ₹900.00 you entered for 30/11/2026; its opening balance was adjusted instead. Balance now ₹900.00.',
    });
  });
});
