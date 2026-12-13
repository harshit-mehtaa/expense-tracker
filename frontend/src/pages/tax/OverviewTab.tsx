import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Info, ReceiptText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/EmptyState';
import { FYSelect, fyShortLabel } from '@/components/shared/FYSelect';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { Rupees } from '@/components/investments/parts';
import { Meter, StatusPill, TaxDialog, TaxFrame, useTaxTabs } from '@/components/tax/parts';
import { TaxProfileForm } from '@/components/tax/TaxProfileForm';
import {
  advanceFor, num, profileKey, summaryKey, useAdvanceDueDates, usePeopleITR2, usePeopleTax, useTaxPeople,
  type TaxPerson, type TaxSummary,
} from '@/components/tax/useTaxPeople';
import { taxApi } from '@/api/tax';
import { useFY } from '@/contexts/FYContext';
import { useToast } from '@/contexts/ToastContext';
import { formatINRWhole } from '@/lib/indianFormat';
import { listNames } from '@/lib/taxCalendar';
import {
  DEDUCTION_LIMITS, regimeHeadline, regimeVerdict,
  type AdvanceInstalment, type AdvanceTaxPlan,
} from '@/lib/taxPlanning';
import { cn } from '@/lib/utils';
import type { ITR2Summary as ITR2Data } from '@/types/tax';

const rupees = (n: number) => `₹${formatINRWhole(n)}`;
const dayMonth = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

interface Earner {
  person: TaxPerson;
  summary: TaxSummary;
  profile: Record<string, unknown> | null | undefined;
}

/** One person's advance-tax plan, salaried or not, and what it was planned from. */
interface Advance {
  person: TaxPerson;
  profile: Record<string, unknown> | null | undefined;
  plan: AdvanceTaxPlan;
  source: 'expected' | 'salary';
  otherIncome: string[];
}

/** Who the advance-tax card follows: whoever owes most, then anyone whose plan is unknown. */
const advanceRank = (a: Advance) => (a.plan.needed ? a.plan.beyondTds : a.plan.partial ? -1 : -2);

/** "your" for the signed-in user, "Ravi's" for anyone else. */
const possessive = (p: TaxPerson) => (p.isSelf ? 'your' : `${p.firstName}’s`);

