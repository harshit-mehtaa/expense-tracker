import { Check, X } from 'lucide-react';
import { Card, CardHead } from '@/components/ui/card';
import { PERMISSIONS } from '@/lib/permissions';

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
    <Card role="region" aria-labelledby="settings-permissions" className="p-5 sm:p-6">
      <CardHead title="Role permissions" id="settings-permissions" sub="A member's role decides what they can see and change" />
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
            {PERMISSIONS.map((row) => (
              <tr key={row.what} className="border-b border-border last:border-0">
                <th scope="row" className="py-3 pr-3 text-left font-normal">{row.what}</th>
                <td className="py-3"><Mark yes={row.admin} /></td>
                <td className="py-3"><Mark yes={row.member} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
