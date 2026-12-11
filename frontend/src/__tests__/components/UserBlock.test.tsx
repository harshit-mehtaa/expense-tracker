/**
 * The user block at the foot of the sidebar, as in the reskin: soft initials, the name,
 * and "My settings · <role>". A plain link to My settings (/me); there is no menu. Log out
 * moved to My settings › Devices (MySettings.test). Rendered with the real AuthProvider
 * (renderPage), so every test first waits for the session restore to produce a user.
 */
import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';
import { UserBlock } from '@/components/layout/UserBlock';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { ADMIN_USER, MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

describe('UserBlock', () => {
  it('is a real link to My settings showing initials, name and a readable role', async () => {
    renderPage(<UserBlock />, { user: ADMIN_USER });
    const link = await screen.findByRole('link', { name: /asha/i });
    expect(link).toHaveAttribute('href', '/me');
    expect(link.querySelector('[data-avatar]')).toHaveTextContent('A');
    expect(link).toHaveTextContent('My settings · Admin');
    expect(link).not.toHaveTextContent('ADMIN');
  });

  it('says Member for a member', async () => {
    renderPage(<UserBlock />, { user: MEMBER_USER });
    expect(await screen.findByRole('link', { name: /ravi/i })).toHaveTextContent('My settings · Member');
  });

  it('navigates to /me and runs the onNavigate callback (closes the mobile drawer)', async () => {
    const ue = userEvent.setup();
    let navigated = 0;
    renderPage(<><UserBlock onNavigate={() => { navigated += 1; }} /><LocationProbe /></>, { route: '/transactions', user: ADMIN_USER });
    await ue.click(await screen.findByRole('link', { name: /asha/i }));
    expect(screen.getByTestId('location')).toHaveTextContent('/me');
    expect(navigated).toBe(1);
  });

  it('is marked current only on My settings', async () => {
    const { unmount } = renderPage(<UserBlock />, { route: '/me', user: ADMIN_USER });
    expect(await screen.findByRole('link', { name: /asha/i })).toHaveAttribute('aria-current', 'page');
    unmount();

    renderPage(<UserBlock />, { route: '/settings', user: ADMIN_USER });
    expect(await screen.findByRole('link', { name: /asha/i })).not.toHaveAttribute('aria-current');
  });
});
