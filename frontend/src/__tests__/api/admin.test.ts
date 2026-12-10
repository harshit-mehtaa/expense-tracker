import { describe, it, expect, vi, afterEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../mswServer';
import { url } from './captureRequest';
import * as download from '@/lib/download';
import { downloadDatabaseBackup } from '@/api/admin';

afterEach(() => vi.restoreAllMocks());

describe('downloadDatabaseBackup', () => {
  it('saves the dump under the server-stamped name', async () => {
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
    server.use(http.get(url('/admin/backup'), () => new HttpResponse('-- dump', {
      headers: {
        'Content-Type': 'application/sql',
        'Content-Disposition': 'attachment; filename="familyfinance-backup-20261210-0930.sql"',
      },
    })));
    await downloadDatabaseBackup();
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'familyfinance-backup-20261210-0930.sql');
    expect(await download.readBlobText(save.mock.calls[0][0] as Blob)).toBe('-- dump');
  });

  it('rejects, saving nothing, when the server refuses', async () => {
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
    server.use(http.get(url('/admin/backup'), () =>
      HttpResponse.json({ success: false, message: 'nope' }, { status: 503 })));
    await expect(downloadDatabaseBackup()).rejects.toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });
});
