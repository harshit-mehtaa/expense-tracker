import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';

import { env, isDev } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { rejectAmbiguousQuery, useSimpleQueryParser } from './middleware/queryContract';
import { apiRateLimit } from './middleware/rateLimits';
import { requestContext } from './utils/requestContext';

import healthRouter from './routes/health';
import authRouter from './routes/auth';
import accountsRouter from './routes/accounts';
import importRouter from './routes/import';
import transactionsRouter from './routes/transactions';
import dashboardRouter from './routes/dashboard';
import investmentsRouter from './routes/investments';
import insuranceRouter from './routes/insurance';
import loansRouter from './routes/loans';
import taxRouter from './routes/tax';
import adminRouter from './routes/admin';
import categoriesRouter from './routes/categories';
import budgetsRouter from './routes/budgets';
import recurringRouter from './routes/recurring';
import snapshotsRouter from './routes/snapshots';
import reportsRouter from './routes/reports';
import categoryRulesRouter from './routes/categoryRules';
import assetsRouter from './routes/assets';
import usersRouter from './routes/users';
import subscriptionsRouter from './routes/subscriptions';
import documentsRouter from './routes/documents';
import activityRouter from './routes/activity';
import nomineesRouter from './routes/nominees';

/**
 * Build the Express app.
 *
 * A factory, not a module-scope singleton, so each caller (and each test) gets its own
 * rate-limiter state. Middleware order below is load-bearing — see the comments.
 */
export function createApp() {
  const app = express();

  // Must precede the rate limiter: express-rate-limit reads X-Forwarded-For, which is
  // only trusted once this is set. (Behind Docker's port forwarding every client still
  // arrives from one address, which is why the limits key on who is asking: rateLimits.ts.)
  app.set('trust proxy', 1);

  // Before any app.use(): Express fixes the query parser when its router is created.
  useSimpleQueryParser(app);

  // ── Security ────────────────────────────────────────────────────────────────
  app.use(helmet());
  app.use(cors({
    origin: env.FRONTEND_URL,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }));

  // ── Logging ─────────────────────────────────────────────────────────────────
  // Before the rate limit, so the requests it refuses (429) are logged too.
  app.use(morgan(isDev ? 'dev' : 'combined'));

  // Per person when signed in, shared otherwise (middleware/rateLimits.ts). Before the
  // body parsers, so a refused request costs no parsing. Sign-in, renewal and sign-out
  // have limits of their own, on their routes, which run after parsing: so their bodies
  // (an email and a password at most) get a small parser of their own, first.
  app.use(apiRateLimit());

  // ── Body parsing ────────────────────────────────────────────────────────────
  app.use('/api/auth', express.json({ limit: '4kb' }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  // ── Query contract ──────────────────────────────────────────────────────────
  // After morgan so rejected requests are still access-logged; before every route.
  app.use(rejectAmbiguousQuery);
  // Browser and address for the Activity log, read by recordAuditLog.
  app.use(requestContext);

  // ── Routes ──────────────────────────────────────────────────────────────────
  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/accounts', accountsRouter);

  // MUST precede transactionsRouter. Express matches app.use prefixes in registration
  // order, so mounting the longer, more specific prefix first means a future
  // `router.post('/:id')` in transactions.ts can never swallow /import.
  app.use('/api/transactions/import', importRouter);
  app.use('/api/transactions', transactionsRouter);

  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/investments', investmentsRouter);
  app.use('/api/insurance', insuranceRouter);
  app.use('/api/loans', loansRouter);
  app.use('/api/tax', taxRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/categories', categoriesRouter);
  app.use('/api/budgets', budgetsRouter);
  app.use('/api/recurring', recurringRouter);
  app.use('/api/snapshots/net-worth', snapshotsRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/category-rules', categoryRulesRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/assets', assetsRouter);
  app.use('/api/subscriptions', subscriptionsRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/activity', activityRouter);
  app.use('/api/nominees', nomineesRouter);

  // Must be last — Express only treats a 4-arg middleware as an error handler, and only
  // reaches it via next(err) from handlers registered above it.
  app.use(errorHandler);

  return app;
}
