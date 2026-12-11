import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchNetWorthHistory, upsertNetWorthSnapshot } from '@/api/dashboard';
import { getISTMonthKey } from '@/lib/financialYear';

/**
 * The signed-in user's monthly net-worth snapshots, recording this month's on first
 * sight. Both Homes (admin and member) call it, so a member's history keeps growing too.
 */
export function useNetWorthSnapshots() {
  const queryClient = useQueryClient();
  const { data: netWorthHistory } = useQuery({
    queryKey: ['net-worth-history'],
    queryFn: fetchNetWorthHistory,
  });
  // Fire upsert only if the current month snapshot is absent — avoids write-on-read on every load
  const { mutate: triggerSnapshot } = useMutation({
    mutationFn: upsertNetWorthSnapshot,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['net-worth-history'] }),
  });
  // `s.snapshotDate` is always "1st of month 00:00 IST", which serializes to
  // "previous UTC day 18:30 UTC" — a raw ISO slice on either side reads one
  // calendar month early, correctly only ~5.5h/month by coincidence. Both sides
  // must be read via the same IST-aware key, not compared as raw UTC strings.
  const currentMonthKey = getISTMonthKey(new Date());
  const hasCurrentMonthSnapshot = netWorthHistory?.some(
    (s) => getISTMonthKey(new Date(s.snapshotDate)) === currentMonthKey,
  );
  // Fire upsert in an effect (not render body) to avoid React side-effect violations
  useEffect(() => {
    if (netWorthHistory !== undefined && !hasCurrentMonthSnapshot) {
      triggerSnapshot();
    }
    // triggerSnapshot is the mutate fn from useMutation and is referentially stable;
    // including it would add churn without changing behaviour.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [netWorthHistory, hasCurrentMonthSnapshot]);
  return netWorthHistory;
}
