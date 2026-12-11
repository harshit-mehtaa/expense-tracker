import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Users, Plus, UserX, Key, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { SectionCard } from '@/components/investments/parts';

function useUsers() {
  return useQuery({
    queryKey: ['admin-users'],
    queryFn: () => api.get<{ data: any[] }>('/admin/users').then((r) => r.data.data),
  });
}

const userSchema = z.object({
  name: z.string().min(1, 'Required'),
  email: z.string().email(),
  password: z.string().min(8, 'Minimum 8 characters'),
  role: z.enum(['ADMIN', 'MEMBER']).default('MEMBER'),
  colorTag: z.string().optional(),
  panNumberMasked: z.string().optional(),
});

const editUserSchema = z.object({
  name: z.string().min(1, 'Required'),
  email: z.string().email('Valid email required'),
  role: z.enum(['ADMIN', 'MEMBER']),
  colorTag: z.string().optional(),
  panNumberMasked: z.string().optional(),
});

type UserForm = z.infer<typeof userSchema>;
type EditUserForm = z.infer<typeof editUserSchema>;

const MEMBER_COLORS = ['#FF9933', '#138808', '#000080', '#9B2335', '#2E86C1', '#8E44AD', '#117A65', '#784212'];

/**
 * The MEMBERS card of Family settings, plus the add, edit, reset-password and delete
 * dialogs behind it. There are no email invites: "Add member" adds the member with a
 * temporary password they change at first sign-in.
 */
