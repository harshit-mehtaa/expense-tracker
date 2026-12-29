import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Lock, UserRound, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/shared/Dialog';
import { FIELD, Field } from '@/components/shared/Field';
import { useToast } from '@/contexts/ToastContext';
import { PERMISSIONS } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import api from '@/lib/api';

type Role = 'MEMBER' | 'ADMIN';
const ROLES: ReadonlyArray<{ value: Role; label: string; icon: typeof Lock }> = [
  { value: 'MEMBER', label: 'Member', icon: UserRound },
  { value: 'ADMIN', label: 'Admin', icon: Lock },
];
// A loose check: the server has the final word.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Adds someone to the family. There is no mail server, so no invite link: they sign
 * in with this email and a temporary password, and are asked for their own at first
 * sign-in. They get the first member colour no one has yet.
 */
export function AddMemberDialog({ colours, takenColours, onClose }: {
  /** The member colours, in the order they are handed out. */
  colours: readonly string[];
  takenColours: ReadonlyArray<string | null | undefined>;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('MEMBER');
  const [submitted, setSubmitted] = useState(false);

  const errors: Record<string, string> = {};
  if (!name.trim()) errors.name = 'Enter their name';
  if (!email.trim()) errors.email = 'Enter their email';
  else if (!EMAIL.test(email.trim())) errors.email = 'Enter a valid email';
  if (password.length < 8) errors.password = 'At least 8 characters';
  const shown = (k: string) => (submitted ? errors[k] : undefined);
  const err = (k: string) => (shown(k) ? { 'aria-invalid': true, 'aria-describedby': `member-${k}-error` } : {});

  const taken = new Set(takenColours.filter(Boolean).map((c) => c!.toLowerCase()));
  const colorTag = colours.find((c) => !taken.has(c.toLowerCase())) ?? colours[0];

  const save = useMutation({
    mutationFn: () => api.post('/admin/users', { name: name.trim(), email: email.trim(), password, role, colorTag }),
    onSuccess: () => {
      // This page's list, and the one behind the sidebar's switch and the owner pickers.
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['family-members'] });
      toast({ title: `${name.trim()} added`, variant: 'success' });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length === 0) save.mutate();
  };
  const serverError = save.error ? ((save.error as any)?.response?.data?.message as string | undefined) ?? 'Could not add member. Try again.' : undefined;

  return (
    <Dialog
      title="Add a family member"
      subtitle="They sign in with their email and this password, then choose their own"
      onClose={onClose}
      onSubmit={submit}
      footer={<>
        <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={save.isPending}>Add member</Button>
      </>}
    >
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field id="member-name" label="Name" required error={shown('name')}>
          <input id="member-name" className={FIELD} autoComplete="off" placeholder="e.g. Nani" value={name} onChange={(e) => setName(e.target.value)} {...err('name')} />
        </Field>
        <Field id="member-email" label="Email" required hint="They sign in with this" error={shown('email')}>
          <input id="member-email" type="email" className={FIELD} autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} {...err('email')} />
        </Field>
        <Field id="member-password" label="Temporary password" required hint="Asked for a new one at first sign-in" error={shown('password')}>
          <input id="member-password" type="password" className={FIELD} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} {...err('password')} />
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <span id="member-role-label" className="text-[13px] font-semibold text-subtle">Role</span>
        <div role="group" aria-labelledby="member-role-label" className="grid gap-2 sm:max-w-[66%] sm:grid-cols-2">
          {ROLES.map(({ value, label, icon: Icon }) => {
            const on = role === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={on}
                onClick={() => setRole(value)}
                className={cn(
                  'flex h-11 items-center gap-2 rounded-xl border px-3.5 text-sm font-semibold transition-colors',
                  on ? 'border-primary bg-primary/[0.08] text-primary-text ring-1 ring-primary' : 'border-border hover:bg-muted',
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" /> {label}
              </button>
            );
          })}
        </div>
      </div>

      <section aria-labelledby="member-can" className="rounded-xl bg-muted/60 px-4 py-3.5">
        <h3 id="member-can" className="mb-2 text-sm font-semibold">{role === 'ADMIN' ? 'An Admin can' : 'A Member can'}</h3>
        <ul className="flex flex-col gap-1.5 text-sm">
          {/* What they can do first, then what they can't. */}
          {PERMISSIONS.filter((p) => p.brief)
            .map((p) => ({ what: p.what, yes: role === 'ADMIN' ? p.admin : p.member }))
            .sort((a, b) => Number(b.yes) - Number(a.yes))
            .map(({ what, yes }) => {
            return (
              <li key={what} className={cn('flex items-start gap-2', !yes && 'text-muted-foreground')}>
                {yes
                  ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-ink" aria-hidden="true" />
                  : <X className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
                <span><span className="sr-only">{yes ? 'Can:' : 'Cannot:'}</span>{' '}{what}</span>
              </li>
            );
          })}
        </ul>
      </section>

      {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}
    </Dialog>
  );
}