export default function OverviewTab() {
  const { selectedFY: fy } = useFY();
  const { setTab } = useTaxTabs();
  const { people, familyWide, scoped } = useTaxPeople();
  const { rows, isLoading, isError } = usePeopleTax(people, fy);
  const dueDates = useAdvanceDueDates(fy);
  const [editing, setEditing] = useState<TaxPerson | null>(null);
  const qc = useQueryClient();
  const today = new Date();

  const itr2 = usePeopleITR2(people, fy);
  const { toast } = useToast();

  const earners: Earner[] = rows
    .filter((r): r is typeof r & { summary: TaxSummary } => !!r.summary && r.summary.grossSalary > 0)
    .sort((a, b) => b.summary.grossSalary - a.summary.grossSalary);
  const nonEarners = rows.filter((r) => r.summary && r.summary.grossSalary <= 0).map((r) => r.person);
  const [top, ...others] = earners;
  // Everyone with a plan — capital gains or rent alone can mean advance tax.
  const advances: Advance[] = rows.flatMap((r, i) => {
    const a = advanceFor({ fy, today, dueDates, summary: r.summary, profile: r.profile, itr2: itr2[i]?.data });
    return a ? [{ person: r.person, profile: r.profile, ...a }] : [];
  });
  const advance = advances.reduce<Advance | undefined>((best, a) => (!best || advanceRank(a) > advanceRank(best) ? a : best), undefined);
  const [paying, setPaying] = useState<AdvanceInstalment | null>(null);

  const verdict = regimeVerdict(earners.map((e) => ({ oldTax: e.summary.oldRegime.tax, newTax: e.summary.newRegime.tax })));
  const who = earners.length > 1 ? 'your family' : top?.person.isSelf ? 'you' : top?.person.firstName ?? 'you';
  const headline = regimeHeadline(verdict, who);
  const title = headline
    ? <>{headline.before}{headline.amount !== undefined && <span className="text-primary-text">{rupees(headline.amount)}</span>}{headline.after}</>
    : 'Tax Centre';
  const titleLabel = headline ? `${headline.before}${headline.amount !== undefined ? rupees(headline.amount) : ''}${headline.after}` : undefined;

  const invalidate = (person: TaxPerson) => {
    qc.invalidateQueries({ queryKey: summaryKey(fy, person.target) });
    qc.invalidateQueries({ queryKey: profileKey(fy, person.target) });
  };
  const markPaid = useMutation({
    mutationFn: ({ person, total }: { person: TaxPerson; total: number }) =>
      taxApi.saveProfile(fy, { taxPaidAdvance: total }, person.target),
    onSuccess: (_saved, { person }) => {
      invalidate(person);
      setPaying(null);
    },
    onError: () => toast({
      title: 'Advance tax payment not saved',
      description: 'Nothing was recorded. Check the amount and try again.',
      variant: 'error',
    }),
  });
  const saveExpected = useMutation({
    mutationFn: ({ person, value }: { person: TaxPerson; value: number | null }) =>
      taxApi.saveProfile(fy, { estimatedTaxLiability: value }, person.target),
    onSuccess: (_saved, { person }) => invalidate(person),
    onError: () => toast({ title: 'Expected tax not saved', description: 'Try again in a moment.', variant: 'error' }),
  });

  const advanceCard = advance && (
    <AdvanceTaxCard
      advance={advance}
      named={advances.length > 1 || !advance.person.isSelf}
      pending={markPaid.isPending}
      saving={saveExpected.isPending}
      onMarkPaid={setPaying}
      onSaveExpected={(value) => saveExpected.mutate({ person: advance.person, value })}
    />
  );

  return (
    <TaxFrame
      subtitle={`Tax Centre · ${fyShortLabel(fy, 'Tax year')}`}
      title={title}
      titleLabel={titleLabel}
      controls={<>
        <Button variant="outline" className="h-11" onClick={() => setTab('hra')}>HRA calculator</Button>
        <FYSelect prefix="Tax year" />
      </>}
      note={headline && (
        <p className="max-w-2xl text-[15px] text-muted-foreground">
          Tax on salary, compared for each earner, with the old regime counting the deductions on record.
          Estimates for planning — confirm with your CA before you file.
        </p>
      )}
    >
      {isLoading && earners.length === 0 ? (
        <div data-card="" className="rounded-3xl border border-border bg-card p-7 text-sm text-muted-foreground" aria-busy="true">
          Loading tax figures…
        </div>
      ) : !top && isError ? (
        <p role="alert" data-card="" className="rounded-3xl border border-border bg-card p-7 text-sm text-danger-ink">
          Couldn’t load the tax figures. Try again in a moment.
        </p>
      ) : !top ? (
        <div data-card="" className="rounded-3xl border border-border bg-card">
          <EmptyState
            icon={ReceiptText}
            title={`No salary on record for ${fyShortLabel(fy)}`}
            description={`Add ${scoped && !familyWide ? possessive(scoped) : 'a'} salary and the tax already paid to compare the two regimes.`}
            actionLabel="Add tax profile"
            onAction={() => scoped && setEditing(scoped)}
          />
        </div>
      ) : null}
      {!top && !isLoading && advanceCard && <div className="lg:max-w-md">{advanceCard}</div>}
      {top && (
        <>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
            <EarnerCard earner={top} onEdit={() => setEditing(top.person)} />
            {advanceCard}
          </div>

          <div className={cn('grid gap-5', others.length > 0 && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.75fr)]')}>
            {others.length > 0 && (
              <div className="space-y-5">
                {others.map((e) => <EarnerMini key={e.person.id} earner={e} onEdit={() => setEditing(e.person)} />)}
              </div>
            )}
            <DeductionsTracking earner={top} fy={fy} />
          </div>

          {familyWide && nonEarners.length > 0 && (
            <p className="text-sm text-muted-foreground">
              No salary on record for {nonEarners.map((p, i) => (
                <span key={p.id}>
                  {i > 0 && (i === nonEarners.length - 1 ? ' and ' : ', ')}
                  <button type="button" onClick={() => setEditing(p)} className="font-semibold text-primary-text hover:underline" aria-label={`Add ${p.firstName}’s tax profile`}>
                    {p.firstName}
                  </button>
                </span>
              ))} this year.
            </p>
          )}

          <FilingPack earner={top} named={earners.length > 1} itr2={itr2[rows.findIndex((r) => r.person.id === top.person.id)]?.data} />
        </>
      )}

      {paying && advance && (
        <MarkPaidDialog
          instalment={paying}
          advance={advance}
          pending={markPaid.isPending}
          onClose={() => setPaying(null)}
          onSave={(amount) => markPaid.mutate({ person: advance.person, total: advance.plan.advancePaid + amount })}
        />
      )}

      {editing && (
        <TaxDialog
          title={editing.isSelf ? 'Your income & tax profile' : `${editing.firstName}’s income & tax profile`}
          subtitle={fyShortLabel(fy, 'Tax year')}
          onClose={() => setEditing(null)}
        >
          <TaxProfileForm fy={fy} target={editing.target} />
        </TaxDialog>
      )}
    </TaxFrame>
  );
}

