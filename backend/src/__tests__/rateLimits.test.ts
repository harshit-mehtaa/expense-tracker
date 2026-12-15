/**
 * The rate limits, on a small app with small numbers. Behind Docker every request comes
 * from one address, so supertest's single address is exactly the deployed situation:
 * anything these limits key on the address is shared by everyone.
 */
import { describe, it, expect } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { apiRateLimit, loginRateLimits, refreshRateLimit, tokenKey, RATE_LIMITS, type RateLimits } from '../middleware/rateLimits';
import { signAccessToken, signRefreshToken } from '../middleware/auth';
import { DEMO_ADMIN_EMAIL } from '../config/demo';

const ACCESS_SECRET = process.env.JWT_SECRET!;
const SMALL: RateLimits = { signedIn: 3, anonymous: 2, refresh: 2, login: 2, demoLogin: 4, loginCeiling: 6 };

const access = (userId: string, email = `${userId}@family.local`) => signAccessToken({ userId, email, role: 'MEMBER' });
const refresh = (userId: string) => signRefreshToken({ userId, email: `${userId}@family.local`, role: 'MEMBER' });

function makeApp(limits: RateLimits = SMALL) {
  const app = express();
  app.use(apiRateLimit(limits));
  app.use(express.json());
  app.use(cookieParser());
  const ok = (_req: express.Request, res: express.Response) => { res.json({ ok: true }); };
  app.get('/api/things', ok);
  // Signs in only with the right password, as a failed guess would not.
  app.post('/api/auth/login', ...loginRateLimits(limits), (req, res) => {
    res.status(req.body?.password === 'right' ? 200 : 401).json({});
  });
  const renewals = refreshRateLimit(limits);
  app.post('/api/auth/refresh', renewals, ok);
  app.post('/api/auth/logout', renewals, ok);
  return app;
}

/** The statuses of n requests made one after another. */
async function statuses(n: number, send: () => request.Test): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push((await send()).status);
  return out;
}

describe('tokenKey', () => {
  it('names the person a token we signed was issued to, and their database', () => {
    expect(tokenKey(access('u1'), ACCESS_SECRET)).toBe('user:real:u1');
    expect(tokenKey(access('d1', DEMO_ADMIN_EMAIL), ACCESS_SECRET)).toBe('user:demo:d1');
  });

  it('still names them once the token has expired: the signature proves who it was issued to', () => {
    const expired = jwt.sign({ userId: 'u1', email: 'u1@family.local', exp: Math.floor(Date.now() / 1000) - 60 }, ACCESS_SECRET);
    expect(tokenKey(expired, ACCESS_SECRET)).toBe('user:real:u1');
  });

  it('names no one for a token expired longer ago than any token lives, so a leaked old one cannot drain its owner\'s allowance', () => {
    const ancient = jwt.sign({ userId: 'u1', email: 'u1@family.local', exp: Math.floor(Date.now() / 1000) - 8 * 24 * 60 * 60 }, ACCESS_SECRET);
    expect(tokenKey(ancient, ACCESS_SECRET)).toBeNull();
  });

  it('names no one for a token we did not sign, an oversized one, one without an owner, or none', () => {
    expect(tokenKey(jwt.sign({ userId: 'u1', email: 'u1@family.local' }, 'someone-elses-secret'), ACCESS_SECRET)).toBeNull();
    expect(tokenKey('x'.repeat(5000), ACCESS_SECRET)).toBeNull();
    expect(tokenKey(jwt.sign({ email: 'u1@family.local' }, ACCESS_SECRET), ACCESS_SECRET)).toBeNull();
    expect(tokenKey(jwt.sign({ userId: 'u1' }, ACCESS_SECRET), ACCESS_SECRET)).toBeNull();
    expect(tokenKey(undefined, ACCESS_SECRET)).toBeNull();
  });
});

