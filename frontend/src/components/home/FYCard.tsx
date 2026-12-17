import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { insuranceApi } from '@/api/insurance';
import { advanceFor, useAdvanceDueDates, usePeopleITR2, usePeopleTax, type TaxPerson } from '@/components/tax/useTaxPeople';
import { buildFYTimeline, type FYTimeline, type QuarterStatus, type TimelineOther, type TimelineQuarter } from '@/lib/fyTimeline';
import { formatDate } from '@/lib/dateFormat';
import { relativeDays } from '@/lib/homeMetrics';
import { cn } from '@/lib/utils';
import { Amount, CardLink, HomeCard } from './homeParts';

/** "15/12" of a local date. */
const dm = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

const fyTitle = (fy: string) => {
  const start = Number(fy.slice(0, 4));
  return `FY ${start}–${String(start + 1).slice(-2)}, April to March`;
};

/** What a quarter card says under its amount, and in what colour. */
function quarterNote(q: TimelineQuarter): { text: string; tone: string } {
  switch (q.status) {
    case 'paid': return { text: 'Paid', tone: 'text-success-ink' };
    case 'due': return { text: relativeDays(q.daysLeft), tone: 'text-caution-ink' };
    case 'overdue': return { text: 'Past due', tone: 'text-danger-ink' };
    case 'not-needed': return { text: 'Not needed', tone: 'text-muted-foreground' };
    case 'unknown': return { text: q.daysLeft < 0 ? 'Past' : 'Upcoming', tone: 'text-muted-foreground' };
    default: return { text: 'Upcoming', tone: 'text-muted-foreground' };
  }
}

/** Keeps the phone track's "Today" label from running off either end. */
const TODAY_LABEL_MIN = 0.12;
const TODAY_LABEL_MAX = 0.88;

const QUARTER_BOX: Partial<Record<QuarterStatus, string>> = {
  paid: 'border-success/40 bg-success/[0.08]',
  due: 'border-caution/60 bg-caution/10',
  overdue: 'border-danger/50 bg-danger/[0.06]',
};

/**
 * The year's figures, for the people the page is showing (the Tax Centre's own queries).
 * Home passes `people` and `viewUserId` in rather than this card reading the member list
 * itself: a new reader of a failed member list refetches it on mount, which put Home back
 * in its loader, unmounted this card, and looped.
 */
function useTimeline(fy: string, today: Date, people: TaxPerson[], viewUserId: string | undefined, peopleFailed: boolean) {
  const { rows, isLoading, isError } = usePeopleTax(people, fy);
  const itr2 = usePeopleITR2(people, fy);
  const dueDates = useAdvanceDueDates(fy);
  // The Insurance page's key, so the two share one fetch.
  const { data: policies } = useQuery({
    queryKey: ['insurance', viewUserId],
    queryFn: () => insuranceApi.getAll(viewUserId ? { targetUserId: viewUserId } : undefined),
  });
  const plans = rows.flatMap(({ summary, profile }, i) => {
    const a = advanceFor({ fy, today, dueDates, summary, profile, itr2: itr2[i]?.data });
    return a ? [a.plan] : [];
  });
  const anyOldRegime = rows.some((r) => r.summary && r.summary.grossSalary > 0 && r.summary.electedRegime === 'OLD');
  const timeline = buildFYTimeline({ fy, today, plans, policies: policies ?? [], anyOldRegime, unknownPeople: peopleFailed });
  // No one to count is a failure to read, never "no advance tax".
  return { timeline, taxLoading: isLoading || itr2.some((q) => q.isLoading), taxError: isError || peopleFailed };
}

function AdvanceLine({ t, loading, error }: { t: FYTimeline; loading: boolean; error: boolean }) {
  const a = t.advance;
  let body;
  if (error) body = <>Advance tax could not be loaded.</>;
  else if (loading) body = <>Advance tax: working it out…</>;
  else if (a.state === 'not-needed') {
    body = a.paid > 0
      ? (
        <>
          Advance tax: <Amount v={a.paid} className="font-semibold text-foreground" /> paid on record (tax beyond TDS is under ₹10,000).
        </>
      )
      : <>No advance tax this year: tax beyond TDS is under ₹10,000.</>;
  } else if (a.state === 'unknown') {
    body = a.paid > 0
      ? (
        <>
          Advance tax: <Amount v={a.paid} className="font-semibold text-foreground" /> paid on record. Enter the expected tax in the Tax Centre to track quarterly instalments.
        </>
      )
      : <>Advance tax: the plan covers salary only. Enter the expected tax in the Tax Centre.</>;
  } else {
    body = (
      <>
        Advance tax: <Amount v={a.paid} className="font-semibold text-foreground" /> paid of{' '}
        <Amount v={a.total} className="font-semibold text-foreground" /> for the year{a.partial ? ', salary only so far' : ''}
        {a.otherPaid > 0 && <> · plus <Amount v={a.otherPaid} className="font-semibold text-foreground" /> on record for another member</>}.
      </>
    );
  }
  return <p className="mt-3 text-[13.5px] text-muted-foreground">{body}</p>;
}