// ─── Earner cards ─────────────────────────────────────────────────────────────

function savingPill(s: TaxSummary) {
  const diff = Math.round(s.oldRegime.tax - s.newRegime.tax);
  if (diff === 0) return <StatusPill tone="muted" dot={false}>Same either way</StatusPill>;
  return <StatusPill tone="success" dot={false}>{diff > 0 ? 'New' : 'Old'} regime saves {rupees(Math.abs(diff))}</StatusPill>;
}

function EarnerHeading({ person, summary, aside }: { person: TaxPerson; summary: TaxSummary; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <MemberAvatar name={person.name} color={person.colorTag} className="h-10 w-10 text-[13px]" />
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold leading-tight">{person.firstName}</h2>
          <p className="text-xs text-muted-foreground">Salary <Rupees amount={summary.grossSalary} /></p>
        </div>
      </div>
      {aside}
    </div>
  );
}

function RegimePanel({ regime, summary, recommended }: { regime: 'OLD' | 'NEW'; summary: TaxSummary; recommended: boolean }) {
  const s = summary;
  const r = regime === 'OLD' ? s.oldRegime : s.newRegime;
  const max = Math.max(s.oldRegime.tax, s.newRegime.tax, 1);
  const d = s.deductions;
  const notAllowed = <span className="text-muted-foreground">not allowed</span>;
  const minus = (n: number) => <Rupees amount={-n} />;
  const lines: [string, ReactNode][] = regime === 'OLD'
    ? [
        ['Gross salary', <Rupees key="g" amount={s.grossSalary} />],
        ['Standard deduction', minus(d.standardDeduction)],
        ...(d.hraExempt > 0 ? [['HRA exemption', minus(d.hraExempt)] as [string, ReactNode]] : []),
        ['80C, 80D, NPS', minus(d.s80C + d.s80D + d.nps80Ccd1b)],
        ['Home loan interest', minus(d.section24B)],
        ...(d.s80E + d.s80G + d.other > 0 ? [['Other deductions', minus(d.s80E + d.s80G + d.other)] as [string, ReactNode]] : []),
      ]
    : [
        ['Gross salary', <Rupees key="g" amount={s.grossSalary} />],
        ['Standard deduction', minus(Math.max(s.grossSalary - s.newRegime.taxableIncome, 0))],
        ...(d.hraExempt > 0 ? [['HRA exemption', notAllowed] as [string, ReactNode]] : []),
        ['80C, 80D, NPS', notAllowed],
        ['Home loan interest', notAllowed],
      ];

  return (
    <section
      aria-label={`${regime === 'OLD' ? 'Old' : 'New'} regime${recommended ? ', recommended' : ''}`}
      className={cn('min-w-0 rounded-[20px] border p-5', recommended ? 'border-primary bg-primary/[0.03]' : 'border-transparent bg-muted/60')}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="eyebrow">{regime === 'OLD' ? 'Old' : 'New'} regime</p>
        {recommended && <span className="rounded-md bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-foreground">Recommended</span>}
      </div>
      <p className="mt-1.5 font-display text-[30px] font-bold leading-tight tracking-[-0.02em]"><Rupees amount={r.tax} /></p>
      <Meter value={r.tax} max={max} fill={recommended ? 'bg-primary' : 'bg-muted-foreground/40'} className="mt-3" />
      <dl className="mt-4 space-y-2 text-sm">
        {lines.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right">{value}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t border-border pt-2.5 font-semibold">
          <dt>Taxable income</dt>
          <dd><Rupees amount={r.taxableIncome} /></dd>
        </div>
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Tax + cess</dt>
          <dd><Rupees amount={r.tax} /></dd>
        </div>
      </dl>
    </section>
  );
}

function EarnerCard({ earner, onEdit }: { earner: Earner; onEdit: () => void }) {
  const { person, summary: s } = earner;
  const recommended = s.recommendedRegime;
  const tie = Math.round(s.oldRegime.tax) === Math.round(s.newRegime.tax);
  return (
    <section data-card="" aria-label={`${person.firstName}: old and new regime`} className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7">
      <EarnerHeading person={person} summary={s} aside={savingPill(s)} />
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <RegimePanel regime="OLD" summary={s} recommended={!tie && recommended === 'OLD'} />
        <RegimePanel regime="NEW" summary={s} recommended={!tie && recommended === 'NEW'} />
      </div>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">
          The old regime counts only the deductions on record — room not yet used isn’t assumed.
          {!tie && s.electedRegime !== recommended && <> {person.isSelf ? 'Your' : `${person.firstName}’s`} profile is set to the {s.electedRegime === 'NEW' ? 'new' : 'old'} regime.</>}
        </p>
        <Button variant="outline" size="sm" onClick={onEdit}>Edit tax profile</Button>
      </div>
    </section>
  );
}

function EarnerMini({ earner, onEdit }: { earner: Earner; onEdit: () => void }) {
  const { person, summary: s } = earner;
  const max = Math.max(s.oldRegime.tax, s.newRegime.tax, 1);
  const diff = Math.round(s.oldRegime.tax - s.newRegime.tax);
  return (
    <section data-card="" aria-label={`${person.firstName}: old and new regime`} className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7">
      <EarnerHeading person={person} summary={s} />
      <div className="mt-5 space-y-4 text-sm">
        {(['OLD', 'NEW'] as const).map((regime) => {
          const tax = regime === 'OLD' ? s.oldRegime.tax : s.newRegime.tax;
          return (
            <div key={regime}>
              <div className="flex justify-between"><span>{regime === 'OLD' ? 'Old' : 'New'} regime</span><Rupees amount={tax} className="font-bold" /></div>
              <Meter value={tax} max={max} className="mt-2" fill={s.recommendedRegime === regime && diff !== 0 ? 'bg-primary' : 'bg-muted-foreground/40'} />
            </div>
          );
        })}
      </div>
      <p className="mt-5 rounded-2xl bg-muted/60 p-4 text-sm">
        {diff === 0
          ? <>Both regimes cost {person.firstName} the same this year.</>
          : <>{diff > 0 ? 'New' : 'Old'} regime saves <strong><Rupees amount={Math.abs(diff)} /></strong> for {person.firstName}, with the deductions on record.</>}
      </p>
      <Button variant="link" className="mt-3" onClick={onEdit}>Edit {person.firstName}’s tax profile</Button>
    </section>
  );
}

// ─── Advance tax ──────────────────────────────────────────────────────────────

function InstalmentIcon({ status }: { status: AdvanceInstalment['status'] }) {
  if (status === 'paid') {
    return <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-success text-white" aria-hidden="true"><Check className="h-3 w-3" strokeWidth={3} /></span>;
  }
  return (
    <span
      aria-hidden="true"
      className={cn('h-5 w-5 shrink-0 rounded-full border-2',
        status === 'due' ? 'border-primary' : status === 'overdue' ? 'border-danger' : 'border-border-strong')}
    />
  );
}

function AdvanceTaxCard({ advance, named, pending, saving, onMarkPaid, onSaveExpected }: {
  advance: Advance;
  named: boolean;
  pending: boolean;
  saving: boolean;
  onMarkPaid: (inst: AdvanceInstalment) => void;
  onSaveExpected: (value: number | null) => void;
}) {
  const { plan, person, profile, source, otherIncome } = advance;
  const stored = profile?.estimatedTaxLiability;
  const storedText = stored === null || stored === undefined || stored === '' ? '' : String(Math.round(num(stored)));
  const [expected, setExpected] = useState<string | null>(null);
  const shown = expected ?? storedText;
  const subject = person.isSelf ? 'You have' : `${person.firstName} has`;

  return (
    <section data-card="" aria-labelledby="tax-advance" className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7">
      <h2 id="tax-advance" className="eyebrow">Advance tax{named && ` · ${person.firstName}`}</h2>
      <p className="mt-3 font-display text-[28px] font-bold leading-tight">
        <Rupees amount={plan.beyondTds} /> <span className="font-sans text-base font-normal text-muted-foreground">beyond TDS</span>
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {source === 'expected'
          ? `Planned from the ${rupees(num(stored))} expected total tax on ${possessive(person)} profile.`
          : plan.needed
            ? `Tax on ${possessive(person)} salary that TDS doesn’t cover, paid in four instalments.`
            : plan.partial
              ? 'Tax on salary alone is under ₹10,000 beyond TDS.'
              : 'Under ₹10,000 beyond TDS, so no advance tax is due.'}
      </p>
      {plan.partial && (
        <p role="status" className="mt-4 flex gap-2.5 rounded-2xl bg-caution/[0.12] p-4 text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-caution-ink" aria-hidden="true" />
          <span>
            <strong>This plan covers salary only.</strong>{' '}
            {subject} {listNames(otherIncome)} this year, which can bring advance tax due. Enter the expected total tax for the year below.
          </span>
        </p>
      )}
      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = shown.trim();
          onSaveExpected(trimmed === '' ? null : Number(trimmed));
          setExpected(null);
        }}
      >
        <label className="min-w-0 flex-1 text-xs font-semibold text-muted-foreground">
          Expected total tax this year (₹)
          <input
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            value={shown}
            onChange={(e) => setExpected(e.target.value)}
            placeholder="Salary, gains, interest and rent together"
            className="mt-1 block h-10 w-full rounded-xl border border-input bg-background px-3 text-sm font-normal text-foreground"
          />
        </label>
        <Button type="submit" variant="outline" className="h-10" disabled={saving || shown === storedText || Number(shown) < 0}>
          Save expected tax
        </Button>
      </form>
      <ol className="mt-5 space-y-4">
        {plan.instalments.map((inst) => (
          <li key={inst.key} className="flex gap-3">
            <InstalmentIcon status={inst.status} />
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-3 text-sm font-semibold">
                <span>{dayMonth(inst.dueDate)} · {inst.cumulativePct}%</span>
                {plan.needed && <Rupees amount={inst.amount} />}
              </div>
              <p className={cn('text-xs',
                inst.status === 'due' ? 'font-semibold text-primary-text'
                  : inst.status === 'overdue' ? 'font-semibold text-danger-ink' : 'text-muted-foreground')}>
                {inst.status === 'paid' && 'Paid · covered by the advance tax on record'}
                {inst.status === 'due' && `Due in ${inst.daysLeft} day${inst.daysLeft === 1 ? '' : 's'}`}
                {inst.status === 'overdue' && 'Past due · not marked paid'}
                {inst.status === 'upcoming' && 'Upcoming'}
                {inst.status === 'not-needed' && 'Not needed'}
                {inst.status === 'unknown' && 'Enter the expected tax to plan this'}
              </p>
              {(inst.status === 'due' || inst.status === 'overdue') && (
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-2.5"
                  disabled={pending}
                  onClick={() => onMarkPaid(inst)}
                  aria-label={`Mark ${dayMonth(inst.dueDate)} instalment paid`}
                >
                  Mark paid
                </Button>
              )}
            </div>
          </li>
        ))}
      </ol>
      {plan.needed && (
        <p className="mt-5 text-xs text-muted-foreground">
          Mark paid adds what was paid to the {rupees(plan.advancePaid)} of advance tax already on {possessive(person)} profile.
        </p>
      )}
    </section>
  );
}

