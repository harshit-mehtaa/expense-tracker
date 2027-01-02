import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fyShortLabel } from '@/components/shared/FYSelect';
import { OwnDataNote } from '@/components/shared/OwnDataNote';
import { StatTile } from '@/components/shared/StatTile';
import { Rupees } from '@/components/investments/parts';
import { MemberScopeSelect, StatusPill, TaxDialog, TaxFrame, tdClass, thClass, useTaxTabs } from '@/components/tax/parts';
import { TaxProfileForm } from '@/components/tax/TaxProfileForm';
import { effectiveAdvancePaid, num, profileKey, summaryKey, useTaxPeople, type TaxSummary } from '@/components/tax/useTaxPeople';
import { taxApi } from '@/api/tax';
import { useFY } from '@/contexts/FYContext';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { formatINRWhole } from '@/lib/indianFormat';
import type { ITR2Summary as ITR2Data, OtherSourceType } from '@/types/tax';
import ScheduleCG from './ScheduleCG';
import ScheduleOS from './ScheduleOS';
import ScheduleHP from './ScheduleHP';
import ScheduleFA from './ScheduleFA';

type Editor = 'salary' | 'cg' | 'os' | 'hp' | 'fa';

const EDITOR_TITLES: Record<Editor, string> = {
  salary: 'Salary and tax paid',
  cg: 'Schedule CG · capital gains',
  os: 'Schedule OS · other sources',
  hp: 'Schedule HP · house property',
  fa: 'Schedule FA · foreign assets',
};

const USAGE: Record<string, string> = { SELF_OCCUPIED: 'Self-occupied', LET_OUT: 'Let out', DEEMED_LET_OUT: 'Deemed let out' };

const OS_LABELS: Record<OtherSourceType, string> = {
  FD_INTEREST: 'FD interest', RD_INTEREST: 'RD interest', SAVINGS_INTEREST: 'Savings interest', DIVIDEND: 'Dividends',
  GIFT: 'Gift', FOREIGN_DIVIDEND: 'Foreign dividends', OTHER: 'Other income',
};

const rupees = (n: number) => `₹${formatINRWhole(n)}`;

/**
 * The ITR-2 summary tab: one person's return at a glance — four totals, then one card
 * per schedule. Each card's Edit opens the schedule's existing add/edit/delete screen
 * (ScheduleCG/OS/HP/FA) in a dialog; those used to be four tabs of their own.
 */
