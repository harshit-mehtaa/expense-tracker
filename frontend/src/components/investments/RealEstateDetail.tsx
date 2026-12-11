import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { FileText, Percent, ReceiptText } from 'lucide-react';
import api from '@/lib/api';
import { saveBlob } from '@/lib/download';
import { formatINRWhole } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';
import type { RealEstateProperty } from '@/api/investments';
import type { HousePropertyDetail } from '@/types/tax';
import { Rupees, SectionCard, TypePill, gainTone, monthYear } from './parts';

/**
 * The cards under the Real estate table: the selected property, what links to it, and
 * the rental working for a let-out one. Split from RealEstate.tsx, which keeps the
 * table, the tiles and every form.
 */

/** What the property is used for, only where the data says so: the FY's Schedule HP
 *  entry first, then a recorded monthly rent, then land with neither. Otherwise none. */
export function propertyUse(p: RealEstateProperty, hp?: HousePropertyDetail): string | null {
  if (hp?.usage === 'SELF_OCCUPIED') return 'Self-occupied';
  if (hp?.usage === 'LET_OUT') return 'Let out';
  if (hp?.usage === 'DEEMED_LET_OUT') return 'Deemed let out';
  if ((p.rentalIncomeMonthly ?? 0) > 0) return 'Let out';
  if (p.propertyType === 'LAND' || p.propertyType === 'PLOT') return 'Vacant land';
  return null;
}

export function UsePill({ use }: { use: string }) {
  const letOut = use === 'Let out' || use === 'Deemed let out';
  return (
    <TypePill className={letOut ? 'bg-success/[0.12] text-success-ink' : 'bg-muted text-muted-foreground'}>{use}</TypePill>
  );
}

/** The viewer's own slice of a figure: a member sees their share of a co-owned property. */
export function shareOf(p: RealEstateProperty) {
  return {
    paid: p.purchasePriceShare ?? p.purchasePrice,
    value: p.currentValueShare ?? p.currentValue,
    rentMonthly: p.rentalIncomeMonthlyShare ?? p.rentalIncomeMonthly ?? 0,
  };
}

/**
 * Approved deviation from the mock: there is no value-history chart. Only today's value
 * is stored, so a yearly line would be invented. Two bars, paid and today, say exactly
 * what the data knows.
 */