/** Asks what was actually paid toward an instalment; it is added to what is on record. */
function MarkPaidDialog({ instalment, advance, pending, onClose, onSave }: {
  instalment: AdvanceInstalment;
  advance: Advance;
  pending: boolean;
  onClose: () => void;
  onSave: (amount: number) => void;
}) {
  const { plan, person } = advance;
  const [amount, setAmount] = useState(String(Math.max(Math.round(instalment.cumulativeAmount - plan.advancePaid), 0)));
  const value = Number(amount);
  const valid = amount.trim() !== '' && Number.isFinite(value) && value > 0;
  return (
    <TaxDialog
      title="Record advance tax paid"
      subtitle={`${dayMonth(instalment.dueDate)} instalment · ${instalment.cumulativePct}% of the year’s advance tax`}
      onClose={onClose}
      className="max-w-md"
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onSave(Math.round(value));
        }}
      >
        <label className="block text-sm font-semibold">
          Amount paid (₹)
          <input
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="mt-1 block h-11 w-full rounded-xl border border-input bg-background px-3 text-base font-normal"
          />
        </label>
        <p className="text-sm text-muted-foreground">
          Adds to the {rupees(plan.advancePaid)} already recorded as advance tax on {possessive(person)} profile
          {valid && `, making ${rupees(plan.advancePaid + Math.round(value))}`}.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={!valid || pending}>Save payment</Button>
        </div>
      </form>
    </TaxDialog>
  );
}