export default function ITR2Summary() {
  const { hidden: amountsHidden } = useHideAmounts();
  const { selectedFY: fy } = useFY();
  const { schedule } = useTaxTabs();
  const { scoped, familyWide } = useTaxPeople();
  const target = scoped?.target;
  const [editing, setEditing] = useState<Editor | null>(null);

  const { data: summary } = useQuery({ queryKey: summaryKey(fy, target), queryFn: () => taxApi.getSummary(fy, target) as Promise<TaxSummary>, enabled: !!scoped });
  const { data: profile } = useQuery({ queryKey: profileKey(fy, target), queryFn: () => taxApi.getProfile(fy, target), enabled: !!scoped });
  const { data: itr2, isLoading } = useQuery({
    queryKey: ['itr2-summary', fy, target],
    queryFn: () => taxApi.getITR2Summary(fy, target) as Promise<ITR2Data>,
    enabled: !!scoped,
  });
  // Same keys as the schedule editors, so an edit in a dialog refreshes these cards.
  const { data: cgEntries = [] } = useQuery({ queryKey: ['cg-entries', fy, target], queryFn: () => taxApi.listCapitalGains(fy, target), enabled: !!scoped });
  const { data: cgSummary } = useQuery({ queryKey: ['cg-summary', fy, target], queryFn: () => taxApi.getCapitalGainsSummary(fy, target), enabled: !!scoped });
  const { data: osEntries = [] } = useQuery({ queryKey: ['os-entries', fy, target], queryFn: () => taxApi.listOtherIncome(fy, target), enabled: !!scoped });
  const { data: faEntries = [] } = useQuery({ queryKey: ['fa-entries', fy, target], queryFn: () => taxApi.listForeignAssets(fy, target), enabled: !!scoped });

  // A link to ?tab=cg (or a schedule picked from Insights) lands on that card.
  useEffect(() => {
    if (!schedule || isLoading) return;
    document.getElementById(`itr2-${schedule}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [schedule, isLoading]);

  const name = scoped?.firstName ?? '';
  const elected = summary && (summary.electedRegime === 'NEW' ? summary.newRegime : summary.oldRegime);
  const regimeWord = summary?.electedRegime === 'NEW' ? 'New' : 'Old';
  const tds = num(profile?.taxPaidTds);
  const advance = effectiveAdvancePaid(summary, profile);
  const selfAssessment = num(profile?.taxPaidSelfAssessment);
  const gross = (summary?.grossSalary ?? 0) + (itr2?.scheduleOS.grossTotal ?? 0)
    + (itr2?.scheduleHP.taxableHPIncome ?? 0) + (itr2?.scheduleCG.totalTaxableGain ?? 0);

  const std = summary
    ? (summary.electedRegime === 'NEW' ? Math.max(summary.grossSalary - summary.newRegime.taxableIncome, 0) : summary.deductions.standardDeduction)
    : 0;
  const otherDeductions = summary && elected ? Math.max(summary.grossSalary - std - elected.taxableIncome, 0) : 0;

  const cgRows = (cgSummary?.entries ?? []).map((e) => ({ ...e, sold: Number(cgEntries.find((c) => c.id === e.id)?.salePrice ?? 0) }));
  const hpProps = itr2?.scheduleHP.properties ?? [];
  const osTotal = osEntries.reduce((s, e) => s + Number(e.amount), 0);
  const osTds = osEntries.reduce((s, e) => s + Number(e.tdsDeducted ?? 0), 0);

  return (
    <TaxFrame
      subtitle={<>Tax Centre · {name} · {fyShortLabel(fy, 'tax year')} · estimates</>}
      title="Tax Centre"
      controls={<>
        <MemberScopeSelect allowEveryone={false} />
        {/* The printout is what the screen shows, so with amounts hidden the CA would get a
            page of dots. Say so rather than print it; showing the amounts is the user's call. */}
        {amountsHidden && (
          <span id="print-needs-amounts" className="text-sm text-muted-foreground">Amounts are hidden. Show them to print.</span>
        )}
        <Button
          className="h-11"
          onClick={() => window.print()}
          disabled={amountsHidden}
          aria-describedby={amountsHidden ? 'print-needs-amounts' : undefined}
        >
          <Printer className="h-4 w-4" aria-hidden="true" /> Print for CA
        </Button>
      </>}
      note={familyWide && <OwnDataNote reason="a tax return is per person" className="print:hidden" />}
    >
      <h2 className="hidden text-xl font-bold print:block">ITR-2 summary · {name} · FY {fy}</h2>
      <div className="sig-bento-strip grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-2 xl:grid-cols-4 xl:gap-0">
        <StatTile label="Gross total income" value={<Rupees amount={gross} />} note="Salary, other sources, property and gains" />
        <StatTile label="Tax on salary" value={<Rupees amount={elected?.tax ?? 0} />} note={`${regimeWord} regime · gains and other income not included`} />
        <StatTile label="Paid so far" value={<Rupees amount={summary?.taxPaid ?? 0} />}
          note={`TDS ${rupees(tds)} + advance ${rupees(advance)}${selfAssessment > 0 ? ` + self-assessment ${rupees(selfAssessment)}` : ''}`} />
        {elected && elected.refund > 0
          ? <StatTile label="Refund due" value={<Rupees amount={elected.refund} />} note="Against the tax on salary" />
          : <StatTile label="Still to pay" value={<Rupees amount={elected?.taxAfterPaid ?? 0} />} note="Against the tax on salary" />}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <ScheduleCard id="salary" title="Salary" onEdit={() => setEditing('salary')} editLabel="Edit salary"
          aside={<StatusPill tone="muted" dot={false}>Form 16 in June</StatusPill>}>
          <Table caption={`${name}'s salary`} head={['Item', 'Amount']} align={['left', 'right']}
            rows={[
              ['Gross salary', <Rupees key="g" amount={summary?.grossSalary ?? 0} />],
              ['Standard deduction', <Rupees key="s" amount={-std} />],
              ...(otherDeductions > 0 ? [['Deductions · old regime', <Rupees key="d" amount={-otherDeductions} />] as ReactNode[]] : []),
            ]}
            foot={['Taxable salary', <Rupees key="t" amount={elected?.taxableIncome ?? 0} />]}
          />
        </ScheduleCard>

        <ScheduleCard id="hp" title="Schedule HP · house property" onEdit={() => setEditing('hp')} editLabel="Edit Schedule HP"
          aside={<Link to="/assets?tab=real-estate" className="text-sm font-semibold text-primary-text hover:underline">Real estate</Link>}
          footnote={summary?.electedRegime === 'NEW' && hpProps.some((p) => p.usage === 'SELF_OCCUPIED' && p.interestOnLoan > 0)
            ? 'Home loan interest on a self-occupied home is not deductible under the new regime.'
            : (itr2?.scheduleHP.hpLossSetOff ?? 0) > 0 ? `Loss set off against other income: ${rupees(itr2!.scheduleHP.hpLossSetOff)}.` : undefined}>
          {hpProps.length === 0
            ? <Empty>No house property recorded for this year.</Empty>
            : <Table caption={`${name}'s house property`} head={['Property', 'Use', 'Taxable']} align={['left', 'left', 'right']}
                rows={hpProps.map((p) => [p.propertyName, USAGE[p.usage] ?? p.usage, <Rupees key={p.id} amount={p.incomeFromHP} />])} />}
        </ScheduleCard>
      </div>

      <ScheduleCard id="cg" title="Schedule CG · capital gains" onEdit={() => setEditing('cg')} editLabel="Edit Schedule CG"
        aside="From sales you recorded"
        footnote={cgRows.length > 0
          ? `Taxable after the Sec 112A exemption on equity gains: ${rupees(itr2?.scheduleCG.totalTaxableGain ?? cgSummary?.totalTaxableGain ?? 0)}. Tax on gains is calculated at the rates shown, apart from salary.`
          : undefined}>
        {cgRows.length === 0
          ? <Empty>No sales recorded for this year.</Empty>
          : <Table caption={`${name}'s capital gains`} head={['Asset', 'Term', 'Sold', 'Gain', 'Rate']} align={['left', 'left', 'right', 'right', 'right']}
              rows={cgRows.map((e) => [e.assetName, e.isLongTerm ? 'Long term' : 'Short term', <Rupees key="s" amount={e.sold} />, <Rupees key="g" amount={e.gain} />, e.taxRate])}
              foot={['Total', '', <Rupees key="s" amount={cgRows.reduce((s, e) => s + e.sold, 0)} />, <Rupees key="g" amount={cgRows.reduce((s, e) => s + e.gain, 0)} />, '']} />}
      </ScheduleCard>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <ScheduleCard id="os" title="Schedule OS · other sources" onEdit={() => setEditing('os')} editLabel="Edit Schedule OS"
          footnote={(itr2?.scheduleOS.deduction80TTA ?? 0) > 0
            ? `80TTA/80TTB takes ${rupees(itr2!.scheduleOS.deduction80TTA)} off savings interest, so ${rupees(itr2!.scheduleOS.taxableTotal)} is taxable.`
            : undefined}>
          {osEntries.length === 0
            ? <Empty>No interest, dividends or other income recorded.</Empty>
            : <Table caption={`${name}'s income from other sources`} head={['Source', 'Income', 'Tax already cut']} align={['left', 'right', 'right']}
                rows={osEntries.map((e) => [
                  e.description ? `${OS_LABELS[e.sourceType] ?? e.sourceType} · ${e.description}` : OS_LABELS[e.sourceType] ?? e.sourceType,
                  <Rupees key="a" amount={Number(e.amount)} />,
                  Number(e.tdsDeducted ?? 0) > 0 ? `${rupees(Number(e.tdsDeducted))} TDS` : '—',
                ])}
                foot={['Total', <Rupees key="a" amount={osTotal} />, <Rupees key="t" amount={osTds} />]} />}
        </ScheduleCard>

        <ScheduleCard id="fa" title="Schedule FA · foreign assets" onEdit={() => setEditing('fa')} editLabel="Edit Schedule FA"
          aside={faEntries.length > 0 && <StatusPill tone="warning">Must file</StatusPill>}
          footnote={faEntries.length > 0 ? 'Reported for the calendar year, January to December, in rupees.' : undefined}>
          {faEntries.length === 0
            ? <Empty>No foreign assets recorded.</Empty>
            : <Table caption={`${name}'s foreign assets`} head={['Asset', 'Peak value', 'Year-end']} align={['left', 'right', 'right']}
                rows={faEntries.map((a) => [
                  `${a.assetDescription} · ${a.country}`,
                  <Rupees key="p" amount={Number(a.peakValueINR)} />,
                  <Rupees key="c" amount={Number(a.closingValueINR)} />,
                ])} />}
        </ScheduleCard>
      </div>

      {editing && (
        <TaxDialog title={EDITOR_TITLES[editing]} subtitle={`${scoped?.isSelf ? 'Yours' : name} · ${fyShortLabel(fy, 'tax year')}`} onClose={() => setEditing(null)}>
          {editing === 'salary' && <TaxProfileForm fy={fy} target={target} />}
          {editing === 'cg' && <ScheduleCG fy={fy} viewUserId={target} />}
          {editing === 'os' && <ScheduleOS fy={fy} viewUserId={target} />}
          {editing === 'hp' && <ScheduleHP fy={fy} viewUserId={target} />}
          {editing === 'fa' && <ScheduleFA fy={fy} viewUserId={target} />}
        </TaxDialog>
      )}
    </TaxFrame>
  );
}

function ScheduleCard({ id, title, aside, onEdit, editLabel, footnote, children }: {
  id: string;
  title: string;
  aside?: ReactNode;
  onEdit: () => void;
  editLabel: string;
  footnote?: string;
  children: ReactNode;
}) {
  return (
    <section id={`itr2-${id}`} data-card="" aria-labelledby={`itr2-${id}-title`} className="min-w-0 scroll-mt-6 rounded-2xl border border-border bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`itr2-${id}-title`} className="card-title">{title}</h2>
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          {aside}
          <Button variant="outline" size="sm" onClick={onEdit} className="print:hidden" aria-label={editLabel}>Edit</Button>
        </div>
      </div>
      <div className="mt-4">{children}</div>
      {footnote && <p className="mt-4 text-sm text-muted-foreground">{footnote}</p>}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl bg-muted/60 p-4 text-sm text-muted-foreground">{children}</p>;
}

function Table({ caption, head, align, rows, foot }: {
  caption: string;
  head: string[];
  align: ('left' | 'right')[];
  rows: ReactNode[][];
  foot?: ReactNode[];
}) {
  const cls = (i: number) => (align[i] === 'right' ? 'text-right' : 'text-left');
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border">
            {head.map((h, i) => <th key={h} scope="col" className={`${thClass} ${cls(i)}`}>{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) => i === 0
                ? <th key={i} scope="row" className={`${tdClass} text-left font-normal`}>{cell}</th>
                : <td key={i} className={`${tdClass} ${cls(i)}`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr className="border-t-2 border-border font-semibold">
              {foot.map((cell, i) => i === 0
                ? <th key={i} scope="row" className={`${tdClass} text-left`}>{cell}</th>
                : <td key={i} className={`${tdClass} ${cls(i)}`}>{cell}</td>)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
