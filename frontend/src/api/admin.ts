import api from '@/lib/api';
import { filenameFromDisposition, saveBlob } from '@/lib/download';

/**
 * Download a full database backup (admin only; the server enforces it). The file name
 * comes from the server so it carries the server's timestamp.
 */
export async function downloadDatabaseBackup(): Promise<void> {
  const res = await api.get('/admin/backup', { responseType: 'blob' });
  saveBlob(res.data as Blob, filenameFromDisposition(res.headers['content-disposition'], 'familyfinance-backup.sql'));
}
