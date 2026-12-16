import { Router, Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/response';
import { requireAuth } from '../middleware/auth';
import * as dashboardService from '../services/dashboardService';
import * as moneyFlowService from '../services/moneyFlowService';
import { getNetWorthTrend } from '../services/netWorthTrendService';
import { z } from 'zod';
import { defaultMonthInFY, getCurrentFY, isMonthInFY } from '../utils/financialYear';
import { optionalQuery, optionalQueryFY, optionalQueryInt } from '../utils/querySchemas';
import { resolveTargetUserId } from '../utils/resolveTargetUserId';

const router = Router();
router.use(requireAuth);

const fyQuery = z.object({ fy: optionalQueryFY() });

const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM');

const dailySpendQuery = z.object({
  month: optionalQuery(MONTH),
  // Only `true` means anything, so any other value is a typo worth a 422.
  budgeted: optionalQuery(z.literal('true')).transform((v) => v === 'true'),
});

const flowBreakdownQuery = z.object({ fy: optionalQueryFY(), month: optionalQuery(MONTH) })
  .refine((q) => !q.month || isMonthInFY(q.month, q.fy ?? getCurrentFY()), {
    message: 'month must be within the financial year',
    path: ['month'],
  });

router.get(
  '/summary',
  asyncHandler(async (req: Request, res: Response) => {
    const targetUserId = await resolveTargetUserId(req);
    const summary = await dashboardService.getDashboardSummary(
      req.user!.userId,
      req.user!.role,
      fyQuery.parse(req.query).fy,
      targetUserId,
    );
    sendSuccess(res, summary);
  }),
);

router.get(
  '/cashflow',
  asyncHandler(async (req: Request, res: Response) => {
    const targetUserId = await resolveTargetUserId(req);
    const cashflow = await dashboardService.getCashflow(
      req.user!.userId,
      req.user!.role,
      fyQuery.parse(req.query).fy,
      targetUserId,
    );
    sendSuccess(res, cashflow);
  }),
);

// How many days ahead reminders look: a week up to about four months.
const alertsQuery = z.object({ days: optionalQueryInt(7, 120) });

router.get(
  '/upcoming-alerts',
  asyncHandler(async (req: Request, res: Response) => {
    const { days } = alertsQuery.parse(req.query);
    const targetUserId = await resolveTargetUserId(req);
    const alerts = await dashboardService.getUpcomingAlerts(
      req.user!.userId,
      req.user!.role,
      targetUserId,
      days,
    );
    sendSuccess(res, alerts);
  }),
);

// Net spending per IST day of one month (this month by default), for Home's strip.
router.get(
  '/daily-spend',
  asyncHandler(async (req: Request, res: Response) => {
    const q = dailySpendQuery.parse(req.query);
    const targetUserId = await resolveTargetUserId(req);
    const result = await moneyFlowService.getDailySpend(
      req.user!.userId,
      req.user!.role,
      q.month ?? defaultMonthInFY(getCurrentFY()),
      q.budgeted,
      targetUserId,
    );
    sendSuccess(res, result);
  }),
);

// Committed outflows (EMIs, prepayments, premiums, advance tax, transfers, SIPs).
router.get(
  '/flow-breakdown',
  asyncHandler(async (req: Request, res: Response) => {
    const q = flowBreakdownQuery.parse(req.query);
    const targetUserId = await resolveTargetUserId(req);
    const result = await moneyFlowService.getFlowBreakdown(
      req.user!.userId,
      req.user!.role,
      q.fy ?? getCurrentFY(),
      q.month,
      targetUserId,
    );
    sendSuccess(res, result);
  }),
);

// Reports' "Linked payments": per loan, SIP, policy and subscription, what its rows paid.
router.get(
  '/linked-payments',
  asyncHandler(async (req: Request, res: Response) => {
    const q = flowBreakdownQuery.parse(req.query);
    const targetUserId = await resolveTargetUserId(req);
    const result = await moneyFlowService.getLinkedPayments(
      req.user!.userId,
      req.user!.role,
      q.fy ?? getCurrentFY(),
      q.month,
      targetUserId,
    );
    sendSuccess(res, result);
  }),
);

// Net worth by month across an FY, with today's figure and its change since the month
// and the FY began. Family-wide figures sum members, carrying a missing month forward.
router.get(
  '/net-worth-trend',
  asyncHandler(async (req: Request, res: Response) => {
    const fy = fyQuery.parse(req.query).fy ?? getCurrentFY();
    const targetUserId = await resolveTargetUserId(req);
    sendSuccess(res, await getNetWorthTrend(req.user!.userId, req.user!.role, fy, targetUserId));
  }),
);

export default router;
