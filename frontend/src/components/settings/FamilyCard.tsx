import { Card, CardHead } from '@/components/ui/card';

/**
 * FAMILY: the conventions the whole app runs on, read-only because they are fixed in
 * code, not stored anywhere. There is no family name to show (none is stored) and no
 * default role for new members (each is chosen when the member is added).
 */
export function FamilyCard() {
  return (
    <Card role="region" aria-labelledby="settings-family" className="p-5 sm:p-6">
      <CardHead title="Family" id="settings-family" sub="Fixed for every member" />
      <dl className="mt-4 space-y-4">
        <Fact term="Financial year" value="April to March" note="Fixed for Indian tax" />
        <Fact term="Amounts" value="₹1,23,456" note="Lakh and crore grouping" />
      </dl>
    </Card>
  );
}

function Fact({ term, value, note }: { term: string; value: string; note: string }) {
  return (
    <div className="space-y-1.5">
      <dt className="text-sm font-semibold">{term}</dt>
      <dd className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-track/60 px-4 py-3">
        <span className="font-semibold">{value}</span>
        <span className="text-xs text-muted-foreground">{note}</span>
      </dd>
    </div>
  );
}
