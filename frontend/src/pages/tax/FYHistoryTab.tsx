import { useQueries } from '@tanstack/react-query';
import { OwnDataNote } from '@/components/shared/OwnDataNote';
import { Rupees, compactRupees } from '@/components/investments/parts';
import { MemberScopeSelect, RegimePill, TaxFrame, tdClass, thClass } from '@/components/tax/parts';
import { summaryKey, useTaxPeople, type TaxSummary } from '@/components/tax/useTaxPeople';
import { taxApi } from '@/api/tax';
import { useFY } from '@/contexts/FYContext';
import { getCurrentFY } from '@/lib/financialYear';
import { cn } from '@/lib/utils';

const dash = (fy: string) => fy.replace('-', '–');

/**
 * FY history: the tax on one person's salary for each of the last few years, as bars and
 * as a table. The current year is still an estimate, so its bar is dashed. Only years
 * with a saved profile are drawn; the app keeps no filing dates, so there's no Filed column.
 */
export default function FYHistoryTab() {
  const { fyOptions } = useFY();
  const { scoped, familyWide } = useTaxPeople();
  const target = scoped?.target;
  const current = getCurrentFY();
  // Oldest first, as the chart reads left to right.
  const years = [...fyOptions].reverse();

  const results = useQueries({
    queries: years.map((fy) => ({
      queryKey: summaryKey(fy, target),
      queryFn: () => taxApi.getSummary(fy, target) as Promise<TaxSummary>,
      enabled: !!scoped,
      staleTime: 5 * 60 * 1000, // a past year rarely changes; don't refetch on every tab switch
    })),
  });

  const loading = results.some((r) => r.isLoading);
  const rows = years.flatMap((fy, i) => {
    const s = results[i].data;
    // The backend zero-fills a year with no profile: nothing to chart.
    if (!s || s.grossSalary <= 0) return [];
    const elected = s.electedRegime === 'NEW' ? s.newRegime : s.oldRegime;
    return [{ fy, s, elected, estimate: fy === current }];
  });
  const failed = years.filter((_, i) => results[i].isError);
  const max = Math.max(...rows.map((r) => r.elected.tax), 1);
  const name = scoped?.firstName ?? '';

  const chartLabel = rows.length === 0
    ? 'No years with a tax profile'
    : rows.map((r) => `${dash(r.fy)}${r.estimate ? ' (estimate)' : ''}: ${compactRupees(r.elected.tax)}`).join(', ');

  return (
    <TaxFrame
      subtitle={<>Tax Centre · {name} · last {fyOptions.length} years</>}
      title="Tax Centre"
      controls={<MemberScopeSelect allowEveryone={false} />}
      note={familyWide && <OwnDataNote reason="tax history is one person’s." />}
    >
      <section data-card="" aria-labelledby="fy-chart-title" className="rounded-3xl border border-border bg-card p-5 sm:p-7">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="fy-chart-title" className="card-title">Tax for each year</h2>
          {rows.some((r) => r.estimate) && <span className="text-sm text-muted-foreground">Dashed bar is this year’s estimate</span>}
        </div>
        {loading ? (
          <p className="mt-6 text-sm text-muted-foreground">Loading tax history…</p>
        ) : rows.length === 0 ? (
          <p className="mt-6 rounded-2xl bg-muted/60 p-4 text-sm text-muted-foreground">
            No tax profile saved for any of these years yet. Add one on the Overview to start the history.
          </p>
        ) : (
          <div role="img" aria-label={`Tax on salary by year — ${chartLabel}`} className="mt-6 flex h-[230px] items-end gap-3 sm:gap-4">
            {rows.map((r) => (
              <div key={r.fy} className="flex min-w-0 flex-1 flex-col items-center gap-2" aria-hidden="true">
                <span className="text-xs font-bold tabular-nums">{compactRupees(r.elected.tax).replace('₹', '')}</span>
                <div
                  className={cn(
                    'w-full max-w-[64px] rounded-t-lg rounded-b-sm',
                    r.estimate ? 'border-2 border-dashed border-primary bg-primary/10' : 'bg-primary',
                  )}
                  style={{ height: `${Math.max((r.elected.tax / max) * 165, 4)}px` }}
                />
                <span className="text-xs text-muted-foreground">{dash(r.fy)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section data-card="" aria-labelledby="fy-returns-title" className="rounded-3xl border border-border bg-card p-5 sm:p-7">
        <h2 id="fy-returns-title" className="card-title">Returns</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{name}’s tax for each financial year</caption>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={`${thClass} text-left`}>Financial year</th>
                <th scope="col" className={`${thClass} text-left`}>Regime</th>
                <th scope="col" className={`${thClass} text-right`}>Gross salary</th>
                <th scope="col" className={`${thClass} text-right`}>Tax</th>
                <th scope="col" className={`${thClass} text-right`}>Effective rate</th>
                <th scope="col" className={`${thClass} text-right`}>Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {[...rows].reverse().map(({ fy, s, elected, estimate }) => (
                <tr key={fy}>
                  <th scope="row" className={`${tdClass} text-left font-semibold`}>{dash(fy)}</th>
                  <td className={tdClass}><RegimePill regime={s.electedRegime} suffix="" /></td>
                  <td className={`${tdClass} text-right`}><Rupees amount={s.grossSalary} /></td>
                  <td className={`${tdClass} text-right`}><Rupees amount={elected.tax} /></td>
                  <td className={`${tdClass} text-right tabular-nums`}>{((elected.tax / s.grossSalary) * 100).toFixed(1)}%</td>
                  <td className={`${tdClass} text-right`}>
                    {elected.refund > 0
                      ? <span className="font-semibold text-success-ink">Refund <Rupees amount={elected.refund} /></span>
                      : elected.taxAfterPaid > 0
                        ? <span className="font-semibold text-warning-ink">{estimate ? 'To pay' : 'Due'} <Rupees amount={elected.taxAfterPaid} /></span>
                        : <span className="text-muted-foreground">Settled</span>}
                    {estimate && <span className="ml-2 text-xs text-muted-foreground">Estimate</span>}
                  </td>
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={6} className={`${tdClass} text-muted-foreground`}>No years to show.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {failed.length > 0 && (
          <p role="alert" className="mt-3 text-sm text-danger-ink">Couldn’t load FY {failed.map(dash).join(', ')}.</p>
        )}
        <p className="mt-4 text-sm text-muted-foreground">
          Tax on salary from the profile saved for each year, on the regime chosen that year. Years with no profile are left out.
        </p>
      </section>
    </TaxFrame>
  );
}
