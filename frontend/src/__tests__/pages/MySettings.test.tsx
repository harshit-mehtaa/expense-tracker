/**
 * My settings (/me): what only the signed-in person sees. Profile (with PAN), password
 * with Log out for this device, and theme. The design's Notifications and Devices
 * sections were dropped deliberately — nothing about either is stored — so their tests
 * went with them; Log out moved under Sign-in & security. Family-wide settings are
 * tested in Settings.test.
 *
 * Bar deviations, documented:
 *   - Leg 2 (loading affordance) and leg 3 (fetch sentinel) do not apply: the page reads
 *     the session (AuthContext) and only /auth/me for the PAN.
 *   - Leg 4 (money) does not apply: there is no money on this page.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import MySettingsPage from '@/pages/MySettings';
import { useAuth } from '@/contexts/AuthContext';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';
import { ADMIN_USER, MEMBER_USER } from '../support/fixtures';

failOnConsoleError();

function AuthProbe() {
  const { user } = useAuth();
  return <div data-testid="auth-user">{user ? user.email : 'none'}</div>;
}

// By id, not role+name: the toast region is also named "Notifications".
const section = (id: string) => {
  const el = document.getElementById(id);
  expect(el).toHaveAccessibleName();
  return el as HTMLElement;
};

describe('My settings — page', () => {
  it('is titled My settings, says only you see it, and shows its three cards', async () => {
    renderPage(<MySettingsPage />, { route: '/me' });
    expect(await screen.findByRole('heading', { level: 1, name: /^my settings$/i })).toBeInTheDocument();
    expect(screen.getByText(/only you see these/i)).toBeInTheDocument();
    expect(section('profile')).toHaveAccessibleName('Profile');
    expect(section('security')).toHaveAccessibleName('Sign-in and security');
    expect(section('display')).toHaveAccessibleName('Display');
    // Nothing for settings that aren't stored anywhere.
    expect(document.getElementById('notifications')).toBeNull();
    expect(document.getElementById('devices')).toBeNull();
    expect(screen.queryByText(/two-step|passkey/i)).toBeNull();
  });

  it('lists the formats the whole app uses, read-only', async () => {
    renderPage(<MySettingsPage />, { route: '/me' });
    const display = await waitFor(() => section('display'));
    expect(within(display).getByText('Lakh and crore')).toBeInTheDocument();
    expect(within(display).getByText('DD/MM/YYYY')).toBeInTheDocument();
    expect(within(display).getByText('April to March')).toBeInTheDocument();
  });
});

describe('My settings — profile', () => {
  it('a MEMBER sees their details and role read-only', async () => {
    renderPage(<MySettingsPage />, { route: '/me', user: MEMBER_USER });
    const profile = await screen.findByRole('region', { name: 'Profile' });
    expect(await within(profile).findAllByText(MEMBER_USER.name)).not.toHaveLength(0);
    expect(within(profile).getByText(MEMBER_USER.email)).toBeInTheDocument();
    expect(within(profile).getByText('Member')).toBeInTheDocument();
    // The only profile write is admin-only, so a Member gets no form that can only 403.
    expect(within(profile).queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /save changes/i })).toBeNull();
    expect(within(profile).getByText(/an admin can change your name, email or PAN/i)).toBeInTheDocument();
  });

  it('saves the profile and says so', async () => {
    const user = userEvent.setup();
    let body: unknown;
    let saved = false;
    const { queryClient } = renderPage(<MySettingsPage />, {
      route: '/me',
      handlers: [
        http.put(url(`/admin/users/${ADMIN_USER.id}`), async ({ request }) => {
          body = await request.json();
          saved = true;
          return HttpResponse.json({ data: { ...ADMIN_USER, name: 'Asha Mehta' } });
        }),
        // After the save the page re-reads the signed-in user.
        http.get(url('/auth/me'), () => HttpResponse.json({ data: saved ? { ...ADMIN_USER, name: 'Asha Mehta' } : ADMIN_USER })),
      ],
    });

    const name = await screen.findByLabelText(/full name/i);
    await user.clear(name);
    await user.type(name, 'Asha Mehta');
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(body).toEqual({ name: 'Asha Mehta', email: ADMIN_USER.email }));
    // The member lists (Members tab, the sidebar's Showing switch) carry the name too.
    await waitFor(() => expect(invalidate.mock.calls.map(([f]) => f?.queryKey))
      .toEqual(expect.arrayContaining([['admin-users'], ['family-members']])));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    // The refreshed user shows in the profile header too.
    expect(within(section('profile')).getByText('Asha Mehta', { selector: 'p' })).toBeInTheDocument();
  });

  it('shows the saved PAN and sends it only when it changed', async () => {
    const user = userEvent.setup();
    let body: unknown;
    renderPage(<MySettingsPage />, {
      route: '/me',
      handlers: [
        http.get(url('/auth/me'), () => HttpResponse.json({ data: { ...ADMIN_USER, panNumberMasked: 'ABCDE****F' } })),
        http.put(url(`/admin/users/${ADMIN_USER.id}`), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: ADMIN_USER });
        }),
      ],
    });
    const pan = await screen.findByLabelText(/^pan/i);
    await waitFor(() => expect(pan).toHaveValue('ABCDE****F'));
    await user.clear(pan);
    await user.type(pan, 'PQRST****Z');
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => expect(body).toEqual({ name: ADMIN_USER.name, email: ADMIN_USER.email, panNumberMasked: 'PQRST****Z' }));
  });

  it('a MEMBER sees their PAN read-only', async () => {
    renderPage(<MySettingsPage />, {
      route: '/me',
      user: MEMBER_USER,
      handlers: [http.get(url('/auth/me'), () => HttpResponse.json({ data: { ...MEMBER_USER, panNumberMasked: 'ABCDE****F' } }))],
    });
    const profile = await screen.findByRole('region', { name: 'Profile' });
    expect(await within(profile).findByText('ABCDE****F')).toBeInTheDocument();
    expect(within(profile).queryByRole('textbox')).toBeNull();
  });
});

describe('My settings — sign-in & security', () => {
  /** Change opens the password form in a dialog. */
  async function openChange(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Change' }));
    return screen.getByRole('dialog', { name: 'Change password' });
  }

  async function fill(user: ReturnType<typeof userEvent.setup>, oldPwd: string, newPwd: string, confirm: string) {
    await openChange(user);
    await user.type(await screen.findByLabelText(/current password/i), oldPwd);
    await user.type(screen.getByLabelText(/^new password/i), newPwd);
    await user.type(screen.getByLabelText(/confirm new password/i), confirm);
    await user.click(screen.getByRole('button', { name: /update password/i }));
  }

  it('changes the password (sending only old and new), then signs out, as the server has', async () => {
    const user = userEvent.setup();
    let body: unknown;
    let loggedOut = false;
    renderPage(<MySettingsPage />, {
      route: '/me',
      handlers: [
        http.post(url('/auth/change-password'), async ({ request }) => {
          body = await request.json();
          return HttpResponse.json({ data: { ok: true } });
        }),
        http.post(url('/auth/logout'), () => { loggedOut = true; return HttpResponse.json({ data: {} }); }),
      ],
    });
    await fill(user, 'OldPass@1', 'NewPass1x', 'NewPass1x');

    expect(await screen.findByText(/Sign in with your new password/)).toBeInTheDocument();
    expect(body).toEqual({ oldPassword: 'OldPass@1', newPassword: 'NewPass1x' });
    await waitFor(() => expect(loggedOut).toBe(true));
    expect(screen.queryByRole('dialog', { name: 'Change password' })).toBeNull();
  });

  it('ticks the server’s rules as they are met', async () => {
    const user = userEvent.setup();
    renderPage(<MySettingsPage />, { route: '/me' });
    await openChange(user);
    const ruleItems = () => within(screen.getByLabelText(/^new password/i).closest('form')!).getAllByRole('listitem');
    expect(ruleItems().map((li) => li.textContent)).toEqual([
      '8+ characters (not met)', 'An uppercase letter (not met)', 'A number (not met)', 'Not your email (not met)',
    ]);
    await user.type(screen.getByLabelText(/^new password/i), 'abcdefgH');
    expect(ruleItems().map((li) => li.textContent)).toEqual([
      '8+ characters (met)', 'An uppercase letter (met)', 'A number (not met)', 'Not your email (met)',
    ]);
  });

  it('warns about the setup password only while the account still has it', async () => {
    renderPage(<MySettingsPage />, { route: '/me', user: { ...ADMIN_USER, mustChangePassword: true } });
    expect(await screen.findByText(/still using the setup password/i)).toBeInTheDocument();
  });

  it('shows no setup-password warning once it has been changed', async () => {
    renderPage(<MySettingsPage />, { route: '/me' });
    await screen.findByRole('button', { name: 'Change' });
    expect(screen.queryByText(/still using the setup password/i)).toBeNull();
  });

  it('rejects a weak password and a mismatched confirmation before calling the server', async () => {
    const user = userEvent.setup();
    let calls = 0;
    renderPage(<MySettingsPage />, {
      route: '/me',
      handlers: [http.post(url('/auth/change-password'), () => { calls += 1; return HttpResponse.json({ data: {} }); })],
    });
    await fill(user, 'OldPass@1', 'weak', 'other');

    expect(await screen.findByText(/does not meet password requirements/i)).toBeInTheDocument();
    expect(screen.getByText(/does not match the new password/i)).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it('says so when the server refuses, and Cancel closes the form', async () => {
    const user = userEvent.setup();
    renderPage(<MySettingsPage />, {
      route: '/me',
      handlers: [http.post(url('/auth/change-password'), () => HttpResponse.json({ message: 'Wrong password' }, { status: 400 }))],
    });
    await fill(user, 'OldPass@1', 'NewPass1x', 'NewPass1x');
    const dialog = screen.getByRole('dialog', { name: 'Change password' });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/password not changed/i);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Change password' })).toBeNull();
  });
});

