import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertTriangle, LogOut } from 'lucide-react';
import { Button, SmallButton } from '@/components/ui/button';
import { CardHead } from '@/components/ui/card';
import { Dialog } from '@/components/shared/Dialog';
import { Pill } from '@/components/shared/Pill';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/AuthContext';
import { useLogout } from '@/hooks/useLogout';
import { useToast } from '@/contexts/ToastContext';
import { useTheme, type ThemePreference } from '@/contexts/ThemeContext';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { meetsPasswordRules } from '@/lib/passwordRules';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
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
    newPassword: z.string().refine((v) => meetsPasswordRules(v, getEmail()), 'Does not meet password requirements'),
    confirmPassword: z.string(),
  }).refine((v) => v.newPassword === v.confirmPassword, { path: ['confirmPassword'], message: 'Does not match the new password' });
}

type PwdForm = z.infer<ReturnType<typeof makePwdSchema>>;

// Notifications, two-step sign-in, passkeys and the device list from the design are left
// out: nothing about any of them is stored, and the server can't list sessions.

/** /auth/me carries the PAN, which the session object (AuthContext) does not type. */
function useMyProfile() {
  return useQuery({
    queryKey: ['me', 'profile'],
    queryFn: () => api.get<{ data: { panNumberMasked?: string | null } }>('/auth/me').then((r) => r.data.data),
  });
}

function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} data-card="" className="min-w-0 scroll-mt-24 rounded-2xl border border-border bg-card p-5 sm:p-6">
      <CardHead id={`${id}-heading`} title={title} action={aside} className="mb-4" />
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
    // Re-read the signed-in user so the sidebar and this form show the new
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
            {save.isError && <p className="text-destructive">Could not save profile. Try again.</p>}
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
  const [changing, setChanging] = useState(false);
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
      setChanging(false);
      form.reset();
      toast({ title: 'Password changed. Sign in with your new password.', variant: 'success' });
      await logout();
      navigate('/login', { replace: true });
    },
  });
  const newPassword = form.watch('newPassword') ?? '';
  const { errors } = form.formState;

  const close = () => { setChanging(false); form.reset(); change.reset(); };

  return (
    <Section id="security" title="Sign-in and security">
      {user?.mustChangePassword && (
        <div role="status" className="mb-3 flex items-start gap-3 rounded-2xl bg-caution/[0.14] px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 h-[18px] w-[18px] shrink-0 text-caution-ink" strokeWidth={2} aria-hidden="true" />
          <p>
            <span className="font-semibold">You are still using the setup password.</span>{' '}
            Anyone who knows that password can sign in as you. Change it now.
          </p>
        </div>
      )}
      <div className="divide-y divide-border">
        <Row
          title="Password"
          sub="Changing it signs you out on every device"
          control={<SmallButton onClick={() => { setDone(false); setChanging(true); }}>Change</SmallButton>}
        />
        <Row
          title="This device"
          sub="Each sign-in lasts 7 days, then asks for your password again."
          control={(
            <SmallButton onClick={() => { void logout(); }}>
              <LogOut className="h-4 w-4" aria-hidden="true" /> Log out
            </SmallButton>
          )}
        />
      </div>
      <div aria-live="polite" className="text-sm">
        {/* authService.changePassword deletes every refresh token, this device's too. */}
        {done && <p className="mt-3 text-success-ink">Password changed. Signing you out of every device, this one included.</p>}
      </div>

      {changing && (
        <Dialog
          title="Change password"
          subtitle="You will be signed out on all devices and must sign in with the new password."
          size="md"
          onClose={close}
          onSubmit={form.handleSubmit((data) => { setDone(false); change.mutate(data); })}
          footer={<>
            <Button type="button" variant="outline" onClick={close}>Cancel</Button>
            <Button type="submit" disabled={change.isPending}>Update password</Button>
          </>}
        >
          <Field label={<Label htmlFor="me-old-pwd" required>Current password</Label>} error={errors.oldPassword?.message}>
            <Input id="me-old-pwd" {...form.register('oldPassword')} type="password" autoComplete="current-password" />
          </Field>
          <Field label={<Label htmlFor="me-new-pwd" required>New password</Label>} error={errors.newPassword?.message}>
            <Input id="me-new-pwd" {...form.register('newPassword')} type="password" autoComplete="new-password" aria-describedby="me-pwd-rules" />
          </Field>
          <Field label={<Label htmlFor="me-confirm-pwd" required>Confirm new password</Label>} error={errors.confirmPassword?.message}>
            <Input id="me-confirm-pwd" {...form.register('confirmPassword')} type="password" autoComplete="new-password" />
          </Field>
          <PasswordStrength id="me-pwd-rules" password={newPassword} email={user?.email} showMeter={false} />
          {change.isError && <p role="alert" className="text-sm text-destructive">Password not changed. Check the current password and try again.</p>}
        </Dialog>
      )}
    </Section>
  );
}

/** One setting: what it is on the left, its control on the right (the mock's row). */
function Row({ title, sub, control }: { title: ReactNode; sub?: ReactNode; control: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5">
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        {sub && <p className="text-[12.5px] text-muted-foreground">{sub}</p>}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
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

function DisplaySection() {
  const { preference, setPreference } = useTheme();
  return (
    <Section id="display" title="Display">
      <div className="divide-y divide-border">
        <div className="py-3.5">
          <p id="me-theme-label" className="mb-2.5 font-medium">Theme</p>
          <div role="group" aria-labelledby="me-theme-label" className="inline-flex flex-wrap gap-1 rounded-2xl bg-muted p-1">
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
        </div>
        {/* Fixed for the whole app, shown so nobody hunts for a switch that isn't there. */}
        <Row title="Number format" sub="₹1,24,38,560 and ₹1.24 Cr" control={<Pill tone="slate">Lakh and crore</Pill>} />
        <Row title="Date format" sub="Day, month, year" control={<Pill tone="slate">DD/MM/YYYY</Pill>} />
        <Row title="Financial year" sub="April to March" control={<Pill tone="slate">Indian FY</Pill>} />
      </div>
    </Section>
  );
}

/** The reskin's "My settings": what only you see. Family-wide options are in Family settings. */
export default function MySettingsPage() {
  const { user } = useAuth();
  return (
    <div className="space-y-6">
      <PageHeader
        subtitle="Only you see these. Family-wide options are in Family settings."
        title="My settings"
        hideMemberSwitch
        // Saves the profile: the only part of this page with a save of its own to do
        // (password and theme apply at once). A Member's profile is read-only.
        action={user?.role === 'ADMIN' && <HeaderAction label="Save changes" icon={null} type="submit" form={PROFILE_FORM_ID} />}
      />

      <div className="grid items-start gap-5 xl:grid-cols-2">
        <ProfileSection />
        <SecuritySection />
        <DisplaySection />
      </div>
    </div>
  );
}
