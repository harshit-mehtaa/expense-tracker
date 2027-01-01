import { useMemo } from 'react';
import {
  ComposedChart, Bar, Line, AreaChart, Area, LineChart,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  type TooltipProps,
} from 'recharts';
import {
  CHART_PALETTE,
  CHART_ANIMATION,
  shouldAnimateCharts,
  chartDelay,
  CustomTooltip,
  AXIS_STYLE,
  GRID_STYLE,
} from '@/lib/chartUtils';
import { formatINRShort } from '@/lib/indianFormat';
import { FY_MONTHS, savingsRate, type CategorySeries } from '@/lib/reportMaths';
import { compactRupees } from '@/components/investments/parts';
import { amountsHidden, HIDDEN_AMOUNT } from '@/lib/indianFormat';
import { cn } from '@/lib/utils';

/**
 * Reports' three line-and-bar charts. Each sits in a `min-w-0 overflow-hidden` box so
 * it shrinks with the page (see chartContainers.test.ts), and each carries a one-line
 * text alternative: the SVG says nothing to a screen reader.
 */

const pctFormatter = (v: number) => `${Math.round(v)}%`;

export interface MoneyMonth {
  month: string;
  income: number;
  expense: number;
}

/**
 * MONEY IN VS MONEY OUT: income and spending bars per month, and the share of income
 * kept as a line on its own 0–100% axis. A month with no income has no share to plot,
 * so the line skips it rather than drawing a misleading 0%.
 */
