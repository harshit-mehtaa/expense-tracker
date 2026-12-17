import { Router } from 'express';
import { z } from 'zod';
import { patchOf } from '../utils/patchSchema';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess, sendCreated, sendNoContent, sendPaginated } from '../utils/response';
import { validateFY } from '../utils/financialYear';
import { resolveTargetUserId, resolveWriteUserId } from '../utils/resolveTargetUserId';
import * as svc from '../services/investmentService';
import { recordAuditLog } from '../services/auditService';
import { unlinkedPaymentsAudit } from '../utils/holderLinks';
import { FDStatus, InvestmentType, RDStatus, SIPStatus } from '@prisma/client';
import { optionalQuery, optionalQueryInt } from '../utils/querySchemas';

// Query schemas: enum filters are checked against the Prisma enums so an unknown value
// is a 422 here rather than a PrismaClientValidationError (500) in the service.
const optionalEnumQuery = <T extends Record<string, string>>(e: T) => optionalQuery(z.nativeEnum(e));
const fdListQuery = z.object({ status: optionalEnumQuery(FDStatus) });
const rdListQuery = z.object({ status: optionalEnumQuery(RDStatus) });
const sipListQuery = z.object({ status: optionalEnumQuery(SIPStatus) });
const investmentListQuery = z.object({ type: optionalEnumQuery(InvestmentType) });
const daysQuery = (fallback: number) =>
  z.object({ days: optionalQueryInt(1, 3650).transform((d) => d ?? fallback) });


const router = Router();
router.use(requireAuth);

// A sale is real money on a real date — same shape wherever it's recorded.
const saleSchema = z.object({
  salePrice: z.number().positive(),
  date: z.string().refine((v) => !Number.isNaN(new Date(v).getTime()), 'Invalid date'),
});

// ─── Portfolio ────────────────────────────────────────────────────────────────

router.get('/portfolio-summary', asyncHandler(async (req, res) => {
  const targetUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  const summary = await svc.getPortfolioSummary(targetUserId, req.user!.userId, req.user!.role);
  sendSuccess(res, summary);
}));

router.get('/invested-trend', asyncHandler(async (req, res) => {
  const { months } = z.object({ months: optionalQueryInt(2, 60) }).parse(req.query);
  const targetUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  sendSuccess(res, await svc.getInvestedTrend(targetUserId, req.user!.userId, req.user!.role, months ?? 24));
}));

router.get('/80c-summary', asyncHandler(async (req, res) => {
  const fy = validateFY(req.query.fy);
  const targetUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  const summary = await svc.get80CSummary(targetUserId, fy, req.user!.userId, req.user!.role);
  sendSuccess(res, summary);
}));

// ─── Exchange Rates ───────────────────────────────────────────────────────────

router.get('/exchange-rates', asyncHandler(async (_req, res) => {
  const rates = await svc.getExchangeRates();
  sendSuccess(res, rates);
}));

router.put('/exchange-rates/:currency', requireAdmin, asyncHandler(async (req, res) => {
  const { currency } = req.params;
  const { rate } = z.object({ rate: z.number().positive() }).parse(req.body);
  const oldRate = await svc.getExchangeRateForAudit(currency.toUpperCase());
  const updated = await svc.upsertExchangeRate(currency.toUpperCase(), rate, req.user!.userId);
  await recordAuditLog({
    performedByUserId: req.user!.userId,
    action: oldRate ? 'UPDATE' : 'CREATE',
    entityType: 'ExchangeRate',
    entityId: updated.id,
    oldValue: oldRate,
    newValue: updated,
  });
  sendSuccess(res, updated);
}));

// ─── FDs ──────────────────────────────────────────────────────────────────────

const fdSchema = z.object({
  bankName: z.string().min(1),
  bankAccountId: z.string().optional(),
  principalAmount: z.number().positive(),
  interestRate: z.number().positive(),
  tenureMonths: z.number().int().positive(),
  startDate: z.string().transform((s) => new Date(s)),
  maturityDate: z.string().transform((s) => new Date(s)),
  interestPayoutType: z.enum(['CUMULATIVE', 'MONTHLY', 'QUARTERLY']).default('CUMULATIVE'),
  isTaxSaver: z.boolean().default(false),
  tdsApplicable: z.boolean().default(true),
  status: z.enum(['ACTIVE', 'MATURED', 'BROKEN']).default('ACTIVE'),
  notes: z.string().optional(),
});

