/**
 * Family settings → Activity: the audit log as the family reads it. The server scopes
 * what a member sees; these tests cover what the page asks for (filters in the URL),
 * how entries read, the failed-sign-in banner, the export, and every state.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, type RequestHandler } from 'msw';
import SettingsPage from '@/pages/Settings';
import * as activityApi from '@/api/activity';
import type { ActivityEntry } from '@/api/activity';
import { HIDE_AMOUNTS_KEY } from '@/contexts/HideAmountsContext';
import { renderPage, failOnConsoleError, SearchParamsProbe } from '../support/renderPage';
import { url } from '../support/handlers';
import { ADMIN_USER, MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const ENTRY: ActivityEntry = {
  id: 'a1', at: '2026-12-10T10:30:00.000Z',
  who: { id: 'u2', name: 'Ananya', colorTag: '#0a0' },
  kind: 'CHANGE', action: 'CREATE', entityType: 'Transaction', subject: 'Zomato',
  amount: '1180', previousAmount: null, detail: {}, device: 'Safari · iPhone', ipPrefix: null,
};
const SIGN_IN: ActivityEntry = {
  ...ENTRY, id: 'a2', who: null, kind: 'SECURITY', action: 'SIGN_IN_FAILED', entityType: 'User',
  subject: 'Papa', amount: null, detail: { reason: 'WRONG_PASSWORD' }, device: 'Chrome · Android', ipPrefix: '49.36.12.•',
};
const AUTO: ActivityEntry = {
  ...ENTRY, id: 'a3', who: null, kind: 'AUTOMATIC', action: 'GENERATE', entityType: 'RecurringRule',
  subject: 'Rent', amount: null, detail: { generated: 2 }, device: null,
};

type Seen = URLSearchParams[];
function activity(rows: ActivityEntry[] = [ENTRY, SIGN_IN, AUTO], seen: Seen = [], total = rows.length) {
  return http.get(url('/activity'), ({ request }) => {
    const params = new URL(request.url).searchParams;
    seen.push(params);
    return HttpResponse.json({ data: { rows, total, page: Number(params.get('page')), limit: 50 } });
  });
}
const alerts = (data = { total: 0, accounts: [] as unknown[] }) =>
  http.get(url('/activity/alerts'), () => HttpResponse.json({ data }));

function open(opts: { user?: typeof ADMIN_USER; route?: string; handlers?: RequestHandler[] } = {}) {
  return renderPage(<><SettingsPage /><SearchParamsProbe /></>, {
    route: opts.route ?? '/settings?tab=activity',
    user: opts.user ?? ADMIN_USER,
    handlers: opts.handlers ?? [activity(), alerts()],
  });
}

const table = () => screen.findByRole('table', { name: /activity/i });

describe('Activity tab — who gets it', () => {
  it('is a tab for admins and members alike', async () => {
    open({ user: MEMBER_USER, route: '/settings' });
    await waitFor(() => expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Categories', 'Nominees', 'Activity', 'Data & backup']));
  });

  it('tells a member they see their own activity, and says the log is kept for good', async () => {
    open({ user: MEMBER_USER });
    await table();
    expect(screen.getByText(/you see what you did and what was done to your account/i)).toBeInTheDocument();
    expect(screen.getByText(/kept for good: it is how deleted records are recovered/i)).toBeInTheDocument();
  });

  it('tells an admin they see everyone', async () => {
    open();
    await table();
    expect(screen.getByText(/only admins see everyone’s activity/i)).toBeInTheDocument();
  });
});

describe('Activity tab — entries', () => {
  it('reads each entry as a sentence, with who, from where and its kind', async () => {
    open();
    const rows = within(await table()).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Added Zomato · ₹1,180.00')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Ananya')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Safari · iPhone')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Change')).toBeInTheDocument();
    expect(within(rows[1]).getByText('Failed sign-in to Papa’s account: wrong password')).toBeInTheDocument();
    // The address, for an admin.
    expect(within(rows[1]).getByText('Chrome · Android · 49.36.12.•')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Recorded 2 recurring transactions')).toBeInTheDocument();
    expect(within(rows[2]).getByText('System')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Server')).toBeInTheDocument();
  });

  it('masks amounts when amounts are hidden', async () => {
    localStorage.setItem(HIDE_AMOUNTS_KEY, '1');
    open();
    const rows = within(await table()).getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Added Zomato · ₹ ••••')).toBeInTheDocument();
  });

  it('asks for all time, page 1, by default', async () => {
    const seen: Seen = [];
    open({ handlers: [activity(undefined, seen), alerts()] });
    await table();
    const p = seen[0];
    expect(p.get('page')).toBe('1');
    expect(p.get('limit')).toBe('50');
    expect(p.get('kind')).toBeNull();
    expect(p.get('since')).toBeNull();
  });
});

describe('Activity tab — filters', () => {
  it('filters by kind and period, kept in the URL', async () => {
    const seen: Seen = [];
    open({ handlers: [activity(undefined, seen), alerts()] });
    await table();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /kind/i }), 'IMPORT');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /when/i }), '30');
    await waitFor(() => expect(seen.at(-1)!.get('since')).not.toBeNull());
    expect(seen.at(-1)!.get('kind')).toBe('IMPORT');
    const days = (Date.now() - new Date(seen.at(-1)!.get('since')!).getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    expect(screen.getByTestId('search-params').textContent).toBe('tab=activity&kind=IMPORT&when=30');
  });

  it('"Security only" asks for Security entries and locks the kind', async () => {
    const seen: Seen = [];
    open({ handlers: [activity(undefined, seen), alerts()] });
    await table();
    await userEvent.click(screen.getByRole('checkbox', { name: /security only/i }));
    await waitFor(() => expect(seen.at(-1)!.get('kind')).toBe('SECURITY'));
    expect(screen.getByRole('combobox', { name: /kind/i })).toBeDisabled();
  });

  it('Clear puts every filter back', async () => {
    open({ route: '/settings?tab=activity&kind=EXPORT&when=7&security=1' });
    await table();
    await userEvent.click(screen.getByRole('button', { name: /^clear$/i }));
    expect(screen.getByTestId('search-params').textContent).toBe('tab=activity');
  });

  it('ignores a kind it does not know', async () => {
    const seen: Seen = [];
    open({ route: '/settings?tab=activity&kind=NONSENSE', handlers: [activity(undefined, seen), alerts()] });
    await table();
    expect(seen[0].get('kind')).toBeNull();
  });

  it('pages through the log', async () => {
    const seen: Seen = [];
    open({ handlers: [activity(undefined, seen, 120), alerts()] });
    await table();
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(seen.at(-1)!.get('page')).toBe('2'));
  });
});

describe('Activity tab — failed sign-ins', () => {
  it('warns about failed sign-ins of the last week, by account, and says nobody was locked out', async () => {
    open({
      handlers: [activity(), alerts({
        total: 4,
        accounts: [
          { userId: 'u3', name: 'Papa', count: 3, lastAt: '2026-12-02T18:18:00.000Z' },
          { userId: null, name: null, count: 1, lastAt: '2026-12-01T10:00:00.000Z' },
        ],
      })],
    });
    const banner = await screen.findByRole('region', { name: /4 failed sign-ins in the last 7 days/i });
    expect(within(banner).getByText(/3 for Papa’s account/)).toBeInTheDocument();
    expect(within(banner).getByText(/1 for an account that does not exist/)).toBeInTheDocument();
    expect(within(banner).getByText(/nobody is locked out/i)).toBeInTheDocument();
    expect(within(banner).queryByText(/locked for/i)).toBeNull();
  });

  it("tells a member what to do about their own account, and names a removed account as such", async () => {
    open({
      user: MEMBER_USER,
      handlers: [activity(), alerts({ total: 1, accounts: [{ userId: 'gone', name: null, count: 1, lastAt: '2026-12-02T18:18:00.000Z' }] })],
    });
    const banner = await screen.findByRole('region', { name: /1 failed sign-in in the last 7 days/i });
    expect(within(banner).getByText(/1 for a removed account/)).toBeInTheDocument();
    expect(within(banner).getByText(/if this wasn’t you, change your password in my settings/i)).toBeInTheDocument();
  });

  it('shows no warning when there were none', async () => {
    open();
    await table();
    expect(screen.queryByRole('region', { name: /failed sign-in/i })).toBeNull();
  });
});

describe('Activity tab — export and states', () => {
  it('exports the log with the filters on screen', async () => {
    const spy = vi.spyOn(activityApi, 'downloadActivityCsv').mockResolvedValue();
    open({ route: '/settings?tab=activity&kind=CHANGE' });
    await table();
    await userEvent.click(screen.getByRole('button', { name: /export log/i }));
    expect(spy).toHaveBeenCalledWith({ kind: 'CHANGE' });
  });

  it('gives the button back when the export fails', async () => {
    vi.spyOn(activityApi, 'downloadActivityCsv').mockRejectedValue(new Error('no'));
    open();
    await table();
    await userEvent.click(screen.getByRole('button', { name: /export log/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /export log/i })).toBeEnabled());
  });

  it('says so when nothing matches, offering to clear', async () => {
    open({ route: '/settings?tab=activity&kind=BACKUP', handlers: [activity([]), alerts()] });
    expect(await screen.findByText(/nothing matches these filters/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /clear filters/i })).toBeInTheDocument();
  });

  it('says so when there is nothing yet, with no filters to clear', async () => {
    open({ handlers: [activity([]), alerts()] });
    expect(await screen.findByText(/no activity yet/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /clear filters/i })).toBeNull();
  });

  it('says so when the log cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    open({ handlers: [http.get(url('/activity'), () => HttpResponse.json({ message: 'no' }, { status: 500 })), alerts()] });
    expect(await screen.findByText(/couldn’t load the activity log/i)).toBeInTheDocument();
  });
});
