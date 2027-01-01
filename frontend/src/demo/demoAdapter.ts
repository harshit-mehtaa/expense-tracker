/**
 * In-browser Axios adapter for standalone static Demo Mode (`VITE_DEMO_MODE === 'true'`).
 * Serves the 3-member Indian family dataset with zero backend or database required,
 * enforces fail-closed member scoping, and returns 403 DEMO_READ_ONLY on mutations.
 */
import { AxiosError, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import {
  CURRENT_FY,
  DEMO_ACCOUNTS,
  DEMO_ACTIVITY_ROWS,
  DEMO_ADMIN,
  DEMO_ASSETS,
  DEMO_CATEGORIES,
  DEMO_CATEGORY_RULES,
  DEMO_EXCHANGE_RATES,
  DEMO_FDS,
  DEMO_GOLD,
  DEMO_IMPORT_HISTORY,
  DEMO_INSURANCE,
  DEMO_INVESTMENTS,
  DEMO_LEARNED_CATEGORIES,
  DEMO_LOAN_PREPAYMENTS,
  DEMO_LOAN_RATE_CHANGES,
  DEMO_MEMBER,
  DEMO_PASSWORD,
  DEMO_RDS,
  DEMO_RECURRING,
  DEMO_SIPS,
  DEMO_SUBSCRIPTIONS,
  DEMO_TRANSACTIONS,
  DEMO_USERS,
  scopeByMember,
  type DemoUser,
} from './demoData';
import {
  build80CTracker,
  build80DSummary,
  buildAdvanceTaxCalendar,
  buildAssetLinkOptions,
  buildCapitalGainSummary,
  buildCashflow,
  buildDailySpend,
  buildDashboardSummary,
  buildDemoBudgets,
  buildDemoCapitalGains,
  buildDemoHouseProperty,
  buildDemoLoanInterestPaid,
  buildDemoOtherIncome,
  buildDemoSubSummary,
  buildFlowBreakdown,
  buildHraCalculation,
  buildInvestedTrend,
  buildITR2Summary,
  buildLinkedPayments,
  buildLoanAmortization,
  buildLoans,
  buildNetWorthSnapshots,
  buildNetWorthStatement,
  buildNetWorthTrend,
  buildNomineesOverview,
  buildPayeeHistory,
  buildPortfolioSummary,
  buildPremiumCalendar,
  buildProfitAndLoss,
  buildRealEstate,
  buildSpendingByCategory,
  buildSpendingByMonth,
  buildTaxProfile,
  buildTaxSummary,
  buildTrialBalance,
  buildUpcomingAlerts,
  deriveLoanFields,
  findVisibleLoan,
  previewLoanPrepayment,
  previewLoanRateChange,
} from './demoAnalytics';

export type DemoSessionRole = 'admin' | 'member' | 'signed_out';

const SESSION_KEY = 'ff_demo_session';
let memorySession: DemoSessionRole = 'admin';

export function getDemoSession(): DemoSessionRole {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (raw === 'admin' || raw === 'member' || raw === 'signed_out') return raw;
  } catch {
    // Storage disabled (private mode / embedded iframe): fall back to memory.
  }
  return memorySession;
}

export function setDemoSession(role: DemoSessionRole): void {
  memorySession = role;
  try {
    window.sessionStorage.setItem(SESSION_KEY, role);
  } catch {
    // Ignore storage write failures.
  }
}

function activeUser(): DemoUser | null {
  const session = getDemoSession();
  if (session === 'signed_out') return null;
  return session === 'member' ? DEMO_MEMBER : DEMO_ADMIN;
}

