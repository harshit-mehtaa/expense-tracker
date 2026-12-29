/**
 * AddMemberDialog — name, email, a temporary password and a role, with what that role
 * can do read from the same table the server guards are checked against.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { AddMemberDialog } from '@/components/settings/AddMemberDialog';
import { renderPage, failOnConsoleError } from '../../support/renderPage';
import { url } from '../../support/handlers';

failOnConsoleError();

const COLOURS = ['#FF9933', '#138808', '#000080'];

function setup({ taken = ['#ff9933', null], fail }: { taken?: Array<string | null>; fail?: 'refused' | 'network' } = {}) {
  const seen: { body?: any } = {};
  const onClose = vi.fn();
  renderPage(<AddMemberDialog colours={COLOURS} takenColours={taken} onClose={onClose} />, {
    route: '/settings',
    handlers: [
      http.post(url('/admin/users'), async ({ request }) => {
        if (fail === 'network') return HttpResponse.error();
        if (fail) return HttpResponse.json({ message: 'That email is already in the family' }, { status: 409 });
        seen.body = await request.json();
        return HttpResponse.json({ data: { id: 'u-new', ...seen.body } }, { status: 201 });
      }),
    ],
  });
  return { seen, onClose };
}

type User = ReturnType<typeof userEvent.setup>;
const add = () => screen.getByRole('button', { name: 'Add member' });
const role = () => within(screen.getByRole('group', { name: 'Role' }));
async function fill(user: User) {
  await user.type(screen.getByLabelText(/^Name/), ' Nani ');
  await user.type(screen.getByLabelText(/^Email/), 'nani@example.com');
  await user.type(screen.getByLabelText(/^Temporary password/), 'Welcome#2026');
}

describe('AddMemberDialog', () => {
  it('adds a member in the first colour no one has', async () => {
    const user = userEvent.setup();
    const { seen, onClose } = setup();
    await fill(user);
    await user.click(add());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(seen.body).toEqual({ name: 'Nani', email: 'nani@example.com', password: 'Welcome#2026', role: 'MEMBER', colorTag: '#138808' });
  });

  it('when every colour is taken, starts again from the first', async () => {
    const user = userEvent.setup();
    const { seen } = setup({ taken: COLOURS });
    await fill(user);
    await user.click(add());
    await waitFor(() => expect(seen.body?.colorTag).toBe('#FF9933'));
  });

  it('says what each role can and can’t do, and sends the one picked', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    const member = within(screen.getByRole('region', { name: 'A Member can' }));
    expect(member.getByText('Add and edit their own transactions, accounts and budgets').parentElement).toHaveTextContent('Can: ');
    expect(member.getByText("See every member's accounts and transactions").parentElement).toHaveTextContent('Cannot: ');
    // What they can do first.
    expect(member.getAllByRole('listitem').map((li) => li.textContent?.startsWith('Can: '))).toEqual([true, true, false, false]);

    await user.click(role().getByRole('button', { name: 'Admin' }));
    expect(role().getByRole('button', { name: 'Admin' })).toHaveAttribute('aria-pressed', 'true');
    const admin = within(screen.getByRole('region', { name: 'An Admin can' }));
    expect(admin.queryByText(/Cannot:/)).toBeNull();

    await fill(user);
    await user.click(add());
    await waitFor(() => expect(seen.body?.role).toBe('ADMIN'));
  });

  it('says what is missing or wrong before sending anything', async () => {
    const user = userEvent.setup();
    const { seen } = setup();
    await user.click(add());
    expect(screen.getByLabelText(/^Name/)).toHaveAccessibleDescription('Enter their name');
    expect(screen.getByLabelText(/^Email/)).toHaveAccessibleDescription('Enter their email');
    expect(screen.getByLabelText(/^Temporary password/)).toHaveAccessibleDescription('At least 8 characters');
    await user.type(screen.getByLabelText(/^Email/), 'nani@');
    expect(screen.getByLabelText(/^Email/)).toHaveAccessibleDescription('Enter a valid email');
    expect(seen.body).toBeUndefined();
  });

  it('shows the server’s reason', async () => {
    const user = userEvent.setup();
    const { onClose } = setup({ fail: 'refused' });
    await fill(user);
    await user.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent('That email is already in the family');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('falls back to a plain message when the request never lands', async () => {
    const user = userEvent.setup();
    setup({ fail: 'network' });
    await fill(user);
    await user.click(add());
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not add member. Try again.');
  });
});
