import { describe, it, expect } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../mswServer';
import { url } from './captureRequest';
import { clearNomination, fetchNominees, saveNomination, saveWill } from '@/api/nominees';

const EMPTY = { lines: [], summary: { covered: 0, total: 0, missing: 0, missingValue: 0, needsUpdate: 0, firstNeedsUpdateReason: null }, wills: [] };

describe('nominees api', () => {
  it('asks for one member only when one is picked', async () => {
    const asked: (string | null)[] = [];
    server.use(http.get(url('/nominees'), ({ request }) => {
      asked.push(new URL(request.url).searchParams.get('userId'));
      return HttpResponse.json({ success: true, data: EMPTY });
    }));
    expect(await fetchNominees()).toEqual(EMPTY);
    await fetchNominees('member-1');
    expect(asked).toEqual([null, 'member-1']);
  });

  it('saves to the line\'s own address, and clears it there too', async () => {
    const calls: string[] = [];
    let body: unknown;
    server.use(
      http.put(url('/nominees/INVESTMENT_GROUP/u1.DEMAT'), async ({ request }) => {
        calls.push('put');
        body = await request.json();
        return HttpResponse.json({ success: true, data: {} });
      }),
      http.delete(url('/nominees/INVESTMENT_GROUP/u1.DEMAT'), () => {
        calls.push('delete');
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const input = { status: 'SET' as const, nominees: [{ name: 'A', relation: null, sharePercent: '100' }], needsUpdateReason: null, nominatedOn: null };
    await saveNomination('INVESTMENT_GROUP', 'u1.DEMAT', input);
    await clearNomination('INVESTMENT_GROUP', 'u1.DEMAT');
    expect(calls).toEqual(['put', 'delete']);
    expect(body).toEqual(input);
  });

  it('saves a member\'s will', async () => {
    let body: unknown;
    server.use(http.put(url('/nominees/will/u1'), async ({ request }) => {
      body = await request.json();
      return HttpResponse.json({ success: true, data: {} });
    }));
    await saveWill('u1', { madeOn: '2024-03-01', location: 'Locker' });
    expect(body).toEqual({ madeOn: '2024-03-01', location: 'Locker' });
  });
});
