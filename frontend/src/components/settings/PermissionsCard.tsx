import { Check, X } from 'lucide-react';
import { SectionCard } from '@/components/investments/parts';

/**
 * WHO CAN DO WHAT. Static, so every line is checked against the server's guards rather
 * than the design's wish list:
 *  - another member's data: every report and list scopes a MEMBER to their own userId
 *    (resolveTargetUserId); only an ADMIN may name someone else.
 *  - categories: routes/categories.ts has requireAuth and no admin check, so any
 *    signed-in member may add, rename, recolour, merge or delete them.
 *  - rules and budgets: owned per person (resolveWriteUserId); an ADMIN may also write
 *    them for another member.
 *  - members, backups, exchange rates: requireAdmin (routes/admin.ts, the
 *    exchange-rates PUT in routes/investments.ts).
 * Change a guard, change this table.
 */
const ROWS: Array<{ what: string; admin: boolean; member: boolean }> = [
  { what: 'See every member’s accounts and transactions', admin: true, member: false },
  { what: 'Add and edit their own transactions, accounts and budgets', admin: true, member: true },
  { what: 'Set budgets and auto-categorise rules for other members', admin: true, member: false },
  { what: 'Add, rename, recolour, merge or delete categories', admin: true, member: true },
  { what: 'Export their transactions as CSV', admin: true, member: true },
  { what: 'Add members, change roles and reset passwords', admin: true, member: false },
  { what: 'Download a full backup', admin: true, member: false },
  { what: 'Change exchange rates', admin: true, member: false },
];

function Mark({ yes }: { yes: boolean }) {
  return yes ? (
    <span className="mx-auto flex h-7 w-7 items-center justify-center rounded-full bg-success/[0.14] text-success-ink">
      <Check className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only">Yes</span>
    </span>
  ) : (
    <span className="mx-auto flex h-7 w-7 items-center justify-center rounded-full bg-track text-muted-foreground">
      <X className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="sr-only">No</span>
    </span>
  );
}

export function PermissionsCard() {
  return (
    <SectionCard title="Who can do what" titleId="settings-permissions">
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[420px] text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th scope="col" className="py-2 text-left font-semibold">What they can do</th>
              <th scope="col" className="w-24 py-2 text-center font-semibold">Admin</th>
              <th scope="col" className="w-24 py-2 text-center font-semibold">Member</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.what} className="border-b border-border last:border-0">
                <th scope="row" className="py-3 pr-3 text-left font-normal">{row.what}</th>
                <td className="py-3"><Mark yes={row.admin} /></td>
                <td className="py-3"><Mark yes={row.member} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}
