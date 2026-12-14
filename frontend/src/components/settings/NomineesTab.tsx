import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { LoadingSpinner } from '@/components/shared/LoadingSpinner';
// A generic modal shell despite its name: Escape, backdrop click, labelled title.
import { Dialog } from '@/components/shared/Dialog';
import { useAuth } from '@/contexts/AuthContext';
import { useViewMember } from '@/contexts/ViewMemberContext';
import { useHideAmounts } from '@/contexts/HideAmountsContext';
import { formatINRShort, formatINRWhole } from '@/lib/indianFormat';
import { formatDate } from '@/lib/dateFormat';
import { cn } from '@/lib/utils';
import {
  clearNomination,
  fetchNominees,
  saveNomination,
  saveWill,
  type LineStatus,
  type NominationInput,
  type NominationStatus,
  type NomineeLine,
  type NomineeSection,
  type NomineesOverview,
  type WillEntry,
} from '@/api/nominees';

const MAX_NOMINEES = 3;

const SECTIONS: { id: NomineeSection; title: string }[] = [
  { id: 'BANK', title: 'Bank & deposits' },
  { id: 'INVESTMENTS', title: 'Investments' },
  { id: 'INSURANCE', title: 'Insurance' },
  { id: 'PROPERTY', title: 'Property & vehicles' },
];

const STATUS_LABEL: Record<LineStatus, string> = {
  SET: 'Set',
  MISSING: 'Missing',
  NEEDS_UPDATE: 'Needs update',
  NOT_APPLICABLE: 'Not applicable',
};
const STATUS_PILL: Record<LineStatus, string> = {
  SET: 'bg-success/[0.11] text-success-ink',
  MISSING: 'bg-danger/[0.11] text-danger-ink',
  NEEDS_UPDATE: 'bg-warning/[0.14] text-warning-ink',
  NOT_APPLICABLE: 'bg-track text-muted-foreground',
};

// ─── Dates and shares ─────────────────────────────────────────────────────────

/** The server keeps these as UTC midnight; read the day itself, so no timezone moves it. */
const dayOf = (iso: string) => iso.slice(0, 10);
const showDay = (iso: string) => formatDate(new Date(`${dayOf(iso)}T00:00:00`));

/** A share as typed ("33.33") to hundredths of a percent, or null when it isn't one. */
function toHundredths(share: string): number | null {
  const s = share.trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}
function fromHundredths(h: number): string {
  return h % 100 === 0 ? String(h / 100) : (h / 100).toFixed(2);
}
/** An even split that still totals exactly 100: the last nominee takes the remainder. */
function evenShares(count: number): string[] {
  const each = Math.floor(10000 / count);
  return Array.from({ length: count }, (_, i) => fromHundredths(i === count - 1 ? 10000 - each * (count - 1) : each));
}
const shareText = (share: string) => `${fromHundredths(toHundredths(share) ?? 0)}%`;

// ─── What a line says ─────────────────────────────────────────────────────────

function nomineeText(line: NomineeLine): string {
  if (line.nominees.length === 0) {
    // A co-owner is told a nominee exists, not who: that is the holder's to share.
    if (!line.canEdit && line.status !== 'MISSING' && line.status !== 'NOT_APPLICABLE') return `Recorded by ${firstName(line.holder.name)}`;
    if (line.status !== 'NOT_APPLICABLE') return '—';
    return line.kind === 'REAL_ESTATE' && line.isDefault ? 'Goes by will or law' : 'No nominee';
  }
  const names = line.nominees.length === 1
    ? `${line.nominees[0].name} · ${shareText(line.nominees[0].sharePercent)}`
    : line.nominees.map((n) => `${n.name} ${shareText(n.sharePercent)}`).join(' · ');
  return line.nominatedOn ? `${names} · set in ${dayOf(line.nominatedOn).slice(0, 4)}` : names;
}

