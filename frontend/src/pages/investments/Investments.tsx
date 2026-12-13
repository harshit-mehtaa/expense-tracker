import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Check, Coins, Globe, Lock, Pencil, Plus, Repeat, Search, Trash2, TrendingUp, X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { CHART_PALETTE } from '@/lib/chartUtils';
import { formatDate } from '@/lib/dateFormat';
import { formatINRWhole, amountsHidden, HIDDEN_AMOUNT } from '@/lib/indianFormat';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { StatTile } from '@/components/shared/StatTile';
import { EmptyState } from '@/components/shared/EmptyState';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { HeaderAction, PageHeader } from '@/components/shared/PageHeader';
import { FYSelect } from '@/components/shared/FYSelect';
import { investmentsApi, type Investment, type SIP } from '@/api/investments';
import { useFY } from '@/contexts/FYContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { cn } from '@/lib/utils';
import { CHIP_COLOR_FALLBACK, INVESTMENT_TYPE_COLORS } from '@/lib/chipColors';
import { Rupees, SectionCard, compactRupees, TypePill, dayMonth, firstName, gainTone, signedPct } from '@/components/investments/parts';
import { MixDonut, type MixSegment } from '@/components/investments/MixDonut';
import { AddInvestmentDialog } from '@/components/investments/AddInvestmentDialog';
import { ModalScope } from '@/hooks/useModal';

/** Form labels (the add/edit dialog's Type select). */
const INV_TYPES: Record<string, string> = {
  STOCKS_INDIA: 'Indian Stocks', STOCKS_FOREIGN: 'Foreign Stocks', MUTUAL_FUND: 'Mutual Fund',
  ELSS: 'ELSS', PPF: 'PPF', NPS: 'NPS', EPF: 'EPF', SGB: 'SGB', GOLD_ETF: 'Gold ETF',
  BONDS: 'Bonds', CRYPTO: 'Crypto', OTHER: 'Other',
};

/** The table's type pill, singular as in the mock ("Mutual fund", "Stocks"). */
const TYPE_PILL: Record<string, string> = {
  STOCKS_INDIA: 'Stocks', STOCKS_FOREIGN: 'Foreign stocks', MUTUAL_FUND: 'Mutual Fund',
  ELSS: 'ELSS', PPF: 'PPF', NPS: 'NPS', EPF: 'EPF', SGB: 'SGB', GOLD_ETF: 'Gold ETF',
  BONDS: 'Bonds', CRYPTO: 'Crypto', OTHER: 'Other',
};

/** The MIX legend names each class in the plural. */
const MIX_LABEL: Record<string, string> = {
  STOCKS_INDIA: 'Indian stocks', STOCKS_FOREIGN: 'Foreign stocks', MUTUAL_FUND: 'Mutual funds',
  ELSS: 'ELSS funds', PPF: 'PPF', NPS: 'NPS', EPF: 'EPF', SGB: 'Gold bonds', GOLD_ETF: 'Gold ETFs',
  BONDS: 'Bonds', CRYPTO: 'Crypto', OTHER: 'Other',
};

/**
 * The HOLDINGS chips. ELSS is a mutual fund with a lock-in, so it sits with them;
 * EPF, PPF and NPS are the retirement accounts. SGB, Gold ETF and Other have no chip in
 * the mock: they share an "Other" chip that appears only when something is in it.
 */
const GROUPS = [
  { id: 'all', label: 'All', types: null },
  { id: 'mf', label: 'Mutual funds', types: ['MUTUAL_FUND', 'ELSS'] },
  { id: 'stocks', label: 'Stocks', types: ['STOCKS_INDIA'] },
  { id: 'foreign', label: 'Foreign stocks', types: ['STOCKS_FOREIGN'] },
  { id: 'retirement', label: 'Retirement', types: ['EPF', 'PPF', 'NPS'] },
  { id: 'bonds', label: 'Bonds', types: ['BONDS'] },
  { id: 'crypto', label: 'Crypto', types: ['CRYPTO'] },
  { id: 'other', label: 'Other', types: ['SGB', 'GOLD_ETF', 'OTHER'] },
] as const;
type GroupId = (typeof GROUPS)[number]['id'];

const LOCKED_TYPES = new Set(['ELSS', 'EPF', 'PPF', 'NPS']);

function holdingIcon(type: string): LucideIcon {
  if (type === 'STOCKS_FOREIGN') return Globe;
  if (type === 'SGB' || type === 'GOLD_ETF') return Coins;
  if (LOCKED_TYPES.has(type)) return Lock;
  return TrendingUp;
}

function holdingTint(type: string): string {
  return (INVESTMENT_TYPE_COLORS[type] ?? CHIP_COLOR_FALLBACK);
}

const SORTS = {
  current: { label: 'Current value', cmp: (a: Investment, b: Investment) => b.currentValueINR - a.currentValueINR },
  invested: { label: 'Invested', cmp: (a: Investment, b: Investment) => b.investedINR - a.investedINR },
  gain: { label: 'Gain', cmp: (a: Investment, b: Investment) => b.gainINR - a.gainINR },
  returns: { label: 'Returns', cmp: (a: Investment, b: Investment) => b.gainPct - a.gainPct },
  name: { label: 'Name', cmp: (a: Investment, b: Investment) => a.name.localeCompare(b.name) },
} as const;
type SortId = keyof typeof SORTS;

/** The API's holding rows carry owner and edit time beyond the typed contract. */
type Holding = Investment & { userId?: string; updatedAt?: string };

