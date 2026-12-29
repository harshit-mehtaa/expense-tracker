import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { Card, CardHead } from '@/components/ui/card';
import { Rupees } from '@/components/investments/parts';
import { fetchLinkedPayments, type LinkedPaymentItem, type LinkedPaymentKind } from '@/api/dashboard';
import { formatINRWhole } from '@/lib/indianFormat';
import { ASSET_LINKS } from '@/lib/assetLinks';

/** Each kind's heading, its label on a Transactions filter chip, and the list's query param. */
// In display order: what is paid off, then what is invested, then what is paid for.
export const LINK_KINDS: Record<LinkedPaymentKind, { heading: string; label: string; param: LinkParam }> = {
  LOAN: { heading: 'Loans', label: 'Loan', param: 'loanId' },
  SIP: { heading: 'SIPs', label: 'SIP', param: 'sipId' },
  INVESTMENT: { heading: ASSET_LINKS.INVESTMENT.heading, label: ASSET_LINKS.INVESTMENT.label, param: 'investmentId' },
  FIXED_DEPOSIT: { heading: ASSET_LINKS.FIXED_DEPOSIT.heading, label: ASSET_LINKS.FIXED_DEPOSIT.label, param: 'fixedDepositId' },
  RECURRING_DEPOSIT: { heading: ASSET_LINKS.RECURRING_DEPOSIT.heading, label: ASSET_LINKS.RECURRING_DEPOSIT.label, param: 'recurringDepositId' },
  GOLD: { heading: ASSET_LINKS.GOLD.heading, label: ASSET_LINKS.GOLD.label, param: 'goldHoldingId' },
  REAL_ESTATE: { heading: ASSET_LINKS.REAL_ESTATE.heading, label: ASSET_LINKS.REAL_ESTATE.label, param: 'realEstateId' },
  INSURANCE: { heading: 'Insurance', label: 'Policy', param: 'insurancePolicyId' },
  ADVANCE_TAX: { heading: 'Advance tax', label: 'Advance tax', param: 'advanceTaxFy' },
  SUBSCRIPTION: { heading: 'Subscriptions', label: 'Subscription', param: 'subscriptionId' },
};

export type LinkParam = 'loanId' | 'sipId' | 'insurancePolicyId' | 'advanceTaxFy' | 'subscriptionId'
  | 'investmentId' | 'fixedDepositId' | 'recurringDepositId' | 'goldHoldingId' | 'realEstateId';

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/**
 * Reports' "Linked payments": for the FY (and member) in view, what the transactions linked
 * to each loan, SIP, holding, insurance policy and subscription paid. A row opens Transactions on
 * exactly those rows, for the whole year.
 */
export function LinkedPayments({ fy, fyLabel, targetUserId, viewUserId }: {
  fy: string;
  fyLabel: string;
  targetUserId?: string;
  viewUserId?: string;
}) {
  const navigate = useNavigate();
  const { data: items, isError } = useQuery({
    // Under 'dashboard', so every transaction or loan write that refreshes Home refreshes this.
    queryKey: ['dashboard', 'linked-payments', fy, viewUserId ?? null],
    queryFn: () => fetchLinkedPayments({ fy, targetUserId }),
  });

  const open = (item: LinkedPaymentItem) => {
    const kind = LINK_KINDS[item.kind];
    navigate(`/transactions?${kind.param}=${encodeURIComponent(item.id)}`, {
      state: { linkLabel: `${kind.label} · ${item.name}` },
    });
  };

  const groups = (Object.keys(LINK_KINDS) as LinkedPaymentKind[])
    .map((kind) => ({ kind, rows: (items ?? []).filter((i) => i.kind === kind) }))
    .filter((g) => g.rows.length > 0);

  return (
    <Card role="region" aria-labelledby="report-linked" className="p-5 sm:p-6">
      <CardHead
        id="report-linked"
        title="Linked payments"
        sub={`What went to each loan, SIP, investment, policy and subscription in ${fyLabel}`}
      />
      {isError ? (
        <p className="mt-5 text-sm text-danger-ink">Could not load linked payments.</p>
      ) : items === undefined ? (
        <p className="mt-5 text-sm text-muted-foreground">Loading…</p>
      ) : groups.length === 0 ? (
        <p className="mt-5 py-6 text-center text-sm text-muted-foreground">
          No payments linked to a loan, SIP, investment, policy or subscription in {fyLabel}
        </p>
      ) : (
        <div className="mt-4 space-y-5">
          {groups.map((group) => (
            <section key={group.kind} aria-label={LINK_KINDS[group.kind].heading}>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {LINK_KINDS[group.kind].heading}
              </h3>
              <ul className="mt-1.5 divide-y divide-border">
                {group.rows.map((item) => {
                  const returned = item.returned ?? 0;
                  const hasReturn = returned > 0;
                  const countWord = hasReturn ? 'transaction' : 'payment';
                  const roundedNet = item.lifetimeNet != null ? Math.round(item.lifetimeNet) : null;
                  const lifetimeNetText = (item.lifetimeReturned ?? 0) > 0 && roundedNet != null
                    ? `Lifetime net ${roundedNet > 0 ? '+' : roundedNet < 0 ? '−' : ''}₹${formatINRWhole(Math.abs(item.lifetimeNet!))}`
                    : null;
                  // A prepayment is part of `total` when its payment row is linked; one recorded
                  // without a payment row is not, so it reads "prepaid", never "incl.".
                  const body = (
                    <>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{item.name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {[
                            item.detail,
                            item.count > 0 ? plural(item.count, countWord) : 'No payments linked',
                            item.prepaid ? `₹${formatINRWhole(item.prepaid)} prepaid` : null,
                            lifetimeNetText,
                          ].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      {hasReturn ? (
                        item.total === 0 ? (
                          <span className="shrink-0 font-bold text-success-ink">
                            <Rupees amount={returned} signed /> back
                          </span>
                        ) : (
                          <span className="shrink-0 text-right">
                            <Rupees amount={item.total} className="block font-bold" />
                            <span className="block text-xs font-medium text-success-ink">
                              <Rupees amount={returned} signed /> back
                            </span>
                          </span>
                        )
                      ) : (
                        <Rupees amount={item.total} className="font-bold" />
                      )}
                    </>
                  );
                  return (
                    <li key={item.id}>
                      {item.count > 0 ? (
                        <button
                          type="button"
                          onClick={() => open(item)}
                          aria-label={`${item.name}: ${plural(item.count, countWord)}, see them in Transactions`}
                          className="flex w-full items-center gap-3 rounded-lg py-2.5 text-left text-sm hover:bg-muted/60"
                        >
                          {body}
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        </button>
                      ) : (
                        // Only a prepayment with no payment row: Transactions would list nothing.
                        <div className="flex items-center gap-3 py-2.5 pr-7 text-sm">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
