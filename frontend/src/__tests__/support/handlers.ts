import { http, HttpResponse } from 'msw';
import { ADMIN_USER, MEMBERS, CATEGORIES, ACCOUNTS, type TestUser } from './fixtures';

const API = 'http://localhost:3000';

/** Match any path under the API base, ignoring query string. */
export const url = (path: string) => `${API}${path}`;

/**
 * Cross-cutting handlers every page needs: the two-request session restore that
 * AuthProvider fires on mount, plus the member selector / categories / accounts that
 * most pages pull in via shared hooks.
 *
 * Kept DELIBERATELY NARROW. With onUnhandledRequest:'error', anything not listed here
 * must be declared by the individual page test — which is the point: a forgotten
 * page endpoint fails loudly instead of silently rendering an empty state.
 *
 * A function, not a const array: each call builds fresh handlers so a test that
 * overrides one cannot mutate shared state for the next.
 */
export function baseHandlers(user: TestUser = ADMIN_USER) {
  return [
    http.post(url('/auth/refresh'), () =>
      HttpResponse.json({ data: { accessToken: 'test-token' } })),
    http.get(url('/auth/me'), () => HttpResponse.json({ data: user })),
    http.get(url('/admin/users'), () => HttpResponse.json({ data: MEMBERS })),
    // Every role reads this now — the co-owner picker needs a member list, and a MEMBER
    // cannot reach /admin/users.
    http.get(url('/users/members'), () => HttpResponse.json({ data: MEMBERS })),
    http.get(url('/categories'), () => HttpResponse.json({ data: CATEGORIES })),
    http.get(url('/accounts'), () => HttpResponse.json({ data: ACCOUNTS })),
    // CategoryRulesManager (Categories page, import dialog) — no rules by default.
    http.get(url('/category-rules'), () => HttpResponse.json({ data: [] })),
    // LearnedCategories sits under the rules on the Categories page — nothing learned by default.
    http.get(url('/category-rules/learned'), () => HttpResponse.json({ data: [] })),
    // AddTransactionModal asks what to fill in from the merchant's history — nothing by default.
    http.get(url('/transactions/suggest'), () => HttpResponse.json({
      data: { categoryId: null, categorySource: null, paymentMode: null, tags: [] },
    })),
    // The transfer / SIP / policy / investment dialogs ask what the merchant's history suggests — nothing by default.
    http.get(url('/transactions/:id/suggestion'), () => HttpResponse.json({
      data: { transfer: null, sip: null, policy: null, asset: null, alternatives: { transfer: [], sip: [], policy: [], asset: [] } },
    })),
    // Bulk "Link to investment" picker on Transactions — empty by default.
    http.get(url('/transactions/asset-link-options'), () => HttpResponse.json({
      data: { INVESTMENT: [], FIXED_DEPOSIT: [], RECURRING_DEPOSIT: [], GOLD: [], REAL_ESTATE: [] },
    })),
    // RecentImports in Settings' Data & backup card — no imports by default.
    http.get(url('/transactions/import/history'), () => HttpResponse.json({ data: [] })),
    // Every page header carries the reminders bell — nothing due by default.
    http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: [] })),
  ];
}

/** Session restore fails — AuthProvider settles with a null user. */
export function anonHandlers() {
  return [
    http.post(url('/auth/refresh'), () => new HttpResponse(null, { status: 401 })),
    http.get(url('/auth/me'), () => new HttpResponse(null, { status: 401 })),
    // The sign-in page asks whether a demo account is set up; by default none is.
    http.get(url('/auth/demo'), () => HttpResponse.json({ data: null })),
  ];
}

/** Make every listed path return 500, for the sad-path leg of the smoke bar. */
export function failAll(paths: string[]) {
  return paths.map((p) =>
    http.get(url(p), () => HttpResponse.json({ message: 'Server exploded' }, { status: 500 })));
}
