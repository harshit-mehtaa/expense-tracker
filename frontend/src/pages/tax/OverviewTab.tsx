import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Check, Info, ReceiptText } from 'lucide-react';
import { Button, SmallButton } from '@/components/ui/button';
import { CardHead } from '@/components/ui/card';
import { Pill } from '@/components/shared/Pill';
import { KV } from '@/components/shared/SectionHead';
import { EmptyState } from '@/components/shared/EmptyState';
import { FYSelect, fyShortLabel } from '@/components/shared/FYSelect';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { Rupees } from '@/components/investments/parts';
import { Meter, TaxDialog, TaxFrame, useTaxTabs } from '@/components/tax/parts';
import { SummaryStrip } from '@/components/shared/SummaryStrip';
import { TaxProfileForm } from '@/components/tax/TaxProfileForm';
import {
  advanceFor, effectiveAdvancePaid, num, profileKey, summaryKey, useAdvanceDueDates, usePeopleITR2, usePeopleTax, useTaxPeople,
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
  hasSalary: boolean;
  advanceTaxLinked: number;
  advanceTaxManual: number;
}

/** Order cards so whoever owes most leads, then unknown/partial, then paid-on-record, then not-needed. */
const advanceRank = (a: Advance) => (
  a.plan.needed ? a.plan.beyondTds : a.plan.partial ? -1 : a.plan.advancePaid > 0 ? -2 : -3
);

/** "your" for the signed-in user, "Ravi's" for anyone else. */
const possessive = (p: TaxPerson) => (p.isSelf ? 'your' : `${p.firstName}'s`);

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
  const [top] = earners;
  // Everyone with a plan — capital gains, rent, or recorded advance tax alone can mean a card.
  const advances: Advance[] = rows
    .flatMap((r, i) => {
      const a = advanceFor({ fy, today, dueDates, summary: r.summary, profile: r.profile, itr2: itr2[i]?.data });
      return a ? [{ person: r.person, profile: r.profile, ...a }] : [];
    })
    .sort((a, b) => advanceRank(b) - advanceRank(a));
  const [paying, setPaying] = useState<{ advance: Advance; instalment: AdvanceInstalment } | null>(null);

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
    qc.invalidateQueries({ queryKey: ['dashboard'] });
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

  const advanceCard = advances.length > 0 && (
    <div className="space-y-5">
      {advances.map((a) => (
        <AdvanceTaxCard
          key={a.person.id}
          fy={fy}
          advance={a}
          named={advances.length > 1 || !a.person.isSelf}
          pending={markPaid.isPending}
          saving={saveExpected.isPending}
          onMarkPaid={(instalment) => setPaying({ advance: a, instalment })}
          onSaveExpected={(value) => saveExpected.mutate({ person: a.person, value })}
        />
      ))}
    </div>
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
          Salary tax comparison per earner using recorded deductions.
          Estimates for planning; confirm with your CA before filing.
        </p>
      )}
    >
      {isLoading && earners.length === 0 ? (
        <div data-card="" className="rounded-2xl border border-border bg-card p-7 text-sm text-muted-foreground" aria-busy="true">
          Loading tax figures…
        </div>
      ) : !top && isError ? (
        <p role="alert" data-card="" className="rounded-2xl border border-border bg-card p-7 text-sm text-danger-ink">
          Could not load tax figures. Try again.
        </p>
      ) : !top ? (
        <div data-card="" className="rounded-2xl border border-border bg-card">
          <EmptyState
            icon={ReceiptText}
            title={`No salary on record for ${fyShortLabel(fy)}`}
            description={`Add ${scoped && !familyWide ? possessive(scoped) : 'a'} salary and the tax already paid to compare the two regimes.`}
            actionLabel="Add tax profile"
            onAction={() => scoped && setEditing(scoped)}
          />
        </div>
      ) : null}
      {!top && !isLoading && advanceCard}
      {top && (() => {
        const totalGross = earners.reduce((sum, e) => sum + e.summary.grossSalary, 0);
        const totalTax = earners.reduce((sum, e) => sum + (e.summary.electedRegime === 'NEW' ? e.summary.newRegime.tax : e.summary.oldRegime.tax), 0);
        const totalPaid = earners.reduce((sum, e) => sum + num(e.profile?.taxPaidTds) + effectiveAdvancePaid(e.summary, e.profile), 0);
        const balance = totalTax - totalPaid;
        return (
        <>
          <SummaryStrip
            label="Tax overview summary"
            items={[
              { label: 'Annual salary', value: <Rupees amount={totalGross} /> },
              { label: 'Tax liability', value: <Rupees amount={totalTax} /> },
              { label: 'Tax paid (TDS + advance)', value: <Rupees amount={totalPaid} />, tone: totalPaid > 0 ? 'positive' : 'default' },
              {
                label: balance < 0 ? 'Estimated refund' : 'Balance remaining',
                value: <Rupees amount={Math.abs(balance)} />,
                tone: balance <= 0 ? 'positive' : 'critical',
              },
            ]}
          />
          <div className={cn('grid gap-5', earners.length > 1 && 'md:grid-cols-2', earners.length > 2 && 'xl:grid-cols-3')}>
            {earners.map((e) => <RegimeCard key={e.person.id} earner={e} onEdit={() => setEditing(e.person)} />)}
          </div>

          {advanceCard}

          <DeductionsTracking earner={top} fy={fy} />

          {familyWide && nonEarners.length > 0 && (
            <p className="text-sm text-muted-foreground">
              No salary on record for {nonEarners.map((p, i) => (
                <span key={p.id}>
                  {i > 0 && (i === nonEarners.length - 1 ? ' and ' : ', ')}
                  <button type="button" onClick={() => setEditing(p)} className="font-semibold text-primary-text hover:underline" aria-label={`Add ${p.firstName}'s tax profile`}>
                    {p.firstName}
                  </button>
                </span>
              ))} this year.
            </p>
          )}

          <FilingPack earner={top} named={earners.length > 1} itr2={itr2[rows.findIndex((r) => r.person.id === top.person.id)]?.data} />
        </>
        );
      })()}

      {paying && (
        <MarkPaidDialog
          instalment={paying.instalment}
          advance={paying.advance}
          pending={markPaid.isPending}
          onClose={() => setPaying(null)}
          onSave={(amount) => markPaid.mutate({ person: paying.advance.person, total: paying.advance.plan.advancePaid + amount })}
        />
      )}

      {editing && (
        <TaxDialog
          title={editing.isSelf ? 'Your income & tax profile' : `${editing.firstName}'s income & tax profile`}
          subtitle={fyShortLabel(fy, 'Tax year')}
          onClose={() => setEditing(null)}
        >
          <TaxProfileForm fy={fy} target={editing.target} />
        </TaxDialog>
      )}
    </TaxFrame>
  );
}

