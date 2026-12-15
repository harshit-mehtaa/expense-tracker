/**
 * The demo family's database, tested against every route of the real app.
 *
 * config/prisma is real here; only PrismaClient is a stand-in that records which
 * database (the family's, or the demo's, told apart by its URL) each query went to. Every
 * read route, and every write the demo may make, is sent with the demo admin's and the
 * demo member's tokens: each must be answered from the demo database alone. A route that
 * loses track of whose request it is, and falls back to the family's database, fails here.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

const hoisted = vi.hoisted(() => ({
  log: { real: [] as string[], demo: [] as string[] },
  /** Queries that ran with no tenant set: each would fail in production. */
  unset: [] as string[],
}));

// The real tenant module, recording every query that asks for a tenant when none is set.
// A route that lost its tenant answers 500, which the walks below would otherwise not see.
vi.mock('../config/tenant', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../config/tenant')>();
  return {
    ...actual,
    currentTenant: () => {
      try {
        return actual.currentTenant();
      } catch (err) {
        hoisted.unset.push(String(err));
        throw err;
      }
    },
  };
});

vi.mock('child_process', async (importOriginal) => ({ ...(await importOriginal<typeof import('child_process')>()), spawn: vi.fn() }));

vi.mock('@prisma/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@prisma/client')>();

  /** What a query on an empty database answers. */
  const emptyAnswer = (method: string): unknown => {
    if (method === 'findMany' || method === 'groupBy') return [];
    if (method === 'count') return 0;
    if (method === 'aggregate') return { _sum: {}, _avg: {}, _count: {}, _min: {}, _max: {} };
    if (method.endsWith('Many')) return { count: 0 };
    if (method.startsWith('find')) return null;
    return { id: 'x1' };
  };

  class RecordingPrismaClient {
    constructor(options?: { datasources?: { db?: { url?: string } } }) {
      const tag = options?.datasources?.db?.url?.includes('_demo') ? 'demo' : 'real';
      const log = hoisted.log[tag];
      const delegate = (model: string) => new Proxy({}, {
        get: (_t, method) => (typeof method === 'string'
          ? async () => { log.push(`${model}.${method}`); return emptyAnswer(method); }
          : undefined),
      });
      const client: object = new Proxy({}, {
        get(_t, prop) {
          if (typeof prop !== 'string' || prop === 'then') return undefined;
          if (prop === '$transaction') {
            return async (arg: unknown) => {
              log.push('$transaction');
              return typeof arg === 'function' ? (arg as (tx: object) => unknown)(client) : Promise.all(arg as unknown[]);
            };
          }
          if (prop === '$queryRaw' || prop === '$queryRawUnsafe' || prop === '$executeRaw' || prop === '$executeRawUnsafe') {
            return async (strings: TemplateStringsArray | string) => {
              log.push(prop);
              // The demo database exists, as far as the catalogue is concerned.
              return String(strings).includes('pg_database') || (Array.isArray(strings) && strings.join('').includes('pg_database'))
                ? [{ found: 1 }]
                : [];
            };
          }
          if (prop.startsWith('$')) return async () => { log.push(prop); };
          return delegate(prop);
        },
      });
      return client;
    }
  }

  return { ...actual, PrismaClient: RecordingPrismaClient };
});

import { createApp } from '../app';
import { signAccessToken, signRefreshToken } from '../middleware/auth';
import { DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL, demoMayRequest } from '../config/demo';
import { spawn } from 'child_process';

const app = createApp();
/** A walk sends a request to every route in one test: slow under coverage. */
const WALK_TIMEOUT_MS = 60_000;
const bearer = (userId: string, email: string, role: 'ADMIN' | 'MEMBER') => `Bearer ${signAccessToken({ userId, email, role })}`;
const DEMO_TOKENS = {
  'demo admin': bearer('u-demo-admin', DEMO_ADMIN_EMAIL, 'ADMIN'),
  'demo member': bearer('u-demo', DEMO_MEMBER_EMAIL, 'MEMBER'),
};
const FAMILY_ADMIN = bearer('u-real', 'admin@family.local', 'ADMIN');

/** Public reads that ask the family's database on purpose, before any token exists. */
const PUBLIC_READS = new Set(['GET /api/health', 'GET /api/auth/demo']);

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
  name?: string;
  regexp?: RegExp;
  handle?: { stack?: Layer[] };
}

function mountPath(regexp: RegExp | undefined): string {
  if (!regexp || regexp.source === '^\\/?$' || regexp.source === '^\\/?(?=\\/|$)') return '';
  return regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\\\//g, '/');
}

function allRoutes(stack: Layer[], prefix = ''): Array<{ method: string; path: string }> {
  const out: Array<{ method: string; path: string }> = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) {
        const upper = method === '_all' ? 'POST' : method.toUpperCase();
        const full = `${prefix}${layer.route.path}`.replace(/:[A-Za-z]+/g, 'x1');
        out.push({ method: upper, path: full.length > 1 ? full.replace(/\/$/, '') : full });
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      out.push(...allRoutes(layer.handle.stack, prefix + mountPath(layer.regexp)));
    }
  }
  return out;
}