router.get('/fd', asyncHandler(async (req, res) => {
  const { status } = fdListQuery.parse(req.query);
  const targetUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  const fds = await svc.getFDs(targetUserId, req.user!.userId, req.user!.role, status);
  sendSuccess(res, fds);
}));

router.get('/fd/maturing-soon', asyncHandler(async (req, res) => {
  const { days } = daysQuery(30).parse(req.query);
  const fds = await svc.getFDsMaturing(req.user!.userId, days);
  sendSuccess(res, fds);
}));

router.post('/fd', asyncHandler(async (req, res) => {
  const data = fdSchema.parse(req.body);
  const ownerUserId = await resolveWriteUserId(req);
  const fd = await svc.createFD(ownerUserId, data as any);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'CREATE', entityType: 'FixedDeposit', entityId: fd.id, newValue: fd });
  sendCreated(res, fd);
}));

const fdUpdateSchema = patchOf(fdSchema);

router.put('/fd/:id', asyncHandler(async (req, res) => {
  const data = fdUpdateSchema.parse(req.body);
  const oldFd = await svc.getFDForAudit(req.user!.userId, req.params.id, req.user!.role);
  const fd = await svc.updateFD(req.user!.userId, req.params.id, data as any, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'UPDATE', entityType: 'FixedDeposit', entityId: fd.id, oldValue: oldFd, newValue: fd });
  sendSuccess(res, fd);
}));

router.delete('/fd/:id', asyncHandler(async (req, res) => {
  const oldFd = await svc.getFDForAudit(req.user!.userId, req.params.id, req.user!.role);
  const fd = await svc.deleteFD(req.user!.userId, req.params.id, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'DELETE', entityType: 'FixedDeposit', entityId: fd?.id ?? req.params.id, oldValue: oldFd });
  sendNoContent(res);
}));

// ─── RDs ──────────────────────────────────────────────────────────────────────

const rdSchema = z.object({
  bankName: z.string().min(1),
  bankAccountId: z.string().optional(),
  monthlyInstallment: z.number().positive(),
  interestRate: z.number().positive(),
  tenureMonths: z.number().int().positive(),
  startDate: z.string().transform((s) => new Date(s)),
  maturityDate: z.string().transform((s) => new Date(s)),
  status: z.enum(['ACTIVE', 'MATURED', 'CLOSED']).default('ACTIVE'),
  notes: z.string().optional(),
});

router.get('/rd', asyncHandler(async (req, res) => {
  const { status } = rdListQuery.parse(req.query);
  const targetUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  const rds = await svc.getRDs(targetUserId, req.user!.userId, req.user!.role, status);
  sendSuccess(res, rds);
}));

router.post('/rd', asyncHandler(async (req, res) => {
  const data = rdSchema.parse(req.body);
  const ownerUserId = await resolveWriteUserId(req);
  const rd = await svc.createRD(ownerUserId, data as any);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'CREATE', entityType: 'RecurringDeposit', entityId: rd.id, newValue: rd });
  sendCreated(res, rd);
}));

const rdUpdateSchema = patchOf(rdSchema);

router.put('/rd/:id', asyncHandler(async (req, res) => {
  const data = rdUpdateSchema.parse(req.body);
  const oldRd = await svc.getRDForAudit(req.user!.userId, req.params.id, req.user!.role);
  const rd = await svc.updateRD(req.user!.userId, req.params.id, data as any, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'UPDATE', entityType: 'RecurringDeposit', entityId: rd.id, oldValue: oldRd, newValue: rd });
  sendSuccess(res, rd);
}));

router.delete('/rd/:id', asyncHandler(async (req, res) => {
  const oldRd = await svc.getRDForAudit(req.user!.userId, req.params.id, req.user!.role);
  const rd = await svc.deleteRD(req.user!.userId, req.params.id, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'DELETE', entityType: 'RecurringDeposit', entityId: rd?.id ?? req.params.id, oldValue: oldRd });
  sendNoContent(res);
}));

// ─── SIPs ─────────────────────────────────────────────────────────────────────

const sipSchema = z.object({
  investmentId: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().optional(),
  ),
  fundName: z.string().min(1),
  folioNumber: z.string().optional(),
  monthlyAmount: z.number().positive(),
  sipDate: z.number().int().min(1).max(28),
  startDate: z.string().transform((s) => new Date(s)),
  endDate: z.string().transform((s) => new Date(s)).optional(),
  status: z.enum(['ACTIVE', 'PAUSED', 'STOPPED']).default('ACTIVE'),
  bankAccountId: z.string().optional(),
  // Only for the holding a new SIP creates when it names none; never stored on the SIP.
  investmentType: z.enum(['STOCKS_INDIA', 'STOCKS_FOREIGN', 'MUTUAL_FUND', 'ELSS', 'PPF', 'NPS', 'EPF', 'SGB', 'GOLD_ETF', 'BONDS', 'CRYPTO', 'OTHER']).optional(),
});

