import { describe, it, expect } from 'vitest';
import { server } from '../mswServer';
import { capture } from './captureRequest';
import { fetchRecentImports, undoImport, undoState, type RecentImport } from '@/api/imports';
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
