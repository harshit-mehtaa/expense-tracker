import { useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { BrandMark } from '@/components/layout/Sidebar';
import { ThemeToggle } from '@/components/shared/ThemeToggle';
import { PasswordStrength } from '@/components/auth/PasswordStrength';
import { meetsPasswordRules } from '@/lib/passwordRules';
import api from '@/lib/api';

/** `getEmail` rather than the email: the session can restore after the form mounts. */
function makeSchema(getEmail: () => string | undefined) {
  return z
    .object({
      currentPassword: z.string().min(1, 'Required'),
      newPassword: z.string().refine((v) => meetsPasswordRules(v, getEmail()), 'Doesn’t meet the rules below'),
      confirmPassword: z.string().min(1, 'Required'),
    })
    .refine((d) => d.newPassword === d.confirmPassword, {
      message: 'Passwords do not match',
      path: ['confirmPassword'],
    });
}

type FormValues = z.infer<ReturnType<typeof makeSchema>>;

/**
 * "Set your own password": where an account still on its setup password is sent before
 * anything else. Reachable by any signed-in user; signed-out visitors go to /login.
 */
export default function ChangePasswordPage() {
  const { user, isAuthenticated, isLoading, logout } = useAuth();
  const navigate = useNavigate();
  const [serverError, setServerError] = useState('');
  const emailRef = useRef(user?.email);
  emailRef.current = user?.email;
  const schema = useMemo(() => makeSchema(() => emailRef.current), []);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });
  const newPassword = watch('newPassword') ?? '';

  // Redirect unauthenticated visitors to login.
  // <Navigate>, not navigate(): calling navigate() here ran a side effect during the
  // render phase, and on the success path logout() clears the user, which re-renders
  // into this branch, which navigates again — an infinite loop that hung the page.
  // This matches how App.tsx does every one of its redirects.
  if (!isLoading && !isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  async function onSubmit(values: FormValues) {
    setServerError('');
    try {
      await api.post('/auth/change-password', {
        oldPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      // The server deletes every refresh token on success (authService.changePassword),
      // this device's included, so sign in again with the new password.
      await logout();
      navigate('/login', { replace: true });
    } catch (err: unknown) {
      const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setServerError(message ?? 'Failed to change password');
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background p-4 sm:p-8">
      <ThemeToggle className="absolute right-6 top-6" />

      <div className="w-full max-w-[480px] rounded-3xl border border-border bg-card p-7 sm:p-9">
        <div className="mb-7 flex items-center gap-3">
          <BrandMark />
          <span className="font-display text-xl font-semibold tracking-tight">Family Finance</span>
        </div>

        <h1 className="font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.025em]">Set your own password</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {user?.mustChangePassword
            ? 'You signed in with the password you were given at setup. Choose a new one before you add any money details.'
            : 'Choose a new password for your account.'}
        </p>

        <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-5" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="cp-current" required>Current password</Label>
            <Input id="cp-current" {...register('currentPassword')} type="password" autoComplete="current-password" className="h-12" />
            {errors.currentPassword && <p className="text-xs text-destructive">{errors.currentPassword.message}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cp-new" required>New password</Label>
            <Input id="cp-new" {...register('newPassword')} type="password" autoComplete="new-password" aria-describedby="cp-rules" className="h-12" />
            {errors.newPassword && <p className="text-xs text-destructive">{errors.newPassword.message}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cp-confirm" required>Confirm new password</Label>
            <Input id="cp-confirm" {...register('confirmPassword')} type="password" autoComplete="new-password" className="h-12" />
            {errors.confirmPassword && <p className="text-xs text-destructive">{errors.confirmPassword.message}</p>}
          </div>

          <PasswordStrength id="cp-rules" password={newPassword} email={user?.email} />

          {serverError && <p role="alert" className="text-sm text-destructive">{serverError}</p>}

          <Button type="submit" size="lg" className="h-12 w-full" disabled={isSubmitting}>
            {isSubmitting ? 'Saving…' : 'Save and continue'}
          </Button>
        </form>

        <p className="mt-5 text-xs text-muted-foreground">
          Every device signed in with this account will be signed out, this one too. Sign in again with the new password.
        </p>
      </div>
    </div>
  );
}