router.get('/sip', asyncHandler(async (req, res) => {
  const { status } = sipListQuery.parse(req.query);
  const targetUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  // An admin with no member chosen ("Everyone") gets the whole family.
  const effectiveUserId = req.user!.role === 'ADMIN' ? targetUserId : req.user!.userId;
  const sips = await svc.getSIPs(effectiveUserId, status, req.user!.role);
  sendSuccess(res, sips);
}));

router.get('/sip/upcoming', asyncHandler(async (req, res) => {
  const { days } = daysQuery(7).parse(req.query);
  const sips = await svc.getSIPsUpcoming(req.user!.userId, days);
  sendSuccess(res, sips);
}));

router.post('/sip', asyncHandler(async (req, res) => {
  const data = sipSchema.parse(req.body);
  const ownerUserId = await resolveWriteUserId(req);
  const sip = await svc.createSIP(ownerUserId, data as any);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'CREATE', entityType: 'SIP', entityId: sip.id, newValue: sip });
  sendCreated(res, sip);
}));

const sipUpdateSchema = patchOf(sipSchema.omit({ investmentType: true }));

router.put('/sip/:id', asyncHandler(async (req, res) => {
  const data = sipUpdateSchema.parse(req.body);
  const oldSip = await svc.getSIPForAudit(req.user!.userId, req.params.id, req.user!.role);
  const sip = await svc.updateSIP(req.user!.userId, req.params.id, data as any, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'UPDATE', entityType: 'SIP', entityId: sip.id, oldValue: oldSip, newValue: sip });
  sendSuccess(res, sip);
}));

router.delete('/sip/:id', asyncHandler(async (req, res) => {
  const oldSip = await svc.getSIPForAudit(req.user!.userId, req.params.id, req.user!.role);
  const sip = await svc.deleteSIP(req.user!.userId, req.params.id, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'DELETE', entityType: 'SIP', entityId: sip?.id ?? req.params.id, oldValue: oldSip });
  sendNoContent(res);
}));

router.post('/sip/:id/transactions', asyncHandler(async (req, res) => {
  const body = z.object({
    date: z.string().transform((s) => new Date(s)),
    units: z.number().positive(),
    nav: z.number().positive(),
    amount: z.number().positive(),
    type: z.enum(['BUY', 'SELL', 'DIVIDEND']).default('BUY'),
  }).parse(req.body);
  const tx = await svc.addSIPTransaction(req.user!.userId, req.params.id, body, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'CREATE', entityType: 'SIPTransaction', entityId: tx.id, newValue: tx });
  sendCreated(res, tx);
}));

// ─── Investments ──────────────────────────────────────────────────────────────

const investmentSchema = z.object({
  type: z.enum(['STOCKS_INDIA', 'STOCKS_FOREIGN', 'MUTUAL_FUND', 'ELSS', 'PPF', 'NPS', 'EPF', 'SGB', 'GOLD_ETF', 'BONDS', 'CRYPTO', 'OTHER']),
  name: z.string().min(1),
  folioNumber: z.string().optional(),
  isin: z.string().optional(),
  tickerSymbolNSE: z.string().optional(),
  tickerSymbolBSE: z.string().optional(),
  tickerSymbolForeign: z.string().optional(),
  exchange: z.enum(['NSE', 'BSE', 'NYSE', 'NASDAQ', 'LSE', 'SGX', 'OTHER']).optional(),
  currency: z.string().default('INR'),
  unitsOrQuantity: z.number().positive(),
  purchasePricePerUnit: z.number().positive(),
  purchaseDate: z.string().transform((s) => new Date(s)),
  purchaseNav: z.number().optional(),
  purchaseExchangeRate: z.number().optional(),
  currentPricePerUnit: z.number().positive(),
  currentNav: z.number().optional(),
  isTaxSaving: z.boolean().default(false),
  lockInEndDate: z.string().transform((s) => new Date(s)).optional(),
  notes: z.string().optional(),
});

