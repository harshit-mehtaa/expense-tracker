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
import { KV } from '@/components/shared/SectionHead';
import { Rupees, TypePill } from './parts';

/**
 * The right-hand half of each Real estate property card: the Schedule HP working (in
 * place of the mock's rent block, which needs a tenant and lease the app doesn't keep)
 * and what links to the property. RealEstate.tsx draws the left half and every form.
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

interface DocumentRow { id: string; fileName: string }

export function LinkedRecords({ property: p, hp }: { property: RealEstateProperty; hp?: HousePropertyDetail }) {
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
    <div>
      <p className="text-[13px] font-semibold">Linked records</p>
      {rows.length === 0 ? (
        <p className="mt-2 text-[13px] text-muted-foreground">
          No loan, Schedule HP entry or document is linked to {p.propertyName}.
        </p>
      ) : (
        <ul className="mt-1 divide-y divide-border">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-3 py-3">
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
    </div>
  );
}

/**
 * Income from house property the way Schedule HP works it out: rent less municipal tax,
 * less the flat 30% standard deduction on what is left, less home-loan interest. Uses the
 * FY's Schedule HP entry when there is one; otherwise twelve months of the recorded rent,
 * marked as an estimate, since municipal tax and interest are unknown.
 */
export function HpBlock({ property: p, hp }: { property: RealEstateProperty; hp?: HousePropertyDetail }) {
  const fromHp = hp?.grossAnnualRent != null;
  const rent = fromHp ? Number(hp!.grossAnnualRent) : (p.rentalIncomeMonthly ?? 0) * 12;
  const municipal = fromHp ? Number(hp!.municipalTaxesPaid ?? 0) : 0;
  const nav = Math.max(rent - municipal, 0);
  const standard = nav * 0.3;
  const interest = fromHp ? Number(hp!.homeLoanInterest ?? 0) : 0;
  const taxable = nav - standard - interest;
  const rows = [
    { label: 'Rent a year', amount: rent },
    { label: 'Municipal tax', amount: -municipal },
    { label: '30% standard deduction', amount: -standard },
    ...(interest > 0 ? [{ label: 'Home-loan interest', amount: -interest }] : []),
  ];
  const money = (v: number) => `${v < 0 ? '−' : ''}₹${formatINRWhole(Math.abs(v))}`;
  return (
    <section aria-label={`Schedule HP, ${p.propertyName}`} className="rounded-2xl bg-success/10 p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-semibold">{fromHp ? `Schedule HP, FY ${hp!.fyYear}` : 'Rent, estimated'}</p>
        <p className="font-display text-[18px] font-semibold text-success-ink">
          <Rupees amount={p.rentalIncomeMonthly ?? rent / 12} /> a month
        </p>
      </div>
      <dl className="mt-2">
        {rows.map((r) => <KV key={r.label} k={r.label}><span className="tabular-nums">{money(r.amount)}</span></KV>)}
        <KV k="Taxable"><span className="font-semibold tabular-nums">{money(taxable)}</span></KV>
        {p.currentValue > 0 && <KV k="Gross yield">{((rent / p.currentValue) * 100).toFixed(1)}%</KV>}
      </dl>
      <p className="mt-2 text-[12px] text-muted-foreground">
        {fromHp
          ? `From this property's Schedule HP entry for FY ${hp!.fyYear}.`
          : 'Estimated from the monthly rent on this property. Add it under Tax Centre › House Property for municipal tax and loan interest.'}
      </p>
    </section>
  );
}
