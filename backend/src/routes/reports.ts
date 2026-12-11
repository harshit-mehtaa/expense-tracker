import { Router, Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';
import { requireAuth } from '../middleware/auth';
import { computeNetWorthStatement, getProfitAndLoss, getTrialBalance } from '../services/dashboardService';
import { prisma } from '../config/prisma';
import { getFYRange, getISTMonthRange, isMonthInFY, validateFY } from '../utils/financialYear';
import { AppError } from '../utils/AppError';
import { resolveTargetUserId } from '../utils/resolveTargetUserId';
import { getNetExpenseByUserCategory, getNetExpenseByUserCategoryMonth } from '../utils/refundReporting';

const router = Router();
router.use(requireAuth);

function compareCategoryNames(a: string, b: string) {
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

router.get(
  '/spending-by-category',
  asyncHandler(async (req: Request, res: Response) => {
    const fy = validateFY(req.query.fy);
    const fyRange = getFYRange(fy);
    // Optional `month=YYYY-MM` narrows the FY to one month (Home's "Where December
    // went"). It must lie inside the FY, so the two filters can never disagree.
    let range: { gte: Date; lt: Date } = { gte: fyRange.start, lt: fyRange.end };
    if (req.query.month !== undefined) {
      if (!isMonthInFY(req.query.month, fy)) {
        throw AppError.badRequest('month must be YYYY-MM within the financial year');
      }
      const month = getISTMonthRange(req.query.month)!;
      range = { gte: month.start, lt: month.end };
    }
    const { userId, role } = req.user!;
    const targetUserId = await resolveTargetUserId(req);
    const effectiveUserId = role === 'ADMIN' ? targetUserId : userId;
    const userFilter = effectiveUserId ? { userId: effectiveUserId } : {};

    const expenseMap = await getNetExpenseByUserCategory(userFilter, range);
    const data = [...expenseMap.entries()]
      .map(([key, total]) => ({ categoryId: key.split(':')[1] || null, total }))
      .reduce((acc, row) => {
        const existing = acc.find((item) => item.categoryId === row.categoryId);
        if (existing) existing.total += row.total;
        else acc.push(row);
        return acc;
      }, [] as { categoryId: string | null; total: number }[])
      .sort((a, b) => b.total - a.total);

    const categories = await prisma.category.findMany({
      where: { id: { in: data.map((d) => d.categoryId!).filter(Boolean) } },
    });
    const catMap = Object.fromEntries(categories.map((c) => [c.id, c]));

    const result = data
      .map((d) => ({
        categoryId: d.categoryId,
        category: d.categoryId ? catMap[d.categoryId] : null,
        total: d.total,
      }))
      .sort((a, b) => compareCategoryNames(a.category?.name ?? 'Uncategorized', b.category?.name ?? 'Uncategorized'));

    sendSuccess(res, result);
  }),
);

// Net spending per member × category × FY month (April first). One request feeds
// Reports' category-by-month table, its budget running total and its per-member split,
// instead of twelve calls to /spending-by-category?month=. Ids only: the page already
// holds the category list and the member list.
router.get(
  '/spending-by-month',
  asyncHandler(async (req: Request, res: Response) => {
    const fy = validateFY(req.query.fy);
    const { start, end } = getFYRange(fy);
    const { userId, role } = req.user!;
    const targetUserId = await resolveTargetUserId(req);
    const effectiveUserId = role === 'ADMIN' ? targetUserId : userId;
    const rows = await getNetExpenseByUserCategoryMonth(
      effectiveUserId ? { userId: effectiveUserId } : {},
      { gte: start, lte: end },
    );
    sendSuccess(res, { fy, rows });
  }),
);

router.get(
  '/net-worth-statement',
  asyncHandler(async (req: Request, res: Response) => {
    const { userId, role } = req.user!;
    const targetUserId = await resolveTargetUserId(req);
    const effectiveUserId = role === 'ADMIN' ? targetUserId : userId;
    const statement = await computeNetWorthStatement(effectiveUserId);
    sendSuccess(res, statement);
  }),
);

router.get(
  '/profit-and-loss',
  asyncHandler(async (req: Request, res: Response) => {
    const fy = validateFY(req.query.fy);
    const { userId, role } = req.user!;
    const targetUserId = await resolveTargetUserId(req);
    const data = await getProfitAndLoss(userId, role, fy, targetUserId);
    sendSuccess(res, data);
  }),
);

router.get(
  '/trial-balance',
  asyncHandler(async (req: Request, res: Response) => {
    const fy = validateFY(req.query.fy);
    const { userId, role } = req.user!;
    const targetUserId = await resolveTargetUserId(req);
    const data = await getTrialBalance(userId, role, fy, targetUserId);
    sendSuccess(res, data);
  }),
);

export default router;
