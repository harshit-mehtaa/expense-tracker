import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { fyShortLabel } from '@/components/shared/FYSelect';
import { StatusPill, TaxFrame } from '@/components/tax/parts';
import { advanceFor, useAdvanceDueDates, usePeopleITR2, usePeopleTax, useTaxPeople, type TaxSummary } from '@/components/tax/useTaxPeople';
import { useFY } from '@/contexts/FYContext';
import { saveBlob } from '@/lib/download';
import { buildIcs, buildTaxCalendar, groupByMonth, type TaxDeadline } from '@/lib/taxCalendar';
import { cn } from '@/lib/utils';

/** YYYY-MM-DD of a local calendar day (toISOString would shift it to UTC). */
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
  const groups = groupByMonth(deadlines);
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
      <section data-card="" aria-label={`Tax deadlines for ${fyShortLabel(fy)}`} className="rounded-3xl border border-border bg-card p-5 sm:p-7">
        {groups.map((g) => (
          <div key={g.key} className="mb-5 last:mb-0">
            <h2 className="eyebrow border-b border-border pb-3">{g.label}</h2>
            <ul className="divide-y divide-border">
              {g.rows.map((row) => (
                <li
                  key={row.id}
                  className={cn('flex items-center gap-4 py-4 sm:gap-6',
                    (row.status === 'due' || row.status === 'overdue') && '-mx-3 rounded-2xl border-0 bg-warning/[0.1] px-3')}
                >
                  <time dateTime={isoDay(row.date)} className="w-14 shrink-0 font-semibold">
                    {row.date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
                  </time>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{row.title}</p>
                    <p className="text-sm text-muted-foreground">{row.note}</p>
                  </div>
                  <div className="shrink-0"><StatusFor row={row} /></div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
      <p className="text-xs text-muted-foreground">
        Filing dates are the statutory ones — CBDT sometimes extends them, so check incometax.gov.in before you file.
        Advance tax is marked done from the advance tax recorded on each profile.
      </p>
    </TaxFrame>
  );
}
