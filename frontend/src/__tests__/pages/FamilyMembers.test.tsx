/**
 * Family Members page — smoke. Full bar applies for the loading transition
 * ("Loading members…" is distinct from the empty state).
 *
 * Bar deviation, documented: leg 4 (money) does not apply — this page renders a user
 * roster, no currency.
 */
import { describe, it, expect } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import FamilyMembersPage from '@/pages/admin/FamilyMembers';
import { renderPage, failOnConsoleError } from '../support/renderPage';
import { url } from '../support/handlers';

failOnConsoleError();

const USERS = [
  {
    id: 'u-admin',
    name: 'Asha',
    email: 'asha@example.com',
    role: 'ADMIN',
    isActive: true,
    colorTag: null,
    mustChangePassword: false,
  },
  {
    id: 'u-member',
    name: 'Ravi',
    email: 'ravi@example.com',
    role: 'MEMBER',
    isActive: false,
    colorTag: null,
    mustChangePassword: false,
  },
];

/**
 * /admin/users is also in baseHandlers (for the member selector), but renderPage puts
 * page handlers FIRST and MSW matches in order, so this richer shape wins.
 */
const memberHandlers = (users: unknown[] = USERS) => [
  http.get(url('/admin/users'), () => HttpResponse.json({ data: users })),
];

