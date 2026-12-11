import { useState, useCallback, type ReactNode } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ArrowUpRight,
  Check,
  IndianRupee,
  Layers,
  Pencil,
  Plus,
  Repeat,
  ShieldCheck,
  Trash2,
  TrendingUp,
  WalletCards,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { CHART_PALETTE } from '@/lib/chartUtils';
import { formatDate, formatNextOccurrence } from '@/lib/dateFormat';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { TablePagination } from '@/components/shared/TablePagination';
import { investmentsApi, type Investment, type SIP } from '@/api/investments';
import { useFY } from '@/contexts/FYContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { PageTabs, tabPanelProps, usePanelId } from '@/components/shared/PageTabs';
import { cn } from '@/lib/utils';
import { CHIP_COLOR_FALLBACK, INVESTMENT_TYPE_COLORS } from '@/lib/chipColors';
import { PageHeader } from '@/components/shared/PageHeader';
import { FYSelect } from '@/components/shared/FYSelect';

const INV_TYPES: Record<string, string> = {
  STOCKS_INDIA: 'Indian Stocks', STOCKS_FOREIGN: 'Foreign Stocks', MUTUAL_FUND: 'Mutual Fund',
  ELSS: 'ELSS', PPF: 'PPF', NPS: 'NPS', EPF: 'EPF', SGB: 'SGB', GOLD_ETF: 'Gold ETF',
  BONDS: 'Bonds', CRYPTO: 'Crypto', OTHER: 'Other',
};

const INVESTMENT_TYPE_VALUES = Object.keys(INV_TYPES) as [keyof typeof INV_TYPES, ...(keyof typeof INV_TYPES)[]];
const EXCHANGE_VALUES = ['NSE', 'BSE', 'NYSE', 'NASDAQ', 'LSE', 'SGX', 'OTHER'] as const;

const optionalString = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().optional(),
);

const optionalPositiveNumber = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? undefined : v),
  z.coerce.number().positive().optional(),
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
  monthlyAmount: z.coerce.number().positive(),
  sipDate: z.coerce.number().int().min(1).max(28),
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
  unitsOrQuantity: z.coerce.number().positive(),
  purchasePricePerUnit: z.coerce.number().positive(),
  purchaseDate: z.string().min(1, 'Required'),
  purchaseExchangeRate: optionalPositiveNumber,
  currentPricePerUnit: z.coerce.number().positive(),
  isTaxSaving: z.boolean().default(false),
  folioNumber: optionalString,
  isin: optionalString,
  tickerSymbolNSE: optionalString,
  tickerSymbolBSE: optionalString,
  tickerSymbolForeign: optionalString,
  notes: optionalString,
});

type SIPForm = z.infer<typeof sipSchema>;
type InvForm = z.infer<typeof invSchema>;

const INVESTMENT_TABS = ['portfolio', 'sip'] as const;
type TabType = (typeof INVESTMENT_TABS)[number];

const PAGE_SIZE = 25;

