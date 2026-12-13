/**
 * Reminders page — the full, unbounded "View all" destination for Dashboard's
 * "Upcoming This Month" alerts card, which truncates to 5. Reuses the exact
 * `fetchUpcomingAlerts` query key Dashboard uses (`['dashboard','alerts', viewUserId]`)
 * — the query-key-prefix test below pins this via `queryClient.getQueryData`, since RTL
 * renders each test with a fresh QueryClient and can't observe real cross-page cache
 * sharing directly; a typo'd key would still pass every other test here while silently
 * defeating cache sharing in production.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import RemindersPage from '@/pages/Reminders';
import { ALERT_TYPE_ROUTE, alertsQueryKey } from '@/lib/alertMeta';
import { renderPage, failOnConsoleError, pickMember } from '../support/renderPage';
import { url } from '../support/handlers';
import { MEMBER_USER } from '../support/fixtures';

/** The reminder rows only: the page header also carries a phone-only avatar link. */
const reminderLinks = () => screen.getAllByRole('region').flatMap((r) => within(r).queryAllByRole('link'));

failOnConsoleError();

const ALERTS = [
  { type: 'EMI' as const, title: 'Home loan EMI', amount: 25000, dueDate: '2025-04-05', daysUntilDue: 3, entityId: 'loan-1' },
  { type: 'SIP' as const, title: 'Mutual fund SIP', amount: 5000, dueDate: '2025-04-06', daysUntilDue: 4, entityId: 'sip-1' },
  { type: 'FD_MATURITY' as const, title: 'FD maturing', amount: 100000, dueDate: '2025-04-10', daysUntilDue: 8, entityId: 'fd-1' },
  { type: 'RD_MATURITY' as const, title: 'RD maturing', amount: 50000, dueDate: '2025-04-10', daysUntilDue: 8, entityId: 'rd-1' },
  { type: 'INSURANCE_PREMIUM' as const, title: 'Health insurance premium', amount: 12000, dueDate: '2025-04-12', daysUntilDue: 10, entityId: 'pol-1' },
  { type: 'SUBSCRIPTION_TRIAL' as const, title: 'Netflix trial ending', dueDate: '2025-04-13', daysUntilDue: 11, entityId: 'sub-1' },
  { type: 'SUBSCRIPTION_RENEWAL' as const, title: 'Spotify renewal', amount: 199, dueDate: '2025-04-14', daysUntilDue: 12, entityId: 'sub-2' },
  { type: 'ADVANCE_TAX' as const, title: 'Advance tax Q1', amount: 15000, dueDate: '2025-06-15', daysUntilDue: 60, entityId: 'atax-1' },
  { type: 'BUDGET_ALERT' as const, title: 'Food budget 90% used', dueDate: '2025-04-30', daysUntilDue: 20, entityId: 'budget-1' },
  { type: 'RECURRING_INCOME' as const, title: 'Salary', amount: 90000, dueDate: '2025-04-30', daysUntilDue: 21, entityId: 'rr-1' },
  { type: 'RECURRING_EXPENSE' as const, title: 'House rent', amount: 25000, dueDate: '2025-05-01', daysUntilDue: 22, entityId: 'rr-2' },
];

const remindersHandlers = (data: unknown = ALERTS) => [
  http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data })),
];

