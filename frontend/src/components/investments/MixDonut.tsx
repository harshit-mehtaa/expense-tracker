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
  const shown = segments.filter((s) => s.value > 0);
  const total = shown.reduce((sum, s) => sum + s.value, 0);
  const r = 70;
  const circumference = 2 * Math.PI * r;
  // A hairline gap between slices, as drawn; skipped for a single slice so it closes.
  const gap = shown.length > 1 ? 3 : 0;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-center sm:gap-8">
      <div className="relative h-[176px] w-[176px] shrink-0">
        <svg viewBox="0 0 176 176" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle cx="88" cy="88" r={r} fill="none" strokeWidth="24" className="stroke-track" />
          {total > 0 && shown.map((s) => {
            const len = (s.value / total) * circumference;
            const dash = Math.max(len - gap, 0.5);
            const el = (
              <circle
                key={s.key}
                cx="88" cy="88" r={r} fill="none" strokeWidth="24"
                stroke={s.color}
                strokeDasharray={`${dash} ${circumference - dash}`}
                strokeDashoffset={-offset}
              />
            );
            offset += len;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="figure text-2xl leading-none">{center}</span>
          <span className="mt-1 text-[11px] text-muted-foreground">{centerNote}</span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-2.5">
        {shown.map((s) => (
          <li key={s.key} className="flex items-center gap-3 text-sm">
            <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: s.color }} />
            <span className="min-w-0 flex-1 truncate">{s.label}</span>
            <Rupees amount={s.value} className="font-bold" />
            <span className="w-12 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
              {total > 0 ? `${((s.value / total) * 100).toFixed(1)}%` : '—'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
