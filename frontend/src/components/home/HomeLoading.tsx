import { PageHeader } from '@/components/shared/PageHeader';
import { PageLoader } from '@/components/shared/LoadingSpinner';
import { formatLongDate } from '@/lib/homeMetrics';

/**
 * Home while its data loads: the header is already right (it needs only the clock), so it
 * shows at once and only the body waits.
 */
export function HomeLoading() {
  return (
    <div className="space-y-5">
      <PageHeader subtitle={formatLongDate(new Date())} title="Home" hideMemberSwitch />
      <PageLoader />
    </div>
  );
}