describe('the general limit', () => {
  it('counts each signed-in person on their own: one using theirs up leaves the others theirs', async () => {
    const app = makeApp();
    const asha = access('asha');
    expect(await statuses(4, () => request(app).get('/api/things').set('Authorization', `Bearer ${asha}`))).toEqual([200, 200, 200, 429]);
    expect((await request(app).get('/api/things').set('Authorization', `Bearer ${access('ravi')}`)).status).toBe(200);
  });

  it('gives signed-in people the larger allowance and everyone else one shared, smaller one', async () => {
    const app = makeApp();
    const signedIn = await request(app).get('/api/things').set('Authorization', `Bearer ${access('asha')}`);
    expect(signedIn.headers['ratelimit-limit']).toBe('3');
    expect(await statuses(3, () => request(app).get('/api/things'))).toEqual([200, 200, 429]);
  });

  it('counts a forged token with everyone else, not as a fresh person of its own', async () => {
    const app = makeApp();
    const forged = () => `Bearer ${jwt.sign({ userId: `u${Math.random()}`, email: 'x@y.z' }, 'not-our-secret')}`;
    expect(await statuses(3, () => request(app).get('/api/things').set('Authorization', forged()))).toEqual([200, 200, 429]);
    // The shared bucket is spent; a real signed-in person is unaffected.
    expect((await request(app).get('/api/things').set('Authorization', `Bearer ${access('asha')}`)).status).toBe(200);
  });

  it('leaves sign-in and renewal to their own limits, however the path is spelt', async () => {
    const app = makeApp({ ...SMALL, anonymous: 1, login: 100, loginCeiling: 100, refresh: 100 });
    const paths = ['/api/auth/login', '/api/auth/LOGIN/', '/api/auth/refresh', '/api/auth/Refresh', '/api/auth/logout'];
    for (const path of paths) {
      expect(await statuses(3, () => request(app).post(path).send({ email: 'asha@family.local', password: 'right' }))).toEqual([200, 200, 200]);
    }
    // Other requests still draw on the shared bucket.
    expect(await statuses(2, () => request(app).get('/api/things'))).toEqual([200, 429]);
  });

  it('counts a path the router would not send to sign-in (two trailing slashes) like any other request', async () => {
    const app = makeApp({ ...SMALL, anonymous: 1 });
    expect(await statuses(2, () => request(app).post('/api/auth/login//').send({}))).toEqual([404, 429]);
  });

  it('counts a request with an expired token as its owner\'s, and one without "Bearer " with everyone else', async () => {
    const app = makeApp();
    const expired = jwt.sign({ userId: 'asha', email: 'asha@family.local', exp: Math.floor(Date.now() / 1000) - 60 }, ACCESS_SECRET);
    const res = await request(app).get('/api/things').set('Authorization', `Bearer ${expired}`);
    expect(res.headers['ratelimit-limit']).toBe('3');
    const bare = await request(app).get('/api/things').set('Authorization', access('asha'));
    expect(bare.headers['ratelimit-limit']).toBe('2');
  });

  it('uses the deployed numbers by default', async () => {
    const res = await request(makeApp(RATE_LIMITS)).get('/api/things');
    expect(res.headers['ratelimit-limit']).toBe('500');
  });
});

describe('session renewal', () => {
  it('counts each person by their renewal cookie, so a flood without one signs no one out', async () => {
    const app = makeApp();
    expect(await statuses(5, () => request(app).post('/api/auth/refresh'))).toEqual([200, 200, 429, 429, 429]);
    const asha = refresh('asha');
    expect(await statuses(3, () => request(app).post('/api/auth/refresh').set('Cookie', `refreshToken=${asha}`))).toEqual([200, 200, 429]);
    expect((await request(app).post('/api/auth/refresh').set('Cookie', `refreshToken=${refresh('ravi')}`)).status).toBe(200);
  });

  it('shares its allowance with sign-out, which the general limit never refuses', async () => {
    const app = makeApp({ ...SMALL, anonymous: 1 });
    const asha = `refreshToken=${refresh('asha')}`;
    await statuses(3, () => request(app).get('/api/things'));
    expect(await statuses(3, () => request(app).post('/api/auth/logout').set('Cookie', asha))).toEqual([200, 200, 429]);
  });

  it('is not used up by other requests', async () => {
    const app = makeApp({ ...SMALL, anonymous: 1 });
    await statuses(3, () => request(app).get('/api/things'));
    expect((await request(app).post('/api/auth/refresh').set('Cookie', `refreshToken=${refresh('asha')}`)).status).toBe(200);
  });
});

describe('sign-in', () => {
  const signIn = (app: express.Express, email: unknown, password = 'wrong') => () =>
    request(app).post('/api/auth/login').send({ email, password });

  it('counts failed attempts per address, however it is typed', async () => {
    const app = makeApp();
    expect((await signIn(app, 'asha@family.local')()).status).toBe(401);
    expect((await signIn(app, '  ASHA@Family.local ')()).status).toBe(401);
    expect((await signIn(app, 'asha@family.local')()).status).toBe(429);
    expect((await signIn(app, 'ravi@family.local')()).status).toBe(401);
  });

  it('does not count a member\'s successful sign-ins against them', async () => {
    const app = makeApp();
    expect(await statuses(4, signIn(app, 'asha@family.local', 'right'))).toEqual([200, 200, 200, 200]);
    expect(await statuses(3, signIn(app, 'asha@family.local'))).toEqual([401, 401, 429]);
  });

  it('gives the demo addresses, whose password is public, an allowance of their own, outside the family\'s ceiling', async () => {
    const app = makeApp();
    expect(await statuses(5, signIn(app, DEMO_ADMIN_EMAIL))).toEqual([401, 401, 401, 401, 429]);
    // None of those drew on the ceiling of 6: six family attempts still get through.
    expect(await statuses(6, () => signIn(app, `member${Math.random()}@family.local`)())).toEqual([401, 401, 401, 401, 401, 401]);
  });

  it('stops every non-demo sign-in past the overall ceiling, since each one costs a slow password check', async () => {
    const app = makeApp();
    const tries = await statuses(7, () => signIn(app, `nobody${Math.random()}@x.y`)());
    expect(tries).toEqual([401, 401, 401, 401, 401, 401, 429]);
    expect((await signIn(app, 'asha@family.local', 'right')()).status).toBe(429);
  });

  it('counts a body without an address under one key', async () => {
    const app = makeApp();
    expect(await statuses(3, () => request(app).post('/api/auth/login').send({ password: 'x' }))).toEqual([401, 401, 429]);
    expect(await statuses(1, signIn(app, 42))).toEqual([429]);
  });
});