/** Where an active SIP stands this month: debited already, today, or in N days. */
function sipStatus(sip: SIP, today: Date): { label: string; tone: string; done: boolean } {
  if (sip.status === 'PAUSED') return { label: 'Paused', tone: 'bg-caution/[0.15] text-caution-ink', done: false };
  if (sip.status !== 'ACTIVE') return { label: 'Stopped', tone: 'bg-muted text-muted-foreground', done: false };
  const day = today.getDate();
  if (sip.sipDate === day) return { label: 'Done today', tone: 'bg-success/[0.12] text-success-ink', done: true };
  if (sip.sipDate < day) {
    const on = new Date(today.getFullYear(), today.getMonth(), sip.sipDate).toISOString();
    return { label: `Done ${dayMonth(on)}`, tone: 'bg-success/[0.12] text-success-ink', done: true };
  }
  const n = sip.sipDate - day;
  return { label: `In ${n} day${n === 1 ? '' : 's'}`, tone: 'bg-muted text-muted-foreground', done: false };
}

const INVESTMENT_TYPE_VALUES = Object.keys(INV_TYPES) as [keyof typeof INV_TYPES, ...(keyof typeof INV_TYPES)[]];
const EXCHANGE_VALUES = ['NSE', 'BSE', 'NYSE', 'NASDAQ', 'LSE', 'SGX', 'OTHER'] as const;

const optionalString = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().optional(),
);

const optionalPositiveNumber = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? undefined : v),
  z.coerce.number<number>().positive().optional(),
);

const optionalExchange = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.enum(EXCHANGE_VALUES).optional(),
);

const optionalDate = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().optional(),
);

const DEFAULT_INV_FORM = {
  type: 'MUTUAL_FUND' as const,
  currency: 'INR',
  isTaxSaving: false,
};

const DEFAULT_SIP_FORM = {
  status: 'ACTIVE' as const,
  sipDate: 1,
};

const sipSchema = z.object({
  investmentId: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().optional(),
  ),
  fundName: z.string().min(1, 'Required'),
  monthlyAmount: z.coerce.number<number>().positive(),
  sipDate: z.coerce.number<number>().int().min(1).max(28),
  startDate: z.string().min(1, 'Required'),
  endDate: optionalDate,
  status: z.enum(['ACTIVE', 'PAUSED', 'STOPPED']).default('ACTIVE'),
  folioNumber: optionalString,
});

const invSchema = z.object({
  type: z.enum(INVESTMENT_TYPE_VALUES),
  name: z.string().min(1, 'Required'),
  currency: z.string().default('INR'),
  exchange: optionalExchange,
  unitsOrQuantity: z.coerce.number<number>().positive(),
  purchasePricePerUnit: z.coerce.number<number>().positive(),
  purchaseDate: z.string().min(1, 'Required'),
  purchaseExchangeRate: optionalPositiveNumber,
  currentPricePerUnit: z.coerce.number<number>().positive(),
  isTaxSaving: z.boolean().default(false),
  folioNumber: optionalString,
  isin: optionalString,
  tickerSymbolNSE: optionalString,
  tickerSymbolBSE: optionalString,
  tickerSymbolForeign: optionalString,
  notes: optionalString,
});

type SIPForm = z.infer<typeof sipSchema>;
type SIPFormInput = z.input<typeof sipSchema>;
type InvForm = z.infer<typeof invSchema>;
type InvFormInput = z.input<typeof invSchema>;