// ─── Regime cards ─────────────────────────────────────────────────────────────

/** One earner: tax under each regime as bars, what the better one saves, and what is still to pay. */
function RegimeCard({ earner, onEdit }: { earner: Earner; onEdit: () => void }) {
  const { person, summary: s, profile } = earner;
  const diff = Math.round(s.oldRegime.tax - s.newRegime.tax);
  const better: 'OLD' | 'NEW' = diff > 0 ? 'NEW' : diff < 0 ? 'OLD' : s.electedRegime;
  const max = Math.max(s.oldRegime.tax, s.newRegime.tax, 1);
  const tds = num(profile?.taxPaidTds);
  const advancePaid = effectiveAdvancePaid(s, profile);
  // What is owed follows the regime the person files under, as the advance-tax plan does,
  // not the cheaper one: that is only the comparison above.
  const due = Math.max((s.electedRegime === 'NEW' ? s.newRegime.tax : s.oldRegime.tax) - tds - advancePaid, 0);
  return (
    <section data-card="" aria-label={`${person.firstName}: old and new regime`} className="flex min-w-0 flex-col rounded-2xl border border-border bg-card p-5 sm:p-6">
      <div className="flex items-center gap-3">
        <MemberAvatar name={person.name} color={person.colorTag} className="h-9 w-9 text-[12px]" />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-[18px] font-semibold leading-tight">{person.firstName}</h2>
          <p className="text-[12.5px] text-muted-foreground">Salary <Rupees amount={s.grossSalary} /></p>
        </div>
        <Pill tone={diff === 0 ? 'slate' : 'green'}>{diff === 0 ? 'Same either way' : `${better === 'NEW' ? 'New' : 'Old'} regime`}</Pill>
      </div>
      <div className="mt-5 space-y-3">
        {(['NEW', 'OLD'] as const).map((regime) => {
          const tax = regime === 'NEW' ? s.newRegime.tax : s.oldRegime.tax;
          const best = diff !== 0 && regime === better;
          return (
            <div key={regime}>
              <div className="flex justify-between text-[13.5px]">
                <span className={best ? 'font-semibold' : 'text-muted-foreground'}>{regime === 'NEW' ? 'New' : 'Old'} regime</span>
                <Rupees amount={tax} className={best ? 'font-semibold' : 'text-muted-foreground'} />
              </div>
              <Meter value={tax} max={max} fill={best ? 'bg-primary' : 'bg-slate/60'} className="mt-1 h-2.5" />
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-[13.5px]">
        {diff === 0
          ? <>Both regimes cost {person.isSelf ? 'you' : person.firstName} the same this year.</>
          : <>The {better === 'NEW' ? 'new' : 'old'} regime saves <Rupees amount={Math.abs(diff)} className="font-semibold text-success-ink" /> this year, with the deductions on record.</>}
        {diff !== 0 && s.electedRegime !== better && <> {person.isSelf ? 'Your' : `${person.firstName}'s`} profile is set to the {s.electedRegime === 'NEW' ? 'new' : 'old'} regime.</>}
      </p>
      <dl className="mt-4 border-t border-border pt-1">
        <KV k="TDS by employer or bank"><Rupees amount={tds} /></KV>
        <KV k="Advance tax paid"><Rupees amount={advancePaid} /></KV>
        <KV k="Still to pay this FY"><Rupees amount={due} className={due > 0 ? 'text-warning-ink' : undefined} /></KV>
      </dl>
      <button
        type="button"
        onClick={onEdit}
        className="mt-auto self-start pt-3 text-[13px] font-semibold text-primary-text hover:underline"
      >
        Edit {person.isSelf ? 'your' : `${person.firstName}'s`} tax profile
      </button>
    </section>
  );
}

// ─── Advance tax ──────────────────────────────────────────────────────────────

function AdvanceTaxCard({ fy, advance, named, pending, saving, onMarkPaid, onSaveExpected }: {
  fy: string;
  advance: Advance;
  named: boolean;
  pending: boolean;
  saving: boolean;
  onMarkPaid: (inst: AdvanceInstalment) => void;
  onSaveExpected: (value: number | null) => void;
}) {
  const { plan, person, profile, source, otherIncome, hasSalary, advanceTaxLinked } = advance;
  const stored = profile?.estimatedTaxLiability;
  const storedText = stored === null || stored === undefined || stored === '' ? '' : String(Math.round(num(stored)));
  const [expected, setExpected] = useState<string | null>(null);
  const shown = expected ?? storedText;
  const subject = person.isSelf ? 'You have' : `${person.firstName} has`;
  const headingId = `tax-advance-${person.id}`;

  return (
    <section data-card="" aria-labelledby={headingId} className="min-w-0 rounded-2xl border border-border bg-card p-5 sm:p-6">
      <CardHead
        id={headingId}
        title={named ? `${person.firstName}'s advance tax` : 'Advance tax'}
        sub={<>
          {!hasSalary && source === 'salary' && plan.advancePaid > 0 ? (
            <>{rupees(plan.advancePaid)} advance tax on record, with no salary or expected tax entered yet.</>
          ) : (
            <>
              <Rupees amount={plan.beyondTds} /> beyond TDS for the year.{' '}
              {source === 'expected'
                ? `Planned from the ${rupees(num(stored))} expected total tax on ${possessive(person)} profile.`
                : plan.needed
                  ? `Tax on ${possessive(person)} salary not covered by TDS, paid in four instalments.`
                  : plan.partial
                    ? 'Tax on salary alone is under ₹10,000 beyond TDS.'
                    : plan.advancePaid > 0
                      ? `Under ₹10,000 beyond TDS, so no further advance tax is due (${rupees(plan.advancePaid)} on record).`
                      : 'Under ₹10,000 beyond TDS, so no advance tax is due.'}
            </>
          )}
        </>}
      />
      {plan.partial && (
        <p role="status" className="mt-4 flex gap-2.5 rounded-2xl bg-caution/[0.12] p-4 text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-caution-ink" aria-hidden="true" />
          <span>
            {otherIncome.length > 0 ? (
              <>
                <strong>This plan covers salary only.</strong>{' '}
                {subject} {listNames(otherIncome)} this year, which can bring advance tax due. Enter the expected total tax for the year below.
              </>
            ) : (
              <>
                <strong>Expected total tax not entered yet.</strong>{' '}
                {subject} {rupees(plan.advancePaid)} of advance tax on record. Enter the expected total tax for the year below to track quarterly instalments.
              </>
            )}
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
      <ol className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {plan.instalments.map((inst) => {
          const live = inst.status === 'due' || inst.status === 'overdue';
          return (
            <li
              key={inst.key}
              className={cn('flex flex-col rounded-2xl border p-4',
                inst.status === 'paid' ? 'border-success/40 bg-success/[0.08]'
                  : inst.status === 'due' ? 'border-caution/60 bg-caution/10'
                    : inst.status === 'overdue' ? 'border-danger/50 bg-danger/[0.06]' : 'border-border')}
            >
              <p className="text-[12.5px] text-muted-foreground">{inst.key}, by {dayMonth(inst.dueDate)} · {inst.cumulativePct}%</p>
              <p className="mt-1 font-display text-[20px] font-semibold">{plan.needed ? <Rupees amount={inst.amount} /> : '—'}</p>
              <p className={cn('text-[12.5px] font-semibold',
                inst.status === 'paid' ? 'text-success-ink'
                  : inst.status === 'due' ? 'text-caution-ink'
                    : inst.status === 'overdue' ? 'text-danger-ink' : 'font-normal text-muted-foreground')}>
                {inst.status === 'paid' && 'Paid'}
                {inst.status === 'due' && `Due in ${inst.daysLeft} day${inst.daysLeft === 1 ? '' : 's'}`}
                {inst.status === 'overdue' && 'Past due · not marked paid'}
                {inst.status === 'upcoming' && 'Upcoming'}
                {inst.status === 'not-needed' && 'Not needed'}
                {inst.status === 'unknown' && 'Enter the expected tax to plan this'}
              </p>
              {live && (
                <SmallButton
                  className="mt-3 self-start"
                  disabled={pending}
                  onClick={() => onMarkPaid(inst)}
                  aria-label={named
                    ? `Mark ${person.firstName}'s ${dayMonth(inst.dueDate)} instalment paid`
                    : `Mark ${dayMonth(inst.dueDate)} instalment paid`}
                >
                  Mark paid
                </SmallButton>
              )}
            </li>
          );
        })}
      </ol>
      {advanceTaxLinked > 0 && (
        <p className="mt-3 text-[13px] text-muted-foreground">
          {rupees(advanceTaxLinked)} linked from bank transactions for FY {fy}.{' '}
          <Link to={`/transactions?advanceTaxFy=${encodeURIComponent(fy)}`} className="font-semibold text-primary-text hover:underline">
            View linked transactions
          </Link>
        </p>
      )}
      {plan.needed && (
        <p className="mt-3 text-[13px] text-muted-foreground">
          Paying an instalment late adds 1% interest a month under section 234C on the shortfall. Mark paid adds what was paid to the {rupees(plan.advancePaid)} of advance tax already on record for {person.isSelf ? 'you' : person.firstName}.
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
      subtitle={`${dayMonth(instalment.dueDate)} instalment · ${instalment.cumulativePct}% of the year's advance tax`}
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
          Adds to the {rupees(plan.advancePaid)} already on record for {person.isSelf ? 'you' : person.firstName}
          {valid && `, making ${rupees(plan.advancePaid + Math.round(value))}`}.
          {advance.advanceTaxLinked > 0 && ` Includes ${rupees(advance.advanceTaxLinked)} from linked bank transactions. You can also link a debit directly from Transactions.`}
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
    <section data-card="" aria-labelledby="tax-tracking" className="min-w-0 rounded-2xl border border-border bg-card p-5 sm:p-6">
      <CardHead id="tax-tracking" title={`Tracked deductions · ${person.firstName}`} sub="These count only under the old regime" />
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
            <strong>Under the new regime, these do not lower {possessive(person)} tax.</strong>{' '}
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
    <section data-card="" aria-labelledby="tax-pack" className="rounded-2xl border border-border bg-card p-5 sm:p-6">
      <CardHead
        id="tax-pack"
        title={`Filing pack for your CA${named ? ` · ${person.firstName}` : ''}`}
        sub="Available records ready for your CA"
        action={<span className="whitespace-nowrap text-sm text-muted-foreground">{readyCount} of {counted.length} ready</span>}
      />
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
              {it.title}<span className="sr-only">: {PACK_LABEL[it.state]}</span>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{it.note}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
