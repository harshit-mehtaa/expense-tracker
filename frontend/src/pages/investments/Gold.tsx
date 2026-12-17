import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, type UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Coins, SquarePen, Trash2 } from 'lucide-react';
import { Button, SmallButton } from '@/components/ui/button';
import { Card, CardHead } from '@/components/ui/card';
import { MRow, TableWrap, Td, Th } from '@/components/shared/MRow';
import { Pill } from '@/components/shared/Pill';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/EmptyState';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { investmentsApi, PER_GRAM_GOLD_TYPES, type GoldHolding } from '@/api/investments';
import { CHIP_COLOR_FALLBACK, GOLD_TYPE_COLORS } from '@/lib/chipColors';
import { formatDate } from '@/lib/dateFormat';
import { cn } from '@/lib/utils';
import { RecordSaleDialog, goldSaleOption, goldQuantityLabel as quantityLabel, type SaleOption } from '@/components/investments/RecordSaleDialog';
import { AddAssetDialog } from '@/components/investments/AddAssetDialog';
import { Rupees, TypePill, firstName, gainTone, monthYear, signedPct } from '@/components/investments/parts';
import { invalidateNetWorth, invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { useHoldingDelete } from '@/components/shared/DeleteHoldingDialog';
import { ModalScope } from '@/hooks/useModal';

/** Full names, for the add/edit form and the sale dialog. */
const GOLD_TYPES: Record<string, string> = {
  PHYSICAL: 'Physical Gold', SGB: 'Sovereign Gold Bond', GOLD_ETF: 'Gold ETF', DIGITAL: 'Digital Gold',
};
/** Short names, for the Kind pill and the BY KIND legend. */
const GOLD_KIND: Record<string, string> = {
  PHYSICAL: 'Physical', SGB: 'SGB', GOLD_ETF: 'Gold ETF', DIGITAL: 'Digital',
};
const KIND_ORDER = ['PHYSICAL', 'SGB', 'GOLD_ETF', 'DIGITAL'] as const;
/**
 * SGBs pay a fixed 2.5% a year on the issue price, whatever gold does. The issue price
 * isn't stored, so the purchase price stands in for it — exact for bonds bought at
 * issue, an approximation for ones bought on the exchange.
 */
const SGB_INTEREST_RATE = 0.025;

const goldSchema = z.object({
  type: z.string(),
  description: z.string().optional(),
  quantityGrams: z.coerce.number<number>().positive(),
  purchasePricePerGram: z.coerce.number<number>().positive(),
  currentPricePerGram: z.coerce.number<number>().positive(),
  purchaseDate: z.string(),
  notes: z.string().optional(),
});

type GoldForm = z.infer<typeof goldSchema>;

const valueOf = (h: GoldHolding) => h.quantityGrams * h.currentPricePerGram;
const paidOf = (h: GoldHolding) => h.quantityGrams * h.purchasePricePerGram;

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
  // undefined: closed. An id: the Sell on that row.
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

  const editGoldForm = useForm<GoldForm>({ resolver: zodResolver(goldSchema) });

  // Gold is part of net worth, so every change to it must reach Home and Reports too.
  const invalidateGold = () => { qc.invalidateQueries({ queryKey: ['gold'] }); invalidateNetWorth(qc); };


  const deleteGoldMutation = useMutation({
    mutationFn: investmentsApi.deleteGold,
    // Payments linked to it count as spending again.
    onSuccess: () => {
      invalidateGold();
      invalidateTransactionMutationCaches(qc, { includeAccountsAndLoans: false });
      qc.invalidateQueries({ queryKey: ['recurring-rules'] });
    },
  });
  const goldDelete = useHoldingDelete('GOLD', (id) => deleteGoldMutation.mutate(id));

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

  // Family-wide rows carry userName; a member's own view doesn't, so fall back to the
  // member list by id, then to whoever is being viewed.
  const ownerId = (h: GoldHolding) => h.userId ?? viewUserId ?? user?.id;
  const ownerName = (h: GoldHolding) =>
    h.userName || members.find((m) => m.id === ownerId(h))?.name || (ownerId(h) === user?.id ? user?.name : '') || '';
  const ownerColor = (h: GoldHolding) => members.find((m) => m.id === ownerId(h))?.colorTag;
  const holdingName = (h: GoldHolding) => h.description || GOLD_TYPES[h.type] || h.type;

  const saleOptions: SaleOption[] = held.map((h) => goldSaleOption(h, { key: h.id, label: holdingName(h), owner: firstName(ownerName(h)), value: valueOf(h) }));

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
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => void goldDelete.request(h.id, name)} title="Delete (this shouldn't exist)" aria-label={`Delete ${name}`}>
          <Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  function holdingSubline(h: GoldHolding) {
    return [h.notes, `bought ${monthYear(h.purchaseDate)}`].filter(Boolean).join(' · ');
  }

  const FORM_LABEL: Record<string, string> = {
    PHYSICAL: 'Physical, jewellery and coins', SGB: 'Sovereign Gold Bonds', GOLD_ETF: 'Gold ETF', DIGITAL: 'Digital gold',
  };

  function rowName(h: GoldHolding) {
    return (
      <>
        <p className="font-medium text-foreground">{holdingName(h)}</p>
        <p className="text-[12px] text-muted-foreground">{holdingSubline(h)}</p>
      </>
    );
  }

  return (
    <div className="space-y-5">
      {goldDelete.dialog}
      <PageHeader
        subtitle={held.length > 0 ? `Gold, ${quantityTotal(held)} held` : 'Gold, all four kinds in one place'}
        title="Assets"
        action={!isViewingFamilyWide && <HeaderAction label="Add gold" onClick={() => setShowGoldForm(true)} />}
      >
        {tabs}
      </PageHeader>

      {gold.length === 0 ? (
        <EmptyState
          card
          icon={Coins}
          title="No gold holdings added yet"
          description="Physical gold, sovereign gold bonds, gold ETFs and digital gold all live here, valued at one price per gram."
          actionLabel={isViewingFamilyWide ? undefined : 'Add gold'}
          onAction={isViewingFamilyWide ? undefined : () => setShowGoldForm(true)}
        />
      ) : (
        <>
          <div className="grid gap-5 lg:grid-cols-12">
            <Card role="region" aria-labelledby="gold-price-title" className="p-5 sm:p-6 lg:col-span-5">
              <CardHead
                id="gold-price-title"
                title="Price per gram"
                sub={latest
                  ? <>{isViewingFamilyWide ? 'The most recent price set in the family' : 'Physical, SGB and digital gold'}{latest.updatedAt && <>, updated {formatDate(latest.updatedAt)}</>}</>
                  : 'No physical, SGB or digital gold held, so no per-gram price is in use.'}
              />
              {latest && (
                <p className="mt-4 font-display text-[28px] font-semibold leading-tight">
                  <Rupees amount={latest.currentPricePerGram} /> <span className="text-[15px] font-normal text-muted-foreground">a gram</span>
                </p>
              )}
              {otherPriced > 0 && (
                <p className="mt-1 text-[13px] text-caution-ink">{otherPriced} holding{otherPriced === 1 ? '' : 's'} still on another price</p>
              )}
              {perGram.length > 0 && (isViewingFamilyWide ? (
                <p className="mt-4 text-[13px] text-muted-foreground">Pick a member under Showing to set the price for their gold.</p>
              ) : (
                <form onSubmit={submitPrice} className="mt-4 flex gap-2.5">
                  <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-background px-3.5">
                    <label htmlFor="gold-new-price" className="shrink-0 text-[13px] text-muted-foreground">New price</label>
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
                  <SmallButton type="submit" tone="brand" className="h-10" disabled={!(Number(newPrice) > 0) || setPriceMutation.isPending}>
                    {setPriceMutation.isPending ? 'Updating…' : 'Update price'}
                  </SmallButton>
                </form>
              ))}
            </Card>

            <Card role="region" aria-labelledby="gold-form-title" className="p-5 sm:p-6 lg:col-span-7">
              <CardHead id="gold-form-title" title="By form" sub={<>{quantityTotal(held)}, <Rupees amount={totalValue} /></>} />
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                {KIND_ORDER.map((type) => {
                  const rows = held.filter((h) => h.type === type);
                  const qty = Number(rows.reduce((t, h) => t + h.quantityGrams, 0).toFixed(3)).toLocaleString('en-IN');
                  return (
                    <li key={type} className="rounded-2xl border border-border p-4">
                      <p className="text-[13px] text-muted-foreground">{FORM_LABEL[type]}</p>
                      <Rupees amount={rows.reduce((t, h) => t + valueOf(h), 0)} className="mt-1 block font-display text-[22px] font-semibold" />
                      <p className="text-[12.5px] text-muted-foreground">
                        {type === 'GOLD_ETF' ? `${qty} units` : `${qty} g`}, {rows.length} holding{rows.length === 1 ? '' : 's'}
                      </p>
                      {type === 'SGB' && holdsSgb && (
                        <p className="mt-1 text-[12.5px] text-muted-foreground">Interest at 2.5% of the issue price: <Rupees amount={sgbInterest} /> a year</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          </div>

          <Card role="region" aria-labelledby="gold-holdings-title" className="p-5 sm:p-6">
            <CardHead
              id="gold-holdings-title"
              title="Gold holdings"
              sub={<>You paid <Rupees amount={totalPaid} />, gain <Rupees amount={totalGain} signed className={gainTone(totalGain)} />{totalPaid > 0 && <> ({signedPct((totalGain / totalPaid) * 100, 0)})</>}</>}
            />
            <div className="mt-3">
              <TableWrap
                min={900}
                list={[
                  ...gold.map((h) => {
                    const sold = !!h.soldAt;
                    const value = sold ? h.salePrice ?? 0 : valueOf(h);
                    const gain = value - paidOf(h);
                    return (
                      <MRow
                        key={h.id}
                        className={cn(sold && 'text-muted-foreground')}
                        title={holdingName(h)}
                        sub={<>
                          {[GOLD_KIND[h.type] ?? h.type, quantityLabel(h), ownerName(h) ? firstName(ownerName(h)) : null, sold ? `Sold ${formatDate(h.soldAt)}` : null].filter(Boolean).join(', ')}
                          <span className="mt-1 block">{renderActions(h)}</span>
                        </>}
                        right={<Rupees amount={value} />}
                        rightSub={<Rupees amount={gain} signed className={gainTone(gain)} />}
                      />
                    );
                  }),
                  <MRow key="total" title={<span className="font-semibold">Total</span>} right={<Rupees amount={totalValue} />} rightSub={<Rupees amount={totalGain} signed className={gainTone(totalGain)} />} />,
                ]}
              >
                <thead>
                  <tr><Th>Holding</Th><Th>Form</Th><Th>Owner</Th><Th right>Weight</Th><Th right>Cost</Th><Th right>Value</Th><Th right>Gain</Th><Th><span className="sr-only">Actions</span></Th></tr>
                </thead>
                <tbody>
                  {gold.map((h) => {
                    const sold = !!h.soldAt;
                    const value = sold ? h.salePrice ?? 0 : valueOf(h);
                    const gain = value - paidOf(h);
                    const owner = ownerName(h);
                    return (
                      <tr key={h.id} className={cn(sold && 'text-muted-foreground')}>
                        <Td>{rowName(h)}</Td>
                        <Td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <TypePill className={GOLD_TYPE_COLORS[h.type] ?? CHIP_COLOR_FALLBACK}>{GOLD_KIND[h.type] ?? h.type}</TypePill>
                            {sold && <Pill tone="slate">Sold {formatDate(h.soldAt)}</Pill>}
                          </div>
                        </Td>
                        <Td>
                          {owner ? (
                            <span className="flex items-center gap-2">
                              <MemberAvatar name={owner} color={ownerColor(h)} />
                              <span className="truncate">{firstName(owner)}</span>
                            </span>
                          ) : '—'}
                        </Td>
                        <Td right className="whitespace-nowrap tabular-nums">{quantityLabel(h)}</Td>
                        <Td right className="text-muted-foreground"><Rupees amount={paidOf(h)} /></Td>
                        <Td right>
                          <Rupees amount={value} className={cn('font-semibold', !sold && 'text-foreground')} />
                          {sold && <p className="text-xs">Sale price</p>}
                        </Td>
                        <Td right><Rupees amount={gain} signed className={cn('font-semibold', gainTone(gain))} /></Td>
                        <Td right>{renderActions(h)}</Td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <th scope="row" className="py-3 pr-4 text-left">Total</th>
                    <td /><td />
                    <td className="py-3 pr-4 text-right">{quantityTotal(held, 'units')}</td>
                    <td className="py-3 pr-4 text-right"><Rupees amount={totalPaid} /></td>
                    <td className="py-3 pr-4 text-right"><Rupees amount={totalValue} /></td>
                    <td className="py-3 pr-4 text-right"><Rupees amount={totalGain} signed className={gainTone(totalGain)} /></td>
                    <td />
                  </tr>
                </tfoot>
              </TableWrap>
            </div>
            {/* Honest about what a sale does here: the capital gain isn't added to
                Schedule CG automatically, so the card says where to put it. */}
            <p className="mt-4 rounded-2xl bg-muted px-4 py-3 text-[13px] leading-snug text-muted-foreground">
              Selling gold? Use Sell on its row: the holding keeps what you paid and when, and stops counting toward net
              worth. The gain isn&apos;t added to your capital gains for you: add it under Capital Gains in{' '}
              <Link to="/tax" className="font-semibold text-primary-text hover:underline">Tax Centre</Link>.
            </p>
          </Card>
        </>
      )}

      {saleKey !== undefined && (
        <RecordSaleDialog
          options={saleOptions.filter((o) => o.key === saleKey)}
          initialKey={saleKey}
          isPending={sellGoldMutation.isPending}
          onConfirm={(id, salePrice, date) => sellGoldMutation.mutate({ id, salePrice, date })}
          onClose={() => setSaleKey(undefined)}
        />
      )}

      {showGoldForm && (
        <AddAssetDialog
          initialKind="GOLD"
          targetUserId={viewUserId}
          ownerOptions={members.map((m) => ({ id: m.id, name: m.name }))}
          onClose={() => setShowGoldForm(false)}
        />
      )}

      {editingGoldHolding && (
        <ModalScope onClose={closeEditModal}>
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
        </ModalScope>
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