export default function InvestmentsPage() {
  const { selectedFY } = useFY();
  const qc = useQueryClient();
  // SIP management opens from the URL (?tab=sip, the old tab's address), so a bookmark
  // or a link from elsewhere still lands on it.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const showSIPManager = requestedTab === 'sip';
  const setShowSIPManager = (open: boolean) => setSearchParams((prev) => {
    const params = new URLSearchParams(prev);
    if (open) params.set('tab', 'sip');
    else params.delete('tab');
    return params;
  }, { replace: true });
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;
  // The edit form; adding goes through AddInvestmentDialog.
  const [showInvForm, setShowInvForm] = useState(false);
  const [addingInvestment, setAddingInvestment] = useState(false);
  const [editingInvestment, setEditingInvestment] = useState<Investment | null>(null);
  const [editingInvId, setEditingInvId] = useState<string | null>(null);
  const [editInvValue, setEditInvValue] = useState('');
  const [showSIPForm, setShowSIPForm] = useState(false);
  const [editingSIP, setEditingSIP] = useState<SIP | null>(null);

  const [query, setQuery] = useState('');
  const [account, setAccount] = useState('');
  const [sort, setSort] = useState<SortId>('current');
  const [taxSavingOnly, setTaxSavingOnly] = useState(false);
  const [group, setGroup] = useState<GroupId>('all');

  const { data: portfolio } = useQuery({
    queryKey: ['portfolio', viewUserId],
    queryFn: () => investmentsApi.getPortfolioSummary(viewUserId ? { targetUserId: viewUserId } : undefined),
  });
  const { data: sips = [] } = useQuery({
    queryKey: ['sips', viewUserId],
    queryFn: () => investmentsApi.getSIPs(viewUserId ? { targetUserId: viewUserId } : undefined),
  });
  const { data: tracker80C } = useQuery({
    queryKey: ['tax-80c', selectedFY, viewUserId],
    queryFn: () => investmentsApi.get80CSummary(selectedFY, viewUserId ? { targetUserId: viewUserId } : undefined),
  });
  // Every holding in one fetch: search, sort, the type chips and the Total row all work
  // across the whole portfolio, so a paged list would filter only the page on screen.
  const { data: allInvData } = useQuery({
    queryKey: ['investments-all', viewUserId],
    queryFn: () => investmentsApi.getEvery({ targetUserId: viewUserId }),
  });
  const allInvestments = (allInvData ?? []) as Holding[];

  const invForm = useForm<InvFormInput, unknown, InvForm>({ resolver: zodResolver(invSchema), defaultValues: DEFAULT_INV_FORM });
  const sipForm = useForm<SIPFormInput, unknown, SIPForm>({ resolver: zodResolver(sipSchema), defaultValues: DEFAULT_SIP_FORM });

  const invalidateInvestments = useCallback(() => {
    qc.invalidateQueries({ queryKey: ['investments'] });
    qc.invalidateQueries({ queryKey: ['investments-all'] });
    qc.invalidateQueries({ queryKey: ['portfolio'] });
    // Home's net-worth bar and Reports split net worth by class, investments included.
    qc.invalidateQueries({ queryKey: ['report-networth'] });
  }, [qc]);

  const createSIPMutation = useMutation({
    mutationFn: (data: SIPForm) => investmentsApi.createSIP(data, viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sips'] });
      invalidateInvestments();
      closeSIPForm();
    },
  });

  const updateSIPMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: SIPForm }) => investmentsApi.updateSIP(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sips'] });
      invalidateInvestments();
      closeSIPForm();
    },
  });

  const deleteSIPMutation = useMutation({
    mutationFn: (id: string) => investmentsApi.deleteSIP(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sips'] }),
  });

  const updateInvMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: InvForm }) =>
      investmentsApi.update(id, buildInvestmentPayload(data)),
    onSuccess: () => { invalidateInvestments(); closeInvestmentForm(); },
  });

  const deleteInvMutation = useMutation({
    mutationFn: investmentsApi.delete,
    onSuccess: () => invalidateInvestments(),
  });

  const updateInvPriceMutation = useMutation({
    mutationFn: ({ id, price }: { id: string; price: number }) =>
      investmentsApi.update(id, { currentPricePerUnit: price }),
    onSuccess: () => {
      invalidateInvestments();
      setEditingInvId(null);
    },
  });

  const invCurrency = invForm.watch('currency');
  const invType = invForm.watch('type');
  const shouldShowExchange = invType === 'STOCKS_INDIA' || invType === 'STOCKS_FOREIGN' || invCurrency !== 'INR';

  function buildInvestmentPayload(data: InvForm) {
    const includesExchange = data.type === 'STOCKS_INDIA' || data.type === 'STOCKS_FOREIGN' || data.currency !== 'INR';
    return {
      ...data,
      exchange: includesExchange ? data.exchange || undefined : undefined,
      folioNumber: data.folioNumber?.trim() || undefined,
      isin: data.isin?.trim() || undefined,
      tickerSymbolNSE: data.type === 'STOCKS_INDIA' ? data.tickerSymbolNSE?.trim() || undefined : undefined,
      tickerSymbolBSE: data.type === 'STOCKS_INDIA' ? data.tickerSymbolBSE?.trim() || undefined : undefined,
      tickerSymbolForeign: data.type === 'STOCKS_FOREIGN' ? data.tickerSymbolForeign?.trim() || undefined : undefined,
      notes: data.notes?.trim() || undefined,
      purchaseExchangeRate: data.currency === 'INR' ? undefined : data.purchaseExchangeRate,
    };
  }

  function openAddSIP() {
    setEditingSIP(null);
    sipForm.reset(DEFAULT_SIP_FORM);
    setShowSIPForm(true);
  }

  function openEditSIP(sip: SIP) {
    setEditingSIP(sip);
    sipForm.reset({
      investmentId: sip.investment?.id,
      fundName: sip.fundName,
      monthlyAmount: sip.monthlyAmount,
      sipDate: sip.sipDate,
      startDate: sip.startDate?.slice(0, 10),
      endDate: sip.endDate?.slice(0, 10) ?? '',
      status: sip.status as SIPForm['status'],
      folioNumber: sip.folioNumber ?? '',
    });
    setShowSIPForm(true);
  }

  function closeSIPForm() {
    setShowSIPForm(false);
    setEditingSIP(null);
    sipForm.reset(DEFAULT_SIP_FORM);
  }

  function openAddInvestment() {
    setAddingInvestment(true);
  }

  function openEditInvestment(inv: Investment) {
    setEditingInvestment(inv);
    invForm.reset({
      type: inv.type as InvForm['type'],
      name: inv.name,
      currency: inv.currency ?? 'INR',
      exchange: inv.exchange as InvForm['exchange'],
      unitsOrQuantity: inv.unitsOrQuantity,
      purchasePricePerUnit: inv.purchasePricePerUnit,
      purchaseDate: inv.purchaseDate?.slice(0, 10),
      purchaseExchangeRate: inv.purchaseExchangeRate,
      currentPricePerUnit: inv.currentPricePerUnit,
      isTaxSaving: inv.isTaxSaving,
      folioNumber: inv.folioNumber ?? '',
      isin: inv.isin ?? '',
      tickerSymbolNSE: inv.tickerSymbolNSE ?? '',
      tickerSymbolBSE: inv.tickerSymbolBSE ?? '',
      tickerSymbolForeign: inv.tickerSymbolForeign ?? '',
      notes: inv.notes ?? '',
    });
    setShowInvForm(true);
  }

  function closeInvestmentForm() {
    setShowInvForm(false);
    setEditingInvestment(null);
    invForm.reset(DEFAULT_INV_FORM);
  }

  function savePrice(inv: Investment) {
    const p = Number(editInvValue);
    if (p > 0) updateInvPriceMutation.mutate({ id: inv.id, price: p });
  }

  // ── Derived figures ───────────────────────────────────────────────────────────
  const today = new Date();
  const activeSIPs = sips.filter((sip) => sip.status === 'ACTIVE');
  const monthlySIPTotal = activeSIPs.reduce((sum, sip) => sum + Number(sip.monthlyAmount), 0);
  const sipsDone = activeSIPs.filter((sip) => sipStatus(sip, today).done).length;
  const sipByInvestmentId = useMemo(() => {
    const map = new Map<string, SIP>();
    sips.forEach((sip) => { if (sip.investment?.id) map.set(sip.investment.id, sip); });
    return map;
  }, [sips]);
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const kinds = new Set(allInvestments.map((i) => i.type)).size;
  // Prices are typed in by hand, so the freshest is the last time any holding was saved.
  // updatedAt moves on any edit, not only a price change: "updated", not "as of".
  const lastUpdated = allInvestments.reduce<string | null>(
    (latest, i) => (i.updatedAt && (!latest || i.updatedAt > latest) ? i.updatedAt : latest), null,
  );

  // Holdings have no account of their own; the only account link is the one a SIP debits.
  const accounts = useMemo(() => {
    const map = new Map<string, string>();
    sips.forEach((sip) => {
      if (sip.bankAccount) {
        map.set(sip.bankAccount.id, `${sip.bankAccount.bankName}${sip.bankAccount.accountNumberLast4 ? ` ··${sip.bankAccount.accountNumberLast4}` : ''}`);
      }
    });
    return Array.from(map, ([id, label]) => ({ id, label }));
  }, [sips]);

  const q = query.trim().toLowerCase();
  const filtered = allInvestments.filter((inv) => {
    if (taxSavingOnly && !inv.isTaxSaving) return false;
    if (account && sipByInvestmentId.get(inv.id)?.bankAccount?.id !== account) return false;
    if (!q) return true;
    return [inv.name, inv.isin, inv.folioNumber, inv.tickerSymbolNSE, inv.tickerSymbolBSE, inv.tickerSymbolForeign]
      .some((v) => v?.toLowerCase().includes(q));
  });
  const groupCount = (id: GroupId) => {
    const g = GROUPS.find((x) => x.id === id)!;
    return g.types ? filtered.filter((i) => (g.types as readonly string[]).includes(i.type)).length : filtered.length;
  };
  const activeGroup = GROUPS.find((g) => g.id === group)!;
  const rows = filtered
    .filter((i) => !activeGroup.types || (activeGroup.types as readonly string[]).includes(i.type))
    .sort(SORTS[sort].cmp);
  const totals = rows.reduce(
    (t, i) => ({ invested: t.invested + i.investedINR, current: t.current + i.currentValueINR, gain: t.gain + i.gainINR }),
    { invested: 0, current: 0, gain: 0 },
  );
  const filtersActive = !!q || !!account || taxSavingOnly || sort !== 'current' || group !== 'all';
  const clearFilters = () => { setQuery(''); setAccount(''); setSort('current'); setTaxSavingOnly(false); setGroup('all'); };

  const mix: MixSegment[] = portfolio
    ? Object.entries(portfolio.byType)
      .map(([type, val]) => ({ key: type, label: MIX_LABEL[type] ?? type, value: Number(val.current) }))
      .filter((s) => s.value > 0)
      .sort((a, b) => b.value - a.value)
      .map((s, i) => ({ ...s, color: CHART_PALETTE.categorical[i % CHART_PALETTE.categorical.length] }))
    : [];

  const tracker80CTotal = Number(tracker80C?.total ?? 0);
  const tracker80CLimit = Number(tracker80C?.limit ?? 150000);
  const tracker80CRemaining = Math.max(tracker80CLimit - tracker80CTotal, 0);
  const xirrPct = portfolio?.xirr != null ? portfolio.xirr * 100 : null;
  const unpricedCount = portfolio?.unpricedCount ?? 0;

  // FD and RD moved to Accounts & deposits; old ?tab=fd / ?tab=rd links follow them.
  if (requestedTab === 'fd' || requestedTab === 'rd') return <Navigate to="/accounts?tab=deposits" replace />;

  function ownerCell(inv: Holding) {
    const member = inv.userId ? memberById.get(inv.userId) : undefined;
    const name = inv.userName || member?.name;
    if (!name) return <span className="text-muted-foreground">—</span>;
    return (
      <span className="flex items-center gap-2">
        <MemberAvatar name={name} color={member?.colorTag} />
        <span className="truncate">{firstName(name)}</span>
      </span>
    );
  }

  function holdingSubline(inv: Holding): string {
    const sip = sipByInvestmentId.get(inv.id);
    const units = Number(inv.unitsHeld ?? inv.unitsOrQuantity).toLocaleString('en-IN', { maximumFractionDigits: 4 });
    return [
      inv.folioNumber ? `Folio ··${inv.folioNumber.slice(-4)}` : null,
      inv.exchange ?? null,
      inv.isin && !inv.folioNumber ? inv.isin : null,
      inv.type.startsWith('STOCKS') ? `${units} units` : null,
      sip && sip.status === 'ACTIVE' ? `SIP ₹${formatINRWhole(Number(sip.monthlyAmount))}` : null,
      !inv.folioNumber && !inv.exchange && !inv.type.startsWith('STOCKS') ? `Since ${formatDate(inv.purchaseDate)}` : null,
    ].filter(Boolean).join(' · ');
  }

  function returnsCell(inv: Holding): ReactNode {
    if (inv.priced === false) return <span className="text-muted-foreground">—</span>;
    // Holding XIRR when the server could compute one (it needs two dated cash flows);
    // otherwise the simple gain on cost, signed, so the two can't be mistaken.
    if (inv.xirr != null && Number.isFinite(inv.xirr)) return `${(inv.xirr * 100).toFixed(1)}% XIRR`;
    return signedPct(inv.gainPct);
  }

  function currentCell(inv: Holding) {
    if (editingInvId === inv.id) {
      return (
        <span className="flex items-center justify-end gap-1">
          <Input
            type="number"
            aria-label={`New price per unit for ${inv.name} (${inv.currency})`}
            value={editInvValue}
            onChange={(e) => setEditInvValue(e.target.value)}
            className="h-8 w-24 text-xs"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') savePrice(inv);
              if (e.key === 'Escape') setEditingInvId(null);
            }}
          />
          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Save price" onClick={() => savePrice(inv)}>
            <Check className="h-3.5 w-3.5 text-success-ink" aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label="Cancel price update" onClick={() => setEditingInvId(null)}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </span>
      );
    }
    if (inv.priced === false) {
      // No price on file and no NAV from a SIP row: ₹0 would read as a loss of everything.
      return (
        <button
          type="button"
          className="text-xs font-semibold text-primary-text hover:underline"
          onClick={() => { setEditingInvId(inv.id); setEditInvValue(''); }}
        >
          Add a price to see value
        </button>
      );
    }
    return <Rupees amount={inv.currentValueINR} className="font-bold" />;
  }

  function gainCell(inv: Holding) {
    if (inv.priced === false) return <span className="font-normal text-muted-foreground">—</span>;
    return <Rupees amount={inv.gainINR} signed />;
  }

  function rowActions(inv: Holding) {
    return (
      <span className="flex justify-end gap-0.5">
        <Button
          variant="ghost" size="icon" className="h-8 w-8"
          aria-label={`Update price of ${inv.name}`}
          title={`Update price (${inv.currency}/unit, now ${amountsHidden() ? HIDDEN_AMOUNT : Number(inv.currentPricePerUnit).toLocaleString('en-IN', { maximumFractionDigits: 4 })})`}
          onClick={() => { setEditingInvId(inv.id); setEditInvValue(String(inv.currentPricePerUnit)); }}
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Delete ${inv.name}`} title="Delete investment" onClick={() => deleteInvMutation.mutate(inv.id)}>
          <Trash2 className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
        </Button>
      </span>
    );
  }

  const selectClass = 'h-11 cursor-pointer appearance-none rounded-xl border border-border bg-card pl-3.5 pr-3 text-sm font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-ring';

  return (
    <div className="space-y-6">
      <PageHeader
        subtitle={allInvestments.length > 0
          ? <>{kinds} kind{kinds === 1 ? '' : 's'} of investment{lastUpdated && <> · prices updated {dayMonth(lastUpdated)}</>}</>
          : undefined}
        title="Investments"
        action={!isViewingFamilyWide && <HeaderAction label="Add investment" onClick={openAddInvestment} />}
      />

      {/* Filters: everything here narrows the HOLDINGS table below, client-side. */}
      <div data-card="" className="flex flex-wrap items-center gap-2.5 rounded-3xl border border-border bg-card p-2.5">
        <label className="relative flex h-11 min-w-[220px] flex-1 items-center">
          <span className="sr-only">Search fund, stock or ISIN</span>
          <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-faint" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search fund, stock or ISIN"
            className="h-11 w-full rounded-xl border border-border bg-card pl-10 pr-3 text-sm placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </label>
        <label className="flex items-center">
          <span className="sr-only">Held at</span>
          <select value={account} onChange={(e) => setAccount(e.target.value)} className={selectClass}>
            <option value="">Held at: All accounts</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>SIP from {a.label}</option>)}
          </select>
        </label>
        <label className="flex items-center">
          <span className="sr-only">Sort</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as SortId)} className={selectClass}>
            {(Object.keys(SORTS) as SortId[]).map((id) => <option key={id} value={id}>Sort: {SORTS[id].label}</option>)}
          </select>
        </label>
        <label className="flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-border px-3.5 text-sm">
          <input type="checkbox" checked={taxSavingOnly} onChange={(e) => setTaxSavingOnly(e.target.checked)} className="h-4 w-4 rounded" />
          Tax-saving only
        </label>
        <Button variant="link" className="px-2 font-bold" onClick={clearFilters} disabled={!filtersActive}>Clear</Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Current value"
          dot="bg-primary"
          value={<Rupees amount={portfolio?.totalCurrentValue ?? 0} />}
          note={unpricedCount > 0
            ? `${unpricedCount} ${unpricedCount === 1 ? 'holding has' : 'holdings have'} no price yet`
            : 'Gold and property are under Assets'}
        />
        <StatTile label="Invested" value={<Rupees amount={portfolio?.totalInvested ?? 0} />} note="What you put in, at cost" />
        <StatTile
          label="Gain"
          dot={(portfolio?.absoluteGain ?? 0) < 0 ? 'bg-danger' : 'bg-success'}
          value={<Rupees amount={portfolio?.absoluteGain ?? 0} signed />}
          note={xirrPct != null ? `XIRR ${xirrPct.toFixed(1)}% across all` : `${signedPct(portfolio?.absoluteReturnPct ?? 0)} on cost`}
        />
        <StatTile
          label="SIPs this month"
          dot="bg-violet"
          value={<Rupees amount={monthlySIPTotal} />}
          note={activeSIPs.length ? `${sipsDone} done · ${activeSIPs.length - sipsDone} coming` : 'No active SIPs'}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <SectionCard title="Mix" titleId="inv-mix-title" aside="By current value">
          <div className="mt-6">
            {mix.length > 0
              ? <MixDonut segments={mix} center={compactRupees(portfolio?.totalCurrentValue ?? 0)} />
              : <p className="py-8 text-center text-sm text-muted-foreground">The mix appears once a holding has a value.</p>}
          </div>
        </SectionCard>

        <SectionCard
          title="SIPs"
          titleId="inv-sips-title"
          aside={<button type="button" onClick={() => setShowSIPManager(true)} className="font-bold text-primary-text hover:underline">Manage</button>}
        >
          {sips.length === 0 ? (
            <p className="mt-6 text-sm text-muted-foreground">No SIPs yet. Use Manage to add one and link it to a fund.</p>
          ) : (
            <ul className="mt-4 divide-y divide-border">
              {sips.map((sip) => {
                const st = sipStatus(sip, today);
                const live = sip.status === 'ACTIVE';
                return (
                  <li key={sip.id} className="flex items-center gap-3 py-3">
                    <span
                      className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold',
                        live ? 'bg-primary/[0.08] text-primary-text' : 'bg-muted text-muted-foreground')}
                      title={live ? `Debits on day ${sip.sipDate} of each month` : undefined}
                    >
                      {live ? sip.sipDate : '—'}
                      {live && <span className="sr-only"> of each month</span>}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{sip.fundName}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {sip.status === 'ACTIVE' ? <>₹{formatINRWhole(Number(sip.monthlyAmount))}</> : st.label} · monthly
                      </p>
                    </div>
                    <TypePill className={st.tone}>{st.label}</TypePill>
                  </li>
                );
              })}
            </ul>
          )}
        </SectionCard>
      </div>

      <SectionCard
        title="Holdings"
        titleId="inv-holdings-title"
        aside={isViewingFamilyWide
          ? 'To add one, pick a member under Showing'
          : 'Bonds and crypto are tracked here too when you add them'}
      >
        <div role="group" aria-label="Filter by type" className="mt-4 flex flex-wrap gap-2">
          {GROUPS.filter((g) => g.id !== 'other' || groupCount('other') > 0).map((g) => {
            const selected = group === g.id;
            return (
              <button
                key={g.id}
                type="button"
                aria-pressed={selected}
                onClick={() => setGroup(g.id)}
                className={cn(
                  'h-10 rounded-xl px-3.5 text-sm font-semibold transition-colors',
                  selected ? 'bg-foreground text-background' : 'bg-muted text-foreground hover:bg-track',
                )}
              >
                {g.label} {groupCount(g.id)}
              </button>
            );
          })}
        </div>

        {allInvestments.length === 0 ? (
          <EmptyState
            icon={TrendingUp}
            title="No investments yet"
            description="Add mutual funds, stocks, EPF, PPF or NPS. Gold and property live under Assets."
            actionLabel={isViewingFamilyWide ? undefined : 'Add investment'}
            onAction={isViewingFamilyWide ? undefined : openAddInvestment}
          />
        ) : rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">Nothing matches these filters.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            {/* Below md the table keeps holding, current and gain; the rest is detail. */}
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs font-semibold text-muted-foreground">
                  <th scope="col" className="py-2.5 pl-3">Holding</th>
                  <th scope="col" className="hidden py-2.5 md:table-cell">Type</th>
                  <th scope="col" className="hidden py-2.5 md:table-cell">Owner</th>
                  <th scope="col" className="hidden py-2.5 pr-4 text-right md:table-cell">Invested</th>
                  <th scope="col" className="py-2.5 pr-4 text-right">Current</th>
                  <th scope="col" className="py-2.5 pr-4 text-right">Gain</th>
                  <th scope="col" className="hidden py-2.5 pr-3 text-right md:table-cell">Returns</th>
                  <th scope="col" className="py-2.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((inv) => {
                  const Icon = holdingIcon(inv.type);
                  return (
                    <tr key={inv.id} className="border-b border-border">
                      <td className="py-3.5 pl-3">
                        <div className="flex items-center gap-3">
                          <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', holdingTint(inv.type))}>
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => openEditInvestment(inv)}
                              className="max-w-full truncate text-left font-semibold hover:underline"
                              title="Edit investment"
                            >
                              {inv.name}
                            </button>
                            <p className="truncate text-xs text-muted-foreground">{holdingSubline(inv)}</p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden py-3.5 md:table-cell">
                        <TypePill className={INVESTMENT_TYPE_COLORS[inv.type] ?? CHIP_COLOR_FALLBACK}>{TYPE_PILL[inv.type] ?? inv.type}</TypePill>
                      </td>
                      <td className="hidden py-3.5 md:table-cell">{ownerCell(inv)}</td>
                      <td className="hidden py-3.5 pr-4 text-right md:table-cell"><Rupees amount={inv.investedINR} /></td>
                      <td className="py-3.5 pr-4 text-right">{currentCell(inv)}</td>
                      <td className={cn('py-3.5 pr-4 text-right font-bold', gainTone(inv.gainINR))}>{gainCell(inv)}</td>
                      <td className="hidden whitespace-nowrap py-3.5 pr-3 text-right md:table-cell">{returnsCell(inv)}</td>
                      <td className="py-3.5">{rowActions(inv)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-border font-bold">
                  <th scope="row" className="py-4 pl-3 text-left">Total</th>
                  <td className="hidden md:table-cell" />
                  <td className="hidden md:table-cell" />
                  <td className="hidden py-4 pr-4 text-right md:table-cell"><Rupees amount={totals.invested} /></td>
                  <td className="py-4 pr-4 text-right"><Rupees amount={totals.current} /></td>
                  <td className={cn('py-4 pr-4 text-right', gainTone(totals.gain))}><Rupees amount={totals.gain} signed /></td>
                  <td className="hidden whitespace-nowrap py-4 pr-3 text-right md:table-cell">
                    {/* Portfolio XIRR covers every holding; a filtered view gets its gain on cost. */}
                    {!filtersActive && xirrPct != null
                      ? `XIRR ${xirrPct.toFixed(1)}%`
                      : signedPct(totals.invested > 0 ? (totals.gain / totals.invested) * 100 : 0)}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </SectionCard>

      {/* 80C is the one FY-dependent figure here, so the FY picker lives with it rather
          than in the header. */}
      {tracker80C && (
        <div data-card="" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-3xl border border-border bg-card px-5 py-3.5 text-sm">
          <span className="eyebrow">Section 80C</span>
          <FYSelect />
          <span>
            <Rupees amount={tracker80CTotal} className="font-bold" /> of <Rupees amount={tracker80CLimit} /> used
          </span>
          {tracker80CRemaining > 0 && (
            <span className="text-muted-foreground"><Rupees amount={tracker80CRemaining} /> room left</span>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4 rounded-3xl bg-caution/[0.14] px-5 py-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-caution/[0.2] text-caution-ink">
          <Coins className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="min-w-0 flex-1 text-sm">
          <strong>Looking for gold bonds or gold ETFs?</strong> All gold lives in Assets › Gold, so physical, SGB, ETF and digital gold add up in one place.
        </p>
        <Button asChild variant="outline" className="h-11">
          <Link to="/assets?tab=gold">Open Gold</Link>
        </Button>
      </div>

      {showSIPManager && (
        <ModalScope onClose={() => setShowSIPManager(false)}>
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
            <div role="dialog" aria-modal="true" aria-labelledby="sip-manager-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-border bg-card p-6 shadow-popover">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 id="sip-manager-title" className="text-xl font-semibold">SIP Mandates</h2>
                <div className="flex items-center gap-2">
                  {!isViewingFamilyWide && (
                    <Button variant="outline" onClick={openAddSIP}><Plus className="h-4 w-4" aria-hidden="true" /> Add SIP</Button>
                  )}
                  <Button variant="ghost" size="icon" aria-label="Close" onClick={() => setShowSIPManager(false)}>
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
              {sips.length === 0 ? (
                <EmptyState icon={Repeat} title="No SIP mandates yet" description="Add a SIP and link it to a mutual fund holding." />
              ) : (
                <ul className="divide-y divide-border">
                  {sips.map((sip) => {
                    const debitSource = sip.bankAccount
                      ? `${sip.bankAccount.bankName}${sip.bankAccount.accountNumberLast4 ? ` ··${sip.bankAccount.accountNumberLast4}` : ''}`
                      : 'Not set';
                    return (
                      <li key={sip.id} className="flex items-center gap-3 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold">{sip.fundName}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            <INRDisplay amount={sip.monthlyAmount} /> on day {sip.sipDate} · {sip.status.toLowerCase()} · from {debitSource}
                            {' '}· started {formatDate(sip.startDate)}{sip.endDate ? `, ends ${formatDate(sip.endDate)}` : ''}
                            {sip.userName && isViewingFamilyWide ? ` · ${sip.userName}` : ''}
                          </p>
                        </div>
                        <Button variant="ghost" size="icon" aria-label={`Edit SIP ${sip.fundName}`} onClick={() => openEditSIP(sip)}>
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label={`Delete SIP ${sip.fundName}`} onClick={() => deleteSIPMutation.mutate(sip.id)}>
                          <Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </ModalScope>
      )}

      {/* Add/Edit SIP Form */}
      {showSIPForm && (
        <ModalScope onClose={closeSIPForm}>
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
            <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
              <h2 className="text-xl font-semibold mb-4">{editingSIP ? 'Edit SIP' : 'Add SIP'}</h2>
              <form
                onSubmit={sipForm.handleSubmit((data) => {
                  if (editingSIP) updateSIPMutation.mutate({ id: editingSIP.id, data });
                  else createSIPMutation.mutate(data);
                })}
                className="space-y-4"
              >
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2 space-y-1">
                    <Label>{editingSIP ? 'Linked Investment' : 'Existing Investment (optional)'}</Label>
                    <select {...sipForm.register('investmentId')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      <option value="">{editingSIP ? 'Keep current investment' : 'Create automatically from fund name'}</option>
                      {allInvestments.map((inv) => (
                        <option key={inv.id} value={inv.id}>{inv.name} ({INV_TYPES[inv.type] ?? inv.type})</option>
                      ))}
                    </select>
                    <p className="text-xs text-muted-foreground">
                      {editingSIP ? 'Change only if this SIP should point to a different investment.' : 'Leave this blank to create and link a mutual-fund investment for this SIP.'}
                    </p>
                  </div>
                  <div className="col-span-2 space-y-1"><Label required>Fund Name</Label><Input {...sipForm.register('fundName')} placeholder="e.g. Mirae Asset Large Cap Fund" /></div>
                  <div className="space-y-1"><Label required>Monthly Amount (₹)</Label><Input {...sipForm.register('monthlyAmount')} type="number" /></div>
                  <div className="space-y-1"><Label required>SIP Date (1–28)</Label><Input {...sipForm.register('sipDate')} type="number" min={1} max={28} /></div>
                  <div className="space-y-1"><Label required>Start Date</Label><Input {...sipForm.register('startDate')} type="date" /></div>
                  <div className="space-y-1"><Label>End Date (optional)</Label><Input {...sipForm.register('endDate')} type="date" /></div>
                  <div className="space-y-1">
                    <Label required>Status</Label>
                    <select {...sipForm.register('status')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      <option value="ACTIVE">Active</option>
                      <option value="PAUSED">Paused</option>
                      <option value="STOPPED">Stopped</option>
                    </select>
                  </div>
                  <div className="col-span-2 space-y-1"><Label>Folio Number (optional)</Label><Input {...sipForm.register('folioNumber')} placeholder="Optional" /></div>
                </div>
                <div className="flex justify-end gap-3">
                  <Button type="button" variant="outline" onClick={closeSIPForm}>Cancel</Button>
                  <Button type="submit" disabled={createSIPMutation.isPending || updateSIPMutation.isPending}>
                    {createSIPMutation.isPending || updateSIPMutation.isPending ? 'Saving…' : editingSIP ? 'Save SIP' : 'Add SIP'}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </ModalScope>
      )}

      {addingInvestment && (
        <AddInvestmentDialog
          targetUserId={viewUserId}
          ownerOptions={members.map((m) => ({ id: m.id, name: m.name }))}
          onClose={() => setAddingInvestment(false)}
        />
      )}

      {/* Edit investment form */}
      {showInvForm && editingInvestment && (
        <ModalScope onClose={closeInvestmentForm}>
          <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
            <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
              <h2 className="text-xl font-semibold mb-4">Edit Investment</h2>
              <form
                onSubmit={invForm.handleSubmit((data) => {
                  updateInvMutation.mutate({ id: editingInvestment.id, data });
                })}
                className="space-y-4"
              >
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <Label required>Type</Label>
                    <select {...invForm.register('type')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      {Object.entries(INV_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label required>Currency</Label>
                    <select {...invForm.register('currency')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                      <option value="INR">INR (₹)</option>
                      <option value="USD">USD ($)</option>
                      <option value="GBP">GBP (£)</option>
                      <option value="EUR">EUR (€)</option>
                    </select>
                  </div>
                  <div className="col-span-2 space-y-1"><Label required>Name</Label><Input {...invForm.register('name')} placeholder="Fund name / Stock name" /></div>
                  {shouldShowExchange && (
                    <div className="space-y-1">
                      <Label required>Exchange</Label>
                      <select {...invForm.register('exchange')} className="w-full rounded-md border bg-background px-3 py-2 text-sm">
                        <option value="">— Select —</option>
                        <option value="NSE">NSE</option><option value="BSE">BSE</option>
                        <option value="NYSE">NYSE</option><option value="NASDAQ">NASDAQ</option>
                        <option value="LSE">LSE</option><option value="SGX">SGX</option>
                      </select>
                    </div>
                  )}
                  <div className="space-y-1"><Label required>Units / Qty</Label><Input {...invForm.register('unitsOrQuantity')} type="number" step="0.0001" /></div>
                  <div className="space-y-1"><Label required>Buy Price (per unit)</Label><Input {...invForm.register('purchasePricePerUnit')} type="number" step="0.0001" /></div>
                  {invCurrency !== 'INR' && (
                    <div className="space-y-1">
                      <Label required>Exchange Rate at Purchase (₹/1 {invCurrency})</Label>
                      <Input {...invForm.register('purchaseExchangeRate')} type="number" step="0.01" placeholder="e.g. 83.5" />
                    </div>
                  )}
                  <div className="space-y-1"><Label required>Current Price (per unit)</Label><Input {...invForm.register('currentPricePerUnit')} type="number" step="0.0001" /></div>
                  <div className="space-y-1"><Label required>Purchase Date</Label><Input {...invForm.register('purchaseDate')} type="date" /></div>
                  <div className="space-y-1"><Label>Folio Number (optional)</Label><Input {...invForm.register('folioNumber')} placeholder="Optional" /></div>
                  <div className="space-y-1"><Label>ISIN (optional)</Label><Input {...invForm.register('isin')} placeholder="Optional" /></div>
                  {invType === 'STOCKS_INDIA' && (
                    <>
                      <div className="space-y-1"><Label>NSE Symbol (optional)</Label><Input {...invForm.register('tickerSymbolNSE')} placeholder="Optional" /></div>
                      <div className="space-y-1"><Label>BSE Symbol (optional)</Label><Input {...invForm.register('tickerSymbolBSE')} placeholder="Optional" /></div>
                    </>
                  )}
                  {invType === 'STOCKS_FOREIGN' && (
                    <div className="space-y-1"><Label>Ticker Symbol (optional)</Label><Input {...invForm.register('tickerSymbolForeign')} placeholder="Optional" /></div>
                  )}
                  <div className="col-span-2 space-y-1">
                    <Label>Notes (optional)</Label>
                    <textarea
                      {...invForm.register('notes')}
                      className="min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm"
                      placeholder="Optional"
                    />
                  </div>
                </div>
                <label className="flex items-center gap-2"><input type="checkbox" {...invForm.register('isTaxSaving')} className="rounded" /><span className="text-sm">80C Eligible (ELSS/PPF/NPS etc.)</span></label>
                {Object.keys(invForm.formState.errors).length > 0 && (
                  <p className="text-sm text-destructive">Please check the highlighted investment fields.</p>
                )}
                <div className="flex justify-end gap-3">
                  <Button type="button" variant="outline" onClick={closeInvestmentForm}>Cancel</Button>
                  <Button type="submit" disabled={updateInvMutation.isPending}>
                    {updateInvMutation.isPending ? 'Saving…' : 'Save Investment'}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        </ModalScope>
      )}
    </div>
  );
}