const routes = allRoutes((app as unknown as { _router: { stack: Layer[] } })._router.stack);
/** Every route a demo token can reach: the reads, and the few writes it may make. */
const demoRoutes = routes.filter((r) => !PUBLIC_READS.has(`${r.method} ${r.path}`)
  && (r.method === 'GET' || (!r.path.startsWith('/api/auth/') && demoMayRequest(r.method, r.path))));

beforeEach(() => {
  hoisted.unset.length = 0;
  hoisted.log.real.length = 0;
  hoisted.log.demo.length = 0;
});

const send = (method: string, path: string, token: string) => (
  request(app)[method.toLowerCase() as 'get'](path).set('Authorization', token).send(method === 'GET' || method === 'HEAD' ? undefined : {})
);

describe('the family\'s own requests', () => {
  it('never reach the demo database, over every read route', async () => {
    for (const r of routes.filter((x) => x.method === 'GET' && !PUBLIC_READS.has(`GET ${x.path}`))) {
      await send('GET', r.path, FAMILY_ADMIN);
    }
    expect(hoisted.log.real.length).toBeGreaterThan(50);
    expect(hoisted.log.demo).toEqual([]);
    expect(hoisted.unset).toEqual([]);
  }, WALK_TIMEOUT_MS);

  it('the public reads, with no token, still say whose database they ask', async () => {
    for (const line of PUBLIC_READS) {
      const [method, path] = line.split(' ');
      await request(app)[method.toLowerCase() as 'get'](path);
    }
    expect(hoisted.log.real.length).toBeGreaterThan(0);
    expect(hoisted.unset).toEqual([]);
  });
});

describe('the demo family, against every route it can reach', () => {
  it('finds the routes (a sanity check on the walk itself)', () => {
    const lines = demoRoutes.map((r) => `${r.method} ${r.path}`);
    expect(demoRoutes.length).toBeGreaterThan(80);
    expect(lines).toContain('GET /api/dashboard/summary');
    expect(lines).toContain('POST /api/snapshots/net-worth');
    expect(lines).toContain('POST /api/loans/derive');
  });

  for (const [who, token] of Object.entries(DEMO_TOKENS)) {
    it.each(demoRoutes.map((r) => [r.method, r.path]))(`${who}: %s %s never touches the family's database`, async (method, path) => {
      await send(method, path, token);
      expect(hoisted.log.real).toEqual([]);
      expect(hoisted.unset).toEqual([]);
    });
  }

  it('is answered from the demo database (most routes read something)', async () => {
    const untouched: string[] = [];
    for (const r of demoRoutes) {
      hoisted.log.demo.length = 0;
      await send(r.method, r.path, DEMO_TOKENS['demo admin']);
      if (hoisted.log.demo.length === 0) untouched.push(`${r.method} ${r.path}`);
    }
    // Routes that answer before any query (validation, calculators, the backup refusal).
    expect(untouched.length).toBeLessThan(demoRoutes.length / 4);
  }, WALK_TIMEOUT_MS);
});

describe('signing the demo in, refreshing and signing out', () => {
  /** The family's database may only be asked whether the demo database exists. */
  const onlyTheCatalogue = () => expect(hoisted.log.real.every((q) => q === '$queryRaw')).toBe(true);

  it('signs in against the demo database', async () => {
    await request(app).post('/api/auth/login').send({ email: DEMO_ADMIN_EMAIL, password: 'DemoFamily2026' });
    expect(hoisted.log.demo).toContain('user.findUnique');
    onlyTheCatalogue();
  });

  it('refreshes and signs out against the demo database', async () => {
    const cookie = `refreshToken=${signRefreshToken({ userId: 'u-demo', email: DEMO_MEMBER_EMAIL, role: 'MEMBER' })}`;
    await request(app).post('/api/auth/refresh').set('Cookie', cookie);
    expect(hoisted.log.demo).toContain('refreshToken.findUnique');
    await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(hoisted.log.demo).toContain('refreshToken.deleteMany');
    onlyTheCatalogue();
  });

  it('signs the family in against their own database only', async () => {
    await request(app).post('/api/auth/login').send({ email: 'admin@family.local', password: 'whatever-1A' });
    expect(hoisted.log.real).toContain('user.findUnique');
    expect(hoisted.log.demo).toEqual([]);
  });
});

describe('GET /api/auth/demo', () => {
  it('asks the catalogue from the family\'s connection, and reads the sign-ins from the demo database only', async () => {
    await request(app).get('/api/auth/demo');
    expect(hoisted.log.real).toEqual(['$queryRaw']);
    expect(hoisted.log.demo).toEqual(['user.findMany']);
  });
});

describe('the family database backup', () => {
  // Express matches routes ignoring case, so every spelling reaches the same handler.
  it.each([
    ['GET', '/api/admin/backup'], ['GET', '/api/ADMIN/backup'], ['GET', '/api/admin/Backup'],
    ['GET', '/api/Admin/BACKUP/'], ['HEAD', '/api/admin/BACKUP'],
  ])('%s %s is refused to the demo admin before anything runs', async (method, path) => {
    const res = await send(method, path, DEMO_TOKENS['demo admin']);
    expect(res.status).toBe(403);
    expect(spawn).not.toHaveBeenCalled();
    expect(hoisted.log.real).toEqual([]);
    expect(hoisted.log.demo).toEqual([]);
  });
});
