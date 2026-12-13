import type { AuthPayload } from '../middleware/auth';

// requireAuth puts the verified token's claims on the request. Kept in a declaration file,
// not in middleware/auth.ts, so anything type-checked on its own (tsconfig.scripts.json)
// picks it up without pulling in the middleware.
declare global {
  namespace Express {
    interface Request {
      user?: AuthPayload;
    }
  }
}

export {};
