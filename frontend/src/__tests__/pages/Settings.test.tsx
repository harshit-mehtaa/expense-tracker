/**
 * Family settings (/settings): what the whole family shares, in five tabs: Members
 * (admin-only roster), Categories, Nominees (SettingsNominees.test), Activity (SettingsActivity.test) and Data & backup (exports, backup, recent imports,
 * exchange rates). Personal settings moved to My settings (MySettings.test).
 *
 * Bar deviations, documented:
 *   - Leg 4 (money) does not apply: exchange rates render as bare numbers in inputs,
 *     not INR-formatted currency.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as download from '@/lib/download';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import SettingsPage from '@/pages/Settings';
import { renderPage, failOnConsoleError, SearchParamsProbe } from '../support/renderPage';
import { url } from '../support/handlers';
import { ADMIN_USER, MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

const RATES = [
  { fromCurrency: 'USD', rate: 83.25, updatedAt: '2025-04-01T00:00:00.000Z' },
  { fromCurrency: 'EUR', rate: 90.1, updatedAt: '2025-04-01T00:00:00.000Z' },
];

const rateHandlers = (rates: unknown[] = RATES) => [
  http.get(url('/investments/exchange-rates'), () => HttpResponse.json({ data: rates })),
];

const adminUsers = (seen: string[] = []) => http.get(url('/admin/users'), ({ request }) => {
  seen.push(request.url);
  return HttpResponse.json({ data: [{ id: 'u1', name: 'Asha', email: 'asha@example.com', role: 'ADMIN', isActive: true }] });
});

describe('Family settings — page and tabs', () => {
  it('is titled Family settings with the shared-settings summary, and has no personal sections', async () => {
    renderPage(<SettingsPage />, { route: '/settings', handlers: [adminUsers()] });
    expect(await screen.findByRole('heading', { level: 1, name: /^family settings$/i })).toBeInTheDocument();
    expect(screen.getByText(/^Shared by the whole family/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^profile$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /log out/i })).toBeNull();
  });

  it('an ADMIN sees Members, Categories, Nominees, Activity, Data & backup and opens on Members (the roster)', async () => {
    const seen: string[] = [];
    renderPage(<SettingsPage />, { route: '/settings', handlers: [adminUsers(seen)], user: ADMIN_USER });
    // Members appears once the session restore says this is an admin.
    await waitFor(() => expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Members', 'Categories', 'Nominees', 'Activity', 'Data & backup']));
    expect(screen.getByRole('tab', { name: 'Members' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('asha@example.com')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Members' })).toBeInTheDocument();
  });

  it('the old ?tab=family link opens Members', async () => {
    renderPage(<SettingsPage />, { route: '/settings?tab=family', handlers: [adminUsers()], user: ADMIN_USER });
    expect(await screen.findByRole('tab', { name: 'Members' })).toHaveAttribute('aria-selected', 'true');
  });

  it.each(['general', 'appearance', 'security'])('the old ?tab=%s link goes to My settings', async (tab) => {
    renderPage(
      <Routes>
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/me" element={<h1>My settings stand-in</h1>} />
      </Routes>,
      { route: `/settings?tab=${tab}`, handlers: [adminUsers()], user: ADMIN_USER },
    );
    expect(await screen.findByRole('heading', { name: 'My settings stand-in' })).toBeInTheDocument();
  });

  it('a MEMBER has no Members tab, opens on Categories, and ?tab=members makes no admin request', async () => {
    const seen: string[] = [];
    renderPage(<SettingsPage />, { route: '/settings?tab=members', handlers: [adminUsers(seen)], user: MEMBER_USER });
    expect(await screen.findByRole('tab', { name: 'Categories' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Categories', 'Nominees', 'Activity', 'Data & backup']);
    expect(await screen.findByRole('button', { name: /new category/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Members' })).toBeNull();
    expect(seen).toEqual([]);
  });

  it('switches to Categories and records it in the URL; back to Members drops the param', async () => {
    const user = userEvent.setup();
    renderPage(<><SettingsPage /><SearchParamsProbe /></>, { route: '/settings', handlers: [adminUsers()], user: ADMIN_USER });

    await user.click(await screen.findByRole('tab', { name: 'Categories' }));
    expect(screen.getByRole('tab', { name: 'Categories' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('button', { name: /new category/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Auto-categorization rules' })).toBeInTheDocument();
    expect(screen.getByTestId('search-params')).toHaveTextContent('tab=categories');

    await user.click(screen.getByRole('tab', { name: 'Members' }));
    expect(await screen.findByText('asha@example.com')).toBeInTheDocument();
    expect(screen.getByTestId('search-params')).toHaveTextContent(/^$/);
  });

  it('falls back to the first tab for an unknown one', async () => {
    renderPage(<SettingsPage />, { route: '/settings?tab=constructor', handlers: [adminUsers()], user: ADMIN_USER });
    expect(await screen.findByRole('tab', { name: 'Members' })).toHaveAttribute('aria-selected', 'true');
  });

  it('shows the FY select only on Data & backup, where the CSV export is per FY', async () => {
    const user = userEvent.setup();
    renderPage(<SettingsPage />, { route: '/settings', handlers: [adminUsers(), ...rateHandlers()], user: ADMIN_USER });
    await screen.findByRole('tab', { name: 'Members' });
    expect(screen.queryByRole('combobox', { name: 'Financial year' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Data & backup' }));
    expect(screen.getByRole('combobox', { name: 'Financial year' })).toBeInTheDocument();
  });
});

describe('Family settings — exchange rates (Data & backup)', () => {
  it('renders the fetched rates', async () => {
    renderPage(<SettingsPage />, { route: '/settings?tab=data', handlers: rateHandlers() });
    expect(await screen.findByText('USD/INR')).toBeInTheDocument();
    expect(screen.getByText('EUR/INR')).toBeInTheDocument();
    expect(screen.getByDisplayValue('83.25')).toBeInTheDocument();
  });

  it('a MEMBER sees the rates read-only: the update is admin-only on the server', async () => {
    renderPage(<SettingsPage />, { route: '/settings?tab=data', handlers: rateHandlers(), user: MEMBER_USER });
    expect(await screen.findByText('USD/INR')).toBeInTheDocument();
    expect(screen.getByText('83.25')).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('updates an exchange rate with the edited value', async () => {
    const user = userEvent.setup();
    let putUrl: string | undefined;
    let body: unknown;
    renderPage(<SettingsPage />, {
      route: '/settings?tab=data',
      handlers: [
        ...rateHandlers(),
        http.put(url('/investments/exchange-rates/:currency'), async ({ request }) => {
          putUrl = request.url;
          body = await request.json();
          return HttpResponse.json({ data: {} });
        }),
      ],
    });
    await screen.findByText('USD/INR');

    const usdInput = screen.getByDisplayValue('83.25');
    await user.clear(usdInput);
    await user.type(usdInput, '84.5');
    // The refresh buttons are icon-only; the first belongs to the USD row.
    await user.click(screen.getAllByRole('button', { name: '' })[0]);

    await waitFor(() => {
      expect(putUrl).toContain('/investments/exchange-rates/USD');
      expect(body).toEqual({ rate: 84.5 });
    });
  });

  it('renders no rate rows when the exchange-rate request fails', async () => {
    renderPage(<SettingsPage />, {
      route: '/settings?tab=data',
      handlers: [
        http.get(url('/investments/exchange-rates'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
      ],
    });

    // Failure is silent in this section — `rates` stays []. The toast is the only signal.
    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
    expect(screen.queryByText('USD/INR')).toBeNull();
  });
});

describe('Family settings — Data & backup', () => {
  afterEach(() => vi.restoreAllMocks());

  const card = async () => (await screen.findByRole('heading', { name: 'Data & backup' })).closest('[data-card]') as HTMLElement;

  it('an ADMIN exports the FY as CSV for the whole family', async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
    const seen: URL[] = [];
    renderPage(<SettingsPage />, {
      route: '/settings?tab=data',
      user: ADMIN_USER,
      handlers: [
        ...rateHandlers(),
        http.get(url('/transactions/export'), ({ request }) => {
          seen.push(new URL(request.url));
          return new HttpResponse('a,b', { headers: { 'Content-Type': 'text/csv' } });
        }),
      ],
    });
    const c = await card();
    expect(c).toHaveTextContent(/for the whole family/);
    await user.click(within(c).getByRole('button', { name: /export csv/i }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^transactions-\d{4}-\d{2}\.csv$/)));
    expect(seen[0].searchParams.has('targetUserId')).toBe(false);
    expect(within(c).getByRole('button', { name: /export csv/i })).toBeEnabled();
  });

  it('an ADMIN downloads a full backup and sees how to restore, with no invented backup status', async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
    renderPage(<SettingsPage />, {
      route: '/settings?tab=data',
      user: ADMIN_USER,
      handlers: [
        ...rateHandlers(),
        http.get(url('/admin/backup'), () => new HttpResponse('-- dump', {
          headers: { 'Content-Type': 'application/sql', 'Content-Disposition': 'attachment; filename="familyfinance-backup-20261210-0930.sql"' },
        })),
      ],
    });
    const c = await card();
    expect(c).toHaveTextContent('make restore-db FILE=<backup>');
    expect(c).toHaveTextContent(/uploaded documents are not included/i);
    expect(c).not.toHaveTextContent(/backed up|last backup/i);
    await user.click(within(c).getByRole('button', { name: /download backup/i }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.any(Blob), 'familyfinance-backup-20261210-0930.sql'));
  });

  it('a failed backup toasts the server message and re-enables the buttons', async () => {
    const user = userEvent.setup();
    renderPage(<SettingsPage />, {
      route: '/settings?tab=data',
      user: ADMIN_USER,
      handlers: [
        ...rateHandlers(),
        http.get(url('/admin/backup'), () =>
          HttpResponse.json({ success: false, message: 'Backup is not available: pg_dump is not installed on the server' }, { status: 503 })),
      ],
    });
    const c = await card();
    await user.click(within(c).getByRole('button', { name: /download backup/i }));
    expect(await screen.findByText(/pg_dump is not installed/)).toBeInTheDocument();
    expect(within(c).getByRole('button', { name: /download backup/i })).toBeEnabled();
    expect(within(c).getByRole('button', { name: /export csv/i })).toBeEnabled();
  });

  it('a MEMBER can export their own CSV but gets no backup', async () => {
    renderPage(<SettingsPage />, { route: '/settings?tab=data', user: MEMBER_USER, handlers: rateHandlers() });
    const c = await card();
    expect(within(c).getByRole('button', { name: /export csv/i })).toBeInTheDocument();
    expect(c).not.toHaveTextContent(/whole family/);
    expect(within(c).queryByRole('button', { name: /download backup/i })).toBeNull();
    expect(c).not.toHaveTextContent(/restore/i);
  });

  it('lists recent imports with an undo, naming the member for an ADMIN', async () => {
    renderPage(<SettingsPage />, {
      route: '/settings?tab=data',
      user: ADMIN_USER,
      handlers: [
        ...rateHandlers(),
        http.get(url('/transactions/import/history'), () => HttpResponse.json({ data: [{
          id: 'imp-1', filename: 'hdfc-nov.csv', bankName: 'HDFC', importedAt: '2026-12-01T10:00:00Z',
          importedCount: 12, undoneAt: null, memberName: 'Asha', activeCount: 12, linkedCount: 12,
        }] })),
      ],
    });
    const c = await card();
    expect(await within(c).findByText('hdfc-nov.csv')).toBeInTheDocument();
    expect(c).toHaveTextContent(/Asha/);
    expect(within(c).getByRole('button', { name: /undo import/i })).toBeInTheDocument();
  });
});

describe('Family settings — Members tab (reskin)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says members and backups are admin-only, without claiming categories are', async () => {
    renderPage(<SettingsPage />, { route: '/settings', handlers: [adminUsers()], user: ADMIN_USER });
    expect(await screen.findByText('Shared by the whole family · members and backups are admin-only')).toBeInTheDocument();
  });

  it('the header\'s Invite member opens the add-member form (no pending-invite row)', async () => {
    const user = userEvent.setup();
    renderPage(<SettingsPage />, { route: '/settings', handlers: [adminUsers()], user: ADMIN_USER });
    await screen.findByText('asha@example.com');
    // One invite button, in the header; the roster card does not add a second.
    const invite = screen.getAllByRole('button', { name: 'Add member' });
    expect(invite).toHaveLength(1);
    await user.click(invite[0]);
    expect(await screen.findByRole('heading', { name: /add a family member/i })).toBeInTheDocument();
  });

  it('shows who can do what as a table, matching the server guards', async () => {
    renderPage(<SettingsPage />, { route: '/settings', handlers: [adminUsers()], user: ADMIN_USER });
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['What they can do', 'Admin', 'Member']);
    const row = (name: RegExp) => within(table).getByRole('row', { name });
    // Categories have no admin guard, so a member may change them.
    expect(row(/rename, recolour, merge or delete categories/i)).toHaveTextContent(/Yes.*Yes/);
    expect(row(/download a full backup/i)).toHaveTextContent(/Yes.*No/);
    expect(row(/change exchange rates/i)).toHaveTextContent(/Yes.*No/);
  });

  it('shows the family\'s fixed conventions and an on-demand backup card with no schedule status', async () => {
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
    const user = userEvent.setup();
    renderPage(<SettingsPage />, {
      route: '/settings',
      user: ADMIN_USER,
      handlers: [
        adminUsers(),
        http.get(url('/admin/backup'), () => new HttpResponse('-- dump', {
          headers: { 'Content-Type': 'application/sql', 'Content-Disposition': 'attachment; filename="backup.sql"' },
        })),
      ],
    });
    const family = await screen.findByRole('region', { name: 'Family' });
    expect(within(family).getByText('April to March')).toBeInTheDocument();
    expect(within(family).getByText('Lakh and crore grouping')).toBeInTheDocument();
    expect(screen.getByText('Back up on demand')).toBeInTheDocument();
    expect(screen.queryByText(/nightly|last backed up/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /restore/i })).toBeNull();
    await user.click(screen.getByRole('button', { name: /download backup/i }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.any(Blob), 'backup.sql'));
  });
});
