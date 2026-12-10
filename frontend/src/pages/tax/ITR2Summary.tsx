import { useQuery } from '@tanstack/react-query';
import { taxApi } from '@/api/tax';
import { formatINR } from '@/lib/indianFormat';
import { CHIP_COLOR_FALLBACK, REGIME_COLORS } from '@/lib/chipColors';

const formatCurrency = formatINR;

interface Props {
  fy: string;
  viewUserId?: string;
}

export default function ITR2Summary({ fy, viewUserId }: Props) {
  const { data: summary, isLoading } = useQuery({
    queryKey: ['itr2-summary', fy, viewUserId],
    queryFn: () => taxApi.getITR2Summary(fy, viewUserId),
  });

  if (isLoading) return <div className="text-center py-8 text-faint">Loading ITR-2 summary...</div>;
  if (!summary) return null;

  const rows = [
    {
      schedule: 'Schedule CG',
      label: 'Capital Gains',
      stcg: summary.scheduleCG.stcg.total,
      ltcg: summary.scheduleCG.ltcg.total,
      taxable: summary.scheduleCG.totalTaxableGain,
      notes: `${summary.scheduleCG.entryCount} entries`,
    },
    {
      schedule: 'Schedule OS',
      label: 'Other Sources',
      stcg: null,
      ltcg: null,
      taxable: summary.scheduleOS.taxableTotal,
      notes: summary.scheduleOS.deduction80TTA > 0
        ? `80TTA: −${formatCurrency(summary.scheduleOS.deduction80TTA)}`
        : '',
    },
    {
      schedule: 'Schedule HP',
      label: 'House Property',
      stcg: null,
      ltcg: null,
      taxable: summary.scheduleHP.taxableHPIncome,
      notes: summary.scheduleHP.hpLossSetOff > 0
        ? `Loss set-off: −${formatCurrency(summary.scheduleHP.hpLossSetOff)}`
        : summary.scheduleHP.totalHPIncome < 0 ? 'Carried forward loss' : '',
    },
  ];

  const totalTaxable = rows.reduce((s, r) => s + (r.taxable ?? 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h3 className="font-medium text-subtle">ITR-2 Schedule Overview</h3>
        <span className={`text-xs px-2 py-1 rounded-full font-medium ${REGIME_COLORS[summary.regime] ?? CHIP_COLOR_FALLBACK}`}>
          {summary.regime} Regime
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground border-b bg-muted/60">
              <th className="px-3 py-2">Schedule</th>
              <th className="px-3 py-2">Income Head</th>
              <th className="px-3 py-2 text-right">STCG</th>
              <th className="px-3 py-2 text-right">LTCG</th>
              <th className="px-3 py-2 text-right">Taxable Amount</th>
              <th className="px-3 py-2 text-right text-faint">Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.schedule} className="border-b hover:bg-muted/60">
                <td className="px-3 py-3 font-medium text-foreground">{r.schedule}</td>
                <td className="px-3 py-3 text-muted-foreground">{r.label}</td>
                <td className="px-3 py-3 text-right">
                  {r.stcg !== null ? formatCurrency(r.stcg) : '—'}
                </td>
                <td className="px-3 py-3 text-right">
                  {r.ltcg !== null ? formatCurrency(r.ltcg) : '—'}
                </td>
                <td className={`px-3 py-3 text-right font-medium ${(r.taxable ?? 0) < 0 ? 'text-danger-ink' : 'text-foreground'}`}>
                  {formatCurrency(Math.abs(r.taxable ?? 0))}
                  {(r.taxable ?? 0) < 0 ? ' (loss)' : ''}
                </td>
                <td className="px-3 py-3 text-right text-xs text-faint">{r.notes}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="bg-info/[0.08] font-semibold">
              <td className="px-3 py-3 text-info-ink" colSpan={4}>
                Total Additional Taxable Income
                {totalTaxable < 0 && (
                  <span className="ml-2 text-xs font-normal text-caution-ink">(CG/HP losses cannot offset salary — add to salary separately)</span>
                )}
              </td>
              <td className="px-3 py-3 text-right text-info-ink">{formatCurrency(Math.max(totalTaxable, 0))}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* CG breakdown detail */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white border rounded-lg p-4">
          <p className="text-sm font-medium text-subtle mb-3">Capital Gains Breakdown</p>
          <div className="space-y-2 text-sm">
            <BreakdownRow label="STCG on Equity (15%)" value={summary.scheduleCG.stcg.equity15Pct} />
            <BreakdownRow label="STCG Other (Slab)" value={summary.scheduleCG.stcg.other} />
            <BreakdownRow label="LTCG Equity Sec 112A (10%)" value={summary.scheduleCG.ltcg.equity10Pct} note="After ₹1L exemption" />
            <BreakdownRow label="LTCG with Indexation (20%)" value={summary.scheduleCG.ltcg.withIndexation} />
            {summary.scheduleCG.ltcg.debtMFSlab > 0 && (
              <BreakdownRow label="Debt MF (Slab rate)" value={summary.scheduleCG.ltcg.debtMFSlab} />
            )}
            {summary.scheduleCG.ltcg.foreign20Pct > 0 && (
              <BreakdownRow label="Foreign Equity LTCG (20%)" value={summary.scheduleCG.ltcg.foreign20Pct} note="No indexation" />
            )}
          </div>
        </div>

        <div className="bg-white border rounded-lg p-4">
          <p className="text-sm font-medium text-subtle mb-3">Other Sources Breakdown</p>
          <div className="space-y-2 text-sm">
            <BreakdownRow label="FD Interest" value={summary.scheduleOS.breakdown.fdInterest} />
            <BreakdownRow label="RD Interest" value={summary.scheduleOS.breakdown.rdInterest} />
            <BreakdownRow label="Savings Interest" value={summary.scheduleOS.breakdown.savingsInterest} />
            <BreakdownRow label="Dividend" value={summary.scheduleOS.breakdown.dividend} />
            <BreakdownRow label="Gift" value={summary.scheduleOS.breakdown.gift} />
            <BreakdownRow label="Other" value={summary.scheduleOS.breakdown.other} />
            {summary.scheduleOS.foreignDividend > 0 && (
              <BreakdownRow label="Foreign Dividend" value={summary.scheduleOS.foreignDividend} />
            )}
            {summary.scheduleOS.deduction80TTA > 0 && (
              <BreakdownRow label="Less: 80TTA Deduction" value={-summary.scheduleOS.deduction80TTA} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function BreakdownRow({ label, value, note }: { label: string; value: number; note?: string }) {
  if (value === 0) return null;
  return (
    <div className="flex justify-between items-center">
      <span className="text-muted-foreground">
        {label}
        {note && <span className="text-xs text-faint ml-1">({note})</span>}
      </span>
      <span className={`font-medium ${value < 0 ? 'text-success-ink' : 'text-foreground'}`}>
        {value < 0 ? '−' : ''}{formatCurrency(Math.abs(value))}
      </span>
    </div>
  );
}
