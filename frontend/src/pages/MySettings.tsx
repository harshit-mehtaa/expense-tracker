import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, Lock, LogOut, SlidersHorizontal, User } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/AuthContext';
import { useLogout } from '@/hooks/useLogout';
import { useToast } from '@/contexts/ToastContext';
import { useTheme, type ThemePreference } from '@/contexts/ThemeContext';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { meetsPasswordRules } from '@/lib/passwordRules';
import { PageHeader } from '@/components/shared/PageHeader';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { PasswordStrength } from '@/components/auth/PasswordStrength';

const ROLE_LABEL = { ADMIN: 'Admin', MEMBER: 'Member' } as const;
const PROFILE_FORM_ID = 'me-profile-form';

const profileSchema = z.object({
  name: z.string().trim().min(1, 'Required'),
  email: z.string().email(),
  pan: z.string().trim().max(20),
});

type ProfileForm = z.infer<typeof profileSchema>;

/** `getEmail` rather than the email: "Not your email" must see the current session. */
function makePwdSchema(getEmail: () => string | undefined) {
  return z.object({
    oldPassword: z.string().min(1, 'Required'),
    newPassword: z.string().refine((v) => meetsPasswordRules(v, getEmail()), 'Doesn’t meet the rules below'),
    confirmPassword: z.string(),
  }).refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'Doesn’t match the new password' });
}

type PwdForm = z.infer<ReturnType<typeof makePwdSchema>>;

// Notifications and Devices from the design are left out: nothing about either is
// stored, and the server can't list sessions. Log out lives under Sign-in & security.
const SECTIONS: Array<{ id: string; label: string; icon: LucideIcon }> = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'security', label: 'Sign-in & security', icon: Lock },
  { id: 'preferences', label: 'Preferences', icon: SlidersHorizontal },
];

/** /auth/me carries the PAN, which the session object (AuthContext) does not type. */
function useMyProfile() {
  return useQuery({
    queryKey: ['me', 'profile'],
    queryFn: () => api.get<{ data: { panNumberMasked?: string | null } }>('/auth/me').then((r) => r.data.data),
  });
}

