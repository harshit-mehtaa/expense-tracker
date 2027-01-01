import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { demoAdapter, getDemoSession, setDemoSession } from '@/demo/demoAdapter';
import { DEMO_ADMIN, DEMO_CATEGORIES, DEMO_MEMBER, DEMO_PARENT, DEMO_PASSWORD } from '@/demo/demoData';
import { monthlyEnvelopes } from '@/components/home/BudgetCard';
import { normalizePolicy } from '@/api/insurance';
import { normalizeLoan } from '@/api/loans';
import { describeActivity } from '@/lib/activitySentence';
import { netWorthLines } from '@/lib/memberNetWorth';
import { categorySeries, spendingByMember } from '@/lib/reportMaths';
import { allocate80D } from '@/lib/taxPlanning';

function cfg(
  method: string,
  url: string,
  opts: { params?: Record<string, unknown>; data?: unknown } = {},
): InternalAxiosRequestConfig {
  return {
    method,
    url,
    params: opts.params,
    data: opts.data,
    headers: new AxiosHeaders(),
  };
}

describe('demoAdapter — auth lifecycle & sessionStorage', () => {
  beforeEach(() => {
    setDemoSession('admin');
    window.sessionStorage.clear();
  });

  it('defaults to Demo Admin on a fresh visit and restores via /auth/refresh + /auth/me', async () => {
    expect(getDemoSession()).toBe('admin');
    const refreshed = await demoAdapter(cfg('post', '/auth/refresh'));
    expect(refreshed.data.data.accessToken).toBe('demo-token-admin');
    const me = await demoAdapter(cfg('get', '/auth/me'));
    expect(me.data.data.email).toBe(DEMO_ADMIN.email);
  });

  it('returns both demo logins from GET /auth/demo', async () => {
    const res = await demoAdapter(cfg('get', '/auth/demo'));
    expect(res.data.data).toEqual({
      admin: { email: DEMO_ADMIN.email, password: DEMO_PASSWORD },
      member: { email: DEMO_MEMBER.email, password: DEMO_PASSWORD },
    });
  });

  it('signs out to 401 and allows switching to Demo Member or back to Demo Admin', async () => {
    await demoAdapter(cfg('post', '/auth/logout'));
    expect(getDemoSession()).toBe('signed_out');
    await expect(demoAdapter(cfg('post', '/auth/refresh'))).rejects.toMatchObject({ response: { status: 401 } });
    await expect(demoAdapter(cfg('get', '/auth/me'))).rejects.toMatchObject({ response: { status: 401 } });

    await expect(
      demoAdapter(cfg('post', '/auth/login', { data: JSON.stringify({ email: DEMO_ADMIN.email, password: 'wrong' }) })),
    ).rejects.toMatchObject({ response: { status: 401 } });
    await expect(
      demoAdapter(cfg('post', '/auth/login', { data: JSON.stringify({ email: 'nobody@user.local', password: DEMO_PASSWORD }) })),
    ).rejects.toMatchObject({ response: { status: 401 } });

    const memberLogin = await demoAdapter(
      cfg('post', '/auth/login', { data: JSON.stringify({ email: DEMO_MEMBER.email, password: DEMO_PASSWORD }) }),
    );
    expect(memberLogin.data.data.user.role).toBe('MEMBER');
    expect(getDemoSession()).toBe('member');

    const adminLogin = await demoAdapter(
      cfg('post', '/auth/login', { data: { email: DEMO_ADMIN.email, password: DEMO_PASSWORD } }),
    );
    expect(adminLogin.data.data.user.role).toBe('ADMIN');
    expect(getDemoSession()).toBe('admin');
  });

  it('falls back to in-memory session when sessionStorage throws', () => {
    const getSpy = vi.spyOn(window.sessionStorage, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const setSpy = vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    setDemoSession('member');
    expect(getDemoSession()).toBe('member');
    setDemoSession('admin');
    getSpy.mockRestore();
    setSpy.mockRestore();
  });
});

describe('demoAdapter — consumer contract verification (real frontend helpers)', () => {
  beforeEach(() => {
    setDemoSession('admin');
  });

  it('satisfies Home, Budgets, Reports, Insurance, Investments, Tax, Activity, and Member Home contracts', async () => {
    // 1. Budgets -> Home BudgetCard.monthlyEnvelopes & Budgets.tsx pctUsed
    const budgets = (await demoAdapter(cfg('get', '/budgets/vs-actuals'))).data.data;
    const envelopes = monthlyEnvelopes(budgets);
    expect(envelopes.length).toBeGreaterThan(0);
    expect(budgets.every((b: { category: { name: string }; pctUsed: number }) => typeof b.category.name === 'string' && Number.isFinite(b.pctUsed))).toBe(true);

    // 2. Reports spending-by-month -> reportMaths.categorySeries & spendingByMember
    const spendByMonth = (await demoAdapter(cfg('get', '/reports/spending-by-month'))).data.data;
    const series = categorySeries(spendByMonth.rows, DEMO_CATEGORIES);
    expect(series.length).toBeGreaterThan(0);
    expect(spendingByMember(spendByMonth.rows).length).toBe(3);

    // 3. Reports trial-balance is balanced
    const tb = (await demoAdapter(cfg('get', '/reports/trial-balance'))).data.data;
    expect(tb.totals.totalDebits).toBe(tb.totals.totalCredits);

    // 4. NetWorthStatement -> memberNetWorth.netWorthLines & assets.bankBalances + LoanType liabilities
    const nw = (await demoAdapter(cfg('get', '/reports/net-worth-statement'))).data.data;
    expect(nw.assets.bankBalances).toBeGreaterThan(0);
    expect(nw.creditCardDebt).toBeGreaterThan(0);
    expect(nw.liabilities.HOME).toBe(5420000);
    const lines = netWorthLines(nw);
    expect(lines.some((l) => l.key.startsWith('inv-'))).toBe(true);
    expect(lines.some((l) => l.key.startsWith('gold-'))).toBe(true);
    expect(lines.some((l) => l.key.startsWith('property-'))).toBe(true);
    expect(lines.some((l) => l.key.startsWith('asset-'))).toBe(true);

    // 5. Cashflow uses 1-indexed calendar monthIndex (Apr=4..Dec=12, Jan=1..Mar=3)
    const cashflow = (await demoAdapter(cfg('get', '/dashboard/cashflow'))).data.data;
    expect(cashflow.map((m: { monthIndex: number }) => m.monthIndex)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3]);

    // 6. Insurance policies -> normalizePolicy, PolicyNomination object, ANNUALLY, numeric due day, allocate80D
    const policies = (await demoAdapter(cfg('get', '/insurance'))).data.data.map(normalizePolicy);
    expect(policies.every((p: { nomination?: { nominees: unknown[] } | null; premiumFrequency: string; premiumDueDate?: number }) => (
      Array.isArray(p.nomination?.nominees)
      && p.premiumFrequency === 'ANNUALLY'
      && typeof p.premiumDueDate === 'number'
    ))).toBe(true);
    const d80 = (await demoAdapter(cfg('get', '/insurance/80d-summary'))).data.data;
    expect(allocate80D(d80.policies).length).toBeGreaterThan(0);

    // 7. Investments XIRR stored as decimal fraction (0..1, not 1840%) & valid types
    const invs = (await demoAdapter(cfg('get', '/investments'))).data.data;
    expect(invs.every((i: { xirr: number }) => i.xirr > 0 && i.xirr < 1)).toBe(true);
    const portfolio = (await demoAdapter(cfg('get', '/investments/portfolio-summary'))).data.data;
    expect(portfolio.xirr).toBeLessThan(1);

    // 8. Activity log -> describeActivity produces real import count
    const activity = (await demoAdapter(cfg('get', '/activity'))).data.data;
    const importSentence = describeActivity(activity.rows[1]);
    expect(importSentence).toContain('28');

    // 9. Tax Centre fields match TaxProfileForm, 80C tracker breakdown, AdvanceTax percentageDue, Schedule CG entries
    const profile = (await demoAdapter(cfg('get', '/tax/profile'))).data.data;
    expect(profile.taxPaidTds).toBeGreaterThan(0);
    expect(profile.cityType).toBe('METRO');
    const c80 = (await demoAdapter(cfg('get', '/tax/80c-tracker'))).data.data;
    expect(c80.total).toBe(150000);
    expect(c80.breakdown.epf).toBeGreaterThan(0);
    const advCal = (await demoAdapter(cfg('get', '/tax/advance-tax-calendar'))).data.data;
    expect(advCal.map((q: { percentageDue: number }) => q.percentageDue)).toEqual([15, 45, 75, 100]);
    const cgSummary = (await demoAdapter(cfg('get', '/tax/capital-gains/summary'))).data.data;
    expect(cgSummary.entries).toHaveLength(1);

    // 10. Loans normalize cleanly
    const loans = (await demoAdapter(cfg('get', '/loans'))).data.data.map(normalizeLoan);
    expect(loans).toHaveLength(2);
  });
});