function parseBody(data: unknown): Record<string, unknown> {
  if (!data) return {};
  if (typeof data === 'string') {
    try {
      const parsed = JSON.parse(data);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return typeof data === 'object' ? (data as Record<string, unknown>) : {};
}

function parseRequest(config: InternalAxiosRequestConfig) {
  const rawUrl = config.url ?? '/';
  const parsed = new URL(rawUrl, 'http://demo.local');
  const path = parsed.pathname.replace(/^\/api(?=\/|$)/i, '').replace(/\/+$/, '') || '/';
  const params: Record<string, string> = {};
  parsed.searchParams.forEach((v, k) => { params[k] = v; });
  if (config.params && typeof config.params === 'object') {
    for (const [k, v] of Object.entries(config.params as Record<string, unknown>)) {
      if (v !== undefined && v !== null && v !== '') params[k] = String(v);
    }
  }
  return {
    method: (config.method ?? 'get').toUpperCase(),
    path,
    params,
  };
}

/** Escape CSV cells and neutralize spreadsheet formula injection (mirrors reportMaths.ts). */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function ok(
  config: InternalAxiosRequestConfig,
  payload: unknown,
  opts: { raw?: boolean; headers?: Record<string, string> } = {},
): AxiosResponse {
  return {
    data: opts.raw ? payload : { success: true, data: payload },
    status: 200,
    statusText: 'OK',
    headers: opts.headers ?? { 'content-type': 'application/json' },
    config,
  };
}

function fail(
  config: InternalAxiosRequestConfig,
  status: number,
  message: string,
  code?: string,
): never {
  const data = { success: false, message, ...(code ? { code } : {}) };
  const response: AxiosResponse = {
    data,
    status,
    statusText: String(status),
    headers: { 'content-type': 'application/json' },
    config,
  };
  throw new AxiosError(message, AxiosError.ERR_BAD_REQUEST, config, undefined, response);
}

interface RouteContext {
  config: InternalAxiosRequestConfig;
  params: Record<string, string>;
  body: Record<string, unknown>;
  user: DemoUser;
  /** Resolved list/aggregate member scope (null = family-wide for ADMIN). */
  memberId: string | null;
  /** Resolved per-person scope (always a user id, e.g. for tax endpoints). */
  personId: string;
  fy: string;
}

type RouteHandler = (ctx: RouteContext) => AxiosResponse;

const splitCsvParam = (val?: string): Set<string> | null => (
  val ? new Set(val.split(',').map((s) => s.trim()).filter(Boolean)) : null
);

function filterTransactions(ctx: RouteContext) {
  let rows = scopeByMember(DEMO_TRANSACTIONS, ctx.memberId);
  const {
    search, type, categoryId, paymentMode, bankAccountId,
    startDate, endDate, loanId, sipId, insurancePolicyId, advanceTaxFy, uncategorized,
  } = ctx.params;
  const types = splitCsvParam(type);
  const categories = splitCsvParam(categoryId);
  const modes = splitCsvParam(paymentMode);
  if (types) rows = rows.filter((t) => types.has(t.type));
  if (categories) rows = rows.filter((t) => t.categoryId !== null && categories.has(t.categoryId));
  if (modes) rows = rows.filter((t) => modes.has(t.paymentMode));
  if (bankAccountId) rows = rows.filter((t) => t.bankAccountId === bankAccountId);
  if (startDate) rows = rows.filter((t) => t.date.slice(0, 10) >= startDate.slice(0, 10));
  if (endDate) rows = rows.filter((t) => t.date.slice(0, 10) <= endDate.slice(0, 10));
  if (loanId) rows = rows.filter((t) => t.loanId === loanId);
  if (sipId) rows = rows.filter((t) => t.sipId === sipId);
  if (insurancePolicyId) rows = rows.filter((t) => t.insurancePolicyId === insurancePolicyId);
  if (advanceTaxFy) rows = rows.filter((t) => t.advanceTaxFy === advanceTaxFy);
  if (uncategorized === 'true') rows = rows.filter((t) => !t.categoryId);
  if (search) {
    const q = search.toLowerCase();
    rows = rows.filter((t) => t.description.toLowerCase().includes(q) || (t.category?.name.toLowerCase().includes(q) ?? false));
  }
  return rows;
}

function filterActivity(ctx: RouteContext) {
  let rows = ctx.memberId
    ? DEMO_ACTIVITY_ROWS.filter((r) => r.who?.id === ctx.memberId)
    : DEMO_ACTIVITY_ROWS;
  if (ctx.params.kind) rows = rows.filter((r) => r.kind === ctx.params.kind);
  if (ctx.params.since) rows = rows.filter((r) => r.at >= ctx.params.since);
  return rows;
}

const EXACT_GET_ROUTES: Record<string, RouteHandler> = {
  '/auth/me': ({ config, user }) => ok(config, user),
  '/users/members': ({ config }) => ok(config, DEMO_USERS.map((u) => ({ id: u.id, name: u.name, colorTag: u.colorTag, isActive: u.isActive }))),
  '/admin/users': ({ config, user }) => {
    if (user.role !== 'ADMIN') fail(config, 403, 'Admin access required', 'FORBIDDEN');
    return ok(config, DEMO_USERS);
  },
  '/admin/backup': ({ config }) => fail(config, 403, 'The demo account is read-only', 'DEMO_READ_ONLY'),

  // Dashboard & Snapshots
  '/dashboard/summary': ({ config, fy, memberId }) => ok(config, buildDashboardSummary(fy, memberId)),
  '/dashboard/cashflow': ({ config, fy, memberId }) => ok(config, buildCashflow(fy, memberId)),
  '/dashboard/upcoming-alerts': ({ config, memberId }) => ok(config, buildUpcomingAlerts(memberId)),
  '/dashboard/daily-spend': ({ config, params, memberId }) => ok(config, buildDailySpend(params.month, memberId)),
  '/dashboard/flow-breakdown': ({ config, fy, params, memberId }) => ok(config, buildFlowBreakdown(fy, params.month, memberId)),
  '/dashboard/linked-payments': ({ config, memberId }) => ok(config, buildLinkedPayments(memberId)),
  '/dashboard/net-worth-trend': ({ config, fy, memberId }) => ok(config, buildNetWorthTrend(fy, memberId)),
  '/snapshots/net-worth': ({ config, memberId }) => ok(config, buildNetWorthSnapshots(memberId)),

  // Transactions & Imports
  '/transactions': (ctx) => {
    const rows = filterTransactions(ctx);
    const limit = Number(ctx.params.limit) || 50;
    const pageRows = rows.slice(0, limit);
    return ok(ctx.config, {
      success: true,
      data: pageRows,
      pagination: { total: rows.length, limit, hasMore: rows.length > limit },
    }, { raw: true });
  },
  '/transactions/summary': (ctx) => {
    const rows = filterTransactions(ctx);
    const spent = rows.filter((t) => t.type === 'EXPENSE').reduce((s, t) => s + Number(t.amount), 0);
    const received = rows.filter((t) => t.type === 'INCOME').reduce((s, t) => s + Number(t.amount), 0);
    return ok(ctx.config, { count: rows.length, spent, received, byDay: [], paid: spent, returned: 0 });
  },
  '/transactions/suggest': ({ config }) => ok(config, { categoryId: null, categorySource: null, paymentMode: null, tags: [] }),
  '/transactions/asset-link-options': ({ config, memberId }) => ok(config, buildAssetLinkOptions(memberId)),
  '/transactions/asset-link-count': ({ config }) => ok(config, { count: 0, recurringRuleCount: 0 }),
  '/transactions/export': (ctx) => {
    const header = 'Date,Description,Type,Amount,Category\n';
    const csv = header + filterTransactions(ctx)
      .map((t) => `${t.date.slice(0, 10)},${csvCell(t.description)},${t.type},${t.amount},${csvCell(t.category?.name ?? '')}`)
      .join('\n');
    return ok(ctx.config, new Blob([csv], { type: 'text/csv;charset=utf-8' }), {
      raw: true,
      headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="transactions-demo.csv"' },
    });
  },
  '/transactions/import/history': ({ config, memberId }) => ok(config, scopeByMember(DEMO_IMPORT_HISTORY, memberId)),

  // Categories, Rules, Recurring, Subscriptions, Budgets
  '/categories': ({ config }) => ok(config, DEMO_CATEGORIES),
  '/category-rules': ({ config, memberId }) => ok(config, scopeByMember(DEMO_CATEGORY_RULES, memberId)),
  '/category-rules/learned': ({ config, memberId }) => ok(
    config,
    scopeByMember(DEMO_LEARNED_CATEGORIES, memberId).map(({ userId: _u, ...rest }) => rest),
  ),
  '/recurring': ({ config, memberId }) => ok(config, scopeByMember(DEMO_RECURRING, memberId)),
  '/subscriptions': ({ config, memberId }) => ok(config, buildDemoSubSummary(memberId)),
  '/budgets': ({ config, memberId }) => ok(config, buildDemoBudgets(memberId)),
  '/budgets/vs-actuals': ({ config, memberId }) => ok(config, buildDemoBudgets(memberId)),

  // Accounts, Deposits, Investments, Assets
  '/accounts': ({ config, memberId }) => ok(config, scopeByMember(DEMO_ACCOUNTS, memberId)),
  '/investments': ({ config, params, memberId }) => {
    let rows = scopeByMember(DEMO_INVESTMENTS, memberId);
    if (params.type) rows = rows.filter((i) => i.type === params.type);
    return ok(config, {
      success: true,
      data: rows,
      pagination: { page: 1, pageSize: 50, limit: 50, total: rows.length, totalPages: 1, hasMore: false },
    }, { raw: true });
  },
  '/investments/portfolio-summary': ({ config, memberId }) => ok(config, buildPortfolioSummary(memberId)),
  '/investments/invested-trend': ({ config, memberId }) => ok(config, buildInvestedTrend(memberId)),
  '/investments/80c-summary': ({ config, fy, personId }) => ok(config, build80CTracker(fy, personId)),
  '/investments/fd': ({ config, memberId }) => ok(config, scopeByMember(DEMO_FDS, memberId)),
  '/investments/rd': ({ config, memberId }) => ok(config, scopeByMember(DEMO_RDS, memberId)),
  '/investments/sip': ({ config, memberId }) => ok(config, scopeByMember(DEMO_SIPS, memberId)),
  '/investments/gold': ({ config, memberId }) => {
    const holdings = scopeByMember(DEMO_GOLD, memberId);
    const totalGrams = holdings.reduce((s, g) => s + Number(g.quantityGrams), 0);
    const totalValue = holdings.reduce((s, g) => s + Number(g.quantityGrams) * Number(g.currentPricePerGram), 0);
    const totalInvested = holdings.reduce((s, g) => s + Number(g.quantityGrams) * Number(g.purchasePricePerGram), 0);
    return ok(config, { holdings, summary: { totalGrams, totalValue, totalInvested, gain: totalValue - totalInvested } });
  },
  '/investments/real-estate': ({ config, memberId }) => {
    const properties = buildRealEstate(memberId);
    const totalValue = properties.reduce((s, p) => s + p.currentValueShare, 0);
    return ok(config, { properties, summary: { totalValue, count: properties.length } });
  },
  '/investments/exchange-rates': ({ config }) => ok(config, DEMO_EXCHANGE_RATES),
  '/assets': ({ config, memberId }) => ok(config, scopeByMember(DEMO_ASSETS, memberId)),

  // Loans & Insurance
  '/loans': ({ config, memberId }) => ok(config, buildLoans(memberId)),
  '/loans/interest-paid': ({ config, fy, memberId }) => ok(config, buildDemoLoanInterestPaid(fy, memberId)),
  '/insurance': ({ config, memberId }) => ok(config, scopeByMember(DEMO_INSURANCE, memberId)),
  '/insurance/premium-calendar': ({ config, memberId }) => ok(config, buildPremiumCalendar(memberId)),
  '/insurance/80d-summary': ({ config, personId }) => ok(config, build80DSummary(personId)),

  // Tax Centre
  '/tax/profile': ({ config, fy, personId }) => ok(config, buildTaxProfile(fy, personId)),
  '/tax/summary': ({ config, fy, personId }) => ok(config, buildTaxSummary(fy, personId)),
  '/tax/80c-tracker': ({ config, fy, personId }) => ok(config, build80CTracker(fy, personId)),
  '/tax/advance-tax-calendar': ({ config, fy }) => ok(config, buildAdvanceTaxCalendar(fy)),
  '/tax/hra-calculator': ({ config, params }) => ok(config, buildHraCalculation(params)),
  '/tax/capital-gains': ({ config, fy, personId }) => ok(config, buildDemoCapitalGains(fy, personId)),
  '/tax/capital-gains/summary': ({ config, fy, personId }) => ok(config, buildCapitalGainSummary(fy, personId)),
  '/tax/other-income': ({ config, fy, personId }) => ok(config, buildDemoOtherIncome(fy, personId)),
  '/tax/other-income/summary': ({ config, fy, personId }) => ok(config, buildITR2Summary(fy, personId).scheduleOS),
  '/tax/house-property': ({ config, fy, personId }) => ok(config, buildDemoHouseProperty(fy, personId)),
  '/tax/house-property/summary': ({ config, fy, personId }) => ok(config, buildITR2Summary(fy, personId).scheduleHP),
  '/tax/foreign-assets': ({ config }) => ok(config, []),
  '/tax/foreign-assets/summary': ({ config }) => ok(config, { count: 0, totalClosingValueINR: 0, totalIncomeAccruedINR: 0, byCategory: {} }),
  '/tax/itr2-summary': ({ config, fy, personId }) => ok(config, buildITR2Summary(fy, personId)),

  // Reports
  '/reports/profit-and-loss': ({ config, fy, memberId }) => ok(config, buildProfitAndLoss(fy, memberId)),
  '/reports/trial-balance': ({ config, fy, memberId }) => ok(config, buildTrialBalance(fy, memberId)),
  '/reports/spending-by-category': ({ config, fy, params, memberId }) => ok(config, buildSpendingByCategory(fy, memberId, params.month)),
  '/reports/spending-by-month': ({ config, fy, memberId }) => ok(config, buildSpendingByMonth(fy, memberId)),
  '/reports/net-worth-statement': ({ config, memberId }) => ok(config, buildNetWorthStatement(memberId)),

  // Nominees, Activity, Documents
  '/nominees': ({ config, memberId }) => ok(config, buildNomineesOverview(memberId)),
  '/activity': (ctx) => {
    const rows = filterActivity(ctx);
    const page = Number(ctx.params.page) || 1;
    const limit = Number(ctx.params.limit) || 25;
    const start = (page - 1) * limit;
    return ok(ctx.config, { rows: rows.slice(start, start + limit), total: rows.length, page, limit });
  },
  '/activity/alerts': ({ config }) => ok(config, { total: 0, accounts: [] }),
  '/activity/export.csv': (ctx) => {
    const rows = filterActivity(ctx);
    const csv = 'At,Who,Kind,Subject\n' + rows
      .map((r) => `${r.at},${csvCell(r.who?.name ?? '')},${r.kind},${csvCell(r.subject ?? '')}`)
      .join('\n');
    return ok(ctx.config, new Blob([csv], { type: 'text/csv;charset=utf-8' }), {
      raw: true,
      headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="activity-demo.csv"' },
    });
  },
  '/documents': ({ config }) => ok(config, []),
};

const PARAM_GET_ROUTES: Array<{ pattern: RegExp; handler: (ctx: RouteContext, id: string) => AxiosResponse }> = [
  {
    pattern: /^\/transactions\/([^/]+)\/payee-history$/,
    handler: ({ config, memberId }, id) => {
      const tx = scopeByMember(DEMO_TRANSACTIONS, memberId).find((t) => t.id === id);
      if (!tx) fail(config, 404, 'Transaction not found');
      return ok(config, buildPayeeHistory(tx));
    },
  },
  {
    pattern: /^\/transactions\/([^/]+)\/suggestion$/,
    handler: ({ config, memberId }, id) => {
      const tx = scopeByMember(DEMO_TRANSACTIONS, memberId).find((t) => t.id === id);
      if (!tx) fail(config, 404, 'Transaction not found');
      return ok(config, { transfer: null, sip: null, policy: null, asset: null, alternatives: { transfer: [], sip: [], policy: [], asset: [] } });
    },
  },
  {
    pattern: /^\/transactions\/([^/]+)\/asset-link-options$/,
    handler: ({ config, memberId }, id) => {
      const tx = scopeByMember(DEMO_TRANSACTIONS, memberId).find((t) => t.id === id);
      if (!tx) fail(config, 404, 'Transaction not found');
      return ok(config, buildAssetLinkOptions(memberId));
    },
  },
  {
    pattern: /^\/loans\/([^/]+)\/amortization-schedule$/,
    handler: ({ config, memberId }, id) => {
      const loan = findVisibleLoan(id, memberId);
      if (!loan) fail(config, 404, 'Loan not found');
      return ok(config, buildLoanAmortization(loan));
    },
  },
  {
    pattern: /^\/loans\/([^/]+)\/prepayments$/,
    handler: ({ config, memberId }, id) => {
      if (!findVisibleLoan(id, memberId)) fail(config, 404, 'Loan not found');
      return ok(config, DEMO_LOAN_PREPAYMENTS[id] ?? []);
    },
  },
  {
    pattern: /^\/loans\/([^/]+)\/rate-changes$/,
    handler: ({ config, memberId }, id) => {
      if (!findVisibleLoan(id, memberId)) fail(config, 404, 'Loan not found');
      return ok(config, DEMO_LOAN_RATE_CHANGES[id] ?? []);
    },
  },
  {
    pattern: /^\/subscriptions\/([^/]+)$/,
    handler: ({ config, memberId }, id) => {
      const sub = scopeByMember(DEMO_SUBSCRIPTIONS, memberId).find((s) => s.id === id);
      if (!sub) fail(config, 404, 'Subscription not found');
      return ok(config, sub);
    },
  },
  {
    pattern: /^\/assets\/([^/]+)$/,
    handler: ({ config, memberId }, id) => {
      const asset = scopeByMember(DEMO_ASSETS, memberId).find((a) => a.id === id);
      if (!asset) fail(config, 404, 'Asset not found');
      return ok(config, asset);
    },
  },
  {
    pattern: /^\/documents\/([^/]+)\/download$/,
    handler: ({ config }, id) => ok(config, new Blob([`Demo document ${id}`], { type: 'text/plain' }), {
      raw: true,
      headers: { 'content-type': 'text/plain', 'content-disposition': `attachment; filename="demo-${id}.txt"` },
    }),
  },
];

export async function demoAdapter(config: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  const { method, path, params } = parseRequest(config);
  const body = parseBody(config.data);

  // Public / session auth routes (handled before requiring an active user)
  if (method === 'GET' && path === '/auth/demo') {
    return ok(config, {
      admin: { email: DEMO_ADMIN.email, password: DEMO_PASSWORD },
      member: { email: DEMO_MEMBER.email, password: DEMO_PASSWORD },
    });
  }
  if (method === 'POST' && path === '/auth/login') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    if (password !== DEMO_PASSWORD) fail(config, 401, 'Invalid email or password');
    if (email === DEMO_ADMIN.email) {
      setDemoSession('admin');
      return ok(config, { user: DEMO_ADMIN, accessToken: 'demo-token-admin' });
    }
    if (email === DEMO_MEMBER.email) {
      setDemoSession('member');
      return ok(config, { user: DEMO_MEMBER, accessToken: 'demo-token-member' });
    }
    fail(config, 401, 'Invalid email or password');
  }
  if (method === 'POST' && path === '/auth/logout') {
    setDemoSession('signed_out');
    return ok(config, null);
  }
  if (method === 'POST' && path === '/auth/refresh') {
    const user = activeUser();
    if (!user) fail(config, 401, 'Not signed in');
    return ok(config, { accessToken: `demo-token-${user.role.toLowerCase()}` });
  }

  const user = activeUser();
  if (!user) fail(config, 401, 'Authentication required');

  const requestedMember = params.targetUserId ?? params.userId ?? null;
  const memberId = user.role === 'MEMBER' ? user.id : requestedMember;
  const personId = user.role === 'MEMBER' ? user.id : (requestedMember ?? user.id);
  const fy = params.fy ?? CURRENT_FY;
  const ctx: RouteContext = { config, params, body, user, memberId, personId, fy };

  // Whitelisted read-only POST routes (mirrors backend/src/config/demo.ts)
  if (method === 'POST') {
    if (path === '/snapshots/net-worth') {
      const snaps = buildNetWorthSnapshots(memberId);
      return ok(config, snaps[snaps.length - 1]);
    }
    if (path === '/loans/derive') return ok(config, deriveLoanFields(body));
    const simMatch = path.match(/^\/loans\/([^/]+)\/(?:prepayment-simulation|prepayments\/preview)$/);
    if (simMatch) {
      const loan = findVisibleLoan(decodeURIComponent(simMatch[1]), memberId);
      if (!loan) fail(config, 404, 'Loan not found');
      return ok(config, previewLoanPrepayment(loan, body));
    }
    const rateMatch = path.match(/^\/loans\/([^/]+)\/rate-changes\/preview$/);
    if (rateMatch) {
      const loan = findVisibleLoan(decodeURIComponent(rateMatch[1]), memberId);
      if (!loan) fail(config, 404, 'Loan not found');
      return ok(config, previewLoanRateChange(loan, body));
    }
    fail(config, 403, 'The demo account is read-only', 'DEMO_READ_ONLY');
  }

  if (method !== 'GET') {
    fail(config, 403, 'The demo account is read-only', 'DEMO_READ_ONLY');
  }

  const exact = EXACT_GET_ROUTES[path];
  if (exact) return exact(ctx);

  for (const route of PARAM_GET_ROUTES) {
    const match = path.match(route.pattern);
    if (match) return route.handler(ctx, decodeURIComponent(match[1]));
  }

  fail(config, 404, `Demo route not found: ${path}`);
}
