import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { INRDisplay } from '@/components/shared/INRDisplay';
import { TONE, type Tone } from '@/lib/chipColors';
import { cn } from '@/lib/utils';

/**
 * Building blocks for a dialog's "Live preview" aside: what saving the form will change.
 * Every figure here comes from data the page already has or a server preview endpoint;
 * none of them re-derives money maths in the browser.
 */
export function PreviewBlock({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-[13px] font-semibold">{title}</p>
      <div className="mt-2.5 space-y-2.5">{children}</div>
    </div>
  );
}

/** "Label   ₹from → ₹to". With from equal to to, only the value shows. */
export function ChangeRow({ label, from, to, over, short }: {
  label: ReactNode;
  from: number;
  to: number;
  /** The new value is past a limit: shown in red. */
  over?: boolean;
  short?: boolean;
}) {
  const changed = from !== to;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13.5px]">
      <span className="text-muted-foreground">{label}</span>
      <span className="inline-flex items-baseline gap-1.5 tabular-nums">
        {changed && (
          <>
            <span className="sr-only">from</span>
            <INRDisplay amount={from} short={short} className="text-muted-foreground" />
            <ArrowRight aria-hidden="true" className="h-[13px] w-[13px] self-center text-muted-foreground" />
            <span className="sr-only">to</span>
          </>
        )}
        <INRDisplay amount={to} short={short} tone={over ? 'over' : undefined} className="font-semibold" />
      </span>
    </div>
  );
}

/** One large figure with a label and a line under it. */
export function BigFigure({ label, children, sub }: { label: ReactNode; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className="mt-0.5 font-display text-[26px] font-semibold leading-tight tracking-[-0.02em]">{children}</p>
      {sub && <p className="mt-1 text-[12.5px] leading-snug text-muted-foreground">{sub}</p>}
    </div>
  );
}

/** A short tinted note ("This takes the card over its limit"). */
export function Note({ tone = 'slate', children }: { tone?: Tone; children: ReactNode }) {
  const t = TONE[tone];
  return <p className={cn('rounded-xl px-3 py-2.5 text-[13px] leading-snug', t.tint, tone === 'slate' ? 'text-muted-foreground' : t.ink)}>{children}</p>;
}

/**
 * A budget-style bar: what was already used (solid), what this change adds (faded), red
 * once the total passes the limit.
 */
export function StackBar({ before, add, total, tone = 'brand' }: { before: number; add: number; total: number; tone?: Tone }) {
  const b = total > 0 ? Math.min(before / total, 1) : 0;
  const a = total > 0 ? Math.max(Math.min((before + add) / total, 1) - b, 0) : 0;
  const over = before + add > total;
  return (
    <div aria-hidden="true" className="flex h-2.5 w-full overflow-hidden rounded-full bg-track">
      <div data-part="before" className={cn('h-full', before > total ? 'bg-danger' : TONE[tone].fill)} style={{ width: `${b * 100}%` }} />
      <div data-part="add" className={cn('h-full', over ? 'bg-danger' : cn(TONE[tone].fill, 'opacity-40'))} style={{ width: `${a * 100}%` }} />
    </div>
  );
}
