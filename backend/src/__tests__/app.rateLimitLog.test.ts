/**
 * Requests the rate limit refuses must still reach the access log: morgan has to run
 * before the limiter. A limiter that always refuses stands in for a spent bucket.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';

vi.mock('../middleware/rateLimits', () => ({
  apiRateLimit: () => (_req: any, res: any) => res.status(429).json({ success: false }),
  loginRateLimits: () => [],
  refreshRateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

import { createApp } from '../app';

afterEach(() => vi.restoreAllMocks());

describe('the access log', () => {
  it('records a request the rate limit refused', async () => {
    const written: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => { written.push(String(chunk)); return true; });
    const res = await request(createApp()).get('/api/dashboard/summary');
    expect(res.status).toBe(429);
    // morgan logs once the response finishes.
    await vi.waitFor(() => expect(written.some((line) => line.includes('/api/dashboard/summary') && /\b429\b/.test(line))).toBe(true));
  });
});
