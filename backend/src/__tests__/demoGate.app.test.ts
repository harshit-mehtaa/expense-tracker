/**
 * The demo account's read-only gate, tested against every route the real app has.
 *
 * demo.test.ts checks the allowlist with hand-built paths. This file walks createApp's
 * router and sends each non-GET route a demo token, so a router added later without
 * requireAuth, or mounted where the allowlist does not expect it, fails here instead of
 * quietly giving a public password write access to the family's data.
 */
import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

vi.mock('../config/prisma', () => {
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    user: { findUnique: vi.fn(), findFirst: vi.fn() },
  };
  return { default: prisma, prisma };
});

import { createApp } from '../app';
import { signAccessToken } from '../middleware/auth';
import { DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL, demoMayRequest } from '../config/demo';

const app = createApp();
const demo = `Bearer ${signAccessToken({ userId: 'u-demo', email: DEMO_MEMBER_EMAIL, role: 'MEMBER' })}`;
const demoAdmin = `Bearer ${signAccessToken({ userId: 'u-demo-admin', email: DEMO_ADMIN_EMAIL, role: 'ADMIN' })}`;

/** Signing in, refreshing and signing out: public by design, before any token exists. */
const PUBLIC_WRITES = new Set(['POST /api/auth/login', 'POST /api/auth/refresh', 'POST /api/auth/logout']);

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
  name?: string;
  regexp?: RegExp;
  handle?: { stack?: Layer[] };
}

/** "/api/loans" from Express 4's mount regexp, e.g. /^\/api\/loans\/?(?=\/|$)/i. */
function mountPath(regexp: RegExp | undefined): string {
  if (!regexp || regexp.source === '^\\/?$' || regexp.source === '^\\/?(?=\\/|$)') return '';
  return regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\//g, '/');
}

function writeRoutes(stack: Layer[], prefix = ''): Array<{ method: string; path: string }> {
  const out: Array<{ method: string; path: string }> = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        // router.all() answers every method, writes included: test it as a POST.
        const upper = method === '_all' ? 'POST' : method.toUpperCase();
        if (['GET', 'HEAD', 'OPTIONS'].includes(upper)) continue;
        const full = `${prefix}${layer.route.path}`.replace(/:[A-Za-z]+/g, 'x1');
        out.push({ method: upper, path: full.length > 1 ? full.replace(/\/$/, '') : full });
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      out.push(...writeRoutes(layer.handle.stack, prefix + mountPath(layer.regexp)));
    }
  }
  return out;
}

const routes = writeRoutes((app as unknown as { _router: { stack: Layer[] } })._router.stack);

describe('the demo account, against every write route of the real app', () => {
  it('finds the routers (a sanity check on the walk itself)', () => {
    const paths = routes.map((r) => `${r.method} ${r.path}`);
    expect(routes.length).toBeGreaterThan(80);
    expect(paths).toContain('POST /api/transactions');
    expect(paths).toContain('DELETE /api/categories/x1');
    expect(paths).toContain('POST /api/auth/change-password');
  });

  const gated = routes.filter((r) => !PUBLIC_WRITES.has(`${r.method} ${r.path}`) && !demoMayRequest(r.method, r.path));

  // The admin too: an admin's routes are where the damage would be.
  it.each(gated.map((r) => [r.method, r.path]))('%s %s is refused', async (method, path) => {
    for (const token of [demo, demoAdmin]) {
      const res = await request(app)[method.toLowerCase() as 'post'](path).set('Authorization', token).send({});
      expect(res.status).toBe(403);
      expect(res.body.code ?? res.body.error?.code).toBe('DEMO_READ_ONLY');
    }
  });

  it('refuses the demo admin the family database backup, a read the routing cannot redirect', async () => {
    for (const method of ['get', 'head'] as const) {
      const res = await request(app)[method]('/api/admin/backup').set('Authorization', demoAdmin);
      expect(res.status).toBe(403);
    }
  });

  it('never lets another spelling of a path through', async () => {
    // Express matches paths without regard to case and ignores a trailing slash, while
    // the allowlist is exact: each of these is refused, or matches no route at all.
    for (const path of ['/API/categories', '/api//categories', '/api/categories/', '/api/Categories', '/api/SNAPSHOTS/net-worth/x']) {
      const res = await request(app).post(path).set('Authorization', demo).send({});
      expect([403, 404]).toContain(res.status);
    }
  });
});
