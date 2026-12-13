import type { ReactNode } from 'react';
import { TONE, type Tone } from '@/lib/chipColors';
import { cn } from '@/lib/utils';

/** A small status label in a tone's tint: "Due in 3 days", "Over", "Paid". */
export function Pill({ tone = 'slate', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  const t = TONE[tone];
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[12px] font-semibold', t.tint, t.ink, className)}>
      {children}
    </span>
  );
}

/** A category name with a dot of its colour, as in the mock's transaction lists. */
export function CatChip({ name, tone = 'slate', className }: { name: string; tone?: Tone; className?: string }) {
  const t = TONE[tone];
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[12.5px] font-medium', t.tint, t.ink, className)}>
      <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', t.fill)} />
      {name}
    </span>
  );
}
