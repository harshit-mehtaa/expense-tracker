import { useState, type CSSProperties, type MouseEvent } from 'react';
import { chartDelay } from '@/lib/chartUtils';
import { cn } from '@/lib/utils';
import { Rupees } from './parts';

export interface MixSegment {
  key: string;
  label: string;
  value: number;
  color: string;
}

/**
 * A ring split by share, with its legend (dot, name, rupees, percent) beside it: the
 * MIX card on Investments and BY KIND on Gold. The ring is decoration; the legend holds
 * every figure, so the SVG is hidden from assistive tech. Segments at or below zero are
 * dropped: a loss-making class has no share of a value total to draw.
 */
export function MixDonut({ segments, center, centerNote = 'total' }: {
  segments: MixSegment[];
  /** The figure in the hole, e.g. "₹1.30 Cr". */
  center: string;
  centerNote?: string;
}) {
  const [focus, setFocus] = useState<string | null>(null);
  const shown = segments.filter((s) => s.value > 0);
  const total = shown.reduce((sum, s) => sum + s.value, 0);
  const r = 70;
  const circumference = 2 * Math.PI * r;
  // A hairline gap between slices, as drawn; skipped for a single slice so it closes.
  const gap = shown.length > 1 ? 3 : 0;

  let offset = 0;
  let startDeg = 0;
  const slices = shown.map((s) => {
    const share = total > 0 ? s.value / total : 0;
    const len = share * circumference;
    const deg = share * 360;
    const slice = {
      ...s,
      dash: Math.max(len - gap, 0.5),
      offset,
      startDeg,
      endDeg: startDeg + deg,
    };
    offset += len;
    startDeg += deg;
    return slice;
  });

  // Resolve hovered slice geometrically by pointer angle/radius on the SVG, because
  // overlapping full-360° strokeDasharray circles hit-test the last circle everywhere.
  const onSvgMouseMove = (e: MouseEvent<SVGSVGElement>) => {
    if (slices.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * 176 - 88;
    const y = ((e.clientY - rect.top) / rect.height) * 176 - 88;
    const dist = Math.hypot(x, y);
    if (dist < r - 18 || dist > r + 18) {
      setFocus(null);
      return;
    }
    const deg = (Math.atan2(y, x) * (180 / Math.PI) + 450) % 360;
    const hit = slices.find((s) => deg >= s.startDeg && deg <= s.endDeg) ?? slices[slices.length - 1];
    setFocus(hit.key);
  };

  return (
    <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-center sm:gap-5">
      <div className="relative h-[148px] w-[148px] shrink-0">
        <svg
          viewBox="0 0 176 176"
          className="h-full w-full -rotate-90 overflow-visible"
          aria-hidden="true"
          onMouseMove={onSvgMouseMove}
          onMouseLeave={() => setFocus(null)}
        >
          <circle cx="88" cy="88" r={r} fill="none" strokeWidth="24" className="stroke-track" />
          {total > 0 && slices.map((s, i) => {
            const active = focus === s.key;
            const dimmed = focus !== null && !active;
            return (
              <circle
                key={s.key}
                cx="88" cy="88" r={r} fill="none"
                strokeWidth={active ? 28 : 24}
                stroke={s.color}
                strokeDasharray={`${s.dash} ${circumference - s.dash}`}
                strokeDashoffset={-s.offset}
                className={cn(
                  'chart-donut-sweep transition-[stroke-width,opacity] duration-200 ease-out motion-reduce:transition-none',
                  dimmed && 'opacity-30',
                )}
                style={{ ...chartDelay(i, 65), '--donut-c': `${circumference}` } as CSSProperties}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="figure text-xl leading-none">{center}</span>
          <span className="mt-1 text-[11px] text-muted-foreground">{centerNote}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 divide-y divide-border/70">
        {shown.map((s) => (
          <li
            key={s.key}
            onMouseEnter={() => setFocus(s.key)}
            onMouseLeave={() => setFocus(null)}
            className={cn('flex items-center gap-2 py-2 text-[13px] transition-opacity duration-200 motion-reduce:transition-none', focus && focus !== s.key && 'opacity-45')}
          >
            <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: s.color }} />
            <span className="min-w-0 flex-1 truncate text-foreground">{s.label}</span>
            <Rupees amount={s.value} className="shrink-0 font-semibold" />
            <span className="w-11 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
              {total > 0 ? `${((s.value / total) * 100).toFixed(1)}%` : '—'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
