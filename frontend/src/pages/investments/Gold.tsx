import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, type UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Coins, Plus, SquarePen, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { StatTile } from '@/components/shared/StatTile';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { investmentsApi, PER_GRAM_GOLD_TYPES, type GoldHolding } from '@/api/investments';
import { CHIP_COLOR_FALLBACK, GOLD_TYPE_COLORS } from '@/lib/chipColors';
import { formatDate } from '@/lib/dateFormat';
import { cn } from '@/lib/utils';
import { MixDonut } from '@/components/investments/MixDonut';
import { RecordSaleDialog } from '@/components/investments/RecordSaleDialog';
import { Rupees, SectionCard, compactRupees, TypePill, dayMonth, firstName, gainTone, monthYear, signedPct } from '@/components/investments/parts';
import { invalidateNetWorth } from '@/lib/queryInvalidation';

/** Full names, for the add/edit form and the sale dialog. */
const GOLD_TYPES: Record<string, string> = {
  PHYSICAL: 'Physical Gold', SGB: 'Sovereign Gold Bond', GOLD_ETF: 'Gold ETF', DIGITAL: 'Digital Gold',
};
/** Short names, for the Kind pill and the BY KIND legend. */
const GOLD_KIND: Record<string, string> = {
  PHYSICAL: 'Physical', SGB: 'SGB', GOLD_ETF: 'Gold ETF', DIGITAL: 'Digital',
};
const KIND_ORDER = ['PHYSICAL', 'SGB', 'GOLD_ETF', 'DIGITAL'] as const;
const KIND_COLOR: Record<string, string> = {
  PHYSICAL: 'hsl(var(--caution))', SGB: 'hsl(var(--warning))', GOLD_ETF: 'hsl(var(--pink))', DIGITAL: 'hsl(var(--violet))',
};
/** Icon tile tint per kind, matching the donut. */
const KIND_TILE: Record<string, string> = {
  PHYSICAL: 'bg-caution/[0.15] text-caution-ink', SGB: 'bg-warning/[0.14] text-warning-ink',
  GOLD_ETF: 'bg-pink/[0.12] text-pink-ink', DIGITAL: 'bg-violet/[0.12] text-violet-ink',
};

/**
 * SGBs pay a fixed 2.5% a year on the issue price, whatever gold does. The issue price
 * isn't stored, so the purchase price stands in for it — exact for bonds bought at
 * issue, an approximation for ones bought on the exchange.
 */
const SGB_INTEREST_RATE = 0.025;

const goldSchema = z.object({
  type: z.string(),
  description: z.string().optional(),
  quantityGrams: z.coerce.number().positive(),
  purchasePricePerGram: z.coerce.number().positive(),
  currentPricePerGram: z.coerce.number().positive(),
  purchaseDate: z.string(),
  notes: z.string().optional(),
});

type GoldForm = z.infer<typeof goldSchema>;

const valueOf = (h: GoldHolding) => h.quantityGrams * h.currentPricePerGram;
const paidOf = (h: GoldHolding) => h.quantityGrams * h.purchasePricePerGram;

/** "152.8 g" for gold by weight, "82 units" for an ETF. */
function quantityLabel(h: Pick<GoldHolding, 'type' | 'quantityGrams'>): string {
  const n = Number(h.quantityGrams.toFixed(3));
  if (h.type === 'GOLD_ETF') return `${n.toLocaleString('en-IN')} unit${n === 1 ? '' : 's'}`;
  return `${n.toLocaleString('en-IN')} g`;
}

/** "240 g + 82 ETF units", leaving out whichever side is empty. */
function quantityTotal(holdings: GoldHolding[], etfWord = 'ETF units'): string {
  const grams = holdings.filter((h) => h.type !== 'GOLD_ETF').reduce((s, h) => s + h.quantityGrams, 0);
  const units = holdings.filter((h) => h.type === 'GOLD_ETF').reduce((s, h) => s + h.quantityGrams, 0);
  const parts = [];
  if (grams > 0 || units === 0) parts.push(`${Number(grams.toFixed(3)).toLocaleString('en-IN')} g`);
  if (units > 0) parts.push(`${Number(units.toFixed(3)).toLocaleString('en-IN')} ${etfWord}`);
  return parts.join(' + ');
}