router.get('/', asyncHandler(async (req, res) => {
  const { type } = investmentListQuery.parse(req.query);
  const targetUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  // An admin with no member chosen ("Everyone") gets the whole family.
  const effectiveUserId = req.user!.role === 'ADMIN' ? targetUserId : req.user!.userId;
  const rawPage = Number(req.query.page);
  const rawSize = Number(req.query.pageSize);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize = Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(100, Math.floor(rawSize)) : 25;
  const { items, pagination } = await svc.getInvestments(effectiveUserId, type, page, pageSize, req.user!.role);
  sendPaginated(res, items, pagination);
}));

router.post('/', asyncHandler(async (req, res) => {
  const data = investmentSchema.parse(req.body);
  const ownerUserId = await resolveWriteUserId(req);
  const inv = await svc.createInvestment(ownerUserId, data as any);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'CREATE', entityType: 'Investment', entityId: inv.id, newValue: inv });
  sendCreated(res, inv);
}));

const investmentUpdateSchema = patchOf(investmentSchema);

router.put('/:id', asyncHandler(async (req, res) => {
  const data = investmentUpdateSchema.parse(req.body);
  const oldInv = await svc.getInvestmentForAudit(req.user!.userId, req.params.id, req.user!.role);
  const inv = await svc.updateInvestment(req.user!.userId, req.params.id, data as any, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'UPDATE', entityType: 'Investment', entityId: inv.id, oldValue: oldInv, newValue: inv });
  sendSuccess(res, inv);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const oldInv = await svc.getInvestmentForAudit(req.user!.userId, req.params.id, req.user!.role);
  const inv = await svc.deleteInvestment(req.user!.userId, req.params.id, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'DELETE', entityType: 'Investment', entityId: inv?.id ?? req.params.id, oldValue: oldInv });
  sendNoContent(res);
}));

// ─── Gold ─────────────────────────────────────────────────────────────────────

const goldSchema = z.object({
  type: z.enum(['PHYSICAL', 'SGB', 'GOLD_ETF', 'DIGITAL']),
  description: z.string().optional(),
  quantityGrams: z.number().positive(),
  purchasePricePerGram: z.number().positive(),
  currentPricePerGram: z.number().positive(),
  purchaseDate: z.string().transform((s) => new Date(s)),
  notes: z.string().optional(),
});

router.get('/gold', asyncHandler(async (req, res) => {
  const targetUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  const data = await svc.getGoldHoldings(targetUserId, req.user!.userId, req.user!.role);
  sendSuccess(res, data);
}));

router.post('/gold', asyncHandler(async (req, res) => {
  const data = goldSchema.parse(req.body);
  const ownerUserId = await resolveWriteUserId(req);
  const holding = await svc.createGoldHolding(ownerUserId, data as any);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'CREATE', entityType: 'GoldHolding', entityId: holding.id, newValue: holding });
  sendCreated(res, holding);
}));

// Registered before /gold/:id so "price" is never read as a holding id.
// currentPricePerGram is Decimal(15,2): a ceiling keeps a typo from overflowing the column
// (a 500), and whole paise keep a 0.001 from being stored as ₹0.00 on every holding.
const goldPriceSchema = z.object({
  pricePerGram: z.number().positive().max(10_000_000)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Price must be in whole paise'),
});

router.put('/gold/price', asyncHandler(async (req, res) => {
  const { pricePerGram } = goldPriceSchema.parse(req.body);
  // Same owner resolution as creating a holding: members set their own price, an admin
  // sets the price for the member passed as ?targetUserId= (or their own without it).
  const ownerUserId = await resolveWriteUserId(req);
  const previous = await svc.getGoldPriceTargetsForAudit(ownerUserId);
  const result = await svc.setGoldPricePerGram(ownerUserId, pricePerGram);
  // A bulk change has no single holding id; the owner's id keys the entry, the way
  // other owner-wide writes (routes/recurring.ts) do. Nothing changed, nothing to log.
  if (result.updatedCount > 0) await recordAuditLog({ performedByUserId: req.user!.userId, action: 'UPDATE', entityType: 'GoldHolding', entityId: ownerUserId, oldValue: previous, newValue: result });
  sendSuccess(res, result);
}));

const goldUpdateSchema = patchOf(goldSchema);

router.put('/gold/:id', asyncHandler(async (req, res) => {
  const data = goldUpdateSchema.parse(req.body);
  const oldHolding = await svc.getGoldHoldingForAudit(req.user!.userId, req.params.id, req.user!.role);
  const holding = await svc.updateGoldHolding(req.user!.userId, req.params.id, data as any, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'UPDATE', entityType: 'GoldHolding', entityId: holding.id, oldValue: oldHolding, newValue: holding });
  sendSuccess(res, holding);
}));

