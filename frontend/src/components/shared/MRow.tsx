import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One row of the stacked list a table turns into below md: title and sub left, figure right. */
export function MRow({ title, sub, right, rightSub, lead, className }: {
  title: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
  rightSub?: ReactNode;
  lead?: ReactNode;
  className?: string;
}) {
  return (
    <li className={cn('flex items-center gap-3 py-3', className)}>
      {lead}
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium leading-snug">{title}</div>
        {sub && <div className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">{sub}</div>}
      </div>
      <div className="shrink-0 text-right">
        <div className="text-[14px] font-semibold">{right}</div>
        {rightSub && <div className="mt-0.5 text-[12px] text-muted-foreground">{rightSub}</div>}
      </div>
    </li>
  );
}

/**
 * A table that scrolls sideways inside its card. With `list`, phones get the stacked
 * MRow list instead and the table appears from md up.
 */
export function TableWrap({ children, min = 720, list }: { children: ReactNode; min?: number; list?: ReactNode }) {
  const table = (
    <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
      <table className="w-full text-left text-[14px]" style={{ minWidth: min }}>{children}</table>
    </div>
  );
  if (!list) return table;
  return (
    <>
      <ul className="divide-y divide-border md:hidden">{list}</ul>
      <div className="hidden md:block">{table}</div>
    </>
  );
}

export function Th({ children, right, className }: { children?: ReactNode; right?: boolean; className?: string }) {
  return (
    <th scope="col" className={cn('border-b border-border py-2.5 pr-4 text-[12.5px] font-medium text-muted-foreground last:pr-0', right && 'text-right', className)}>
      {children}
    </th>
  );
}

export function Td({ children, right, className }: { children?: ReactNode; right?: boolean; className?: string }) {
  return (
    <td className={cn('border-b border-border py-3 pr-4 align-middle last:pr-0', right && 'text-right', className)}>
      {children}
    </td>
  );
}