const firstName = (name: string) => name.split(' ')[0];
/** Whole rupees, the sign before the ₹: "-₹1,15,000" for an overdrawn account. Hidden, the sign goes too. */
const rupees = (v: number, hidden: boolean) => `${v < 0 && !hidden ? '-' : ''}₹${formatINRWhole(Math.abs(v))}`;
const worth = (line: NomineeLine) => line.value ?? line.cover ?? 0;

/**
 * Where each kind of holding is fixed. Fixed text, not advice about this family: the app
 * only knows what it has been told.
 */
function adviceFor(line: NomineeLine): string {
  switch (line.holdingType) {
    case 'EPF': return 'Update it on the EPFO member portal, with your UAN.';
    case 'PPF': return 'Fill the nomination form at the bank or post office branch that holds the PPF.';
    case 'NPS': return 'Change it on the NPS portal (Protean or KFintech) with your PRAN.';
    case 'DEMAT':
    case 'STOCKS_INDIA':
      return 'SEBI asks every demat holder to add a nominee or formally opt out. Do it in your broker’s app.';
    case 'MUTUAL_FUNDS':
    case 'MUTUAL_FUND':
    case 'ELSS':
      return 'Add one for every folio on MF Central, or in the app you invest through.';
    case 'FOREIGN_BROKERAGE':
    case 'STOCKS_FOREIGN':
      return 'Without a beneficiary, family may need a foreign court process to receive it. Name one in the broker’s beneficiary form.';
    default: break;
  }
  switch (line.kind) {
    case 'BANK_ACCOUNT':
    case 'FIXED_DEPOSIT':
    case 'RECURRING_DEPOSIT':
      return 'This can be fixed in net banking in a few minutes.';
    case 'INSURANCE_POLICY': return 'Ask the insurer for its nomination change form.';
    case 'GOLD_HOLDING': return 'Through the bank or broker the bonds were bought from.';
    case 'ASSET': return 'Add a nominee to the registration certificate on the Parivahan portal.';
    default: return 'With the bank, fund house or broker that holds it.';
  }
}

// ─── The tab ──────────────────────────────────────────────────────────────────

/**
 * Family settings → Nominees: who receives each holding, and each member's will. What a
 * member sees and may edit is the server's call (their own holdings; `canEdit`); an admin
 * follows the sidebar's "Showing" switch.
 */
export function NomineesTab() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const viewMember = useViewMember();
  const viewUserId = isAdmin ? viewMember?.viewUserId : undefined;
  const [editing, setEditing] = useState<NomineeLine | null>(null);
  const [editingWill, setEditingWill] = useState<WillEntry | null>(null);

  const query = useQuery({
    queryKey: ['nominees', viewUserId ?? null],
    queryFn: () => fetchNominees(viewUserId),
  });

  if (query.isPending) return <div className="py-10"><LoadingSpinner /></div>;
  if (query.isError) {
    return <p role="alert" className="py-10 text-center text-sm text-danger-ink">Couldn’t load nominees. Try again in a moment.</p>;
  }
  const data = query.data;

  return (
    <div className="space-y-5">
      <Tiles data={data} />
      <p className="text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">A nominee receives the money; the will decides who finally keeps it.</span>{' '}
        Keep both up to date. The app only records what you tell it, so check each one against the bank or fund’s own records once a year.
      </p>

      {data.lines.length === 0 ? (
        <div data-card="" className="rounded-3xl border border-border bg-card p-10 text-center">
          <p className="font-medium">Nothing here takes a nominee yet.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Bank accounts, deposits, investments, life cover, property and vehicles are listed here once they are added.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-5">
            {SECTIONS.map((s) => {
              const lines = data.lines.filter((l) => l.section === s.id);
              return lines.length > 0 && <SectionTable key={s.id} title={s.title} lines={lines} onEdit={setEditing} />;
            })}
          </div>
          <div className="min-w-0 space-y-5">
            <FixFirst lines={data.lines} onEdit={setEditing} />
            <Wills wills={data.wills} onEdit={setEditingWill} />
          </div>
        </div>
      )}

      {editing && <EditNomination line={editing} onClose={() => setEditing(null)} />}
      {editingWill && <EditWill will={editingWill} onClose={() => setEditingWill(null)} />}
    </div>
  );
}

