import { ReceiptText } from 'lucide-react';
import { EmptyState } from '@/components/shared/EmptyState';
import { fyShortLabel } from '@/components/shared/FYSelect';
import { Rupees } from '@/components/investments/parts';
import { CardHead } from '@/components/ui/card';
import { Meter, MemberScopeSelect, TaxFrame, tdClass, thClass } from '@/components/tax/parts';
import { usePeopleTax, useTaxPeople, type TaxPerson, type TaxSummary } from '@/components/tax/useTaxPeople';
import { useFY } from '@/contexts/FYContext';
import { DEDUCTION_LIMITS } from '@/lib/taxPlanning';
import { listNames } from '@/lib/taxCalendar';
import Tracker80DTab from './Tracker80DTab';

interface Line {
  key: string;
  section: string;
  /** A rupee cap, or words for a limit that isn't one ("Lowest of three"). */
  limit: number | string;
  claimed: number;
  /** Room left under the cap; null where it has no meaning. */
  room: number | null;
  /** The standard deduction counts on both regimes. */
  always?: boolean;
}

/** One person's deduction lines for the year, as the backend counted them. */
export function deductionLines(s: TaxSummary): Line[] {
  const d = s.deductions;
  const cap = (key: string, section: string, limit: number, claimed: number): Line =>
    ({ key, section, limit, claimed, room: Math.max(limit - claimed, 0) });
  const lines: Line[] = [
    cap('80c', '80C · EPF, PPF, ELSS, life cover', DEDUCTION_LIMITS.s80C, d.s80C),
    cap('80d', '80D · health insurance', DEDUCTION_LIMITS.s80D, d.s80D),
    cap('nps', '80CCD(1B) · NPS, your own', DEDUCTION_LIMITS.s80CCD1B, d.nps80Ccd1b),
  ];
  if (d.section24B > 0) lines.push(cap('24b', '24(b) · home loan interest', DEDUCTION_LIMITS.s24b, d.section24B));
  if (d.hraExempt > 0) lines.push({ key: 'hra', section: 'HRA exemption', limit: 'Lowest of three', claimed: d.hraExempt, room: null });
  if (d.s80E + d.s80G + d.other > 0) {
    lines.push({ key: 'other', section: 'Other · 80E, 80G, 80TTA/TTB', limit: '—', claimed: d.s80E + d.s80G + d.other, room: null });
  }
  const std = s.electedRegime === 'NEW' ? Math.max(s.grossSalary - s.newRegime.taxableIncome, 0) : d.standardDeduction;
  lines.push({ key: 'std', section: 'Standard deduction', limit: std, claimed: std, room: null, always: true });
  return lines;
}

export default function DeductionsTab() {
  const { selectedFY: fy } = useFY();
  const { people } = useTaxPeople();
  const { rows, isLoading } = usePeopleTax(people, fy);
  const earners = rows
    .filter((r): r is typeof r & { summary: TaxSummary } => !!r.summary && r.summary.grossSalary > 0)
    .sort((a, b) => b.summary.grossSalary - a.summary.grossSalary);

  const label = (p: TaxPerson) => (p.isSelf ? 'You' : p.firstName);
  const onNew = earners.filter((e) => e.summary.electedRegime === 'NEW').map((e) => label(e.person));
  const onOld = earners.filter((e) => e.summary.electedRegime === 'OLD').map((e) => label(e.person));
  const verb = (names: string[]) => (names.length > 1 || names[0] === 'You' ? 'are' : 'is');

  return (
    <TaxFrame
      subtitle={`Tax Centre · ${fyShortLabel(fy, 'tax year')}`}
      title="Tax Centre"
      controls={<MemberScopeSelect allowEveryone />}
    >
      {isLoading && earners.length === 0 && (
        <div data-card="" className="rounded-3xl border border-border bg-card p-7 text-sm text-muted-foreground" aria-busy="true">Loading deductions…</div>
      )}
      {!isLoading && earners.length === 0 && (
        <div data-card="" className="rounded-3xl border border-border bg-card">
          <EmptyState
            icon={ReceiptText}
            title={`No salary on record for ${fyShortLabel(fy)}`}
            description="Deductions are counted against a salary. Add one from the Overview’s tax profile."
          />
        </div>
      )}

      {earners.length > 0 && (
        <section data-card="" aria-labelledby="tax-deductions" className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-6">
          <CardHead
            id="tax-deductions"
            title={`Deductions, ${fyShortLabel(fy)}`}
            sub={<>
              {onNew.length > 0 && <>{listNames(onNew)} {verb(onNew)} on the new regime, where only the standard deduction and an employer’s NPS contribution count. </>}
              {onOld.length > 0 && <>{listNames(onOld)} {verb(onOld)} on the old regime, so these lower {onOld.length > 1 ? 'their' : onOld[0] === 'You' ? 'your' : `${onOld[0]}’s`} tax.</>}
            </>}
          />
          <DeductionMatrix earners={earners} fy={fy} />
        </section>
      )}

      <Tracker80DTab people={people} />
    </TaxFrame>
  );
}

