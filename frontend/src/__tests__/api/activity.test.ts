import { describe, it, expect, vi, afterEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../mswServer';
import { url } from './captureRequest';
import * as download from '@/lib/download';
import { downloadActivityCsv } from '@/api/activity';

afterEach(() => vi.restoreAllMocks());

describe('downloadActivityCsv', () => {
  it('asks with the filters on screen and saves under the server’s name', async () => {
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
    let asked: URLSearchParams | null = null;
    server.use(http.get(url('/activity/export.csv'), ({ request }) => {
      asked = new URL(request.url).searchParams;
      return new HttpResponse('When,Who', {
        headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="activity-2026-12-11.csv"' },
      });
    }));
    await downloadActivityCsv({ kind: 'SECURITY', since: '2026-12-04T00:00:00.000Z' });
    expect(asked!.get('kind')).toBe('SECURITY');
    expect(asked!.get('since')).toBe('2026-12-04T00:00:00.000Z');
    expect(save).toHaveBeenCalledWith(expect.any(Blob), 'activity-2026-12-11.csv');
  });
});