function Tiles({ data }: { data: NomineesOverview }) {
  const titleId = useId();
  const { summary, wills } = data;
  const recorded = wills.filter((w) => w.madeOn).length;
  const tile = 'rounded-2xl border border-border bg-card p-4';
  return (
    <section aria-labelledby={titleId} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <h2 id={titleId} className="sr-only">Summary</h2>
      <div data-card="" className={tile}>
        <p className="sub-heading">Covered</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{summary.covered} of {summary.total}</p>
        <p className="text-xs text-muted-foreground">Nominee or beneficiary set</p>
      </div>
      <div data-card="" className={tile}>
        <p className="sub-heading">Missing</p>
        <p className={cn('mt-1 text-2xl font-semibold tabular-nums', summary.missing > 0 && 'text-danger-ink')}>{summary.missing}</p>
        <p className="text-xs text-muted-foreground">
          {summary.missing > 0 ? `Worth ${formatINRShort(summary.missingValue)} together` : 'Every holding has one'}
        </p>
      </div>
      <div data-card="" className={tile}>
        <p className="sub-heading">Needs updating</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{summary.needsUpdate}</p>
        <p className="text-xs text-muted-foreground">{summary.firstNeedsUpdateReason ?? 'Nothing flagged'}</p>
      </div>
      <div data-card="" className={tile}>
        <p className="sub-heading">Will</p>
        <p className="mt-1 text-2xl font-semibold">
          {recorded === 0 ? 'Not recorded' : wills.length === 1 ? 'Recorded' : `${recorded} of ${wills.length}`}
        </p>
        <p className="text-xs text-muted-foreground">
          {wills.length > 1 ? `Recorded for ${recorded} of ${wills.length} members` : 'Property passes by will or law, not nomination'}
        </p>
      </div>
    </section>
  );
}

