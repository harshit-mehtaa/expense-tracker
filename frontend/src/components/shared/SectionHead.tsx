import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** A heading between groups of cards on a page (19px display face, 13px line under it). */
export function SectionHead({ title, sub, action, id, className }: {
  title: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <div className={cn('mb-3 mt-8 flex flex-wrap items-end justify-between gap-3 first:mt-0', className)}>
      <div>
        <h2 id={id} className="font-display text-[19px] font-semibold tracking-[-0.01em]">{title}</h2>
        {sub && <p className="mt-0.5 text-[13px] text-muted-foreground">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

/** The row under the page header that holds a page's tabs (left) and secondary actions (right). */
export function PageIntro({ children, actions, className }: { children?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-5 flex flex-wrap items-center justify-between gap-3', className)}>
      <div className="min-w-0">{children}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** One label/value line in a `<dl>`: muted label left, value right. */
export function KV({ k, children }: { k: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-[14px]">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}
