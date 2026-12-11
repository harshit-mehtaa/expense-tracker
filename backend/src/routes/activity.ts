import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';
import { optionalQuery, optionalQueryInt } from '../utils/querySchemas';
import { recordAuditLog } from '../services/auditService';
import { ACTIVITY_KINDS } from '../services/activityRules';
import * as svc from '../services/activityService';

/**
 * The Activity log, for every signed-in user: an admin reads the whole family's, a
 * member what they did and what was done to their account or data (scoped in the
 * service, not here).
 */
const router = Router();
router.use(requireAuth);

const filterQuery = z.object({
  kind: optionalQuery(z.enum(ACTIVITY_KINDS)),
  since: optionalQuery(z.string().datetime({ offset: true })).transform((s) => (s ? new Date(s) : undefined)),
});

const pageQuery = filterQuery.extend({
  page: optionalQueryInt(1, 100_000).transform((p) => p ?? 1),
  // Capped rather than rejected, matching pagination.ts's MAX_LIMIT contract.
  limit: optionalQueryInt(1).transform((l) => Math.min(l ?? 50, 100)),
});

/** Drop keys whose value is undefined, so the service sees only the filters given. */
function given<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

const requesterOf = (req: Express.Request) => ({ userId: req.user!.userId, role: req.user!.role });

router.get('/', asyncHandler(async (req, res) => {
  const q = pageQuery.parse(req.query);
  sendSuccess(res, await svc.listActivity(requesterOf(req), { ...given({ kind: q.kind, since: q.since }), page: q.page, limit: q.limit }));
}));

router.get('/alerts', asyncHandler(async (req, res) => {
  sendSuccess(res, await svc.activityAlerts(requesterOf(req)));
}));

router.get('/export.csv', asyncHandler(async (req, res) => {
  const requester = requesterOf(req);
  const entries = await svc.listActivityForExport(requester, given(filterQuery.parse(req.query)));
  await recordAuditLog({
    performedByUserId: requester.userId,
    action: 'EXPORT',
    entityType: 'ActivityLog',
    entityId: 'export',
    newValue: { rows: entries.length },
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="activity-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(svc.buildActivityCsv(entries, requester.role === 'ADMIN'));
}));

export default router;
