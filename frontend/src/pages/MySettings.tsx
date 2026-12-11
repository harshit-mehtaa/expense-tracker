import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Bell, Lock, LogOut, Monitor, SlidersHorizontal, User } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/AuthContext';
import { useLogout } from '@/hooks/useLogout';
import { useTheme, type ThemePreference } from '@/contexts/ThemeContext';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { PageHeader } from '@/components/shared/PageHeader';
import { MemberAvatar } from '@/components/shared/MemberAvatar';

const ROLE_LABEL = { ADMIN: 'Admin', MEMBER: 'Member' } as const;

const profileSchema = z.object({
  name: z.string().min(1, 'Required'),
  email: z.string().email(),
});

// The same rules the server enforces (backend routes/auth.ts changePasswordSchema), so a
// weak password is caught here instead of round-tripping to a 400.
const PASSWORD_RULES: Array<{ label: string; test: (v: string) => boolean }> = [
  { label: '8+ characters', test: (v) => v.length >= 8 },
  { label: 'An uppercase letter', test: (v) => /[A-Z]/.test(v) },
  { label: 'A number', test: (v) => /[0-9]/.test(v) },
];

const pwdSchema = z.object({
  oldPassword: z.string().min(1, 'Required'),
  newPassword: z.string().refine((v) => PASSWORD_RULES.every((r) => r.test(v)), 'Doesn’t meet the rules below'),
  confirmPassword: z.string(),
}).refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'Doesn’t match the new password' });

type ProfileForm = z.infer<typeof profileSchema>;
type PwdForm = z.infer<typeof pwdSchema>;

const SECTIONS: Array<{ id: string; label: string; icon: LucideIcon }> = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'security', label: 'Sign-in & security', icon: Lock },
  { id: 'preferences', label: 'Preferences', icon: SlidersHorizontal },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'devices', label: 'Devices', icon: Monitor },
];

