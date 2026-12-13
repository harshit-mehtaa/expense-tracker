import { Router } from 'express';
import { z } from 'zod';
import { patchOf } from '../utils/patchSchema';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess, sendCreated, sendNoContent } from '../utils/response';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/AppError';
import { getCurrentFY, isMonthInFY, defaultMonthInFY, getBudgetPeriodRange } from '../utils/financialYear';
import { recordAuditLog } from '../services/auditService';
import { ownerScopedWhere, resolveTargetUserId, resolveWriteUserId } from '../utils/resolveTargetUserId';
import { getNetExpenseByUserCategory } from '../utils/refundReporting';

const router = Router();
router.use(requireAuth);

// userName is non-optional: both callers below build it as `user?.name ?? ''` after the
// spread, so it is always a string by the time it reaches here. Typing it as optional
// would invite a `?? ''` fallback that can never run.
function compareBudgetCategoryNames(
  a: { category?: { name?: string | null } | null; userName: string },
  b: { category?: { name?: string | null } | null; userName: string },
) {
  const categoryCompare = (a.category?.name ?? 'Unknown').localeCompare(b.category?.name ?? 'Unknown', undefined, {
    sensitivity: 'base',
  });
  if (categoryCompare !== 0) return categoryCompare;
  return a.userName.localeCompare(b.userName, undefined, { sensitivity: 'base' });
}

const budgetSchema = z.object({
  categoryId: z.string(),
  amount: z.number().positive(),
  period: z.enum(['MONTHLY', 'QUARTERLY', 'YEARLY', 'FY']),
  fyYear: z.string().optional(),
  startDate: z.string().transform((s) => new Date(s)).optional(),
  endDate: z.string().transform((s) => new Date(s)).optional(),
});

router.get('/', asyncHandler(async (req, res) => {
  const targetUserId = await resolveTargetUserId(req);
  const effectiveUserId = req.user!.role === 'ADMIN' ? targetUserId : req.user!.userId;
  const budgets = await prisma.budget.findMany({
    where: effectiveUserId ? { userId: effectiveUserId } : {},
    include: { category: { include: { parent: true } }, user: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
  });
  const result = budgets
    .map(({ user, ...budget }) => ({ ...budget, userName: user?.name ?? '' }))
    .sort(compareBudgetCategoryNames);
  sendSuccess(res, result);
}));

const CUID_RE = /^[a-z0-9]{20,30}$/i;

router.get('/vs-actuals', asyncHandler(async (req, res) => {
  const fyRaw = req.query.fy;
  const fy = (typeof fyRaw === 'string' && /^\d{4}-\d{2}$/.test(fyRaw)) ? fyRaw : getCurrentFY();
  // Each budget is measured over its own period around this month: a monthly budget
  // over the month, a quarterly one over its FY quarter, a yearly/FY one over the year.
  const monthRaw = req.query.month;
  if (monthRaw !== undefined && !isMonthInFY(monthRaw, fy)) {
    throw AppError.badRequest('month must be YYYY-MM within the financial year');
  }
  const month = monthRaw !== undefined ? (monthRaw as string) : defaultMonthInFY(fy);

  let effectiveUserId: string | undefined;
  if (req.user!.role === 'ADMIN') {
    if (req.query.targetUserId) {
      const raw = req.query.targetUserId as string;
      if (!CUID_RE.test(raw)) throw AppError.badRequest('Invalid targetUserId format');
      const target = await prisma.user.findFirst({ where: { id: raw, deletedAt: null } });
      if (!target) throw AppError.notFound('User');
      effectiveUserId = raw;
    }
    // else family-wide: effectiveUserId stays undefined
  } else {
    effectiveUserId = req.user!.userId;
  }

  const budgets = await prisma.budget.findMany({
    where: effectiveUserId ? { userId: effectiveUserId } : {},
    include: { category: { include: { parent: true } }, user: { select: { name: true } } },
  });

  // One aggregate per period in use (at most four), each over that period's range.
  const userFilter = effectiveUserId ? { userId: effectiveUserId } : {};
  const periods = [...new Set(budgets.map((b) => b.period))];
  const byPeriod = new Map(await Promise.all(periods.map(async (period) => {
    const range = getBudgetPeriodRange(period, month, fy);
    const actuals = await getNetExpenseByUserCategory(
      userFilter,
      { gte: range.start, lt: range.end },
      budgets.filter((b) => b.period === period).map((b) => b.categoryId),
    );
    return [period, { range, actuals }] as const;
  })));

  const result = budgets
    .map(({ user, ...b }) => {
      const { range, actuals } = byPeriod.get(b.period)!;
      const actual = actuals.get(`${b.userId}:${b.categoryId}`) ?? 0;
      return {
        ...b,
        userName: user?.name ?? '',
        periodStart: range.start,
        periodEnd: range.end,
        actual,
        remaining: Math.max(Number(b.amount) - actual, 0),
        pctUsed: Number(b.amount) > 0 ? (actual / Number(b.amount)) * 100 : 0,
      };
    })
    .sort(compareBudgetCategoryNames);

  sendSuccess(res, result);
}));

router.post('/', asyncHandler(async (req, res) => {
  const data = budgetSchema.parse(req.body);
  const ownerUserId = await resolveWriteUserId(req);
  const budget = await prisma.budget.create({ data: { ...data, userId: ownerUserId } });
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'CREATE',
    entityType: 'Budget',
    entityId: budget.id,
    newValue: budget,
  });
  sendCreated(res, budget);
}));

const budgetUpdateSchema = patchOf(budgetSchema);

router.put('/:id', asyncHandler(async (req, res) => {
  const b = await prisma.budget.findFirst({ where: ownerScopedWhere(req.params.id, req.user!.userId, req.user!.role) });
  if (!b) throw AppError.notFound('Budget');
  const data = budgetUpdateSchema.parse(req.body);
  const updated = await prisma.budget.update({ where: { id: req.params.id }, data });
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'UPDATE',
    entityType: 'Budget',
    entityId: updated.id,
    oldValue: b,
    newValue: updated,
  });
  sendSuccess(res, updated);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const b = await prisma.budget.findFirst({ where: ownerScopedWhere(req.params.id, req.user!.userId, req.user!.role) });
  if (!b) throw AppError.notFound('Budget');
  await prisma.budget.delete({ where: { id: req.params.id } });
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: 'DELETE',
    entityType: 'Budget',
    entityId: b.id,
    oldValue: b,
  });
  sendNoContent(res);
}));

export default router;