/** Every section down the side, one column per earner: what each claimed against the limit. */
function DeductionMatrix({ earners, fy }: { earners: { person: TaxPerson; summary: TaxSummary }[]; fy: string }) {
  const perPerson = earners.map((e) => ({ ...e, lines: new Map(deductionLines(e.summary).map((l) => [l.key, l])) }));
  // Sections in the order deductionLines gives them, any person's.
  const order: Line[] = [];
  for (const p of perPerson) for (const l of p.lines.values()) if (!order.some((o) => o.key === l.key)) order.push(l);
  const counting = (p: (typeof perPerson)[number]) => {
    const onOld = p.summary.electedRegime === 'OLD';
    return [...p.lines.values()].reduce((sum, l) => sum + (onOld || l.always ? l.claimed : 0), 0);
  };
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <caption className="sr-only">Deductions for {fyShortLabel(fy)}, by person</caption>
        <thead>
          <tr className="border-b border-border text-left">
            <th scope="col" className={thClass}>Section</th>
            <th scope="col" className={`${thClass} text-right`}>Limit</th>
            {perPerson.map(({ person, summary }) => (
              <th key={person.id} scope="col" className={`${thClass} text-right`}>
                {person.firstName}
                <span className="block font-normal">{summary.electedRegime === 'NEW' ? 'New' : 'Old'} regime</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {order.map((row) => (
            <tr key={row.key}>
              <th scope="row" className={`${tdClass} text-left font-semibold`}>{row.section}</th>
              <td className={`${tdClass} text-right text-muted-foreground`}>
                {row.key === 'std' ? 'Fixed' : typeof row.limit === 'number' ? <Rupees amount={row.limit} /> : row.limit}
              </td>
              {perPerson.map((p) => {
                const l = p.lines.get(row.key);
                const counts = !!l && (p.summary.electedRegime === 'OLD' || !!l.always);
                return (
                  <td key={p.person.id} className={`${tdClass} min-w-[140px] text-right`}>
                    <Rupees amount={l?.claimed ?? 0} className={l && l.claimed > 0 ? 'font-semibold' : 'text-muted-foreground'} />
                    {l && typeof l.limit === 'number' && !l.always && (
                      <Meter value={l.claimed} max={l.limit} fill={l.claimed >= l.limit ? 'bg-success' : 'bg-primary'} className="ml-auto mt-1.5 h-1.5 w-[90px]" />
                    )}
                    <span className="mt-1 block text-[12px] text-muted-foreground">
                      {!l ? '—'
                        : !counts ? 'No · new regime'
                          : l.room === null ? 'Counts'
                            : l.room > 0 ? <><Rupees amount={l.room} /> left</> : 'Maxed'}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-border font-semibold">
            <th scope="row" className={`${tdClass} text-left`}>Counting this year</th>
            <td className={tdClass} />
            {perPerson.map((p) => (
              <td key={p.person.id} className={`${tdClass} text-right`}><Rupees amount={counting(p)} /></td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
