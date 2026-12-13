import { PageHeader } from '@/components/shared/PageHeader';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { formatLongDate, greeting } from '@/lib/homeMetrics';

/**
 * Home while its data loads: the greeting header is already right (it needs only the
 * clock and the name), so it shows at once and only the body waits.
 */
export function HomeLoading({ name }: { name?: string | null }) {
  const now = new Date();
  const firstName = (name ?? '').trim().split(/\s+/)[0];
  return (
    <div className="space-y-5">
      <PageHeader
        subtitle={formatLongDate(now)}
        title={<>{greeting(now)}{firstName && <span className="hidden sm:inline">, {firstName}</span>}.</>}
        titleLabel={`${greeting(now)}${firstName ? `, ${firstName}` : ''}.`}
      />
      <PageLoader />
    </div>
  );
}