function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} data-card="" className="scroll-mt-24 lg:scroll-mt-6 rounded-3xl border border-border bg-card p-7">
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-heading`} className="eyebrow">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function ProfileSection() {
  const { user, refreshUser } = useAuth();
  const qc = useQueryClient();
  // The only profile write is the admin users route (PUT /admin/users/:id, admin-only),
  // so a Member sees their details read-only rather than a form that can only 403.
  const canEdit = user?.role === 'ADMIN';
  const form = useForm<ProfileForm>({
    resolver: zodResolver(profileSchema),
    values: { name: user?.name ?? '', email: user?.email ?? '' },
  });
  const save = useMutation({
    mutationFn: (data: ProfileForm) => api.put(`/admin/users/${user?.id}`, data),
    // Re-read the signed-in user so the sidebar, greeting and this form show the new
    // name, and the form stops counting as edited. The member lists (Family settings ›
    // Members, the sidebar's Showing switch) carry the name too.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['family-members'] });
      return refreshUser();
    },
  });
  if (!user) return null;

  return (
    <Section id="profile" title="Profile">
      <div className="mb-6 flex items-center gap-4">
        <MemberAvatar name={user.name} color={user.colorTag} className="h-[72px] w-[72px] text-2xl" />
        <div className="space-y-1.5">
          <p className="font-display text-[22px] font-semibold tracking-[-0.02em]">{user.name}</p>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/[0.08] px-2.5 py-0.5 text-xs font-semibold text-primary-text">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
            {ROLE_LABEL[user.role]}
          </span>
        </div>
      </div>
      {canEdit ? <form onSubmit={form.handleSubmit((data) => save.mutate(data))} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="me-name" required>Full name</Label>
            <Input id="me-name" {...form.register('name')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="me-email" required>Email</Label>
            <Input id="me-email" {...form.register('email')} type="email" />
            <p className="text-xs text-muted-foreground">Used to sign in</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>Save profile</Button>
          {save.isSuccess && !form.formState.isDirty && <p className="text-sm text-success-ink">Saved.</p>}
        </div>
      </form> : (
        <div className="space-y-4">
          <dl className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <dt className="text-sm font-medium text-muted-foreground">Full name</dt>
              <dd className="text-[15px] font-semibold">{user.name}</dd>
            </div>
            <div className="space-y-1.5">
              <dt className="text-sm font-medium text-muted-foreground">Email · used to sign in</dt>
              <dd className="text-[15px] font-semibold">{user.email}</dd>
            </div>
          </dl>
          <p className="text-sm text-muted-foreground">An admin can change your name or email in Family settings › Members.</p>
        </div>
      )}
    </Section>
  );
}

function SecuritySection() {
  const [done, setDone] = useState(false);
  const form = useForm<PwdForm>({ resolver: zodResolver(pwdSchema), defaultValues: { oldPassword: '', newPassword: '', confirmPassword: '' } });
  const change = useMutation({
    mutationFn: ({ oldPassword, newPassword }: PwdForm) => api.post('/auth/change-password', { oldPassword, newPassword }),
    onSuccess: () => { setDone(true); form.reset(); },
  });
  const newPassword = form.watch('newPassword') ?? '';
  const { errors } = form.formState;

  return (
    <Section id="security" title="Sign-in & security">
      <form onSubmit={form.handleSubmit((data) => { setDone(false); change.mutate(data); })} className="space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="me-old-pwd" required>Current password</Label>
            <Input id="me-old-pwd" {...form.register('oldPassword')} type="password" autoComplete="current-password" />
            {errors.oldPassword && <p className="text-xs text-destructive">{errors.oldPassword.message}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="me-new-pwd" required>New password</Label>
            <Input id="me-new-pwd" {...form.register('newPassword')} type="password" autoComplete="new-password" aria-describedby="me-pwd-rules" />
            {errors.newPassword && <p className="text-xs text-destructive">{errors.newPassword.message}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="me-confirm-pwd" required>Confirm new password</Label>
            <Input id="me-confirm-pwd" {...form.register('confirmPassword')} type="password" autoComplete="new-password" />
            {errors.confirmPassword && <p className="text-xs text-destructive">{errors.confirmPassword.message}</p>}
          </div>
        </div>
        <ul id="me-pwd-rules" className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground">
          {PASSWORD_RULES.map((rule) => {
            const met = rule.test(newPassword);
            return (
              <li key={rule.label} className={cn('flex items-center gap-1.5', met && 'text-success-ink')}>
                <span className={cn('h-1.5 w-1.5 rounded-full', met ? 'bg-success' : 'bg-border-strong')} aria-hidden="true" />
                {rule.label}<span className="sr-only">{met ? ' (met)' : ' (not met)'}</span>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={change.isPending}>Update password</Button>
          {done && <p className="text-sm text-success-ink">Password changed.</p>}
        </div>
      </form>
    </Section>
  );
}

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Match my device' },
];

function PreferencesSection() {
  const { preference, setPreference } = useTheme();
  return (
    <Section id="preferences" title="Preferences">
      <p id="me-theme-label" className="mb-2.5 text-sm font-semibold">Theme</p>
      <div role="radiogroup" aria-labelledby="me-theme-label" className="inline-flex gap-1 rounded-2xl bg-muted p-1">
        {THEME_OPTIONS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={preference === value}
            onClick={() => setPreference(value)}
            className={cn(
              'h-10 rounded-xl px-4 text-sm font-semibold transition-colors',
              preference === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </Section>
  );
}

/** No notification settings exist yet; say where reminders do show instead of inventing toggles. */
function NotificationsSection() {
  return (
    <Section id="notifications" title="Notifications">
      <p className="text-sm text-muted-foreground">
        Bill, premium and tax reminders show inside the app. Email and other alerts can't be set up yet.
      </p>
      <Link to="/reminders" className="mt-3 inline-block text-sm font-semibold text-primary-text underline-offset-4 hover:underline">
        Open reminders
      </Link>
    </Section>
  );
}

/**
 * The design lists every signed-in device; the server doesn't expose sessions yet, so
 * this shows only the current one, with the log out the sidebar menu used to hold.
 */
function DevicesSection() {
  const logout = useLogout();
  return (
    <Section id="devices" title="Devices">
      <div className="flex flex-wrap items-center gap-4 border-b border-border pb-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-primary-text" aria-hidden="true">
          <Monitor className="h-[18px] w-[18px]" strokeWidth={1.8} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">This device</p>
          <p className="text-[13px] text-muted-foreground">The browser you're using now</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-0.5 text-xs font-semibold text-success-ink">
          <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
          Signed in now
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 pt-5">
        <p className="text-[13px] text-muted-foreground">Each sign-in lasts 7 days, then asks for your password again.</p>
        <Button variant="outline" onClick={() => { void logout(); }}>
          <LogOut className="mr-2 h-4 w-4" aria-hidden="true" /> Log out
        </Button>
      </div>
    </Section>
  );
}

/** The reskin's "My settings": what only you see. Family-wide options are in Family settings. */
export default function MySettingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Only you see these. Family-wide options are in Family settings." title="My settings" />

      <div className="grid items-start gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="My settings sections" className="rounded-3xl border border-border bg-card p-2 lg:sticky lg:top-6">
          <ul className="flex flex-wrap gap-0.5 lg:flex-col">
            {SECTIONS.map(({ id, label, icon: Icon }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
                >
                  <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" />
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-5">
          <ProfileSection />
          <SecuritySection />
          <PreferencesSection />
          <NotificationsSection />
          <DevicesSection />
        </div>
      </div>
    </div>
  );
}