router.delete('/gold/:id', asyncHandler(async (req, res) => {
  const oldHolding = await svc.getGoldHoldingForAudit(req.user!.userId, req.params.id, req.user!.role);
  const holding = await svc.deleteGoldHolding(req.user!.userId, req.params.id, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'DELETE', entityType: 'GoldHolding', entityId: holding?.id ?? req.params.id, oldValue: oldHolding });
  sendNoContent(res);
}));

router.post('/gold/:id/sell', asyncHandler(async (req, res) => {
  const data = saleSchema.parse(req.body);
  const oldHolding = await svc.getGoldHoldingForAudit(req.user!.userId, req.params.id, req.user!.role);
  const holding = await svc.recordGoldHoldingSale(req.user!.userId, req.params.id, data, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'UPDATE', entityType: 'GoldHolding', entityId: holding.id, oldValue: oldHolding, newValue: holding });
  sendSuccess(res, holding);
}));

// ─── Real Estate ──────────────────────────────────────────────────────────────

const reOwnerSchema = z.object({
  userId: z.string().min(1),
  sharePercent: z.number().positive().max(100),
});

const reSchema = z.object({
  propertyType: z.enum(['RESIDENTIAL', 'COMMERCIAL', 'LAND', 'PLOT']),
  propertyName: z.string().min(1),
  location: z.string().min(1),
  purchasePrice: z.number().positive(),
  currentValue: z.number().positive(),
  purchaseDate: z.string().transform((s) => new Date(s)),
  loanId: z.string().optional(),
  rentalIncomeMonthly: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
  owners: z.array(reOwnerSchema).min(1).optional(),
});

router.get('/real-estate', asyncHandler(async (req, res) => {
  const targetUserId = await resolveTargetUserId(req, { paramName: 'userId' });
  const data = await svc.getRealEstate(targetUserId, req.user!.userId, req.user!.role);
  sendSuccess(res, data);
}));

router.post('/real-estate', asyncHandler(async (req, res) => {
  const data = reSchema.parse(req.body);
  const ownerUserId = await resolveWriteUserId(req);
  const prop = await svc.createRealEstate(ownerUserId, data as any);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'CREATE', entityType: 'RealEstate', entityId: prop.id, newValue: prop });
  sendCreated(res, prop);
}));

const reUpdateSchema = patchOf(reSchema);

router.put('/real-estate/:id', asyncHandler(async (req, res) => {
  const data = reUpdateSchema.parse(req.body);
  const oldProp = await svc.getRealEstateForAudit(req.user!.userId, req.params.id, req.user!.role);
  const { unlinked, ...prop } = await svc.updateRealEstate(req.user!.userId, req.params.id, data as any, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'UPDATE', entityType: 'RealEstate', entityId: prop.id, oldValue: oldProp, newValue: prop });
  const unlinkAudit = unlinkedPaymentsAudit(req.user!.userId, 'RealEstate', prop.id, unlinked);
  if (unlinkAudit) await recordAuditLog(unlinkAudit);
  sendSuccess(
    res,
    unlinked
      ? {
        ...prop,
        unlinkedPayments: unlinked.count,
        ...(unlinked.recurringRuleCount ? { unlinkedRecurringRules: unlinked.recurringRuleCount } : {}),
      }
      : prop,
  );
}));

router.delete('/real-estate/:id', asyncHandler(async (req, res) => {
  const oldProp = await svc.getRealEstateForAudit(req.user!.userId, req.params.id, req.user!.role);
  const prop = await svc.deleteRealEstate(req.user!.userId, req.params.id, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'DELETE', entityType: 'RealEstate', entityId: prop?.id ?? req.params.id, oldValue: oldProp });
  sendNoContent(res);
}));

router.post('/real-estate/:id/sell', asyncHandler(async (req, res) => {
  const data = saleSchema.parse(req.body);
  const oldProp = await svc.getRealEstateForAudit(req.user!.userId, req.params.id, req.user!.role);
  const prop = await svc.recordRealEstateSale(req.user!.userId, req.params.id, data, req.user!.role);
  await recordAuditLog({ performedByUserId: req.user!.userId, action: 'UPDATE', entityType: 'RealEstate', entityId: prop.id, oldValue: oldProp, newValue: prop });
  sendSuccess(res, prop);
}));

export default router;