// ─── Deductions you're tracking ───────────────────────────────────────────────

const BREAKDOWN_LABELS: Record<string, string> = {
  epf: 'EPF', ppf: 'PPF', elss: 'ELSS', nps: 'NPS', fdTaxSaver: 'Tax-saver FD', licPremiums: 'Insurance', others: 'Others',
};
const SEGMENT_FILLS = ['bg-primary', 'bg-violet', 'bg-cyan', 'bg-success', 'bg-caution', 'bg-info', 'bg-muted-foreground'];

function DeductionsTracking({ earner, fy }: { earner: Earner; fy: string }) {
  const { person, summary: s } = earner;
  const { data: tracker } = useQuery({
    queryKey: ['tax-80c', fy, person.target],
    queryFn: () => taxApi.get80CTracker(fy, person.target),
  });
  const breakdown = Object.entries((tracker?.breakdown ?? {}) as Record<string, number>).filter(([, v]) => Number(v) > 0);
  // Segments only when the counted 80C is the detected one; a larger manual figure on the
  // profile has no breakdown to draw.
  const detected = tracker ? Math.min(Number(tracker.total ?? 0), DEDUCTION_LIMITS.s80C) : 0;
  const segmented = breakdown.length > 0 && Math.round(detected) === Math.round(s.deductions.s80C);
  const npsLeft = DEDUCTION_LIMITS.s80CCD1B - s.deductions.nps80Ccd1b;

  const items = [
    {
      key: '80C', label: '80C', value: s.deductions.s80C, max: DEDUCTION_LIMITS.s80C,
      segments: segmented ? breakdown.map(([, v], i) => ({ value: Number(v), className: SEGMENT_FILLS[i % SEGMENT_FILLS.length] })) : undefined,
      note: segmented ? breakdown.map(([k, v]) => `${BREAKDOWN_LABELS[k] ?? k} ${rupees(Number(v))}`).join(' · ') : 'As entered on the profile',
    },
    { key: '80D', label: '80D · health cover', value: s.deductions.s80D, max: DEDUCTION_LIMITS.s80D, note: 'Health policies marked for 80D' },
    { key: 'nps', label: '80CCD(1B) · NPS', value: s.deductions.nps80Ccd1b, max: DEDUCTION_LIMITS.s80CCD1B, note: npsLeft <= 0 ? 'Maxed' : `${rupees(npsLeft)} room left` },
    { key: '24b', label: '24(b) · home loan interest', value: s.deductions.section24B, max: DEDUCTION_LIMITS.s24b, note: 'Share of eligible home-loan interest' },
  ];

  return (
    <section data-card="" aria-labelledby="tax-tracking" className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="tax-tracking" className="eyebrow">Deductions you’re tracking · {person.firstName}</h2>
        <span className="text-xs text-muted-foreground">Old regime only</span>
      </div>
      <ul className="mt-5 grid gap-x-7 gap-y-5 sm:grid-cols-2">
        {items.map((it) => (
          <li key={it.key} className="min-w-0">
            <div className="flex flex-wrap justify-between gap-x-3 text-sm">
              <span className="font-semibold">{it.label}</span>
              <span><Rupees amount={it.value} className="font-bold" /> <span className="text-muted-foreground">/ <Rupees amount={it.max} /></span></span>
            </div>
            <Meter value={it.value} max={it.max} segments={it.segments} fill="bg-violet" className="mt-2" />
            <p className="mt-1.5 text-xs text-muted-foreground">{it.note}</p>
          </li>
        ))}
      </ul>
      {s.electedRegime === 'NEW' && (
        <p className="mt-5 flex gap-2.5 rounded-2xl bg-muted/60 p-4 text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" />
          <span>
            <strong>On the new regime, these don’t lower {possessive(person)} tax.</strong>{' '}
            They count only if {person.isSelf ? 'you switch' : `${person.firstName} switches`} to the old regime.
          </span>
        </p>
      )}
    </section>
  );
}