// No standalone route renders this without a parent any more (App.tsx redirects
// /gold -> /assets?tab=gold). AssetsPage passes viewUserId from the sidebar's Showing
// switch (useMemberSelector), and its tab bar as `tabs`, which sits under this header.
export default function GoldPage({ viewUserId, tabs }: { viewUserId?: string; tabs?: ReactNode }) {
  const qc = useQueryClient();
  const [showGoldForm, setShowGoldForm] = useState(false);
  const [editingGoldHolding, setEditingGoldHolding] = useState<GoldHolding | null>(null);
  // undefined: closed. '': opened from the header (pick the holding). An id: from a row.
  const [saleKey, setSaleKey] = useState<string | undefined>(undefined);
  const [newPrice, setNewPrice] = useState('');
  const { toast } = useToast();

  const { user } = useAuth();
  const { members } = useMemberSelector();
  const isAdmin = user?.role === 'ADMIN';
  const isViewingFamilyWide = isAdmin && !viewUserId;

  const { data: goldData } = useQuery({
    queryKey: ['gold', viewUserId],
    queryFn: () => investmentsApi.getGold(viewUserId ? { targetUserId: viewUserId } : undefined),
  });

  const goldForm = useForm<GoldForm>({ resolver: zodResolver(goldSchema), defaultValues: { type: 'PHYSICAL' } });
  const editGoldForm = useForm<GoldForm>({ resolver: zodResolver(goldSchema) });

  // Gold is part of net worth, so every change to it must reach Home and Reports too.
  const invalidateGold = () => { qc.invalidateQueries({ queryKey: ['gold'] }); invalidateNetWorth(qc); };

  const createGoldMutation = useMutation({
    mutationFn: (data: GoldForm) => investmentsApi.createGold(data, viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: () => { invalidateGold(); setShowGoldForm(false); goldForm.reset(); },
  });

  const deleteGoldMutation = useMutation({
    mutationFn: investmentsApi.deleteGold,
    onSuccess: () => invalidateGold(),
  });

  // Kept alongside delete, deliberately — they mean different things. Delete is "this
  // holding shouldn't exist" (a mistake); Sell is "I actually owned this and got rid of
  // it" (a real event worth keeping a record of).
  const sellGoldMutation = useMutation({
    mutationFn: ({ id, salePrice, date }: { id: string; salePrice: number; date: string }) =>
      investmentsApi.sellGold(id, { salePrice, date }),
    onSuccess: () => {
      invalidateGold();
      // recordGoldHoldingSale mirrors soldAt onto a linked Asset too (if this holding
      // was ever manually linked as loan collateral) — must stop looking available.
      qc.invalidateQueries({ queryKey: ['assets'] });
      setSaleKey(undefined);
      toast({ title: 'Sale recorded', variant: 'success' });
    },
    onError: (err: any) => {
      toast({ title: err?.response?.data?.message ?? 'Failed to record sale', variant: 'error' });
    },
  });

  const setPriceMutation = useMutation({
    mutationFn: (price: number) => investmentsApi.setGoldPrice(price, viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: (result) => {
      invalidateGold();
      setNewPrice('');
      toast({ title: `Price updated on ${result.updatedCount} holding${result.updatedCount === 1 ? '' : 's'}`, variant: 'success' });
    },
    onError: (err: any) => toast({ title: err?.response?.data?.message ?? 'Failed to update the price', variant: 'error' }),
  });

  const updateGoldMutation = useMutation({
    mutationFn: (data: GoldForm & { id: string }) => {
      const { id, ...rest } = data;
      return investmentsApi.updateGold(id, rest);
    },
    onSuccess: () => { invalidateGold(); setEditingGoldHolding(null); editGoldForm.reset(); },
  });

  const openEditModal = (h: GoldHolding) => {
    setEditingGoldHolding(h);
    editGoldForm.reset({
      type: h.type,
      quantityGrams: h.quantityGrams,
      purchasePricePerGram: h.purchasePricePerGram,
      currentPricePerGram: h.currentPricePerGram,
      purchaseDate: h.purchaseDate.slice(0, 10),
      description: h.description ?? '',
      notes: h.notes ?? '',
    });
  };

  const closeEditModal = () => {
    setEditingGoldHolding(null);
    editGoldForm.reset();
    updateGoldMutation.reset();
  };

  const gold = goldData?.holdings ?? [];
  // Totals are recomputed from unsold holdings here rather than read from the API's
  // summary, which still counts sold holdings at today's price.
  const held = gold.filter((h) => !h.soldAt);
  const totalValue = held.reduce((s, h) => s + valueOf(h), 0);
  const totalPaid = held.reduce((s, h) => s + paidOf(h), 0);
  const totalGain = totalValue - totalPaid;
  const sgbInterest = held.filter((h) => h.type === 'SGB').reduce((s, h) => s + paidOf(h) * SGB_INTEREST_RATE, 0);
  const holdsSgb = held.some((h) => h.type === 'SGB');

  // The price the page shows is the one most recently written to a per-gram holding;
  // after an Update every one of them carries it.
  const perGram = held.filter((h) => PER_GRAM_GOLD_TYPES.has(h.type));
  const latest = [...perGram].sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];
  // Each member sets the price for their own gold, so only the same owner's holdings can be
  // "on another price"; across the family the headline is just the most recent one set.
  const otherPriced = latest
    ? perGram.filter((h) => h.userId === latest.userId && h.currentPricePerGram !== latest.currentPricePerGram).length
    : 0;

  const byKind = KIND_ORDER.map((type) => ({
    key: type,
    label: GOLD_KIND[type],
    value: held.filter((h) => h.type === type).reduce((s, h) => s + valueOf(h), 0),
    color: KIND_COLOR[type],
  }));

  // Family-wide rows carry userName; a member's own view doesn't, so fall back to the
  // member list by id, then to whoever is being viewed.
  const ownerId = (h: GoldHolding) => h.userId ?? viewUserId ?? user?.id;
  const ownerName = (h: GoldHolding) =>
    h.userName || members.find((m) => m.id === ownerId(h))?.name || (ownerId(h) === user?.id ? user?.name : '') || '';
  const ownerColor = (h: GoldHolding) => members.find((m) => m.id === ownerId(h))?.colorTag;
  const holdingName = (h: GoldHolding) => h.description || GOLD_TYPES[h.type] || h.type;

  const saleOptions = held.map((h) => ({ key: h.id, label: holdingName(h), suggestedPrice: valueOf(h) }));

  function submitPrice(e: FormEvent) {
    e.preventDefault();
    const p = Number(newPrice);
    if (p > 0) setPriceMutation.mutate(p);
  }

  function renderActions(h: GoldHolding) {
    const name = holdingName(h);
    return (
      <div className="flex items-center justify-end gap-0.5">
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEditModal(h)} title="Edit holding" aria-label={`Edit ${name}`}>
          <SquarePen className="h-4 w-4" aria-hidden="true" />
        </Button>
        {!h.soldAt && (
          <Button variant="ghost" size="sm" className="h-8 px-2" onClick={() => setSaleKey(h.id)} title="Record sale" aria-label={`Sell ${name}`}>
            Sell
          </Button>
        )}
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => deleteGoldMutation.mutate(h.id)} title="Delete (this shouldn't exist)" aria-label={`Delete ${name}`}>
          <Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  function holdingSubline(h: GoldHolding) {
    return [h.notes, `bought ${monthYear(h.purchaseDate)}`].filter(Boolean).join(' · ');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Assets › Gold · all four kinds in one place"
        title="Gold"
        actions={<>
          <Button variant="outline" className="h-11" onClick={() => setSaleKey('')} disabled={held.length === 0}>Record a sale</Button>
          {!isViewingFamilyWide && (
            <Button className="h-11" onClick={() => setShowGoldForm(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Add gold</Button>
          )}
        </>}
      >
        {tabs}
      </PageHeader>

      {gold.length === 0 ? (
        <div data-card="" className="rounded-3xl border border-border bg-card">
          <EmptyState
            icon={Coins}
            title="No gold holdings added yet"
            description="Physical gold, sovereign gold bonds, gold ETFs and digital gold all live here, valued at one price per gram."
            actionLabel={isViewingFamilyWide ? undefined : 'Add gold'}
            onAction={isViewingFamilyWide ? undefined : () => setShowGoldForm(true)}
          />
        </div>
      ) : (
        <>
          <section data-card="" aria-labelledby="gold-price-title" className="rounded-3xl border border-border bg-card p-5 sm:p-7">
            <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
              <div className="min-w-0">
                <h2 id="gold-price-title" className="eyebrow">Price used for valuation</h2>
                {latest ? (
                  <>
                    <p className="figure mt-1.5 text-[34px] leading-tight">
                      <Rupees amount={latest.currentPricePerGram} /> / g
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {isViewingFamilyWide ? 'The most recent price set in the family' : 'Physical, SGB and digital gold'}
                      {latest.updatedAt && <> · updated {dayMonth(latest.updatedAt)}</>}
                      {otherPriced > 0 && <> · {otherPriced} holding{otherPriced === 1 ? '' : 's'} still on another price</>}
                    </p>
                  </>
                ) : (
                  <p className="mt-1.5 text-sm text-muted-foreground">No physical, SGB or digital gold held, so no per-gram price is in use.</p>
                )}
              </div>
              {perGram.length > 0 && (isViewingFamilyWide ? (
                <p className="max-w-xs text-sm text-muted-foreground">Pick a member under Showing to set the price for their gold.</p>
              ) : (
                <form onSubmit={submitPrice} className="flex w-full gap-2.5 md:w-auto">
                  <div className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-background px-3.5 md:w-52 md:flex-none">
                    <label htmlFor="gold-new-price" className="shrink-0 text-sm text-muted-foreground">New price</label>
                    <span aria-hidden="true" className="text-sm text-muted-foreground">₹</span>
                    <input
                      id="gold-new-price"
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      placeholder="per gram"
                      aria-describedby="gold-price-title"
                      value={newPrice}
                      onChange={(e) => setNewPrice(e.target.value)}
                      className="w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-faint"
                    />
                  </div>
                  <Button type="submit" className="h-11 px-5" disabled={!(Number(newPrice) > 0) || setPriceMutation.isPending}>
                    {setPriceMutation.isPending ? 'Updating…' : 'Update'}
                  </Button>
                </form>
              ))}
            </div>
          </section>

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Total value" dot="bg-caution" value={<Rupees amount={totalValue} />} note={quantityTotal(held)} />
            <StatTile label="You paid" value={<Rupees amount={totalPaid} />} note={`Across ${held.length} purchase${held.length === 1 ? '' : 's'}`} />
            <StatTile
              label="Gain"
              dot={totalGain < 0 ? 'bg-danger' : 'bg-success'}
              value={<Rupees amount={totalGain} signed />}
              note={totalPaid > 0 ? `${signedPct((totalGain / totalPaid) * 100, 0)} overall` : '—'}
            />
            <StatTile
              label="SGB interest this FY"
              dot="bg-violet"
              value={<Rupees amount={sgbInterest} />}
              note={holdsSgb ? '2.5% a year on the issue price' : 'No SGBs held'}
            />
          </div>

          <SectionCard title="Holdings" titleId="gold-holdings-title">
            <div className="mt-4 hidden md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-xs font-semibold text-muted-foreground">
                    <th scope="col" className="py-2.5 pl-3">Holding</th>
                    <th scope="col" className="py-2.5">Kind</th>
                    <th scope="col" className="py-2.5">Owner</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Quantity</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Paid</th>
                    <th scope="col" className="py-2.5 pr-4 text-right">Value</th>
                    <th scope="col" className="py-2.5 pr-3 text-right">Gain</th>
                    <th scope="col" className="w-px py-2.5"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {gold.map((h) => {
                    const sold = !!h.soldAt;
                    const value = sold ? h.salePrice ?? 0 : valueOf(h);
                    const gain = value - paidOf(h);
                    const owner = ownerName(h);
                    return (
                      <tr key={h.id} className={cn('border-b border-border', sold && 'text-muted-foreground')}>
                        <td className="py-3.5 pl-3">
                          <div className="flex items-center gap-3">
                            <span aria-hidden="true" className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', KIND_TILE[h.type] ?? 'bg-muted')}>
                              <Coins className="h-[18px] w-[18px]" />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-foreground">{holdingName(h)}</p>
                              <p className="truncate text-xs text-muted-foreground">{holdingSubline(h)}</p>
                            </div>
                          </div>
                        </td>
                        <td className="py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <TypePill className={GOLD_TYPE_COLORS[h.type] ?? CHIP_COLOR_FALLBACK}>{GOLD_KIND[h.type] ?? h.type}</TypePill>
                            {sold && <span className="rounded-full bg-track px-2 py-0.5 text-xs font-medium text-subtle">Sold {formatDate(h.soldAt)}</span>}
                          </div>
                        </td>
                        <td className="py-3.5">
                          {owner ? (
                            <span className="flex items-center gap-2">
                              <MemberAvatar name={owner} color={ownerColor(h)} />
                              <span className="truncate">{firstName(owner)}</span>
                            </span>
                          ) : '—'}
                        </td>
                        <td className="whitespace-nowrap py-3.5 pr-4 text-right tabular-nums">{quantityLabel(h)}</td>
                        <td className="py-3.5 pr-4 text-right"><Rupees amount={paidOf(h)} /></td>
                        <td className="py-3.5 pr-4 text-right">
                          <Rupees amount={value} className={cn('font-bold', !sold && 'text-foreground')} />
                          {sold && <p className="text-xs">Sale price</p>}
                        </td>
                        <td className="py-3.5 pr-3 text-right"><Rupees amount={gain} signed className={cn('font-bold', gainTone(gain))} /></td>
                        <td className="py-3.5">{renderActions(h)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border font-bold">
                    <th scope="row" className="py-4 pl-3 text-left">Total</th>
                    <td /><td />
                    <td className="py-4 pr-4 text-right">{quantityTotal(held, 'units')}</td>
                    <td className="py-4 pr-4 text-right"><Rupees amount={totalPaid} /></td>
                    <td className="py-4 pr-4 text-right"><Rupees amount={totalValue} /></td>
                    <td className="py-4 pr-3 text-right"><Rupees amount={totalGain} signed className={gainTone(totalGain)} /></td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Phone: the same rows as a list; the table needs more width than a phone has. */}
            <ul className="mt-3 divide-y divide-border md:hidden">
              {gold.map((h) => {
                const sold = !!h.soldAt;
                const value = sold ? h.salePrice ?? 0 : valueOf(h);
                const gain = value - paidOf(h);
                return (
                  <li key={h.id} className={cn('py-3.5', sold && 'text-muted-foreground')}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-foreground">{holdingName(h)}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {GOLD_KIND[h.type] ?? h.type} · {quantityLabel(h)}{ownerName(h) ? ` · ${firstName(ownerName(h))}` : ''}
                          {sold && ` · Sold ${formatDate(h.soldAt)}`}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <Rupees amount={value} className="font-bold" />
                        <p className="text-xs"><Rupees amount={gain} signed className={gainTone(gain)} /></p>
                      </div>
                    </div>
                    <div className="mt-1">{renderActions(h)}</div>
                  </li>
                );
              })}
              <li className="flex justify-between py-3.5 font-bold">
                <span>Total</span>
                <Rupees amount={totalValue} />
              </li>
            </ul>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="By kind" titleId="gold-kind-title">
              <div className="mt-5">
                <MixDonut segments={byKind} center={compactRupees(totalValue)} />
              </div>
            </SectionCard>
            <SectionCard title="Selling gold?" titleId="gold-selling-title">
              {/* Honest about what a sale does here: the capital gain isn't added to
                  Schedule CG automatically, so the card says where to put it. */}
              <p className="mt-4 text-sm leading-relaxed">
                Record a sale and the holding keeps what you paid and when, and stops counting toward
                net worth. The gain isn&apos;t added to your capital gains for you: add it under Capital
                Gains in <Link to="/tax" className="font-semibold text-primary-text hover:underline">Tax Centre</Link>.
              </p>
              <Button variant="outline" className="mt-5 h-11" onClick={() => setSaleKey('')} disabled={held.length === 0}>Record a sale</Button>
            </SectionCard>
          </div>
        </>
      )}

      {saleKey !== undefined && (
        <RecordSaleDialog
          options={saleKey ? saleOptions.filter((o) => o.key === saleKey) : saleOptions}
          initialKey={saleKey || undefined}
          isPending={sellGoldMutation.isPending}
          onConfirm={(id, salePrice, date) => sellGoldMutation.mutate({ id, salePrice, date })}
          onClose={() => setSaleKey(undefined)}
        />
      )}

      {showGoldForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div role="dialog" aria-modal="true" aria-labelledby="gold-add-title" className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-popover">
            <h2 id="gold-add-title" className="mb-4 text-xl font-semibold">Add Gold Holding</h2>
            <form onSubmit={goldForm.handleSubmit((data) => createGoldMutation.mutate(data))} className="space-y-4">
              <GoldFields form={goldForm} idPrefix="gold-add" />
              {createGoldMutation.error && (
                <p className="text-sm text-destructive">
                  {(createGoldMutation.error as any)?.response?.data?.message ?? 'Failed to add gold holding'}
                </p>
              )}
              <div className="flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={() => { setShowGoldForm(false); goldForm.reset(); }}>Cancel</Button>
                <Button type="submit" disabled={createGoldMutation.isPending}>Add Gold</Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingGoldHolding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
          <div role="dialog" aria-modal="true" aria-labelledby="gold-edit-title" className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-popover">
            <h2 id="gold-edit-title" className="mb-4 text-xl font-semibold">Edit Gold Holding</h2>
            <form onSubmit={editGoldForm.handleSubmit((data) => updateGoldMutation.mutate({ id: editingGoldHolding.id, ...data }))} className="space-y-4">
              <GoldFields form={editGoldForm} idPrefix="gold-edit" />
              {updateGoldMutation.error && (
                <p className="text-sm text-destructive">
                  {(updateGoldMutation.error as any)?.response?.data?.message ?? 'Failed to update gold holding'}
                </p>
              )}
              <div className="flex justify-end gap-3">
                <Button type="button" variant="outline" onClick={closeEditModal}>Cancel</Button>
                <Button type="submit" disabled={updateGoldMutation.isPending}>Save Changes</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/** The add and edit forms' fields. Quantity and prices read per unit for an ETF. */
function GoldFields({ form, idPrefix }: { form: UseFormReturn<GoldForm>; idPrefix: string }) {
  const etf = form.watch('type') === 'GOLD_ETF';
  const per = etf ? 'unit' : 'g';
  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="col-span-2 space-y-1">
        <Label htmlFor={`${idPrefix}-type`} required>Type</Label>
        <select id={`${idPrefix}-type`} {...form.register('type')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
          {Object.entries(GOLD_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-qty`} required>{etf ? 'Quantity (units)' : 'Quantity (grams)'}</Label>
        <Input id={`${idPrefix}-qty`} {...form.register('quantityGrams')} type="number" step="0.001" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-buy`} required>Buy Price (₹/{per})</Label>
        <Input id={`${idPrefix}-buy`} {...form.register('purchasePricePerGram')} type="number" step="0.01" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-current`} required>Current Price (₹/{per})</Label>
        <Input id={`${idPrefix}-current`} {...form.register('currentPricePerGram')} type="number" step="0.01" />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-date`} required>Purchase Date</Label>
        <Input id={`${idPrefix}-date`} {...form.register('purchaseDate')} type="date" />
      </div>
      <div className="col-span-2 space-y-1">
        <Label htmlFor={`${idPrefix}-desc`}>Description (optional)</Label>
        <Input id={`${idPrefix}-desc`} {...form.register('description')} placeholder="e.g. Wedding jewellery" />
      </div>
      <div className="col-span-2 space-y-1">
        <Label htmlFor={`${idPrefix}-notes`}>Notes (optional)</Label>
        <Input id={`${idPrefix}-notes`} {...form.register('notes')} placeholder="e.g. 22 carat" />
      </div>
    </div>
  );
}
