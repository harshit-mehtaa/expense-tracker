import { useForm } from 'react-hook-form';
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

const loginSchema = z.object({
  email: z.string().email('Please enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});

type LoginFormData = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormData>({ resolver: zodResolver(loginSchema) });

  const fillDemoAdmin = () => {
    setValue('email', 'harshit@mehta.local', { shouldValidate: true });
    setValue('password', 'Admin@1234', { shouldValidate: true });
    setShowPassword(true);
    setError(null);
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
    <div className="flex min-h-screen flex-wrap bg-background">
      {/* Brand panel */}
      <section className="hidden flex-1 basis-[520px] flex-col bg-card p-12 lg:flex">
        <div className="flex items-center gap-3">
          <BrandMark />
          <span className="font-display text-xl font-semibold tracking-tight">Family Finance</span>
        </div>
        <div className="flex flex-1 flex-col justify-center py-10">
          <Mosaic />
          <p className="mt-12 max-w-[30rem] font-display text-[2.75rem] font-semibold leading-[1.05] tracking-[-0.035em]">
            Every rupee, the whole family, one place.
          </p>
          <p className="mt-6 max-w-md text-muted-foreground">
            Expenses, investments, loans and tax for your household — running on your own home server.
          </p>
        </div>
      </section>

      {/* Form panel */}
      <section className="relative flex flex-1 basis-[420px] flex-col items-center justify-center border-border p-8 lg:border-l">
        {/* The header with its toggle isn't shown before sign-in, so this page has its own. */}
        <ThemeToggle className="absolute right-6 top-6" />

        {/* Logo for small screens, where the brand panel is hidden */}
        <div className="mb-10 flex items-center gap-3 lg:hidden">
          <BrandMark />
          <span className="font-display text-xl font-semibold tracking-tight">Family Finance</span>
        </div>

        <div className="w-full max-w-[380px]">
          <h1 className="mb-7 font-display text-[1.75rem] font-semibold tracking-[-0.02em]">Sign in</h1>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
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

            {import.meta.env.DEV && (
              <Button type="button" variant="outline" className="w-full" onClick={fillDemoAdmin} disabled={isSubmitting}>
                Use admin demo
              </Button>
            )}
          </form>

          {/* Not the design's "Nothing is sent to the cloud": index.html loads its fonts
              from Google Fonts, so the browser does reach out. The data itself stays here. */}
          <p className="mt-5 flex items-start gap-2 text-xs text-muted-foreground">
            <Lock className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Your data stays on this server.
          </p>
          {/* No reset-by-email flow exists; an admin resets passwords in Family settings. */}
          <p className="mt-2 pl-[22px] text-xs text-muted-foreground">Forgot your password? Ask a family admin to reset it.</p>
        </div>
      </section>
    </div>
  );
}

/** Decorative colour mosaic for the brand panel: the semantic palette, nothing more. */
function Mosaic() {
  const tiles = [
    'col-span-2 row-span-2 bg-primary',
    'bg-success',
    'row-span-2 bg-warning',
    'bg-violet',
    'bg-pink',
    'col-span-2 bg-cyan',
    'bg-caution',
    'bg-danger',
    'bg-success',
    'col-span-2 bg-primary',
  ];
  return (
    <div aria-hidden="true" className="grid max-w-[520px] grid-cols-4 grid-rows-[repeat(4,5.75rem)] gap-2.5">
      {tiles.map((t, i) => <div key={i} className={`rounded-3xl ${t}`} />)}
    </div>
  );
}