export default function InvestmentsPage() {
  const { selectedFY } = useFY();
  const qc = useQueryClient();
  // The tab lives in the URL (?tab=sip), so Back, reload and a nav click back to
  // /investments all show the tab the address says.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const tab: TabType = requestedTab && (INVESTMENT_TABS as readonly string[]).includes(requestedTab)
    ? requestedTab as TabType
    : 'portfolio';
  const setTab = (next: TabType) => setSearchParams((prev) => {
    const params = new URLSearchParams(prev);
    if (next === 'portfolio') params.delete('tab');
    else params.set('tab', next);
    return params;
  }, { replace: true });
  const panelId = usePanelId();
  const { isAdmin, viewUserId, members } = useMemberSelector();
  const isViewingFamilyWide = isAdmin && !viewUserId;
  const [showInvForm, setShowInvForm] = useState(false);
  const [editingInvestment, setEditingInvestment] = useState<Investment | null>(null);
  const [editingInvId, setEditingInvId] = useState<string | null>(null);
  const [editInvValue, setEditInvValue] = useState('');
  const [showSIPForm, setShowSIPForm] = useState(false);
  const [editingSIP, setEditingSIP] = useState<SIP | null>(null);
  const [invPage, setInvPage] = useState(1);

  const { data: portfolio } = useQuery({
    queryKey: ['portfolio', viewUserId],
    queryFn: () => investmentsApi.getPortfolioSummary(viewUserId ? { targetUserId: viewUserId } : undefined),
  });
  const { data: invData } = useQuery({
    queryKey: ['investments', viewUserId, { page: invPage, pageSize: PAGE_SIZE }],
    queryFn: () => investmentsApi.getAll({ page: invPage, pageSize: PAGE_SIZE, targetUserId: viewUserId }),
  });
  const investments = invData?.items ?? [];
  const invPagination = invData?.pagination;
  const { data: sips = [] } = useQuery({
    queryKey: ['sips', viewUserId],
    queryFn: () => investmentsApi.getSIPs(viewUserId ? { targetUserId: viewUserId } : undefined),
  });
  const { data: tracker80C } = useQuery({
    queryKey: ['tax-80c', selectedFY, viewUserId],
    queryFn: () => investmentsApi.get80CSummary(selectedFY, viewUserId ? { targetUserId: viewUserId } : undefined),
  });
  // Fetch all investments (unpaginated) for the SIP investmentId dropdown
  const { data: allInvData } = useQuery({
    queryKey: ['investments-all', viewUserId],
    queryFn: () => investmentsApi.getAll({ page: 1, pageSize: 1000, targetUserId: viewUserId }),
  });
  const allInvestments = allInvData?.items ?? [];

  const invForm = useForm<InvForm>({ resolver: zodResolver(invSchema), defaultValues: DEFAULT_INV_FORM });
  const sipForm = useForm<SIPForm>({ resolver: zodResolver(sipSchema), defaultValues: DEFAULT_SIP_FORM });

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
      setShowSIPForm(false);
      setEditingSIP(null);
      sipForm.reset(DEFAULT_SIP_FORM);
    },
  });

  const updateSIPMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: SIPForm }) => investmentsApi.updateSIP(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sips'] });
      invalidateInvestments();
      setShowSIPForm(false);
      setEditingSIP(null);
      sipForm.reset(DEFAULT_SIP_FORM);
    },
  });

  const deleteSIPMutation = useMutation({
    mutationFn: (id: string) => investmentsApi.deleteSIP(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sips'] }),
  });

  const createInvMutation = useMutation({
    mutationFn: (data: InvForm) => investmentsApi.create(buildInvestmentPayload(data), viewUserId ? { targetUserId: viewUserId } : undefined),
    onSuccess: () => {
      invalidateInvestments();
      setInvPage(1);
      setShowInvForm(false);
      setEditingInvestment(null);
      invForm.reset(DEFAULT_INV_FORM);
    },
  });

  const updateInvMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: InvForm }) =>
      investmentsApi.update(id, buildInvestmentPayload(data)),
    onSuccess: () => {
      invalidateInvestments();
      setShowInvForm(false);
      setEditingInvestment(null);
      invForm.reset(DEFAULT_INV_FORM);
    },
  });

  const deleteInvMutation = useMutation({
    mutationFn: investmentsApi.delete,
    onSuccess: () => {
      invalidateInvestments();
      setInvPage(1);
    },
  });

  const updateInvPriceMutation = useMutation({
    mutationFn: ({ id, price }: { id: string; price: number }) =>
      investmentsApi.update(id, { currentPricePerUnit: price }),
    onSuccess: () => {
      invalidateInvestments();
      setEditingInvId(null);
    },
  });

  // Asset allocation pie chart data
  const pieData = portfolio
    ? Object.entries(portfolio.byType).map(([type, val], i) => ({
        name: INV_TYPES[type] ?? type,
        value: val.current,
        color: CHART_PALETTE.categorical[i % CHART_PALETTE.categorical.length],
      })).filter((d) => d.value > 0)
    : [];

  const tabs = [
    { id: 'portfolio' as const, label: 'Portfolio' },
    { id: 'sip' as const, label: `SIP Mandates (${sips.length})` },
  ];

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
    setEditingInvestment(null);
    invForm.reset(DEFAULT_INV_FORM);
    setShowInvForm(true);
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

  const activeSIPs = sips.filter((sip) => sip.status === 'ACTIVE');
  const monthlySIPTotal = activeSIPs.reduce((sum, sip) => sum + Number(sip.monthlyAmount), 0);
  const selectedMember = viewUserId ? members.find((m) => m.id === viewUserId) : null;
  const scopeLabel = isViewingFamilyWide ? 'Whole family' : selectedMember?.name ?? 'My Portfolio';
  const tracker80CTotal = Number(tracker80C?.total ?? 0);
  const tracker80CLimit = Number(tracker80C?.limit ?? 150000);
  const tracker80CPct = Number(tracker80C?.utilized ?? 0);
  const tracker80CRemaining = Math.max(tracker80CLimit - tracker80CTotal, 0);
  const holdingsTotal = invPagination?.total ?? investments.length;
  const allocationTotal = pieData.reduce((sum, item) => sum + Number(item.value), 0);
  const sipByInvestmentId = new Map<string, SIP>();
  sips.forEach((sip) => {
    if (sip.investment?.id) sipByInvestmentId.set(sip.investment.id, sip);
  });

  function statusClasses(status: string) {
    switch (status) {
      case 'ACTIVE':
        return 'bg-success/[0.12] text-success-ink';
      case 'PAUSED':
        return 'bg-caution/[0.12] text-caution-ink';
      case 'MATURED':
      case 'CLOSED':
      case 'STOPPED':
        return 'bg-muted text-muted-foreground';
      case 'BROKEN':
        return 'bg-danger/[0.12] text-danger-ink';
      default:
        return 'bg-muted text-muted-foreground';
    }
  }

  function renderOwnerBadge(ownerName?: string | null) {
    if (!isViewingFamilyWide || !ownerName) return null;
    return (
      <span className="inline-flex max-w-full items-center rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
        <span className="truncate">{ownerName}</span>
      </span>
    );
  }

  function formatCompactNumber(value: number) {
    return Number(value).toLocaleString('en-IN', { maximumFractionDigits: 4 });
  }

  function getInvestmentInitials(name: string) {
    const words = name.split(/\s+/).map((word) => word.trim()).filter(Boolean);
    if (words.length === 0) return 'IN';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return words.slice(0, 2).map((word) => word[0]).join('').toUpperCase();
  }

  function getHoldingAccent(index: number) {
    return CHART_PALETTE.categorical[index % CHART_PALETTE.categorical.length];
  }

  function renderMetricCard({
    label,
    value,
    helper,
    icon: Icon,
    accentClass,
    valueClassName,
  }: {
    label: string;
    value: ReactNode;
    helper: ReactNode;
    icon: LucideIcon;
    accentClass: string;
    valueClassName?: string;
  }) {
    return (
      <div data-card="" className="min-w-0 rounded-2xl border border-border bg-card p-5">
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', accentClass)} />
            {label}
          </p>
          <Icon className="h-4 w-4 text-faint" aria-hidden="true" />
        </div>
        <div className={cn('mt-2 font-display text-[28px] font-bold leading-tight tabular-nums', valueClassName)}>{value}</div>
        <div className="mt-1 text-xs text-muted-foreground">{helper}</div>
      </div>
    );
  }

  function renderCurrentPriceEditor(inv: Investment) {
    if (editingInvId === inv.id) {
      return (
        <div className="mt-1 flex items-center gap-1">
          <span className="text-xs text-muted-foreground">{inv.currency}</span>
          <Input
            type="number"
            value={editInvValue}
            onChange={(e) => setEditInvValue(e.target.value)}
            className="h-7 min-w-0 text-xs"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const p = Number(editInvValue);
                if (p > 0) updateInvPriceMutation.mutate({ id: inv.id, price: p });
              }
              if (e.key === 'Escape') setEditingInvId(null);
            }}
          />
          <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => {
            const p = Number(editInvValue);
            if (p > 0) updateInvPriceMutation.mutate({ id: inv.id, price: p });
          }}>
            <Check className="h-3 w-3 text-success-ink" />
          </Button>
          <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => setEditingInvId(null)}>
            <X className="h-3 w-3" />
          </Button>
        </div>
      );
    }

    return (
      <div className="group mt-1 flex items-center gap-1">
        <span className="truncate font-semibold">{inv.currency} {formatCompactNumber(Number(inv.currentPricePerUnit))}</span>
        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
          onClick={() => { setEditingInvId(inv.id); setEditInvValue(String(inv.currentPricePerUnit)); }}
          title={`Update price (${inv.currency}/unit)`}
        >
          <Pencil className="h-3 w-3" />
        </Button>
      </div>
    );
  }

  function renderHoldingRow(inv: Investment, index: number) {
    const linkedSip = sipByInvestmentId.get(inv.id);
    const accent = getHoldingAccent(index);

    return (
      <div key={inv.id} className="grid gap-4 border-b p-4 last:border-b-0 xl:grid-cols-[minmax(220px,1.15fr)_minmax(360px,1.65fr)_auto] xl:items-center">
        <div className="flex min-w-0 gap-3">
          <span
            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white shadow-sm"
            style={{ backgroundColor: accent }}
            aria-hidden="true"
          >
            {getInvestmentInitials(inv.name)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate font-semibold">{inv.name}</p>
              <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', INVESTMENT_TYPE_COLORS[inv.type] ?? CHIP_COLOR_FALLBACK)}>{INV_TYPES[inv.type] ?? inv.type}</span>
              {inv.isTaxSaving && <span className="rounded-full bg-success/[0.12] px-2 py-0.5 text-xs font-medium text-success-ink">80C</span>}
              {linkedSip && (
                <span className="rounded-full bg-success/[0.12] px-2 py-0.5 text-xs font-medium text-success-ink">
                  SIP <INRDisplay amount={linkedSip.monthlyAmount} />
                </span>
              )}
              {renderOwnerBadge(inv.userName)}
            </div>
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {formatCompactNumber(Number(inv.unitsOrQuantity))} units · Buy {inv.currency} {formatCompactNumber(Number(inv.purchasePricePerUnit))} · {formatDate(inv.purchaseDate)}
              {inv.currency !== 'INR' && ` · ${inv.currency}${inv.exchange ? ` · ${inv.exchange}` : ''}`}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          <div className="min-w-0 rounded-md border bg-muted/30 p-2.5">
            <p className="text-xs text-muted-foreground">Invested</p>
            <INRDisplay amount={inv.investedINR} short className="font-semibold" />
          </div>
          <div className="min-w-0 rounded-md border bg-muted/30 p-2.5">
            <p className="text-xs text-muted-foreground">Current</p>
            <INRDisplay amount={inv.currentValueINR} short className="font-semibold" />
          </div>
          <div className="min-w-0 rounded-md border bg-muted/30 p-2.5">
            <p className="text-xs text-muted-foreground">P&L</p>
            <INRDisplay amount={inv.gainINR} short colorCode className="font-semibold" />
            <p className={cn('text-xs', inv.gainPct >= 0 ? 'text-success-ink' : 'text-danger-ink')}>
              {inv.gainPct >= 0 ? '+' : ''}{inv.gainPct.toFixed(2)}%
            </p>
          </div>
          <div className="min-w-0 rounded-md border bg-muted/30 p-2.5">
            <p className="text-xs text-muted-foreground">Price</p>
            {renderCurrentPriceEditor(inv)}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-1">
          <Button variant="ghost" size="icon" onClick={() => openEditInvestment(inv)} title="Edit investment">
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => deleteInvMutation.mutate(inv.id)} title="Delete investment">
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        </div>
      </div>
    );
  }

  const actionItems = [
    tracker80CRemaining > 0
      ? { title: '80C room available', detail: <><INRDisplay amount={tracker80CRemaining} /> remaining for FY {selectedFY}</> }
      : null,
    activeSIPs.length > 0
      ? { title: 'Upcoming SIP cycle', detail: `${activeSIPs.length} active SIP mandate${activeSIPs.length > 1 ? 's' : ''} totaling monthly commitments` }
      : null,
  ].filter(Boolean) as Array<{ title: string; detail: ReactNode }>;

  // FD and RD moved to Accounts & deposits; old ?tab=fd / ?tab=rd links follow them.
  if (requestedTab === 'fd' || requestedTab === 'rd') return <Navigate to="/accounts?tab=deposits" replace />;

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <PageHeader
          eyebrow={<>{scopeLabel} · {holdingsTotal} holdings · {activeSIPs.length} active SIPs</>}
          title="Investments"
          actions={<>
            <FYSelect />
            {!isViewingFamilyWide && (
              <Button className="h-11" onClick={openAddInvestment}><Plus className="h-4 w-4 mr-1" /> Add Investment</Button>
            )}
            {tab === 'sip' && !isViewingFamilyWide && (
              <Button variant="outline" className="h-11" onClick={openAddSIP}><Plus className="h-4 w-4 mr-1" /> Add SIP</Button>
            )}
          </>}
        >
          <div className="flex flex-wrap gap-2">
            <span className="rounded-full border bg-background px-2 py-0.5 text-xs font-medium text-muted-foreground">
              XIRR {portfolio?.xirr != null ? `${(portfolio.xirr * 100).toFixed(2)}%` : '—'}
            </span>
            <span className="rounded-full border bg-background px-2 py-0.5 text-xs font-medium text-muted-foreground">
              80C <INRDisplay amount={tracker80CTotal} />
            </span>
          </div>
        </PageHeader>

        {portfolio && (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {renderMetricCard({
              label: 'Current Value',
              value: <INRDisplay amount={portfolio.totalCurrentValue} headline />,
              helper: 'Marked-to-market value',
              icon: WalletCards,
              accentClass: 'bg-info',
            })}
            {renderMetricCard({
              label: 'Invested',
              value: <INRDisplay amount={portfolio.totalInvested} headline />,
              helper: 'Original cost basis',
              icon: IndianRupee,
              accentClass: 'bg-caution',
            })}
            {renderMetricCard({
              label: 'P&L',
              value: (
                <INRDisplay
                  amount={portfolio.absoluteGain}
                  headline
                  colorCode
                  className={cn(portfolio.absoluteGain >= 0 ? 'text-success-ink' : 'text-danger-ink')}
                />
              ),
              helper: (
                <span className={portfolio.absoluteReturnPct >= 0 ? 'text-success-ink' : 'text-danger-ink'}>
                  {portfolio.absoluteReturnPct >= 0 ? '+' : ''}{portfolio.absoluteReturnPct.toFixed(2)}% absolute return
                </span>
              ),
              icon: ArrowUpRight,
              accentClass: portfolio.absoluteGain >= 0 ? 'bg-success' : 'bg-danger',
            })}
            {renderMetricCard({
              label: 'Monthly SIP',
              value: <INRDisplay amount={monthlySIPTotal} headline />,
              helper: `${activeSIPs.length} active mandate${activeSIPs.length === 1 ? '' : 's'}`,
              icon: Repeat,
              accentClass: 'bg-violet',
            })}
          </div>
        )}
      </div>

      <PageTabs label="Investments sections" tabs={tabs} value={tab} onChange={setTab} panelId={panelId} />

      <div {...tabPanelProps(panelId, tab)} className="space-y-6">
      {tab === 'portfolio' && (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
            <div className="flex items-center justify-between gap-3 border-b bg-muted/20 p-4">
              <div>
                <h2 className="font-semibold">Priority Holdings</h2>
                <p className="text-xs text-muted-foreground">Inline price updates, full edit actions, and linked SIP status.</p>
              </div>
              <span className="rounded-full border bg-background px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {holdingsTotal} total
              </span>
            </div>

            {investments.length === 0 ? (
              <div className="p-10 text-center">
                <TrendingUp className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
                <p className="font-medium">No investments yet</p>
                <p className="mt-1 text-sm text-muted-foreground">Add stocks, mutual funds, ELSS, or other investments.</p>
              </div>
            ) : (
              <div>{investments.map(renderHoldingRow)}</div>
            )}

            {invPagination && invPagination.total > PAGE_SIZE && (
              <div className="border-t p-3">
                <TablePagination
                  page={invPage}
                  pageSize={PAGE_SIZE}
                  total={invPagination.total}
                  onPageChange={setInvPage}
                />
              </div>
            )}
          </div>

          <aside className="space-y-4">
            <div data-card="" className="rounded-[18px] border border-border bg-card p-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 font-semibold"><Layers className="h-4 w-4" /> Asset Allocation</h3>
                <span className="rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                  {pieData.length} classes
                </span>
              </div>
              {pieData.length > 0 ? (
                <div className="space-y-3">
                  {pieData.map((entry) => {
                    const pct = allocationTotal > 0 ? (Number(entry.value) / allocationTotal) * 100 : 0;
                    return (
                      <div key={entry.name} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <span className="flex min-w-0 items-center gap-2 font-medium">
                            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
                            <span className="truncate">{entry.name}</span>
                          </span>
                          <span className="shrink-0 text-muted-foreground">{pct.toFixed(1)}%</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${Math.max(Math.min(pct, 100), 3)}%`, backgroundColor: entry.color }}
                          />
                        </div>
                        <INRDisplay amount={Number(entry.value)} short className="text-xs font-medium" />
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="py-6 text-center text-sm text-muted-foreground">No investments added yet</p>
              )}
            </div>

            {tracker80C && (
              <div data-card="" className="rounded-[18px] border border-border bg-card p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4" /> 80C Utilization</h3>
                    <p className="text-xs text-muted-foreground">FY {selectedFY}</p>
                  </div>
                  <span className={cn(
                    'rounded-full px-2 py-0.5 text-xs font-semibold',
                    tracker80CPct >= 100
                      ? 'bg-danger/[0.12] text-danger-ink'
                      : tracker80CPct >= 80
                      ? 'bg-caution/[0.12] text-caution-ink'
                      : 'bg-success/[0.12] text-success-ink',
                  )}>
                    {Math.min(tracker80CPct, 100).toFixed(0)}%
                  </span>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      'h-full rounded-full',
                      tracker80CPct >= 100 ? 'bg-danger' : tracker80CPct >= 80 ? 'bg-caution' : 'bg-success',
                    )}
                    style={{ width: `${Math.min(tracker80CPct, 100)}%` }}
                  />
                </div>
                <p className="mt-3 text-sm text-muted-foreground">
                  <INRDisplay amount={tracker80CTotal} /> used of <INRDisplay amount={tracker80CLimit} />.
                </p>
                {tracker80CRemaining > 0 && (
                  <p className="mt-1 text-xs text-warning-ink"><INRDisplay amount={tracker80CRemaining} /> still available.</p>
                )}
              </div>
            )}

            <div data-card="" className="rounded-[18px] border border-border bg-card p-4">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h3 className="font-semibold">Action Items</h3>
                <span className="rounded-full border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                  {actionItems.length}
                </span>
              </div>
              {actionItems.length > 0 ? (
                <div className="space-y-3">
                  {actionItems.map((item) => (
                    <div key={item.title} className="rounded-md border bg-muted/30 p-3">
                      <p className="text-sm font-medium">{item.title}</p>
                      <div className="mt-1 text-xs text-muted-foreground">{item.detail}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-md border bg-muted/30 p-3 text-sm text-muted-foreground">No portfolio actions need attention.</p>
              )}
            </div>
          </aside>
        </div>
      )}

      {tab === 'sip' && (
        <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <div className="flex flex-col gap-3 border-b bg-muted/20 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold">SIP Mandates</h2>
              <p className="text-xs text-muted-foreground">Monthly schedules linked to portfolio holdings.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full border bg-background px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {activeSIPs.length} active
              </span>
              <span className="rounded-full border bg-background px-2 py-0.5 text-xs font-medium text-muted-foreground">
                <INRDisplay amount={monthlySIPTotal} short /> monthly
              </span>
            </div>
          </div>

          {sips.length === 0 ? (
            <div className="p-10 text-center">
              <Repeat className="mx-auto mb-4 h-10 w-10 text-muted-foreground" />
              <p className="font-medium">No SIP mandates yet</p>
              <p className="mt-1 text-sm text-muted-foreground">Add SIPs from here and link them to mutual fund holdings.</p>
            </div>
          ) : (
            <div className="divide-y">
              {sips.map((sip) => {
                const linkedHolding = sip.investment?.name || sip.fundName;
                const debitSource = sip.bankAccount
                  ? `${sip.bankAccount.bankName}${sip.bankAccount.accountNumberLast4 ? ` •••• ${sip.bankAccount.accountNumberLast4}` : ''}`
                  : 'Not set';

                return (
                  <div
                    key={sip.id}
                    className="grid gap-4 p-4 lg:grid-cols-[minmax(240px,1.2fr)_minmax(360px,1.6fr)_auto] lg:items-center"
                  >
                    <div className="flex min-w-0 gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-success/[0.12] text-success-ink">
                        <Repeat className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-semibold">{sip.fundName}</p>
                          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Mandate</span>
                          <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', statusClasses(sip.status))}>
                            {sip.status}
                          </span>
                          {renderOwnerBadge(sip.userName)}
                        </div>
                        <p className="mt-1 truncate text-xs text-muted-foreground">
                          Holding: {linkedHolding}{sip.folioNumber ? ` · Folio ${sip.folioNumber}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-5">
                      <div className="rounded-md border bg-muted/30 p-2.5">
                        <p className="text-xs text-muted-foreground">Monthly</p>
                        <INRDisplay amount={sip.monthlyAmount} short className="font-semibold" />
                      </div>
                      <div className="rounded-md border bg-muted/30 p-2.5">
                        <p className="text-xs text-muted-foreground">Next Debit</p>
                        <p className="font-semibold">{formatNextOccurrence(sip.sipDate)}</p>
                      </div>
                      <div className="rounded-md border bg-muted/30 p-2.5">
                        <p className="text-xs text-muted-foreground">Started</p>
                        <p className="font-semibold">{formatDate(sip.startDate)}</p>
                      </div>
                      <div className="rounded-md border bg-muted/30 p-2.5">
                        <p className="text-xs text-muted-foreground">Ends</p>
                        <p className="font-semibold">{sip.endDate ? formatDate(sip.endDate) : 'Ongoing'}</p>
                      </div>
                      <div className="rounded-md border bg-muted/30 p-2.5 md:col-span-1">
                        <p className="text-xs text-muted-foreground">Debit Source</p>
                        <p className="truncate font-semibold">{debitSource}</p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center justify-end gap-1">
                      <Button variant="ghost" size="icon" onClick={() => openEditSIP(sip)} title="Edit SIP mandate">
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => deleteSIPMutation.mutate(sip.id)} title="Delete SIP mandate">
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      </div>

      {/* Add/Edit SIP Form */}
      {showSIPForm && (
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
      )}

      {/* Add Investment Form */}
      {showInvForm && (
        <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px] flex items-center justify-center z-50 p-4">
          <div role="dialog" aria-modal="true" className="bg-card rounded-3xl border border-border shadow-popover w-full max-w-lg max-h-[90vh] overflow-y-auto p-6">
            <h2 className="text-xl font-semibold mb-4">{editingInvestment ? 'Edit Investment' : 'Add Investment'}</h2>
            <form
              onSubmit={invForm.handleSubmit((data) => {
                if (editingInvestment) updateInvMutation.mutate({ id: editingInvestment.id, data });
                else createInvMutation.mutate(data);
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
                <Button type="submit" disabled={createInvMutation.isPending || updateInvMutation.isPending}>
                  {createInvMutation.isPending || updateInvMutation.isPending
                    ? 'Saving…'
                    : editingInvestment ? 'Save Investment' : 'Add Investment'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
