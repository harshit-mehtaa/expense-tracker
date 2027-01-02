import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Landmark, Lock, Tag, Upload, UserRound } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import { useAuth } from '@/contexts/AuthContext';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { formatLongDate } from '@/lib/homeMetrics';
import { fetchRecentImports, IMPORT_HISTORY_KEY } from '@/api/imports';
import { currentWelcomeStep, welcomeSteps, type WelcomeAccount, type WelcomeStepId } from '@/lib/welcomeSteps';

const STEP_ICON: Record<WelcomeStepId, { icon: LucideIcon; tone: string }> = {
  password: { icon: Lock, tone: 'bg-caution/[0.16] text-caution-ink' },
  account: { icon: Landmark, tone: 'bg-primary/[0.1] text-primary-text' },
  family: { icon: UserRound, tone: 'bg-pink/[0.12] text-pink-ink' },
  categories: { icon: Tag, tone: 'bg-violet/[0.12] text-violet-ink' },
  import: { icon: Upload, tone: 'bg-success/[0.12] text-success-ink' },
};

/** What the dashboard will show, as the design's "Once you're set up" card lists it. */
const PROMISES: Array<{ text: string; dot: string }> = [
  { text: 'Net worth across all accounts', dot: 'bg-primary' },
  { text: 'Monthly spending breakdown', dot: 'bg-warning' },
  { text: 'Tax regime comparison and deadlines', dot: 'bg-violet' },
  { text: 'SIP returns, FD maturities, and loan schedules', dot: 'bg-success' },
];

const SKELETON_BARS = [36, 50, 42, 64, 54, 72, 60, 82];

interface AdminUserRow { createdAt?: string }
interface CategoryRow { name: string; type: string; parentId?: string | null }

/** "5 December", the IST date the first account on the server was made. */
function setUpDate(users: AdminUserRow[] | undefined): string | null {
  const times = (users ?? []).map((u) => (u.createdAt ? Date.parse(u.createdAt) : NaN)).filter(Number.isFinite);
  if (times.length === 0) return null;
  return new Date(Math.min(...times)).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
}

/**
 * Home for an admin whose family has nothing in it yet (see isNewFamily): five steps
 * that get the dashboard going, each marked done from real data where the app can tell.
 */
export function WelcomeHome({ accounts }: { accounts: WelcomeAccount[] }) {
  const { user } = useAuth();
  // The admin's member list (Family settings › Members uses the same key).
  const { data: users } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => api.get<{ data: AdminUserRow[] }>('/admin/users').then((r) => r.data.data),
  });
  const { data: imports } = useQuery({ queryKey: IMPORT_HISTORY_KEY, queryFn: fetchRecentImports });
  const { data: categories } = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<{ data: CategoryRow[] }>('/categories').then((r) => r.data.data),
  });

  const steps = welcomeSteps({
    mustChangePassword: !!user?.mustChangePassword,
    bankAccountCount: accounts.filter((a) => !a.isCashAccount && a.isActive !== false).length,
    memberCount: users?.length ?? 1,
    expenseCategoryNames: (categories ?? []).filter((c) => c.type === 'EXPENSE').map((c) => c.name),
    importCount: imports?.length ?? 0,
    // Welcome only shows while there are none (isNewFamily).
    hasTransactions: false,
  });
  const current = currentWelcomeStep(steps);
  const doneCount = steps.filter((s) => s.done).length;
  const firstName = (user?.name ?? '').trim().split(/\s+/)[0];
  const setUp = setUpDate(users);

  return (
    <div className="space-y-6">
      <PageHeader
        subtitle={setUp ? `Set up ${setUp}` : formatLongDate(new Date())}
        title={<>Welcome to Family Finance{firstName && <span className="hidden sm:inline">, {firstName}</span>}.</>}
        titleLabel={`Welcome to Family Finance${firstName ? `, ${firstName}` : ''}.`}
        hideMemberSwitch
      >
        <div className="-mt-2 max-w-[520px] space-y-5">
          <p className="text-[15px] text-muted-foreground">Complete these steps to set up your dashboard.</p>
          <div>
            <p id="welcome-progress" className="mb-2 text-[13px] font-semibold">{doneCount} of {steps.length} done</p>
            <div
              role="progressbar"
              aria-labelledby="welcome-progress"
              aria-valuemin={0}
              aria-valuemax={steps.length}
              aria-valuenow={doneCount}
              className="h-2 overflow-hidden rounded-full bg-track"
            >
              <div className="h-full rounded-full bg-success transition-[width] duration-300 ease-out motion-reduce:transition-none" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
            </div>
          </div>
        </div>
      </PageHeader>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <ol aria-label="Setup steps" className="space-y-3">
          {steps.map((step, i) => {
            const isCurrent = step.id === current?.id;
            const { icon: Icon, tone } = STEP_ICON[step.id];
            return (
              <li
                key={step.id}
                aria-current={isCurrent ? 'step' : undefined}
                data-done={step.done || undefined}
                className={cn(
                  'flex items-center gap-4 rounded-[17px] border bg-card p-4 shadow-card sm:px-5',
                  isCurrent ? 'border-primary bg-primary/[0.05] ring-1 ring-primary' : 'border-border',
                )}
              >
                {step.done ? (
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-success text-white">
                    <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
                    <span className="sr-only">Done:</span>
                  </span>
                ) : (
                  <span
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold',
                      isCurrent ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
                    )}
                  >
                    <span className="sr-only">Step</span>{' '}{i + 1}
                  </span>
                )}
                <span className={cn('hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl sm:flex', tone)} aria-hidden="true">
                  <Icon className="h-5 w-5" strokeWidth={1.9} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className={cn('font-display text-[17px] font-semibold tracking-[-0.01em]', step.done && 'text-muted-foreground line-through')}>
                    {step.title}
                  </p>
                  <p className="text-[13px] text-muted-foreground">{step.done ? 'Done' : step.detail}</p>
                </div>
                {!step.done && (
                  <Button asChild variant={isCurrent ? 'default' : 'outline'} className="h-11 shrink-0 px-[18px]">
                    <Link to={step.href} aria-label={`${step.action}: ${step.title}`}>{step.action}</Link>
                  </Button>
                )}
              </li>
            );
          })}
        </ol>

        <section data-card="" aria-labelledby="welcome-later" className="rounded-[17px] border border-border bg-card p-6 shadow-card md:p-7">
          <h2 id="welcome-later" className="card-title">Included on your dashboard</h2>
          {/* A sketch of the dashboard to come: decoration only. */}
          <div aria-hidden="true" className="mt-5 space-y-2.5">
            <div className="flex h-28 items-end gap-2 rounded-2xl border-2 border-dashed border-border-strong p-3">
              {SKELETON_BARS.map((h, i) => <div key={i} className="flex-1 rounded-md bg-primary/[0.1]" style={{ height: `${h}%` }} />)}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="h-20 rounded-2xl border-2 border-dashed border-border-strong" />
              <div className="h-20 rounded-2xl border-2 border-dashed border-border-strong" />
            </div>
          </div>
          <ul className="mt-5 space-y-3 text-sm">
            {PROMISES.map((p) => (
              <li key={p.text} className="flex items-center gap-2.5">
                <span className={cn('h-2 w-2 shrink-0 rounded-full', p.dot)} aria-hidden="true" />
                {p.text}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