// ─── Filing pack ──────────────────────────────────────────────────────────────

type PackState = 'ready' | 'missing' | 'na' | 'external';

const PACK_LABEL: Record<PackState, string> = {
  ready: 'ready', missing: 'not ready', na: 'not applicable', external: 'tracked outside the app',
};

function FilingPack({ earner, named, itr2 }: { earner: Earner; named: boolean; itr2?: ITR2Data }) {
  const { person, summary: s, profile } = earner;
  const tds = num(profile?.taxPaidTds);
  const osTotal = itr2?.scheduleOS.grossTotal ?? 0;
  const sales = itr2?.scheduleCG.entryCount ?? 0;

  // Only what the app can see is counted. No sales means capital gains doesn't apply;
  // Form 16 and AIS live outside the app, so they are listed but never counted.
  const items: { key: string; title: string; state: PackState; note: string }[] = [
    { key: 'salary', title: 'Salary & TDS', state: s.grossSalary > 0 && tds > 0 ? 'ready' : 'missing', note: tds > 0 ? `TDS ${rupees(tds)} on record` : 'Add the TDS from Form 16' },
    { key: 'os', title: 'Interest & dividends', state: osTotal > 0 ? 'ready' : 'missing', note: osTotal > 0 ? `${rupees(osTotal)} recorded` : 'None recorded yet' },
    { key: 'cg', title: 'Capital gains', state: sales > 0 ? 'ready' : 'na', note: sales > 0 ? `${sales} sale${sales === 1 ? '' : 's'} recorded` : 'No sales recorded' },
    { key: 'form16', title: 'Form 16', state: 'external', note: 'Not tracked here · employers issue it by 15 June' },
    { key: 'ais', title: 'AIS & TIS', state: 'external', note: 'Not tracked here · download from the tax portal' },
  ];
  const counted = items.filter((i) => i.state === 'ready' || i.state === 'missing');
  const readyCount = counted.filter((i) => i.state === 'ready').length;

  return (
    <section data-card="" aria-labelledby="tax-pack" className="rounded-3xl border border-border bg-card p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="tax-pack" className="eyebrow">Filing pack for your CA{named && ` · ${person.firstName}`}</h2>
        <span className="text-sm text-muted-foreground">{readyCount} of {counted.length} ready</span>
      </div>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {items.map((it) => (
          <li
            key={it.key}
            className={cn('rounded-2xl p-4',
              it.state === 'ready' ? 'bg-muted/60'
                : it.state === 'missing' ? 'border border-dashed border-border-strong' : 'border border-border text-muted-foreground')}
          >
            {it.state === 'ready'
              ? <span className="flex h-6 w-6 items-center justify-center rounded-full bg-success text-white" aria-hidden="true"><Check className="h-3.5 w-3.5" strokeWidth={3} /></span>
              : it.state === 'missing'
                ? <span className="block h-6 w-6 rounded-full border-2 border-border-strong" aria-hidden="true" />
                : <span className="flex h-6 w-6 items-center justify-center rounded-full bg-muted text-xs font-bold" aria-hidden="true">–</span>}
            <p className="mt-3 text-sm font-semibold">
              {it.title}<span className="sr-only"> — {PACK_LABEL[it.state]}</span>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{it.note}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