describe('demoAdapter — complete GET route coverage, filters & fail-closed scoping', () => {
  beforeEach(() => {
    setDemoSession('admin');
  });

  const ALL_EXACT_GET_PATHS = [
    '/auth/me',
    '/users/members',
    '/admin/users',
    '/dashboard/summary',
    '/dashboard/cashflow',
    '/dashboard/upcoming-alerts',
    '/dashboard/daily-spend',
    '/dashboard/flow-breakdown',
    '/dashboard/linked-payments',
    '/dashboard/net-worth-trend',
    '/snapshots/net-worth',
    '/transactions',
    '/transactions/summary',
    '/transactions/suggest',
    '/transactions/asset-link-options',
    '/transactions/asset-link-count',
    '/transactions/import/history',
    '/categories',
    '/category-rules',
    '/category-rules/learned',
    '/recurring',
    '/subscriptions',
    '/budgets',
    '/budgets/vs-actuals',
    '/accounts',
    '/investments',
    '/investments/portfolio-summary',
    '/investments/invested-trend',
    '/investments/80c-summary',
    '/investments/fd',
    '/investments/rd',
    '/investments/sip',
    '/investments/gold',
    '/investments/real-estate',
    '/investments/exchange-rates',
    '/assets',
    '/loans',
    '/loans/interest-paid',
    '/insurance',
    '/insurance/premium-calendar',
    '/insurance/80d-summary',
    '/tax/profile',
    '/tax/summary',
    '/tax/80c-tracker',
    '/tax/advance-tax-calendar',
    '/tax/hra-calculator?basicSalary=900000&hraReceived=360000&rentPaid=300000&city=metro',
    '/tax/capital-gains',
    '/tax/capital-gains/summary',
    '/tax/other-income',
    '/tax/other-income/summary',
    '/tax/house-property',
    '/tax/house-property/summary',
    '/tax/foreign-assets',
    '/tax/foreign-assets/summary',
    '/tax/itr2-summary',
    '/reports/profit-and-loss',
    '/reports/trial-balance',
    '/reports/spending-by-category',
    '/reports/spending-by-month',
    '/reports/net-worth-statement',
    '/nominees',
    '/activity',
    '/activity/alerts',
    '/documents',
  ];

  it('serves every exact GET route for Admin, Member scope, and Parent scope', async () => {
    for (const path of ALL_EXACT_GET_PATHS) {
      const res = await demoAdapter(cfg('get', path));
      expect(res.status, path).toBe(200);
      expect(res.data.success, path).toBe(true);
    }

    for (const memberId of [DEMO_MEMBER.id, DEMO_PARENT.id]) {
      const accounts = await demoAdapter(cfg('get', '/accounts', { params: { userId: memberId } }));
      expect(accounts.data.data.every((a: { userId: string }) => a.userId === memberId)).toBe(true);
      await demoAdapter(cfg('get', '/dashboard/summary', { params: { targetUserId: memberId } }));
      await demoAdapter(cfg('get', `/tax/profile?fy=2026-27&targetUserId=${memberId}`));
      await demoAdapter(cfg('get', `/tax/summary?fy=2026-27&targetUserId=${memberId}`));
      await demoAdapter(cfg('get', `/tax/itr2-summary?fy=2026-27&targetUserId=${memberId}`));
      await demoAdapter(cfg('get', `/tax/capital-gains?fy=2026-27&targetUserId=${memberId}`));
      await demoAdapter(cfg('get', `/tax/other-income?fy=2026-27&targetUserId=${memberId}`));
      await demoAdapter(cfg('get', `/tax/house-property?fy=2026-27&targetUserId=${memberId}`));
      await demoAdapter(cfg('get', `/tax/80c-tracker?fy=2026-27&targetUserId=${memberId}`));
      await demoAdapter(cfg('get', '/nominees', { params: { userId: memberId } }));
      const re = await demoAdapter(cfg('get', '/investments/real-estate', { params: { userId: memberId } }));
      if (memberId === DEMO_MEMBER.id) {
        expect(re.data.data.properties[0].sharePercent).toBe(40);
        expect(re.data.data.properties[0].currentValueShare).toBe(4960000);
      } else {
        expect(re.data.data.properties).toHaveLength(0);
      }
      await demoAdapter(cfg('get', '/reports/spending-by-month', { params: { fy: '2026-27', targetUserId: memberId } }));
      await demoAdapter(cfg('get', '/reports/spending-by-category', { params: { fy: '2026-27', month: '2026-04', targetUserId: memberId } }));
      await demoAdapter(cfg('get', '/dashboard/flow-breakdown', { params: { fy: '2026-27', month: '2026-04', targetUserId: memberId } }));
    }
  });

  it('supports multi-select filters, date-range filters, and accurate hasMore pagination on /transactions', async () => {
    const multi = await demoAdapter(cfg('get', '/transactions', {
      params: { type: 'INCOME,EXPENSE', categoryId: 'cat-groceries,cat-dining', paymentMode: 'UPI,CARD', limit: 2 },
    }));
    expect(multi.data.data).toHaveLength(2);
    expect(multi.data.pagination.hasMore).toBe(true);
    expect(multi.data.pagination.total).toBeGreaterThan(2);

    const dateFiltered = await demoAdapter(cfg('get', '/transactions', {
      params: { startDate: '2020-01-01', endDate: '2020-01-02' },
    }));
    expect(dateFiltered.data.data).toHaveLength(0);

    await demoAdapter(cfg('get', '/transactions', { params: { bankAccountId: 'acc-hdfc-arjun', search: 'bigbasket' } }));
    await demoAdapter(cfg('get', '/transactions', { params: { loanId: 'loan-home' } }));
    await demoAdapter(cfg('get', '/transactions', { params: { sipId: 'sip-1' } }));
    await demoAdapter(cfg('get', '/transactions', { params: { insurancePolicyId: 'pol-health-family' } }));
    await demoAdapter(cfg('get', '/transactions', { params: { advanceTaxFy: '2026-27' } }));
    await demoAdapter(cfg('get', '/transactions', { params: { uncategorized: 'true' } }));

    const invRes = await demoAdapter(cfg('get', '/investments', { params: { type: 'MUTUAL_FUND' } }));
    expect(invRes.data.pagination).toEqual({ page: 1, pageSize: 50, limit: 50, total: 2, totalPages: 1, hasMore: false });

    // Activity kind & since filters
    const actFiltered = await demoAdapter(cfg('get', '/activity', { params: { kind: 'IMPORT', since: '2020-01-01T00:00:00.000Z' } }));
    expect(actFiltered.data.data.rows).toHaveLength(1);
  });

  it('handles parameterized GET routes, Blob exports, and strict 404s', async () => {
    expect((await demoAdapter(cfg('get', '/transactions/tx-1/payee-history'))).status).toBe(200);
    expect((await demoAdapter(cfg('get', '/transactions/tx-1/suggestion'))).status).toBe(200);
    expect((await demoAdapter(cfg('get', '/transactions/tx-1/asset-link-options'))).status).toBe(200);
    expect((await demoAdapter(cfg('get', '/loans/loan-home/amortization-schedule'))).data.data.schedule.length).toBeGreaterThan(0);
    expect((await demoAdapter(cfg('get', '/loans/loan-home/prepayments'))).data.data).toHaveLength(1);
    expect((await demoAdapter(cfg('get', '/loans/loan-home/rate-changes'))).data.data).toHaveLength(1);
    expect((await demoAdapter(cfg('get', '/subscriptions/sub-1'))).data.data.id).toBe('sub-1');
    expect((await demoAdapter(cfg('get', '/assets/asset-car'))).data.data.id).toBe('asset-car');

    for (const path of ['/transactions/export', '/activity/export.csv', '/documents/doc-1/download']) {
      const res = await demoAdapter(cfg('get', path));
      expect(res.data).toBeInstanceOf(Blob);
    }

    for (const missingPath of [
      '/transactions/missing/payee-history',
      '/transactions/missing/suggestion',
      '/transactions/missing/asset-link-options',
      '/loans/missing/amortization-schedule',
      '/loans/missing/prepayments',
      '/loans/missing/rate-changes',
      '/subscriptions/missing',
      '/assets/missing',
      '/no-such-endpoint',
    ]) {
      await expect(demoAdapter(cfg('get', missingPath)), missingPath).rejects.toMatchObject({ response: { status: 404 } });
    }
  });

  it('enforces fail-closed scoping and RBAC across lists, activity, imports, and :id routes for Member sessions', async () => {
    setDemoSession('member');
    const accounts = await demoAdapter(cfg('get', '/accounts', { params: { userId: DEMO_ADMIN.id } }));
    expect(accounts.data.data.every((a: { userId: string }) => a.userId === DEMO_MEMBER.id)).toBe(true);

    const activity = await demoAdapter(cfg('get', '/activity'));
    expect(activity.data.data.rows.every((r: { who: { id: string } }) => r.who.id === DEMO_MEMBER.id)).toBe(true);

    const imports = await demoAdapter(cfg('get', '/transactions/import/history'));
    expect(imports.data.data).toHaveLength(0);

    // Cross-member :id lookups fail closed with 404, and /admin/users returns 403
    await expect(demoAdapter(cfg('get', '/admin/users'))).rejects.toMatchObject({ response: { status: 403 } });
    await expect(demoAdapter(cfg('get', '/subscriptions/sub-1'))).rejects.toMatchObject({ response: { status: 404 } });
    await expect(demoAdapter(cfg('get', '/assets/asset-flat'))).rejects.toMatchObject({ response: { status: 404 } });
    await expect(demoAdapter(cfg('get', '/transactions/tx-1/payee-history'))).rejects.toMatchObject({ response: { status: 404 } });
    await expect(demoAdapter(cfg('post', '/loans/missing/prepayments/preview', { data: { amount: 10000 } }))).rejects.toMatchObject({ response: { status: 404 } });
    await expect(demoAdapter(cfg('post', '/loans/missing/rate-changes/preview', { data: { newRate: 8 } }))).rejects.toMatchObject({ response: { status: 404 } });
  });
});