/** Partial multi-member coverage label when some (not all) owing members paid a quarter. */
function partialPaidLabel(q: TimelineQuarter): string | null {
  if (q.status === 'paid') return null;
  if ((q.owingCount ?? 0) > 1 && (q.paidCount ?? 0) > 0 && (q.paidCount ?? 0) < (q.owingCount ?? 0)) {
    return `${q.paidCount} of ${q.owingCount} paid`;
  }
  return null;
}

function QuarterCard({ q, showAmount, row }: { q: TimelineQuarter; showAmount: boolean; row: number }) {
  const note = quarterNote(q);
  const partialPaid = partialPaidLabel(q);
  return (
    <div
      style={{ gridColumn: `${q.col + 1} / span 1`, gridRow: row }}
      className={cn('self-start rounded-xl border px-2.5 py-2', QUARTER_BOX[q.status] ?? 'border-border bg-card')}
    >
      <p className="flex items-baseline justify-between gap-1 text-[12px]">
        <span className="font-semibold tabular-nums" title={formatDate(q.date)}>{dm(q.date)}</span>
        <span className="text-muted-foreground">{q.key}</span>
      </p>
      {showAmount && <p className="mt-0.5 text-[14px] font-semibold"><Amount v={q.amount} /></p>}
      <p className={cn('mt-0.5 inline-flex items-center gap-1 text-[11.5px] font-semibold', note.tone)}>
        {q.status === 'paid' && <Check className="h-3 w-3" strokeWidth={2.6} aria-hidden="true" />}
        {note.text}
      </p>
      {partialPaid && <p className="mt-0.5 text-[11px] font-medium text-success-ink">{partialPaid}</p>}
    </div>
  );
}

function OtherCard({ o, row }: { o: TimelineOther; row: number }) {
  return (
    <div
      style={{ gridColumn: `${o.col + 1} / span ${o.span}`, gridRow: row }}
      className="self-start rounded-xl border border-dashed border-border px-2.5 py-2"
    >
      <p className="text-[12px] font-semibold tabular-nums" title={formatDate(o.date)}>{dm(o.date)}</p>
      <p className="mt-0.5 text-[13px] font-semibold leading-snug">{o.title}</p>
      <p className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">{o.sub}</p>
    </div>
  );
}

/** The bar under the months: the year so far filled, a dot on today. Decoration: the
 *  heading's "Day N of 365" says the same in words. */
function Track({ pos }: { pos: number | null }) {
  return (
    <div className="relative h-3" aria-hidden="true">
      <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-track" />
      {pos !== null && (
        <>
          <div className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-foreground/25" style={{ width: `${pos * 100}%` }} />
          <div
            className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-4 ring-card"
            style={{ left: `${pos * 100}%` }}
          />
        </>
      )}
    </div>
  );
}

