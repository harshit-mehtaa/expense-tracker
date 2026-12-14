import { useQueries } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Rupees } from '@/components/investments/parts';
import { tdClass, thClass } from '@/components/tax/parts';
import type { TaxPerson } from '@/components/tax/useTaxPeople';
import { insuranceApi } from '@/api/insurance';
import { allocate80D, type Policy80D } from '@/lib/taxPlanning';

/**
 * The Deductions tab's 80D TRACKER card: every policy marked 80D-eligible, what was paid
 * on it this year and what it can claim. Was its own "80D Tracker" tab; the bucket totals
 * it showed are the 80D line on each person's deductions table above it.
 */
export default function Tracker80DTab({ people }: { people: TaxPerson[] }) {
  const results = useQueries({
    queries: people.map((p) => ({
      queryKey: ['insurance', '80d', p.target],
      queryFn: () => insuranceApi.get80D(p.target ? { targetUserId: p.target } : undefined),
      staleTime: 5 * 60 * 1000,
    })),
  });

  const named = people.length > 1;
  const rows = people.flatMap((person, i) => {
    const policies = (results[i]?.data?.policies ?? []) as Policy80D[];
    return allocate80D(policies).map((row) => ({ ...row, person }));
  });
  const isLoading = results.some((r) => r.isLoading);
  const isError = results.some((r) => r.isError);

  return (
    <section data-card="" aria-labelledby="tax-80d" className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7">
      <h2 id="tax-80d" className="card-title">80D tracker · premiums and check-ups</h2>
      {isError ? (
        <p className="mt-4 text-sm text-destructive">Couldn’t load the 80D policies.</p>
      ) : isLoading ? (
        <p className="mt-4 text-sm text-muted-foreground" aria-busy="true">Loading policies…</p>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No health policies are marked for 80D. Mark them in{' '}
          <Link to="/insurance" className="font-semibold text-primary-text hover:underline">Insurance</Link>.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <caption className="sr-only">80D policies, what was paid and what can be claimed</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className={thClass}>Policy</th>
                <th scope="col" className={thClass}>Covers</th>
                <th scope="col" className={`${thClass} text-right`}>Paid</th>
                <th scope="col" className={`${thClass} text-right`}>Claimable</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={`${r.person.id}-${r.id}`}>
                  <th scope="row" className={`${tdClass} text-left font-normal`}>{r.name}</th>
                  <td className={tdClass}>
                    {named && `${r.person.firstName} · `}{r.bucket === 'parents' ? 'Parents' : named ? 'self & family' : 'Self & family'}
                  </td>
                  <td className={`${tdClass} text-right`}><Rupees amount={r.paid} /></td>
                  <td className={`${tdClass} text-right`}>
                    {r.notHealth
                      ? <span className="text-muted-foreground">Not health cover</span>
                      : <><Rupees amount={r.claimable} />{r.capped && <span className="text-muted-foreground"> · capped</span>}</>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-xs text-muted-foreground">
        Counted as the tax summary counts it: ₹25,000 for self and family and ₹25,000 for parents.
        Senior-citizen parents allow ₹50,000, claimed when you file. Premiums paid in cash don’t qualify.
      </p>
    </section>
  );
}