export function MoneyInOutChart({ months, partialLast, summary, showSaved = true, height = 300 }: {
  months: MoneyMonth[];
  /** Draws the share of income kept as a line; off where a savings-rate card says it instead. */
  showSaved?: boolean;
  height?: number;
  /** The last month is still running: its label gets an asterisk. */
  partialLast: boolean;
  summary: string;
}) {
  const data = useMemo(
    () => months.map((m, i) => ({
      label: partialLast && i === months.length - 1 ? `${m.month}*` : m.month,
      income: m.income,
      expense: m.expense,
      saved: m.income > 0 ? Math.max(-100, ((m.income - m.expense) / m.income) * 100) : null,
    })),
    [months, partialLast],
  );
  const animate = shouldAnimateCharts();
  return (
    <div role="img" aria-label={summary} className="min-w-0 overflow-hidden">
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barGap={4}>
          <CartesianGrid {...GRID_STYLE} />
          <XAxis dataKey="label" {...AXIS_STYLE} />
          <YAxis yAxisId="money" tickFormatter={(v) => formatINRShort(Number(v)).replace('.00', '')} width={64} {...AXIS_STYLE} />
          {showSaved && <YAxis yAxisId="pct" orientation="right" domain={[0, 100]} allowDataOverflow tickFormatter={pctFormatter} width={44} {...AXIS_STYLE} />}
          <Tooltip content={<MoneyTooltip />} />
          <Bar yAxisId="money" dataKey="income" name="Money in" fill={CHART_PALETTE.income} radius={[4, 4, 0, 0]} maxBarSize={30} isAnimationActive={animate} {...CHART_ANIMATION} />
          <Bar yAxisId="money" dataKey="expense" name="Money out" fill={CHART_PALETTE.expense} radius={[4, 4, 0, 0]} maxBarSize={30} isAnimationActive={animate} {...CHART_ANIMATION} />
          {showSaved && (
            <Line yAxisId="pct" dataKey="saved" name="Saved, % of income" stroke={CHART_PALETTE.net} strokeWidth={2.5}
              dot={{ r: 4, strokeWidth: 2, fill: 'hsl(var(--card))' }} connectNulls={false} isAnimationActive={animate} {...CHART_ANIMATION} />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** The shared tooltip's look, except the saved line reads as a percentage, not rupees. */
function MoneyTooltip({ active, payload, label }: TooltipProps<number, string>) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="min-w-[160px] rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm text-card-foreground shadow-xl">
      <p className="mb-1 border-b border-border pb-1 font-semibold text-foreground">{label}</p>
      {payload.map((entry) => (
        <div key={String(entry.dataKey)} className="flex items-center justify-between gap-4">
          <span className="text-muted-foreground">{entry.name}</span>
          <span className="font-medium tabular-nums">
            {entry.dataKey === 'saved'
              ? (entry.value == null ? '—' : pctFormatter(Number(entry.value)))
              : formatINRShort(Number(entry.value ?? 0))}
          </span>
        </div>
      ))}
    </div>
  );
}

/** NET WORTH: the monthly snapshots inside the FY, as a soft area under a line. */
export function NetWorthLine({ points, summary }: { points: Array<{ label: string; value: number }>; summary: string }) {
  const animate = shouldAnimateCharts();
  return (
    <div role="img" aria-label={summary} className="min-w-0 overflow-hidden">
      <ResponsiveContainer width="100%" height={180}>
        <AreaChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid {...GRID_STYLE} />
          <XAxis dataKey="label" {...AXIS_STYLE} />
          <YAxis domain={['auto', 'auto']} tickFormatter={(v) => formatINRShort(Number(v))} width={72} {...AXIS_STYLE} />
          <Tooltip content={<CustomTooltip formatter={(v) => formatINRShort(Number(v))} />} />
          <Area type="monotone" dataKey="value" name="Net worth" stroke={CHART_PALETTE.net} strokeWidth={2.5}
            fill={CHART_PALETTE.net} fillOpacity={0.1} isAnimationActive={animate} {...CHART_ANIMATION} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** SPENDING VS BUDGET: cumulative spending as a solid line, the budget's pace dashed. */
export function BudgetRunningChart({ spent, pace, summary }: { spent: number[]; pace: number[]; summary: string }) {
  const data = useMemo(
    () => spent.map((s, i) => ({ label: FY_MONTHS[i], spent: s, pace: pace[i] })),
    [spent, pace],
  );
  const animate = shouldAnimateCharts();
  return (
    <div role="img" aria-label={summary} className="min-w-0 overflow-hidden">
      <ResponsiveContainer width="100%" height={220}>
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid {...GRID_STYLE} />
          <XAxis dataKey="label" {...AXIS_STYLE} />
          <YAxis tickFormatter={(v) => formatINRShort(Number(v)).replace('.00', '')} width={64} {...AXIS_STYLE} />
          <Tooltip content={<CustomTooltip formatter={(v) => formatINRShort(Number(v))} />} />
          <Line dataKey="pace" name="Budget pace" stroke="hsl(var(--muted-foreground))" strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={animate} {...CHART_ANIMATION} />
          <Line dataKey="spent" name="Spent" stroke={CHART_PALETTE.expense} strokeWidth={2.5} dot={false} isAnimationActive={animate} {...CHART_ANIMATION} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** A coloured key entry for a chart's legend row. */
export function LegendKey({ color, label, line, dashed }: { color: string; label: string; line?: boolean; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
      <span
        aria-hidden="true"
        className={line ? 'h-0 w-4 border-t-[3px]' : 'h-2.5 w-2.5 rounded-[3px]'}
        style={line ? { borderColor: color, borderTopStyle: dashed ? 'dashed' : 'solid' } : { backgroundColor: color }}
      />
      {label}
    </span>
  );
}

/**
 * WHERE SPENDING WENT: one horizontal bar per category, longest first, each against the
 * largest. The list is its own text alternative: every bar has its name and amount.
 */
export function CategoryBars({ series }: { series: CategorySeries[] }) {
  const max = Math.max(...series.map((s) => s.total), 1);
  return (
    <ul className="space-y-2.5">
      {series.map((s, i) => (
        <li key={s.id} className="grid grid-cols-[minmax(0,140px)_1fr_84px] items-center gap-3 text-[13.5px]">
          <span className="truncate" title={s.name}>{s.name}</span>
          <div aria-hidden="true" className="h-3 overflow-hidden rounded-full bg-track">
            <div className="chart-bar-x h-full rounded-full transition-[width] duration-300 ease-out" style={{ ...chartDelay(i, 40), width: `${Math.max((s.total / max) * 100, 1)}%`, backgroundColor: s.color }} />
          </div>
          <span className="text-right font-semibold tabular-nums">{compactRupees(s.total)}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * SAVINGS RATE: the share of each month's income kept, as columns. A month that spent
 * more than came in has a red label and no column; a month with no income says so.
 */
export function SavingsRateBars({ months, partialLast }: { months: MoneyMonth[]; partialLast: boolean }) {
  const rates = months.map((m) => savingsRate(m.income, m.expense));
  const label = (r: number | null) => (r === null ? '—' : amountsHidden() ? HIDDEN_AMOUNT : `${r}%`);
  return (
    <div>
      <ol className="flex h-[180px] items-end gap-2">
        {months.map((m, i) => {
          const r = rates[i];
          const last = partialLast && i === months.length - 1;
          return (
            <li key={m.month} aria-label={`${m.month}: ${r === null ? 'no income' : `${r}% of income kept`}`} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
              <span className={cn('mb-1 text-[11.5px] font-semibold tabular-nums', r !== null && r < 0 && 'text-danger-ink', r === null && 'text-muted-foreground')}>{label(r)}</span>
              <div
                aria-hidden="true"
                className={cn('chart-bar-y w-full max-w-[34px] rounded-t-[6px] bg-success transition-[height] duration-300 ease-out', last && 'opacity-55')}
                style={{ ...chartDelay(i, 40), height: `${r !== null && r > 0 ? Math.min(r, 100) : 0}%` }}
              />
            </li>
          );
        })}
      </ol>
      <div aria-hidden="true" className="mt-2 flex gap-2 text-[12px] text-muted-foreground">
        {months.map((m, i) => <span key={m.month} className="min-w-0 flex-1 text-center">{m.month}{partialLast && i === months.length - 1 ? '*' : ''}</span>)}
      </div>
    </div>
  );
}
