import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fyShortLabel } from '@/components/shared/FYSelect';
import { CardHead } from '@/components/ui/card';
import { StatusPill, TaxFrame } from '@/components/tax/parts';
import { advanceFor, useAdvanceDueDates, usePeopleITR2, usePeopleTax, useTaxPeople, type TaxSummary } from '@/components/tax/useTaxPeople';
import { useFY } from '@/contexts/FYContext';
import { saveBlob } from '@/lib/download';
import { buildIcs, buildTaxCalendar, type TaxDeadline } from '@/lib/taxCalendar';
import { cn } from '@/lib/utils';

/** YYYY-MM-DD of a local calendar day (toISOString would shift it to UTC). */
/** "AY 2027–28" for FY 2026-27: the year its returns are filed in. */
const assessmentYear = (fy: string) => {
  const start = Number(fy.slice(0, 4)) + 1;
  return `AY ${start}–${String(start + 1).slice(-2)}`;
};

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function StatusFor({ row }: { row: TaxDeadline }) {
  switch (row.status) {
    case 'done': return <StatusPill tone="success">Done</StatusPill>;
    case 'due': return <StatusPill tone="warning">{row.daysLeft === 0 ? 'Due today' : `Due in ${row.daysLeft} day${row.daysLeft === 1 ? '' : 's'}`}</StatusPill>;
    case 'overdue': return <StatusPill tone="danger">Past due</StatusPill>;
    case 'not-needed': return <StatusPill tone="muted" dot={false}>Not needed</StatusPill>;
    case 'past': return <StatusPill tone="muted" dot={false}>Past</StatusPill>;
    default: return <StatusPill tone="primary">Upcoming</StatusPill>;
  }
}

export default function TaxCalendarTab() {
  const { selectedFY: fy } = useFY();
  const { people } = useTaxPeople();
  const { rows: tax, isLoading } = usePeopleTax(people, fy);
  const dueDates = useAdvanceDueDates(fy);
  const today = new Date();

  const itr2 = usePeopleITR2(people, fy);

  const earners = tax.filter((r): r is typeof r & { summary: TaxSummary } => !!r.summary && r.summary.grossSalary > 0);
  // Everyone with a plan, salaried or not: capital gains or rent alone can mean advance tax.
  const advance = tax.flatMap(({ person, summary, profile }, i) => {
    const a = advanceFor({ fy, today, dueDates, summary, profile, itr2: itr2[i]?.data });
    return a ? [{ name: person.firstName, personId: person.id, isSelf: person.isSelf, plan: a.plan }] : [];
  });
  const calendarArgs = {
    fy,
    today,
    advance,
    oldRegimeNames: earners.filter((e) => e.summary.electedRegime === 'OLD').map((e) => (e.person.isSelf ? 'you' : e.person.firstName)),
  };
  const deadlines = buildTaxCalendar(calendarArgs);
  // Only what is still ahead and still needs doing goes into someone's calendar.
  const stillAhead = (d: TaxDeadline) => d.daysLeft >= 0 && d.status !== 'done' && d.status !== 'not-needed';
  const ahead = deadlines.filter(stillAhead);

  const download = () => {
    // Rebuilt for the file, so Hide amounts on screen never writes dots into a calendar.
    const ics = buildIcs(buildTaxCalendar({ ...calendarArgs, forFile: true }).filter(stillAhead), fy);
    saveBlob(new Blob([ics], { type: 'text/calendar;charset=utf-8' }), `tax-calendar-${fy}.ics`);
  };

  return (
    <TaxFrame
      subtitle={`Tax Centre · ${fyShortLabel(fy, 'tax year')}`}
      title="Tax Centre"
      controls={
        <Button variant="outline" className="h-11" onClick={download} disabled={ahead.length === 0 || isLoading || itr2.some((q) => q.isLoading)}>
          <Download className="h-4 w-4" aria-hidden="true" /> Add to my calendar
        </Button>
      }
    >
      <section data-card="" aria-labelledby="tax-calendar" className="rounded-3xl border border-border bg-card p-5 sm:p-6">
        <CardHead id="tax-calendar" title="Tax calendar" sub={`${fyShortLabel(fy)} and filing for ${assessmentYear(fy)}`} />
        <ol aria-label={`Tax deadlines for ${fyShortLabel(fy)}`} className="mt-4 space-y-2">
          {deadlines.map((row) => {
            const live = row.status === 'due' || row.status === 'overdue';
            return (
              <li
                key={row.id}
                className={cn('flex items-center gap-4 rounded-2xl border px-4 py-3',
                  row.status === 'overdue' ? 'border-danger/50 bg-danger/[0.06]' : live ? 'border-caution/60 bg-caution/10' : 'border-border')}
              >
                <div className="w-[92px] shrink-0">
                  <time dateTime={isoDay(row.date)} className="block font-semibold tabular-nums">
                    {row.date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </time>
                  <span className="text-[12px] text-muted-foreground">{row.date.toLocaleDateString('en-IN', { weekday: 'long' })}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{row.title}</p>
                  <p className="text-[12.5px] text-muted-foreground">{row.note}</p>
                </div>
                <div className="shrink-0"><StatusFor row={row} /></div>
              </li>
            );
          })}
        </ol>
      </section>
      <p className="text-xs text-muted-foreground">
        Filing dates are the statutory ones — CBDT sometimes extends them, so check incometax.gov.in before you file.
        Advance tax is marked done from the advance tax recorded on each profile or linked from bank transactions.
      </p>
    </TaxFrame>
  );
}