export function FYCard({ fy, now, people, viewUserId, peopleFailed = false }: {
  fy: string;
  now: Date;
  /** Whose tax counts: useTaxPeople's list for the member in view, or everyone. */
  people: TaxPerson[];
  viewUserId: string | undefined;
  /** The member list failed, so `people` is not the family. */
  peopleFailed?: boolean;
}) {
  const { timeline: t, taxLoading, taxError } = useTimeline(fy, now, people, viewUserId, peopleFailed);
  const start = Number(fy.slice(0, 4));
  const showQuarters = !taxLoading && !taxError;
  const showAmounts = t.advance.state === 'owed';
  // Without the quarters (loading, or failed) the other dates move up, leaving no gap.
  const othersRow = showQuarters ? 5 : 3;
  const sub = `01/04/${start} to 31/03/${start + 1}.${t.dayOfFY !== null ? ` Day ${t.dayOfFY} of ${t.daysInFY}.` : ''}`;

  // The phone's list: every dated thing, oldest first.
  const listed = [
    ...(showQuarters ? t.advance.quarters.map((q) => ({ key: `adv-${q.key}`, date: q.date, title: `Advance tax ${q.key}`, sub: '', q, o: null })) : []),
    ...t.others.map((o) => ({ key: o.id, date: o.date, title: o.title, sub: o.sub, q: null, o })),
  ].sort((a, b) => a.date.getTime() - b.date.getTime());

  return (
    <HomeCard labelledBy="home-fy" className="xl:col-span-12">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="home-fy" className="font-display text-[18px] font-semibold leading-tight tracking-[-0.01em]">{fyTitle(fy)}</h2>
          <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{sub}</p>
        </div>
        <CardLink to="/tax?tab=calendar">Tax calendar</CardLink>
      </div>
      <AdvanceLine t={t} loading={taxLoading} error={taxError} />

      {/* Phone: a track, then the dates as a list. */}
      <div className="mt-5 md:hidden">
        <Track pos={t.todayPos} />
        <div className="relative mt-1.5 flex h-4 justify-between text-[12px] text-muted-foreground">
          <span>Apr {start}</span>
          {t.todayPos !== null && (
            <span className="absolute -translate-x-1/2 font-semibold text-primary-text" style={{ left: `${Math.min(Math.max(t.todayPos, TODAY_LABEL_MIN), TODAY_LABEL_MAX) * 100}%` }}>Today</span>
          )}
          <span>Mar {start + 1}</span>
        </div>
        <ol className="mt-4 space-y-2">
          {listed.map((e) => {
            const note = e.q ? quarterNote(e.q) : null;
            const partialPaid = e.q ? partialPaidLabel(e.q) : null;
            return (
              <li
                key={e.key}
                className={cn(
                  'flex items-center gap-3 rounded-xl border px-3 py-2.5',
                  e.q ? QUARTER_BOX[e.q.status] ?? 'border-border' : 'border-dashed border-border',
                )}
              >
                <span className="w-11 shrink-0 text-[13px] font-semibold tabular-nums">{dm(e.date)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium">{e.title}</span>
                  {e.q
                    ? showAmounts && (
                      <span className="block truncate text-[12px] text-muted-foreground">
                        <Amount v={e.q.amount} />
                        {partialPaid && <> · <span className="text-success-ink">{partialPaid}</span></>}
                      </span>
                    )
                    : <span className="block truncate text-[12px] text-muted-foreground">{e.sub}</span>}
                </span>
                <span className={cn('shrink-0 text-[12px] font-semibold', note ? note.tone : 'text-muted-foreground')}>
                  {note ? note.text : e.o && e.o.daysLeft < 0 ? 'Past' : e.o ? relativeDays(e.o.daysLeft) : ''}
                </span>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Wider: the twelve months, with each date under its month. */}
      <div className="-mx-5 mt-5 hidden overflow-x-auto px-5 pb-1 sm:-mx-6 sm:px-6 md:block">
        <div className="grid min-w-[860px] grid-cols-12 gap-x-1.5 gap-y-3">
          {t.months.map((m, i) => {
            const cur = m.state === 'current';
            return (
              <div key={`${m.label}-${m.year}`} style={{ gridColumn: i + 1, gridRow: 1 }} className={cn('rounded-xl px-2.5 py-1.5', cur && 'bg-primary/10')} aria-current={cur ? 'date' : undefined}>
                <p className={cn('text-[13.5px] font-semibold', cur ? 'text-primary-text' : m.state === 'past' ? 'text-foreground' : 'text-muted-foreground')}>{m.label}</p>
                <p className={cn('text-[11.5px]', cur ? 'text-primary-text' : 'text-muted-foreground')}>{m.year}</p>
              </div>
            );
          })}
          <div className="col-span-12" style={{ gridRow: 2 }}>
            <Track pos={t.todayPos} />
          </div>

          {showQuarters && (
            <>
              <h3 className="col-span-12 -mb-1 pt-1 text-[12.5px] font-medium text-muted-foreground" style={{ gridRow: 3 }}>Advance tax</h3>
              {t.advance.quarters.map((q) => <QuarterCard key={q.key} q={q} showAmount={showAmounts} row={4} />)}
            </>
          )}

          {t.others.length > 0 && (
            <>
              <h3 className="col-span-12 -mb-1 pt-1 text-[12.5px] font-medium text-muted-foreground" style={{ gridRow: othersRow }}>Other dates</h3>
              {t.others.map((o) => <OtherCard key={o.id} o={o} row={othersRow + 1 + o.lane} />)}
            </>
          )}
        </div>
      </div>
    </HomeCard>
  );
}
