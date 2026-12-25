import { useForm } from 'react-hook-form';
import { useQuery } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { BrandMark } from '@/components/layout/Sidebar';
import { ThemeToggle } from '@/components/shared/ThemeToggle';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useState } from 'react';
import { BUILD_INFO, versionLabel } from '@/lib/appVersion';
import api from '@/lib/api';

// Mirrors backend demoService's response. Kept here rather than in `@shared`: the
// production frontend image is built from ./frontend alone and can't see ../shared.
interface DemoLogin { email: string; password: string }
/** GET /api/auth/demo: the demo family's admin and member sign-ins, or null. */
interface DemoLogins { admin: DemoLogin | null; member: DemoLogin | null }

const loginSchema = z.object({
  email: z.string().email('Please enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormData = z.infer<typeof loginSchema>;

/**
 * The demo family's admin and member sign-ins, while the demo is seeded (`make
 * seed-demo`), else null. Their password is public on purpose: the demo family lives in a
 * database of its own, holds only made-up data, and the server refuses its changes. A
 * failed check just leaves the demo out.
 */
function useDemoLogins() {
  return useQuery({
    queryKey: ['auth', 'demo'],
    queryFn: async () => (await api.get<{ data: DemoLogins | null }>('/auth/demo')).data.data,
    staleTime: Infinity,
    retry: false,
  });
}

/** The demo's two ways in: what each shows, for its button. */
const DEMO_VIEWS: Array<{ key: keyof DemoLogins; label: string; hint: string }> = [
  { key: 'admin', label: 'Demo as admin', hint: 'The whole family; switch between its members' },
  { key: 'member', label: 'Demo as member', hint: 'One member\'s own money' },
];

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const { data: demo, isPending } = useDemoLogins();
  const publicDemo = import.meta.env.VITE_PUBLIC_DEMO === 'true';
  const [demoSigningIn, setDemoSigningIn] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormData>({ resolver: zodResolver(loginSchema) });

  const signInToDemo = async (credentials: DemoLogin) => {
    setError(null);
    setDemoSigningIn(true);
    try {
      await login(credentials.email, credentials.password);
      navigate('/', { replace: true });
    } catch {
      setError('Could not open the demo. Please try again.');
      setDemoSigningIn(false);
    }
  };

  const onSubmit = async (data: LoginFormData) => {
    setError(null);
    try {
      await login(data.email, data.password);
      navigate('/', { replace: true });
    } catch {
      setError('Invalid email or password. Please try again.');
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-10">
      {/* The header with its toggle isn't shown before sign-in, so this page has its own. */}
      <ThemeToggle className="absolute right-6 top-6" />

      <div className="w-full max-w-[420px]">
        <div className="mb-8 flex items-center justify-center gap-2.5">
          <BrandMark />
          <span className="font-display text-[28px] font-semibold tracking-[-0.03em]">Family Finance</span>
        </div>

        <div data-card="" className="rounded-3xl border border-border bg-card p-7">
          <h1 className="font-display text-[24px] font-semibold tracking-[-0.015em]">{publicDemo ? 'Explore the demo' : 'Sign in'}</h1>
          <p className="mt-1 text-[14px] text-muted-foreground">{publicDemo ? 'Choose a view of a fictional household.' : <>To the family’s Family Finance at {window.location.hostname}</>}</p>

          {!publicDemo && <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email" className="text-sm font-medium" required>Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="harshit@mehta.local"
                autoComplete="email"
                {...register('email')}
              />
              {errors.email && (
                <p className="text-xs text-destructive">{errors.email.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="password" className="text-sm font-medium" required>Password</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  className="pr-10"
                  {...register('password')}
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setShowPassword((value) => !value)}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {errors.password && (
                <p className="text-xs text-destructive">{errors.password.message}</p>
              )}
            </div>

            {error && (
              <div role="alert" className="rounded-xl border border-destructive/25 bg-destructive/[0.08] px-4 py-3 text-sm text-danger-ink">
                {error}
              </div>
            )}

            <Button type="submit" className="w-full" size="lg" disabled={isSubmitting}>
              {isSubmitting ? 'Signing in...' : 'Sign in'}
            </Button>
          </form>}
          {publicDemo && !demo && <p role="status" className="mt-5">
            {isPending ? 'Loading demo…' : 'Demo unavailable. Please reload to try again.'}
          </p>}
          {publicDemo && error && <p role="alert" className="mt-5">{error}</p>}

          {demo && (
            <div className="mt-5 rounded-2xl border border-dashed border-border bg-muted/40 px-4 py-3.5 text-[13px]">
              <p className="font-medium text-foreground">Just looking? Try the demo.</p>
              <p className="mt-0.5 text-muted-foreground">
                A made-up family with a year of data, kept apart from this family&rsquo;s. It is read-only: you can look around but not change anything.
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {DEMO_VIEWS.flatMap((view) => {
                  const credentials = demo[view.key];
                  return credentials ? [{ ...view, credentials }] : [];
                }).map((view) => (
                  <div key={view.key}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="w-full"
                      disabled={demoSigningIn || isSubmitting}
                      onClick={() => signInToDemo(view.credentials)}
                    >
                      {view.label}
                    </Button>
                    <p className="mt-1 text-[12px] text-muted-foreground">{view.hint}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* No reset-by-email flow exists; an admin resets passwords in Family settings. */}
          {!publicDemo && <p className="mt-5 text-center text-[13px] text-muted-foreground">Forgot your password? Ask a family admin to reset it.</p>}
        </div>

        {/* Not the design's "Nothing is sent to the cloud": index.html loads its fonts
            from Google Fonts, so the browser does reach out. The data itself stays here. */}
        <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-[12.5px] text-muted-foreground">
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {publicDemo ? 'Read-only demo · Fictional data' : <>Self-hosted Family Finance {versionLabel(BUILD_INFO)}. Your data stays on this server.</>}
        </p>
      </div>
    </div>
  );
}
