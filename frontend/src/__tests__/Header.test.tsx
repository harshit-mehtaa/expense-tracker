/**
 * Header — notification bell dropdown.
 *
 * A pre-existing, separate consumer of the same `fetchUpcomingAlerts` data Dashboard's
 * alerts card and the Reminders page use (own query key `['dashboard','alerts']`, no
 * `viewUserId` — deliberately global/context-independent, always the logged-in user's
 * own alerts regardless of which member an admin happens to be viewing elsewhere). Added
 * here: a "View all" footer link to /reminders, for consistency now that a canonical
 * destination exists.
 *
 * Also: the search field (opens the ⌘K palette), the mobile navigation button, Add, and
 * the dark-mode toggle. The account menu moved to the foot of the sidebar.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { useLocation } from 'react-router-dom';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Header } from '@/components/layout/Header';
import { renderPage, failOnConsoleError } from './support/renderPage';
import { url } from './support/handlers';

failOnConsoleError();

const ALERTS = [
  { type: 'EMI' as const, title: 'Home loan EMI', amount: 25000, dueDate: '2025-04-05', daysUntilDue: 3, entityId: 'loan-1' },
];

describe('Header — notifications dropdown', () => {
  it('the "View all" footer link points to /reminders', async () => {
    const user = userEvent.setup();
    renderPage(<Header />, {
      route: '/',
      handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: ALERTS }))],
    });

    await user.click(await screen.findByRole('button', { name: /Notifications/i }));

    const link = await screen.findByRole('link', { name: /View all/i });
    expect(link).toHaveAttribute('href', '/reminders');
  });

  it('still shows the empty state and a "View all" link when there are no alerts', async () => {
    const user = userEvent.setup();
    renderPage(<Header />, {
      route: '/',
      handlers: [http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: [] }))],
    });

    await user.click(await screen.findByRole('button', { name: /Notifications/i }));

    expect(await screen.findByText(/no upcoming alerts/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View all/i })).toHaveAttribute('href', '/reminders');
  });
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

const alertsHandler = () => http.get(url('/dashboard/upcoming-alerts'), () => HttpResponse.json({ data: ALERTS }));

describe('Header — search and navigation triggers', () => {
  it('the search field opens the palette', async () => {
    const user = userEvent.setup();
    const onOpenSearch = vi.fn();
    renderPage(<Header onOpenSearch={onOpenSearch} />, { route: '/', handlers: [alertsHandler()] });
    await user.click(await screen.findByRole('button', { name: /search transactions/i }));
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it('shows a navigation button only when a drawer handler is given', async () => {
    const user = userEvent.setup();
    const onOpenMenu = vi.fn();
    const { unmount } = renderPage(<Header />, { route: '/', handlers: [alertsHandler()] });
    await screen.findByRole('button', { name: /notifications/i });
    expect(screen.queryByRole('button', { name: /open navigation/i })).toBeNull();
    unmount();

    renderPage(<Header onOpenMenu={onOpenMenu} />, { route: '/', handlers: [alertsHandler()] });
    await user.click(await screen.findByRole('button', { name: /open navigation/i }));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
  });

  it('Add opens the add-transaction deep link', async () => {
    const user = userEvent.setup();
    renderPage(<><Header /><LocationProbe /></>, { route: '/', handlers: [alertsHandler()] });
    await user.click(await screen.findByRole('button', { name: /add transaction/i }));
    expect(screen.getByTestId('location')).toHaveTextContent('/transactions?add=1');
  });
});

describe('Header — dark mode toggle', () => {
  afterEach(() => {
    // setup.ts clears storage between tests but not the <html> class.
    document.documentElement.classList.remove('dark');
  });

  it('stays in the header and flips the theme', async () => {
    const user = userEvent.setup();
    renderPage(<Header />, { route: '/', handlers: [alertsHandler()] });
    const toggle = await screen.findByRole('button', { name: /toggle dark mode/i });

    await user.click(toggle);
    expect(document.documentElement).toHaveClass('dark');
    expect(localStorage.getItem('theme')).toBe('dark');

    await user.click(toggle);
    expect(document.documentElement).not.toHaveClass('dark');
    expect(localStorage.getItem('theme')).toBe('light');
  });
});
