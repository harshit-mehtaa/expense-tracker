import api from '@/lib/api';
import { filenameFromDisposition, saveBlob } from '@/lib/download';

/** GET /activity (activityService on the server): one entry of the Activity log. */
export type ActivityKind = 'CHANGE' | 'IMPORT' | 'EXPORT' | 'ACCESS' | 'SECURITY' | 'BACKUP' | 'AUTOMATIC';

export interface ActivityEntry {
  id: string;
  at: string;
  /** Null for the scheduler and for sign-in attempts nobody could be identified for. */
  who: { id: string; name: string; colorTag: string | null } | null;
  kind: ActivityKind | string;
  action: string;
  entityType: string;
  /** The record's name (a description, file, category...), never an email. */
  subject: string | null;
  /** Decimal strings. */
  amount: string | null;
  previousAmount: string | null;
  detail: {
    rows?: number;
    imported?: number;
    duplicates?: number;
    removed?: number;
    generated?: number;
    bytes?: number;
    newDevice?: boolean;
    reason?: string;
    /** Loan rate changes only. */
    fromRate?: string;
    toRate?: string;
    /** YYYY-MM-DD. */
    effectiveFrom?: string;
    status?: 'APPLIED' | 'PENDING' | 'FAILED' | 'CANCELLED';
  };
  /** "Chrome · Windows". */
  device: string | null;
  /** Admins only, sign-in entries only: "49.36.12.•". */
  ipPrefix: string | null;
}

export interface ActivityPage {
  rows: ActivityEntry[];
  total: number;
  page: number;
  limit: number;
}

export interface ActivityAlerts {
  total: number;
  accounts: { userId: string | null; name: string | null; count: number; lastAt: string }[];
}

export interface ActivityFilters {
  kind?: ActivityKind;
  /** ISO datetime. */
  since?: string;
}

export async function fetchActivity(filters: ActivityFilters & { page: number; limit: number }): Promise<ActivityPage> {
  const res = await api.get<{ data: ActivityPage }>('/activity', { params: filters });
  return res.data.data;
}

export async function fetchActivityAlerts(): Promise<ActivityAlerts> {
  const res = await api.get<{ data: ActivityAlerts }>('/activity/alerts');
  return res.data.data;
}

/** The log as CSV, same filters. Amounts are in full: hiding them is a screen setting. */
export async function downloadActivityCsv(filters: ActivityFilters): Promise<void> {
  const res = await api.get('/activity/export.csv', { params: filters, responseType: 'blob' });
  saveBlob(res.data as Blob, filenameFromDisposition(res.headers['content-disposition'], 'activity.csv'));
}