function SectionTable({ title, lines, onEdit }: { title: string; lines: NomineeLine[]; onEdit: (l: NomineeLine) => void }) {
  const titleId = useId();
  const { hidden } = useHideAmounts();
  return (
    <section data-card="" aria-labelledby={titleId} className="min-w-0 rounded-3xl border border-border bg-card p-5 sm:p-6">
      <h2 id={titleId} className="card-title">
        {title} <span className="ml-1 text-muted-foreground">{lines.length}</span>
      </h2>
      <div className="mt-3 overflow-x-auto">
        <table aria-labelledby={titleId} className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th scope="col" className="py-2 pr-3 text-left font-semibold">Account or policy</th>
              <th scope="col" className="py-2 pr-3 text-left font-semibold">Holder</th>
              <th scope="col" className="py-2 pr-3 text-right font-semibold">Value</th>
              <th scope="col" className="py-2 pr-3 text-left font-semibold">Nominee</th>
              <th scope="col" className="py-2 pr-1 text-left font-semibold">Status</th>
              <th scope="col" className="w-10 py-2"><span className="sr-only">Edit</span></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key} className="border-b border-border align-top last:border-0">
                <td className="py-3 pr-3">
                  <p className="font-medium">{l.label}</p>
                  {(l.detail || l.ownSharePercent !== null) && (
                    <p className="text-xs text-muted-foreground">
                      {[l.detail, l.ownSharePercent !== null ? `Your share ${Math.round(l.ownSharePercent)}%` : null].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </td>
                <td className="py-3 pr-3">
                  <span className="flex items-center gap-2">
                    <MemberAvatar name={l.holder.name} color={l.holder.colorTag} className="h-7 w-7 text-[11px]" />
                    <span>{firstName(l.holder.name)}</span>
                  </span>
                </td>
                <td className="whitespace-nowrap py-3 pr-3 text-right tabular-nums">
                  {l.value !== null ? rupees(l.value, hidden) : l.cover !== null ? `Cover ${formatINRShort(l.cover)}` : '—'}
                </td>
                <td className="py-3 pr-3">{nomineeText(l)}</td>
                <td className="py-3 pr-1">
                  <span className={cn('whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold', STATUS_PILL[l.status])}>
                    {STATUS_LABEL[l.status]}
                  </span>
                </td>
                <td className="py-2 text-right">
                  {l.canEdit && (
                    <Button variant="ghost" size="icon" aria-label={`Edit nominee for ${l.label}`} onClick={() => onEdit(l)}>
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FixFirst({ lines, onEdit }: { lines: NomineeLine[]; onEdit: (l: NomineeLine) => void }) {
  const titleId = useId();
  const due = lines
    .filter((l) => l.status === 'MISSING' || l.status === 'NEEDS_UPDATE')
    .sort((a, b) => worth(b) - worth(a));
  if (due.length === 0) return null;
  return (
    <section data-card="" aria-labelledby={titleId} className="rounded-3xl border border-border bg-card p-5 sm:p-6">
      <h2 id={titleId} className="card-title">Fix these first</h2>
      <ul className="mt-3 space-y-4">
        {due.map((l) => (
          <li key={l.key} className="space-y-1">
            <h3 className="font-semibold">
              {l.status === 'NEEDS_UPDATE' ? `Update the ${l.label} nominee` : `Add a nominee to ${l.label}`}
            </h3>
            <p className="text-sm text-muted-foreground">
              {l.status === 'NEEDS_UPDATE' && l.needsUpdateReason ? `${l.needsUpdateReason}. ` : ''}
              {adviceFor(l)}
            </p>
            {l.canEdit && (
              <button type="button" className="text-sm font-semibold text-primary-text hover:underline" onClick={() => onEdit(l)}>
                Mark as done
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Wills({ wills, onEdit }: { wills: WillEntry[]; onEdit: (w: WillEntry) => void }) {
  const titleId = useId();
  return (
    <section data-card="" aria-labelledby={titleId} className="rounded-3xl border border-border bg-card p-5 sm:p-6">
      <h2 id={titleId} className="card-title">Wills</h2>
      <ul className="mt-3 space-y-3">
        {wills.map((w) => (
          <li key={w.user.id} className="flex items-center gap-3">
            <MemberAvatar name={w.user.name} color={w.user.colorTag} className="h-8 w-8 text-xs" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{w.user.name}</p>
              <p className="text-xs text-muted-foreground">
                {w.madeOn ? [`Made ${showDay(w.madeOn)}`, w.location].filter(Boolean).join(' · ') : 'Not recorded'}
              </p>
            </div>
            {w.canEdit && (
              <Button variant="ghost" size="icon" aria-label={`Edit will for ${w.user.name}`} onClick={() => onEdit(w)}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ─── Dialogs ──────────────────────────────────────────────────────────────────

interface Row { name: string; relation: string; share: string }

const serverMessage = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;

function EditNomination({ line, onClose }: { line: NomineeLine; onClose: () => void }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<NominationStatus>(line.status === 'MISSING' ? 'SET' : line.status);
  const [rows, setRows] = useState<Row[]>(line.nominees.length > 0
    ? line.nominees.map((n) => ({ name: n.name, relation: n.relation ?? '', share: n.sharePercent }))
    : [{ name: '', relation: '', share: '100' }]);
  const [reason, setReason] = useState(line.needsUpdateReason ?? '');
  const [nominatedOn, setNominatedOn] = useState(line.nominatedOn ? dayOf(line.nominatedOn) : '');
  const [error, setError] = useState<string | null>(null);

  const done = () => {
    qc.invalidateQueries({ queryKey: ['nominees'] });
    // An insurance card shows the policy's nominee.
    qc.invalidateQueries({ queryKey: ['insurance'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: (input: NominationInput) => saveNomination(line.kind, line.targetId, input),
    onSuccess: done,
    onError: (err) => setError(serverMessage(err, 'Couldn’t save. Try again.')),
  });
  const clear = useMutation({
    mutationFn: () => clearNomination(line.kind, line.targetId),
    onSuccess: done,
    onError: (err) => setError(serverMessage(err, 'Couldn’t clear it. Try again.')),
  });

  const update = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => setRows((rs) => {
    const shares = evenShares(rs.length + 1);
    return [...rs, { name: '', relation: '', share: '' }].map((r, i) => ({ ...r, share: shares[i] }));
  });
  // An even split stays even; shares the user typed are theirs to fix.
  const remove = (i: number) => setRows((rs) => {
    const even = evenShares(rs.length);
    const wasEven = rs.every((r, j) => toHundredths(r.share) === toHundredths(even[j]));
    const left = rs.filter((_, j) => j !== i);
    if (!wasEven) return left;
    const shares = evenShares(left.length);
    return left.map((r, j) => ({ ...r, share: shares[j] }));
  });

  /** The body to send, or an error to show: checked here so a slip costs no round trip. */
  function build(): NominationInput | string {
    const named = status === 'NOT_APPLICABLE' ? [] : rows.filter((r) => status === 'SET' || r.name.trim() !== '');
    if (status === 'SET' && named.length === 0) return 'Name at least one nominee';
    if (named.some((r) => r.name.trim() === '')) return 'Give each nominee a name';
    if (status === 'NEEDS_UPDATE' && reason.trim() === '') return 'Say why it needs updating';
    if (named.length > 0) {
      const shares = named.map((r) => toHundredths(r.share));
      if (shares.some((s) => s === null || s === 0 || s > 10000)) return 'Give each share as a percentage, like 50 or 33.33';
      const total = shares.reduce<number>((sum, s) => sum + (s ?? 0), 0);
      if (total !== 10000) return `Shares must add up to 100% (they add up to ${fromHundredths(total)}%)`;
    }
    return {
      status,
      nominees: named.map((r) => ({ name: r.name.trim(), relation: r.relation.trim() || null, sharePercent: r.share.trim() })),
      needsUpdateReason: status === 'NEEDS_UPDATE' ? reason.trim() : null,
      nominatedOn: status === 'NOT_APPLICABLE' || nominatedOn === '' ? null : nominatedOn,
    };
  }
  function submit() {
    const body = build();
    if (typeof body === 'string') { setError(body); return; }
    setError(null);
    save.mutate(body);
  }

  const busy = save.isPending || clear.isPending;
  const radio = 'flex cursor-pointer items-start gap-2 rounded-xl border border-border p-3 text-sm has-[:checked]:border-primary';
  return (
    <Dialog title={`Nominee for ${line.label}`} subtitle={[line.detail, line.holder.name].filter(Boolean).join(' · ')} size="md" onClose={onClose}>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-semibold">Status</legend>
        <label className={radio}>
          <input type="radio" name="status" className="mt-0.5 accent-primary" checked={status === 'SET'} onChange={() => setStatus('SET')} />
          Nominee recorded
        </label>
        <label className={radio}>
          <input type="radio" name="status" className="mt-0.5 accent-primary" checked={status === 'NEEDS_UPDATE'} onChange={() => setStatus('NEEDS_UPDATE')} />
          Needs updating
        </label>
        <label className={radio}>
          <input type="radio" name="status" className="mt-0.5 accent-primary" checked={status === 'NOT_APPLICABLE'} onChange={() => setStatus('NOT_APPLICABLE')} />
          <span>
            No nominee
            <span className="block text-xs text-muted-foreground">
              {line.kind === 'REAL_ESTATE' ? 'Goes by will or law' : 'Formally opted out, or none is possible'}
            </span>
          </span>
        </label>
      </fieldset>

      {status !== 'NOT_APPLICABLE' && (
        <div className="space-y-3">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_5rem_auto] items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor={`nominee-${i}-name`} className="text-xs">Name</Label>
                <Input id={`nominee-${i}-name`} aria-label={`Nominee ${i + 1} name`} maxLength={100} value={r.name} onChange={(e) => update(i, { name: e.target.value })} className="h-9 text-sm" />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`nominee-${i}-relation`} className="text-xs">Relation</Label>
                <Input id={`nominee-${i}-relation`} aria-label={`Nominee ${i + 1} relation`} maxLength={50} value={r.relation} onChange={(e) => update(i, { relation: e.target.value })} className="h-9 text-sm" />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`nominee-${i}-share`} className="text-xs">Share %</Label>
                <Input id={`nominee-${i}-share`} aria-label={`Nominee ${i + 1} share %`} inputMode="decimal" value={r.share} onChange={(e) => update(i, { share: e.target.value })} className="h-9 text-sm tabular-nums" />
              </div>
              {rows.length > 1 ? (
                <Button variant="ghost" size="icon" aria-label={`Remove nominee ${i + 1}`} onClick={() => remove(i)}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              ) : <span className="w-10" />}
            </div>
          ))}
          {rows.length < MAX_NOMINEES && (
            <Button variant="outline" size="sm" onClick={add}>
              <Plus className="mr-1 h-4 w-4" aria-hidden="true" /> Add a nominee
            </Button>
          )}
          {status === 'NEEDS_UPDATE' && (
            <div className="space-y-1">
              <Label htmlFor="nominee-reason">Why it needs updating</Label>
              <Input id="nominee-reason" maxLength={300} placeholder="Made before marriage" value={reason} onChange={(e) => setReason(e.target.value)} className="h-9 text-sm" />
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="nominee-date">Nominated on</Label>
            <Input id="nominee-date" type="date" value={nominatedOn} onChange={(e) => setNominatedOn(e.target.value)} className="h-9 w-44 text-sm" />
          </div>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {!line.isDefault && (
          <Button variant="ghost" className="mr-auto text-danger-ink" disabled={busy} onClick={() => clear.mutate()}>
            {line.kind === 'REAL_ESTATE' ? 'Clear (back to will or law)' : 'Clear (back to Missing)'}
          </Button>
        )}
        <Button variant="outline" className="ml-auto" onClick={onClose}>Cancel</Button>
        <Button disabled={busy} onClick={submit}>Save</Button>
      </div>
    </Dialog>
  );
}

function EditWill({ will, onClose }: { will: WillEntry; onClose: () => void }) {
  const qc = useQueryClient();
  const [madeOn, setMadeOn] = useState(will.madeOn ? dayOf(will.madeOn) : '');
  const [location, setLocation] = useState(will.location ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => saveWill(will.user.id, { madeOn: madeOn || null, location: location.trim() || null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['nominees'] }); onClose(); },
    onError: (err) => setError(serverMessage(err, 'Couldn’t save. Try again.')),
  });
  return (
    <Dialog title={`Will · ${will.user.name}`} subtitle="When it was made and where the original is kept. Leave both empty if there is none." size="md" onClose={onClose}>
      <div className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="will-date">Made on</Label>
          <Input id="will-date" type="date" value={madeOn} onChange={(e) => setMadeOn(e.target.value)} className="h-9 w-44 text-sm" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="will-location">Where it is kept</Label>
          <Input id="will-location" maxLength={200} value={location} onChange={(e) => setLocation(e.target.value)} className="h-9 text-sm" />
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-danger-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={save.isPending} onClick={() => save.mutate()}>Save</Button>
      </div>
    </Dialog>
  );
}