describe('demoAdapter — read-only POST calculators & write refusals', () => {
  beforeEach(() => {
    setDemoSession('admin');
  });

  it('allows whitelisted read-only POST calculators and net-worth snapshot upsert', async () => {
    const snap = await demoAdapter(cfg('post', '/snapshots/net-worth'));
    expect(snap.data.data.netWorth).toBeGreaterThan(0);

    const derived = await demoAdapter(cfg('post', '/loans/derive', {
      data: JSON.stringify({ principalAmount: 5000000, interestRate: 8.5, tenureMonths: 240, disbursementDate: '2026-04-01' }),
    }));
    expect(derived.data.data.emiAmount).toBeGreaterThan(40000);

    const prepayTenure = await demoAdapter(cfg('post', '/loans/loan-home/prepayments/preview', {
      data: { amount: 500000, mode: 'reduce_tenure' },
    }));
    expect(prepayTenure.data.data.interestSaved).toBeGreaterThan(0);

    const prepayEmi = await demoAdapter(cfg('post', '/loans/loan-home/prepayment-simulation', {
      data: { prepaymentAmount: 500000, mode: 'reduce_emi' },
    }));
    expect(prepayEmi.data.data.newEmi).toBeLessThan(62483);

    const rateOk = await demoAdapter(cfg('post', '/loans/loan-home/rate-changes/preview', {
      data: { newRate: 8.0, adjust: 'KEEP_TENURE' },
    }));
    expect(rateOk.data.data.ok).toBe(true);

    const rateTooHigh = await demoAdapter(cfg('post', '/loans/loan-home/rate-changes/preview', {
      data: { newRate: 25, adjust: 'KEEP_EMI' },
    }));
    expect(rateTooHigh.data.data.ok).toBe(false);

    const hra = await demoAdapter(cfg('get', '/tax/hra-calculator', {
      params: { basicSalary: 600000, hraReceived: 200000, rentPaid: 240000, city: 'non-metro' },
    }));
    expect(hra.data.data.exempt).toBe(180000);
  });

  it('rejects writes and /admin/backup with real AxiosError 403 DEMO_READ_ONLY', async () => {
    for (const [method, url] of [
      ['get', '/admin/backup'],
      ['post', '/transactions'],
      ['put', '/accounts/acc-hdfc-arjun'],
      ['patch', '/loans/loan-home'],
      ['delete', '/loans/loan-home'],
      ['post', '/auth/change-password'],
    ] as const) {
      let caught: unknown;
      try {
        await demoAdapter(cfg(method, url, { data: 'not-json' }));
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AxiosError);
      expect((caught as AxiosError).response?.status).toBe(403);
      expect(((caught as AxiosError).response?.data as { code?: string })?.code).toBe('DEMO_READ_ONLY');
      expect((caught as AxiosError).config).toBeDefined();
    }
  });
});