function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} data-card="" className="scroll-mt-24 lg:scroll-mt-6 rounded-3xl border border-border bg-card p-6 md:p-7">
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-heading`} className="eyebrow">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Field({ label, children, hint, error }: { label: ReactNode; children: ReactNode; hint?: string; error?: string }) {
  return (
    <div className="space-y-1.5">
      {label}
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

const PAN_HINT = 'Optional · stored as you type it, so enter it masked (ABCDE****F)';

function ProfileSection() {
  const { user, refreshUser } = useAuth();
  const qc = useQueryClient();
  const { data: me } = useMyProfile();
  const savedPan = me?.panNumberMasked ?? '';
  // The only profile write is the admin users route (PUT /admin/users/:id, admin-only),
  // so a Member sees their details read-only rather than a form that can only 403.
  const canEdit = user?.role === 'ADMIN';
  const form = useForm<ProfileForm>({
    resolver: zodResolver(profileSchema),
    values: { name: user?.name ?? '', email: user?.email ?? '', pan: savedPan },
  });
  const save = useMutation({
    mutationFn: ({ name, email, pan }: ProfileForm) =>
      // PAN only when it changed, so saving a name never turns a missing PAN into ''.
      api.put(`/admin/users/${user?.id}`, { name, email, ...(pan !== savedPan ? { panNumberMasked: pan } : {}) }),
    // Re-read the signed-in user so the sidebar, greeting and this form show the new
    // name, and the form stops counting as edited. The member lists (Family settings ›
    // Members, the sidebar's Showing switch) carry the name too.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['family-members'] });
      qc.invalidateQueries({ queryKey: ['me', 'profile'] });
      return refreshUser();
    },
  });
  if (!user) return null;
  const { errors } = form.formState;

  return (
    <Section id="profile" title="Profile">
      <div className="mb-6 flex items-center gap-4">
        <MemberAvatar name={user.name} color={user.colorTag} className="h-[72px] w-[72px] text-2xl" />
        <div className="space-y-1.5">
          <p className="font-display text-[22px] font-semibold tracking-[-0.02em]">{user.name}</p>
          {/* The design's family-name pill is left out: no API returns a family name. */}
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/[0.08] px-2.5 py-0.5 text-xs font-semibold text-primary-text">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
            {ROLE_LABEL[user.role]}
          </span>
        </div>
      </div>
      {canEdit ? (
        // Submitted by "Save changes" in the page header (form= attribute), as in the design.
        <form id={PROFILE_FORM_ID} onSubmit={form.handleSubmit((data) => save.mutate(data))} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={<Label htmlFor="me-name" required>Full name</Label>} error={errors.name?.message}>
              <Input id="me-name" {...form.register('name')} />
            </Field>
            <Field label={<Label htmlFor="me-email" required>Email</Label>} hint="Used to sign in" error={errors.email?.message}>
              <Input id="me-email" {...form.register('email')} type="email" />
            </Field>
            <Field label={<Label htmlFor="me-pan">PAN</Label>} hint={PAN_HINT}>
              <Input id="me-pan" {...form.register('pan')} placeholder="ABCDE****F" autoComplete="off" />
            </Field>
          </div>
          <div aria-live="polite" className="min-h-[1.25rem] text-sm">
            {save.isSuccess && !form.formState.isDirty && <p className="text-success-ink">Saved.</p>}
            {save.isError && <p className="text-destructive">Couldn’t save your profile. Try again.</p>}
          </div>
        </form>
      ) : (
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
            {savedPan && (
              <div className="space-y-1.5">
                <dt className="text-sm font-medium text-muted-foreground">PAN</dt>
                <dd className="text-[15px] font-semibold">{savedPan}</dd>
              </div>
            )}
          </dl>
          <p className="text-sm text-muted-foreground">An admin can change your name, email or PAN in Family settings › Members.</p>
        </div>
      )}
    </Section>
  );
}

function SecuritySection() {
  const { user } = useAuth();
  const logout = useLogout();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [done, setDone] = useState(false);
  const userEmailRef = useLatest(user?.email);
  const [schema] = useState(() => makePwdSchema(() => userEmailRef.current));
  const form = useForm<PwdForm>({ resolver: zodResolver(schema), defaultValues: { oldPassword: '', newPassword: '', confirmPassword: '' } });
  const change = useMutation({
    mutationFn: ({ oldPassword, newPassword }: PwdForm) => api.post('/auth/change-password', { oldPassword, newPassword }),
    // The server signs out every device on a change, this one included (authService
    // revokes all refresh tokens). Sign out now, as Change password does, rather than
    // leave a session that dies at its next refresh with the setup-password banner still up.
    onSuccess: async () => {
      setDone(true);
      form.reset();
      toast({ title: 'Password changed. Sign in with your new password.', variant: 'success' });
      await logout();
      navigate('/login', { replace: true });
    },
  });
  const newPassword = form.watch('newPassword') ?? '';
  const { errors } = form.formState;

  return (
    <Section id="security" title="Sign-in & security">
      {user?.mustChangePassword && (
        <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl bg-caution/[0.14] px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 h-[18px] w-[18px] shrink-0 text-caution-ink" strokeWidth={2} aria-hidden="true" />
          <p>
            <span className="font-semibold">You’re still using the password from setup.</span>{' '}
            Anyone who knows that password can sign in as you. Change it now.
          </p>
        </div>
      )}
      <form onSubmit={form.handleSubmit((data) => { setDone(false); change.mutate(data); })} className="space-y-4">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={<Label htmlFor="me-old-pwd" required>Current password</Label>} error={errors.oldPassword?.message}>
            <Input id="me-old-pwd" {...form.register('oldPassword')} type="password" autoComplete="current-password" />
          </Field>
          <Field label={<Label htmlFor="me-new-pwd" required>New password</Label>} error={errors.newPassword?.message}>
            <Input id="me-new-pwd" {...form.register('newPassword')} type="password" autoComplete="new-password" aria-describedby="me-pwd-rules" />
          </Field>
          <Field label={<Label htmlFor="me-confirm-pwd" required>Confirm new password</Label>} error={errors.confirmPassword?.message}>
            <Input id="me-confirm-pwd" {...form.register('confirmPassword')} type="password" autoComplete="new-password" />
          </Field>
        </div>
        <PasswordStrength id="me-pwd-rules" password={newPassword} email={user?.email} showMeter={false} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={change.isPending}>Update password</Button>
          <div aria-live="polite" className="text-sm">
            {/* authService.changePassword deletes every refresh token, this device's too. */}
            {done && <p className="text-success-ink">Password changed. Signing you out of every device, this one included.</p>}
          </div>
        </div>
      </form>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
        <div>
          <p className="text-sm font-semibold">This device</p>
          <p className="text-[13px] text-muted-foreground">Each sign-in lasts 7 days, then asks for your password again.</p>
        </div>
        <Button variant="outline" onClick={() => { void logout(); }}>
          <LogOut className="mr-2 h-4 w-4" aria-hidden="true" /> Log out
        </Button>
      </div>
    </Section>
  );
}

/** A ref that always holds the latest value, for callbacks created once. */
function useLatest<T>(value: T) {
  const [ref] = useState(() => ({ current: value }));
  useEffect(() => { ref.current = value; }, [ref, value]);
  return ref;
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
      <div role="group" aria-labelledby="me-theme-label" className="inline-flex gap-1 rounded-2xl bg-muted p-1">
        {THEME_OPTIONS.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={preference === value}
            onClick={() => setPreference(value)}
            className={cn(
              'h-10 rounded-xl px-4 text-sm font-semibold transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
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

/**
 * Which section is in view, for the side nav's highlight. Clicking a link sets it at once;
 * scrolling updates it where IntersectionObserver exists (not in jsdom).
 */
function useActiveSection(ids: string[]) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const top = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) setActive(top.target.id);
    }, { rootMargin: '0px 0px -60% 0px' });
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [ids]);
  return [active, setActive] as const;
}

const SECTION_IDS = SECTIONS.map((s) => s.id);

/** The reskin's "My settings": what only you see. Family-wide options are in Family settings. */
export default function MySettingsPage() {
  const { user } = useAuth();
  const [active, setActive] = useActiveSection(SECTION_IDS);
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Only you see these. Family-wide options are in Family settings."
        title="My settings"
        // Saves the profile: the only part of this page with a save of its own to do
        // (password and theme apply at once). A Member's profile is read-only.
        actions={user?.role === 'ADMIN' && (
          <Button type="submit" form={PROFILE_FORM_ID} className="h-11 px-[18px]">Save changes</Button>
        )}
      />

      <div className="grid items-start gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="My settings sections" className="rounded-3xl border border-border bg-card p-2 lg:sticky lg:top-[96px]">
          <ul className="flex flex-wrap gap-0.5 lg:flex-col">
            {SECTIONS.map(({ id, label, icon: Icon }) => {
              const isActive = active === id;
              return (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    onClick={() => setActive(id)}
                    aria-current={isActive ? 'location' : undefined}
                    className={cn(
                      'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                      isActive ? 'bg-primary/[0.08] font-semibold text-primary-text' : 'text-foreground hover:bg-muted',
                    )}
                  >
                    <Icon className={cn('h-[18px] w-[18px] shrink-0', isActive ? 'text-primary-text' : 'text-muted-foreground')} strokeWidth={1.8} aria-hidden="true" />
                    {label}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0 space-y-5">
          <ProfileSection />
          <SecuritySection />
          <PreferencesSection />
        </div>
      </div>
    </div>
  );
}
