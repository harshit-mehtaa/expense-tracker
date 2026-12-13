import { AlertCircle, ReceiptText } from 'lucide-react';
import { EmptyState } from '@/components/shared/EmptyState';
import { fyShortLabel } from '@/components/shared/FYSelect';
import { Rupees } from '@/components/investments/parts';
import { MemberScopeSelect, RegimePill, StatusPill, TaxFrame, tdClass, thClass } from '@/components/tax/parts';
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
      {earners.length > 0 && (
        <div className="flex gap-3 rounded-3xl bg-caution/[0.14] px-5 py-4 text-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-caution-ink" aria-hidden="true" />
          <p>
            {onNew.length > 0 && (
              <><strong>{listNames(onNew)} {verb(onNew)} on the new regime,</strong> where only the standard deduction and an employer’s NPS contribution count. </>
            )}
            {onOld.length > 0 && (
              <>{listNames(onOld)} {verb(onOld)} on the old regime, so the deductions below lower {onOld.length > 1 ? 'their' : onOld[0] === 'You' ? 'your' : `${onOld[0]}’s`} tax.</>
            )}
          </p>
        </div>
      )}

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

      {earners.map(({ person, summary }) => (
        <MemberDeductions key={person.id} person={person} summary={summary} />
      ))}

      <Tracker80DTab people={people} />
    </TaxFrame>
  );
}

function MemberDeductions({ person, summary }: { person: TaxPerson; summary: TaxSummary }) {
  const lines = deductionLines(summary);
  const onOld = summary.electedRegime === 'OLD';
  const counting = lines.reduce((s, l) => s + (onOld || l.always ? l.claimed : 0), 0);
  const titleId = `tax-ded-${person.id}`;
  return (
    <section data-card="" aria-labelledby={titleId} className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="eyebrow">{person.firstName}</h2>
        <RegimePill regime={summary.electedRegime} />
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <caption className="sr-only">{person.firstName}’s deductions</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className={thClass}>Section</th>
              <th scope="col" className={`${thClass} text-right`}>Limit</th>
              <th scope="col" className={`${thClass} text-right`}>Claimed</th>
              <th scope="col" className={`${thClass} text-right`}>Room left</th>
              <th scope="col" className={`${thClass} pl-6`}>Counts this year?</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {lines.map((l) => (
              <tr key={l.key}>
                <th scope="row" className={`${tdClass} text-left font-normal`}>{l.section}</th>
                <td className={`${tdClass} text-right`}>{typeof l.limit === 'number' ? <Rupees amount={l.limit} /> : <span className="text-muted-foreground">{l.limit}</span>}</td>
                <td className={`${tdClass} text-right`}><Rupees amount={l.claimed} /></td>
                <td className={`${tdClass} text-right`}>{l.room === null ? <span className="text-muted-foreground">—</span> : <Rupees amount={l.room} />}</td>
                <td className={`${tdClass} pl-6`}>
                  {onOld || l.always
                    ? <StatusPill tone="success">Yes</StatusPill>
                    : <StatusPill tone="muted" dot={false}>No · new regime</StatusPill>}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border font-semibold">
              <th scope="row" className={`${tdClass} text-left`}>Counting this year</th>
              <td className={tdClass} />
              <td className={`${tdClass} text-right`}><Rupees amount={counting} /></td>
              <td className={tdClass} colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