describe('Reminders page — smoke', () => {
  it('shows loading, then renders every alert, in the exact order the backend provides (no client re-sort)', async () => {
    renderPage(<RemindersPage />, { route: '/reminders', handlers: remindersHandlers() });

    expect(screen.getByRole('status')).toBeInTheDocument();

    expect(await screen.findByText('Home loan EMI')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();

    // All 9 rows render, not just 5 — the whole point of this page vs. Dashboard's card.
    // ALERTS is deliberately NOT sorted by daysUntilDue (60 appears before 20) — if
    // Reminders.tsx ever added a client-side `.sort()`, this would catch it, unlike
    // just checking every title is present somewhere on the page.
    const renderedTitles = reminderLinks().map((el) => el.querySelector('p')?.textContent);
    expect(renderedTitles).toEqual(ALERTS.map((a) => a.title));
  });

  it('shares Dashboard\'s exact query key (cache is really shared, not just coincidentally identical requests)', async () => {
    const { queryClient } = renderPage(<RemindersPage />, { route: '/reminders', handlers: remindersHandlers() });
    await screen.findByText('Home loan EMI');

    // A typo'd key (e.g. ['dashboard','reminders',...]) would pass every other test in
    // this file while silently defeating cache sharing with Dashboard.tsx in production.
    expect(queryClient.getQueryData(['dashboard', 'alerts', undefined, 30])).toEqual(ALERTS);
    expect(queryClient.getQueryData(alertsQueryKey(undefined))).toEqual(ALERTS);
  });

  it('renders the page heading', async () => {
    renderPage(<RemindersPage />, { route: '/reminders', handlers: remindersHandlers() });
    expect(await screen.findByRole('heading', { level: 1, name: /reminders/i })).toBeInTheDocument();
  });

  it('every alert type in the fixture has a mapped route, and vice versa', () => {
    // Guards against the fixture and ALERT_TYPE_ROUTE silently drifting apart — a type
    // present in one but not the other would make the it.each below under-cover without
    // any test failing to say so.
    expect(new Set(ALERTS.map((a) => a.type))).toEqual(new Set(Object.keys(ALERT_TYPE_ROUTE)));
  });

  it.each(Object.entries(ALERT_TYPE_ROUTE))('links a %s alert to %s', async (type, expectedHref) => {
    renderPage(<RemindersPage />, { route: '/reminders', handlers: remindersHandlers() });
    await screen.findByText('Home loan EMI');

    const alert = ALERTS.find((a) => a.type === type)!;
    const link = screen.getByText(alert.title).closest('a');
    expect(link).toHaveAttribute('href', expectedHref);
  });

  it('says "Today" / "Tomorrow", not "0 days" / "1 days"', async () => {
    renderPage(<RemindersPage />, {
      route: '/reminders',
      handlers: remindersHandlers([
        { type: 'EMI', title: 'Due today alert', amount: 100, dueDate: '2025-04-01', daysUntilDue: 0, entityId: 'e1' },
        { type: 'EMI', title: 'Due tomorrow alert', amount: 100, dueDate: '2025-04-02', daysUntilDue: 1, entityId: 'e2' },
      ]),
    });

    const todayRow = (await screen.findByText('Due today alert')).closest('a') as HTMLElement;
    expect(within(todayRow).getByText('Today')).toBeInTheDocument();
    const tomorrowRow = screen.getByText('Due tomorrow alert').closest('a') as HTMLElement;
    expect(within(tomorrowRow).getByText('Tomorrow')).toBeInTheDocument();
  });

  it('renders a row without an amount when alert.amount is absent, no NaN/undefined', async () => {
    renderPage(<RemindersPage />, {
      route: '/reminders',
      handlers: remindersHandlers([
        { type: 'SUBSCRIPTION_TRIAL', title: 'No-amount alert', dueDate: '2025-04-05', daysUntilDue: 3, entityId: 'e1' },
      ]),
    });

    const row = (await screen.findByText('No-amount alert')).closest('a') as HTMLElement;
    expect(within(row).queryByText(/NaN|undefined/i)).toBeNull();
  });

  it('renders a friendly empty state when there are no alerts', async () => {
    renderPage(<RemindersPage />, { route: '/reminders', handlers: remindersHandlers([]) });
    expect(await screen.findByText(/nothing due soon/i)).toBeInTheDocument();
  });

  it('shows an explicit failure message on a fetch error, not a silent empty state', async () => {
    renderPage(<RemindersPage />, {
      route: '/reminders',
      handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ message: 'boom' }, { status: 500 }))],
    });

    await waitFor(() => {
      expect(screen.getByText(/failed to load reminders/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/nothing due soon/i)).toBeNull();
  });

  it('an ADMIN can switch member and the query refetches with targetUserId', async () => {
    const user = userEvent.setup();
    const seenTargetUserIds: (string | null)[] = [];
    renderPage(<RemindersPage />, {
      memberSwitch: true,
      route: '/reminders',
      handlers: [
        http.get(url('/dashboard/upcoming-alerts'), ({ request }) => {
          seenTargetUserIds.push(new URL(request.url).searchParams.get('targetUserId'));
          return HttpResponse.json({ data: ALERTS });
        }),
      ],
    });
    await screen.findByText('Home loan EMI');

    await pickMember(user, 'Ravi');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Whose money to show' })).toHaveTextContent(/Showing:\s*Ravi/));

    await waitFor(() => expect(seenTargetUserIds).toContain('u-member'));
  });

  it('a MEMBER sees no member selector', async () => {
    renderPage(<RemindersPage />, { route: '/reminders', handlers: remindersHandlers(), user: MEMBER_USER, memberSwitch: true });
    await screen.findByText('Home loan EMI');
    expect(await screen.findByText('Mine + shared')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Whose money to show' })).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});

describe('Reminders page — grouped and filtered', () => {
  // Sat 5 Dec 2026, IST.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T06:30:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); });

  const at = (date: string, days: number) => ({ dueDate: `${date}T00:00:00.000Z`, daysUntilDue: days });
  const DECEMBER = [
    { type: 'EMI' as const, title: 'Home loan EMI', amount: 42850, ...at('2026-12-05', 0), entityId: 'l1' },
    { type: 'SUBSCRIPTION_TRIAL' as const, title: 'Trial ending: JioHotstar', amount: 299, ...at('2026-12-09', 4), entityId: 's1' },
    { type: 'SIP' as const, title: 'SIP: Flexi cap', amount: 25000, ...at('2026-12-10', 5), entityId: 'p1' },
    { type: 'ADVANCE_TAX' as const, title: 'Advance tax, Q3', amount: 48000, ...at('2026-12-15', 10), entityId: 't1' },
    { type: 'FD_MATURITY' as const, title: 'FD with SBI matures', amount: 1072913, ...at('2027-01-02', 28), entityId: 'f1' },
  ];
  const render = () => renderPage(<RemindersPage />, { route: '/reminders', handlers: remindersHandlers(DECEMBER) });
  const titlesIn = (name: RegExp | string) =>
    within(screen.getByRole('region', { name })).getAllByRole('link').map((a) => a.querySelector('p')?.textContent);

  it('groups into today, this week, this month and later, each with its count', async () => {
    render();
    await screen.findByText('Home loan EMI');
    expect(titlesIn('Today · Sat, 5 Dec')).toEqual(['Home loan EMI']);
    expect(titlesIn('This week')).toEqual(['Trial ending: JioHotstar', 'SIP: Flexi cap']);
    expect(titlesIn('This month')).toEqual(['Advance tax, Q3']);
    expect(titlesIn('Later')).toEqual(['FD with SBI matures']);
    expect(within(screen.getByRole('region', { name: 'This week' })).getByText('2')).toBeInTheDocument();
  });

  it('shows the date and kind under each, money back in green, and how soon it is due', async () => {
    render();
    const sip = (await screen.findByText('SIP: Flexi cap')).closest('a') as HTMLElement;
    expect(sip).toHaveTextContent('10 Dec · SIP');
    expect(within(sip).getByText('₹25,000')).toBeInTheDocument();
    expect(within(sip).getByText('5 days')).toBeInTheDocument();

    const trial = screen.getByText('Trial ending: JioHotstar').closest('a') as HTMLElement;
    expect(within(trial).getByText('4 days')).toHaveClass('text-warning-ink');

    const fd = screen.getByText('FD with SBI matures').closest('a') as HTMLElement;
    expect(within(fd).getByText('+₹10,72,913')).toHaveClass('text-success-ink');
    // Next month: the month, not a day count.
    expect(within(fd).getByText('Jan')).toBeInTheDocument();
  });

  it('filters by kind and by how soon, and Clear brings everything back', async () => {
    const user = userEvent.setup();
    render();
    await screen.findByText('Home loan EMI');
    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(clear).toBeDisabled();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Kind' }), 'subscriptions');
    expect(reminderLinks()).toHaveLength(1);
    expect(screen.getByText('Trial ending: JioHotstar')).toBeInTheDocument();

    await user.click(clear);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Due' }), 'week');
    expect(reminderLinks().map((a) => a.querySelector('p')?.textContent))
      .toEqual(['Home loan EMI', 'Trial ending: JioHotstar', 'SIP: Flexi cap']);

    await user.selectOptions(screen.getByRole('combobox', { name: 'Due' }), 'today');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Kind' }), 'tax');
    expect(screen.getByText('Nothing matches these filters.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(reminderLinks()).toHaveLength(5);
  });

  it('on a phone, the kinds are chips that share the Kind filter', async () => {
    const user = userEvent.setup();
    render();
    await screen.findByText('Home loan EMI');
    const chips = screen.getByRole('group', { name: 'Show' });
    expect(within(chips).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(chips).getByRole('button', { name: 'Subscriptions' }));
    expect(within(chips).getByRole('button', { name: 'Subscriptions' })).toHaveAttribute('aria-pressed', 'true');
    expect(reminderLinks()).toHaveLength(1);
    // The same state as the select, so the bigger screen agrees.
    expect(screen.getByRole('combobox', { name: 'Kind' })).toHaveValue('subscriptions');
    await user.click(within(chips).getByRole('button', { name: 'All' }));
    expect(screen.getByRole('combobox', { name: 'Kind' })).toHaveValue('all');
  });

  it('only offers the kinds there are reminders for', async () => {
    render();
    await screen.findByText('Home loan EMI');
    const options = within(screen.getByRole('combobox', { name: 'Kind' })).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['All reminders', 'Loans & EMIs', 'SIPs', 'Deposits', 'Subscriptions', 'Tax']);
  });

  it('marks an overdue reminder, and shows an unknown kind as a plain row', async () => {
    renderPage(<RemindersPage />, {
      route: '/reminders',
      handlers: remindersHandlers([
        { type: 'EMI', title: 'Missed EMI', amount: 100, ...at('2026-12-03', -2), entityId: 'o1' },
        { type: 'SOMETHING_NEW', title: 'Mystery', ...at('2026-12-07', 2), entityId: 'u1' },
      ]),
    });
    const missed = (await screen.findByText('Missed EMI')).closest('a') as HTMLElement;
    expect(within(missed).getByText('Overdue')).toHaveClass('text-danger-ink');
    const mystery = screen.getByText('Mystery');
    expect(mystery.closest('a')).toBeNull();
    expect(mystery.parentElement).toHaveTextContent('7 Dec · Reminder');
  });
});