export function SelectedPropertyCard({ property: p, use }: { property: RealEstateProperty; use: string | null }) {
  const sold = !!p.soldAt;
  const today = sold ? p.salePrice ?? 0 : p.currentValue;
  const gain = today - p.purchasePrice;
  const max = Math.max(p.purchasePrice, today, 1);
  const bars = [
    { label: `Paid · ${monthYear(p.purchaseDate)}`, amount: p.purchasePrice, tone: 'bg-border-strong' },
    { label: sold ? `Sold · ${monthYear(p.soldAt)}` : 'Value today', amount: today, tone: 'bg-primary' },
  ];
  return (
    <SectionCard
      titleId="re-selected-title"
      title={`${p.propertyName} · ${p.location}`}
      aside={use ? <UsePill use={use} /> : undefined}
    >
      <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Rupees amount={today} className="figure text-[34px] leading-none" />
        <span className={cn('text-sm font-semibold', gainTone(gain))}>
          <Rupees amount={gain} signed /> since purchase
        </span>
      </div>
      <div className="mt-6 space-y-4">
        {bars.map((b) => (
          <div key={b.label}>
            <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">{b.label}</span>
              <Rupees amount={b.amount} className="font-semibold" />
            </div>
            <div className="h-3 w-full overflow-hidden rounded-full bg-track">
              <div className={cn('h-3 rounded-full', b.tone)} style={{ width: `${(Math.max(b.amount, 0) / max) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>
      <p className="mt-5 text-xs text-muted-foreground">
        Only today&apos;s value is kept, not a yearly history. Update it whenever you get a valuation or see recent sales nearby.
      </p>
    </SectionCard>
  );
}

interface DocumentRow { id: string; fileName: string }

export function LinkedRecordsCard({ property: p, hp }: { property: RealEstateProperty; hp?: HousePropertyDetail }) {
  const { data: documents = [] } = useQuery({
    queryKey: ['documents', 'RealEstate', p.id],
    queryFn: () => api.get<{ data: DocumentRow[] }>('/documents', { params: { entityType: 'RealEstate', entityId: p.id } })
      .then((r) => r.data.data),
  });

  async function download(doc: DocumentRow) {
    const res = await api.get(`/documents/${doc.id}/download`, { responseType: 'blob' });
    saveBlob(res.data as Blob, doc.fileName);
  }

  const hpRent = hp?.grossAnnualRent != null ? Number(hp.grossAnnualRent) : null;
  const hpUse = hp ? propertyUse(p, hp) : null;
  const rows = [
    p.loan && {
      key: 'loan',
      icon: Percent,
      tone: 'bg-primary/[0.08] text-primary-text',
      title: p.loan.lenderName,
      note: <><Rupees amount={Number(p.loan.outstandingBalance)} /> left</>,
      action: <Link to="/loans" className="text-sm font-semibold text-primary-text hover:underline">Open</Link>,
    },
    hp && {
      key: 'hp',
      icon: ReceiptText,
      tone: 'bg-violet/[0.12] text-violet-ink',
      title: `Schedule HP · FY ${hp.fyYear}`,
      note: <>{hpUse}{hpRent != null && <> · <Rupees amount={hpRent} /> rent a year</>}</>,
      // Tax Centre keeps its tab in local state, so the link lands on the page, not the tab.
      action: <Link to="/tax" className="text-sm font-semibold text-primary-text hover:underline">Open</Link>,
    },
    ...documents.map((doc) => ({
      key: `doc-${doc.id}`,
      icon: FileText,
      tone: 'bg-cyan/[0.12] text-cyan-ink',
      title: doc.fileName,
      note: 'Document',
      action: (
        <button type="button" onClick={() => void download(doc)} className="text-sm font-semibold text-primary-text hover:underline" aria-label={`Open ${doc.fileName}`}>
          Open
        </button>
      ),
    })),
  ].filter(Boolean) as Array<{ key: string; icon: typeof FileText; tone: string; title: string; note: ReactNode; action: ReactNode }>;

  return (
    <SectionCard titleId="re-linked-title" title="Linked records">
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No loan, Schedule HP entry or document is linked to {p.propertyName}.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-border border-t border-border">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-3 py-4">
              <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', r.tone)}>
                <r.icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{r.title}</p>
                <p className="truncate text-xs text-muted-foreground">{r.note}</p>
              </div>
              {r.action}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/**
 * Income from house property the way Schedule HP works it out: rent less municipal tax,
 * less the flat 30% standard deduction on what is left, less home-loan interest. Uses the
 * FY's Schedule HP entry when there is one; otherwise twelve months of the recorded rent,
 * marked as an estimate, since municipal tax and interest are unknown.
 */
export function RentalCard({ property: p, hp }: { property: RealEstateProperty; hp?: HousePropertyDetail }) {
  const fromHp = hp?.grossAnnualRent != null;
  const rent = fromHp ? Number(hp!.grossAnnualRent) : (p.rentalIncomeMonthly ?? 0) * 12;
  const municipal = fromHp ? Number(hp!.municipalTaxesPaid ?? 0) : 0;
  const nav = Math.max(rent - municipal, 0);
  const standard = nav * 0.3;
  const interest = fromHp ? Number(hp!.homeLoanInterest ?? 0) : 0;
  const taxable = nav - standard - interest;
  const cells = [
    { label: 'Rent a year', amount: rent },
    { label: 'Municipal tax', amount: -municipal },
    { label: '30% standard deduction', amount: -standard },
    ...(interest > 0 ? [{ label: 'Home-loan interest', amount: -interest }] : []),
    { label: 'Taxable', amount: taxable },
  ];
  return (
    <SectionCard
      titleId="re-rental-title"
      title={`Rental · ${p.propertyName}`}
      aside={<UsePill use={hp ? propertyUse(p, hp) ?? 'Let out' : 'Let out'} />}
    >
      <div className={cn('mt-5 grid gap-3 sm:grid-cols-2', interest > 0 ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}>
        {cells.map((c) => (
          <div key={c.label} className="rounded-2xl bg-muted/60 px-4 py-3.5">
            <p className="text-xs text-muted-foreground">{c.label}</p>
            <p className="figure mt-1 text-xl tabular-nums">
              {c.amount < 0 ? '−' : ''}₹{formatINRWhole(Math.abs(c.amount))}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        {fromHp
          ? `From this property's Schedule HP entry for FY ${hp!.fyYear}.`
          : 'Estimated from the monthly rent on this property. Add it under Tax Centre › House Property for municipal tax and loan interest.'}
      </p>
    </SectionCard>
  );
}
