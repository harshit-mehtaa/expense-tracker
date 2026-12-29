import api from '@/lib/api';
import { formatDate } from '@/lib/dateFormat';
import { formatINR } from '@/lib/indianFormat';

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

/**
 * An account whose balance was set from a statement and that a write touched on or before
 * the statement day: the server re-derived its opening balance so the figure still holds.
 */
export interface StatementBalanceKept {
  /** Sent by every write but undo, which trims it. */
  accountId?: string;
  bankName: string;
  statementBalance: string | number;
  statementBalanceDate: string;
  currentBalance: string | number;
}

export interface UndoImportResult {
  removed: number;
  partnersRemoved: number;
  /** Absent from servers older than this field. */
  statementBalancesKept?: StatementBalanceKept[];
}

// Mirrors POST /api/transactions/import/preview (backend/src/routes/import.ts & statementImportService.ts).
export type ImportPreviewRowStatus = 'new' | 'duplicate' | 'fuzzy_duplicate';

export interface ImportPreviewRow {
  date: string;
  description: string;
  amount: number;
  type: 'INCOME' | 'EXPENSE';
  paymentMode: string | null;
  categoryId: string | null;
  categorySource: 'rule' | 'memory' | null;
  status: ImportPreviewRowStatus;
  isCashTransfer: boolean;
  supersededByAnchor: boolean;
}

export interface ImportPreviewResult {
  bank: string;
  total: number;
  willImport: number;
  duplicatesSkipped: number;
  fuzzyDuplicatesSkipped: number;
  cashLegsToCreate: number;
  categorized: number;
  rememberedCategories: number;
  rememberedTags: number;
  supersededByAnchorCount: number;
  dateRange: { from: string; to: string } | null;
  statementEnd: string | null;
  parseErrors: Array<{ row: number; message: string; raw: string }>;
  warnings: string[];
  rows: ImportPreviewRow[];
  rowsTruncated: boolean;
}

/**
 * One sentence per account whose statement balance a write kept. Several writes (a bulk
 * delete) can name one account more than once: the last answer has its newest balance.
 */
export function describeKeptBalances(kept: StatementBalanceKept[] = []): string | null {
  const latest = new Map(kept.map((k) => [k.accountId ?? k.bankName, k]));
  if (latest.size === 0) return null;
  return [...latest.values()].map((k) => (
    `${k.bankName} still shows the ${formatINR(Number(k.statementBalance))} you entered for ${formatDate(k.statementBalanceDate)}; `
    + `its opening balance was adjusted instead. Balance now ${formatINR(Number(k.currentBalance))}.`
  )).join(' ');
}

/** The toast for a write that kept a statement balance, or null when it kept none. */
export function keptBalanceToast(kept: StatementBalanceKept[] | undefined): { title: string; description: string } | null {
  const description = describeKeptBalances(kept);
  return description ? { title: 'Statement balance kept', description } : null;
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

export async function previewStatementImport(
  formData: FormData,
  targetUserId?: string,
): Promise<ImportPreviewResult> {
  const res = await api.post<{ data: ImportPreviewResult }>('/transactions/import/preview', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    params: targetUserId ? { targetUserId } : {},
  });
  return res.data.data;
}

/** What an import row can offer, in the words the UI uses. */
export function undoState(i: RecentImport): 'undone' | 'nothing' | 'legacy' | 'empty' | 'undoable' {
  if (i.undoneAt) return 'undone';
  if (i.importedCount === 0) return 'nothing'; // every row was a duplicate
  if (i.linkedCount === 0) return 'legacy';
  return i.activeCount === 0 ? 'empty' : 'undoable';
}