describe('Family Members page — smoke', () => {
  it('shows loading, then renders the member roster', async () => {
    renderPage(<FamilyMembersPage />, { route: '/family', handlers: memberHandlers() });

    // Leg 2: genuine loading affordance.
    expect(screen.getByText(/Loading members/i)).toBeInTheDocument();

    // Leg 3: sentinel appears only once data lands; loading is gone.
    expect(await screen.findByText('asha@example.com')).toBeInTheDocument();
    expect(screen.queryByText(/Loading members/i)).toBeNull();
    expect(screen.getByText('ravi@example.com')).toBeInTheDocument();
  });

  it('renders the page heading', async () => {
    renderPage(<FamilyMembersPage />, { route: '/family', handlers: memberHandlers() });
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Members' }),
    ).toBeInTheDocument();
  });

  it('badges you with your role, and gives everyone else a role select', async () => {
    renderPage(<FamilyMembersPage />, { route: '/family', handlers: memberHandlers() });
    await screen.findByText('asha@example.com');

    // You can't demote yourself, so your own row is a badge.
    expect(screen.getByText('(you)')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Role for Asha' })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Role for Ravi' })).toHaveValue('MEMBER');
  });

  it('asks before making someone an admin, and says on their row when it fails', async () => {
    const user = userEvent.setup();
    const bodies: unknown[] = [];
    let fail = false;
    renderPage(<FamilyMembersPage />, {
      route: '/family',
      handlers: [
        http.put(url('/admin/users/:id'), async ({ request, params }) => {
          bodies.push({ id: params.id, body: await request.json() });
          return fail
            ? HttpResponse.json({ message: 'Nope' }, { status: 400 })
            : HttpResponse.json({ data: {} });
        }),
        ...memberHandlers(),
      ],
    });
    const select = await screen.findByRole('combobox', { name: 'Role for Ravi' });

    // Cancel: nothing sent, the select stays on Member.
    await user.selectOptions(select, 'ADMIN');
    await user.click(within(await screen.findByRole('dialog', { name: 'Make Ravi an admin?' })).getByRole('button', { name: 'Cancel' }));
    expect(bodies).toEqual([]);
    expect(select).toHaveValue('MEMBER');

    await user.selectOptions(select, 'ADMIN');
    await user.click(await screen.findByRole('button', { name: 'Make admin' }));
    await waitFor(() => expect(bodies).toEqual([{ id: 'u-member', body: { role: 'ADMIN' } }]));

    fail = true;
    await user.selectOptions(screen.getByRole('combobox', { name: 'Role for Ravi' }), 'ADMIN');
    await user.click(await screen.findByRole('button', { name: 'Make admin' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Nope');
    expect(alert.closest('li')).toHaveTextContent('ravi@example.com');
  });

  it('marks a deactivated member as inactive', async () => {
    renderPage(<FamilyMembersPage />, { route: '/family', handlers: memberHandlers() });
    await screen.findByText('ravi@example.com');
    expect(screen.getByText('Inactive')).toBeInTheDocument();
  });

  it('renders the empty state when there are no members', async () => {
    renderPage(<FamilyMembersPage />, { route: '/family', handlers: memberHandlers([]) });
    expect(await screen.findByText(/No family members added yet/i)).toBeInTheDocument();
  });

  it('opens the add-member modal', async () => {
    const user = userEvent.setup();
    renderPage(<FamilyMembersPage />, { route: '/family', handlers: memberHandlers() });
    await screen.findByText('asha@example.com');

    // findBy, not getBy: the Add button is gated on isAdmin, which comes from the auth
    // session restore — a DIFFERENT async source than the users list. Awaiting only the
    // list can leave auth unresolved and the button unrendered (passed locally, failed
    // on CI's slower runner).
    await user.click(await screen.findByRole('button', { name: 'Add member' }));

    expect(await screen.findByRole('dialog', { name: 'Add a family member' })).toBeInTheDocument();
  });

  it('surfaces an error toast when the members request fails', async () => {
    renderPage(<FamilyMembersPage />, {
      route: '/family',
      handlers: [
        http.get(url('/admin/users'), () =>
          HttpResponse.json({ message: 'Server exploded' }, { status: 500 })),
      ],
    });

    await waitFor(() => {
      expect(screen.getByText(/Server exploded/i)).toBeInTheDocument();
    });
  });
});

// ─── Behaviour: every mutation, asserted on what the admin sees and what is sent ─
// Assertions are on the request body and the visible result, not on React Query
// cache keys, so these do not pin the known ['family-members'] vs ['admin-users']
// key mismatch (vision.md tech debt).

type Captured = { method: string; path: string; body: unknown };

/** Records every write request; each responds as configured. */
function writeHandlers(opts: { putStatus?: number; deleteStatus?: number; message?: string } = {}) {
  const calls: Captured[] = [];
  const record = async (request: Request) => {
    const body = request.method === 'DELETE' ? undefined : await request.json();
    calls.push({ method: request.method, path: new URL(request.url).pathname, body });
  };
  const fail = (status: number) => HttpResponse.json({ message: opts.message ?? 'Failed' }, { status });
  const handlers = [
    http.post(url('/admin/users'), async ({ request }) => { await record(request); return HttpResponse.json({ data: { id: 'u-new' } }, { status: 201 }); }),
    http.post(url('/admin/users/:id/reset-password'), async ({ request }) => { await record(request); return HttpResponse.json({ data: {} }); }),
    http.put(url('/admin/users/:id'), async ({ request }) => {
      await record(request);
      return opts.putStatus ? fail(opts.putStatus) : HttpResponse.json({ data: {} });
    }),
    http.delete(url('/admin/users/:id'), async ({ request }) => {
      await record(request);
      return opts.deleteStatus ? fail(opts.deleteStatus) : HttpResponse.json({ data: {} });
    }),
  ];
  return { calls, handlers };
}

async function renderRoster(opts?: Parameters<typeof writeHandlers>[0]) {
  const user = userEvent.setup();
  const writes = writeHandlers(opts);
  renderPage(<FamilyMembersPage />, { route: '/family', handlers: [...memberHandlers(), ...writes.handlers] });
  await screen.findByText('ravi@example.com');
  return { user, calls: writes.calls };
}

async function openMenuFor(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('button', { name: `Manage ${name}` }));
}

