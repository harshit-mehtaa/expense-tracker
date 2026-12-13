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

  it('has no dedicated Gold nav item', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      expect(screen.queryByRole('link', { name: /^gold$/i })).not.toBeInTheDocument();
      expect(screen.queryAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain('/gold');

      unmount();
    }
  });

  it('is the reskin\'s grouped nav: Home, then Money, Wealth, Protection & debt, Planning (Reminders moved to the header bell)', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      const nav = screen.getByRole('navigation', { name: 'Main' });
      const links = within(nav).getAllByRole('link');
      expect(links.map((l) => l.textContent)).toEqual([
        'Home', 'Transactions', 'Budgets', 'Accounts & deposits', 'Investments',
        'Assets', 'Loans & EMIs', 'Insurance', 'Tax Centre', 'Reports',
      ]);
      expect(links.map((l) => l.getAttribute('href'))).toEqual([
        '/', '/transactions', '/budgets', '/accounts', '/investments',
        '/assets', '/loans', '/insurance', '/tax', '/reports',
      ]);
      // Each group's list is named by its heading.
      const groups = [
        ['Money', ['Transactions', 'Budgets']],
        ['Wealth', ['Accounts & deposits', 'Investments', 'Assets']],
        ['Protection & debt', ['Loans & EMIs', 'Insurance']],
        ['Planning', ['Tax Centre', 'Reports']],
      ] as const;
      for (const [label, items] of groups) {
        const list = within(nav).getByRole('list', { name: label });
        expect(within(list).getAllByRole('link').map((l) => l.textContent)).toEqual(items);
      }

      unmount();
    }
  });

  it('offers "Import statement", deep-linking into the Transactions Import tab', async () => {
    renderPage(<Sidebar />);
    expect(await screen.findByRole('link', { name: /import statement/i })).toHaveAttribute('href', '/transactions?tab=import');
  });

  it('ends with Import statement, then Family settings, then the user block (My settings)', async () => {
    renderPage(<Sidebar />, { user: ADMIN_USER });
    const userBlock = await screen.findByRole('link', { name: /asha/i });
    const importLink = screen.getByRole('link', { name: /import statement/i });
    const family = screen.getByRole('link', { name: /^family settings$/i });
    expect(family).toHaveAttribute('href', '/settings');
    expect(userBlock).toHaveAttribute('href', '/me');
    expect(importLink.compareDocumentPosition(family) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(family.compareDocumentPosition(userBlock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The sidebar's buttons are the eye beside the name and the "Showing" switch; the foot
    // has none, and the drawer's close button only comes with onClose.
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Hide amounts', 'Whose money to show']);
  });

  it('gives an ADMIN the "Whose money to show" switch under the brand', async () => {
    renderPage(<Sidebar />, { user: ADMIN_USER });
    const sw = await screen.findByRole('button', { name: 'Whose money to show' });
    expect(sw).toHaveAttribute('aria-haspopup', 'listbox');
    expect(sw).toHaveAttribute('aria-expanded', 'false');
    expect(sw).toHaveTextContent(/Showing:\s*Everyone/);
    expect(screen.getByText('Family Finance').compareDocumentPosition(sw) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('gives a MEMBER the Family settings link (their Activity, Categories and Data live there) and a plain "Mine + shared" label, not a switch', async () => {
    renderPage(<Sidebar />, { user: MEMBER_USER });
    const userBlock = await screen.findByRole('link', { name: /ravi/i });
    const importLink = screen.getByRole('link', { name: /import statement/i });
    const settings = screen.getByRole('link', { name: /^family settings$/i });
    expect(settings).toHaveAttribute('href', '/settings');
    expect(importLink.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(settings.compareDocumentPosition(userBlock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('Mine + shared')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Whose money to show' })).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Hide amounts']);
  });

  it('highlights Family settings on any of its tabs', async () => {
    renderPage(<Sidebar />, { route: '/settings?tab=categories' });
    expect(await screen.findByRole('link', { name: /^family settings$/i })).toHaveAttribute('aria-current', 'page');
  });

  it('marks Import statement current only on the Import tab', async () => {
    const { unmount } = renderPage(<Sidebar />, { route: '/transactions?tab=import' });
    expect(await screen.findByRole('link', { name: /import statement/i })).toHaveAttribute('aria-current', 'page');
    unmount();
    renderPage(<Sidebar />, { route: '/transactions' });
    expect(await screen.findByRole('link', { name: /import statement/i })).not.toHaveAttribute('aria-current');
  });

  it('offers a close button only in the drawer, which calls onClose', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage(<Sidebar />);
    await screen.findByRole('navigation', { name: 'Main' });
    expect(screen.queryByRole('button', { name: 'Close menu' })).toBeNull();
    unmount();
    const onClose = vi.fn();
    renderPage(<Sidebar onClose={onClose} />);
    await user.click(await screen.findByRole('button', { name: 'Close menu' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onNavigate when a link is followed (closes the mobile drawer)', async () => {
    const onNavigate = vi.fn();
    const user = userEvent.setup();
    renderPage(<Sidebar onNavigate={onNavigate} />);
    await user.click(await screen.findByRole('link', { name: /^budgets$/i }));
    await user.click(screen.getByRole('link', { name: /import statement/i }));
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });

  it('has no Subscriptions or Family Members items, and no Admin block', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      const hrefs = screen.queryAllByRole('link').map((l) => l.getAttribute('href'));
      for (const moved of ['/subscriptions', '/family', '/deposits']) expect(hrefs).not.toContain(moved);
      expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByText(/^admin$/i)).toBeNull();

      unmount();
    }
  });

  it.each(['subscriptions', 'import'])('keeps Transactions highlighted on ?tab=%s', async (tab) => {
    renderPage(<Sidebar />, { route: `/transactions?tab=${tab}` });
    expect(await screen.findByRole('link', { name: /^transactions$/i })).toHaveAttribute('aria-current', 'page');
  });

  it('highlights Accounts & deposits on its deposits tab', async () => {
    renderPage(<Sidebar />, { route: '/accounts?tab=deposits' });
    expect(await screen.findByRole('link', { name: 'Accounts & deposits' })).toHaveAttribute('aria-current', 'page');
  });

  it('has no dedicated Categories nav item — Categories is a Family settings tab', async () => {
    for (const user of [ADMIN_USER, MEMBER_USER]) {
      const { unmount } = renderPage(<Sidebar />, { user });
      await screen.findByRole('link', { name: /^home$/i });

      expect(screen.queryByRole('link', { name: /^categories$/i })).not.toBeInTheDocument();
      expect(screen.queryAllByRole('link').map((l) => l.getAttribute('href'))).not.toContain('/categories');

      unmount();
    }
  });

  it('has no dedicated Real Estate nav item', async () => {
    renderPage(<Sidebar />);
    await screen.findByRole('link', { name: /^home$/i });
    expect(screen.queryByRole('link', { name: /real estate/i })).not.toBeInTheDocument();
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