describe('My settings — display', () => {
  it('switches the theme, which persists and themes the document', async () => {
    const user = userEvent.setup();
    renderPage(<MySettingsPage />, { route: '/me' });
    const theme = await screen.findByRole('group', { name: 'Theme' });

    await user.click(within(theme).getByRole('button', { name: 'Dark' }));
    expect(within(theme).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(theme).getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'false');
    expect(document.documentElement).toHaveClass('dark');
    expect(localStorage.getItem('theme')).toBe('dark');

    await user.click(within(theme).getByRole('button', { name: 'Light' }));
    expect(document.documentElement).not.toHaveClass('dark');

    await user.click(within(theme).getByRole('button', { name: 'Match my device' }));
    expect(within(theme).getByRole('button', { name: 'Match my device' })).toHaveAttribute('aria-pressed', 'true');
    expect(localStorage.getItem('theme')).toBe('system');
  });
});

describe('My settings — this device and log out', () => {
  it('shows this device under Sign-in & security, with the true session length', async () => {
    renderPage(<MySettingsPage />, { route: '/me' });
    await screen.findByRole('heading', { level: 1, name: /my settings/i });
    const s = section('security');
    expect(s).toHaveTextContent(/this device/i);
    expect(s).toHaveTextContent(/lasts 7 days/i);
  });

  it('logs out', async () => {
    const user = userEvent.setup();
    let calls = 0;
    renderPage(<><MySettingsPage /><AuthProbe /></>, {
      route: '/me',
      handlers: [http.post(url('/auth/logout'), () => { calls += 1; return HttpResponse.json({ success: true }); })],
    });
    await waitFor(() => expect(screen.getByTestId('auth-user')).toHaveTextContent('asha@example.com'));
    await user.click(screen.getByRole('button', { name: /log out/i }));
    await waitFor(() => expect(calls).toBe(1));
    await waitFor(() => expect(screen.getByTestId('auth-user')).toHaveTextContent('none'));
  });

  it('a failed server logout still signs out locally, without an unhandled rejection', async () => {
    const user = userEvent.setup();
    let calls = 0;
    renderPage(<><MySettingsPage /><AuthProbe /></>, {
      route: '/me',
      handlers: [http.post(url('/auth/logout'), () => { calls += 1; return HttpResponse.json({ message: 'Server exploded' }, { status: 500 }); })],
    });
    await waitFor(() => expect(screen.getByTestId('auth-user')).toHaveTextContent('asha@example.com'));

    await user.click(screen.getByRole('button', { name: /log out/i }));

    await waitFor(() => expect(calls).toBe(1));
    // Signed out locally even though the server call failed; failOnConsoleError and
    // vitest's unhandled-rejection check cover "no uncaught error".
    await waitFor(() => expect(screen.getByTestId('auth-user')).toHaveTextContent('none'));
  });
});