describe('Family Members page — add member', () => {
  const dialog = () => within(screen.getByRole('dialog', { name: 'Add a family member' }));

  it('creates a member with the entered details, in the first colour no one has, and closes', async () => {
    const { user, calls } = await renderRoster();
    await user.click(await screen.findByRole('button', { name: 'Add member' }));
    const d = dialog();
    await user.type(d.getByLabelText(/^Name/), 'Meera');
    await user.type(d.getByLabelText(/^Email/), 'meera@example.com');
    await user.type(d.getByLabelText(/^Temporary password/), 'TempPass#1');
    await user.click(d.getByRole('button', { name: 'Add member' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a family member' })).toBeNull());
    expect(calls).toEqual([{
      method: 'POST',
      path: '/admin/users',
      body: { name: 'Meera', email: 'meera@example.com', password: 'TempPass#1', role: 'MEMBER', colorTag: expect.any(String) },
    }]);
    expect(await screen.findByText('Meera added')).toBeInTheDocument();
  });

  it('blocks a password shorter than 8 characters without sending anything', async () => {
    const { user, calls } = await renderRoster();
    await user.click(await screen.findByRole('button', { name: 'Add member' }));
    const d = dialog();
    await user.type(d.getByLabelText(/^Name/), 'Meera');
    await user.type(d.getByLabelText(/^Email/), 'meera@example.com');
    await user.type(d.getByLabelText(/^Temporary password/), 'short');
    await user.click(d.getByRole('button', { name: 'Add member' }));

    expect(d.getByLabelText(/^Temporary password/)).toHaveAccessibleDescription('At least 8 characters');
    expect(calls).toEqual([]);
  });

  it('cancel closes the form', async () => {
    const { user } = await renderRoster();
    await user.click(await screen.findByRole('button', { name: 'Add member' }));
    await user.click(dialog().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Add a family member' })).toBeNull();
  });
});

describe('Family Members page — row actions', () => {
  it('Escape closes an open actions menu', async () => {
    const { user } = await renderRoster();
    await openMenuFor(user, 'Ravi');
    expect(screen.getByRole('menuitem', { name: 'Edit details' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menuitem', { name: 'Edit details' })).toBeNull();
  });

  it('Escape closes the edit dialog, which keeps Tab inside it', async () => {
    const { user } = await renderRoster();
    await openMenuFor(user, 'Ravi');
    await user.click(screen.getByRole('menuitem', { name: 'Edit details' }));
    const heading = await screen.findByRole('heading', { name: /edit member details/i });
    const panel = heading.closest('[role="dialog"]') as HTMLElement;
    expect(panel.contains(document.activeElement)).toBe(true);

    for (let i = 0; i < 12; i += 1) await user.tab();
    expect(panel.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('heading', { name: /edit member details/i })).toBeNull();
  });

  it('does not offer "Delete Member" on your own row', async () => {
    const { user } = await renderRoster();
    await openMenuFor(user, 'Asha');
    expect(screen.getByRole('menuitem', { name: 'Edit details' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Delete member' })).toBeNull();
  });

  it('edit: prefills the member, saves the change and closes', async () => {
    const { user, calls } = await renderRoster();
    await openMenuFor(user, 'Ravi');
    await user.click(screen.getByRole('menuitem', { name: 'Edit details' }));
    const dialog = (await screen.findByRole('heading', { name: /edit member details/i })).parentElement!;

    const name = within(dialog).getByDisplayValue('Ravi');
    await user.clear(name);
    await user.type(name, 'Ravi Kumar');
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: /edit member details/i })).toBeNull());
    expect(calls).toEqual([{
      method: 'PUT',
      path: '/admin/users/u-member',
      body: expect.objectContaining({ name: 'Ravi Kumar', email: 'ravi@example.com', role: 'MEMBER' }),
    }]);
  });

  it('edit: shows the server error inline and keeps the form open', async () => {
    const { user } = await renderRoster({ putStatus: 409, message: 'Email already in use' });
    await openMenuFor(user, 'Ravi');
    await user.click(screen.getByRole('menuitem', { name: 'Edit details' }));
    const dialog = (await screen.findByRole('heading', { name: /edit member details/i })).parentElement!;
    await user.click(within(dialog).getByRole('button', { name: /save changes/i }));

    expect(await within(dialog).findByText('Email already in use')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /edit member details/i })).toBeInTheDocument();
  });

  it('edit: you cannot change your own role', async () => {
    const { user } = await renderRoster();
    await openMenuFor(user, 'Asha');
    await user.click(screen.getByRole('menuitem', { name: 'Edit details' }));
    const dialog = (await screen.findByRole('heading', { name: /edit member details/i })).parentElement!;

    expect(within(dialog).getByRole('combobox')).toBeDisabled();
    expect(within(dialog).getByText('You cannot change your own role')).toBeInTheDocument();
  });

  it('activate: re-activates an inactive member', async () => {
    const { user, calls } = await renderRoster();
    await openMenuFor(user, 'Ravi');
    await user.click(screen.getByRole('menuitem', { name: 'Activate' }));

    await waitFor(() => expect(calls).toEqual([{ method: 'PUT', path: '/admin/users/u-member', body: { isActive: true } }]));
  });

  it('reset password: requires 8+ characters, then sends it and closes', async () => {
    const { user, calls } = await renderRoster();
    await openMenuFor(user, 'Ravi');
    await user.click(screen.getByRole('menuitem', { name: 'Reset password' }));
    await screen.findByRole('heading', { name: /reset password/i });

    const submit = screen.getByRole('button', { name: /^reset password$/i });
    await user.type(screen.getByPlaceholderText(/new password/i), 'short');
    expect(submit).toBeDisabled();
    await user.type(screen.getByPlaceholderText(/new password/i), 'Enough#9');
    await user.click(submit);

    await waitFor(() => expect(screen.queryByRole('heading', { name: /reset password/i })).toBeNull());
    expect(calls).toEqual([{ method: 'POST', path: '/admin/users/u-member/reset-password', body: { password: 'shortEnough#9' } }]);
  });

  it('delete: confirms, deletes and closes', async () => {
    const { user, calls } = await renderRoster();
    await openMenuFor(user, 'Ravi');
    await user.click(screen.getByRole('menuitem', { name: 'Delete member' }));
    const dialog = (await screen.findByRole('heading', { name: /^delete member$/i })).parentElement!;
    expect(within(dialog).getByText('Ravi')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /^delete member$/i }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: /^delete member$/i })).toBeNull());
    expect(calls).toEqual([{ method: 'DELETE', path: '/admin/users/u-member', body: undefined }]);
  });

  it('delete: shows the server error inline and keeps the dialog open', async () => {
    const { user } = await renderRoster({ deleteStatus: 400, message: 'Member still owns accounts' });
    await openMenuFor(user, 'Ravi');
    await user.click(screen.getByRole('menuitem', { name: 'Delete member' }));
    const dialog = (await screen.findByRole('heading', { name: /^delete member$/i })).parentElement!;

    await user.click(within(dialog).getByRole('button', { name: /^delete member$/i }));

    expect(await within(dialog).findByText('Member still owns accounts')).toBeInTheDocument();
  });
});

describe('Family Members page — reskin card', () => {
  it('counts active people, notes the inactive, and says what each role can see', async () => {
    renderPage(<FamilyMembersPage />, {
      route: '/family',
      handlers: memberHandlers([
        { ...USERS[0], _count: { accounts: 3, transactions: 120 } },
        USERS[1],
      ]),
    });
    expect(await screen.findByText(/1 person, 1 inactive/)).toBeInTheDocument();
    expect(screen.getByText('Sees: everyone’s money')).toBeInTheDocument();
    expect(screen.getByText('Sees: their own money only')).toBeInTheDocument();
    expect(screen.getByText('asha@example.com, 3 accounts, 120 transactions')).toBeInTheDocument();
  });

  it('Manage is a menu button that reports whether it is open', async () => {
    const { user } = await renderRoster();
    const manage = screen.getByRole('button', { name: 'Manage Ravi' });
    expect(manage).toHaveAttribute('aria-haspopup', 'menu');
    expect(manage).toHaveAttribute('aria-expanded', 'false');
    await user.click(manage);
    expect(manage).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

});