export default function FamilyMembersPage({ addOpen, onAddOpenChange }: {
  /** Controlled by the page header's "Add member" button when given. */
  addOpen?: boolean;
  onAddOpenChange?: (open: boolean) => void;
} = {}) {
  const qc = useQueryClient();
  // Both member lists: this page's (admin-users) and the one behind the sidebar's
  // Showing switch and the owner pickers (family-members).
  const invalidateMembers = () => {
    qc.invalidateQueries({ queryKey: ['admin-users'] });
    qc.invalidateQueries({ queryKey: ['family-members'] });
  };
  const { user: currentUser } = useAuth();
  const [showFormLocal, setShowFormLocal] = useState(false);
  // The header's "Add member" button drives the form when Settings passes it in;
  // rendered on its own, the card carries the button itself.
  const controlled = addOpen !== undefined;
  const showForm = controlled ? addOpen : showFormLocal;
  const setShowForm = (open: boolean) => (controlled ? onAddOpenChange?.(open) : setShowFormLocal(open));
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [resetPwdUser, setResetPwdUser] = useState<{ id: string; name: string } | null>(null);
  const [newPwd, setNewPwd] = useState('');
  const [editUser, setEditUser] = useState<any | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [deleteUser, setDeleteUser] = useState<{ id: string; name: string } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const { data: users = [], isLoading } = useUsers();

  // Close dropdown on Escape key
  useEffect(() => {
    if (!activeMenu) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setActiveMenu(null);
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [activeMenu]);

  // ── Create form ────────────────────────────────────────────────────────────
  const { register, handleSubmit, reset, watch, setValue, formState: { errors } } = useForm<UserForm>({
    resolver: zodResolver(userSchema),
    defaultValues: { role: 'MEMBER', colorTag: MEMBER_COLORS[0] },
  });
  const selectedColor = watch('colorTag');

  // ── Edit form ──────────────────────────────────────────────────────────────
  const {
    register: editRegister,
    handleSubmit: editHandleSubmit,
    reset: editReset,
    watch: editWatch,
    setValue: editSetValue,
    formState: { errors: editErrors },
  } = useForm<EditUserForm>({ resolver: zodResolver(editUserSchema) });
  const editSelectedColor = editWatch('colorTag');

  // ── Mutations ──────────────────────────────────────────────────────────────
  const createMutation = useMutation({
    mutationFn: (data: UserForm) => api.post('/admin/users', data),
    onSuccess: () => { invalidateMembers(); setShowForm(false); reset(); },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => api.put(`/admin/users/${id}`, { isActive }),
    onSuccess: () => invalidateMembers(),
  });

  const resetPwdMutation = useMutation({
    mutationFn: ({ id, password }: { id: string; password: string }) => api.post(`/admin/users/${id}/reset-password`, { password }),
    onSuccess: () => { invalidateMembers(); setResetPwdUser(null); setNewPwd(''); },
  });

  const editMutation = useMutation({
    mutationFn: ({ id, ...data }: EditUserForm & { id: string }) => api.put(`/admin/users/${id}`, data),
    onSuccess: () => { invalidateMembers(); setEditUser(null); setEditError(null); },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? err?.message ?? 'Failed to save changes';
      setEditError(msg);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id }: { id: string }) => api.delete(`/admin/users/${id}`),
    onSuccess: () => { invalidateMembers(); setDeleteUser(null); setDeleteError(null); },
    onError: (err: any) => {
      const msg = err?.response?.data?.message ?? err?.message ?? 'Failed to delete member';
      setDeleteError(msg);
    },
  });

  const openEditModal = (user: any) => {
    setEditError(null);
    editReset({
      name: user.name,
      email: user.email,
      role: user.role,
      colorTag: user.colorTag ?? MEMBER_COLORS[0],
      panNumberMasked: user.panNumberMasked ?? '',
    });
    setEditUser(user);
    setActiveMenu(null);
  };

  const openDeleteModal = (user: any) => {
    setDeleteError(null);
    setDeleteUser({ id: user.id, name: user.name });
    setActiveMenu(null);
  };

  const isAdmin = currentUser?.role === 'ADMIN';
  const activeCount = users.filter((u: any) => u.isActive).length;

  return (
    <div className="space-y-6">
      <SectionCard
        title="Members"
        titleId="family-members-title"
        aside={(
          <span className="flex items-center gap-3">
            {!isLoading && (
              <span>
                {activeCount} {activeCount === 1 ? 'person' : 'people'}
                {users.length > activeCount && ` · ${users.length - activeCount} inactive`}
              </span>
            )}
            {isAdmin && !controlled && (
              <Button size="sm" onClick={() => setShowForm(true)}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> Add member</Button>
            )}
          </span>
        )}
      >
        {isLoading ? (
          <div className="py-12 text-center text-muted-foreground">Loading members…</div>
        ) : users.length === 0 ? (
          <div className="py-12 text-center">
            <Users className="mx-auto mb-4 h-12 w-12 text-muted-foreground" aria-hidden="true" />
            <p className="font-medium">No family members added yet</p>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {users.map((user: any) => (
              <li key={user.id} className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 py-4', !user.isActive && 'opacity-70')}>
                <MemberAvatar name={user.name} color={user.colorTag} className="h-10 w-10 text-[13px]" />
                <div className="min-w-0 flex-1 basis-40">
                  <p className="truncate font-semibold">{user.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                </div>
                <div className="min-w-0 basis-44 text-sm sm:flex-1">
                  {/* What the role means for whose money they see: admins every member's,
                      members only their own (the server scopes every read by role). */}
                  <p>{user.role === 'ADMIN' ? 'Sees everyone’s money' : 'Sees only their own money'}</p>
                  {user._count && (
                    <p className="text-xs text-muted-foreground">
                      {user._count.accounts} account{user._count.accounts === 1 ? '' : 's'} · {user._count.transactions} transaction{user._count.transactions === 1 ? '' : 's'}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {!user.isActive && <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground">Inactive</span>}
                  <span className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
                    user.role === 'ADMIN' ? 'bg-primary/[0.1] text-primary-text' : 'bg-track text-muted-foreground',
                  )}>
                    {user.role === 'ADMIN' && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}
                    {user.role === 'ADMIN' ? 'Admin' : 'Member'}
                  </span>
                  {isAdmin && (
                    <div className="relative">
                      <Button
                        variant="outline"
                        aria-label={`Manage ${user.name}`}
                        aria-haspopup="menu"
                        aria-expanded={activeMenu === user.id}
                        onClick={() => setActiveMenu(activeMenu === user.id ? null : user.id)}
                      >
                        Manage
                      </Button>
                      {activeMenu === user.id && (
                        <div role="menu" className="absolute right-0 top-11 z-10 w-52 rounded-xl border border-border bg-popover py-1 shadow-popover">
                          <button role="menuitem" className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-muted" onClick={() => openEditModal(user)}>
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit details
                          </button>
                          <button
                            role="menuitem"
                            className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-muted"
                            onClick={() => { setResetPwdUser({ id: user.id, name: user.name }); setActiveMenu(null); }}
                          >
                            <Key className="h-3.5 w-3.5" aria-hidden="true" /> Reset password
                          </button>
                          <button
                            role="menuitem"
                            className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm hover:bg-muted"
                            onClick={() => { toggleActiveMutation.mutate({ id: user.id, isActive: !user.isActive }); setActiveMenu(null); }}
                          >
                            <UserX className="h-3.5 w-3.5" aria-hidden="true" /> {user.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                          {user.id !== currentUser?.id && (
                            <button role="menuitem" className="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-danger-ink hover:bg-muted" onClick={() => openDeleteModal(user)}>
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete member
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {/* ── Transparent overlay to close dropdown on outside click ─────── */}
      {activeMenu && (
        <div className="fixed inset-0 z-[5]" onClick={() => setActiveMenu(null)} aria-hidden="true" />
      )}

      {/* ── Add Member Modal ──────────────────────────────────────────────── */}
      {showForm && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-1">Add a family member</h2>
            <p className="mb-4 text-sm text-muted-foreground">They sign in with this email and the temporary password, then choose their own.</p>
            <form onSubmit={handleSubmit((data) => createMutation.mutate(data))} className="space-y-4">
              <div className="space-y-1"><Label required>Name</Label><Input {...register('name')} /></div>
              <div className="space-y-1">
                <Label required>Email</Label>
                <Input {...register('email')} type="email" />
                {errors.email && <p className="text-xs text-destructive">{errors.email.message}</p>}
              </div>
              <div className="space-y-1">
                <Label required>Temporary Password</Label>
                <Input {...register('password')} type="password" />
                {errors.password && <p className="text-xs text-destructive">{errors.password.message}</p>}
                <p className="text-xs text-muted-foreground">User will be prompted to change on first login</p>
              </div>
              <div className="space-y-1">
                <Label required>Role</Label>
                <select {...register('role')} className="w-full rounded-md border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring">
                  <option value="MEMBER">Member</option>
                  <option value="ADMIN">Admin</option>
                </select>
              </div>
              <div className="space-y-2">
                <Label>Color Tag (optional)</Label>
                <div className="flex gap-2 flex-wrap">
                  {MEMBER_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={`Colour ${color}`}
                      aria-pressed={selectedColor === color}
                      onClick={() => setValue('colorTag', color)}
                      className={cn(
                        'w-7 h-7 rounded-full border-2 transition-all',
                        selectedColor === color ? 'border-foreground scale-110' : 'border-transparent',
                      )}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <Label>PAN (masked, optional)</Label>
                <Input {...register('panNumberMasked')} placeholder="ABCDE1234F" />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="outline" onClick={() => { setShowForm(false); reset(); }}>Cancel</Button>
                <Button type="submit" disabled={createMutation.isPending}>Add Member</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Edit Member Modal ─────────────────────────────────────────────── */}
      {editUser && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-4">Edit Member Details</h2>
            <form onSubmit={editHandleSubmit((data) => editMutation.mutate({ ...data, id: editUser.id }))} className="space-y-4">
              <div className="space-y-1">
                <Label required>Name</Label>
                <Input {...editRegister('name')} />
                {editErrors.name && <p className="text-xs text-destructive">{editErrors.name.message}</p>}
              </div>
              <div className="space-y-1">
                <Label required>Email</Label>
                <Input {...editRegister('email')} type="email" />
                {editErrors.email && <p className="text-xs text-destructive">{editErrors.email.message}</p>}
              </div>
              <div className="space-y-1">
                <Label required>Role</Label>
                <select
                  {...editRegister('role')}
                  disabled={editUser.id === currentUser?.id}
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <option value="MEMBER">Member</option>
                  <option value="ADMIN">Admin</option>
                </select>
                {editUser.id === currentUser?.id && (
                  <p className="text-xs text-muted-foreground">You cannot change your own role</p>
                )}
              </div>
              <div className="space-y-2">
                <Label>Color Tag (optional)</Label>
                <div className="flex gap-2 flex-wrap">
                  {MEMBER_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={`Colour ${color}`}
                      aria-pressed={editSelectedColor === color}
                      onClick={() => editSetValue('colorTag', color)}
                      className={cn(
                        'w-7 h-7 rounded-full border-2 transition-all',
                        editSelectedColor === color ? 'border-foreground scale-110' : 'border-transparent',
                      )}
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <Label>PAN (masked, optional)</Label>
                <Input {...editRegister('panNumberMasked')} placeholder="ABCDE1234F" />
              </div>
              {editError && (
                <p className="text-sm text-destructive border border-destructive/20 bg-destructive/10 rounded-md px-3 py-2">
                  {editError}
                </p>
              )}
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="outline" disabled={editMutation.isPending} onClick={() => { setEditUser(null); setEditError(null); }}>Cancel</Button>
                <Button type="submit" disabled={editMutation.isPending}>Save Changes</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Delete Confirmation Dialog ────────────────────────────────────── */}
      {deleteUser && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-2">Delete Member</h2>
            <p className="text-sm text-muted-foreground mb-4">
              Are you sure you want to remove <strong>{deleteUser.name}</strong>? This will deactivate their account and they will lose access.
            </p>
            {deleteError && (
              <p className="text-sm text-destructive border border-destructive/20 bg-destructive/10 rounded-md px-3 py-2 mb-4">
                {deleteError}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <Button variant="outline" onClick={() => { setDeleteUser(null); setDeleteError(null); }}>Cancel</Button>
              <Button
                variant="destructive"
                onClick={() => deleteMutation.mutate({ id: deleteUser.id })}
                disabled={deleteMutation.isPending}
              >
                {deleteMutation.isPending ? 'Deleting…' : 'Delete Member'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ── Reset Password Dialog ─────────────────────────────────────────── */}
      {resetPwdUser && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-sm max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-2">Reset Password</h2>
            <p className="text-sm text-muted-foreground mb-4">Set a new temporary password for {resetPwdUser.name}</p>
            <Input
              type="password"
              value={newPwd}
              onChange={(e) => setNewPwd(e.target.value)}
              placeholder="New password (min 8 chars)"
            />
            <div className="flex justify-end gap-3 mt-4">
              <Button variant="outline" onClick={() => { setResetPwdUser(null); setNewPwd(''); }}>Cancel</Button>
              <Button
                onClick={() => resetPwdMutation.mutate({ id: resetPwdUser.id, password: newPwd })}
                disabled={newPwd.length < 8 || resetPwdMutation.isPending}
              >
                Reset Password
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
