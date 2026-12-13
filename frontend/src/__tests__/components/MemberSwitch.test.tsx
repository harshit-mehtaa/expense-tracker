/**
 * The sidebar's "Showing" switch: one app-wide choice of whose money every page shows,
 * replacing the per-page member chips. Rendered with the real Auth and ViewMember
 * providers (renderPage), and read through useMemberSelector the way pages read it.
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { MemberSwitch } from '@/components/layout/MemberSwitch';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { useAuth } from '@/contexts/AuthContext';
import { renderPage, failOnConsoleError, pickMember } from '../support/renderPage';
import { ADMIN_USER, MEMBER_USER } from '../support/fixtures';
import { url } from '../support/handlers';

failOnConsoleError();

/** What a page sees: the shared viewUserId. */
function ViewProbe() {
  const { viewUserId } = useMemberSelector();
  return <div data-testid="view">{viewUserId ?? 'everyone'}</div>;
}

const button = () => screen.findByRole('button', { name: 'Whose money to show' });

describe('MemberSwitch', () => {
  it('shows Everyone for an admin, with every member’s avatar', async () => {
    renderPage(<MemberSwitch />, { user: ADMIN_USER });
    const b = await button();
    expect(b).toHaveTextContent(/Showing:\s*Everyone/);
    expect(b).toHaveAttribute('aria-haspopup', 'listbox');
    expect(b).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(b.querySelectorAll('[data-avatar]')).toHaveLength(2));
  });

  it('lists Everyone and each member, and a choice reaches every reader of the view', async () => {
    const ue = userEvent.setup();
    renderPage(<><MemberSwitch /><ViewProbe /></>, { user: ADMIN_USER });

    await ue.click(await button());
    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(3);
    ['Everyone', 'Asha', 'Ravi'].forEach((name, i) => expect(options[i]).toHaveAccessibleName(name));
    expect(screen.getByRole('option', { name: 'Everyone' })).toHaveAttribute('aria-selected', 'true');

    await ue.click(screen.getByRole('option', { name: 'Ravi' }));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByTestId('view')).toHaveTextContent('u-member');
    expect(await button()).toHaveTextContent(/Showing:\s*Ravi/);
    expect(await button()).toHaveFocus();

    await pickMember(ue, 'Everyone');
    expect(screen.getByTestId('view')).toHaveTextContent('everyone');
  });

  it('works from the keyboard: arrows move, Enter chooses, Escape closes', async () => {
    const ue = userEvent.setup();
    renderPage(<><MemberSwitch /><ViewProbe /></>, { user: ADMIN_USER });
    (await button()).focus();
    await ue.keyboard('{Enter}');
    // Opening focuses the current choice.
    await waitFor(() => expect(screen.getByRole('option', { name: 'Everyone' })).toHaveFocus());
    await ue.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('option', { name: 'Ravi' })).toHaveFocus();
    await ue.keyboard('{Enter}');
    expect(screen.getByTestId('view')).toHaveTextContent('u-member');

    await ue.click(await button());
    await ue.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(await button()).toHaveFocus();
  });

  it('closes when you press outside it', async () => {
    const ue = userEvent.setup();
    renderPage(<><MemberSwitch /><p>elsewhere</p></>, { user: ADMIN_USER });
    await ue.click(await button());
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await ue.click(screen.getByText('elsewhere'));
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('says so when the members fail to load', async () => {
    const ue = userEvent.setup();
    renderPage(<MemberSwitch />, {
      user: ADMIN_USER,
      handlers: [http.get(url('/users/members'), () => HttpResponse.json({ message: 'boom' }, { status: 500 }))],
    });
    await ue.click(await button());
    expect(await screen.findByText('Could not load members')).toBeInTheDocument();
  });

  it('is a plain label for a member, who only ever sees their own and shared data', async () => {
    renderPage(<MemberSwitch />, { user: MEMBER_USER });
    expect(await screen.findByText('Mine + shared')).toBeInTheDocument();
    expect(screen.getByText('Showing:')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('forgets the choice when a different person signs in', async () => {
    const ue = userEvent.setup();
    function SwitchUser() {
      const { logout, login } = useAuth();
      return <button type="button" onClick={async () => { await logout(); await login('ravi@example.com', 'pw'); }}>switch user</button>;
    }
    renderPage(<><MemberSwitch /><ViewProbe /><SwitchUser /></>, {
      user: ADMIN_USER,
      handlers: [
        http.post(url('/auth/logout'), () => HttpResponse.json({ data: null })),
        http.post(url('/auth/login'), () => HttpResponse.json({ data: { user: { ...ADMIN_USER, id: 'u-other' }, accessToken: 't2' } })),
      ],
    });
    await pickMember(ue, 'Ravi');
    expect(screen.getByTestId('view')).toHaveTextContent('u-member');

    await ue.click(screen.getByRole('button', { name: 'switch user' }));
    await waitFor(() => expect(screen.getByTestId('view')).toHaveTextContent('everyone'));
    expect(await button()).toHaveTextContent(/Showing:\s*Everyone/);
  });
});
