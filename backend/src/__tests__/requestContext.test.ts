/**
 * The Activity log's "From" comes from the request that made the change, carried to
 * recordAuditLog without threading `req` through 93 call sites. Every route test mocks the
 * audit service, so a context lost on the way (a body parser or multer calling next() from
 * a stream event) would ship as silently empty device data. These tests use the real
 * parsers and a real multipart upload to prove it survives.
 */
import { describe, it, expect } from 'vitest';
import express from 'express';
import multer from 'multer';
import request from 'supertest';
import { tmpdir } from 'node:os';
import { requestContext, getRequestContext } from '../utils/requestContext';

function app() {
  const a = express();
  a.set('trust proxy', 1);
  a.use(express.json());
  a.use(express.urlencoded({ extended: true }));
  a.use(requestContext);
  const upload = multer({ storage: multer.diskStorage({ destination: tmpdir() }) });
  const seen = (_req: express.Request, res: express.Response) => {
    // Read after an await, as a route's recordAuditLog call is.
    void Promise.resolve().then(() => res.json(getRequestContext() ?? null));
  };
  a.post('/json', seen);
  a.post('/form', seen);
  a.post('/upload', upload.single('file'), seen);
  return a;
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36';

describe('request context', () => {
  it('reaches a handler behind express.json', async () => {
    const res = await request(app()).post('/json').set('User-Agent', UA).set('X-Forwarded-For', '49.36.12.201').send({ a: 1 });
    expect(res.body).toEqual({ userAgent: UA, ip: '49.36.12.201' });
  });

  it('reaches a handler behind express.urlencoded', async () => {
    const res = await request(app()).post('/form').set('User-Agent', UA).type('form').send('a=1');
    expect(res.body.userAgent).toBe(UA);
    expect(typeof res.body.ip).toBe('string');
  });

  it('reaches a handler behind a multipart upload with disk storage, as import and documents use', async () => {
    const res = await request(app()).post('/upload').set('User-Agent', UA)
      .field('bank', 'HDFC').attach('file', Buffer.from('date,amount\n'), 'statement.csv');
    expect(res.body.userAgent).toBe(UA);
  });

  it('reaches an error handler after a middleware fails asynchronously', async () => {
    const a = express();
    a.use(requestContext);
    const failing: express.RequestHandler = (_req, _res, next) => setImmediate(() => next(new Error('too big')));
    a.post('/x', failing, (_req, res) => { res.json({}); });
    a.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(400).json({ message: err.message, ua: getRequestContext()?.userAgent });
    });
    const res = await request(a).post('/x').set('User-Agent', UA);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ message: 'too big', ua: UA });
  });

  it('is undefined outside a request (the scheduler), never a throw', () => {
    expect(getRequestContext()).toBeUndefined();
  });
});
