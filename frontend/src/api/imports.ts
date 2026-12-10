import api from '@/lib/api';

/** One row of GET /transactions/import/history (transactionService.listRecentImports). */
export interface RecentImport {
  id: string;
  filename: string;
  bankName: string;
  importedAt: string;
  importedCount: number;
  undoneAt: string | null;
  memberName: string;
  /** Rows from this import still present: what undo would remove. */
  activeCount: number;
  /** Rows ever linked to it. 0 for an import made before undo existed. */
  linkedCount: number;
}

export interface UndoImportResult {
  removed: number;
  partnersRemoved: number;
}

export const IMPORT_HISTORY_KEY = ['import-history'] as const;

export async function fetchRecentImports(): Promise<RecentImport[]> {
  const res = await api.get<{ data: RecentImport[] }>('/transactions/import/history');
  return res.data.data;
}

export async function undoImport(importId: string): Promise<UndoImportResult> {
  const res = await api.post<{ data: UndoImportResult }>(`/transactions/import/${importId}/undo`);
  return res.data.data;
}

/** What an import row can offer, in the words the UI uses. */
export function undoState(i: RecentImport): 'undone' | 'nothing' | 'legacy' | 'empty' | 'undoable' {
  if (i.undoneAt) return 'undone';
  if (i.importedCount === 0) return 'nothing'; // every row was a duplicate
  if (i.linkedCount === 0) return 'legacy';
  return i.activeCount === 0 ? 'empty' : 'undoable';
}
