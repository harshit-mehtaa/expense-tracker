/**
 * Regression guard for the "orphan <li>" bug: NavItem always renders an <li> root,
 * and Tailwind preflight only resets list-style on ul/ol — an <li> with no list
 * ancestor keeps the browser's default disc marker. Every <li> in the sidebar must
 * have a ul/ol ancestor, or the marker silently reappears.
 */
import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { screen, within } from '@testing-library/react';
import { Sidebar } from '@/components/layout/Sidebar';
import { renderPage } from '../support/renderPage';
import { BUILD_INFO, builtAtLabel, versionLabel } from '@/lib/appVersion';
import { ADMIN_USER, MEMBER_USER } from '../support/fixtures';

describe('Sidebar', () => {
  it('renders every <li> inside a <ul>/<ol> ancestor, for both roles', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { container, unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      const items = container.querySelectorAll('li');
      expect(items.length).toBeGreaterThan(0);
      items.forEach((li) => {
        expect(li.closest('ul, ol')).not.toBeNull();
      });

      unmount();
    }
  });

  it('has no dedicated Gold nav item — Gold moved under the Assets tab', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      expect(screen.queryByRole('link', { name: /^gold$/i })).not.toBeInTheDocument();
      expect(screen.queryAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain('/gold');
      expect(screen.getByRole('link', { name: /^assets$/i })).toHaveAttribute('href', '/assets');

      unmount();
    }
  });

  it('is one flat list in the reskin order, keeping Assets and Reports', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      const nav = screen.getByRole('navigation', { name: 'Main' });
      const links = within(nav).getAllByRole('link');
      expect(links.map((l) => l.textContent)).toEqual([
        'Home', 'Transactions', 'Accounts', 'Investments', 'Assets',
        'Loans', 'Insurance', 'Tax Centre', 'Budgets', 'Reports',
      ]);
      expect(links.map((l) => l.getAttribute('href'))).toEqual([
        '/', '/transactions', '/accounts', '/investments', '/assets',
        '/loans', '/insurance', '/tax', '/budgets', '/reports',
      ]);

      unmount();
    }
  });

  it('offers "Import statement", deep-linking into the Transactions import dialog', async () => {
    renderPage(<Sidebar />);
    expect(await screen.findByRole('link', { name: /import statement/i })).toHaveAttribute('href', '/transactions?import=1');
  });

  it('ends with the account menu (Settings and Log out live there)', async () => {
    renderPage(<Sidebar />, { user: ADMIN_USER });
    expect(await screen.findByRole('button', { name: /account menu for asha/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^logout$/i })).toBeNull();
  });

  it('calls onNavigate when a link is followed (closes the mobile drawer)', async () => {
    const onNavigate = vi.fn();
    const user = userEvent.setup();
    renderPage(<Sidebar onNavigate={onNavigate} />);
    await user.click(await screen.findByRole('link', { name: /^budgets$/i }));
    await user.click(screen.getByRole('link', { name: /import statement/i }));
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });

  it('has no Reminders, Subscriptions or Family Members items, and no Admin block', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      const hrefs = screen.queryAllByRole('link').map((l) => l.getAttribute('href'));
      for (const moved of ['/reminders', '/subscriptions', '/family']) expect(hrefs).not.toContain(moved);
      // Scoped to the nav: the account block below it legitimately shows the role "Admin".
      expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByText(/^admin$/i)).toBeNull();

      unmount();
    }
  });

  it('keeps Transactions highlighted on its tab URLs', async () => {
    renderPage(<Sidebar />, { route: '/transactions?tab=subscriptions' });
    expect(await screen.findByRole('link', { name: /^transactions$/i })).toHaveAttribute('aria-current', 'page');
  });

  it('has no Settings link until the account menu is opened', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      expect(screen.queryByRole('link', { name: /^settings$/i })).toBeNull();
      expect(screen.queryAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain('/settings');

      unmount();
    }
  });

  it('has no dedicated Categories nav item — Categories moved under Settings', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      expect(screen.queryByRole('link', { name: /^categories$/i })).not.toBeInTheDocument();
      expect(screen.queryAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain('/categories');

      unmount();
    }
  });

  it('has no dedicated Real Estate nav item — Real Estate moved under the Assets tab', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      expect(screen.queryByRole('link', { name: /real estate/i })).not.toBeInTheDocument();
      expect(screen.queryAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain('/real-estate');
      expect(screen.getByRole('link', { name: /^assets$/i })).toHaveAttribute('href', '/assets');

      unmount();
    }
  });

  it('shows the app version at the foot, with the build time on hover', async () => {
    renderPage(<Sidebar />, { user: MEMBER_USER });
    await screen.findByRole('link', { name: /^home$/i });
    const label = versionLabel(BUILD_INFO);
    const footer = screen.getByText(label);
    expect(footer).toHaveTextContent(`App version ${label}`);
    expect(footer.closest('p')).toHaveAttribute('title', builtAtLabel(BUILD_INFO));
  });
});
