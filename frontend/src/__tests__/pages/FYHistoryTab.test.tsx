/**
 * FY history tab: a bar per year with a saved profile (this year's dashed, as an
 * estimate), and the Returns table. Rendered through the Tax Centre at ?tab=history,
 * since every tab reads the page's tab context. Signed in as a member, so the tab
 * shows their own years with no member select.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import TaxCentrePage from '@/pages/tax/TaxCentre';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

afterEach(() => vi.useRealTimers());

function makeSummary(regime: 'OLD' | 'NEW', tax: number, gross = 1000000) {
  const elected = { tax, taxableIncome: 900000, refund: 0, taxAfterPaid: 5000 };
  return { grossSalary: gross, electedRegime: regime, oldRegime: elected, newRegime: elected };
}

/** Years by FY: anything not listed has no profile (the backend zero-fills it). */
const summaries = (byFy: Record<string, object>) =>
  http.get(url('/tax/summary'), ({ request }) => {
    const fy = new URL(request.url).searchParams.get('fy') ?? '';
    return HttpResponse.json({ data: byFy[fy] ?? makeSummary('NEW', 0, 0) });
  });

const mount = (byFy: Record<string, object>) => {
  // 1 Dec 2026: the options run FY 2022–23 to 2026–27.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-01T10:00:00+05:30'));
  return renderPage(<TaxCentrePage />, { route: '/tax?tab=history', user: MEMBER_USER, handlers: [summaries(byFy)] });
};

describe('FYHistoryTab', () => {
  it('charts only the years with a profile, the current one dashed and named as an estimate', async () => {
    mount({ '2024-25': makeSummary('OLD', 480000), '2026-27': makeSummary('NEW', 620000) });
    const chart = await screen.findByRole('img', { name: /Tax on salary by year/ });
    expect(chart).toHaveAccessibleName('Tax on salary by year — 2024–25: ₹4.8L, 2026–27 (estimate): ₹6.2L');
    expect(screen.getByText('Dashed bar is this year’s estimate')).toBeInTheDocument();

    const rows = within(screen.getByRole('table')).getAllByRole('row');
    // Header, then newest first; years without a profile are left out.
    expect(rows.map((r) => within(r).queryByRole('rowheader')?.textContent).filter(Boolean)).toEqual(['2026–27', '2024–25']);
    expect(rows[1]).toHaveTextContent('Estimate');
    expect(rows[1]).toHaveTextContent('62.0%');
  });

  it('shows the regime as a pill: OLD in the caution tint, NEW in the accent', async () => {
    mount({ '2025-26': makeSummary('OLD', 100000), '2026-27': makeSummary('NEW', 100000) });
    const old = await screen.findByText('Old');
    expect(old.className).toMatch(/bg-caution\/\[0\.15\] text-caution-ink/);
    expect(screen.getByText('New').className).toMatch(/bg-primary\/\[0\.08\] text-primary-text/);
  });

  it('says so when no year has a profile', async () => {
    mount({});
    expect(await screen.findByText(/No tax profile saved for any of these years yet/)).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
  });
});
